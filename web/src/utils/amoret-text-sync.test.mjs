import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {createTextSyncCycle,makeTextEvent} from './amoret-text-sync.mjs';
import {createSyncTransport} from './amoret-sync-transport.mjs';
if(!globalThis.crypto)Object.defineProperty(globalThis,'crypto',{value:webcrypto});
const uid='00000000-0000-4000-8000-000000000001';
function journal(){
 let state;
 return {read:async()=>structuredClone(state),write:async x=>{state=structuredClone(x);}};
}
async function network(site){
 const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 const rows=[];let lose=false;
 const request=async(path,options={})=>{
  const p=new URL(path,'https://example.invalid').searchParams;
  if(options.method==='POST'){
   for(const row of [options.body].flat()){
   if(!rows.some(x=>x.event_id===row.event_id&&x.site===row.site))rows.push({...row,seq:rows.length+1});
   }
   if(lose){lose=false;throw Error('offline after upload');}
   return {};
  }
  const filter=p.get('event_id');
  const ids=filter?.startsWith('in.(')?filter.slice(4,-1).split(','):filter?[filter.slice(3)]:null;
  const s=p.get('site')?.slice(3), after=Number(p.get('seq')?.slice(3)||0);
  return {json:async()=>rows.filter(r=>r.site===s&&(!ids||ids.includes(r.event_id))&&r.seq>after).slice(0,Number(p.get('limit')))};
 };
 return {rows,lose:()=>{lose=true},transport:()=>createSyncTransport({site,userId:uid,key,request})};
}
async function runTest(site,conversation,makeDevice){
 const net=await network(site);
 const a=makeDevice(),b=makeDevice();
 const ja=journal(),jb=journal();
 const ac=createTextSyncCycle({site,conversation,transport:net.transport(),adapter:a.adapter,journal:ja});
 const bc=createTextSyncCycle({site,conversation,transport:net.transport(),adapter:b.adapter,journal:jb});
 assert.deepEqual(await ac.enroll(),{baseline:1});
 assert.deepEqual(await bc.enroll(),{baseline:1});
 assert.equal(net.rows.length,0);
 a.send('手机新消息');
 b.send('电脑新消息');
 net.lose();
 await assert.rejects(ac.tick(),/offline/);
 assert.equal((await ja.read()).outbox.length,1);
 await bc.tick();
 await ac.tick();
 await bc.tick();
 assert.equal(net.rows.length,2);
 assert.deepEqual(a.texts().sort(),['手机新消息','电脑新消息','旧消息'].sort());
 assert.deepEqual(b.texts().sort(),a.texts().sort());
 await ac.tick();await bc.tick();
 assert.equal(net.rows.length,2);
 assert.equal(a.texts().length,3);
 assert.equal(b.texts().length,3);
 a.send('断网后补齐');
 await ac.tick();
 b.failNextSave();
 const old=(await jb.read()).cursor;
 await assert.rejects(bc.tick(),/flush failed/);
 assert.equal((await jb.read()).cursor,old);
 await bc.tick();
 assert.equal(b.texts().filter(x=>x==='断网后补齐').length,1);
 assert.equal(net.rows.length,3);
}
import {DatabaseSync} from 'node:sqlite';
import {createAshveilTextAdapter} from './amoret-ashveil-adapter.mjs';
const site='ashveil',conversation=JSON.stringify([1,123,'person']);
function makeDevice(){
 const raw=new DatabaseSync(':memory:');
 raw.exec(`CREATE TABLE contacts(id INTEGER PRIMARY KEY,kind TEXT,created_at INTEGER,name TEXT,pronoun TEXT);
 INSERT INTO contacts VALUES(1,'person',123,'原名','');
 CREATE TABLE contact_settings(contact_id INTEGER PRIMARY KEY,reply_delay_min INTEGER DEFAULT 3);
 INSERT INTO contact_settings(contact_id) VALUES(1);
 CREATE TABLE contact_desktop(contact_id INTEGER PRIMARY KEY,memo TEXT DEFAULT '',sign TEXT DEFAULT '');
 INSERT INTO contact_desktop(contact_id) VALUES(1);
 CREATE TABLE cards(id INTEGER PRIMARY KEY,category TEXT,scope TEXT,owner_contact_id INTEGER,content TEXT,asset_path TEXT,group_id INTEGER,blocked INTEGER DEFAULT 0,weight REAL,created_at INTEGER);
 CREATE TABLE favorites(id INTEGER PRIMARY KEY,message_id INTEGER,contact_id INTEGER,sender TEXT,content_type TEXT,text TEXT,asset_path TEXT,quote_text TEXT,quote_image TEXT,created_at INTEGER,fav_by TEXT);
 CREATE TABLE chat_messages(id INTEGER PRIMARY KEY AUTOINCREMENT,contact_id INTEGER,sender TEXT,
 content_type TEXT DEFAULT 'text',text TEXT,asset_path TEXT,duration INTEGER,card_id INTEGER,author_member_id INTEGER,
 quote_id INTEGER,quote_text TEXT DEFAULT '',quote_image TEXT DEFAULT '',recalled INTEGER DEFAULT 0,
 created_at INTEGER,read_receipt TEXT,read INTEGER);
 INSERT INTO chat_messages(contact_id,sender,text,created_at) VALUES(1,'me','旧消息',1);`);
 const db={exec:s=>raw.exec(s),prepare:s=>raw.prepare(s),
 transaction:fn=>()=>{raw.exec('BEGIN');try{const v=fn();raw.exec('COMMIT');return v;}catch(e){raw.exec('ROLLBACK');throw e;}}};
 let fail=false;
 const adapter=createAshveilTextAdapter({db,contactId:1,isReady:()=>true,flush:async()=>{if(fail){fail=false;return false;}return true;}});
 return {adapter,db,send:text=>db.prepare("INSERT INTO chat_messages(contact_id,sender,text,created_at) VALUES(1,'me',?,2)").run(text),
 texts:()=>db.prepare('SELECT text FROM chat_messages').all().map(x=>x.text),failNextSave:()=>{fail=true;}};
}
test('Ashveil real SQLite: colliding local IDs, retry, dedupe and durable cursor',()=>runTest(site,conversation,makeDevice));
test('Ashveil: mismatched contact or sender cannot insert',async()=>{
 const d=makeDevice();
 const p=await makeTextEvent({site,conversation:'other',sender:'me',text:'wrong',time:2000,sourceId:'2'});
 await assert.rejects(d.adapter.apply(p),/different contact/);
 assert.equal(d.texts().length,1);
});

