// Local-only compatibility layer. No timers, network, or shared reply claims.
// Preserve the public API so existing chat/backup call sites stay functional.
export function createPilotController({site,storage=globalThis.localStorage}={}){
  const key='amoret-text-sync-auto-v1:'+site;
  try{storage?.setItem(key+':disabled','1');storage?.removeItem(key);}catch(_){}
  const noop=()=>{};
  const local=async(fn,valid=()=>true)=>valid()?fn():false;
  return Object.freeze({
    start:async()=>{throw Error('Cross-device sync has been removed');},
    autoStart:async()=>false,autoEligible:()=>false,
    pause:noop,resume:noop,disable:noop,syncNow:noop,
    managed:()=>false,configuration:()=>null,
    status:()=>({state:'off',enabled:false,busy:false,scope:null}),
    background:(_scope,_interval,fn,valid)=>local(fn,valid),
    reply:(_parts,fn,valid)=>local(fn,valid),
    queueReply:(_parts,_source,fn,valid)=>local(fn,valid)
  });
}
