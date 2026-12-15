import { createApp } from 'vue'
import { createPinia } from 'pinia'
import router from './router'
import App from './App.vue'
import { dbReady, canAutoBackup } from './local/db'
import { startTicks } from './local/ticks'
import './styles/theme.css'
import './styles/animations.css'
import './styles/module.css'
import './utils/amoret-backup.js'

// 本地版：立即挂载应用（App.vue 在 dbReady 前显示骨架屏），
// 数据库在后台并行初始化；就绪后 App.vue 的 dbReady.then 会加载各 store。
// 这样首屏时间只取决于 JS 下载，wasm 下载与 db init 与骨架屏重叠。
// （运行时配置在 index.html 里以 <script src="./config.js"> 先行加载，见 window.__EUNOIA_CONFIG__）
const app = createApp(App)
app.use(createPinia())
app.use(router)
app.mount('#app')

/* 静态骨架已被 Vue 替换 → JS 加载成功，清掉「加载超时自动重试」计数，
   下次真遇到加载卡住仍能自动重试一次（见 index.html 的静态骨架兜底） */
try { sessionStorage.removeItem('eunoia-static-retry') } catch (e) { /* ignore */ }

// 数据库就绪后再启动前端调度器（主动消息 / 朋友圈 / 信件 / 来电 / 红包等定时逻辑，原服务端 cron）
dbReady
  .then(() => startTicks())
  .catch((e) => {
    // App.vue 已展示错误页与重试入口，这里只留日志
    console.error('[main] 本地数据库初始化失败', e)
  })

/* 开发环境的自动化测试钩子（生产构建会被完全剔除）：
 * E2E 脚本需要拿到「应用正在用的那个」db / api 实例。
 * 若在 page.evaluate 里写 import('/src/local/db.js')，Vite dev 会当成另一个模块实例
 * 重新初始化一份数据库（读到的是 IndexedDB 旧快照），测出来的结论是假的。
 * 这里通过 main.js 的模块图（与业务代码同一批实例）挂到 window 上，仅 DEV 生效。 */
if (import.meta.env.DEV) {
  Promise.all([
    import('./local/db.js'),
    import('./local/api.js'),
    import('./local/services/backup.service.js')
  ]).then(([dbm, api, backupService]) => {
    window.__eunoia = { db: dbm.default, dbm, api, backupService }
  })
}

// Service Worker：缓存同源静态资源，二次访问瞬间打开（GitHub Pages 链路慢的对策）。
// 直接注册（不等 load 事件：慢链路上 load 可能迟迟不来或时机不可靠）。
// 用 BASE_URL 拼绝对路径：相对路径在深链接（如 /settings/oss）下会解析到
// /settings/sw.js 而注册失败，SW 就接管不了缓存与通知跳转。
// 套壳 WebView（网页转 APK 类 App）跳过 SW：其 SW 导航超时 + 存储异常是
// 「白屏卡死 / 反复重刷」的主要来源，且 WebView 自身有 HTTP 缓存，无需 SW 兜底。
import { isWebView } from './utils/env'

if (isWebView()) {
  /* 套壳 WebView：彻底不用 SW。先注销历史版本可能残留的 SW——否则旧 SW 仍会
     控制页面并用缓存里的旧 HTML 喂给页面，新版本永远加载不上、旧版强制重刷循环
     也停不下来。注销后页面改由 WebView 原生 HTTP 缓存接管，正常联网取最新。 */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {})
  }
} else if ('serviceWorker' in navigator) {
  const swUrl = `${import.meta.env.BASE_URL}sw.js`.replace(/\/{2,}/g, '/')
  navigator.serviceWorker.register(swUrl)
    .then(() => console.log('[sw] 注册成功'))
    .catch((e) => console.warn('[sw] 注册失败（不影响使用）:', e && e.message))

  // 接收 SW 消息（如通知点击要求跳转会话）：点击系统通知时 SW 已聚焦窗口
  // 并 postMessage，这里据此路由到对应页面。
  navigator.serviceWorker.addEventListener('message', (event) => {
    const d = event.data
    if (d && d.type === 'NOTIFICATION_NAVIGATE' && d.route) {
      router.push(d.route).catch(() => {})
    }
  })
}

