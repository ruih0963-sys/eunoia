// Encrypted mutation events share the append log. Deletion is terminal.
import {messageIdentity,verifyTextEvent} from './amoret-text-sync.mjs';
const HEX=/^[0-9a-f]{64}$/;
const OPS=['edit','delete','recall','favorite'];
export async function makeMutation({site,base,target,op,value}){
 await verifyTextEvent(site,base);
 if(typeof target!=='string'||!HEX.test(target)||!OPS.includes(op))throw Error('Invalid mutation target');
 if(op==='edit'&&(typeof value!=='string'||!value.trim()||value.length>20000||/[<>]/.test(value)))throw Error('Invalid edited text');
 if(op==='favorite'&&typeof value!=='boolean')throw Error('Invalid favorite flag');
 if(['delete','recall'].includes(op)&&value!==null)throw Error('Invalid removal value');
 return {version:1,kind:'message.mutate',conversation:base.conversation,target,base,op,value};
}
export async function verifyMutation(site,p){
 if(!p||p.version!==1||p.kind!=='message.mutate'||p.conversation!==p.base?.conversation)throw Error('Invalid mutation');
 return makeMutation({site,...p});
}
// Capture metadata from already identified messages. Queue is scoped to the current
// user and conversation; payload is encrypted before being put into durable storage.
export function createMutationQueue({journal,transport,site,conversation}){
 async function enqueue(event){
   const p=await verifyMutation(site,event);
   if(p.conversation!==conversation)throw Error('Wrong mutation conversation');
   const state=await journal.read();
   if(!state||state.version!==1)throw Error('Enroll before mutating');
   const prepared=await transport.prepare(p);
   await journal.write({...state,outbox:[...state.outbox,prepared]});
 }
 return {enqueue};
}