test('Ashveil: real SQLite card, sticker and bounded audio exchange without card foreign IDs',async()=>{
 const net=await network(site),a=makeDevice(),b=makeDevice();
 const cycle=d=>createTextSyncCycle({site,conversation,transport:net.transport(),adapter:d.adapter,journal:journal()});
 const ac=cycle(a),bc=cycle(b);await ac.enroll();await bc.enroll();
 const asset="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=", audio='data:audio/mpeg;base64,SUQz';
 const add=a.db.prepare("INSERT INTO chat_messages(contact_id,sender,content_type,text,asset_path,duration,card_id,created_at) VALUES(1,'contact',?,?,?,?,?,3)");
 add.run('card','文字字卡','',null,900);add.run('sticker','',asset,null,901);add.run('voice','语音',audio,2,902);
 await ac.tick();await bc.tick();await bc.tick();assert.equal(net.rows.length,3);
 const got=b.db.prepare("SELECT content_type,text,asset_path,duration,card_id FROM chat_messages WHERE sender='contact' ORDER BY id").all();
 assert.equal(got.length,3);assert.equal(got[0].content_type,'card');assert.equal(got[0].text,'文字字卡');assert.equal(got[0].card_id,null);
 assert.equal(got[1].asset_path,asset);assert.equal(got[2].asset_path,audio);assert.equal(got[2].duration,2);
});

