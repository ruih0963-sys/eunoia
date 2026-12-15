// Allowlisted per-field settings events. Credentials, CSS, URLs, device state and timers are excluded.
import {messageIdentity} from './amoret-text-sync.mjs';
const text=(v,max=200)=>typeof v==='string'&&v.length<=max&&!/[<>]/.test(v);
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const bool=v=>typeof v==='boolean';
const bit=v=>v===0||v===1;
const schemas={
 acheron:{
  partnerName:v=>text(v),myName:v=>text(v),myStatus:v=>text(v),partnerStatus:v=>text(v),
  replyDelayMin:v=>int(v,0,3600000),replyDelayMax:v=>int(v,0,3600000),
  typingIndicatorEnabled:bool,readReceiptsEnabled:bool,replyEnabled:bool,
  autoSendEnabled:bool,autoSendInterval:v=>int(v,1,10080),allowReadNoReply:bool,
  readNoReplyChance:v=>typeof v==='number'&&v>=0&&v<=1,combineReplyCards:bool,combineReplyMaxCards:v=>int(v,1,100),
  autoCollectCardsEnabled:bool,quickQAEnabled:bool
 },
 ashveil:{
  name:v=>text(v),pronoun:v=>text(v,20),my_name:v=>v===null||text(v),
  reply_min:v=>int(v,1,100),reply_max:v=>int(v,1,100),
  reply_delay_min:v=>int(v,0,3600),reply_delay_max:v=>int(v,0,3600),
  answer_delay_min:v=>int(v,0,3600),answer_delay_max:v=>int(v,0,3600),
  proactive_enabled:bit,proactive_count:v=>int(v,1,100),proactive_interval_min:v=>int(v,1,10080),
  read_no_reply:bit,reply_merge_enabled:bit,reply_merge_min:v=>int(v,1,100),reply_merge_max:v=>int(v,1,100),
  letter_opening:v=>text(v,1000),letter_closing:v=>text(v,1000)
 }
};
export function validField(site,key,value){
 return Object.hasOwn(schemas,site)&&Object.hasOwn(schemas[site],key)&&schemas[site][key](value);
}
export function pickFields(site,source){
 return Object.fromEntries(Object.entries(source||{}).filter(([k,v])=>validField(site,k,v)));
}
export async function fieldDigest(site,conversation,field,value){
 if(!validField(site,field,value))throw Error('Unsupported setting');
 return messageIdentity([site,conversation,field,value]);
}
export async function makeProfileEvent({site,conversation,field,value}){
 if(typeof conversation!=='string'||!conversation||conversation.length>300||!validField(site,field,value))throw Error('Invalid profile setting');
 return {version:1,kind:'profile.field.set',conversation,field,value,digest:await fieldDigest(site,conversation,field,value)};
}
export async function verifyProfileEvent(site,p){
 const q=await makeProfileEvent({site,...p});
 if(p.version!==1||p.kind!==q.kind||p.digest!==q.digest)throw Error('Invalid profile event');
 return q;
}
