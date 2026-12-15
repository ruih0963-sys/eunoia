import {makeProfileEvent,verifyProfileEvent,fieldDigest} from './amoret-sync-profile.mjs';
// Append-only text sync pilot. Explicit enrollment; no timers or production activation.
import {verifyMutation, makeMutation, createMutationQueue, makeCardEvent, verifyCardEvent, makeCardChange, verifyCardChange} from './amoret-sync-mutations.mjs';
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
function validQuote(q){
  return q===undefined||(q&&typeof q==='object'&&!Array.isArray(q)&&Object.keys(q).every(k=>['text','sender','target'].includes(k))&&typeof q.text==='string'&&q.text.length<=4000&&!/[<>]/.test(q.text)&&typeof q.sender==='string'&&q.sender.length<=300&&!/[<>]/.test(q.sender)&&(q.target===undefined||HEX.test(q.target)));
}
export function assertTextEvent(p) {
  if (!p || p.version !== 1 || p.kind !== 'message.text.append' ||
      typeof p.messageId !== 'string' || !HEX.test(p.messageId) ||
      typeof p.conversation !== 'string' || !p.conversation || p.conversation.length > 300 ||
      typeof p.sender !== 'string' || !p.sender || p.sender.length > 300 ||
      typeof p.text !== 'string' || (!p.text.trim()&&!p.extra?.asset) || p.text.length > 200000 || !validExtra(p.extra) || !validQuote(p.quote) || (p.extra&&p.text.length>20000) ||
      !Number.isSafeInteger(p.time) || p.time < 0 || p.time > 8640000000000000 ||
      typeof p.sourceId !== 'string' || !p.sourceId || p.sourceId.length > 100)
    throw Error('Invalid text sync event');
  return p;
}
export async function makeTextEvent({site,conversation,sender,text,time,sourceId,extra,quote}) {
  const p={version:1,kind:'message.text.append',conversation,sender,text,time,sourceId};
  const parts=[site,conversation,sourceId,time,sender,text];
  if(extra!==undefined){p.extra=extra;parts.push([extra.type,extra.asset??null,extra.duration??null]);}
  if(quote!==undefined){p.quote=quote;parts.push(['quote',quote.text,quote.sender,quote.target??null]);}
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
export function createTextSyncCycle({site,conversation,transport,adapter,journal,repairHistory=false}) {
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
  async function profileHashes(){
    const fields=adapter.snapshotProfile?await adapter.snapshotProfile():{};
    const hashes={};
    for(const [k,v] of Object.entries(fields))hashes[k]=await fieldDigest(site,conversation,k,v);
    return {fields,hashes};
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
      const identities=Object.fromEntries(rows.map(r=>[r.localKey,r.originId||r.event.messageId]));
      const cards=adapter.snapshotCards?await adapter.snapshotCards():[];
      const seenCards=Object.fromEntries(await Promise.all(cards.map(async text=>[(await makeCardEvent({site,conversation,text})).cardId,true])));
      await journal.write({version:1,seen,identities,seenCards,tombstones:{},profile:(await profileHashes()).hashes,cursor:0,outbox:[]});
      return {baseline:rows.length};
    });
  }
  async function tick() {
    return exclusive(async()=>{
      let state=await journal.read();
      if(!state || state.version!==1) throw Error('Enroll before syncing');
      const rows=await snapshot();
      const seen={...state.seen}, identities={...state.identities},seenCards={...state.seenCards},outbox=[...state.outbox],historyPublished={...state.historyPublished};
      for(const row of rows) {
        if(Object.hasOwn(seen,row.localKey)) continue;
        identities[row.localKey]=row.originId||row.event.messageId;
        if(!row.remote&&!state.tombstones?.[row.event.messageId]){outbox.push(await transport.prepare(await verifyTextEvent(site,row.event)));historyPublished[row.localKey]=true;}
        seen[row.localKey]=true;
      }
      if(adapter.snapshotCards){for(const text of await adapter.snapshotCards()){
        const card=await makeCardEvent({site,conversation,text});
        if(!Object.hasOwn(seenCards,card.cardId)){outbox.push(await transport.prepare(card));seenCards[card.cardId]=true;}
      }}
      const {fields,hashes}=await profileHashes();
      if(state.profile)for(const [field,value] of Object.entries(fields)){
        if(Object.hasOwn(state.profile,field)&&state.profile[field]!==hashes[field])
          outbox.push(await transport.prepare(await makeProfileEvent({site,conversation,field,value})));
      }
      state={...state,seen,identities,seenCards,profile:hashes,outbox,historyPublished};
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
      let caughtUp=false;
      for(let page=0;page<5;page++) {
        const result=await transport.pull(state.cursor);
        for(let i=0;i<result.events.length;i++) {
          const entry=result.events[i];
          const raw=entry.payload;
          // Only group contiguous message appends for this conversation. All
          // mutations and tombstones retain their original sequence ordering.
          if(adapter.applyMany&&raw.kind==='message.text.append'&&raw.conversation===conversation&&!state.tombstones?.[raw.messageId]){
            const batch=[],entries=[];
            for(let j=i;j<result.events.length&&batch.length<20;j++){
              const next=result.events[j],p=next.payload;
              if(p.kind!=='message.text.append'||p.conversation!==conversation||state.tombstones?.[p.messageId])break;
              batch.push(await verifyTextEvent(site,p));entries.push(next);
            }
            const applied=await adapter.applyMany(batch);
            if(!Array.isArray(applied)||applied.length!==batch.length||applied.some(x=>typeof x?.localKey!=='string'))throw Error('Remote batch not durably applied');
            const seen={...state.seen},identities={...state.identities};
            for(let j=0;j<applied.length;j++){
              seen[applied[j].localKey]=true;identities[applied[j].localKey]=batch[j].messageId;
              if(applied[j].inserted)received++;
            }
            state={...state,cursor:entries.at(-1).seq,seen,identities};
            await journal.write(state);
            i+=batch.length-1;
            continue;
          }
          const event=raw.kind==='profile.field.set'?await verifyProfileEvent(site,raw):raw.kind==='message.mutate'?await verifyMutation(site,raw):raw.kind==='library.card.change'?await verifyCardChange(site,raw):raw.kind==='library.card.add'?await verifyCardEvent(site,raw):await verifyTextEvent(site,raw);
          if(event.conversation!==conversation){
            state={...state,cursor:entry.seq};
            await journal.write(state);
            continue;
          }
          if(event.kind==='profile.field.set'){
            if(!adapter.applyProfile)throw Error('Profile adapter not ready');
            const current=(await profileHashes()).hashes[event.field];
            // Never overwrite a local change made during a network request.
            if(current!==state.profile?.[event.field]&&current!==event.digest)throw Error('Local settings changed during sync; retry');
            await adapter.applyProfile(event.field,event.value);
            state={...state,cursor:entry.seq,profile:{...state.profile,[event.field]:event.digest}};
            await journal.write(state);continue;
          }
          if(event.kind==='library.card.change'){
            if(!adapter.applyCardChange)throw Error('Card change adapter not ready');
            await adapter.applyCardChange(event.text,event.replacement);
            const seenCards={...state.seenCards,[event.cardId]:true};
            if(event.nextId)seenCards[event.nextId]=true;
            state={...state,cursor:entry.seq,seenCards,cardTombstones:{...state.cardTombstones,[event.cardId]:true}};
            await journal.write(state);continue;
          }
          if(event.kind==='library.card.add'){
            if(state.cardTombstones?.[event.cardId]){state={...state,cursor:entry.seq};await journal.write(state);continue;}
            if(!adapter.applyCard)throw Error('Card adapter not ready');
            await adapter.applyCard(event.text);
            state={...state,cursor:entry.seq,seenCards:{...state.seenCards,[event.cardId]:true}};
            await journal.write(state);continue;
          }
          if(event.kind==='message.mutate'){
            const terminal=state.tombstones?.[event.target];
            if(terminal==='delete'||(terminal==='recall'&&event.op==='edit')){
              state={...state,cursor:entry.seq};await journal.write(state);continue;
            }
            if(!adapter.applyMutation)throw Error('Mutation adapter not ready');
            const changed=await adapter.applyMutation(event);
            const tombstones={...state.tombstones};
            if(event.op==='delete'||event.op==='recall')tombstones[event.target]=event.op;
            state={...state,cursor:entry.seq,tombstones,
              ...(changed?.localKey?{seen:{...state.seen,[changed.localKey]:true},identities:{...state.identities,[changed.localKey]:event.target}}:{}),
              conflicts:(state.conflicts||0)+(changed?.missing&&event.op!=='delete'?1:0)};
            await journal.write(state);continue;
          }
          if(state.tombstones?.[event.messageId]){
            state={...state,cursor:entry.seq};await journal.write(state);continue;
          }
          const applied=await adapter.apply(event);
          if(!applied || typeof applied.localKey!=='string')
            throw Error('Remote message not durably applied');
          state={...state,cursor:entry.seq,seen:{...state.seen,[applied.localKey]:true},identities:{...state.identities,[applied.localKey]:event.messageId}};
          await journal.write(state); // advance only after durable apply
          if(applied.inserted)received++;
        }
        if(!result.hasMore){caughtUp=true;break;}
      }
      // Old enrollment marked existing local history as seen without uploading it.
      // Repair only currently present, unchanged, supported messages, never a
      // historical snapshot of a deleted row. Pull first to honor cloud tombstones.
      // A batch is durably queued before transmission, just like normal messages.
      if(repairHistory&&caughtUp&&!state.historyRepairV1){
        const present=await snapshot(),published={...state.historyPublished},pending=[];
        let remaining=0;
        for(const row of present){
          if(published[row.localKey])continue;
          const id=row.event.messageId,original=state.identities?.[row.localKey];
          if((row.remote&&!row.historicalAlias)||original!==id||
             row.originId&&row.originId!==id||state.tombstones?.[id]){
            published[row.localKey]=true;continue;
          }
          if(pending.length>=40){remaining++;continue;}
          pending.push(await transport.prepare(await verifyTextEvent(site,row.event)));
          published[row.localKey]=true;
        }
        state={...state,historyPublished:published,historyRepairV1:remaining===0,
          outbox:[...state.outbox,...pending]};
        await journal.write(state);
        while(state.outbox.length){
          await transport.publish(state.outbox[0]);
          state={...state,outbox:state.outbox.slice(1)};
          await journal.write(state);sent++;
        }
        // Avoid retaining a second per-message index once the backfill is done.
        if(state.historyRepairV1&&Object.keys(state.historyPublished||{}).length){
          state={...state,historyPublished:{}};await journal.write(state);
        }
      }
      return {sent,received,cursor:state.cursor,conflicts:state.conflicts||0,historyRepairPending:repairHistory&&!state.historyRepairV1};
    });
  }
  async function mutate(sourceId,op,value){
    return exclusive(async()=>{
      const state=await journal.read();
      if(!state||state.version!==1)throw Error('Enroll before mutating');
      const row=(await snapshot()).find(r=>(r.localSourceId??r.event.sourceId)===String(sourceId));
      if(!row)return {unsupported:true};
      const target=row.originId||state.identities?.[row.localKey]||row.event.messageId;
      if(state.tombstones?.[target])throw Error('Message already removed');
      const event=await makeMutation({site,base:row.event,target,op,value});
      await createMutationQueue({journal,transport,site,conversation}).enqueue(event,row);
      const result=await adapter.applyMutation(event);
      if(result?.missing)throw Error('Mutation queued but local target needs verification');
      return {...result,queued:true};
    });
  }
  async function mutateCard(text,replacement=null){
    return exclusive(async()=>{
      if(!adapter.applyCardChange||!adapter.snapshotCards)return {unsupported:true};
      const state=await journal.read();
      if(!state||state.version!==1)throw Error('Enroll before mutating cards');
      const cards=await adapter.snapshotCards();
      if(!cards.includes(text))return {unsupported:true};
      if(replacement!==null&&cards.includes(replacement))throw Error('Replacement card already exists');
      const p=await makeCardChange({site,conversation,text,replacement});
      if(state.cardTombstones?.[p.cardId]||p.nextId&&state.cardTombstones?.[p.nextId])throw Error('Card identity previously deleted; needs review');
      if(adapter.validateCardChange)await adapter.validateCardChange(text,replacement);
      const seenCards={...state.seenCards,[p.cardId]:true};
      if(p.nextId)seenCards[p.nextId]=true;
      await journal.write({...state,seenCards,outbox:[...state.outbox,await transport.prepare(p)]});
      await adapter.applyCardChange(text,replacement);
      return {queued:true};
    });
  }
  return Object.freeze({enroll,tick,mutate,mutateCard});
}
