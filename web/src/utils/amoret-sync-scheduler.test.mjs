import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {createSyncScheduler} from './amoret-sync-scheduler.mjs';
import {createReplyClaims,claimKey} from './amoret-reply-claims.mjs';
import {createPilotController} from './amoret-sync-controller.mjs';
if(!globalThis.crypto)Object.defineProperty(globalThis,'crypto',{value:webcrypto});
const settle=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
function fakeTimers(){
 let id=0;const jobs=new Map();
 return {setTimer:(fn,ms)=>{const n=++id;jobs.set(n,{fn,ms});return n;},
 clearTimer:n=>jobs.delete(n),delay:()=>[...jobs.values()][0]?.ms,
 count:()=>jobs.size,fire:()=>{const [n,j]=[...jobs][0];jobs.delete(n);j.fn();}};
}
test('scheduler: no overlap, retry backoff, offline and wake',async()=>{
 const timers=fakeTimers();let online=false,runs=0,resolveRun;
 const s=createSyncScheduler({...timers,isOnline:()=>online,interval:1000,maxBackoff:4000,
 run:()=>{runs++;if(runs===1)return new Promise(r=>{resolveRun=r;});if(runs===2)throw Error('network');return {sent:1};}});
 s.start('conversation');assert.equal(s.status().state,'offline');assert.equal(runs,0);
 online=true;s.wake();s.wake();assert.equal(runs,1);assert.equal(s.status().busy,true);
 resolveRun({sent:1});await settle();assert.equal(s.status().state,'ready');assert.equal(timers.delay(),1000);
 timers.fire();await settle();assert.equal(s.status().state,'retry');assert.equal(timers.delay(),2000);
 timers.fire();await settle();assert.equal(s.status().state,'ready');assert.equal(timers.delay(),1000);
 s.stop();assert.equal(timers.count(),0);assert.equal(s.status().state,'off');
});
test('scheduler ignores stale completion after stop and restart',async()=>{
 const timers=fakeTimers();let resolveOld;const seen=[];
 const s=createSyncScheduler({...timers,run:x=>{seen.push(x);return x==='old'?new Promise(r=>{resolveOld=r;}):Promise.resolve({new:true});}});
 s.start('old');s.stop();s.start('new');resolveOld({old:true});await settle();
 assert.equal(s.status().scope,'new');assert.equal(timers.delay(),0);timers.fire();await settle();
 assert.deepEqual(seen,['old','new']);assert.deepEqual(s.status().result,{new:true});s.stop();
});
function fakeClaims(){
 const rows=new Map(),gates=new Map();let lost=false,serverTime=60000;
 const request=async(url,options={})=>{
  if(url==='/rest/v1/rpc/amoret_claim_background'){
   const {p_site,p_scope_hash,p_interval_ms}=options.body,k=p_site+'/'+p_scope_hash;
   const old=gates.get(k),granted=!old||serverTime-old.at>=Math.max(old.interval,p_interval_ms);
   if(granted)gates.set(k,{at:serverTime,interval:p_interval_ms});
   return {json:async()=>granted};
  }
  const p=new URL(url,'https://example.invalid').searchParams;
  if(options.method==='POST'){
   const r=options.body,k=r.site+'/'+r.claim_key;
   const fresh=!rows.has(k);
   if(fresh)rows.set(k,r.token);
   if(lost){lost=false;throw Error('lost response');}
   return {json:async()=>fresh?[{token:r.token}]:[]};
  }
  const k=p.get('site').slice(3)+'/'+p.get('claim_key').slice(3);
  return {json:async()=>rows.has(k)?[{token:rows.get(k)}]:[]};
 };
 return {request,advance:ms=>{serverTime+=ms;},lose:()=>{lost=true;},rows};
}
test('two devices: exactly one successful reply claim, independent replies and sites',async()=>{
 const n=fakeClaims();const a=createReplyClaims({site:'acheron',device:'1'.repeat(32),request:n.request});
 const b=createReplyClaims({site:'acheron',device:'2'.repeat(32),request:n.request});
 const ash=createReplyClaims({site:'ashveil',device:'2'.repeat(32),request:n.request});
 const key=await claimKey('reply',['session','message']);
 const result=await Promise.all([a.once(key),b.once(key)]);
 assert.equal(result.filter(Boolean).length,1);assert.equal(await a.once(key),false);
 assert.equal(await ash.once(key),true);assert.equal(await b.once(await claimKey('reply',['session','another'])),true);
});
test('background owner can change after server-clock cooldown; lost reply claim is never reissued',async()=>{
 const n=fakeClaims();let now=60000;
 const a=createReplyClaims({site:'acheron',device:'1'.repeat(32),request:n.request,now:()=>now});
 const b=createReplyClaims({site:'acheron',device:'2'.repeat(32),request:n.request,now:()=>now});
 assert.equal(await a.background(['session'],60000),true);
 assert.equal(await a.background(['session'],60000),false);
 assert.equal(await b.background(['session'],60000),false);
 n.advance(60000);assert.equal(await b.background(['session'],60000),true);
 assert.equal(await a.background(['session'],60000),false);
 const key=await claimKey('reply',['uncertain']);n.lose();
 await assert.rejects(a.once(key),/lost response/);
 assert.equal(await b.once(key),false);
});
test('controller: explicit enrollment, saved resume, pause and changed scope',async()=>{
 const n=fakeClaims(), data=new Map(), calls=[];
 const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
 const scope={userId:'account',conversation:'restored'};
 const claims=createReplyClaims({site:'acheron',device:'1'.repeat(32),request:n.request});
 const events=new EventTarget(), documentRef=new EventTarget();
 let current=true,online=true,executed=0;
 const opts={site:'acheron',prepare:async()=>scope,run:async(action,c)=>{calls.push([action,c.conversation]);return {};},
 access:fn=>fn({claims,userId:'account',site:'acheron'}),isCurrent:()=>current,storage,online:()=>online,events,documentRef};
 const c=createPilotController(opts);
 assert.equal(c.managed(),false);await c.reply(['pre'],()=>{executed++;});
 await c.start();await settle();assert.equal(c.managed(),true);
 assert.deepEqual(calls[0],['ensureEnrollment','restored']);
 assert.equal(c.status().enabled,true);
 const valid=()=>current;
 await c.reply(['one'],()=>{executed++;},valid);
 await c.reply(['one'],()=>{executed++;},valid);
 assert.equal(executed,2);
 current=false;await c.reply(['two'],()=>{executed++;},valid);assert.equal(executed,2);
 current=true;online=false;await c.reply(['three'],()=>{executed++;},valid);assert.equal(executed,2);
 c.pause();assert.equal(c.status().enabled,false);assert.equal(c.managed(),true);
 online=true;await c.start();await settle();assert.equal(c.status().enabled,true);
 c.pause();
 const another=createPilotController(opts);another.resume();assert.equal(another.status().enabled,false);
 await another.start();await settle();another.disable();
 assert.equal(another.managed(),false);assert.equal(another.status().enabled,false);
});

test('default activation respects disabled and paused choices',async()=>{
 const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
 const opts={site:'acheron',prepare:async()=>({userId:'u',conversation:'c'}),run:async()=>({}),access:async()=>{},isCurrent:()=>true,storage,online:()=>true,events:new EventTarget(),documentRef:new EventTarget()};
 const c=createPilotController(opts);
 assert.equal(await c.autoStart(),true);await settle();c.pause();
 assert.equal(await c.autoStart(),false);assert.equal(c.status().enabled,false);
 await c.start();await settle();c.disable();
 assert.equal(await c.autoStart(),false);assert.equal(c.autoEligible(),false);
});
