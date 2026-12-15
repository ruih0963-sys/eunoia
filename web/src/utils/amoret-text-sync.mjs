// Append-only text sync pilot. Explicit enrollment; no timers or production activation.
const HEX = /^[0-9a-f]{64}$/;
const enc = new TextEncoder();
// Only bounded self-contained raster data URLs; no SVG, remote URLs or blob references.
export function safeImage(value){return typeof value==='string'&&value.length<=550000&&/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);}
export function safeVoice(value){return typeof value==='string'&&value.length<=550000&&/^data:audio\/(?:mpeg|mp3|wav|ogg|aac|mp4|webm);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);}
function validExtra(extra){
 if(extra===undefined)return true;
 if(!extra||typeof extra!=='object'||Array.isArray(extra))return false;
 if(!['card','image','sticker','voice'].includes(extra.type))return false;
 if(Object.keys(extra).some(k=>!['type','asset','duration'].includes(k)))return false;
 if(extra.type==='card')return extra.asset===undefined&&extra.duration===undefined;
 if(extra.type==='voice')return safeVoice(extra.asset)&&Number.isFinite(extra.duration)&&extra.duration>0&&extra.duration<=86400;
 return safeImage(extra.asset)&&extra.duration===undefined;
}
export async function messageIdentity(parts) {
  const bytes = await crypto.subtle.digest('SHA-256', enc.encode(JSON.stringify(parts)));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
}
export function assertTextEvent(p) {
  if (!p || p.version !== 1 || p.kind !== 'message.text.append' ||
      typeof p.messageId !== 'string' || !HEX.test(p.messageId) ||
      typeof p.conversation !== 'string' || !p.conversation || p.conversation.length > 300 ||
      typeof p.sender !== 'string' || !p.sender || p.sender.length > 300 ||
      typeof p.text !== 'string' || (!p.text.trim()&&!p.extra?.asset) || p.text.length > 200000 || !validExtra(p.extra) || (p.extra&&p.text.length>20000) ||
      !Number.isSafeInteger(p.time) || p.time < 0 || p.time > 8640000000000000 ||
      typeof p.sourceId !== 'string' || !p.sourceId || p.sourceId.length > 100)
    throw Error('Invalid text sync event');
  return p;
}
export async function makeTextEvent({site,conversation,sender,text,time,sourceId,extra}) {
  const p={version:1,kind:'message.text.append',conversation,sender,text,time,sourceId};
  const parts=[site,conversation,sourceId,time,sender,text];
  if(extra!==undefined){p.extra=extra;parts.push([extra.type,extra.asset??null,extra.duration??null]);}
  p.messageId=await messageIdentity(parts);
  return assertTextEvent(p);
}
export async function verifyTextEvent(site,p) {
  assertTextEvent(p);
  if ((await makeTextEvent({site,...p})).messageId!==p.messageId)
    throw Error('Message identity mismatch');
  return p;
}
// journal.read/write must be durable and scoped to account, site and installation.
// Caller must serialize cycles. Source adapter returns localKey, event, remote.
export function createTextSyncCycle({site,conversation,transport,adapter,journal}) {
  if(typeof conversation!=='string'||!conversation||conversation.length>300)throw Error('Invalid conversation scope');
  let running=false;
  async function snapshot(){
    const rows=await adapter.snapshot();
    const keys=new Set();
    for(const row of rows){
      if(typeof row.localKey!=='string'||!row.localKey||keys.has(row.localKey))throw Error('Ambiguous local message identity');
      if(row.event.conversation!==conversation)throw Error('Conversation scope mismatch');
      keys.add(row.localKey);
    }
    return rows;
  }
  async function exclusive(fn) {
    if(running) throw Error('Sync cycle already running');
    running=true;
    try{return await fn();}finally{running=false;}
  }
  async function enroll() {
    return exclusive(async()=>{
      if(await journal.read()) throw Error('Already enrolled');
      const rows=await snapshot();
      const seen=Object.fromEntries(rows.map(r=>[r.localKey,true]));
      await journal.write({version:1,seen,cursor:0,outbox:[]});
      return {baseline:rows.length};
    });
  }
  async function tick() {
    return exclusive(async()=>{
      let state=await journal.read();
      if(!state || state.version!==1) throw Error('Enroll before syncing');
      const rows=await snapshot();
      const seen={...state.seen}, outbox=[...state.outbox];
      for(const row of rows) {
        if(Object.hasOwn(seen,row.localKey)) continue;
        if(!row.remote) outbox.push(await transport.prepare(await verifyTextEvent(site,row.event)));
        seen[row.localKey]=true;
      }
      state={...state,seen,outbox};
      await journal.write(state); // durable before network
      let sent=0,received=0;
      while(state.outbox.length) {
        await transport.publish(state.outbox[0]);
        state={...state,outbox:state.outbox.slice(1)};
        await journal.write(state);
        sent++;
      }
      // Each conversation has a separate journal/cursor. Other conversations are ignored
      // here, never consumed on behalf of their own journal.
      for(let page=0;page<5;page++) {
        const result=await transport.pull(state.cursor);
        for(const entry of result.events) {
          const event=await verifyTextEvent(site,entry.payload);
          if(event.conversation!==conversation){
            state={...state,cursor:entry.seq};
            await journal.write(state);
            continue;
          }
          const applied=await adapter.apply(event);
          if(!applied || typeof applied.localKey!=='string')
            throw Error('Remote message not durably applied');
          state={...state,cursor:entry.seq,seen:{...state.seen,[applied.localKey]:true}};
          await journal.write(state); // advance only after durable apply
          if(applied.inserted)received++;
        }
        if(!result.hasMore)break;
      }
      return {sent,received,cursor:state.cursor};
    });
  }
  return Object.freeze({enroll,tick});
}
