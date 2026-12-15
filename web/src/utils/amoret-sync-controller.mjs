import {createSyncScheduler} from './amoret-sync-scheduler.mjs';
import {claimKey} from './amoret-reply-claims.mjs';
import {createReplyRecovery} from './amoret-reply-recovery.mjs';
// Pilot controls are deliberately opt-in. Pausing keeps background suppression
// armed; only explicit disable returns this device to unsynchronized behavior.
export function createPilotController({site,prepare,run,access,isCurrent,resolveReply,
  localReplies=false,storage=localStorage,online=()=>navigator.onLine!==false,events=window,documentRef=document}){
  const storageKey='amoret-text-sync-auto-v1:'+site;
  const disabledKey=storageKey+':disabled';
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
  const recovery=createReplyRecovery({storage,key:storageKey+':replies',online,
    resolve:async task=>{
      const c=config();
      if(!c||c.paused||c.userId!==task.userId||c.conversation!==task.conversation||!isCurrent(c)||!resolveReply)return null;
      const action=await resolveReply(task,c);
      if(!action)return null;
      return {...action,valid:()=>{const latest=config();return !!latest&&!latest.paused&&latest.userId===task.userId&&latest.conversation===task.conversation&&isCurrent(latest)&&action.valid();}};
    },claim:task=>access(({claims,userId,site:actual})=>{
      if(actual!==site||userId!==task.userId)throw Error('Reply recovery account changed');
      return claims.once(task.claimKey);
    })});
  const scheduler=createSyncScheduler({
    run:async c=>{
      if(!isCurrent(c))throw Error('Switch back to the enrolled conversation');
      const result=await run('syncOnce',c);
      // Keep old recovery metadata for inspection, but do not dispatch stale
      // tasks now that local originating sends are answered directly.
      if(!localReplies)await recovery.drain(config());
      return result;
    },isOnline:online
  });
  async function start(selection){
    if(starting)throw Error('Sync enrollment already running');
    if(scheduler.status().enabled){
      const current=config(),requested=await prepare(selection);
      if(current&&requested.userId===current.userId&&requested.conversation===current.conversation&&isCurrent(current))return;
      throw Error('Pause the current sync before changing conversation');
    }
    starting=true;
    try{
      const c=await prepare(selection);
      if(!isCurrent(c))throw Error('Conversation changed during enrollment');
      const old=config();
      if(old&&(old.userId!==c.userId||old.conversation!==c.conversation))
        throw Error('Disable previous pilot before changing account or conversation');
      await run('ensureEnrollment',c);
      storage.setItem(storageKey,JSON.stringify({...c,site,paused:false}));
      storage.removeItem(disabledKey);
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
    scheduler.stop();storage.setItem(disabledKey,'1');storage.removeItem(storageKey);
  }
  async function autoStart(selection){
    if(starting||scheduler.status().enabled||storage.getItem(disabledKey))return false;
    const old=config();if(old){if(!old.paused)resume();return false;}
    await start(selection);return true;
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
  async function queueReply(parts,source,fn,valid=()=>true){
    if(localReplies){if(valid())return fn();return false;}
    if(!managed()){if(valid())return fn();return false;}
    const c=config();if(!c||!valid())return false;
    if(parts[0]!==c.conversation)return guarded('reply',parts,0,fn,valid);
    recovery.enqueue({claimKey:await claimKey('reply',parts),userId:c.userId,conversation:c.conversation,source});
    // Serialized by the scheduler's non-overlapping cycle; even after reload the source is resolved from the database.
    scheduler.wake();return true;
  }
  const onWake=()=>scheduler.wake();
  events.addEventListener('online',onWake);
  documentRef.addEventListener('visibilitychange',()=>{if(!documentRef.hidden)onWake();});
  return Object.freeze({start,autoStart,autoEligible:()=>!starting&&!config()&&!storage.getItem(disabledKey),pause,resume,disable,managed,configuration:config,status:()=>({...scheduler.status(),replies:recovery.status(config())}),queueReply,
    syncNow:onWake,background:(scope,interval,fn,valid)=>guarded('background',scope,interval,fn,valid),
    reply:(parts,fn,valid)=>guarded('reply',parts,0,fn,valid)});
}
