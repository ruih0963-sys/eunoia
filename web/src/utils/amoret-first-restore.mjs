// First-login recovery is deliberately fail-closed. Never import into an existing device.
export async function recoverFirstLogin({eligible,loadLatest,validate,restore,alreadyDone,markDone}){
 if(await alreadyDone())return {state:'done'};
 const before=await eligible();
 if(!before)return {state:'existing-local-data'};
 const candidate=await loadLatest();
 if(!candidate)return {state:'no-backup'};
 if(!await validate(candidate.payload))throw Error('Cloud backup validation failed');
 const after=await eligible();
 if(!after||after!==before)return {state:'local-changed'};
 const result=await restore(candidate.payload,before);
 if(!result?.ok)throw Error('Restore not confirmed');
 await markDone(candidate.name);
 return {state:'restored',name:candidate.name};
}
