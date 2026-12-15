<template>
  <div class="stats-view">
    <!-- 联系人切换放到顶部导航栏最右侧（与心情手账同款交互） -->
    <AppHeader title="统计" back>
      <template #right>
        <div class="st-select">
          <button class="st-select-btn" type="button" aria-label="切换联系人" @click="contactOpen = !contactOpen">
            <AppAvatar v-if="curContact" :name="curContact.name" :avatar="curContact.chat_avatar || curContact.avatar" :size="24" />
            <AppIcon v-else name="user" :size="18" color="var(--text-soft)" />
            <AppIcon name="chevron-down" :size="11" color="var(--text-soft)" />
          </button>
          <div v-if="contactOpen" class="st-select-pop">
            <button
              v-for="c in contacts"
              :key="c.id"
              class="st-select-opt"
              type="button"
              @click="pickContact(c)"
            >
              <AppAvatar :name="c.name" :avatar="c.chat_avatar || c.avatar" :size="22" />
              <span class="st-select-name">{{ c.name }}</span>
              <AppIcon v-if="curContact && String(c.id) === String(curContact.id)" name="check" :size="14" color="var(--accent)" />
            </button>
            <div v-if="!contacts.length" class="st-select-empty">还没有联系人，先去添加一个吧</div>
          </div>
        </div>
      </template>
    </AppHeader>

    <!-- 页签：统计 / 消息收藏 / 提问 / 红包 / 邀请 -->
    <div class="st-tabs">
      <button
        v-for="t in TABS"
        :key="t.key"
        class="st-tab"
        :class="{ on: curTab === t.key }"
        type="button"
        @click="curTab = t.key"
      >
        <AppIcon v-if="t.icon" :name="t.icon" :size="13" />
        <span>{{ t.name }}</span>
      </button>
    </div>

    <div class="sv-body" @click="contactOpen = false">
      <div v-if="loading" class="sv-loading">加载中…</div>

      <template v-else>
        <!-- ── 统计 ── -->
        <template v-if="curTab === 'days'">
          <div v-if="!total" class="sv-empty">
            <div class="sv-empty-emoji">📊</div>
            <div class="sv-empty-title">还没有聊天数据</div>
            <div class="sv-empty-sub">去和 TA 聊几句，这里就会长出你们的相处记录</div>
          </div>
          <template v-else>
            <!-- 主卡：总消息数（左大数字 + 右标签）+ 相处天数 -->
            <div class="st-card st-main">
              <div class="st-main-num">{{ total }}</div>
              <div class="st-main-side">
                <div class="st-main-label">总消息数</div>
                <div class="st-main-sub">已联系 {{ stat.days }} 天</div>
              </div>
            </div>
            <!-- TA / 我 双栏：数字 + 迷你比例条（我在右边） -->
            <div class="st-pair">
              <div class="st-card st-mini">
                <div class="st-mini-top">
                  <AppAvatar class="st-mini-ava" :name="curContact ? curContact.name : '对方'" :avatar="curContact ? curContact.chat_avatar || curContact.avatar : ''" :size="26" />
                  <span class="st-mini-name">{{ curContact ? curContact.name : '对方' }}发送的</span>
                </div>
                <div class="st-mini-num">{{ stat.taCount }}</div>
                <div class="st-mini-bar"><i class="st-mini-bar-ta" :style="{ width: pctTa + '%' }" /></div>
                <div class="st-mini-sub">{{ pctTa }}%</div>
              </div>
              <div class="st-card st-mini">
                <div class="st-mini-top">
                  <AppAvatar class="st-mini-ava" :name="'我'" :avatar="myAvatar" :size="26" />
                  <span class="st-mini-name">我发送的</span>
                </div>
                <div class="st-mini-num">{{ stat.meCount }}</div>
                <div class="st-mini-bar"><i class="st-mini-bar-me" :style="{ width: pctMe + '%' }" /></div>
                <div class="st-mini-sub">{{ pctMe }}%</div>
              </div>
            </div>
            <!-- 初次相遇 / 最近联络 -->
            <div class="st-card st-meet">
              <div class="st-meet-row">
                <span class="st-meet-badge"><AppIcon name="flower" :size="13" color="#fff" /></span>
                <div class="st-meet-main">
                  <div class="st-meet-label">初次相遇</div>
                  <div class="st-meet-val">{{ fmtFull(stat.firstAt) }}</div>
                </div>
              </div>
              <div class="st-meet-row">
                <span class="st-meet-badge st-meet-badge-hot"><AppIcon name="heart" :size="13" color="#fff" /></span>
                <div class="st-meet-main">
                  <div class="st-meet-label">最近联络</div>
                  <div class="st-meet-val">{{ fmtFull(stat.lastAt) }}</div>
                </div>
              </div>
            </div>
            <!-- 明细行 -->
            <div class="st-card">
              <div class="st-row">
                <span class="st-row-label">文字数量</span>
                <span class="st-row-val">{{ stat.chars }} 字</span>
              </div>
              <div class="st-row">
                <span class="st-row-label">最常聊天时间</span>
                <span class="st-row-val">{{ stat.bestHour }}</span>
              </div>
              <div class="st-row">
                <span class="st-row-label">最常聊天日期</span>
                <span class="st-row-val">{{ stat.bestWeekday }}</span>
              </div>
              <div class="st-row">
                <span class="st-row-label">平均每日消息</span>
                <span class="st-row-val">{{ stat.avgDaily }} 条</span>
              </div>
              <div class="st-row">
                <span class="st-row-label">最长连续聊天</span>
                <span class="st-row-val">{{ stat.streak }} 天</span>
              </div>
              <div class="st-row">
                <span class="st-row-label">单日最高消息</span>
                <span class="st-row-val">{{ stat.maxDay }} 条</span>
              </div>
              <div class="st-row">
                <span class="st-row-label">收藏记录</span>
                <span class="st-row-val">{{ stat.favs }} 条</span>
              </div>
            </div>
          </template>
        </template>

        <!-- ── 消息收藏（只收消息：文本 / 图片 / 语音 / 红包等；提问归「提问」tab）
                子页签：我的收藏（我收藏的消息）/ TA的收藏（TA 收藏我的消息） ── -->
        <template v-else-if="curTab === 'fav'">
          <div class="st-subtabs">
            <button class="st-subtab" :class="{ on: favTab === 'mine' }" type="button" @click="favTab = 'mine'">
              我的收藏<span class="st-subtab-n">{{ myFavs.length }}</span>
            </button>
            <button class="st-subtab" :class="{ on: favTab === 'ta' }" type="button" @click="favTab = 'ta'">
              TA的收藏<span class="st-subtab-n">{{ taFavs.length }}</span>
            </button>
          </div>
          <div v-if="!curFavs.length" class="sv-empty">
            <div class="sv-empty-emoji">⭐</div>
            <div class="sv-empty-title">{{ favTab === 'mine' ? '还没有收藏' : 'TA还没有收藏你的消息' }}</div>
            <div class="sv-empty-sub">{{ favTab === 'mine' ? '长按聊天里的气泡，点「收藏」即可把消息存到这里' : '聊天时 TA 会偶尔收藏你发的消息，会自动归到这里' }}</div>
          </div>
          <template v-else>
            <div v-for="g in favGroups" :key="g.key" class="st-group">
              <button class="st-group-head" type="button" @click="toggleGroup('fav', g.key)">
                <AppIcon class="st-group-arrow" :class="{ rot: !isOpen('fav', g.key) }" name="chevron-down" :size="13" color="var(--text-soft)" />
                <span class="st-group-title">{{ g.label }}</span>
                <span class="st-group-n">{{ g.items.length }} 条</span>
              </button>
              <div v-if="isOpen('fav', g.key)" class="st-favs">
                <div v-for="it in g.items" :key="it.id" class="st-card st-fav-card">
                  <AppAvatar
                    class="st-fav-avatar"
                    :name="favName(it)"
                    :avatar="it.sender === 'me' ? myAvatar : (curContact ? curContact.chat_avatar || curContact.avatar : '')"
                    :size="40"
                  />
                  <div class="st-fav-main">
                    <div class="st-fav-head">
                      <span class="st-fav-name">{{ favName(it) }}</span>
                      <span class="st-fav-time">{{ fmtFull(it.created_at) }}</span>
                    </div>
                    <!-- 语音：可点击播放的语音条 + 转写文字在下方（单行省略） -->
                    <div v-if="it.content_type === 'voice'" class="st-voice">
                      <button class="st-voice-bar" type="button" @click="playVoice(it)">
                        <span class="st-voice-ico" :class="{ playing: playingId === String(it.id) }">
                          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
                            <circle cx="6" cy="12" r="1.6" fill="currentColor" stroke="none" />
                            <path d="M10.6 8.6a5.6 5.6 0 0 1 0 6.8" />
                            <path d="M14.2 5.8a10 10 0 0 1 0 12.4" />
                          </svg>
                        </span>
                        <span v-if="voiceDur(it)" class="st-voice-dur">{{ voiceDur(it) }}"</span>
                      </button>
                      <div v-if="it.text" class="st-voice-asr">{{ it.text }}</div>
                    </div>
                    <!-- 红包 -->
                    <div v-else-if="it.content_type === 'redpacket'" class="st-fav-rp">
                      <AppIcon name="redpacket" :size="14" color="#e05a4e" />
                      <span class="st-fav-rp-text">{{ parseJSON(it.text).wish || '红包' }}</span>
                    </div>
                    <!-- 图片 -->
                    <img v-else-if="it.asset_path" :src="it.asset_path" class="st-fav-img" />
                    <!-- 文本 / 信件 -->
                    <div v-else class="st-fav-text">{{ it.text || (it.content_type === 'letter' ? '[信件]' : '') }}</div>
                  </div>
                  <button v-if="(it.fav_by || 'me') === 'me' && it.message_id != null && !['letter','question'].includes(it.content_type)" type="button" class="st-fav-remove" aria-label="取消收藏" title="取消收藏" @click.stop="removeOwnFavorite(it)"><AppIcon name="star" :size="16" color="#e8b94e" filled /></button>
                  <AppIcon v-else class="st-fav-star" name="star" :size="16" color="#e8b94e" filled />
                </div>
              </div>
            </div>
          </template>
        </template>

        <!-- ── 通话记录：每条 content_type='call' 的消息即一次通话，
                头像与「谁发起」取该条消息的 sender（发起方），按年月分组可折叠 ── -->
        <template v-else-if="curTab === 'calls'">
          <div v-if="!calls.length" class="sv-empty">
            <div class="sv-empty-emoji">📞</div>
            <div class="sv-empty-title">还没有通话记录</div>
            <div class="sv-empty-sub">和 TA 打一通电话，这里会记下每次通话的时间与时长</div>
          </div>
          <template v-else>
            <div class="st-q-sum">
              <span class="st-q-sum-num">{{ calls.length }}</span>
              <span class="st-q-sum-label">累计通话</span>
              <span class="st-q-sum-ans">{{ callsConnected }} 次已接通 · 共 {{ fmtDur(callsTotalDur) }}</span>
            </div>
            <div v-for="g in callGroups" :key="g.key" class="st-group">
              <button class="st-group-head" type="button" @click="toggleGroup('calls', g.key)">
                <AppIcon class="st-group-arrow" :class="{ rot: !isOpen('calls', g.key) }" name="chevron-down" :size="13" color="var(--text-soft)" />
                <span class="st-group-title">{{ g.label }}</span>
                <span class="st-group-n">{{ g.items.length }} 次</span>
              </button>
              <div v-if="isOpen('calls', g.key)" class="st-favs">
                <div v-for="c in g.items" :key="c.id" class="st-card st-fav-card st-call-card">
                  <AppAvatar
                    class="st-fav-avatar"
                    :name="callFromName(c)"
                    :avatar="c.sender === 'me' ? myAvatar : (curContact ? curContact.chat_avatar || curContact.avatar : '')"
                    :size="40"
                  />
                  <div class="st-fav-main">
                    <div class="st-fav-head">
                      <span class="st-fav-name">{{ callFromName(c) }}发起</span>
                      <span class="st-fav-time">{{ fmtFull(c.at) }}</span>
                    </div>
                    <div class="st-call-status" :class="{ bad: isAbnormalCall(c) }">
                      <AppIcon name="phone" :size="13" />
                      <span>{{ callStatus(c) }}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </template>
        </template>

        <!-- ── 提问（含双方提问与回答） ── -->
        <template v-else-if="curTab === 'q'">
          <div v-if="!questions.length" class="sv-empty">
            <div class="sv-empty-emoji">❓</div>
            <div class="sv-empty-title">还没有提问</div>
            <div class="sv-empty-sub">聊天里发出提问后，这里会记录每一次发起与回答</div>
          </div>
          <template v-else>
            <div class="st-q-sum">
              <span class="st-q-sum-num">{{ questions.length }}</span>
              <span class="st-q-sum-label">累计提问</span>
              <span class="st-q-sum-ans">{{ answeredCount }} 个已回答</span>
            </div>
            <div class="st-favs">
              <div v-for="(q, i) in questions" :key="i" class="st-card st-fav-card">
                <AppAvatar
                  class="st-fav-avatar"
                  :name="q.sender === 'me' ? '我' : (curContact ? curContact.name : '对方')"
                  :avatar="q.sender === 'me' ? myAvatar : (curContact ? curContact.chat_avatar || curContact.avatar : '')"
                  :size="40"
                />
                <div class="st-fav-main">
                  <div class="st-fav-head">
                    <span class="st-fav-name">{{ q.sender === 'me' ? '我' : (curContact ? curContact.name : '对方') }}发起</span>
                    <span class="st-fav-time">{{ fmtFull(q.time) }}</span>
                  </div>
                  <div class="st-q">
                    <span class="st-q-tag">{{ qLabel(q.type) }}</span>
                    <div class="st-q-text">{{ q.question }}</div>
                    <div v-if="q.options?.length" class="st-q-opts">
                      <div v-for="(o, j) in q.options" :key="j" class="st-q-opt" :class="{ on: q.picked.some((p) => p.i === j) }">
                        <span class="st-q-opt-key">{{ ['A','B','C','D','E','F'][j] || j + 1 }}</span>
                        <span class="st-q-opt-txt">{{ o }}</span>
                        <AppIcon v-if="q.picked.some((p) => p.i === j)" name="check" :size="13" color="var(--accent)" />
                      </div>
                    </div>
                    <!-- 问答题回答 / 选择题兜底原文 -->
                    <div v-if="q.ansText && !q.picked.length" class="st-q-ans">
                      <AppIcon name="chat" :size="12" color="var(--text-soft)" />
                      <span>回答：{{ q.ansText }}</span>
                    </div>
                    <div v-else-if="!q.ansText" class="st-q-ans st-q-ans-none">等待回答…</div>
                  </div>
                </div>
              </div>
            </div>
          </template>
        </template>

        <!-- ── 红包 ── -->
        <template v-else-if="curTab === 'rp'">
          <div v-if="!stat.rpMe.count && !stat.rpTa.count" class="sv-empty">
            <div class="sv-empty-emoji">🧧</div>
            <div class="sv-empty-title">还没有红包往来</div>
            <div class="sv-empty-sub">聊天里发出第一个红包，这里就开始记账</div>
          </div>
          <template v-else>
            <div class="st-card st-rp">
              <div class="st-rp-head">
                <AppAvatar class="st-rp-ava" :name="'我'" :avatar="myAvatar" :size="26" />
                <span class="st-rp-title">我 发红包</span>
                <span class="st-rp-badge">{{ stat.rpMe.count }} 笔</span>
              </div>
              <div class="st-rp-body">
                <span class="st-rp-cur">¥</span>
                <span class="st-rp-num">{{ fmtMoney(stat.rpMe.sum) }}</span>
              </div>
              <div class="st-rp-foot">累计金额 · 共 {{ stat.rpMe.count }} 次</div>
            </div>
            <div class="st-card st-rp">
              <div class="st-rp-head">
                <AppAvatar class="st-rp-ava" :name="curContact ? curContact.name : '对方'" :avatar="curContact ? curContact.chat_avatar || curContact.avatar : ''" :size="26" />
                <span class="st-rp-title">{{ curContact ? curContact.name : 'TA' }} 发红包</span>
                <span class="st-rp-badge">{{ stat.rpTa.count }} 笔</span>
              </div>
              <div class="st-rp-body">
                <span class="st-rp-cur">¥</span>
                <span class="st-rp-num">{{ fmtMoney(stat.rpTa.sum) }}</span>
              </div>
              <div class="st-rp-foot">累计金额 · 共 {{ stat.rpTa.count }} 次</div>
            </div>
            <!-- 往来对比 -->
            <div v-if="stat.rpMe.count && stat.rpTa.count" class="st-card st-rp-cmp">
              <div class="st-rp-cmp-row">
                <span>我发出</span>
                <div class="st-rp-cmp-bar"><i class="me" :style="{ width: rpPctMe + '%' }" /></div>
                <span class="st-rp-cmp-val">{{ rpPctMe }}%</span>
              </div>
              <div class="st-rp-cmp-row">
                <span>{{ curContact ? curContact.name : 'TA' }}发出</span>
                <div class="st-rp-cmp-bar"><i class="ta" :style="{ width: rpPctTa + '%' }" /></div>
                <span class="st-rp-cmp-val">{{ rpPctTa }}%</span>
              </div>
            </div>
          </template>
        </template>

        <!-- ── 邀请 ── -->
        <template v-else>
          <div v-if="!stat.invGame.me && !stat.invGame.ta && !stat.invCinema.me && !stat.invCinema.ta && !stat.invListen.me && !stat.invListen.ta" class="sv-empty">
            <div class="sv-empty-emoji">🎮</div>
            <div class="sv-empty-title">还没有邀请记录</div>
            <div class="sv-empty-sub">发起游戏、一起观影或听歌邀请后，这里会记下来</div>
          </div>
          <template v-else>
            <div class="st-card st-inv">
              <div class="st-sec st-sec-icon"><AppIcon name="game" :size="16" color="var(--accent)" />游戏邀请</div>
              <div class="st-inv-body">
                <div class="st-inv-col">
                  <div class="st-inv-num">{{ stat.invGame.me }}</div>
                  <div class="st-inv-label">我发出</div>
                </div>
                <div class="st-inv-div" />
                <div class="st-inv-col">
                  <div class="st-inv-num">{{ stat.invGame.ta }}</div>
                  <div class="st-inv-label">{{ curContact ? curContact.name : 'TA' }}发出</div>
                </div>
              </div>
            </div>
            <div class="st-card st-inv">
              <div class="st-sec st-sec-icon"><AppIcon name="film" :size="16" color="var(--accent)" />观影邀请</div>
              <div class="st-inv-body">
                <div class="st-inv-col">
                  <div class="st-inv-num">{{ stat.invCinema.me }}</div>
                  <div class="st-inv-label">我发出</div>
                </div>
                <div class="st-inv-div" />
                <div class="st-inv-col">
                  <div class="st-inv-num">{{ stat.invCinema.ta }}</div>
                  <div class="st-inv-label">{{ curContact ? curContact.name : 'TA' }}发出</div>
                </div>
              </div>
            </div>
            <div class="st-card st-inv">
              <div class="st-sec st-sec-icon"><AppIcon name="music" :size="16" color="var(--accent)" />听歌邀请</div>
              <div class="st-inv-body">
                <div class="st-inv-col">
                  <div class="st-inv-num">{{ stat.invListen.me }}</div>
                  <div class="st-inv-label">我发出</div>
                </div>
                <div class="st-inv-div" />
                <div class="st-inv-col">
                  <div class="st-inv-num">{{ stat.invListen.ta }}</div>
                  <div class="st-inv-label">{{ curContact ? curContact.name : 'TA' }}发出</div>
                </div>
              </div>
            </div>
          </template>
        </template>
      </template>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, onActivated, onBeforeUnmount } from 'vue'
