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
 async function enqueue(event,row=null){
   const p=await verifyMutation(site,event);
   if(p.conversation!==conversation)throw Error('Wrong mutation conversation');
   const state=await journal.read();
   if(!state||state.version!==1)throw Error('Enroll before mutating');
   const outbox=[...state.outbox],seen={...state.seen},identities={...state.identities};
   if(row){
     if(!seen[row.localKey]&&!row.remote&&p.op!=='delete')outbox.push(await transport.prepare(await verifyTextEvent(site,row.event)));
     seen[row.localKey]=true;identities[row.localKey]=p.target;
   }
   outbox.push(await transport.prepare(p));
   await journal.write({...state,seen,identities,outbox});
 }
 return {enqueue};
}

export async function makeCardEvent({site,conversation,text}){
 if(typeof conversation!=='string'||!conversation||conversation.length>300||typeof text!=='string'||!text.trim()||text.length>20000||/[<>]/.test(text))throw Error('Invalid library card');
 return {version:1,kind:'library.card.add',conversation,text,cardId:await messageIdentity([site,conversation,'library.card.add',text])};
}
export async function verifyCardEvent(site,event){
 const p=await makeCardEvent({site,...event});
 if(event.version!==1||event.kind!==p.kind||event.cardId!==p.cardId)throw Error('Invalid card identity');
 return p;
}

export async function makeCardChange({site,conversation,text,replacement=null}){
 const old=await makeCardEvent({site,conversation,text});
 const next=replacement===null?null:await makeCardEvent({site,conversation,text:replacement});
 if(next?.cardId===old.cardId)throw Error('Unchanged card');
 return {version:1,kind:'library.card.change',conversation,text,cardId:old.cardId,replacement,nextId:next?.cardId??null};
}
export async function verifyCardChange(site,event){
 const p=await makeCardChange({site,...event});
 if(event.version!==1||event.kind!==p.kind||event.cardId!==p.cardId||event.nextId!==p.nextId)throw Error('Invalid card change');
 return p;
}
