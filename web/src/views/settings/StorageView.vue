<template>
  <div class="sp-view">
    <AppHeader title="内存数据" back />
    <div class="sp-body">
      <!-- 存储用量 -->
      <div class="panel sec">
        <div class="usage-head">
          <span class="usage-title">
            <svg class="usage-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <ellipse cx="12" cy="5" rx="8" ry="3" />
              <path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5" />
              <path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
            </svg>
            存储用量
          </span>
          <span class="usage-meta">{{ fmtSize(stats.dbSize) }} / {{ fmtSize(CAP) }} ({{ pct }}%)</span>
        </div>

        <!-- 三段式占用条：聊天 / 内容 / 设置 -->
        <div class="usage-track">
          <div class="usage-fill" :style="{ width: pct + '%' }">
            <i v-for="g in legend" :key="g.key" class="seg" :class="'seg-' + g.key" :style="{ width: g.share + '%' }"></i>
          </div>
        </div>

        <!-- 图例明细 -->
        <div class="usage-legend">
          <div v-for="g in legend" :key="g.key" class="lg-row">
            <i class="lg-dot" :class="'dot-' + g.key"></i>
            <span class="lg-name">{{ g.label }}</span>
            <span class="lg-share">{{ g.shareText }}</span>
            <span class="lg-val">{{ fmtSize(g.bytes) }}</span>
          </div>
        </div>
        <p class="usage-foot">容量上限为展示值；图片 / 语音等附件随数据库一起存储，可用「迁移本地图片到云端」减小占用。</p>
      </div>

      <!-- 数据备份 -->
      <div class="panel sec">
        <div class="sec-title">数据备份</div>
        <button class="mini-btn" type="button" @click="openAmoretBackup">Amoret · 备份与同步</button>
        <p class="bk-hint">
          导出为 JSON 文件保存，换设备 / 换浏览器时导入即可恢复。图片、语音等附件都存在数据库里，会一起打包进备份。
        </p>
        <div class="bk-btns">
          <button class="mini-btn" @click="exportAll">全部导出</button>
          <button class="mini-btn" @click="openExport('feature')">按板块导出</button>
          <button class="mini-btn" @click="openExport('contacts')">按联系人导出</button>
          <button class="mini-btn" :disabled="importing" @click="pickFile">{{ importing ? '导入中…' : '导入数据' }}</button>
        </div>
        <input ref="fileEl" type="file" accept=".json,.gz,application/json,application/gzip" class="bk-file" @change="onFilePicked" />
      </div>

      <!-- 重置数据 -->
      <div class="panel sec">
        <div class="sec-title">重置数据</div>
        <p class="bk-hint">清空本设备上的全部本地数据（联系人、聊天、音乐、字卡等），并恢复初始状态，不可恢复。</p>
        <button class="mini-btn danger" :disabled="resetting" @click="askReset">
          {{ resetting ? '重置中…' : '重置数据' }}
        </button>
      </div>
    </div>

    <!-- 按板块导出弹窗 -->
    <Modal :show="featureOpen" title="按板块导出" width="360px" @close="featureOpen = false">
      <div class="exp-pane">
        <p class="exp-desc">勾选要导出的桌面功能板块；关联到的联系人、字卡、歌曲等会自动一起带上。</p>
        <label v-for="f in overview.features" :key="f.key" class="ck-row">
          <input type="checkbox" :value="f.key" v-model="picked.features" />
          <span class="ck-name">{{ f.label }}</span>
          <span class="ck-count">{{ f.count }} 条</span>
        </label>
        <p v-if="!overview.features.length" class="exp-empty">暂无板块数据</p>
      </div>

      <template #footer>
        <button class="mini-btn" @click="featureOpen = false">取消</button>
        <button class="mini-btn primary" :disabled="picked.features.length === 0" @click="doExport('feature')">导出</button>
      </template>
    </Modal>

    <!-- 按联系人导出弹窗 -->
    <Modal :show="contactsOpen" title="按联系人导出" width="360px" @close="contactsOpen = false">
      <div class="exp-pane">
        <p class="exp-desc">勾选联系人，与该联系人相关的全部数据（聊天、红包、设置、桌面、纪念日、字卡等）都会导出。</p>
        <label class="ck-row ck-all">
          <input type="checkbox" :checked="allContactsPicked" @change="toggleAllContacts" />
          <span class="ck-name">全选</span>
          <span class="ck-count">{{ picked.contacts.length }}/{{ overview.contacts.length }}</span>
        </label>
        <label v-for="c in overview.contacts" :key="c.id" class="ck-row">
          <input type="checkbox" :value="c.id" v-model="picked.contacts" />
          <span class="ck-ava">
            <img v-if="isImg(c.avatar)" :src="c.avatar" alt="" />
            <template v-else>{{ (c.name || '·').charAt(0) }}</template>
          </span>
          <span class="ck-name">{{ c.name || '未命名' }}</span>
          <span class="ck-count">{{ c.count }} 条</span>
        </label>
        <p v-if="!overview.contacts.length" class="exp-empty">暂无联系人</p>
      </div>

      <template #footer>
        <button class="mini-btn" @click="contactsOpen = false">取消</button>
        <button class="mini-btn primary" :disabled="picked.contacts.length === 0" @click="doExport('contacts')">导出</button>
      </template>
    </Modal>

    <!-- 导入弹窗 -->
    <Modal :show="importOpen" title="导入数据" width="360px" @close="onImportClose">
      <template v-if="parseError">
        <p class="imp-err">{{ parseError }}</p>
      </template>
      <template v-else-if="pending">
        <!-- 导入进行中：概要块依赖 pending.tables，而写入完成后该引用已被主动释放以省内存
             （见 backup.service.js），此时读它会显示 0 / 空备份引起误解。导入中只显示进度条。 -->
        <template v-if="!importing">
          <div class="imp-info">
            <div class="imp-row"><span>备份时间</span><span>{{ fmtTime(pending.created_at) }}</span></div>
            <div class="imp-row"><span>数据范围</span><span>{{ scopeText(pending.scope) }}</span></div>
            <div class="imp-row"><span>数据量</span><span>{{ totalRows(pending) }} 条</span></div>
          </div>
          <div class="bk-feats">
            <div v-for="f in featSummary.features" :key="f.key" class="feat-row">
              <span class="ck-name">{{ f.label }}</span>
              <span class="ck-count">{{ f.count }} 条</span>
            </div>
            <div v-for="o in featSummary.others" :key="o.label" class="feat-row">
              <span class="ck-name">{{ o.label }}</span>
              <span class="ck-count">{{ o.count }} 条</span>
            </div>
            <p v-if="!featSummary.features.length && !featSummary.others.length" class="exp-empty">（空备份）</p>
          </div>
          <p class="imp-warn">
            覆盖会用备份内容替换本机数据。此备份含歌曲 <b>{{ ((pending.tables && pending.tables.songs) || []).length }}</b> 首；
            若备份时间早于本机新增的歌曲/聊天，覆盖后这些新增内容会丢失。备份里没有的板块会自动保留，不确定请选「合并」。
          </p>
        </template>
        <!-- 导入中：显示进度（正在导入什么 + 进度条），替代下方按钮 -->
        <div v-if="importing" class="imp-progress">
          <div class="imp-prog-label">{{ progress.label || '正在导入…' }}</div>
          <div class="imp-prog-bar" :class="{ indeterminate: importIndeterminate }">
            <span :style="{ width: importPercent + '%' }"></span>
          </div>
          <div class="imp-prog-count" v-if="!importIndeterminate">
            {{ progress.done }} / {{ progress.total }} 条（{{ importPercent }}%）
          </div>
          <div class="imp-prog-count" v-else>数据较多时可能需要几分钟，请保持应用在前台…</div>
        </div>
        <div v-else class="imp-modes">
          <button class="imp-btn" :disabled="importing" @click="doImport('merge')">
            <b>合并到当前数据</b>
            <span>保留当前数据，备份内容作为新条目加入；同名联系人、同源歌曲会自动归并到已有条目</span>
          </button>
          <button class="imp-btn danger" :disabled="importing" @click="askOverwrite">
            <b>覆盖导入</b>
            <span>先删除当前相应数据，再用备份替换，不可恢复</span>
          </button>
        </div>
      </template>
      <template #footer>
        <button class="mini-btn" :disabled="importing" @click="importOpen = false">取消</button>
      </template>
    </Modal>

    <!-- 导出中加载层：点击导出立即显示，消除原生壳「点完没反应」的等待感 -->
    <Teleport to="body">
      <Transition name="modal-fade">
        <div v-if="exporting" class="exp-mask">
          <div class="exp-box anim-pop">
            <div class="exp-spinner"></div>
            <div class="exp-title">正在导出备份…</div>
            <div class="exp-sub">正在生成并保存到「下载」目录，请稍候</div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup>

