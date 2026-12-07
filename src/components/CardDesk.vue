<script setup lang="ts">
import { computed, ref } from 'vue'
import { useCardDesk, cardDesk } from '../store'
import {
  BLUE_SPOT_ID,
  recommendCard,
  latestReading,
  rf2,
  isValidRf,
  round3,
  type BlueTierId,
  type CardAdvice,
} from '../domain/cards'
import { rowTime } from '../core/workspace'

const deskStore = useCardDesk()
const data = computed(() => deskStore.state)

const spot = computed(() => data.value.spots.find(item => item.id === BLUE_SPOT_ID) ?? data.value.spots[0])
const latest = computed(() =>
  spot.value ? latestReading(spot.value) : { reading: 0.41, source: 'initial' as const },
)
const advice = computed<CardAdvice>(() =>
  recommendCard({
    reading: latest.value.reading,
    errorBound: spot.value?.errorBound ?? 0.03,
    tiers: data.value.tiers,
    basisSource: latest.value.source,
  }),
)
const suggestion = computed(() => data.value.suggestions.find(item => item.spotId === spot.value?.id))
const pendingSuggestion = computed(() =>
  data.value.suggestions.find(item => item.spotId === spot.value?.id && item.status === 'pending'),
)
const card = computed(() => data.value.cards.find(item => item.spotId === spot.value?.id))
const pendingCount = computed(() => data.value.suggestions.filter(item => item.status === 'pending').length)
const issuedCount = computed(() => data.value.suggestions.filter(item => item.status === 'issued').length)

const busy = ref(false)
const retestInput = ref('')
const retestError = ref('')
const notice = ref<{ tone: 'success' | 'info' | 'error'; text: string } | null>(null)

function tierName(id: BlueTierId): string {
  return data.value.tiers.find(tier => tier.id === id)?.name ?? id
}

const claimLabel = computed(() =>
  card.value
    ? '再次提交领卡（核验原卡 · 不重复发卡）'
    : `领取${tierName(advice.value.suggestedTierId)}练习卡`,
)

const divergence = computed(() => Boolean(card.value && card.value.tierId !== advice.value.suggestedTierId))

async function claim() {
  if (busy.value || !spot.value) return
  busy.value = true
  notice.value = null
  try {
    const result = await cardDesk.claim(spot.value.id, crypto.randomUUID())
    if (!result.ok || !result.card) {
      notice.value = { tone: 'error', text: result.error ?? '领卡未完成，请重试。' }
      return
    }
    if (result.duplicated) {
      notice.value = {
        tone: 'info',
        text: `这枚蓝斑已发过卡：${result.card.cardNo}「${result.card.cardName}」（档号 ${result.card.tierCode}，档心 Rf ${rf2(result.card.tierCenter)}）。本次提交按同一蓝斑幂等返回原卡，没有重复发卡；刷新后重试结果相同。`,
      }
    } else {
      notice.value = {
        tone: 'success',
        text: `发卡成功：${result.card.cardNo}「${result.card.cardName}」，档号 ${result.card.tierCode}（档心 Rf ${rf2(result.card.tierCenter)}，依据读数 ${rf2(result.card.basisReading)}）。卡面档号已作为快照定格。`,
      }
    }
  } finally {
    busy.value = false
  }
}

async function submitRetest(preset?: number) {
  if (busy.value || !spot.value) return
  const value = preset ?? Number(retestInput.value)
  if (!isValidRf(value)) {
    retestError.value = '请输入 0–1 之间的复测迁移比读数，例如 0.43。'
    return
  }
  retestError.value = ''
  retestInput.value = String(value)
  busy.value = true
  notice.value = null
  try {
    const result = await cardDesk.recordRetest(spot.value.id, value)
    if (!result.ok) {
      notice.value = { tone: 'error', text: result.error ?? '复测录入失败。' }
      return
    }
    const next = recommendCard({
      reading: value,
      errorBound: spot.value.errorBound,
      tiers: data.value.tiers,
      basisSource: 'retest',
    })
    notice.value = {
      tone: 'success',
      text: `已录入明早复测读数 ${rf2(value)}：仅重算 ${result.recomputed} 条引用本蓝斑的待领建议，最新建议为${next.headline}；已领卡的当时档号保持不变。`,
    }
  } finally {
    busy.value = false
  }
}

