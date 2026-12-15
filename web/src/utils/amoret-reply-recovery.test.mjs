import test from 'node:test';
import assert from 'node:assert/strict';
import {createReplyRecovery} from './amoret-reply-recovery.mjs';
function setup(){
 const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
 const scope={userId:'u',conversation:'c'},key='queue';
 const task={...scope,claimKey:'reply:'+'a'.repeat(64),source:{id:'42',time:1000,text:'secret'}};
 let online=false,executed=0,claimed=false,lose=false,valid=true,crash=false;
 const opts={storage,key,online:()=>online,claim:async()=>{if(claimed)return false;claimed=true;if(lose)throw Error('lost response');return true;},
 resolve:async()=>({valid:()=>valid,run:()=>{if(crash)throw Error('interrupted');executed++;}})};
 return {scope,task,data,make:()=>createReplyRecovery(opts),online:()=>{online=true;},lose:()=>{lose=true;},crash:()=>{crash=true;},count:()=>executed,invalid:()=>{valid=false;}};
}
test('offline reply survives restart; no text stored; runs once after reconnect',async()=>{
 const s=setup();let q=s.make();q.enqueue(s.task);q.enqueue(s.task);await q.drain(s.scope);
 assert.equal(q.status(s.scope).pending,1);assert.equal(s.count(),0);assert.ok(!s.data.get('queue').includes('secret'));
 q=s.make();s.online();await q.drain(s.scope);await q.drain(s.scope);
 assert.equal(s.count(),1);assert.equal(q.status(s.scope).pending,0);
});
test('lost claim response leaves task visible and does not repeat',async()=>{
 const s=setup();const q=s.make();q.enqueue(s.task);s.online();s.lose();
 await assert.rejects(q.drain(s.scope),/lost response/);
 await s.make().drain(s.scope);assert.equal(s.count(),0);assert.equal(q.status(s.scope).uncertain,1);
});
test('scope, pause, missing source and interrupted dispatch protected',async()=>{
 const s=setup();const q=s.make();q.enqueue(s.task);s.online();
 await q.drain({userId:'other',conversation:'c'});await q.drain({...s.scope,paused:true});assert.equal(s.count(),0);
 s.crash();await assert.rejects(q.drain(s.scope),/interrupted/);
 await s.make().drain(s.scope);assert.equal(s.count(),0);assert.equal(q.status(s.scope).uncertain,1);
 const t=setup();const r=t.make();r.enqueue(t.task);t.online();t.invalid();await r.drain(t.scope);
 assert.equal(r.status(t.scope).pending,1);assert.equal(t.count(),0);
});
