import {checkpointRowsMatch} from './amoret-sync-checkpoint.mjs';
import {pickFields,validField} from './amoret-sync-profile.mjs';
import {makeTextEvent,verifyTextEvent,safeImage,safeVoice} from './amoret-text-sync.mjs';
import {verifyMutation} from './amoret-sync-mutations.mjs';
const SITE='ashveil';
const WHERE="m.content_type IN ('text','card','image','sticker','voice') AND m.sender IN ('me','contact') AND m.author_member_id IS NULL AND coalesce(m.quote_image,'')='' AND coalesce(m.recalled,0)=0";
function describe(m){
  const text=String(m.text??'');
  const asset=m.asset_path||'';
  let extra;
  if(m.content_type==='text'&&!asset){if(!text.trim()||text.length>200000)return null;}
  else if(m.content_type==='card'&&!asset){if(!text.trim()||text.length>20000)return null;extra={type:'card'};}
  else if(['image','sticker'].includes(m.content_type)&&safeImage(asset)){extra={type:m.content_type,asset};}
  else if(m.content_type==='voice'&&safeVoice(asset)&&Number.isFinite(m.duration)&&m.duration>0&&m.duration<=86400){extra={type:'voice',asset,duration:m.duration};}
  else return null;
  if(extra&&text.length>20000)return null;
  const qt=String(m.quote_text||'');if(qt.length>4000||/[<>]/.test(qt))return null;
  const quote=qt?{text:qt,sender:''}:undefined;
  return {text,extra,quote};
}
const key=(conversation,id,time,sender)=>JSON.stringify([conversation,String(id),time,sender]);
// Numeric SQLite ids are installation-local. Only an explicit restored contact
// (same id + created_at) is eligible. Global ids live in a separate mapping table.
export function createAshveilTextAdapter({db,contactId,canonicalConversation=null,isReady,flush,onApplied=()=>{}}) {
  if(!Number.isSafeInteger(contactId)||contactId<=0)throw Error('Invalid contact');
  function contact(){
    if(!isReady())throw Error('Database not ready / importing');
    const c=db.prepare('SELECT id,kind,created_at FROM contacts WHERE id=?').get(contactId);
    if(!c||c.kind!=='person'||!Number.isSafeInteger(c.created_at)||c.created_at<=0)
      throw Error('Only an existing single-person contact is supported');
    return c;
  }
  const initial=contact();
  const localScope=JSON.stringify([initial.id,initial.created_at,initial.kind]);
  const conversation=canonicalConversation||localScope;
  function check(){const c=contact();if(JSON.stringify([c.id,c.created_at,c.kind])!==localScope)throw Error('Contact identity changed');}
  db.exec(`CREATE TABLE IF NOT EXISTS amoret_text_sync_map (
    message_id TEXT PRIMARY KEY,
    contact_id INTEGER NOT NULL,
    local_id INTEGER NOT NULL UNIQUE,
    local_key TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS amoret_legacy_source_ids (
    local_id INTEGER PRIMARY KEY, conversation TEXT NOT NULL, source_id INTEGER NOT NULL
  )`);
  async function restoreCheckpoint(cp,validate){
    check();
    if(cp.contactId!==contactId||cp.conversation!==conversation||cp.localScope!==localScope||!validate())throw Error('Checkpoint history changed');
    const rows=db.prepare('SELECT * FROM chat_messages').all();
    if(!checkpointRowsMatch(cp,rows))throw Error('Checkpoint mappings do not match restored history');
    db.transaction(()=>{
      for(const m of cp.mappings){
        const conflicts=db.prepare('SELECT * FROM amoret_text_sync_map WHERE local_id=? OR message_id=?').all(m.local_id,m.message_id);
        if(conflicts.some(x=>x.message_id!==m.message_id||x.contact_id!==m.contact_id||x.local_id!==m.local_id||x.local_key!==m.local_key))throw Error('Checkpoint mapping conflict');
        db.prepare('INSERT OR IGNORE INTO amoret_text_sync_map(message_id,contact_id,local_id,local_key) VALUES(?,?,?,?)').run(m.message_id,m.contact_id,m.local_id,m.local_key);
      }
      for(const a of cp.aliases){
        const existing=db.prepare('SELECT * FROM amoret_legacy_source_ids WHERE local_id=?').get(a.local_id);
        if(existing&&(existing.conversation!==conversation||existing.source_id!==a.source_id))throw Error('Checkpoint alias conflict');
        db.prepare('INSERT OR IGNORE INTO amoret_legacy_source_ids(local_id,conversation,source_id) VALUES(?,?,?)').run(a.local_id,a.conversation,a.source_id);
      }
    })();
    if(!await flush())throw Error('Checkpoint mapping flush failed');
    if(!validate())throw Error('Checkpoint history changed during recovery');
  }
  async function seedLegacy(pairs,remoteRows,validate){
    check();
    const remote=new Map(remoteRows.map(m=>[m.id,m]));
    const planned=[];
    for(const pair of pairs){
      const m=remote.get(pair.remoteId);
      if(!m)throw Error('Legacy source missing');
      const d=describe(m);
      if(!d||!['me','contact'].includes(m.sender)||m.recalled||m.author_member_id!=null||m.quote_image)continue;
      const time=m.created_at*1000;
      const p=await makeTextEvent({site:SITE,conversation,sender:m.sender,...d,time,sourceId:String(m.id)});
      planned.push({localId:pair.localId,sourceId:m.id,messageId:p.messageId,localKey:key(conversation,pair.localId,time,m.sender)});
    }
    check();
    if(!validate())throw Error('History changed during migration');
    db.transaction(()=>{
      for(const p of planned){
        const existing=db.prepare('SELECT * FROM amoret_text_sync_map WHERE local_id=? OR message_id=?').all(p.localId,p.messageId);
        if(existing.some(m=>m.contact_id!==contactId||m.local_id!==p.localId||m.message_id!==p.messageId||m.local_key!==p.localKey))throw Error('Existing message mapping conflict');
        const alias=db.prepare('SELECT * FROM amoret_legacy_source_ids WHERE local_id=?').get(p.localId);
        if(alias&&(alias.conversation!==conversation||alias.source_id!==p.sourceId))throw Error('Existing legacy mapping conflict');
        db.prepare('INSERT OR IGNORE INTO amoret_text_sync_map(message_id,contact_id,local_id,local_key) VALUES(?,?,?,?)').run(p.messageId,contactId,p.localId,p.localKey);
        db.prepare('INSERT OR IGNORE INTO amoret_legacy_source_ids(local_id,conversation,source_id) VALUES(?,?,?)').run(p.localId,conversation,p.sourceId);
      }
    })();
    if(!await flush())throw Error('Legacy mapping flush failed');
    return planned.length;
  }
  async function snapshot(){
    check();
    const rows=db.prepare(`SELECT m.id,m.sender,m.text,m.content_type,m.asset_path,m.duration,m.quote_text,m.created_at,s.message_id AS sync_id,l.source_id AS legacy_id,l.conversation AS legacy_scope,s.local_key AS mapped_key,s.contact_id AS mapped_contact
      FROM chat_messages m LEFT JOIN amoret_text_sync_map s ON s.local_id=m.id LEFT JOIN amoret_legacy_source_ids l ON l.local_id=m.id
      WHERE m.contact_id=? AND ${WHERE} ORDER BY m.id`).all(contactId);
    const result=[];
    for(const m of rows){
      const data=describe(m);if(!data)continue;
      const time=m.created_at*1000;
      if(!Number.isSafeInteger(time)||time<0)continue;
      const localKey=key(conversation,m.id,time,m.sender);
      if((m.sync_id&&(m.mapped_contact!==contactId||m.mapped_key!==localKey))||(m.legacy_id!=null&&m.legacy_scope!==conversation))throw Error('Stale local message mapping');
      result.push({localKey,localSourceId:String(m.id),remote:!!m.sync_id,historicalAlias:m.legacy_id!=null,originId:m.sync_id||undefined,
        event:await makeTextEvent({site:SITE,conversation,sender:m.sender,...data,time,sourceId:String(m.legacy_id??m.id)})});
    }
    check();return result;
  }
  async function apply(event,{deferFlush=false}={}){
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
      const candidate=db.prepare(`SELECT m.id,m.text,m.content_type,m.asset_path,m.duration,m.quote_text FROM chat_messages m
        WHERE m.contact_id=? AND m.id=? AND m.created_at=? AND m.sender=? AND coalesce(m.text,'')=? AND ${WHERE}`)
        .get(contactId,Number(event.sourceId),event.time/1000,event.sender,event.text);
      const desc=candidate&&describe(candidate);
      const hit=desc&&desc.text===event.text&&JSON.stringify(desc.extra??null)===JSON.stringify(event.extra??null)&&JSON.stringify(desc.quote??null)===JSON.stringify(event.quote??null)?candidate:null;
      let id,inserted=false;
      if(hit)id=hit.id;
      else {
        // Deliberately bypass chat services and reply schedulers.
        const result=db.prepare(`INSERT INTO chat_messages
          (contact_id,sender,content_type,text,asset_path,duration,created_at,read_receipt,read,quote_text)
          VALUES(?,?,?,?,?,?,?,?,?,?)`)
          .run(contactId,event.sender,event.extra?.type||'text',event.text,event.extra?.asset??null,event.extra?.duration??null,event.time/1000,event.sender==='me'?'sent':'read',event.sender==='contact'?1:0,event.quote?.text||'');
        id=Number(result.lastInsertRowid);inserted=true;
      }
      const localKey=key(conversation,id,event.time,event.sender);
      db.prepare('INSERT INTO amoret_text_sync_map(message_id,contact_id,local_id,local_key) VALUES(?,?,?,?)')
        .run(event.messageId,contactId,id,localKey);
      return {localKey,inserted,id};
    })();
    if(!deferFlush){
      if(!await flush())throw Error('Local SQLite flush failed');
      try{await onApplied(contactId,result.id);}catch(e){console.warn('[amoret sync UI]',e);}
    }
    return result;
  }
  async function applyMany(events){
    if(!Array.isArray(events)||!events.length||events.length>20)throw Error('Invalid receive batch');
    const results=[];
    for(const event of events)results.push(await apply(event,{deferFlush:true}));
    // Persist all mappings and rows before permitting the journal to advance.
    // On failure the same events are retried by stable message ID.
    if(!await flush())throw Error('Local SQLite batch flush failed');
    try{await onApplied(contactId,results.at(-1).id);}catch(e){console.warn('[amoret sync UI]',e);}
    return results;
  }
  async function applyMutation(event){
    await verifyMutation(SITE,event);
    if(event.conversation!==conversation)throw Error('Wrong mutation conversation');
    check();
    const result=db.transaction(()=>{
      const mapped=db.prepare('SELECT * FROM amoret_text_sync_map WHERE message_id=?').get(event.target);
      let m;
      if(mapped){
        if(mapped.contact_id!==contactId)throw Error('Cross-contact mutation');
        m=db.prepare('SELECT * FROM chat_messages WHERE id=? AND contact_id=?').get(mapped.local_id,contactId);
        if(m&&key(conversation,m.id,m.created_at*1000,m.sender)!==mapped.local_key)throw Error('Stale message mapping');
      }else if(event.target===event.base.messageId){
        const b=event.base;
        const candidate=db.prepare(`SELECT m.* FROM chat_messages m WHERE m.id=? AND m.contact_id=? AND m.created_at=? AND m.sender=? AND coalesce(m.text,'')=? AND ${WHERE}`).get(Number(b.sourceId),contactId,b.time/1000,b.sender,b.text);
        const d=candidate&&describe(candidate);
        if(d&&JSON.stringify(d.extra??null)===JSON.stringify(b.extra??null)&&JSON.stringify(d.quote??null)===JSON.stringify(b.quote??null)){
          const existing=db.prepare('SELECT message_id FROM amoret_text_sync_map WHERE local_id=?').get(candidate.id);
          if(!existing)m=candidate;
        }
      }
      if(!m)return {missing:true};
      const k=key(conversation,m.id,m.created_at*1000,m.sender);
      if(!mapped)db.prepare('INSERT INTO amoret_text_sync_map(message_id,contact_id,local_id,local_key) VALUES(?,?,?,?)').run(event.target,contactId,m.id,k);
      if(event.op==='delete')db.prepare('DELETE FROM chat_messages WHERE id=? AND contact_id=?').run(m.id,contactId);
      else if(event.op==='recall')db.prepare("UPDATE chat_messages SET recalled=1,text='',asset_path=NULL,quote_id=NULL,quote_text='',quote_image='' WHERE id=? AND contact_id=?").run(m.id,contactId);
      else if(event.op==='edit'&&!m.recalled&&['text','card'].includes(m.content_type))db.prepare('UPDATE chat_messages SET text=? WHERE id=? AND contact_id=?').run(event.value,m.id,contactId);
      else if(event.op==='favorite'){
        if(event.value){
          if(!db.prepare("SELECT id FROM favorites WHERE message_id=? AND contact_id=? AND coalesce(fav_by,'me')='me'").get(m.id,contactId))
            db.prepare("INSERT INTO favorites(message_id,contact_id,sender,content_type,text,asset_path,quote_text,quote_image,created_at,fav_by) VALUES(?,?,?,?,?,?,?,?,?,'me')").run(m.id,contactId,m.sender,m.content_type,m.text,m.asset_path,m.quote_text||'',m.quote_image||'',Math.floor(Date.now()/1000));
        }else db.prepare("DELETE FROM favorites WHERE message_id=? AND contact_id=? AND coalesce(fav_by,'me')='me'").run(m.id,contactId);
      }else return {missing:true};
      return {localKey:k,id:m.id};
    })();
    if(!await flush())throw Error('Local SQLite flush failed');
    if(result.id!=null)try{await onApplied(contactId,result.id,event.op);}catch(e){console.warn('[amoret mutation UI]',e);}
    return result;
  }
  async function snapshotCards(){
    check();return [...new Set(db.prepare("SELECT content FROM cards WHERE scope='contact' AND owner_contact_id=? AND category='main' AND group_id IS NULL AND coalesce(asset_path,'')='' AND coalesce(blocked,0)=0").all(contactId).map(r=>r.content).filter(t=>typeof t==='string'&&t.trim()&&t.length<=20000&&!/[<>]/.test(t)))];
  }
  async function applyCard(text){
    check();db.transaction(()=>{
      if(!db.prepare("SELECT id FROM cards WHERE scope='contact' AND owner_contact_id=? AND category='main' AND content=? AND coalesce(asset_path,'')=''").get(contactId,text))
        db.prepare("INSERT INTO cards(category,scope,owner_contact_id,content,weight,created_at) VALUES('main','contact',?,?,1,?)").run(contactId,text,Math.floor(Date.now()/1000));
    })();
    if(!await flush())throw Error('Local card flush failed');
  }
  const editableCard="scope='contact' AND owner_contact_id=? AND category='main' AND group_id IS NULL AND coalesce(asset_path,'')='' AND coalesce(blocked,0)=0";
  async function validateCardChange(text,replacement){
    check();
    const rows=db.prepare("SELECT id FROM cards WHERE "+editableCard+" AND content=?").all(contactId,text);
    if(rows.length!==1)throw Error('Ambiguous or unsupported card');
    if(replacement!==null&&db.prepare("SELECT id FROM cards WHERE scope='contact' AND owner_contact_id=? AND category='main' AND content=?").get(contactId,replacement))throw Error('Replacement card exists');
  }
  async function applyCardChange(text,replacement){
    check();
    const rows=db.prepare("SELECT id FROM cards WHERE "+editableCard+" AND content=?").all(contactId,text);
    if(rows.length){
      await validateCardChange(text,replacement);
      if(replacement===null)db.prepare("DELETE FROM cards WHERE id=? AND "+editableCard+" AND content=?").run(rows[0].id,contactId,text);
      else db.prepare("UPDATE cards SET content=? WHERE id=? AND "+editableCard+" AND content=?").run(replacement,rows[0].id,contactId,text);
    }
    if(!await flush())throw Error('Local card flush failed');
  }
  async function snapshotProfile(){
    check();const c=db.prepare('SELECT name,pronoun FROM contacts WHERE id=?').get(contactId);
    const st=db.prepare('SELECT * FROM contact_settings WHERE contact_id=?').get(contactId);
    const d=db.prepare('SELECT memo,sign FROM contact_desktop WHERE contact_id=?').get(contactId);
    return pickFields(SITE,{...c,...st,...(d?{desktopMemo:d.memo,desktopSign:d.sign}:{})});
  }
  async function applyProfile(field,value){
    check();if(!validField(SITE,field,value))throw Error('Unsupported profile field');
    if(field==='name'||field==='pronoun')db.prepare('UPDATE contacts SET '+field+'=? WHERE id=?').run(value,contactId);
    else if(field==='desktopMemo'||field==='desktopSign'){
      db.prepare('INSERT OR IGNORE INTO contact_desktop(contact_id) VALUES(?)').run(contactId);
      db.prepare('UPDATE contact_desktop SET '+(field==='desktopMemo'?'memo':'sign')+'=? WHERE contact_id=?').run(value,contactId);
    }else{
      db.prepare('INSERT OR IGNORE INTO contact_settings(contact_id) VALUES(?)').run(contactId);
      db.prepare('UPDATE contact_settings SET '+field+'=? WHERE contact_id=?').run(value,contactId);
    }
    if(!await flush())throw Error('Local profile flush failed');
  }
  return Object.freeze({snapshot,apply,applyMany,applyMutation,seedLegacy,restoreCheckpoint,snapshotCards,applyCard,validateCardChange,applyCardChange,snapshotProfile,applyProfile});
}