async function undoRetest() {
  if (busy.value || !spot.value) return
  busy.value = true
  notice.value = null
  try {
    const result = await cardDesk.clearRetest(spot.value.id)
    if (!result.ok) {
      notice.value = { tone: 'error', text: result.error ?? '撤销复测失败。' }
      return
    }
    notice.value = { tone: 'info', text: `已撤销复测读数并回到今日初读 0.41，重算 ${result.recomputed} 条待领建议；已领卡不受影响。` }
  } finally {
    busy.value = false
  }
}

/* ---- 不确定带 / 档心比例尺（SVG 几何） ---- */
const SVG_W = 600
const SVG_H = 214
const PAD_X = 48
const AXIS_Y = 106
const plotWidth = SVG_W - PAD_X * 2

const scaleDomain = computed(() => {
  const a = advice.value
  const values = [a.intervalLow, a.intervalHigh, a.boundary, a.basisReading, ...data.value.tiers.map(tier => tier.center)]
  const min = Math.min(...values)
  const max = Math.max(...values)
  const pad = Math.max(0.012, (max - min) * 0.22)
  return { lo: round3(min - pad), hi: round3(max + pad) }
})

function px(value: number): number {
  const { lo, hi } = scaleDomain.value
  return PAD_X + ((value - lo) / (hi - lo)) * plotWidth
}

const bandX = computed(() => px(advice.value.intervalLow))
const bandW = computed(() => Math.max(2, px(advice.value.intervalHigh) - px(advice.value.intervalLow)))
const boundaryX = computed(() => px(advice.value.boundary))
const readingX = computed(() => px(advice.value.basisReading))
const tierMarks = computed(() =>
  data.value.tiers.map(tier => ({ tier, x: px(tier.center), reachable: advice.value.centerReachable[tier.id] })),
)
</script>

