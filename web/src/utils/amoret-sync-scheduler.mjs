// Opt-in foreground polling controller. Never enroll implicitly or start overlapping cycles.
export function createSyncScheduler({run,isOnline=()=>true,now=()=>Date.now(),
  setTimer=(fn,ms)=>setTimeout(fn,ms),clearTimer=id=>clearTimeout(id),
  interval=10000,maxBackoff=120000,onState=()=>{}}) {
  let enabled=false,busy=false,wakePending=false,timer=null,failures=0,scope=null,epoch=0;
  let status={state:'off',lastSuccess:null,error:null};
  function report(p){status={...status,...p};try{onState({...status});}catch(_){}}
  function clear(){if(timer!==null){clearTimer(timer);timer=null;}}
  function schedule(ms){clear();if(enabled)timer=setTimer(()=>{timer=null;void kick();},ms);}
  async function kick(){
    if(!enabled||busy)return;
    clear();
    if(!isOnline()){report({state:'offline'});schedule(interval);return;}
    const activeEpoch=epoch,selected=scope;
    busy=true;wakePending=false;report({state:'syncing',error:null});
    let delay=interval;
    try{
      const result=await run(selected);
      if(activeEpoch!==epoch)return;
      failures=0;
      if(wakePending||result?.pullPending)delay=0;
      else if(result?.historyRepairPending)delay=Math.min(interval,1000);
      report({state:'ready',lastSuccess:now(),result,error:null});
    }catch(e){
      if(activeEpoch!==epoch)return;
      failures++;
      delay=Math.min(maxBackoff,interval*2**Math.min(10,failures));
      report({state:'retry',error:String(e?.message||e).slice(0,200)});
    }finally{
      busy=false;
      if(enabled)schedule(activeEpoch===epoch?delay:0);
    }
  }
  function start(selected){
    if(enabled)throw Error('Stop current sync before switching');
    if(selected==null)throw Error('Select an enrolled conversation');
    enabled=true;scope=selected;failures=0;epoch++;
    report({state:'ready',lastSuccess:null,error:null,result:null});
    void kick();
  }
  function stop(){enabled=false;scope=null;epoch++;clear();report({state:'off',error:null});}
  function wake(){if(!enabled)return;if(busy)wakePending=true;else void kick();}
  return Object.freeze({start,stop,wake,status:()=>({...status,enabled,busy,scope})});
}