import {makeMutation} from './amoret-sync-mutations.mjs';
test('Mutations: edit, favorite, delete and terminal tombstone against old append replay',async()=>{
 const net=await network(site),a=makeDevice(),b=makeDevice(),ja=journal(),jb=journal();
 const cycle=(d,j)=>createTextSyncCycle({site,conversation,transport:net.transport(),adapter:d.adapter,journal:j});
 const ac=cycle(a,ja),bc=cycle(b,jb);await ac.enroll();await bc.enroll();
 a.send('原始文字');await ac.tick();await bc.tick();
 const row=(await a.adapter.snapshot()).find(x=>x.event.text==='原始文字');
 const localId=row.event.sourceId;
 await ac.mutate(localId,'edit','编辑文字');await ac.tick();await bc.tick();
 assert.ok(b.texts().includes('编辑文字'));assert.ok(!b.texts().includes('原始文字'));
 await ac.mutate(localId,'favorite',true);await ac.tick();await bc.tick();
 assert.equal(b.db.prepare("SELECT count(*) AS n FROM favorites WHERE text='编辑文字'").get().n,1);
 await ac.mutate(localId,'delete',null);await ac.tick();await bc.tick();
 assert.ok(!b.texts().includes('编辑文字'));
 await net.transport().publish(await net.transport().prepare(row.event));
 await ac.tick();await bc.tick();assert.ok(!b.texts().includes('原始文字'));assert.ok(!b.texts().includes('编辑文字'));
});
test('Quote previews and additive library cards are transferred without duplicate insert',async()=>{
 const net=await network(site),a=makeDevice(),b=makeDevice(),ja=journal(),jb=journal();
 const cycle=(d,j)=>createTextSyncCycle({site,conversation,transport:net.transport(),adapter:d.adapter,journal:j});
 const ac=cycle(a,ja),bc=cycle(b,jb);await ac.enroll();await bc.enroll();
 a.db.prepare("INSERT INTO chat_messages(contact_id,sender,text,created_at,quote_id,quote_text) VALUES(1,'me','引用回复',3,1,'旧消息')").run();a.db.prepare("INSERT INTO cards(category,scope,owner_contact_id,content) VALUES('main','contact',1,'新增字卡')").run();
 await ac.tick();await bc.tick();await bc.tick();
 assert.equal(b.db.prepare("SELECT quote_text FROM chat_messages WHERE text='引用回复'").get().quote_text,'旧消息');assert.equal(b.db.prepare("SELECT count(*) AS n FROM cards WHERE content='新增字卡'").get().n,1);
 assert.equal(net.rows.length,2);
});

test('Ashveil recall clears source and remains terminal against an edit',async()=>{
 const net=await network(site),a=makeDevice(),b=makeDevice();
 const ac=createTextSyncCycle({site,conversation,transport:net.transport(),adapter:a.adapter,journal:journal()});
 const bc=createTextSyncCycle({site,conversation,transport:net.transport(),adapter:b.adapter,journal:journal()});
 await ac.enroll();await bc.enroll();a.send('待撤回');await ac.tick();await bc.tick();
 const row=(await a.adapter.snapshot()).find(x=>x.event.text==='待撤回');
 await ac.mutate(row.event.sourceId,'recall',null);await ac.tick();await bc.tick();
 const rec=b.db.prepare('SELECT text,recalled FROM chat_messages WHERE id=2').get();assert.equal(rec.text,'');assert.equal(rec.recalled,1);
 const event=await makeMutation({site,base:row.event,target:row.event.messageId,op:'edit',value:'不应复活'});
 await net.transport().publish(await net.transport().prepare(event));await bc.tick();
 assert.equal(b.db.prepare('SELECT text FROM chat_messages WHERE id=2').get().text,'');
});

import {makeProfileEvent} from './amoret-sync-profile.mjs';
test('Independent contact settings converge without overwriting unchanged fields or echoing',async()=>{
 const net=await network(site),a=makeDevice(),b=makeDevice();
 const cycle=d=>createTextSyncCycle({site,conversation,transport:net.transport(),adapter:d.adapter,journal:journal()});
 const ac=cycle(a),bc=cycle(b);await ac.enroll();await bc.enroll();
 a.db.prepare('UPDATE contacts SET name=? WHERE id=1').run('新名字');b.db.prepare('UPDATE contact_settings SET reply_delay_min=5 WHERE contact_id=1').run();
 await ac.tick();await bc.tick();await ac.tick();await bc.tick();
 assert.deepEqual(await a.adapter.snapshotProfile(),await b.adapter.snapshotProfile());
 assert.equal(b.db.prepare('SELECT name FROM contacts WHERE id=1').get().name,'新名字');assert.equal(a.db.prepare('SELECT reply_delay_min FROM contact_settings WHERE contact_id=1').get().reply_delay_min,5);
 assert.equal(net.rows.length,2);
 await assert.rejects(makeProfileEvent({site,conversation,field:'apiKey',value:'secret'}),/Invalid/);
});

