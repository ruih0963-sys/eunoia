// Compare a restored conversation against the authenticated backup before auto-enrollment.
// Order is irrelevant, but every message identity and payload must match.
export function sameMessageBaseline(local,remote,normalize){
 if(!Array.isArray(local)||!Array.isArray(remote)||local.length!==remote.length)return false;
 try{
  const fingerprints=rows=>rows.map(m=>JSON.stringify(normalize(m))).sort();
  const a=fingerprints(local),b=fingerprints(remote);
  return a.every((v,i)=>v===b[i]);
 }catch(_){return false;}
}
export function acheronBaseline(m){
 if(!m||m.id==null||!Number.isFinite(new Date(m.timestamp).getTime()))throw Error('Invalid baseline message');
 return [String(m.id),String(m.sender||''),new Date(m.timestamp).getTime(),m.type||'normal',m.text||'',m.image||null,!!m.isSticker,m.voice||null,m.replyTo||null,!!m.favorited];
}
export function ashveilBaseline(m){
 if(!m||!Number.isSafeInteger(m.id)||!Number.isSafeInteger(m.created_at))throw Error('Invalid baseline message');
 return [m.id,m.created_at,m.sender,m.content_type,m.text??null,m.asset_path??null,m.duration??null,m.quote_id??null,m.quote_text||'',m.quote_image||'',Number(m.recalled||0)];
}

// Legacy merge imports may reallocate IDs. Match an exact, nonempty,
// unambiguous one-to-one set of message contents; verify quote links separately.
export function mapAshveilLegacy(local,remote){
 if(!Array.isArray(local)||!Array.isArray(remote)||!local.length||local.length!==remote.length)return null;
 const fp=m=>JSON.stringify([...ashveilBaseline(m).slice(1,7),...ashveilBaseline(m).slice(8),m.is_proactive??0,m.author_member_id??null]);
 try{
  const index=new Map(),ids=new Set();
  for(const m of local){if(m.id<=0||ids.has(m.id)||index.has(fp(m)))return null;ids.add(m.id);index.set(fp(m),m);}
  const result=[],remoteIds=new Set(),used=new Set();
  for(const r of remote){const l=index.get(fp(r));if(r.id<=0||remoteIds.has(r.id)||!l||used.has(l.id))return null;remoteIds.add(r.id);used.add(l.id);result.push({localId:l.id,remoteId:r.id});}
  const mapping=new Map(result.map(x=>[x.remoteId,x.localId]));
  const locals=new Map(local.map(m=>[m.id,m]));
  for(const r of remote){const l=locals.get(mapping.get(r.id));if(r.quote_id!=null&&!mapping.has(r.quote_id))return null;if((l.quote_id??null)!==(r.quote_id==null?null:mapping.get(r.quote_id)))return null;}
  return result;
 }catch(_){return null;}
}
// Partial legacy matching requires two distinct shared messages with
// intact quotation links. Extra local/remote messages are retained.
export function mapAshveilOverlap(local,remote){
 const exact=mapAshveilLegacy(local,remote);if(exact)return exact;
 if(!Array.isArray(local)||!Array.isArray(remote)||!local.length||!remote.length)return null;
 const fp=m=>JSON.stringify([...ashveilBaseline(m).slice(1,7),...ashveilBaseline(m).slice(8),m.is_proactive??0,m.author_member_id??null]);
 try{
  const index=rows=>{const m=new Map(),ids=new Set();for(const r of rows){const k=fp(r);if(ids.has(r.id)||m.has(k)||r.id<=0)return null;ids.add(r.id);m.set(k,r);}return m;};
  const l=index(local),r=index(remote);if(!l||!r)return null;
  const pairs=[];for(const [k,v] of r){const x=l.get(k);if(x)pairs.push({localId:x.id,remoteId:v.id});}
  if(pairs.length<2)return null;
  const ids=new Map(pairs.map(p=>[p.remoteId,p.localId])),lr=new Map(local.map(m=>[m.id,m])),rr=new Map(remote.map(m=>[m.id,m]));
  for(const p of pairs){const a=lr.get(p.localId),b=rr.get(p.remoteId);if(b.quote_id!=null&&!ids.has(b.quote_id))return null;if((a.quote_id??null)!==(b.quote_id==null?null:ids.get(b.quote_id)))return null;}
  return pairs;
 }catch(_){return null;}
}
export function matchAshveilLegacy(localContact,remoteContact,local,remote){
 if(!localContact||!remoteContact||localContact.kind!=='person'||remoteContact.kind!=='person'||
    !Number.isSafeInteger(localContact.id)||!Number.isSafeInteger(remoteContact.id)||
    !Number.isSafeInteger(localContact.created_at)||localContact.created_at<=0||
    !Number.isSafeInteger(remoteContact.created_at)||remoteContact.created_at<=0||
    typeof remoteContact.name!=='string'||!remoteContact.name.trim()||
    localContact.name!==remoteContact.name||(localContact.avatar??'')!==(remoteContact.avatar??'')||
    (localContact.pronoun??'')!==(remoteContact.pronoun??''))return null;
 const pairs=mapAshveilOverlap(local,remote);
 if(!pairs)return null;
 return {conversation:JSON.stringify([remoteContact.id,remoteContact.created_at,'person']),
  localScope:JSON.stringify([localContact.id,localContact.created_at,'person']),contactId:localContact.id,pairs};
}