// Amoret: expose only the existing full-export format, on request from its local bridge.
// No automatic upload, timer, download dialog or restore is triggered by the website.
{
  window.__amoretBuildBackupBlob = async (userId=null) => {
    await dbReady
    if (!canAutoBackup()) throw new Error('数据库尚未就绪或正在导入')
    const [{ buildBackup, validateBackup }, { streamBackupChunks }] = await Promise.all([
      import('./local/services/backup.service.js'), import('./utils/exportFile.js')
    ])
    if (!canAutoBackup()) throw new Error('数据库正在恢复，请稍后再试')
    const data = buildBackup({ type: 'full' })
    const sync=window.AmoretTextSyncAuto?.configuration();
    if(sync&&sync.userId===userId){
      const localScope=sync.localScope||sync.conversation;
      const {createSyncJournal}=await import('./utils/amoret-sync-journal.mjs');
      const {validateCheckpoint,checkpointRowsMatch}=await import('./utils/amoret-sync-checkpoint.mjs');
      const journal=await createSyncJournal({userId,site:'ashveil',conversation:sync.conversation}).read();
      if(!journal)throw Error('同步进度尚未保存，稍后备份');
      const mappings=syncDb.prepare('SELECT * FROM amoret_text_sync_map WHERE contact_id=?').all(sync.contactId);
      const aliases=syncDb.prepare('SELECT l.* FROM amoret_legacy_source_ids l JOIN amoret_text_sync_map m ON m.local_id=l.local_id WHERE m.contact_id=?').all(sync.contactId);
      const identity={userId,site:'ashveil',contactId:sync.contactId,localScope,conversation:sync.conversation};
      const checkpoint=validateCheckpoint({version:1,...identity,journal,mappings,aliases},identity);
      if(!checkpointRowsMatch(checkpoint,data.tables.chat_messages))throw Error('备份与同步映射不一致，稍后重试');
      data.scope.amoretCheckpoint=checkpoint;
      if(localScope!==sync.conversation)data.scope.amoretLegacyIdentity={version:1,contactId:sync.contactId,localScope,conversation:sync.conversation};
    }
    const error = validateBackup(data)
    if (error) throw new Error(error)
    if (!Array.isArray(data.tables.contacts) || !Array.isArray(data.tables.chat_messages)) {
      throw new Error('全量备份缺少联系人或聊天数据表')
    }
    const parts = []
    await streamBackupChunks(data, s => parts.push(s))
    return new Blob(parts, { type: 'application/json' })
  }
}

window.AmoretBackup.start(userId => window.__amoretBuildBackupBlob(userId))

