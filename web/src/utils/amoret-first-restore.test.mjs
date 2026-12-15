import test from 'node:test';
import assert from 'node:assert/strict';
import {recoverFirstLogin} from './amoret-first-restore.mjs';
test('First-login recovery never overwrites an existing or changed local store',async()=>{
 let guard=null,reads=0,writes=0,done=null;
 const opts={eligible:async()=>guard,loadLatest:async()=>{reads++;return {name:'snapshot',payload:{data:true}};},
 validate:async()=>true,restore:async()=>{writes++;return {ok:true}},alreadyDone:async()=>!!done,markDone:async n=>{done=n;}};
 assert.equal((await recoverFirstLogin(opts)).state,'existing-local-data');assert.equal(reads,0);assert.equal(writes,0);
 guard='fresh';const changed={...opts,loadLatest:async()=>{guard='changed';return {name:'snapshot',payload:{}}}};
 assert.equal((await recoverFirstLogin(changed)).state,'local-changed');assert.equal(writes,0);
 guard='fresh';await assert.rejects(recoverFirstLogin({...opts,validate:async()=>false}),/validation/);assert.equal(writes,0);
 assert.equal((await recoverFirstLogin(opts)).state,'restored');assert.equal(writes,1);assert.equal(done,'snapshot');
 assert.equal((await recoverFirstLogin(opts)).state,'done');assert.equal(writes,1);
});
test('No backup and incomplete restoration never mark recovery finished',async()=>{
 let marked=0;const opts={eligible:async()=>true,alreadyDone:async()=>false,loadLatest:async()=>null,validate:async()=>true,restore:async()=>({ok:false}),markDone:async()=>{marked++}};
 assert.equal((await recoverFirstLogin(opts)).state,'no-backup');
 await assert.rejects(recoverFirstLogin({...opts,loadLatest:async()=>({name:'x',payload:{}})}),/not confirmed/);
 assert.equal(marked,0);
});