import AppAvatar from '@/components/common/AppAvatar.vue'
import AppIcon from '@/components/common/AppIcon.vue'
import AppHeader from '@/components/layout/AppHeader.vue'
import { useContactsStore } from '@/stores/contacts'
import { useDesktopStore } from '@/stores/desktop'
import { getContactSettings, getDesktop } from '@/api/contacts'
import * as api from '@/api/chat'

/* 页签定义 */
const TABS = [
  { key: 'days', name: '统计', icon: 'chart' },
  { key: 'fav', name: '消息收藏', icon: 'star' },
  { key: 'calls', name: '通话记录', icon: 'phone' },
  { key: 'q', name: '提问', icon: 'question' },
  { key: 'rp', name: '红包', icon: 'redpacket' },
  { key: 'inv', name: '邀请', icon: 'game' }
]

const LAST_CID_KEY = 'stats_last_contact'
const LAST_TAB_KEY = 'stats_last_tab'

const loading = ref(true)
const msgs = ref([])
const favorites = ref([])
const curCid = ref(null)
/* 记住上次停留的页签：以前误把 localStorage 的 key 名当成初始值，
   导致每次进来都被 mounted 的校验重置回「统计」，记忆功能等于没生效 */
const curTab = ref(localStorage.getItem(LAST_TAB_KEY) || 'days')
const contactOpen = ref(false)

