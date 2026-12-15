// Local reply recovery metadata only. Never persist text or credentials here.
// A dispatch interrupted after claiming is deliberately not replayed.
export function createReplyRecovery({storage,key,claim,resolve,online=()=>true,now=()=>Date.now()}){
 let draining=false;
 function load(){const raw=storage.getItem(key);if(!raw)return [];const q=JSON.parse(raw);if(!Array.isArray(q))throw Error('Invalid reply recovery queue');return q;}
 function save(q){storage.setItem(key,JSON.stringify(q));}
 function enqueue(task){
   if(!task||typeof task.claimKey!=='string'||!/^reply:[0-9a-f]{64}$/.test(task.claimKey)||
      typeof task.userId!=='string'||typeof task.conversation!=='string'||
      !task.source||typeof task.source.id!=='string'||!Number.isSafeInteger(task.source.time))
      throw Error('Invalid reply task');
   const q=load();
   if(q.some(t=>t.claimKey===task.claimKey&&t.userId===task.userId))return;
   if(q.length>=500)throw Error('Reply recovery queue full');
   q.push({claimKey:task.claimKey,userId:task.userId,conversation:task.conversation,
     source:{id:task.source.id,time:task.source.time},createdAt:now(),state:'pending'});
   save(q);
 }
 async function drain(scope){
   if(draining||!scope||scope.paused||!online())return;
   draining=true;
   try{
     for(const task of load().filter(t=>t.userId===scope.userId&&t.conversation===scope.conversation&&t.state==='pending')){
       if(!online())break;
       const action=await resolve(task);
       if(!action||!action.valid())continue;
       // If request succeeded but response was lost, retry will return false:
       // do not generate a second reply based on an ambiguous claim.
       const allowed=await claim(task);
       const q=load(), index=q.findIndex(t=>t.claimKey===task.claimKey&&t.userId===task.userId);
       if(index<0||q[index].state!=='pending')continue;
       q[index].state=allowed?'dispatching':'uncertain';
       save(q);
       if(!allowed)continue;
       if(!action.valid()){q[index].state='uncertain';save(q);continue;}
       await action.run();
       save(load().filter(t=>!(t.claimKey===task.claimKey&&t.userId===task.userId)));
     }
   }finally{draining=false;}
 }
 return Object.freeze({enqueue,drain,status:scope=>{
   const q=load().filter(t=>!scope||(t.userId===scope.userId&&t.conversation===scope.conversation));
   return {pending:q.filter(t=>t.state==='pending').length,uncertain:q.filter(t=>t.state!=='pending').length};
 }});
}
