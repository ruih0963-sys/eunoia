import {makeTextEvent,verifyTextEvent} from './amoret-text-sync.mjs';
const SITE='ashveil';
const WHERE="m.content_type='text' AND m.sender IN ('me','contact') AND m.text IS NOT NULL AND trim(m.text)<>'' AND length(m.text)<=200000 AND m.asset_path IS NULL AND m.card_id IS NULL AND m.author_member_id IS NULL AND m.quote_id IS NULL AND coalesce(m.quote_text,'')='' AND coalesce(m.quote_image,'')='' AND coalesce(m.recalled,0)=0";
const key=(conversation,id,time,sender)=>JSON.stringify([conversation,String(id),time,sender]);
// Numeric SQLite ids are installation-local. Only an explicit restored contact
// (same id + created_at) is eligible. Global ids live in a separate mapping table.
export function createAshveilTextAdapter({db,contactId,isReady,flush,onApplied=()=>{}}) {
  if(!Number.isSafeInteger(contactId)||contactId<=0)throw Error('Invalid contact');
  function contact(){
    if(!isReady())throw Error('Database not ready / importing');
    const c=db.prepare('SELECT id,kind,created_at FROM contacts WHERE id=?').get(contactId);
    if(!c||c.kind!=='person'||!Number.isSafeInteger(c.created_at)||c.created_at<=0)
      throw Error('Only an existing single-person contact is supported');
    return c;
  }
  const initial=contact();
  const conversation=JSON.stringify([initial.id,initial.created_at,initial.kind]);
  function check(){const c=contact();if(JSON.stringify([c.id,c.created_at,c.kind])!==conversation)throw Error('Contact identity changed');}
  db.exec(`CREATE TABLE IF NOT EXISTS amoret_text_sync_map (
    message_id TEXT PRIMARY KEY,
    contact_id INTEGER NOT NULL,
    local_id INTEGER NOT NULL UNIQUE,
    local_key TEXT NOT NULL
  )`);
  async function snapshot(){
    check();
    const rows=db.prepare(`SELECT m.id,m.sender,m.text,m.created_at,s.message_id AS sync_id
      FROM chat_messages m LEFT JOIN amoret_text_sync_map s ON s.local_id=m.id
      WHERE m.contact_id=? AND ${WHERE} ORDER BY m.id`).all(contactId);
    const result=[];
    for(const m of rows){
      const time=m.created_at*1000;
      if(!Number.isSafeInteger(time)||time<0)continue;
      result.push({localKey:key(conversation,m.id,time,m.sender),remote:!!m.sync_id,
        event:await makeTextEvent({site:SITE,conversation,sender:m.sender,text:m.text,time,sourceId:String(m.id)})});
    }
    check();return result;
  }
  async function apply(event){
    await verifyTextEvent(SITE,event);
    if(event.conversation!==conversation||!['me','contact'].includes(event.sender)||
      event.time%1000!==0||!/^\d+$/.test(event.sourceId)||
      !Number.isSafeInteger(Number(event.sourceId))||Number(event.sourceId)<=0)
      throw Error('Unsupported event or different contact');
    check();
    const result=db.transaction(()=>{
      const mapped=db.prepare('SELECT * FROM amoret_text_sync_map WHERE message_id=?').get(event.messageId);
      if(mapped){
        if(mapped.contact_id!==contactId)throw Error('Cross-contact identity collision');
        return {localKey:mapped.local_key,inserted:false,id:mapped.local_id};
      }
      // Same historical message on restored devices: use the existing local row.
      const hit=db.prepare(`SELECT m.id FROM chat_messages m
        WHERE m.contact_id=? AND m.id=? AND m.created_at=? AND m.sender=? AND m.text=? AND ${WHERE}`)
        .get(contactId,Number(event.sourceId),event.time/1000,event.sender,event.text);
      let id,inserted=false;
      if(hit)id=hit.id;
      else {
        // Deliberately bypass chat services and reply schedulers.
        const result=db.prepare(`INSERT INTO chat_messages
          (contact_id,sender,content_type,text,created_at,read_receipt,read)
          VALUES(?,?,'text',?,?,?,?)`)
          .run(contactId,event.sender,event.text,event.time/1000,event.sender==='me'?'sent':'read',event.sender==='contact'?1:0);
        id=Number(result.lastInsertRowid);inserted=true;
      }
      const localKey=key(conversation,id,event.time,event.sender);
      db.prepare('INSERT INTO amoret_text_sync_map(message_id,contact_id,local_id,local_key) VALUES(?,?,?,?)')
        .run(event.messageId,contactId,id,localKey);
      return {localKey,inserted,id};
    })();
    if(!await flush())throw Error('Local SQLite flush failed');
    try{await onApplied(contactId,result.id);}catch(e){console.warn('[amoret sync UI]',e);}
    return result;
  }
  return Object.freeze({snapshot,apply});
}