const contactsStore = useContactsStore()
const desktopStore = useDesktopStore()
/* 我的头像：与「一起听歌」effectiveMyAvatar 完全同源——
   sync_chat_avatar 开启时优先桌面 my_avatar，否则 设置 my_avatar 优先、桌面兜底。
   不读 desktopStore（全局 store 会被其他页面并发 load 覆盖），按当前统计联系人直查 */
const myAvatarSet = ref('')
async function refreshMyAvatar(cid) {
  try {
    const [st, desk] = await Promise.all([getContactSettings(cid), getDesktop(cid)])
    const syncOn = !!desk && (desk.sync_chat_avatar === 1 || desk.sync_chat_avatar === true || desk.sync_chat_avatar === '1')
    myAvatarSet.value = syncOn
      ? (desk.my_avatar || st.my_avatar || '')
      : (st.my_avatar || (desk && desk.my_avatar) || '')
  } catch (e) {
    myAvatarSet.value = ''
  }
}
const myAvatar = computed(() => myAvatarSet.value || '')
const contacts = computed(() => (contactsStore.list || []).filter((c) => c.kind !== 'group'))
const curContact = computed(
  () => contacts.value.find((c) => String(c.id) === String(curCid.value)) || contacts.value[0] || null
)

/* ── 数据加载：切联系人重取全量消息；收藏每次重新拉取（收藏后返回要同步更新） ── */
async function removeOwnFavorite(it) {
  if (!window.confirm('确定取消收藏这条消息吗？')) return
  try {
    const r=await api.removeMessageFavorite(it.id)
    if(r?.removed)favorites.value=favorites.value.filter(f=>String(f.id)!==String(it.id))
  } catch(e) { window.alert('取消收藏暂未完成：'+(e?.message||e)) }
}
async function load() {
  loading.value = true
  try {
    msgs.value = curCid.value == null ? [] : ((await api.getAllMessages(curCid.value)) || [])
    const res = await api.getFavorites()
    favorites.value = res.favorites || res || []
  } catch (e) {
    msgs.value = []
  } finally {
    loading.value = false
  }
}

