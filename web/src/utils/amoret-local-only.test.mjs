import test from 'node:test';
import assert from 'node:assert/strict';
import {createPilotController} from './amoret-local-only.mjs';
test('old enrollment cannot resume; local replies work without network',async()=>{
  const key='amoret-text-sync-auto-v1:acheron';
  const map=new Map([[key,'old scope'],['chat-history','keep']]);
  const storage={setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  const forbidden=()=>{throw Error('network/scheduler must not run')};
  const c=createPilotController({site:'acheron',storage,run:forbidden,access:forbidden,prepare:forbidden});
  assert.equal(map.has(key),false);assert.equal(map.get(key+':disabled'),'1');
  assert.equal(map.get('chat-history'),'keep');
  c.resume();c.syncNow();assert.equal(await c.autoStart(),false);
  await assert.rejects(c.start(),/removed/);
  assert.equal(c.managed(),false);assert.equal(c.configuration(),null);
  assert.equal(c.status().enabled,false);
  assert.equal(await c.reply([],()=>42),42);
  assert.equal(await c.background([],100,()=>43),43);
  assert.equal(await c.queueReply([],{},()=>44),44);
  assert.equal(await c.reply([],forbidden,()=>false),false);
});
test('storage failure does not block replies',async()=>{
  const c=createPilotController({site:'ashveil',storage:{setItem(){throw Error('storage unavailable')}}});
  assert.equal(await c.reply([],()=>true),true);
});