import { ref, computed, onMounted } from 'vue'
import AppHeader from '@/components/layout/AppHeader.vue'
import Modal from '@/components/common/Modal.vue'
import {
  getStorageStats,
  getBackupOverview,
  buildBackup,
  importBackup,
  validateBackupFile,
  resetDb
} from '@/api/settings'
import { fmtBackupTime, backupScopeText, backupTotalRows, backupFeatureSummary } from '@/utils/backupInfo'
import { BACKUP_FORMAT } from '@/local/services/backup.service'
import { prepareReload } from '@/local/db'
import { exportJsonFile } from '@/utils/exportFile'
import { decodeBackupBinary } from '@/utils/backupCodec'
import { confirmDialog } from '@/utils/dialog'
import { useNotificationsStore } from '@/stores/notifications'

const toast = useNotificationsStore()
async function openAmoretBackup() {
  try {
    if (!window.AmoretBackup?.open) throw new Error('备份组件尚未加载')
    await window.AmoretBackup.open()
  } catch (err) {
    toast.pushToast({ title: '备份入口暂不可用', text: err.message })
  }
}

/* ─────────── 存储用量 ─────────── */
const CAP = 512 * 1024 * 1024 // 展示用容量上限
const stats = ref({ tables: [], dbSize: 0, groups: { chat: {}, content: {}, settings: {} } })
const groups = computed(() => stats.value.groups || { chat: {}, content: {}, settings: {} })
const pct = computed(() => {
  const v = Number(stats.value.dbSize) || 0
  return Math.min(100, Math.round((v / CAP) * 1000) / 10)
})