watch(curCid, (cid) => {
  if (cid != null) localStorage.setItem(LAST_CID_KEY, String(cid))
  load()
})
watch(curTab, (t) => localStorage.setItem(LAST_TAB_KEY, t))

function pickContact(c) {
  curCid.value = c.id
  /* 同步桌面当前联系人，让「我的头像」跟随统计页的联系人 */
  desktopStore.setCurrent(c.id)
  desktopStore.load(c.id)
  refreshMyAvatar(c.id)
  contactOpen.value = false
}
function onDocClick(e) {
  if (!e.target.closest('.st-select')) contactOpen.value = false
}

/* ── 统计计算（全部由全量消息派生） ── */
function parseJSON(s) {
  try { return JSON.parse(s || '{}') } catch (e) { return {} }
}
const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

const valid = computed(() => msgs.value.filter((m) => !m.recalled))
const total = computed(() => valid.value.length)

const stat = computed(() => {
  const list = valid.value
  const out = {
    days: 0, firstAt: 0, lastAt: 0, chars: 0, favs: 0,
    meCount: 0, taCount: 0,
    bestHour: '—', bestWeekday: '—', avgDaily: 0, streak: 0, maxDay: 0,
    rpMe: { count: 0, sum: 0 }, rpTa: { count: 0, sum: 0 },
    invGame: { me: 0, ta: 0 }, invCinema: { me: 0, ta: 0 }, invListen: { me: 0, ta: 0 }
  }
  if (!list.length) return out

  /* 首末消息按时间戳取（不依赖 id 序） */
  const times = list.map((m) => Number(m.created_at) || 0).filter(Boolean)
  out.firstAt = times.length ? Math.min(...times) : 0
  out.lastAt = times.length ? Math.max(...times) : 0
  out.days = Math.max(1, Math.floor((Date.now() - out.firstAt * 1000) / 86400000) + 1)
  out.chars = list.reduce((s, m) => s + (m.content_type === 'text' && m.text ? String(m.text).length : 0), 0)
  /* 收藏记录只算消息收藏（提问归「提问」tab，不计入） */
  out.favs = favorites.value.filter((f) => String(f.contact_id) === String(curCid.value) && f.content_type !== 'question').length

  /* 消息比例 */
  for (const m of list) (m.sender === 'me' ? out.meCount++ : out.taCount++)

  /* 时段 / 星期 / 每日分布 */
  const hourHist = new Array(24).fill(0)
  const wdHist = new Array(7).fill(0)
  const dayMap = new Map() // 本地日 serial -> 条数
  for (const m of list) {
    const d = new Date(m.created_at * 1000)
    hourHist[d.getHours()]++
    wdHist[d.getDay()]++
    const serial = Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 86400000)
    dayMap.set(serial, (dayMap.get(serial) || 0) + 1)
  }
  const argmax = (arr) => arr.reduce((bi, v, i) => (v > arr[bi] ? i : bi), 0)
  out.bestHour = `${argmax(hourHist)}:00 - ${argmax(hourHist) + 1}:00`
  out.bestWeekday = WEEKDAYS[argmax(wdHist)]

  const dayArr = [...dayMap.values()]
  const nDays = dayArr.length
  out.avgDaily = nDays ? Math.round(total.value / nDays) : 0
  out.maxDay = nDays ? Math.max(...dayArr) : 0
  /* 最长连续聊天：本地日 serial 排序后找最长 +1 连续段 */
  const serials = [...dayMap.keys()].sort((a, b) => a - b)
  let cur = 1, best = serials.length ? 1 : 0
  for (let i = 1; i < serials.length; i++) {
    if (serials[i] === serials[i - 1] + 1) { cur++; best = Math.max(best, cur) }
    else cur = 1
  }
  out.streak = best

  /* 红包：content_type='redpacket'，text JSON { amount } */
  for (const m of list) {
    if (m.content_type !== 'redpacket') continue
    const amt = Number(parseJSON(m.text).amount) || 0
    if (m.sender === 'me') { out.rpMe.count++; out.rpMe.sum += amt }
    else { out.rpTa.count++; out.rpTa.sum += amt }
  }

  /* 邀请：game_invite / cinema_invite / listen_invite，sender 即发起方 */
  for (const m of list) {
    if (m.content_type === 'game_invite') (m.sender === 'me' ? out.invGame.me++ : out.invGame.ta++)
    else if (m.content_type === 'cinema_invite') (m.sender === 'me' ? out.invCinema.me++ : out.invCinema.ta++)
    else if (m.content_type === 'listen_invite') (m.sender === 'me' ? out.invListen.me++ : out.invListen.ta++)
  }
  return out
})