// Explicit development pilot; no auto-enrollment, timers or production activation.
window.AmoretTextSyncPilot = Object.freeze({
  async run(action,contactId,expected=null,mutation=null) {
    if (!['enroll','ensureEnrollment','syncOnce','mutate','mutateCard'].includes(action)) throw Error('Invalid pilot action')
    await dbReady
    if (!canAutoBackup()) throw Error('Database not ready')
    const [{default:db,flushNow},{createAshveilTextAdapter},{createTextSyncCycle},{createSyncJournal},{useChatStore}] = await Promise.all([
      import('./local/db.js'), import('./utils/amoret-ashveil-adapter.mjs'),
      import('./utils/amoret-text-sync.mjs'), import('./utils/amoret-sync-journal.mjs'), import('./stores/chat.js')
    ])
    return window.AmoretBackup.withSyncTransport(async ({transport,userId,site}) => {
      if(site!=='ashveil'||(expected&&expected.userId!==userId))throw Error('Wrong site or account')
      const id=Number(contactId)
      if(!canAutoBackup())throw Error('Database not ready')
      const c=db.prepare('SELECT id,kind,created_at FROM contacts WHERE id=?').get(id)
      if(!c||c.kind!=='person')throw Error('Select an existing single-person contact')
      const localScope=JSON.stringify([c.id,c.created_at,c.kind])
      if(expected&&(expected.localScope||expected.conversation)!==localScope)throw Error('Contact changed')
      const conversation=expected?.conversation||localScope
      const adapter=createAshveilTextAdapter({db,contactId:id,canonicalConversation:conversation,isReady:canAutoBackup,flush:flushNow,
        onApplied:async(cid,messageId,op)=>{
          const store=useChatStore()
          if(op==='delete')store.remove(cid,messageId);
          if(store.messagesByContact[cid])await store.syncFromServer(cid)
        }
      })
      const journal=createSyncJournal({userId,site,conversation})
      const cycle=createTextSyncCycle({site,conversation,transport,adapter,journal,repairHistory:!!expected})
      if(action==='mutate')return cycle.mutate(mutation.id,mutation.op,mutation.value)
      if(action==='mutateCard')return cycle.mutateCard(mutation.text,mutation.replacement)
      if(action==='ensureEnrollment'){
        if(await journal.read())return {existing:true};
        const verified=amoretVerifiedLegacy;
        if(expected?.checkpointRestore){
          const v=amoretVerifiedCheckpoint;
          if(!v||v.cp.userId!==userId||v.cp.contactId!==id||v.cp.conversation!==conversation||v.cp.localScope!==localScope)throw Error('Checkpoint not verified');
          const {sameMessageBaseline,ashveilBaseline}=await import('./utils/amoret-auto-enroll.mjs');
          const validate=()=>canAutoBackup()&&amoretContactScope(id)===localScope&&sameMessageBaseline(db.prepare('SELECT * FROM chat_messages WHERE contact_id=?').all(id),v.remote,ashveilBaseline);
          await adapter.restoreCheckpoint(v.cp,validate);
          await journal.write(v.cp.journal);
          amoretVerifiedCheckpoint=null;
          return {restored:true,cursor:v.cp.journal.cursor};
        }
        if(expected?.legacyMigration){
          if(!verified||verified.conversation!==conversation||verified.localScope!==localScope||verified.contactId!==id)throw Error('Legacy migration not verified');
          const {matchAshveilLegacy}=await import('./utils/amoret-auto-enroll.mjs');
          const validate=()=>{
            if(!canAutoBackup())return false;
            const contact=db.prepare('SELECT * FROM contacts WHERE id=?').get(id);
            const local=db.prepare('SELECT * FROM chat_messages WHERE contact_id=?').all(id);
            const match=matchAshveilLegacy(contact,verified.remoteContact,local,verified.remoteRows);
            return !!match&&JSON.stringify(match.pairs)===JSON.stringify(verified.pairs);
          };
          if(!validate())throw Error('Legacy history changed before enrollment');
          await adapter.seedLegacy(verified.pairs,verified.remoteRows,validate);
          if(!validate())throw Error('Legacy history changed during enrollment');
        }else if(conversation!==localScope)throw Error('Canonical contact not verified');
        return cycle.enroll();
      }
      return action==='enroll'?cycle.enroll():cycle.tick()
    },{localOnly:action==='mutate'||action==='mutateCard'})
  }
})

