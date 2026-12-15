// Amoret encrypted event transport v1. Not enabled until site adapters are verified.
// Inject the existing backup auth request and nonextractable AES-GCM key.
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', {fatal: true});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABLE = '/rest/v1/amoret_sync_events';
const LIMIT = 100;
const MAX_BYTES = 1000000;
function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192)
    s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
function from64(s) {
  if (typeof s !== 'string' || s.length > 1500000) throw Error('Invalid envelope');
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}
function safeSeq(seq) {
  const n = Number(seq);
  if (!Number.isSafeInteger(n) || n < 0) throw Error('Invalid event sequence');
  return n;
}
function validEventId(id) {
  if (typeof id !== 'string' || !UUID.test(id)) throw Error('Invalid event ID');
  return id.toLowerCase();
}
export function createSyncTransport({site, userId, key, request}) {
  if (!['acheron','ashveil'].includes(site) || !UUID.test(userId) || !key || typeof request !== 'function')
    throw Error('Invalid sync configuration');
  const aad = id => enc.encode(JSON.stringify(['Amoret sync event', 1, userId.toLowerCase(), site, validEventId(id)]));
  function validate(payload) {
    if (!payload || Array.isArray(payload) || typeof payload !== 'object' ||
        payload.version !== 1 || typeof payload.kind !== 'string' || !payload.kind)
      throw Error('Unsupported event payload');
    return payload;
  }
  async function prepare(payload, eventId = crypto.randomUUID()) {
    const id = validEventId(eventId);
    const plain = enc.encode(JSON.stringify(validate(payload)));
    if (plain.length > MAX_BYTES) throw Error('Event too large');
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = new Uint8Array(await crypto.subtle.encrypt(
      {name:'AES-GCM',iv,additionalData:aad(id)}, key, plain));
    const packed = new Uint8Array(13 + cipher.length);
    packed[0] = 1;
    packed.set(iv,1);
    packed.set(cipher,13);
    return {event_id:id, site, envelope:b64(packed)};
  }
  async function decode(row) {
    if (row.site !== site) throw Error('Wrong sync site');
    const id = validEventId(row.event_id);
    const packed = from64(row.envelope);
    if (packed.length < 30 || packed[0] !== 1) throw Error('Unsupported envelope');
    const plain = await crypto.subtle.decrypt(
      {name:'AES-GCM',iv:packed.slice(1,13),additionalData:aad(id)},key,packed.slice(13));
    return {eventId:id, seq:safeSeq(row.seq), payload:validate(JSON.parse(dec.decode(plain)))};
  }
  function path(params) { return TABLE+'?'+new URLSearchParams(params).toString(); }
  // Persist the prepared record to a durable outbox BEFORE publish. Retry exactly
  // the same prepared envelope; an event ID reused with different data is an error.
  async function publish(prepared) {
    if (prepared.site !== site) throw Error('Wrong sync site');
    const id = validEventId(prepared.event_id);
    await decode({...prepared,seq:0});
    await request(path({on_conflict:'user_id,site,event_id'}), {
      method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=minimal'},
      body:{site,event_id:id,envelope:prepared.envelope}
    });
    const rows = await (await request(path({
      select:'site,event_id,seq,envelope',site:'eq.'+site,event_id:'eq.'+id,limit:'1'
    }))).json();
    if (!Array.isArray(rows) || rows.length !== 1 || rows[0].envelope !== prepared.envelope)
      throw Error('Event identity conflict or write not confirmed');
    return safeSeq(rows[0].seq);
  }
  // One PostgREST insert plus one read-back for a bounded history batch.
  // Retry the original encrypted envelopes after a lost or partial response.
  async function publishHistory(batch){
    if(!batch.length||batch.length>40)throw Error('Invalid history batch');
    const ids=[];
    for(const row of batch){
      const {eventId,payload}=await decode({...row,seq:0});
      if(payload.kind!=='message.text.append')throw Error('Invalid history event');
      ids.push(eventId);
    }
    if(new Set(ids).size!==batch.length)throw Error('Duplicate history ID');
    await request(path({on_conflict:'user_id,site,event_id'}),{
      method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=minimal'},
      body:batch.map(({event_id,envelope})=>({site,event_id,envelope}))
    });
    const rows=await (await request(path({select:'event_id,envelope',site:'eq.'+site,
      event_id:'in.('+ids.join(',')+')',limit:String(ids.length)}))).json();
    const confirmed=new Map(rows.map(r=>[r.event_id,r.envelope]));
    if(batch.some(r=>confirmed.get(r.event_id)!==r.envelope))throw Error('History write not confirmed');
  }
  // Only advance the caller's durable cursor after applying ALL returned events
  // successfully and idempotently. A failed decryption must stop, not skip.
  async function pull(after = 0) {
    after = safeSeq(after);
    const rows = await (await request(path({
      select:'site,event_id,seq,envelope',site:'eq.'+site,seq:'gt.'+after,
      order:'seq.asc',limit:String(LIMIT)
    }))).json();
    if (!Array.isArray(rows) || rows.length > LIMIT) throw Error('Invalid event page');
    const events = [];
    let cursor = after;
    for (const row of rows) {
      const event = await decode(row);
      if (event.seq <= cursor) throw Error('Event order invalid');
      events.push(event);
      cursor = event.seq;
    }
    return {events, nextCursor:cursor, hasMore:rows.length === LIMIT};
  }
  return Object.freeze({prepare,publish,publishHistory,pull});
}