/* 占用条三段：按各分组占总用量的比例分配 */
const legend = computed(() => {
  const g = stats.value.groups || { chat: {}, content: {}, settings: {} }
  const total = Number(stats.value.dbSize) || 0
  return [
    { key: 'chat', label: '聊天记录', bytes: Number(g.chat?.bytes) || 0 },
    { key: 'content', label: '内容数据', bytes: Number(g.content?.bytes) || 0 },
    { key: 'settings', label: '联系人设置', bytes: Number(g.settings?.bytes) || 0 }
  ].map((x) => {
    const share = total > 0 ? Math.round((x.bytes / total) * 1000) / 10 : 0
    return { ...x, share, shareText: total > 0 ? `${share}%` : '—' }
  })
})

function fmtSize(n) {
  const v = Number(n) || 0
  if (v < 1024) return `${v} B`
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`
  return `${(v / 1024 / 1024).toFixed(2)} MB`
}

async function load() {
  try {
    const d = await getStorageStats()
    stats.value = d || { tables: [], dbSize: 0, groups: { chat: {}, content: {}, settings: {} } }
  } catch (e) {
    /* 忽略，保留上次数据 */
  }
}

/* ─────────── 导出 ─────────── */
const featureOpen = ref(false)
const contactsOpen = ref(false)
const overview = ref({ features: [], contacts: [] })
const picked = ref({ features: [], contacts: [] })

const allContactsPicked = computed(() =>
  overview.value.contacts.length > 0 && picked.value.contacts.length === overview.value.contacts.length)

function isImg(a) {
  return !!a && (a.startsWith('data:') || a.startsWith('http') || a.startsWith('/assets') || a.startsWith('blob:'))
}

async function openExport(scope) {
  picked.value = { features: [], contacts: [] }
  try {
    overview.value = await getBackupOverview()
  } catch (e) {
    toast.pushToast({ title: '读取数据失败', text: e.message })
    return
  }
  if (scope === 'feature') featureOpen.value = true
  else contactsOpen.value = true
}

function toggleAllContacts(e) {
  picked.value.contacts = e.target.checked ? overview.value.contacts.map((c) => c.id) : []
}

function downloadBackup(data) {
  /* 最终防线：历史上 buildBackup 曾被包成 async，Promise 被 JSON.stringify
     成 {}，导出 2 字节空文件且无任何报错。这里校验格式，非法直接抛错。 */
  if (!data || typeof data !== 'object' || data.format !== BACKUP_FORMAT || !data.tables) {
    throw new Error('备份数据生成失败，请重试')
  }
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const filename = `eunoia-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`
  // 直接传对象给 exportJsonFile：原生壳走「流式生成 + 分块写入」，不一次性 stringify 巨对象，
  // 避免主线程被占住触发 ANR 卡退；并返回可见位置，UI 据此明确告知用户文件去哪了。
  return exportJsonFile(filename, data)
}

/* 全部导出：无需选择，直接下载 */
async function exportAll() {
  if (exporting.value) return
  exporting.value = true
  try {
    /* buildBackup 同步返回；await 防御底层若改成 async 时 Promise 被
       JSON.stringify 成 {} 的历史 bug（导出空文件不可用） */
    const res = await downloadBackup(await buildBackup({ type: 'full' }))
    toast.pushToast({ title: '已导出备份文件', text: '已保存到「下载」目录：' + res.location })
  } catch (e) {
    toast.pushToast({ title: '导出失败', text: e.message })
  } finally {
    exporting.value = false
  }
}

async function doExport(scope) {
  if (exporting.value) return
  exporting.value = true
  try {
    const data = await buildBackup(
      scope === 'feature'
        ? { type: 'feature', features: picked.value.features }
        : { type: 'contacts', contacts: picked.value.contacts }
    )
    const res = await downloadBackup(data)
    if (scope === 'feature') featureOpen.value = false
    else contactsOpen.value = false
    toast.pushToast({ title: '已导出备份文件', text: '已保存到「下载」目录：' + res.location })
  } catch (e) {
    toast.pushToast({ title: '导出失败', text: e.message })
  } finally {
    exporting.value = false
  }
}

/* ─────────── 导出 ─────────── */
/* 导出中加载层：点击导出立即显示，避免原生壳「点完没反应、要等一会」的等待感
   （网页版一点就弹浏览器下载栏，原生版要等 buildBackup+生成+写盘全跑完才弹 toast，
   中间无反馈；加此层后点完立刻有 spinner，体感与网页版一致）。 */
const exporting = ref(false)

/* ─────────── 导入 ─────────── */
const fileEl = ref(null)
const importOpen = ref(false)
const importing = ref(false)
const pending = ref(null)
const parseError = ref('')
/* 导入进度：{ phase, label, done, total }，由 importBackup 的 onProgress 回调实时填充，
   用于展示「正在导入 X」与进度条（避免导入中界面无反馈、不知是否在跑）。 */
const progress = ref({ phase: 'prepare', label: '', done: 0, total: 0 })
const importPercent = computed(() => {
  const p = progress.value
  if (!p.total) return 0
  return Math.min(100, Math.max(0, Math.round((p.done / p.total) * 100)))
})
/* 清理 / 保存阶段无总行数，进度条走不确定动画 */
const importIndeterminate = computed(() => {
  const p = progress.value
  return p.phase !== 'import' || !p.total
})
function onImportProgress(p) { progress.value = p }

function pickFile() {
  if (fileEl.value) fileEl.value.click()
}

/* 读文件为原始字节（不是文本）：gzip 备份是二进制，readAsText 会把压缩字节
   按字符解码破坏数据；统一走 ArrayBuffer 再由 backupCodec / 解码 Worker 自动识别压缩 / 未压缩。 */
function readBytes(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result)
    r.onerror = () => reject(r.error || new Error('读取失败'))
    r.readAsArrayBuffer(file)
  })
}

/* 在 Web Worker 里完成「gzip 解压 → JSON.parse → 校验」，把高内存的解码阶段
 * 移出主线程。主线程只接收解析后的对象树，峰值内存大幅下降；且解码若 OOM / 抛错，
 * 由 worker.onerror 捕获，只报错、完全不碰数据库，绝不变砖或丢数据。
 * 兼容降级：环境不支持 Worker 时退回主线程同步解码（decodeBackupBinary）。 */
function decodeWithWorker(bytes) {
  return new Promise((resolve, reject) => {
    let worker
    const cleanup = () => { try { if (worker) worker.terminate() } catch (e) { /* ignore */ } }
    try {
      if (typeof Worker === 'undefined') {
        // 降级：无 Worker 环境，主线程解码
        try { resolve(decodeBackupBinary(bytes)) } catch (e) { reject(e) }
        return
      }
      worker = new Worker(new URL('../../workers/importDecode.worker.js', import.meta.url), { type: 'module' })
      const timer = setTimeout(() => {
        cleanup()
        reject(new Error('备份解析超时（文件可能过大或已损坏）'))
      }, 5 * 60 * 1000)
      worker.onmessage = (ev) => {
        const data = ev.data || {}
        if (!data.ok) {
          clearTimeout(timer)
          cleanup()
          reject(new Error(data.error || '备份解析失败'))
          return
        }
        if (!data.payload) return // 仅握手/其它消息，忽略
        clearTimeout(timer)
        cleanup()
        resolve(data.payload)
      }
      worker.onerror = (e) => {
        // Worker 崩溃（含解码阶段 OOM）：绝不抛到主线程导致 App 闪退，转为干净报错
        clearTimeout(timer)
        cleanup()
        reject(new Error('备份解析失败：设备内存可能不足或文件已损坏，请尝试分板块导出/导入'))
      }
      // 转移 ArrayBuffer 所有权，避免主线程再持有一份副本
      worker.postMessage({ bytes }, [bytes])
    } catch (e) {
      cleanup()
      reject(e)
    }
  })
}

async function onFilePicked(e) {
  const file = e.target.files && e.target.files[0]
  e.target.value = ''
  if (!file) return
  /* 体积护栏：仅拦明显不可行的超大文件（极低内存设备解析会 OOM）。
     此前 80MB 硬上限过严——旧版「合并=复制」bug 会把数据整表复制、备份被撑大，
     导致正常备份也被挡在外面无法导入。放开后由 importBackup 自身的崩溃回滚
     （失败时 reloadFromStorage 恢复到导入前磁盘状态）保证本地数据不丢。 */
  /* 体积护栏：压缩备份(.json.gz)体积只有未压缩的 1/3 左右，同一护栏能放行更大的原数据。
     此前 80MB 硬上限过严——旧版「合并=复制」bug 会把数据整表复制、备份被撑大，
     导致正常备份也被挡在外面无法导入。放开后由 importBackup 自身的崩溃回滚
     （失败时 reloadFromStorage 恢复到导入前磁盘状态）保证本地数据不丢。 */
  if (file.size > 300 * 1024 * 1024) {
    toast.pushToast({ title: '文件过大', text: '备份文件超过 300MB，可能无法在低端设备导入（可尝试分板块导出/导入）' })
    return
  }
  parseError.value = ''
  pending.value = null
  try {
    const data = await decodeWithWorker(await readBytes(file))
    const err = validateBackupFile(data)
    if (err) {
      parseError.value = err
    } else {
      pending.value = data
    }
  } catch (err) {
    parseError.value = '无法解析该文件：' + (err && err.message ? err.message : '格式不正确')
  }
  importOpen.value = true
}

function fmtTime(ts) { return fmtBackupTime(ts) }

function scopeText(s) { return backupScopeText(s) }

function totalRows(data) { return backupTotalRows(data) }

/* 备份内容按板块汇总（与「按板块导出」弹窗同口径） */
const featSummary = computed(() => backupFeatureSummary(pending.value))

async function doImport(mode) {
  if (!pending.value || importing.value) return
  importing.value = true
  progress.value = { phase: 'prepare', label: '正在准备数据…', done: 0, total: 0 }
  try {
    const r = await importBackup(pending.value, mode, onImportProgress)
    /* 显示「导入完成」短暂停顿，让用户明确看到成功，再刷新页面 */
    progress.value = { phase: 'done', label: '导入完成 ✓', done: 0, total: 0 }
    await new Promise((resolve) => setTimeout(resolve, 800))
    importOpen.value = false
    toast.pushToast({ title: mode === 'overwrite' ? '已覆盖导入' : '已合并导入', text: r.text })
    /* 刷新前先收尾：等在途落盘完成、关闭 IndexedDB 连接、禁止 pagehide 再发起
       整库导出。否则旧文档残留的连接 / 大 blob 写入事务会把 reload 后新页面的
       数据库打开卡住，表现为「重进一直停在启动界面，必须清后台」。 */
    await prepareReload()
    window.location.reload()
  } catch (err) {
    toast.pushToast({ title: '导入失败', text: err && err.message ? err.message : '未知错误' })
  } finally {
    importing.value = false
  }
}

async function askOverwrite() {
  const ok = await confirmDialog({
    title: '确认覆盖导入',
    text: '覆盖会先删除当前相应数据，再用备份替换，且不可恢复。确定继续？',
    danger: true,
    okText: '覆盖'
  })
  if (ok) doImport('overwrite')
}

/* 导入中不允许关闭弹窗（避免误触打断导入） */
function onImportClose() {
  if (importing.value) return
  importOpen.value = false
}

/* ─────────── 重置数据 ─────────── */
const resetting = ref(false)

async function askReset() {
  if (resetting.value) return
  const ok = await confirmDialog({
    title: '确认重置数据',
    text: '这将清空本设备上的全部本地数据（联系人、聊天、音乐、字卡等），并恢复初始状态，不可恢复。确定继续？',
    danger: true,
    okText: '重置'
  })
  if (!ok) return
  resetting.value = true
  try {
    await resetDb()
    toast.pushToast({ title: '已重置数据' })
    await prepareReload()
    window.location.reload()
  } catch (err) {
    resetting.value = false
    toast.pushToast({ title: '重置失败', text: err && err.message ? err.message : '未知错误' })
  }
}

onMounted(load)
</script>

<style scoped>
.sp-view { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.sp-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 12px; }
.panel { background: var(--bg-screen); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow); }
.sec { padding: 14px; }
.sec-title { font-size: 14px; font-weight: 700; margin-bottom: 8px; }
.mini-btn {
  border: 1px solid var(--border); background: var(--bg-soft);
  border-radius: 999px; padding: 5px 12px; font-size: 12px; color: var(--text);
}
.mini-btn:disabled { opacity: 0.6; }
.mini-btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
.bk-btns .mini-btn,
.mini-btn.danger { padding: 12px; font-size: 14px; border-radius: var(--radius); }
.mini-btn.danger { border-color: #c0576b; color: #c0576b; width: 100%; }
.mini-btn.danger:active { background: rgba(192, 87, 107, 0.08); }
.stat-row {
  display: flex; align-items: center; justify-content: space-between;
  padding: 9px 2px; font-size: 14px; color: var(--text);
  border-bottom: 1px solid var(--border);
}
.stat-row:last-child { border-bottom: none; }
.stat-label { color: var(--text); }
.stat-value { color: var(--text-soft); font-size: 13px; }
.stat-row.total .stat-label { font-weight: 600; }
.stat-row.total .stat-value { color: var(--text); font-weight: 600; }

/* 数据备份 */
.bk-hint { font-size: 12px; color: var(--text-soft); line-height: 1.7; margin: 0 0 10px; }
.bk-btns { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.bk-btns .mini-btn { width: 100%; }
.bk-file { display: none; }

/* 存储用量 */
/* ── 存储用量：总览数字 + 三段式占用条 + 图例明细 ── */
.usage-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.usage-title { display: inline-flex; align-items: center; gap: 7px; font-size: 15px; font-weight: 700; align-self: center; }
.usage-ic { width: 18px; height: 18px; color: #9aa3ad; }
.usage-meta { font-size: 13px; font-weight: 600; color: #c0956a; white-space: nowrap; }
.usage-track { height: 10px; border-radius: 999px; background: var(--bg-soft); overflow: hidden; margin: 14px 0 12px; }
.usage-fill { height: 100%; border-radius: 999px; overflow: hidden; display: flex; background: linear-gradient(90deg, #c0956a, #d9b285); transition: width .3s ease; }
.usage-fill .seg { display: block; height: 100%; }
.seg-chat { background: transparent; }               /* 底色即聊天（渐变） */
.seg-content { background: rgba(155, 108, 255, 0.85); }
.seg-settings { background: rgba(53, 181, 124, 0.8); }
.usage-legend { display: flex; flex-direction: column; }
.lg-row { display: flex; align-items: center; gap: 9px; padding: 9px 2px; border-bottom: 1px solid var(--border); font-size: 13px; }
.lg-row:last-child { border-bottom: none; }
.lg-dot { width: 9px; height: 9px; border-radius: 50%; flex: 0 0 auto; }
.dot-chat { background: linear-gradient(90deg, #c0956a, #d9b285); }
.dot-content { background: rgba(155, 108, 255, 0.85); }
.dot-settings { background: rgba(53, 181, 124, 0.8); }
.lg-name { color: var(--text); }
.lg-share { flex: 1 1 auto; font-size: 12px; color: var(--text-soft); padding-left: 4px; }
.lg-val { font-size: 13px; font-weight: 600; color: var(--text); }
.usage-foot { margin: 10px 0 0; font-size: 11px; line-height: 1.6; color: var(--text-soft); }

/* 导出弹窗 */
.exp-desc { font-size: 12px; color: var(--text-soft); line-height: 1.6; margin: 0 0 8px; }
.exp-empty { font-size: 12px; color: var(--text-soft); text-align: center; padding: 18px 0; margin: 0; }
.ck-row {
  display: flex; align-items: center; gap: 9px; padding: 9px 2px;
  font-size: 14px; color: var(--text); border-bottom: 1px solid var(--border);
}
.ck-row:last-child { border-bottom: none; }
.ck-all { font-weight: 600; }
.ck-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ck-count { font-size: 12px; color: var(--text-soft); flex: 0 0 auto; }
.ck-ava {
  width: 30px; height: 30px; border-radius: 50%; flex: 0 0 auto;
  background: var(--avatar-bg); color: var(--avatar-fg);
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 13px; overflow: hidden;
}
.ck-ava img { width: 100%; height: 100%; object-fit: cover; }

/* 导入弹窗 */
.imp-err { color: #c0576b; font-size: 13px; line-height: 1.7; margin: 0; }
.imp-warn { font-size: 12px; line-height: 1.6; color: #9a6a2a; background: rgba(197,164,126,.14); border-radius: 8px; padding: 8px 10px; margin: 0 0 10px; }
.imp-warn b { color: #8a5518; }
.imp-info { border: 1px solid var(--border); border-radius: var(--radius); padding: 8px 12px; margin-bottom: 10px; }
.imp-row { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; padding: 4px 0; }
.imp-row span:first-child { color: var(--text-soft); flex: 0 0 auto; }
.imp-row span:last-child { text-align: right; word-break: break-all; }
/* 备份内容板块列表（与「按板块导出」弹窗同口径） */
.bk-feats { border: 1px solid var(--border); border-radius: var(--radius); padding: 2px 12px; margin-bottom: 12px; max-height: 38vh; overflow: auto; }
.feat-row { display: flex; align-items: center; gap: 9px; padding: 8px 0; font-size: 13px; color: var(--text); border-bottom: 1px solid var(--border); }
.feat-row:last-child { border-bottom: none; }
.feat-row .ck-name { flex: 1 1 auto; min-width: 0; }
.feat-row .ck-count { font-size: 12px; color: var(--text-soft); flex: 0 0 auto; }
.imp-modes { display: flex; flex-direction: column; gap: 10px; }
.imp-btn {
  display: flex; flex-direction: column; gap: 3px; text-align: left;
  border: 1px solid var(--border); background: var(--bg-soft);
  border-radius: var(--radius); padding: 12px; color: var(--text);
}
.imp-btn b { font-size: 14px; }
.imp-btn span { font-size: 12px; color: var(--text-soft); line-height: 1.5; }
.imp-btn.danger { border-color: #c0576b; }
.imp-btn.danger b { color: #c0576b; }
.imp-btn:disabled { opacity: 0.6; }

/* 导入进度：取代按钮区，显示「正在导入 X」+ 进度条 + 计数 */
.imp-progress { display: flex; flex-direction: column; gap: 10px; padding: 4px 2px; }
.imp-prog-label { font-size: 14px; font-weight: 600; color: var(--text); text-align: center; }
.imp-prog-bar {
  position: relative; height: 8px; border-radius: 5px;
  background: var(--bg-soft); overflow: hidden; border: 1px solid var(--border);
}
.imp-prog-bar > span {
  position: absolute; left: 0; top: 0; bottom: 0; width: 0;
  background: var(--accent); border-radius: 5px;
  transition: width 0.2s ease;
}
/* 清理 / 保存阶段无总行数：走不确定的流动动画，表示「在跑但不知百分比」 */
.imp-prog-bar.indeterminate > span {
  width: 35% !important; transition: none;
  animation: imp-indet 1.1s ease-in-out infinite;
}
@keyframes imp-indet {
  0% { left: -35%; }
  100% { left: 100%; }
}
.imp-prog-count { font-size: 12px; color: var(--text-soft); text-align: center; }

/* 导出中加载层 */
.exp-mask {
  position: fixed; inset: 0;
  background: rgba(60, 50, 56, 0.45);
  display: flex; align-items: center; justify-content: center;
  z-index: 1000;
}
.exp-box {
  width: 80%; max-width: 300px;
  background: var(--bg-screen); border-radius: var(--radius);
  box-shadow: var(--shadow-strong);
  padding: 26px 20px; text-align: center;
}
.exp-spinner {
  width: 38px; height: 38px; margin: 0 auto 14px;
  border: 4px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: exp-spin 0.8s linear infinite;
}
@keyframes exp-spin { to { transform: rotate(360deg); } }
.exp-title { font-size: 15px; font-weight: 600; color: var(--text); }
.exp-sub { margin-top: 8px; font-size: 12px; color: var(--text-soft); }
</style>