const pctMe = computed(() => (total.value ? Math.round((stat.value.meCount / total.value) * 100) : 0))
const pctTa = computed(() => (total.value ? 100 - pctMe.value : 0))

/* 红包往来占比 */
const rpPctMe = computed(() => {
  const t = stat.value.rpMe.count + stat.value.rpTa.count
  return t ? Math.round((stat.value.rpMe.count / t) * 100) : 0
})
const rpPctTa = computed(() => (rpPctMe.value ? 100 - rpPctMe.value : 0))

/* 收藏（当前联系人；提问类收藏归「提问」tab，这里只展示消息类）
   fav_by：'me'（或旧数据缺省）= 我收藏的；'contact' = TA 收藏我的消息 */
const favTab = ref('mine')
const curContactFavs = computed(() =>
  favorites.value.filter((f) => String(f.contact_id) === String(curCid.value) && f.content_type !== 'question')
)
const myFavs = computed(() => curContactFavs.value.filter((f) => (f.fav_by || 'me') !== 'contact'))
const taFavs = computed(() => curContactFavs.value.filter((f) => (f.fav_by || 'me') === 'contact'))
const curFavs = computed(() => (favTab.value === 'mine' ? myFavs.value : taFavs.value))

/* 提问列表：含双方提问；回答 = 提问之后对方发来的第一条文字消息（5 分钟内，且不被其他提问占用） */
const questions = computed(() => {
  const qList = valid.value
    .filter((m) => m.content_type === 'question')
    .sort((a, b) => a.created_at - b.created_at)
  const used = new Set()
  const out = []
  for (const q of qList) {
    const meta = parseJSON(q.text)
    if (!meta.question) continue
    const ans = valid.value.find(
      (m) =>
        !used.has(m.id) &&
        m.content_type === 'text' &&
        m.sender !== q.sender &&
        !!m.text &&
        m.created_at >= q.created_at &&
        m.created_at - q.created_at <= 300
    )
    if (ans) used.add(ans.id)
    let picked = []
    if (ans && meta.options && meta.options.length) {
      const lines = String(ans.text).split('\n').map((s) => s.trim()).filter(Boolean)
      picked = meta.options
        .map((o, i) => ({ o, i }))
        .filter((x) => lines.includes(String(x.o).trim()))
    }
    out.push({
      ...meta,
      sender: q.sender,
      time: q.created_at,
      ansText: ans ? ans.text : '',
      ansAt: ans ? ans.created_at : 0,
      picked
    })
  }
  return out.reverse()
})
const answeredCount = computed(() => questions.value.filter((q) => q.ansText).length)
function qLabel(t) {
  return t === 'single' ? '提问 · 单选' : t === 'multi' ? '提问 · 多选' : '提问 · 问答'
}

/* ── 通话记录：聊天里每条 content_type='call' 的消息就是一次通话。
   text 是 JSON { duration, result }，sender 即发起方（决定头像与「谁发起」）。
   result 与聊天气泡一致：answered / hangup_by_them（已接通）、terminated（中断）、
   missed / rejected / declined / cancelled（未接通）。 ── */
const UNANSWERED = {
  rejected: '对方拒绝通话',
  declined: '已拒绝通话',
  missed: '未接听',
  cancelled: '通话已取消'
}
const calls = computed(() =>
  valid.value
    .filter((m) => m.content_type === 'call')
    .map((m) => {
      const meta = parseJSON(m.text)
      return {
        id: m.id,
        sender: m.sender,
        at: m.created_at,
        duration: Math.max(0, Math.floor(Number(meta.duration) || 0)),
        result: meta.result || 'answered'
      }
    })
    .sort((a, b) => b.at - a.at || b.id - a.id)
)
/* 未接通（未产生通话）：拒绝 / 未接听 / 取消；「中断」是接通后被掐断，
   有真实时长，属于一次实际通话，只是要在文案与配色上单独标出来 */
