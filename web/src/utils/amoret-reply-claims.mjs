// Atomic cloud claims: no takeover or duplicate retry after an ambiguous response.
const TABLE='/rest/v1/amoret_sync_claims';
const KEY=/^(reply|background):[0-9a-f]{64}$/;
const TOKEN=/^[0-9a-f]{32}$/;
const enc=new TextEncoder();
export async function claimKey(kind,parts){
  if(!['reply','background'].includes(kind))throw Error('Invalid claim kind');
  const hash=await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify(parts)));
  return kind+':'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}
function randomToken(){return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');}
export function createReplyClaims({site,device,request,now=()=>Date.now()}){
  if(!['acheron','ashveil'].includes(site)||!TOKEN.test(device))throw Error('Invalid claim configuration');
  function path(params){return TABLE+'?'+new URLSearchParams(params);}
  async function insert(key,token){
    const res=await request(path({on_conflict:'user_id,site,claim_key',select:'token'}),{
      method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=representation'},
      body:{site,claim_key:key,token}
    });
    const rows=await res.json();
    if(!Array.isArray(rows)||rows.length>1)throw Error('Invalid claim response');
    return rows.length===1&&rows[0].token===token;
  }
  async function owner(){
    const key='background-owner-v1';
    await insert(key,device);
    const rows=await (await request(path({select:'token',site:'eq.'+site,claim_key:'eq.'+key,limit:'1'}))).json();
    if(!Array.isArray(rows)||rows.length!==1||!TOKEN.test(rows[0].token))throw Error('Unknown background owner');
    return rows[0].token===device;
  }
  async function once(key){
    if(!KEY.test(key))throw Error('Invalid claim key');
    return insert(key,randomToken());
  }
  async function background(scope,intervalMs){
    if(!Number.isFinite(intervalMs)||intervalMs<1000)throw Error('Invalid background interval');
    if(!Number.isSafeInteger(intervalMs)||intervalMs>604800000)throw Error('Invalid background interval');
    const scopeHash=(await claimKey('background',scope)).slice(11);
    const res=await request('/rest/v1/rpc/amoret_claim_background',{
      method:'POST',body:{p_site:site,p_scope_hash:scopeHash,p_interval_ms:intervalMs}
    });
    const granted=await res.json();
    if(typeof granted!=='boolean')throw Error('Invalid background claim result');
    return granted;
  }
  return Object.freeze({owner,once,background});
}
