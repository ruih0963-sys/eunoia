// A checkpoint is inside the authenticated encrypted full snapshot. It contains
// device-independent sync state and local message mappings, never login credentials
// or device-specific reply jobs. Only the exact restored snapshot may seed it.
const HEX=/^[a-f0-9]{64}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const plain=o=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.getPrototypeOf(o)===Object.prototype;
function scope(s){
 try{const a=JSON.parse(s);return Array.isArray(a)&&a.length===3&&Number.isSafeInteger(a[0])&&a[0]>0&&Number.isSafeInteger(a[1])&&a[1]>0&&a[2]==='person';}catch(_){return false;}
}
function dict(o,check){return plain(o)&&Object.entries(o).every(([k,v])=>k.length<=600&&check(k,v));}
export function validateCheckpoint(cp,{userId,site='ashveil',contactId,localScope,conversation}){
 if(!plain(cp)||cp.version!==1||cp.site!==site||cp.userId!==userId||!UUID.test(userId)||
    cp.contactId!==contactId||cp.localScope!==localScope||cp.conversation!==conversation||!scope(localScope)||!scope(conversation)||
    JSON.parse(localScope)[0]!==contactId)throw Error('Checkpoint identity mismatch');
 const j=cp.journal;
 const localKey=k=>{try{const a=JSON.parse(k);return Array.isArray(a)&&a.length===4&&a[0]===conversation&&/^\d+$/.test(a[1])&&Number.isSafeInteger(Number(a[1]))&&Number(a[1])>0&&Number.isSafeInteger(a[2])&&a[2]>=0&&['me','contact'].includes(a[3]);}catch(_){return false;}};
 if(!plain(j)||j.version!==1||!Number.isSafeInteger(j.cursor)||j.cursor<0||
    !dict(j.seen,(k,v)=>localKey(k)&&v===true)||
    !dict(j.historyPublished||{},(k,v)=>localKey(k)&&v===true)||
    (j.historyRepairV1!==undefined&&typeof j.historyRepairV1!=='boolean')||
    !dict(j.identities||{},(k,v)=>localKey(k)&&HEX.test(v))||
    !dict(j.seenCards||{},(k,v)=>HEX.test(k)&&v===true)||
    !dict(j.tombstones||{},(k,v)=>HEX.test(k)&&['delete','recall'].includes(v))||
    !dict(j.cardTombstones||{},(k,v)=>HEX.test(k)&&v===true)||
    !dict(j.profile||{},(k,v)=>HEX.test(v))||
    !Array.isArray(j.outbox)||j.outbox.length>10000||
    !j.outbox.every(r=>plain(r)&&r.site===site&&UUID.test(r.event_id)&&typeof r.envelope==='string'&&r.envelope.length>=40&&r.envelope.length<=1500000)||
    new Set(j.outbox.map(r=>r.event_id)).size!==j.outbox.length)throw Error('Invalid checkpoint journal');
 const mappings=cp.mappings,aliases=cp.aliases;
 if(!Array.isArray(mappings)||!Array.isArray(aliases))throw Error('Invalid checkpoint mappings');
 const mapped=new Map(),global=new Set();
 for(const m of mappings){
   if(!plain(m)||m.contact_id!==contactId||!Number.isSafeInteger(m.local_id)||m.local_id<=0||
      !HEX.test(m.message_id)||!localKey(m.local_key)||Number(JSON.parse(m.local_key)[1])!==m.local_id||
      mapped.has(m.local_id)||global.has(m.message_id))throw Error('Invalid message mapping');
   mapped.set(m.local_id,m);global.add(m.message_id);
 }
 const aliasIds=new Set();
 for(const m of aliases){
   if(!plain(m)||m.conversation!==conversation||!mapped.has(m.local_id)||aliasIds.has(m.local_id)||
      !Number.isSafeInteger(m.source_id)||m.source_id<=0)throw Error('Invalid source alias');
   aliasIds.add(m.local_id);
 }
 // Whitelist journal fields; no reply queues or arbitrary device-local data.
 return {version:1,site,userId,contactId,localScope,conversation,
   mappings:mappings.map(({message_id,contact_id,local_id,local_key})=>({message_id,contact_id,local_id,local_key})),
   aliases:aliases.map(({local_id,conversation,source_id})=>({local_id,conversation,source_id})),
   journal:{version:1,cursor:j.cursor,historyRepairV1:!!j.historyRepairV1,historyPublished:j.historyPublished||{},seen:j.seen,identities:j.identities||{},seenCards:j.seenCards||{},tombstones:j.tombstones||{},
    cardTombstones:j.cardTombstones||{},profile:j.profile||{},outbox:j.outbox.map(({event_id,site,envelope})=>({event_id,site,envelope})),
    conflicts:Number.isSafeInteger(j.conflicts)&&j.conflicts>=0?j.conflicts:0}};
}
export function checkpointRowsMatch(cp,rows){
 const byId=new Map(rows.map(r=>[r.id,r]));
 if(byId.size!==rows.length)return false;
 return cp.mappings.every(m=>{
  const r=byId.get(m.local_id);
  // Missing rows may be deleted; retain the mapping to prevent replay.
  if(!r)return true;
  return r.contact_id===cp.contactId&&m.local_key===JSON.stringify([cp.conversation,String(r.id),r.created_at*1000,r.sender]);
 });
}