function isUnansweredCall(c) { return !!UNANSWERED[c.result] }
function isAbnormalCall(c) { return c.result === 'terminated' || isUnansweredCall(c) }
function callFromName(c) {
  return c.sender === 'me' ? '我' : (curContact.value ? curContact.value.name : '对方')
}
function callStatus(c) {
  if (c.result === 'terminated') return c.duration > 0 ? '通话中断 ' + fmtDur(c.duration) : '通话中断'
  if (UNANSWERED[c.result]) return UNANSWERED[c.result]
  return '通话时长 ' + fmtDur(c.duration)
}
const callsConnected = computed(() => calls.value.filter((c) => !isUnansweredCall(c)).length)
const callsTotalDur = computed(() => calls.value.reduce((s, c) => s + (isUnansweredCall(c) ? 0 : c.duration), 0))

/* ── 格式化（兼容秒级消息时间戳与毫秒级信件收藏时间戳） ── */
function pad(n) { return String(n).padStart(2, '0') }
function toMs(sec) {
  const n = Number(sec) || 0
  return n > 1e12 ? n : n * 1000
}
function fmtFull(sec) {
  if (!sec) return '—'
  const d = new Date(toMs(sec))
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
function fmtMoney(n) {
  return (Math.round(n * 100) / 100).toFixed(2)
}
/* 语音时长（不足 1 分钟只显示秒） */
function voiceDur(it) {
  const d = Number(it.msg_duration)
  if (!Number.isFinite(d) || d <= 0) return ''
  const s = Math.round(d)
  return s < 60 ? `${s}` : `${Math.floor(s / 60)}'${pad(s % 60)}`
}
function favName(it) {
  return it.sender === 'me' ? '我' : (curContact.value ? curContact.value.name : '对方')
}

/* ── 按年月分组（通话记录 / 消息收藏共用）：月份倒序、组内条目倒序，
   组头可点击展开 / 收起；两个 tab 用独立 scope，同月份互不干扰 ── */
function fmtDur(sec) {
  const n = Math.max(0, Math.floor(Number(sec) || 0))
  return `${pad(Math.floor(n / 60))}:${pad(n % 60)}`
}
function groupByMonth(list, ftime) {
  const map = new Map()
  for (const it of list) {
    const ms = toMs(ftime(it))
    const d = new Date(ms)
    const ok = Number.isFinite(ms) && ms > 0 && !Number.isNaN(d.getTime())
    const key = ok ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}` : 'unknown'
    const label = ok ? `${d.getFullYear()}年${d.getMonth() + 1}月` : '时间未知'
    if (!map.has(key)) map.set(key, { key, label, items: [] })
    map.get(key).items.push(it)
  }
  return [...map.values()]
    .sort((a, b) => (a.key === 'unknown' ? -1 : b.key === 'unknown' ? 1 : b.key.localeCompare(a.key)))
    .map((g) => ({ ...g, items: g.items.slice().sort((a, b) => toMs(ftime(b)) - toMs(ftime(a))) }))
}
const collapsed = ref({})
function toggleGroup(scope, key) {
  const k = scope + ':' + key
  collapsed.value = { ...collapsed.value, [k]: !collapsed.value[k] }
}
function isOpen(scope, key) {
  return !collapsed.value[scope + ':' + key]
}
const callGroups = computed(() => groupByMonth(calls.value, (c) => c.at))
const favGroups = computed(() => groupByMonth(curFavs.value, (f) => f.created_at))

/* ── 收藏语音播放（全局单实例，与聊天页语音互斥） ── */
const playingId = ref('')
const __vState = (window.__zikaChatVoice = window.__zikaChatVoice || { el: null, key: '' })
function stopVm() {
  if (__vState.el) {
    __vState.el.pause()
    __vState.el = null
    __vState.key = ''
  }
  playingId.value = ''
}
function playVoice(it) {
  const key = String(it.id)
  if (playingId.value === key) {
    stopVm()
    return
  }
  stopVm()
  const a = new Audio(it.asset_path)
  __vState.el = a
  __vState.key = key
  a.onended = () => { if (__vState.el === a) stopVm() }
  a.onpause = () => { if (__vState.el === a) stopVm() }
  a.play().catch(() => stopVm())
  playingId.value = key
}

onMounted(async () => {
  document.addEventListener('click', onDocClick)
  /* 直接刷新进统计页时联系人 store 可能还没加载，先等它就绪（否则落到空态） */
  if (!contactsStore.list || !contactsStore.list.length) {
    try { await contactsStore.load() } catch (e) { /* ignore */ }
  }
  const saved = localStorage.getItem(LAST_CID_KEY)
  const init = contacts.value.find((c) => String(c.id) === saved) || contacts.value[0]
  curCid.value = init ? init.id : null
  /* 同步桌面当前联系人，保证「我的头像」取到当前统计联系人的配置 */
  if (init) {
    desktopStore.setCurrent(init.id)
    desktopStore.load(init.id)
    refreshMyAvatar(init.id)
  }
  if (!curTab.value || !TABS.some((t) => t.key === curTab.value)) curTab.value = 'days'
  await load()
})
/* keep-alive：从聊天页等返回时重新拉取（收藏/新消息/头像设置要同步更新） */
onActivated(async () => {
  if (curCid.value != null) refreshMyAvatar(curCid.value)
  await load()
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  stopVm()
})
</script>

<style scoped>
.stats-view {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-screen);
}
/* 内容区独立滚动 */
.sv-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding-bottom: 24px;
}
.sv-loading, .sv-empty { padding: 60px 20px; text-align: center; color: var(--text-soft); font-size: 14px; }
.sv-empty-emoji { font-size: 40px; margin-bottom: 12px; }
.sv-empty-title { font-size: 16px; font-weight: 600; color: var(--text); margin-bottom: 6px; }
.sv-empty-sub { font-size: 13px; line-height: 1.5; max-width: 260px; margin: 0 auto; }

/* 联系人切换（与心情页同款） */
.st-select { position: relative; }
.st-select-btn {
  display: flex; align-items: center; gap: 3px; padding: 5px 6px;
  border: none; border-radius: 10px; background: transparent;
}
.st-select-btn:active { background: var(--bg-soft); }
.st-select-pop {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 30;
  min-width: 150px;
  background: var(--bg-screen); border: 1px solid var(--border); border-radius: 12px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14); padding: 6px; max-height: 260px; overflow-y: auto;
}
.st-select-opt {
  width: 100%; display: flex; align-items: center; gap: 8px; padding: 8px 10px;
  border: none; background: transparent; border-radius: 8px; font-size: 14px; color: var(--text);
}
.st-select-opt:hover { background: var(--bg-soft); }
.st-select-empty { padding: 12px; text-align: center; font-size: 12px; color: var(--text-soft); }
.st-select-name { flex: 1; min-width: 0; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* 页签（胶囊行，可横向滑动） */
.st-tabs {
  display: flex; gap: 8px; padding: 8px 12px 10px;
  overflow-x: auto; -webkit-overflow-scrolling: touch; scrollbar-width: none; flex: 0 0 auto;
}
.st-tabs::-webkit-scrollbar { display: none; }
.st-tab {
  flex: 0 0 auto;
  display: inline-flex; align-items: center; gap: 5px;
  border: 1px solid var(--border); background: var(--bg-screen);
  color: var(--text-soft); font-size: 13px;
  padding: 7px 14px; border-radius: 999px;
}
/* 选中态跟随主题强调色（与分段控件/主按钮同款模式） */
.st-tab.on { background: var(--accent); color: #fff; border-color: var(--accent); font-weight: 600; }
.st-tab:active { border-color: var(--accent); color: var(--accent); }

/* ── 收藏子页签：我的收藏 / TA的收藏（主页签内的次级切换） ── */
.st-subtabs { display: flex; gap: 8px; padding: 0 12px 10px; }
.st-subtab {
  display: inline-flex; align-items: center; gap: 5px;
  border: 1px solid var(--border); background: transparent;
  color: var(--text-soft); font-size: 12.5px;
  padding: 5px 13px; border-radius: 999px;
}
.st-subtab-n { font-size: 11px; opacity: 0.6; }
.st-subtab.on { border-color: var(--accent); color: var(--accent); font-weight: 600; }
.st-subtab.on .st-subtab-n { opacity: 0.85; }

/* ── 卡片基础 ── */
.st-card {
  margin: 0 12px 12px;
  background: var(--bg-screen);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 4px 14px;
}
.st-sec { font-size: 14px; font-weight: 600; color: var(--text); padding: 10px 0 4px; }
.st-sec-icon { display: flex; align-items: center; gap: 6px; }
.st-row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 13px 0;
  border-bottom: 1px solid var(--border);
}
.st-row:last-child { border-bottom: none; }
.st-row-label { font-size: 14px; color: var(--text-soft); flex: 0 0 auto; }
.st-row-val { font-size: 15px; font-weight: 600; color: var(--text); text-align: right; }

/* ── 统计 tab ── */
/* 主卡：左大数字 + 右标签 */
.st-main {
  display: flex; align-items: center; gap: 14px;
  padding: 18px 16px;
  background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 12%, var(--bg-screen)), var(--bg-screen) 70%);
}
.st-main-num {
  font-size: 46px; font-weight: 700; color: var(--accent); line-height: 1;
  font-variant-numeric: tabular-nums;
}
.st-main-side { display: flex; flex-direction: column; gap: 4px; }
.st-main-label { font-size: 15px; font-weight: 600; color: var(--text); }
.st-main-sub { font-size: 12px; color: var(--text-soft); }

/* 双栏小卡：头像 + 数字 + 迷你条 */
.st-pair {
  display: grid; grid-template-columns: 1fr 1fr; gap: 10px;
  margin: 0 12px 12px;
}
.st-pair .st-card { margin: 0; }
.st-mini { padding: 12px 12px 11px; }
.st-mini-top { display: flex; align-items: center; gap: 6px; min-width: 0; }
.st-mini-ava { flex: 0 0 auto; }
.st-mini-name { font-size: 12px; color: var(--text-soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.st-mini-num {
  margin-top: 8px;
  font-size: 24px; font-weight: 700; color: var(--text); line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.st-mini-bar { margin-top: 8px; height: 5px; border-radius: 999px; background: var(--bg-soft); overflow: hidden; }
.st-mini-bar i { display: block; height: 100%; border-radius: 999px; }
.st-mini-bar-me { background: var(--accent); }
.st-mini-bar-ta { background: var(--accent); }
.st-mini-sub { margin-top: 5px; font-size: 11px; color: var(--text-soft); font-variant-numeric: tabular-nums; }

/* 初次相遇 / 最近联络 */
.st-meet { padding: 6px 14px; }
.st-meet-row { display: flex; align-items: center; gap: 12px; padding: 11px 0; }
.st-meet-row + .st-meet-row { border-top: 1px solid var(--border); }
.st-meet-badge {
  display: inline-flex; align-items: center; justify-content: center;
  width: 30px; height: 30px; border-radius: 50%; flex: 0 0 auto;
  background: #8fbf6f;
}
.st-meet-badge-hot { background: #e0758a; }
.st-meet-main { display: flex; align-items: baseline; gap: 10px; min-width: 0; flex: 1; }
.st-meet-label { font-size: 13px; color: var(--text-soft); flex: 0 0 auto; }
.st-meet-val { font-size: 14px; font-weight: 600; color: var(--text); text-align: right; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ── 收藏卡片 ── */
.st-favs { display: flex; flex-direction: column; gap: 10px; margin: 0 12px; }
.st-fav-card { display: flex; align-items: flex-start; gap: 10px; padding: 12px; }
.st-fav-avatar { flex: 0 0 auto; }
.st-fav-main { flex: 1; min-width: 0; }
.st-fav-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
.st-fav-name { font-size: 13px; font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.st-fav-time { flex: 0 0 auto; font-size: 11px; color: var(--text-soft); }
.st-fav-text { font-size: 14px; color: var(--text); line-height: 1.55; word-break: break-word; white-space: pre-wrap; }
.st-fav-img { max-width: 180px; max-height: 180px; border-radius: 8px; display: block; }
.st-fav-star { flex: 0 0 auto; margin-top: 2px; }
.st-fav-remove { flex:0 0 auto; border:0; background:transparent; padding:4px; cursor:pointer; align-self:flex-start; }

/* 收藏里的语音条 */
.st-voice { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
.st-voice-bar {
  display: inline-flex; align-items: center; gap: 7px;
  border: none; background: var(--bg-soft); border-radius: 999px;
  padding: 6px 14px 6px 12px; cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.st-voice-bar:active { background: var(--border); }
.st-voice-ico { color: var(--accent); display: inline-flex; }
.st-voice-ico.playing { animation: st-voice-pulse 1s ease-in-out infinite; }
@keyframes st-voice-pulse { 50% { opacity: 0.45; } }
.st-voice-dur { font-size: 13px; color: var(--text-soft); font-variant-numeric: tabular-nums; }
.st-voice-asr {
  max-width: 100%;
  font-size: 13px; color: var(--text); line-height: 1.5;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}

/* 收藏里的红包 */
.st-fav-rp {
  display: inline-flex; align-items: center; gap: 6px;
  background: #fdf0ec; border-radius: 8px; padding: 6px 10px;
}
.st-fav-rp-text { font-size: 13px; color: #c2503f; }

/* ── 提问 tab ── */
.st-q-sum {
  display: flex; align-items: baseline; gap: 8px;
  margin: 2px 12px 12px; padding: 12px 14px;
  background: var(--bg-soft); border-radius: 12px;
}
.st-q-sum-num { font-size: 22px; font-weight: 700; color: var(--text); font-variant-numeric: tabular-nums; }
.st-q-sum-label { font-size: 13px; color: var(--text-soft); flex: 1; }
.st-q-sum-ans { font-size: 12px; color: var(--accent); }
.st-q { display: flex; flex-direction: column; gap: 6px; }
.st-q-tag {
  align-self: flex-start;
  font-size: 11px; font-weight: 700;
  color: #d99a3d; background: #fdf6ea;
  border-radius: 999px; padding: 2px 8px;
}
.st-q-text { font-size: 15px; font-weight: 600; color: var(--text); line-height: 1.5; word-break: break-word; }
.st-q-opts { display: flex; flex-direction: column; gap: 4px; }
.st-q-opt {
  display: flex; align-items: center; gap: 7px;
  font-size: 13px; color: var(--text-soft); line-height: 1.5;
  padding: 5px 9px; border-radius: 8px; background: var(--bg-soft);
}
.st-q-opt.on { color: var(--text); background: color-mix(in srgb, var(--accent) 14%, var(--bg-soft)); font-weight: 600; }
.st-q-opt-key { flex: 0 0 auto; font-size: 11px; color: var(--text-soft); }
.st-q-opt-txt { flex: 1; min-width: 0; word-break: break-word; }
.st-q-ans {
  display: flex; align-items: flex-start; gap: 5px;
  font-size: 13px; color: var(--text); line-height: 1.5;
  padding: 7px 10px; border-radius: 8px;
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-soft));
  word-break: break-word;
}
.st-q-ans-none { color: var(--text-soft); background: transparent; padding: 2px 0; }

/* ── 红包 tab ── */
.st-rp { padding: 14px; }
.st-rp-head { display: flex; align-items: center; gap: 8px; }
.st-rp-ava { flex: 0 0 auto; }
.st-rp-title { font-size: 14px; font-weight: 600; color: var(--text); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.st-rp-badge { font-size: 11px; color: var(--text-soft); background: var(--bg-soft); border-radius: 999px; padding: 2px 9px; flex: 0 0 auto; }
.st-rp-body {
  margin-top: 12px;
  display: flex; align-items: baseline; gap: 4px;
  padding: 12px 14px;
  background: linear-gradient(135deg, #fdf0ec, var(--bg-soft));
  border-radius: 12px;
}
.st-rp-cur { font-size: 15px; font-weight: 600; color: #c2503f; }
.st-rp-num { font-size: 30px; font-weight: 700; color: #c2503f; line-height: 1; font-variant-numeric: tabular-nums; }
.st-rp-foot { margin-top: 8px; font-size: 12px; color: var(--text-soft); text-align: right; }
/* 往来对比条 */
.st-rp-cmp { padding: 4px 14px; }
.st-rp-cmp-row { display: flex; align-items: center; gap: 10px; padding: 10px 0; }
.st-rp-cmp-row > span:first-child { flex: 0 0 auto; font-size: 13px; color: var(--text-soft); max-width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.st-rp-cmp-bar { flex: 1; height: 8px; border-radius: 999px; background: var(--bg-soft); overflow: hidden; }
.st-rp-cmp-bar i { display: block; height: 100%; border-radius: 999px; }
.st-rp-cmp-bar i.me { background: #c2503f; }
.st-rp-cmp-bar i.ta { background: #e8a49a; }
.st-rp-cmp-val { flex: 0 0 auto; font-size: 12px; color: var(--text-soft); min-width: 36px; text-align: right; font-variant-numeric: tabular-nums; }

/* ── 邀请 tab ── */
.st-inv { padding: 4px 14px 10px; }
.st-inv-body { display: flex; align-items: center; padding: 6px 0 10px; }
.st-inv-col { flex: 1; text-align: center; }
.st-inv-num { font-size: 26px; font-weight: 700; color: var(--text); line-height: 1.15; font-variant-numeric: tabular-nums; }
.st-inv-label { margin-top: 4px; font-size: 12px; color: var(--text-soft); }
.st-inv-div { width: 1px; align-self: stretch; background: var(--border); }

/* ── 年月分组（通话记录 / 消息收藏） ── */
.st-group { margin-bottom: 4px; }
.st-group-head {
  display: flex; align-items: center; gap: 6px;
  width: calc(100% - 24px); margin: 2px 12px 8px;
  border: none; background: transparent; padding: 7px 2px;
  text-align: left; -webkit-tap-highlight-color: transparent;
}
.st-group-arrow { flex: 0 0 auto; transition: transform 0.2s ease; }
.st-group-arrow.rot { transform: rotate(-90deg); }
.st-group-title { font-size: 13px; font-weight: 600; color: var(--text); }
.st-group-n {
  margin-left: auto; flex: 0 0 auto;
  font-size: 11px; color: var(--text-soft);
  background: var(--bg-soft); border-radius: 999px; padding: 2px 9px;
}
.st-call-card { padding: 12px; }
.st-call-status {
  display: inline-flex; align-items: center; gap: 5px;
  font-size: 13px; color: var(--text-soft);
  font-variant-numeric: tabular-nums;
}
.st-call-status.bad { color: #d0675a; }
</style>