import {createPilotController} from './utils/amoret-sync-controller.mjs'
import syncDb from './local/db.js'
let amoretVerifiedLegacy=null,amoretVerifiedCheckpoint=null;
function amoretContactScope(id) {
  if(!canAutoBackup())return null
  const c=syncDb.prepare('SELECT id,kind,created_at FROM contacts WHERE id=?').get(Number(id))
  if(!c||c.kind!=='person'||!Number.isSafeInteger(c.created_at)||c.created_at<=0)return null
  return JSON.stringify([c.id,c.created_at,c.kind])
}
window.AmoretTextSyncAuto=createPilotController({
  site:'ashveil',localReplies:true,access:fn=>window.AmoretBackup.withSyncTransport(fn),
  prepare:async selection=>{
    const id=typeof selection==='object'?selection.contactId:selection;
    await dbReady
    const localScope=amoretContactScope(id)
    if(!localScope)throw Error('Select an existing restored contact')
    return window.AmoretBackup.withSyncTransport(({userId})=>{
      const old=window.AmoretTextSyncAuto?.configuration();
      if(typeof selection!=='object'&&old&&old.userId===userId&&old.contactId===Number(id)&&(old.localScope||old.conversation)===localScope)
        return {...old,localScope};
      if(typeof selection==='object'){
        if(selection.userId!==userId||(selection.localScope||selection.conversation)!==localScope)throw Error('自动同步联系人发生变化');
        if(selection.checkpointRestore){
          const v=amoretVerifiedCheckpoint;
          if(!v||v.cp.userId!==userId||v.cp.contactId!==Number(id)||v.cp.localScope!==localScope||v.cp.conversation!==selection.conversation)throw Error('Checkpoint identity not verified');
          return {userId,conversation:v.cp.conversation,localScope,contactId:Number(id),checkpointRestore:true};
        }
        if(selection.legacyMigration){
          const v=amoretVerifiedLegacy;
          if(!v||v.localScope!==localScope||v.conversation!==selection.conversation||v.contactId!==Number(id))throw Error('旧会话映射未验证');
          return {userId,conversation:v.conversation,localScope,contactId:Number(id),legacyMigration:true};
        }
        if(selection.conversation!==localScope)throw Error('自动同步联系人发生变化');
      }
      return {userId,conversation:localScope,localScope,contactId:Number(id)};
    })
  },
  isCurrent:c=>amoretContactScope(c.contactId)===(c.localScope||c.conversation),
  resolveReply:async(task,c)=>(await import('./local/services/chat.service.js')).resolveAmoretReply(task,c),
  run:(action,c)=>window.AmoretTextSyncPilot.run(action,c.contactId,c)
})
dbReady.then(()=>window.AmoretTextSyncAuto.resume()).catch(e=>console.warn('[amoret auto sync]',e))

window.AmoretSyncContacts=async()=>{
  await dbReady;
  if(!canAutoBackup())throw Error('聊天数据库尚未准备好');
  return syncDb.prepare("SELECT id,name FROM contacts WHERE kind='person' AND created_at>0 ORDER BY name,id").all();
};

window.AmoretSyncMutate=async(id,op,value)=>{
 const c=window.AmoretTextSyncAuto?.configuration();
 if(!c||!canAutoBackup())return false;
 const message=syncDb.prepare('SELECT contact_id FROM chat_messages WHERE id=?').get(Number(id));
 if(!message||Number(message.contact_id)!==Number(c.contactId))return false;
 const result=await window.AmoretTextSyncPilot.run('mutate',c.contactId,c,{id,op,value});
 if(result.queued)window.AmoretTextSyncAuto.syncNow();
 return !!result.queued;
};

/* First-login recovery: full validated backup only, same-page pristine database only.
 * Never merge automatically into an established installation. */
window.AmoretFreshRestore={
  async eligible(){
    await dbReady;
    return (await import('./local/db.js')).freshRestoreGuard();
  },
  async validate(p){
    const {validateBackupFile}=await import('./local/api.js');
    return p?.app==='eunoia'&&p.scope?.type==='full'&&Array.isArray(p.tables?.contacts)&&p.tables.contacts.length>0&&Array.isArray(p.tables?.chat_messages)&&!validateBackupFile(p);
  },
  async restore(p,guard){
    const {freshRestoreGuard,consumeFreshRestoreGuard,flushNow}=await import('./local/db.js');
    const {importBackup}=await import('./local/api.js');
    const {stopTicks,startTicks}=await import('./local/ticks.js');
    if(guard!=='confirmed-pristine-v1'||freshRestoreGuard()!==guard)throw Error('本机数据发生变化，已取消自动恢复');
    // Stop autonomous local writers during the import; the login panel already blocks ordinary clicks.
    stopTicks();
    try{
      if(!consumeFreshRestoreGuard())throw Error('本机数据发生变化');
      if(!await flushNow())throw Error('无法保存导入前本机状态');
      const result=await importBackup(p,'overwrite',null,{pristineRestore:true});
      if(!result?.ok)throw Error('历史数据恢复失败');
      return {ok:true};
    }catch(e){startTicks();throw e;}
  },
  afterRestore(){location.reload();}
};