import {makeCardEvent} from './amoret-sync-mutations.mjs';
test('Explicit card edit/delete and replay of old addition',async()=>{
 const net=await network(site),a=makeDevice(),b=makeDevice();
 const cycle=d=>createTextSyncCycle({site,conversation,transport:net.transport(),adapter:d.adapter,journal:journal()});
 const ac=cycle(a),bc=cycle(b);await ac.enroll();await bc.enroll();
 a.db.prepare("INSERT INTO cards(category,scope,owner_contact_id,content) VALUES('main','contact',1,'待编辑字卡')").run();
 await ac.tick();await bc.tick();
 await ac.mutateCard('待编辑字卡','编辑后的字卡');await ac.tick();await bc.tick();
 assert.ok((await b.adapter.snapshotCards()).includes('编辑后的字卡'));
 assert.ok(!(await b.adapter.snapshotCards()).includes('待编辑字卡'));
 await ac.mutateCard('编辑后的字卡',null);await ac.tick();await bc.tick();
 const event=await makeCardEvent({site,conversation,text:'待编辑字卡'});
 await net.transport().publish(await net.transport().prepare(event));
 await bc.tick();assert.ok(!(await b.adapter.snapshotCards()).includes('待编辑字卡'));
 assert.ok(!(await b.adapter.snapshotCards()).includes('编辑后的字卡'));
});
test('Own-message favorite can be removed on both devices',async()=>{
 const net=await network(site),a=makeDevice(),b=makeDevice();
 const cycle=d=>createTextSyncCycle({site,conversation,transport:net.transport(),adapter:d.adapter,journal:journal()});
 const ac=cycle(a),bc=cycle(b);await ac.enroll();await bc.enroll();
 a.send('收藏取消测试');await ac.tick();await bc.tick();
 const row=(await a.adapter.snapshot()).find(x=>x.event.text==='收藏取消测试');
 await ac.mutate(row.event.sourceId,'favorite',true);await ac.tick();await bc.tick();
 await ac.mutate(row.event.sourceId,'favorite',false);await ac.tick();await bc.tick();
 assert.equal(b.db.prepare("SELECT count(*) AS n FROM favorites WHERE text='收藏取消测试'").get().n,0);
});
test('Persona or contact memo fields sync without changing unrelated settings',async()=>{
 const net=await network(site),a=makeDevice(),b=makeDevice();
 const cycle=d=>createTextSyncCycle({site,conversation,transport:net.transport(),adapter:d.adapter,journal:journal()});
 const ac=cycle(a),bc=cycle(b);await ac.enroll();await bc.enroll();
 a.db.prepare('UPDATE contact_desktop SET memo=?,sign=? WHERE contact_id=1').run('记住约定','签名');
 await ac.tick();await bc.tick();
 assert.deepEqual({...b.db.prepare('SELECT memo,sign FROM contact_desktop WHERE contact_id=1').get()},{memo:'记住约定',sign:'签名'});
 assert.equal(net.rows.length,2);
});

test('Legacy mapped message keeps original cloud identity through edits from both devices and deletion',async()=>{
 const a=makeDevice(),b=makeDevice(),net=await network(site);
 const remote=a.db.prepare('SELECT * FROM chat_messages').all();
 b.db.prepare('UPDATE chat_messages SET id=99 WHERE id=1').run();
 b.db.prepare('UPDATE contacts SET created_at=987 WHERE id=1').run();
 const migrated=createAshveilTextAdapter({db:b.db,contactId:1,canonicalConversation:conversation,isReady:()=>true,flush:async()=>true});
 await migrated.seedLegacy([{localId:99,remoteId:1}],remote,()=>true);
 assert.equal(b.db.prepare('SELECT id FROM chat_messages').get().id,99);
 const ac=createTextSyncCycle({site,conversation,transport:net.transport(),adapter:a.adapter,journal:journal()});
 const bc=createTextSyncCycle({site,conversation,transport:net.transport(),adapter:migrated,journal:journal()});
 await ac.enroll();await bc.enroll();
 await bc.mutate(99,'edit','迁移后修改');await bc.tick();await ac.tick();
 assert.deepEqual(a.texts(),['迁移后修改']);assert.deepEqual(b.texts(),a.texts());
 await ac.mutate(1,'favorite',true);await ac.tick();await bc.tick();
 assert.equal(b.db.prepare('SELECT message_id FROM favorites').get().message_id,99);
 await ac.mutate(1,'delete',null);await ac.tick();await bc.tick();
 assert.deepEqual(b.texts(),[]);assert.deepEqual(a.texts(),[]);
});

