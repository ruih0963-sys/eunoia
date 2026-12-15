import assert from 'node:assert/strict';
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
const deps=process.env.AMORET_BROWSER_DEPS;
const site=process.env.AMORET_SITE;
const url=process.env.AMORET_URL;
if(!deps||!url||!['acheron','ashveil'].includes(site))throw Error('Missing test environment');
const engine=process.env.AMORET_BROWSER||'chromium';
if(!['chromium','webkit'].includes(engine))throw Error('Unsupported browser engine');
const engines=await import(pathToFileURL(join(deps,'node_modules/playwright/index.mjs')).href);
const browser=await engines[engine].launch({headless:true});
const uid='00000000-0000-4000-8000-000000000001';
const rows=[];
const gates=new Map();
const claims=new Map();
const contexts=[];
const errors=[];
let cloudUnavailable=false,snapshot=null;
const cors={'access-control-allow-origin':new URL(url).origin,'access-control-allow-methods':'GET,POST,OPTIONS,DELETE','access-control-allow-headers':'authorization,apikey,content-type,prefer,x-upsert,cache-control','access-control-max-age':'600','vary':'Origin','content-type':'application/json'};
const vendor={
 '/ajax/libs/localforage/1.10.0/localforage.min.js':join(deps,'node_modules/localforage/dist/localforage.min.js'),
 '/ajax/libs/jszip/3.10.1/jszip.min.js':join(deps,'node_modules/jszip/dist/jszip.min.js')
};
async function mock(route){
 const request=route.request(), u=new URL(request.url());
 if(u.origin===new URL(url).origin)return route.continue();
 if(u.hostname==='cdnjs.cloudflare.com'&&vendor[u.pathname])return route.fulfill({body:await readFile(vendor[u.pathname]),contentType:'application/javascript'});
 if(!u.hostname.endsWith('.supabase.co'))return route.abort();
 const reply=(body,status=200)=>route.fulfill({status,headers:cors,body:JSON.stringify(body)});
 if(request.method()==='OPTIONS')return route.fulfill({status:200,headers:{...cors,'access-control-allow-headers':request.headers()['access-control-request-headers']||cors['access-control-allow-headers']},body:''});
 if(cloudUnavailable)return reply({message:'simulated offline'},503);
 const body=request.method()==='POST'?request.postDataJSON():null;
 if(u.pathname==='/rest/v1/amoret_sync_health'){
  assert.deepEqual(Object.keys(body).sort(),['site','device_hash','scope_hash','state','reason','cursor','sent','received','platform','observed_at'].sort());
  assert.equal(body.site,site);assert.match(body.device_hash,/^[a-f0-9]{64}$/);
  if(body.scope_hash!==null)assert.match(body.scope_hash,/^[a-f0-9]{64}$/);
  return reply([]);
 }
 if(u.pathname==='/rest/v1/amoret_sync_events'){
  if(body){
   for(const item of [body].flat()){
    assert.equal(item.site,site);assert.ok(!('user_id' in item));assert.ok(typeof item.envelope==='string');
    if(!rows.some(r=>r.event_id===item.event_id&&r.site===item.site))rows.push({...item,seq:rows.length+1});
   }
   return reply([]);
  }
  const id=u.searchParams.get('event_id')?.slice(3),after=Number(u.searchParams.get('seq')?.slice(3)||0);
  return reply(rows.filter(r=>r.site===site&&(!id||r.event_id===id||id.slice(1,-1).split(',').includes(r.event_id))&&r.seq>after).slice(0,Number(u.searchParams.get('limit')||100)));
 }
 if(u.pathname==='/rest/v1/amoret_sync_claims'){
  if(body){const k=body.site+'/'+body.claim_key;if(claims.has(k))return reply([]);claims.set(k,body.token);return reply([{token:body.token}]);}
  const k=u.searchParams.get('site').slice(3)+'/'+u.searchParams.get('claim_key').slice(3);
  return reply(claims.has(k)?[{token:claims.get(k)}]:[]);
 }
 if(u.pathname==='/rest/v1/rpc/amoret_claim_background'){
  const k=body.p_site+'/'+body.p_scope_hash;if(gates.has(k))return reply(false);gates.set(k,true);return reply(true);
 }
 if(u.pathname.includes('/storage/v1/object/list/'))return reply(snapshot?[{id:'fixture-snapshot',name:snapshot.name,metadata:{size:snapshot.data.length}}]:[]);
 if(snapshot&&u.pathname==='/storage/v1/object/authenticated/amoret-backups/'+uid+'/'+site+'/'+snapshot.name)
   return route.fulfill({status:200,headers:{...cors,'content-type':'application/octet-stream'},body:snapshot.data});
 // Never permit a real backend request or a backup write in test.
 return reply({message:'blocked non-test backend operation'},403);
}
async function openDevice(device,seed=true){
 const ctx=await browser.newContext({serviceWorkers:'block'});
 // Make randomized unrelated invitations deterministic for this sync-only scenario.
 await ctx.addInitScript(()=>{Math.random=()=>0.99999;});
 contexts.push(ctx);
 await ctx.route('**/*',mock);
 const page=await ctx.newPage();
 page.on('pageerror',e=>{errors.push(String(e.message));console.error('page error: device='+device.slice(0,1),e.stack||e.message);});
 page.on('requestfailed',r=>{if(r.url().includes('.supabase.co'))console.error('cloud request failure: device='+device.slice(0,1),r.method(),new URL(r.url()).pathname,r.failure()?.errorText);});
 await page.goto(url,{waitUntil:'domcontentloaded',timeout:90000});
 await page.waitForFunction(s=>!!window.AmoretTextSyncAuto&&!!window.AmoretBackup&&(s==='acheron'?typeof amoretLoadedSession!=='undefined'&&!!amoretLoadedSession&&amoretLoadedSession===SESSION_ID:!!window.__eunoia?.db?.ready),site,{timeout:90000});
 if(seed&&site==='acheron'){
  await page.evaluate(async()=>{
   const id='amoret-e2e-fixture';
   await localforage.setItem(APP_PREFIX+'sessionList',[{id,name:'Test'}]);
   await localforage.setItem(APP_PREFIX+'lastSessionId',id);
   await localforage.setItem(APP_PREFIX+id+'_chatMessages',[{id:100,sender:'user',text:'fixture history',type:'normal',timestamp:new Date(1000)}]);
   const cfg=getDefaultSettings();cfg.autoSendEnabled=false;cfg.replyEnabled=false;
   await localforage.setItem(APP_PREFIX+id+'_chatSettings',cfg);
   location.hash=id;
  });
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>typeof amoretLoadedSession!=='undefined'&&amoretLoadedSession==='amoret-e2e-fixture'&&!!window.AmoretTextSyncAuto,{},{timeout:90000});
 }else if(seed&&site==='ashveil'){
  await page.evaluate(async()=>{
   const {db,dbm}=window.__eunoia;
   const c=db.prepare("SELECT id FROM contacts WHERE kind='person' ORDER BY id LIMIT 1").get();
   if(!c)throw Error('Missing seeded contact');
   db.prepare("UPDATE contacts SET created_at=12345,name='Test' WHERE id=?").run(c.id);
   db.prepare('UPDATE contact_settings SET proactive_enabled=0 WHERE contact_id=?').run(c.id);
   db.prepare("INSERT INTO chat_messages(contact_id,sender,content_type,text,created_at) VALUES(?,'me','text','fixture history',1)").run(c.id);
   if(!await dbm.flushNow())throw Error('Fixture flush failed');
  });
 }
 await page.evaluate(async({site,uid,device})=>{
  const key=await crypto.subtle.importKey('raw',new Uint8Array(32).fill(17),'AES-GCM',false,['encrypt','decrypt']);
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('amoret-private-backup-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('config');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
  await new Promise((resolve,reject)=>{const tx=db.transaction('config','readwrite');tx.objectStore('config').put({key,device,enabled:false,session:{user:{id:uid,email:'test@example.invalid'},access_token:'test-only',refresh_token:'test-only',expires_at:Date.now()+3600000}},site);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});db.close();
 },{site,uid,device});
 return page;
}
async function action(page,action,mutation=null){
 return page.evaluate(async({site,action,mutation})=>{
  const pilot=window.AmoretTextSyncPilot;
  if(site==='acheron')return pilot.run(action,null,mutation);
  const id=window.__eunoia.db.prepare("SELECT id FROM contacts WHERE kind='person' ORDER BY id LIMIT 1").get().id;
  return pilot.run(action,id,null,mutation);
 },{site,action,mutation});
}
async function add(page,txt){
 return page.evaluate(async({site,txt})=>{
  if(site==='acheron'){
   messages.push({id:200,sender:'user',text:txt,type:'normal',timestamp:new Date(2000),status:'sent',favorited:false});
   await localforage.setItem(getStorageKey('chatMessages'),messages);
   return 200;
  }
  const {db,dbm}=window.__eunoia;
  const id=db.prepare("SELECT id FROM contacts WHERE kind='person' ORDER BY id LIMIT 1").get().id;
  const r=db.prepare("INSERT INTO chat_messages(contact_id,sender,content_type,text,created_at) VALUES(?,'me','text',?,2)").run(id,txt);
  assertBrowser(await dbm.flushNow());
  return Number(r.lastInsertRowid);
  function assertBrowser(x){if(!x)throw Error('flush failed');}
 },{site,txt});
}
async function texts(page){
 return page.evaluate(s=>s==='acheron'?messages.map(m=>m.text):window.__eunoia.db.prepare('SELECT text FROM chat_messages ORDER BY id').all().map(r=>r.text),site);
}
async function sync(page){return action(page,'syncOnce');}
try{
 const a=await openDevice('1'.repeat(32)),b=await openDevice('2'.repeat(32));
 assert.deepEqual(await action(a,'ensureEnrollment'),{baseline:1});
 assert.deepEqual(await action(b,'ensureEnrollment'),{baseline:1});
 await a.evaluate(()=>window.AmoretBackup.open());
 await a.getByText('双设备同步（试验版）',{exact:true}).waitFor({timeout:15000});
 await a.locator('#amoret-backup-panel').getByRole('button',{name:'关闭',exact:true}).click();
 // Use the site's actual exporter and a correctly authenticated encrypted cloud fixture.
 const payload=await a.evaluate(async s=>{
   if(s==='ashveil')return (await window.__amoretBuildBackupBlob()).text();
   const p=await window.ChatBackup.buildBackupPayload({inclMsgs:true,inclSet:true,inclCustom:true,inclAnn:true,inclThemes:true,inclDg:true,inclStickers:true},true);
   return window.ChatBackup.serializeBackupV4(p);
 },site);
 const name=Date.now()+'-'+'1'.repeat(32)+'-'+'a'.repeat(32)+'.amr';
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.alloc(32,17),iv);
 cipher.setAAD(Buffer.from(uid+'/'+site+'/'+name+'|0'));
 const body=Buffer.concat([cipher.update(payload,'utf8'),cipher.final(),cipher.getAuthTag()]);
 snapshot={name,data:Buffer.concat([Buffer.from([65,77,82,49,0]),iv,body])};
 const existing=await a.evaluate(()=>window.AmoretBackup.firstRestore());
 assert.equal(existing.state,'existing-local-data','existing device must not be overwritten');
 // Existing installation with the original IDs must enroll without another import.
 assert.equal(await b.evaluate(async()=> (await window.AmoretBackup.maybeAutoSync()).state),'started');
 await b.evaluate(()=>window.AmoretTextSyncAuto.pause());
 assert.deepEqual(await texts(b),['fixture history']);
 // Actual legacy merge rewrites message primary keys. Verify non-destructive rejection.
 const old=await openDevice('4'.repeat(32),false);
 await old.evaluate(async json=>{
   const {db,dbm,api}=window.__eunoia;
   const c=db.prepare("SELECT id FROM contacts WHERE kind='person' ORDER BY id LIMIT 1").get();
   db.prepare("UPDATE contacts SET name='Test' WHERE id=?").run(c.id);
   db.prepare("INSERT INTO chat_messages(contact_id,sender,content_type,text,created_at) VALUES(?,'me','text','unrelated local history',900)").run(c.id);
   if(!await dbm.flushNow())throw Error('Fixture flush failed');
   await api.importBackup(JSON.parse(json.replace(/^\uFEFF/,'')),'merge');
 },payload);
 const before=await texts(old);
 assert.ok(before.includes('unrelated local history')&&before.includes('fixture history'));
 const oldResult=await old.evaluate(()=>window.AmoretBackup.maybeAutoSync());
 assert.equal(oldResult.state,'baseline-not-matched');
 assert.equal(await old.evaluate(()=>window.AmoretTextSyncAuto.configuration()),null);
 assert.deepEqual(await texts(old),before);
 // A second old installation has exactly matching history, but different local IDs.
 const legacy=await openDevice('5'.repeat(32),false);
 const legacyInfo=await legacy.evaluate(async json=>{
   const {db,dbm,api}=window.__eunoia;
   const backup=JSON.parse(json.replace(/^\uFEFF/,''));
   const rc=backup.tables.contacts.find(c=>c.kind==='person'&&c.name==='Test');
   if(!rc)throw Error('Missing backup contact');
   const sourceMessage=backup.tables.chat_messages.find(x=>x.contact_id===rc.id&&x.text==='fixture history').id;
   db.prepare("INSERT INTO contacts(id,kind,name,created_at) VALUES(990,'person','Unrelated test contact',900)").run();
   db.prepare("INSERT INTO chat_messages(id,contact_id,sender,content_type,text,created_at) VALUES(990,990,'me','text','preserve this unrelated chat',900)").run();
   // Original importer assigns a new ID to the Test contact and its history.
   if(!await dbm.flushNow())throw Error('Fixture flush failed');
   await api.importBackup(backup,'merge');
   const c=db.prepare("SELECT * FROM contacts WHERE name='Test' AND kind='person'").get();
   const m=db.prepare("SELECT id FROM chat_messages WHERE contact_id=? AND text='fixture history'").get(c.id);
   return {contactId:c.id,messageId:m.id,sourceContact:rc.id,sourceMessage};
 },payload);
 assert.notEqual(legacyInfo.contactId,legacyInfo.sourceContact);
 assert.notEqual(legacyInfo.messageId,legacyInfo.sourceMessage);
 await legacy.evaluate(()=>window.AmoretBackup.maybeAutoSync());
 await legacy.waitForFunction(()=>!!window.AmoretTextSyncAuto.configuration(),{},{timeout:30000});
 const legacyConfig=await legacy.evaluate(()=>{window.AmoretTextSyncAuto.pause();return window.AmoretTextSyncAuto.configuration();});
 assert.equal(legacyConfig.contactId,legacyInfo.contactId);
 assert.equal(legacyConfig.legacyMigration,true);
 assert.equal(JSON.parse(legacyConfig.conversation)[0],legacyInfo.sourceContact);
 const legacySync=()=>legacy.evaluate(cfg=>window.AmoretTextSyncPilot.run('syncOnce',cfg.contactId,cfg),legacyConfig);
 const c=await openDevice('3'.repeat(32),false);
 const restored=await c.evaluate(()=>window.AmoretBackup.firstRestore());
 assert.equal(restored.state,'restored','pristine device must restore actual exported history');
 assert.equal((await c.evaluate(()=>window.AmoretBackup.maybeAutoSync())).state,'not-eligible','automatic sync must not run before restore reload');
 await Promise.all([
   c.waitForEvent('load',{timeout:90000}),
   c.evaluate(()=>window.AmoretFreshRestore.afterRestore()).catch(e=>{if(!/context was destroyed|navigation/i.test(String(e)))throw e;})
 ]);
 await c.waitForFunction(s=>!!window.AmoretTextSyncAuto&&(s==='acheron'?typeof amoretLoadedSession!=='undefined'&&amoretLoadedSession==='amoret-e2e-fixture':!!window.__eunoia?.db?.ready&&!!window.__eunoia.db.prepare("SELECT id FROM chat_messages WHERE text='fixture history'").get()),site,{timeout:90000});
 assert.deepEqual(await texts(c),['fixture history']);
 await c.evaluate(()=>window.AmoretBackup.maybeAutoSync());
 await c.waitForFunction(()=>window.AmoretTextSyncAuto?.configuration()&&!window.AmoretTextSyncAuto.configuration().paused,{},{timeout:30000});
 await c.evaluate(()=>window.AmoretTextSyncAuto.pause());
 snapshot=null;
 const idA=await add(a,'phone message');
 await add(b,'desktop message');
 cloudUnavailable=true;
 await assert.rejects(sync(a));
 cloudUnavailable=false;
 await sync(b);await sync(a);await sync(b);await sync(a);
 assert.deepEqual((await texts(a)).sort(),['fixture history','phone message','desktop message'].sort());
 assert.deepEqual((await texts(b)).sort(),(await texts(a)).sort());
 await legacySync();
 assert.deepEqual((await texts(legacy)).sort(),['fixture history','phone message','desktop message','preserve this unrelated chat'].sort());
 // Decrypt only synthetic fixture events using the known test key.
 // Historical backfill adds old append events, but must not duplicate either
 // newly sent message or introduce any unknown payload.
 const appendTexts=rows.map(r=>{
   const packed=Buffer.from(r.envelope,'base64');
   const d=createDecipheriv('aes-256-gcm',Buffer.alloc(32,17),packed.subarray(1,13));
   d.setAAD(Buffer.from(JSON.stringify(['Amoret sync event',1,uid,site,r.event_id])));
   d.setAuthTag(packed.subarray(-16));
   return JSON.parse(Buffer.concat([d.update(packed.subarray(13,-16)),d.final()]).toString('utf8'));
 }).filter(p=>p.kind==='message.text.append').map(p=>p.text);
 assert.ok(appendTexts.includes('fixture history'),'pre-enrollment history should now reach cloud');
 assert.equal(appendTexts.filter(t=>t==='phone message').length,1);
 assert.equal(appendTexts.filter(t=>t==='desktop message').length,1);
 assert.ok(appendTexts.every(t=>['fixture history','phone message','desktop message'].includes(t)));
 assert.ok(rows.every(r=>!r.envelope.includes('phone message')&&!r.envelope.includes('desktop message')));
 await action(a,'mutate',{id:idA,op:'favorite',value:true});await sync(a);await sync(b);
 await action(a,'mutate',{id:idA,op:'edit',value:'edited message'});await sync(a);await sync(b);
 assert.ok((await texts(b)).includes('edited message'));
 await action(a,'mutate',{id:idA,op:'delete',value:null});await sync(a);await sync(b);
 assert.ok(!(await texts(b)).includes('edited message'));
 await b.reload({waitUntil:'domcontentloaded'});
 await b.waitForFunction(s=>!!window.AmoretTextSyncAuto&&(s==='acheron'?typeof amoretLoadedSession!=='undefined'&&!!amoretLoadedSession&&amoretLoadedSession===SESSION_ID:!!window.__eunoia?.db?.ready),site,{timeout:90000});
 assert.deepEqual((await texts(b)).sort(),['fixture history','desktop message'].sort());
 await sync(b);
 assert.deepEqual((await texts(b)).sort(),['fixture history','desktop message'].sort());
 // Mutate the original historic row from the remapped device.
 await legacy.evaluate(({cfg,id})=>window.AmoretTextSyncPilot.run('mutate',cfg.contactId,cfg,{id,op:'edit',value:'legacy history edited'}),{cfg:legacyConfig,id:legacyInfo.messageId});
 await legacySync();await sync(a);await sync(b);
 assert.ok((await texts(a)).includes('legacy history edited'));
 assert.ok((await texts(b)).includes('legacy history edited'));
 assert.ok((await texts(legacy)).includes('preserve this unrelated chat'));
 assert.equal(await legacy.evaluate(id=>window.__eunoia.db.prepare("SELECT id FROM chat_messages WHERE text='legacy history edited'").get().id===id,legacyInfo.messageId),true);
 const legacyBackup=await legacy.evaluate(async uid=>JSON.parse(await (await window.__amoretBuildBackupBlob(uid)).text()),uid);
 assert.equal(legacyBackup.scope.amoretLegacyIdentity.conversation,legacyConfig.conversation);
 assert.equal(await legacy.evaluate(p=>window.AmoretFreshRestore.matchScope(p),legacyBackup),null,'an established device must not inherit a foreign cursor');
 const cp=legacyBackup.scope.amoretCheckpoint;
 assert.equal(cp.conversation,legacyConfig.conversation);assert.ok(cp.journal.cursor>0);
 assert.ok(cp.mappings.some(m=>m.local_id===legacyInfo.messageId));
 // Capture an encrypted queued mutation, then recover on an entirely new device.
 await legacy.evaluate(({cfg,id})=>window.AmoretTextSyncPilot.run('mutate',cfg.contactId,cfg,{id,op:'edit',value:'queued checkpoint edit'}),{cfg:legacyConfig,id:legacyInfo.messageId});
 const queuedPayload=await legacy.evaluate(async uid=>(await window.__amoretBuildBackupBlob(uid)).text(),uid);
 const checkpoint=JSON.parse(queuedPayload).scope.amoretCheckpoint;
 assert.equal(checkpoint.journal.outbox.length,1);
 const checkpointName=Date.now()+'-'+'5'.repeat(32)+'-'+'b'.repeat(32)+'.amr';
 const checkpointIV=randomBytes(12),checkpointCipher=createCipheriv('aes-256-gcm',Buffer.alloc(32,17),checkpointIV);
 checkpointCipher.setAAD(Buffer.from(uid+'/'+site+'/'+checkpointName+'|0'));
 snapshot={name:checkpointName,data:Buffer.concat([Buffer.from([65,77,82,49,0]),checkpointIV,checkpointCipher.update(queuedPayload,'utf8'),checkpointCipher.final(),checkpointCipher.getAuthTag()])};
 const restoredLegacy=await openDevice('6'.repeat(32),false);
 assert.equal((await restoredLegacy.evaluate(()=>window.AmoretBackup.firstRestore())).state,'restored');
 assert.equal((await restoredLegacy.evaluate(()=>window.AmoretBackup.maybeAutoSync())).state,'not-eligible');
 await Promise.all([restoredLegacy.waitForEvent('load',{timeout:90000}),restoredLegacy.evaluate(()=>window.AmoretFreshRestore.afterRestore()).catch(e=>{if(!/context was destroyed|navigation/i.test(String(e)))throw e;})]);
 await restoredLegacy.waitForFunction(()=>!!window.AmoretTextSyncAuto&&!!window.__eunoia?.db?.ready,{},{timeout:90000});
 await restoredLegacy.evaluate(()=>window.AmoretBackup.maybeAutoSync());
 await restoredLegacy.waitForFunction(()=>window.AmoretTextSyncAuto.configuration()?.checkpointRestore,{},{timeout:30000});
 const restoredCfg=await restoredLegacy.evaluate(()=>{window.AmoretTextSyncAuto.pause();return window.AmoretTextSyncAuto.configuration();});
 assert.equal(restoredCfg.conversation,legacyConfig.conversation);
 await restoredLegacy.evaluate(cfg=>window.AmoretTextSyncPilot.run('syncOnce',cfg.contactId,cfg),restoredCfg);
 await sync(a);assert.ok((await texts(a)).includes('queued checkpoint edit'));
 assert.ok((await texts(restoredLegacy)).includes('preserve this unrelated chat'));
 assert.ok(!(await texts(restoredLegacy)).includes('phone message'));
 assert.equal(rows.filter(r=>r.event_id===checkpoint.journal.outbox[0].event_id).length,1);
 snapshot=null;
 const first=await a.evaluate(()=>window.AmoretBackup.withSyncTransport(({claims})=>claims.background(['e2e'],60000)));
 const second=await b.evaluate(()=>window.AmoretBackup.withSyncTransport(({claims})=>claims.background(['e2e'],60000)));
 assert.equal(first,true);assert.equal(second,false);
 // Real settings panel and actual browser storage, without a production account.
 await b.evaluate(async s=>{
  const c=window.AmoretTextSyncAuto;
  const id=s==='ashveil'?window.__eunoia.db.prepare("SELECT id FROM contacts WHERE kind='person' ORDER BY id LIMIT 1").get().id:undefined;
  await c.start(id);c.pause();
 },site);
 assert.equal(await b.evaluate(()=>window.AmoretTextSyncAuto.configuration().paused),true);
 assert.equal(await b.evaluate(()=>window.AmoretTextSyncAuto.status().enabled),false);
 // Start the other device once and let foreground sync deliver new messages.
 await a.evaluate(async s=>{
   const id=s==='ashveil'?window.__eunoia.db.prepare("SELECT id FROM contacts WHERE kind='person' ORDER BY id LIMIT 1").get().id:undefined;
   await window.AmoretTextSyncAuto.start(id);
 },site);
 await a.waitForFunction(()=>window.AmoretTextSyncAuto.status().state==='ready');
 // Exercise actual send path, not an injected database row.
 await b.evaluate(async s=>{
   const ctl=window.AmoretTextSyncAuto;
   if(s==='acheron'){
     settings.replyEnabled=false;await ctl.start();
     sendMessage('real send path regression');
   }else{
     const {db,api}=window.__eunoia;
     const id=ctl.configuration().contactId;
     db.prepare('UPDATE contact_settings SET blocked=1 WHERE contact_id=?').run(id);
     await ctl.start(id);
     await api.sendMessage(id,'real send path regression');
   }
 },site);
 await b.waitForFunction(s=>s==='acheron'?messages.some(m=>m.text==='real send path regression'):!!window.__eunoia.db.prepare("SELECT id FROM chat_messages WHERE text='real send path regression'").get(),site,{timeout:30000});
 let received=false;
 for(let i=0;i<12;i++){
   if((await texts(a)).includes('real send path regression')){received=true;break;}
   await new Promise(r=>setTimeout(r,500));
 }
 assert.equal(received,true,'actual user send must reach other device');
 assert.equal((await texts(a)).filter(t=>t==='real send path regression').length,1);
 await a.evaluate(async s=>{
   if(s==='acheron'){settings.replyEnabled=false;sendMessage('automatic return trip');}
   else {
     const {db,api}=window.__eunoia,id=window.AmoretTextSyncAuto.configuration().contactId;
     db.prepare('UPDATE contact_settings SET blocked=1 WHERE contact_id=?').run(id);
     await api.sendMessage(id,'automatic return trip');
   }
 },site);
 await b.waitForFunction(s=>s==='acheron'?messages.some(m=>m.text==='automatic return trip'):!!window.__eunoia.db.prepare("SELECT id FROM chat_messages WHERE text='automatic return trip'").get(),site,{timeout:6000});
 await a.evaluate(()=>window.AmoretTextSyncAuto.pause());
 // Verify a real ordinary local send is read AND answered even if
 // the cloud is unavailable, while sync stays enabled.
 await b.waitForFunction(()=>!window.AmoretTextSyncAuto.status().busy,{},{timeout:30000});
 cloudUnavailable=true;
 await b.evaluate(async s=>{
   Math.random=()=>0.99;
   const ctl=window.AmoretTextSyncAuto;
   if(s==='acheron'){
     settings.replyDelayMin=20;settings.replyDelayMax=20;settings.allowReadNoReply=false;
     customReplies.splice(0,customReplies.length,'offline reply fixture');
     window.customReplyGroups=[];localStorage.removeItem('disabledReplyItems');
     sendMessage('offline user send fixture');
   }else{
     const {db,api}=window.__eunoia;
     const id=ctl.configuration().contactId;
     db.prepare('UPDATE contact_settings SET blocked=0,reply_min=1,reply_max=1,reply_delay_min=1,reply_delay_max=1,read_no_reply=0,reply_merge_enabled=0,gen_ratio=0,cat_weights=? WHERE contact_id=?').run(JSON.stringify({main:100}),id);
     // Isolate the fixture's one valid reply card from other historical/general cards.
     db.prepare("UPDATE cards SET blocked=1 WHERE scope='contact' AND owner_contact_id=?").run(id);
     db.prepare("INSERT INTO cards(category,scope,owner_contact_id,content,weight,created_at) VALUES('main','contact',?,'offline reply fixture',1,?)").run(id,Math.floor(Date.now()/1000));
     await api.sendMessage(id,'offline user send fixture');
   }
 },site);
 await b.waitForFunction(s=>{
   if(s==='acheron')return messages.some(m=>m.text==='offline user send fixture'&&m.status==='read')&&messages.some(m=>m.sender!=='user'&&m.text==='offline reply fixture');
   const {db}=window.__eunoia;
   return !!db.prepare("SELECT id FROM chat_messages WHERE text='offline user send fixture' AND read_receipt='read'").get()&&!!db.prepare("SELECT id FROM chat_messages WHERE sender='contact' AND text='offline reply fixture'").get();
 },site,{timeout:30000}).catch(async e=>{
   console.error('Offline reply fixture diagnostic:',await b.evaluate(s=>{
     if(s==='acheron')return messages.slice(-8).map(m=>({sender:m.sender,text:m.text,status:m.status}));
     const {db}=window.__eunoia;
     const id=window.AmoretTextSyncAuto.configuration().contactId;
     return {recent:db.prepare('SELECT id,sender,text,read_receipt FROM chat_messages WHERE contact_id=? ORDER BY id DESC LIMIT 8').all(id),queue:JSON.parse(localStorage.getItem('eunoia.replyQueue')||'[]').length};
   },site));throw e;
 });
 assert.equal(await b.evaluate(()=>window.AmoretTextSyncAuto.status().enabled),true);
 cloudUnavailable=false;
 await b.evaluate(()=>window.AmoretTextSyncAuto.pause());
 assert.equal(errors.filter(x=>/amoret|sync|sqlite|localforage/i.test(x)).length,0,'sync-related unhandled browser errors');
 console.log('PASS',site,engine+': two independent browser stores, actual site bridges, encrypted HTTP, offline retry, mutation, reload, reply claim and settings panel');
}finally{
 for(const ctx of contexts)await ctx.close();
 await browser.close();
}