window.AmoretFreshRestore.matchScope=async (payload,provenance=null)=>{
  await dbReady;
  amoretVerifiedLegacy=null;amoretVerifiedCheckpoint=null;
  if(!canAutoBackup()||payload?.app!=='eunoia'||payload.scope?.type!=='full'||!Array.isArray(payload.tables?.contacts)||!Array.isArray(payload.tables?.chat_messages))return null;
  const {sameMessageBaseline,ashveilBaseline,matchAshveilLegacy}=await import('./utils/amoret-auto-enroll.mjs');
  if(payload.scope.amoretCheckpoint!==undefined){
    // Only an exact snapshot restored by the guarded fresh-device importer
    // can transfer a cursor. An existing device must not skip its own events.
    if(!provenance?.restoredHere||!provenance.userId)return null;
    const raw=payload.scope.amoretCheckpoint;
    const {validateCheckpoint,checkpointRowsMatch}=await import('./utils/amoret-sync-checkpoint.mjs');
    const localScope=amoretContactScope(raw?.contactId);
    if(!localScope)return null;
    const cp=validateCheckpoint(raw,{userId:provenance.userId,site:'ashveil',contactId:raw.contactId,localScope,conversation:raw.conversation});
    const remote=payload.tables.chat_messages.filter(m=>m.contact_id===cp.contactId);
    const local=syncDb.prepare('SELECT * FROM chat_messages WHERE contact_id=?').all(cp.contactId);
    if(!sameMessageBaseline(local,remote,ashveilBaseline)||!checkpointRowsMatch(cp,syncDb.prepare('SELECT * FROM chat_messages').all()))return null;
    amoretVerifiedCheckpoint={cp,remote};
    return {contactId:cp.contactId,localScope,conversation:cp.conversation,checkpointRestore:true};
  }
  if(payload.scope.amoretLegacyIdentity!==undefined)return null;
  const matches=[];
  const localContacts=syncDb.prepare("SELECT * FROM contacts WHERE kind='person'").all();
  for(const c of payload.tables.contacts){
    if(c.kind!=='person'||!Number.isSafeInteger(c.id)||!Number.isSafeInteger(c.created_at)||c.created_at<=0)continue;
    const remote=payload.tables.chat_messages.filter(m=>m.contact_id===c.id);
    for(const localContact of localContacts){
      if(localContact.name!==c.name)continue;
      const local=syncDb.prepare('SELECT * FROM chat_messages WHERE contact_id=?').all(localContact.id);
      const localScope=amoretContactScope(localContact.id),conversation=JSON.stringify([c.id,c.created_at,c.kind]);
      if(localScope===conversation&&sameMessageBaseline(local,remote,ashveilBaseline)){
        matches.push({contactId:localContact.id,localScope,conversation});continue;
      }
      const legacy=matchAshveilLegacy(localContact,c,local,remote);
      if(legacy)matches.push({...legacy,legacyMigration:true,remoteContact:c,remoteRows:remote});
    }
  }
  const nonempty=matches.filter(m=>syncDb.prepare('SELECT id FROM chat_messages WHERE contact_id=? LIMIT 1').get(m.contactId));
  const eligible=nonempty.length?nonempty:matches;
  if(eligible.length!==1)return null;
  const match=eligible[0];
  if(match.legacyMigration)amoretVerifiedLegacy=match;
  return {contactId:match.contactId,localScope:match.localScope,conversation:match.conversation,legacyMigration:!!match.legacyMigration};
};

window.AmoretSyncCardChange=async(id,replacement=null)=>{
 const c=window.AmoretTextSyncAuto?.configuration();
 if(!c||!canAutoBackup())return false;
 const row=syncDb.prepare("SELECT content,owner_contact_id FROM cards WHERE id=? AND scope='contact' AND category='main' AND group_id IS NULL AND coalesce(asset_path,'')='' AND coalesce(blocked,0)=0").get(Number(id));
 if(!row||Number(row.owner_contact_id)!==Number(c.contactId))return false;
 const result=await window.AmoretTextSyncPilot.run('mutateCard',c.contactId,c,{text:row.content,replacement});
 if(result.queued)window.AmoretTextSyncAuto.syncNow();
 return !!result.queued;
};