<template>
  <section id="blue-card-desk" class="panel card-desk" data-testid="blue-card-desk" aria-labelledby="card-desk-title">
    <header class="card-desk-head">
      <div>
        <p class="card-kicker">今日最后一轮练习 · 蓝斑领卡</p>
        <h2 id="card-desk-title">甲乙蓝档练习卡 · 领卡建议工作台</h2>
        <p class="card-desk-sub">
          甲档、乙档各配一种练习卡，档心分别为 Rf 0.40 与 0.44；这枚蓝斑今日读到 0.41，尺差可达 ±0.03，明早复测才最终定档。
          工作台按最近档心给出可执行建议与理由，领卡记录跨窗口幂等去重。
        </p>
      </div>
      <StatusPill :tone="advice.certainty === 'lean' ? 'warn' : 'good'" data-testid="certainty-pill">
        {{ advice.certainty === 'lean' ? `倾向${tierName(advice.suggestedTierId)} · 不能排除另一档` : '读数已明确偏档' }}
      </StatusPill>
    </header>

    <div class="card-grid">
      <!-- 左：读数、不确定带与复测入口 -->
      <div class="card-col card-readout">
        <h3>这枚蓝斑的读数</h3>
        <dl class="readout-facts">
          <div><dt>今日读数</dt><dd class="mono" data-testid="spot-reading">{{ rf2(latest.reading) }}</dd></div>
          <div><dt>尺差上限</dt><dd class="mono">±{{ rf2(spot?.errorBound ?? 0.03) }}</dd></div>
          <div><dt>真值不确定带</dt><dd class="mono" data-testid="error-band">{{ rf2(advice.intervalLow) }}–{{ rf2(advice.intervalHigh) }}</dd></div>
          <div><dt>两档分界</dt><dd class="mono">{{ rf2(advice.boundary) }}</dd></div>
        </dl>

        <svg class="rf-scale" :viewBox="`0 0 ${SVG_W} ${SVG_H}`" role="img"
          :aria-label="`读数 ${rf2(advice.basisReading)}，不确定带 ${rf2(advice.intervalLow)} 到 ${rf2(advice.intervalHigh)}，甲档心 0.40，乙档心 0.44，分界 ${rf2(advice.boundary)}`"
          data-testid="rf-scale">
          <rect class="scale-band" :x="bandX" :y="AXIS_Y - 14" :width="bandW" height="28" rx="4" />
          <line class="scale-axis" :x1="PAD_X" :x2="SVG_W - PAD_X" :y1="AXIS_Y" :y2="AXIS_Y" />
          <line class="scale-boundary" :x1="boundaryX" :x2="boundaryX" :y1="AXIS_Y - 30" :y2="AXIS_Y + 24" />
          <text class="scale-boundary-label" :x="boundaryX" :y="AXIS_Y - 36" text-anchor="middle">分界 {{ rf2(advice.boundary) }}</text>
          <text class="scale-band-end" :x="bandX" :y="AXIS_Y + 42" text-anchor="middle">{{ rf2(advice.intervalLow) }}</text>
          <text class="scale-band-end" :x="bandX + bandW" :y="AXIS_Y + 42" text-anchor="middle">{{ rf2(advice.intervalHigh) }}</text>
          <g v-for="mark in tierMarks" :key="mark.tier.id" :data-testid="`tier-mark-${mark.tier.id}`">
            <circle class="scale-tier-dot" :class="`tier-${mark.tier.id}`" :cx="mark.x" :cy="AXIS_Y" r="9" />
            <text class="scale-tier-label" :x="mark.x" :y="AXIS_Y + 66" text-anchor="middle">{{ mark.tier.name }}档心</text>
            <text class="scale-tier-value mono" :x="mark.x" :y="AXIS_Y + 86" text-anchor="middle">{{ rf2(mark.tier.center) }}</text>
          </g>
          <line class="scale-reading-stem" :x1="readingX" :x2="readingX" :y1="AXIS_Y - 50" :y2="AXIS_Y - 16" />
          <path class="scale-reading-marker"
            :d="`M ${readingX} ${AXIS_Y - 50} L ${readingX + 8} ${AXIS_Y - 42} L ${readingX} ${AXIS_Y - 34} L ${readingX - 8} ${AXIS_Y - 42} Z`" />
          <text class="scale-reading-label" :x="readingX" :y="AXIS_Y - 58" text-anchor="middle" data-testid="scale-reading-label">
            {{ latest.source === 'retest' ? '复测' : '读数' }} {{ rf2(advice.basisReading) }}
          </text>
        </svg>

        <form class="retest-box" novalidate @submit.prevent="submitRetest()">
          <label class="field">
            <span>明早复测读数<small>Rf · 0–1 · 提交后只重算待领建议</small></span>
            <input v-model="retestInput" type="number" min="0" max="1" step="0.001" placeholder="例如 0.43"
              data-testid="retest-reading" aria-label="明早复测读数" />
          </label>
          <div class="retest-actions">
            <AppButton type="submit" :disabled="busy" data-testid="submit-retest">提交复测</AppButton>
            <AppButton :disabled="busy" data-testid="retest-preset-yi" @click="submitRetest(0.44)">快录 0.44 · 乙档心</AppButton>
            <AppButton :disabled="busy" data-testid="retest-preset-jia" @click="submitRetest(0.40)">快录 0.40 · 甲档心</AppButton>
            <button v-if="spot?.retest" type="button" class="text-button" :disabled="busy" data-testid="undo-retest" @click="undoRetest">撤销复测</button>
          </div>
          <p v-if="retestError" class="feedback" role="alert">{{ retestError }}</p>
          <p v-if="spot?.retest" class="retest-meta" data-testid="retest-recorded">
            复测已记录：Rf {{ rf2(spot.retest.reading) }} · {{ rowTime(spot.retest.at) }}
          </p>
        </form>
      </div>

      <!-- 中：工作台建议与理由 -->
      <div class="card-col card-advice" data-testid="card-advice" :data-suggested-tier="advice.suggestedTierId">
        <div class="advice-kicker" :title="advice.rule">
          工作台领卡建议 · 判定规则：最近档心优先，尺差不确定带作稳健性说明
          <span class="advice-basis" data-testid="advice-basis">
            依据{{ latest.source === 'retest' ? '复测' : '今日初读' }} {{ rf2(latest.reading) }} · 建议版本 v{{ pendingSuggestion?.version ?? suggestion?.version ?? 1 }}
          </span>
        </div>
        <div class="advice-choice" :data-tier="advice.suggestedTierId" data-testid="advice-choice">
          <span class="advice-card-name" data-testid="advice-card-name">{{ advice.headline }}</span>
          <span class="advice-tier-code" data-testid="advice-tier-code">
            档号 {{ data.tiers.find(tier => tier.id === advice.suggestedTierId)?.code }} ｜ 距读数
            {{ rf2(advice.distances.find(d => d.tierId === advice.suggestedTierId)?.distance ?? 0) }}
          </span>
        </div>
        <ol class="reason-list" data-testid="advice-reasons">
          <li v-for="(reason, index) in advice.reasons" :key="index">{{ reason }}</li>
        </ol>
        <div class="claim-row">
          <AppButton primary class="claim-button" :disabled="busy" data-testid="claim-card" @click="claim">
            {{ busy ? '正在提交…' : claimLabel }}
          </AppButton>
          <p v-if="notice" class="claim-notice" :class="`tone-${notice.tone}`" role="status" data-testid="claim-notice">{{ notice.text }}</p>
        </div>
        <p v-if="divergence" class="snapshot-divergence" role="note" data-testid="snapshot-divergence">
          复测后的最新读数指向{{ tierName(advice.suggestedTierId) }}，但这枚蓝斑的卡已于 {{ rowTime(card!.issuedAt) }}
          按领取当时的档号「{{ card!.tierCode }}（档心 {{ rf2(card!.tierCenter) }}）」发出。按规则已领卡保留当时档号，本次复算不回写卡面。
        </p>
      </div>

      <!-- 右：唯一发卡凭证 -->
      <div class="card-col card-issued-col">
        <h3>领卡凭证（本蓝斑唯一一张）</h3>
        <div v-if="card" class="practice-card" :data-tier="card.tierId" data-testid="issued-card">
          <div class="pc-top">
            <span class="pc-brand">洇墨课堂 · 蓝档练习卡</span>
            <span class="pc-no mono" data-testid="card-no">{{ card.cardNo }}</span>
          </div>
          <div class="pc-body">
            <div class="pc-tier" data-testid="issued-tier">{{ card.cardName }}</div>
            <div class="pc-center mono" data-testid="issued-center">档号 {{ card.tierCode }} ｜ 档心 Rf {{ rf2(card.tierCenter) }}</div>
            <div class="pc-basis">领卡依据读数 Rf {{ rf2(card.basisReading) }} ｜ {{ rowTime(card.issuedAt) }}</div>
          </div>
          <div class="pc-foot">
            <span class="pc-seal">已发卡 · 档号快照定格</span>
            <span class="pc-dedupe">同斑去重 · 刷新重试不补发</span>
          </div>
        </div>
        <div v-else class="empty" data-testid="no-card">
          今天这一轮还没领卡。点击中间的「领取练习卡」后，这里会出现这枚蓝斑唯一的练习卡凭证；同一台机器两个窗口同时提交也只会发一张。
        </div>
      </div>
    </div>

    <!-- 待领建议台账：复测重算范围的可见证据 -->
    <div class="suggestion-ledger" data-testid="suggestion-ledger">
      <div class="ledger-head">
        <h3>待领建议台账与发卡记录</h3>
        <p class="ledger-counts">
          待领建议 <b data-testid="pending-count">{{ pendingCount }}</b> 条 ｜ 已领建议 <b>{{ issuedCount }}</b> 条 ｜
          已发卡 <b data-testid="card-count" :data-count="data.cards.length">{{ data.cards.length }}</b> 张
        </p>
      </div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr><th>建议编号</th><th>引用蓝斑</th><th>版本</th><th>依据读数</th><th>建议档 / 档心</th><th>状态</th><th>更新时间</th></tr>
          </thead>
          <tbody>
            <tr v-for="item in data.suggestions" :key="item.id" data-testid="suggestion-row"
              :data-status="item.status" :data-tier="item.advice.suggestedTierId">
              <td class="mono">{{ item.id }}</td>
              <td>{{ spot?.label ?? BLUE_SPOT_ID }}</td>
              <td class="mono">v{{ item.version }}</td>
              <td class="mono">{{ rf2(item.basisReading) }}</td>
              <td>{{ tierName(item.advice.suggestedTierId) }} · Rf {{ rf2(item.advice.distances.find(d => d.tierId === item.advice.suggestedTierId)?.center ?? 0) }}</td>
              <td>
                <StatusPill :tone="item.status === 'pending' ? 'neutral' : 'good'">
                  {{ item.status === 'pending' ? '待领' : '已领 · 卡面档号保留' }}
                </StatusPill>
              </td>
              <td>{{ rowTime(item.updatedAt) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="ledger-note">
        重算边界：录入复测后，只重算状态为「待领」且引用这枚蓝斑的建议（版本号 +1、理由与建议档刷新）；
        已领建议关联的练习卡是不可变快照，永远保留领卡当时的档号与档心。
        发卡以蓝斑 ID 为幂等键，经同源 Web Lock 跨窗口互斥并写入当前站点浏览器存储；两窗同提交只发一张，刷新后再次提交返回原卡。
      </p>
    </div>
  </section>
</template>
