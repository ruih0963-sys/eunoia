import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createSyncTransport } from './amoret-sync-transport.mjs';
if (!globalThis.crypto) Object.defineProperty(globalThis,'crypto',{value:webcrypto});
const userId='00000000-0000-4000-8000-000000000001';
async function setup() {
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const rows=[];
  let failAfterWrite=false;
  const request=async (path,options={})=>{
    const p=new URL(path,'https://example.invalid').searchParams;
    if (options.method==='POST') {
      const row=options.body;
      if (!rows.some(r=>r.event_id===row.event_id&&r.site===row.site))
        rows.push({...row,seq:rows.length+1});
      if (failAfterWrite) {failAfterWrite=false;throw Error('simulated lost response');}
      return {};
    }
    const site=p.get('site')?.slice(3);
    const id=p.get('event_id')?.slice(3);
    const after=Number(p.get('seq')?.slice(3)||0);
    return {json:async()=>rows.filter(r=>r.site===site&&(!id||r.event_id===id)&&r.seq>after).slice(0,Number(p.get('limit')))};
  };
  return {rows, key, request, loseNextResponse:()=>{failAfterWrite=true;}, transport:createSyncTransport({site:'acheron',userId,key,request})};
}
const payload={version:1,kind:'message.append',text:'测试：你好'};
test('encrypt, publish, pull and retry without duplicate',async()=>{
  const {transport,rows,loseNextResponse}=await setup();
  const prepared=await transport.prepare(payload);
  assert.ok(!prepared.envelope.includes(payload.text));
  loseNextResponse();
  await assert.rejects(transport.publish(prepared),/lost response/);
  assert.equal(await transport.publish(prepared),1);
  assert.equal(await transport.publish(prepared),1);
  assert.equal(rows.length,1);
  const page=await transport.pull();
  assert.deepEqual(page.events[0].payload,payload);
  assert.equal(page.nextCursor,1);
  assert.equal((await transport.pull(1)).events.length,0);
});
test('same ID with different envelope is rejected',async()=>{
  const {transport}=await setup();
  const a=await transport.prepare(payload);
  await transport.publish(a);
  const b=await transport.prepare({...payload,text:'changed'},a.event_id);
  await assert.rejects(transport.publish(b),/identity conflict/);
});
test('tamper and wrong user key binding stop the page',async()=>{
  const {transport,rows,key,request}=await setup();
  await transport.publish(await transport.prepare(payload));
  const other=createSyncTransport({site:'acheron',userId:'00000000-0000-4000-8000-000000000002',key,request});
  await assert.rejects(other.pull());
  const bytes=Buffer.from(rows[0].envelope,'base64');
  bytes[bytes.length-1]^=1;
  rows[0].envelope=bytes.toString('base64');
  await assert.rejects(transport.pull());
});
test('site isolation and invalid cursor',async()=>{
  const {transport,key,request}=await setup();
  await transport.publish(await transport.prepare(payload));
  const ash=createSyncTransport({site:'ashveil',userId,key,request});
  assert.equal((await ash.pull()).events.length,0);
  await assert.rejects(ash.publish(await transport.prepare(payload)),/Wrong sync site/);
  await assert.rejects(transport.pull(-1),/sequence/);
});