test('repair pre-enrollment histories that differ, deduplicate shared rows, preserve cloud deletes and restart progress',async()=>{
 const a=makeDevice(),b=makeDevice(),net=await network(site),ja=journal(),jb=journal();
 a.send('仅电脑已有');b.send('仅手机已有');
 const oldA=createTextSyncCycle({site,conversation,transport:net.transport(),adapter:a.adapter,journal:ja});
 const oldB=createTextSyncCycle({site,conversation,transport:net.transport(),adapter:b.adapter,journal:jb});
 await oldA.enroll();await oldB.enroll();
 assert.equal(net.rows.length,0);
 const repair=(d,j)=>createTextSyncCycle({site,conversation,transport:net.transport(),adapter:d.adapter,journal:j,repairHistory:true});
 const ac=repair(a,ja),bc=repair(b,jb);
 net.lose();await assert.rejects(ac.tick(),/offline/);
 assert.ok((await ja.read()).outbox.length>0);
 await ac.tick();await bc.tick();await ac.tick();await bc.tick();
 const expected=['旧消息','仅电脑已有','仅手机已有'].sort();
 assert.deepEqual(a.texts().sort(),expected);assert.deepEqual(b.texts().sort(),expected);
 assert.equal((await ja.read()).historyRepairV1,true);assert.equal((await jb.read()).historyRepairV1,true);
 const row=(await a.adapter.snapshot()).find(x=>x.event.text==='仅电脑已有');
 await ac.mutate(row.localSourceId??row.event.sourceId,'delete',null);
 await ac.tick();await bc.tick();
 assert.ok(!b.texts().includes('仅电脑已有'));
 const count=net.rows.length;await repair(a,ja).tick();await repair(b,jb).tick();
 assert.equal(net.rows.length,count);
 assert.ok(!a.texts().includes('仅电脑已有')&&!b.texts().includes('仅电脑已有'));
});

test('large catch-up flushes per page and retries a failed page without duplicates',async()=>{
 const net=await network(site),a=makeDevice(),b=makeDevice(),j=journal();
 const sender=createTextSyncCycle({site,conversation,transport:net.transport(),adapter:a.adapter,journal:journal()});
 const batches=[];
 const adapter={...b.adapter,applyBatch:events=>{batches.push(events.length);return b.adapter.applyBatch(events);}};
 const receiver=createTextSyncCycle({site,conversation,transport:net.transport(),adapter,journal:j});
 await sender.enroll();await receiver.enroll();
 for(let i=0;i<105;i++)a.send('catch-up '+i);
 await sender.tick();
 b.failNextSave();
 await assert.rejects(receiver.tick(),/flush failed/);
 assert.equal((await j.read()).cursor,0);
 assert.equal((await receiver.tick()).cursor,105);
 assert.deepEqual(batches,[100,100,5]);
 assert.deepEqual(b.texts().sort(),a.texts().sort());
});

test('first repair uploads recent history first and catches up without echo',async()=>{
 const net=await network(site),a=makeDevice(),b=makeDevice();
 for(let i=0;i<52;i++)a.send('recent '+i);
 const create=d=>createTextSyncCycle({site,conversation,transport:net.transport(),adapter:d.adapter,journal:journal(),repairHistory:true});
 const ac=create(a),bc=create(b);
 await ac.enroll();await bc.enroll();
 assert.equal((await ac.tick()).historyRepairPending,true);
 await bc.tick();
 assert.ok(b.texts().includes('recent 51'));
 assert.ok(!b.texts().includes('recent 0'));
 await ac.tick();await bc.tick();
 assert.deepEqual(a.texts().sort(),b.texts().sort());
});
