import {createSyncScheduler} from './amoret-sync-scheduler.mjs';
import {claimKey} from './amoret-reply-claims.mjs';
// Pilot controls are deliberately opt-in. Pausing keeps background suppression
// armed; only explicit disable returns this device to unsynchronized behavior.
export function createPilotController({site,prepare,run,access,isCurrent,
  storage=localStorage,online=()=>navigator.onLine!==false,events=window,documentRef=document}){
  const storageKey='amoret-text-sync-auto-v1:'+site;
  let starting=false;
  function config(){
    const raw=storage.getItem(storageKey);
    if(!raw)return null;
    const c=JSON.parse(raw);
    if(c?.site!==site||typeof c.userId!=='string'||typeof c.conversation!=='string')
      throw Error('Invalid saved sync scope');
    return c;
  }
  function managed(){try{return !!config();}catch(_){return true;}}
  const scheduler=createSyncScheduler({
    run:async c=>{
      if(!isCurrent(c))throw Error('Switch back to the enrolled conversation');
      return run('syncOnce',c);
    },isOnline:online
  });
  async function start(selection){
    if(starting||scheduler.status().enabled)throw Error('Sync already running');
    starting=true;
    try{
      const c=await prepare(selection);
      if(!isCurrent(c))throw Error('Conversation changed during enrollment');
      const old=config();
      if(old&&(old.userId!==c.userId||old.conversation!==c.conversation))
        throw Error('Disable previous pilot before changing account or conversation');
      await run('ensureEnrollment',c);
      storage.setItem(storageKey,JSON.stringify({...c,site,paused:false}));
      scheduler.start(c);
    }finally{starting=false;}
  }
  function pause(){
    const c=config();scheduler.stop();
    if(c)storage.setItem(storageKey,JSON.stringify({...c,paused:true}));
  }
  function resume(){
    if(starting||scheduler.status().enabled)return;
    const c=config();if(c&&!c.paused)scheduler.start(c);
  }
  function disable(){
    scheduler.stop();storage.removeItem(storageKey);
  }
  async function guarded(kind,parts,interval,fn,valid=()=>true){
    if(!managed()){if(valid())return fn();return false;}
    const c=config();
    if(!c||c.paused||!online()||!valid())return false;
    const allowed=await access(async({claims,userId,site:actual})=>{
      if(actual!==site||userId!==c.userId)throw Error('Sync account changed');
      if(!valid())return false;
      return kind==='background'?claims.background(parts,interval):claims.once(await claimKey('reply',parts));
    });
    // Check again after network access, including pause/disable/account switch.
    const latest=config();
    if(!allowed||!latest||latest.paused||latest.userId!==c.userId||
      latest.conversation!==c.conversation||!valid())return false;
    return fn();
  }
  const onWake=()=>scheduler.wake();
  events.addEventListener('online',onWake);
  documentRef.addEventListener('visibilitychange',()=>{if(!documentRef.hidden)onWake();});
  return Object.freeze({start,pause,resume,disable,managed,status:scheduler.status,
    syncNow:onWake,background:(scope,interval,fn,valid)=>guarded('background',scope,interval,fn,valid),
    reply:(parts,fn,valid)=>guarded('reply',parts,0,fn,valid)});
}
