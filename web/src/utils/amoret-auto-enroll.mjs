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
