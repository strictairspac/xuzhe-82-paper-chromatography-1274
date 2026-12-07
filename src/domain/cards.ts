/**
 * 蓝斑练习卡领域：甲乙蓝档、档心、尺差不确定带与领卡建议。
 *
 * 这里全部是纯函数 / 纯数据，不依赖 DOM 与存储，便于在 Node 中直接核验
 * 「0.41 读数 + 0.03 尺差 → 甲档（档心 0.40）」以及复测重算、已领快照等规则。
 */

export type BlueTierId = 'jia' | 'yi'

export interface BlueTier {
  id: BlueTierId
  /** 档号，同时记录档心，例如「蓝甲·0.40」 */
  code: string
  name: string
  /** 该档配套的练习卡名称 */
  cardName: string
  /** 档心迁移比 Rf */
  center: number
  note: string
}

export interface RetestReading {
  reading: number
  at: string
  note?: string
}

export interface BlueSpot {
  id: string
  label: string
  /** 今日初读的尺上读数（Rf） */
  reading: number
  /** 量尺误差上限（Rf 单位，题设 0.03） */
  errorBound: number
  /** 明早复测结果；未复测时为 null */
  retest: RetestReading | null
  createdAt: string
}

export interface TierDistance {
  tierId: BlueTierId
  center: number
  distance: number
}

export interface SideShare {
  tierId: BlueTierId
  /** 不确定带落在该档所在分界侧的长度 */
  length: number
  /** 占不确定带总长的比例 0..1 */
  share: number
}

export type AdviceBasisSource = 'initial' | 'retest'

export interface CardAdvice {
  rule: string
  basisReading: number
  basisSource: AdviceBasisSource
  errorBound: number
  intervalLow: number
  intervalHigh: number
  /** 两档档心的分界（中点） */
  boundary: number
  distances: TierDistance[]
  suggestedTierId: BlueTierId
  alternativeTierId: BlueTierId
  /** 最近档与次近档的距离差 */
  margin: number
  sideShares: SideShare[]
  /** 各档心是否被 ±尺差不确定带覆盖 */
  centerReachable: Record<BlueTierId, boolean>
  /** 读数距分界不超过尺差时，不能仅凭读数排除另一档 */
  certainty: 'lean' | 'clear'
  headline: string
  reasons: string[]
}

export type SuggestionStatus = 'pending' | 'issued'

export interface CardSuggestion {
  id: string
  spotId: string
  /** 每次复测重算 +1 */
  version: number
  status: SuggestionStatus
  /** 本次建议所依据的读数 */
  basisReading: number
  advice: CardAdvice
  updatedAt: string
  /** 领取后关联的发卡记录 */
  issuedCardId?: string
}

/** 已发出的练习卡：档号 / 档心是领取当时的快照，复测不得改写。 */
export interface PracticeCard {
  id: string
  cardNo: string
  spotId: string
  spotLabel: string
  tierId: BlueTierId
  tierName: string
  tierCode: string
  cardName: string
  /** 领取当时的档心（快照） */
  tierCenter: number
  /** 领取当时建议所依据的读数 */
  basisReading: number
  issuedAt: string
  /** 提交请求的幂等标识（每次点击一个） */
  requestId: string
}

export interface CardDeskState {
  version: 1
  spots: BlueSpot[]
  tiers: BlueTier[]
  suggestions: CardSuggestion[]
  cards: PracticeCard[]
  cardSeq: number
}

export const BLUE_SPOT_ID = 'blue-spot-041'

export const BLUE_TIERS: BlueTier[] = [
  {
    id: 'jia',
    code: '蓝甲·0.40',
    name: '甲档',
    cardName: '甲档练习卡',
    center: 0.40,
    note: '甲乙蓝档之一，档心 Rf 0.40，配套甲种练习卡。',
  },
  {
    id: 'yi',
    code: '蓝乙·0.44',
    name: '乙档',
    cardName: '乙档练习卡',
    center: 0.44,
    note: '甲乙蓝档之一，档心 Rf 0.44，配套乙种练习卡。',
  },
]

export function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

/** Rf 统一保留两位小数展示（题设常量均为两位）。 */
export function rf2(value: number): string {
  return value.toFixed(2)
}

export function isValidRf(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 1
}

export function latestReading(spot: BlueSpot): { reading: number; source: AdviceBasisSource } {
  return spot.retest
    ? { reading: spot.retest.reading, source: 'retest' }
    : { reading: spot.reading, source: 'initial' }
}

/**
 * 领卡建议的核心规则：
 * 1. 以读数点估计到各档心的绝对距离，最近档为建议档（平局时取档心较低者，保证确定性）；
 * 2. 以两档心中点为分界，说明读数位于哪一侧；
 * 3. 用「读数 ± 尺差」的不确定带做稳健性说明：分界把不确定带切成两段，
 *    分别统计落在各档侧的长度；
 * 4. 若读数距分界不超过尺差，结论标记为 lean（倾向但不能排除另一档），等待复测。
 */
export function recommendCard(input: {
  reading: number
  errorBound: number
  tiers: BlueTier[]
  basisSource?: AdviceBasisSource
}): CardAdvice {
  const { reading, errorBound } = input
  const basisSource: AdviceBasisSource = input.basisSource ?? 'initial'
  const tiers = [...input.tiers].sort((a, b) => a.center - b.center || a.id.localeCompare(b.id))
  const lower = tiers[0]
  const upper = tiers[tiers.length - 1]
  const boundary = round3((lower.center + upper.center) / 2)

  const intervalLow = round3(reading - errorBound)
  const intervalHigh = round3(reading + errorBound)
  const bandLow = Math.min(intervalLow, intervalHigh)
  const bandHigh = Math.max(intervalLow, intervalHigh)

  const distances: TierDistance[] = tiers
    .map(tier => ({ tierId: tier.id, center: tier.center, distance: round3(Math.abs(reading - tier.center)) }))
    .sort((a, b) => a.distance - b.distance || a.center - b.center || a.tierId.localeCompare(b.tierId))

  const suggested = distances[0]
  const alternative = distances[1] ?? distances[0]
  const suggestedTier = tiers.find(tier => tier.id === suggested.tierId) ?? lower
  const alternativeTier = tiers.find(tier => tier.id === alternative.tierId) ?? upper
  const margin = round3(alternative.distance - suggested.distance)

  // 分界把 ±尺差 不确定带切成「低档侧 / 高档侧」两段。
  const lowerSideLength = round3(Math.max(0, Math.min(bandHigh, boundary) - bandLow))
  const upperSideLength = round3(Math.max(0, bandHigh - Math.max(bandLow, boundary)))
  const totalLength = round3(lowerSideLength + upperSideLength) || 1
  const sideLengthByTier = new Map<BlueTierId, number>([
    [lower.id, lowerSideLength],
    [upper.id, upperSideLength],
  ])
  const sideShares: SideShare[] = tiers.map(tier => {
    const length = sideLengthByTier.get(tier.id) ?? 0
    return { tierId: tier.id, length, share: round3(length / totalLength) }
  })

  const centerReachable = {} as Record<BlueTierId, boolean>
  for (const tier of tiers) {
    centerReachable[tier.id] = bandLow <= tier.center && tier.center <= bandHigh
  }

  const crossed = Math.abs(reading - boundary) <= errorBound + 1e-9
  const certainty: CardAdvice['certainty'] = crossed ? 'lean' : 'clear'
  const lowerShare = sideShares.find(item => item.tierId === lower.id)?.share ?? 0
  const upperShare = sideShares.find(item => item.tierId === upper.id)?.share ?? 0
  const lowerPct = Math.round(lowerShare * 100)
  const upperPct = Math.round(upperShare * 100)
  const longerSideName = lowerSideLength >= upperSideLength ? lower.name : upper.name

  const reachText = (tier: BlueTier): string => {
    const d = distances.find(item => item.tierId === tier.id)?.distance ?? 0
    if (centerReachable[tier.id] && d > 0) {
      return `${tier.name}档心 ${rf2(tier.center)} 落在 ±${rf2(errorBound)} 不确定带内（读数距它 ${rf2(d)}）`
    }
    if (centerReachable[tier.id]) {
      return `读数正贴 ${tier.name}档心 ${rf2(tier.center)}`
    }
    return `读数距 ${tier.name}档心 ${rf2(tier.center)} 为 ${rf2(d)}`
  }

  const reasons: string[] = [
    `读数 Rf ${rf2(reading)}：距${suggestedTier.name}档心 ${rf2(suggestedTier.center)} 为 ${rf2(suggested.distance)}，距${alternativeTier.name}档心 ${rf2(alternative.center)} 为 ${rf2(alternative.distance)}，按最近档心应领「${suggestedTier.cardName}」。`,
    `两档分界为 (${rf2(lower.center)} + ${rf2(upper.center)}) / 2 = ${rf2(boundary)}；读数 ${rf2(reading)} 位于${suggestedTier.name}档一侧（距分界 ${rf2(Math.abs(reading - boundary))}）。`,
    `尺差上限 ${rf2(errorBound)}，真值不确定带约为 ${rf2(intervalLow)}–${rf2(intervalHigh)}；分界把该带切成 ${rf2(lowerSideLength)}（${lower.name}侧，约 ${lowerPct}%）与 ${rf2(upperSideLength)}（${upper.name}侧，约 ${upperPct}%），${longerSideName}侧覆盖更长。`,
    `${reachText(suggestedTier)}；${reachText(alternativeTier)}。`,
  ]

  if (certainty === 'lean') {
    reasons.push(
      `读数与分界仅差 ${rf2(Math.abs(reading - boundary))}，不超过尺差 ${rf2(errorBound)}，所以不能仅凭本次读数排除${alternativeTier.name}；明早复测是最终定档依据。`,
    )
    const atBandEndpoint = alternativeTier.center === intervalHigh || alternativeTier.center === intervalLow
    if (atBandEndpoint) {
      reasons.push(
        `只有尺差沿同一方向顶满 ${rf2(errorBound)} 时，读数才会抵达${alternativeTier.name}档心 ${rf2(alternativeTier.center)}（不确定带端点），属于边界极端情形。`,
      )
    }
  } else {
    reasons.push('读数已离开尺差可能跨越的分界邻域，当前证据足以按最近档心发卡；复测仍用于核对。')
  }
  reasons.push(
    '今天最后一轮练习不能等待明早复测：先按最近档心领卡开练；复测后只重算仍处于「待领」状态、引用这枚蓝斑的建议，已发出的卡保留领卡当时的档号。',
  )

  return {
    rule: 'nearest-center-with-error-band',
    basisReading: reading,
    basisSource,
    errorBound,
    intervalLow,
    intervalHigh,
    boundary,
    distances,
    suggestedTierId: suggested.tierId,
    alternativeTierId: alternative.tierId,
    margin,
    sideShares,
    centerReachable,
    certainty,
    headline: `建议领取「${suggestedTier.cardName}」（${suggestedTier.name}档心 Rf ${rf2(suggestedTier.center)}）`,
    reasons,
  }
}

export function buildSuggestion(
  spot: BlueSpot,
  tiers: BlueTier[],
  version: number,
  at: string,
  id?: string,
): CardSuggestion {
  const { reading, source } = latestReading(spot)
  const advice = recommendCard({ reading, errorBound: spot.errorBound, tiers, basisSource: source })
  return {
    id: id ?? `suggestion-${spot.id}-v${version}`,
    spotId: spot.id,
    version,
    status: 'pending',
    basisReading: reading,
    advice,
    updatedAt: at,
  }
}

export function seedCardDesk(at: string): CardDeskState {
  const spot: BlueSpot = {
    id: BLUE_SPOT_ID,
    label: '蓝斑 · 今日读数 0.41',
    reading: 0.41,
    errorBound: 0.03,
    retest: null,
    createdAt: at,
  }
  return {
    version: 1,
    spots: [spot],
    tiers: BLUE_TIERS.map(tier => ({ ...tier })),
    suggestions: [buildSuggestion(spot, BLUE_TIERS, 1, at, `suggestion-${BLUE_SPOT_ID}-1`)],
    cards: [],
    cardSeq: 0,
  }
}

/** 录入复测读数：只重算引用该蓝斑且仍为 pending 的建议；已领建议与卡不动。 */
export function applyRetest(
  state: CardDeskState,
  spotId: string,
  reading: number,
  at: string,
): { state: CardDeskState; recomputed: number } {
  const spots = state.spots.map(spot => (spot.id === spotId ? { ...spot, retest: { reading, at } } : spot))
  const target = spots.find(spot => spot.id === spotId)
  if (!target) return { state, recomputed: 0 }
  let recomputed = 0
  const suggestions = state.suggestions.map(suggestion => {
    if (suggestion.spotId !== spotId || suggestion.status !== 'pending') return suggestion
    recomputed += 1
    return buildSuggestion(target, state.tiers, suggestion.version + 1, at, suggestion.id)
  })
  return { state: { ...state, spots, suggestions }, recomputed }
}

/** 撤销复测记录，回到今日初读，并同样只重算待领建议。 */
export function clearRetest(
  state: CardDeskState,
  spotId: string,
  at: string,
): { state: CardDeskState; recomputed: number } {
  const spots = state.spots.map(spot => (spot.id === spotId ? { ...spot, retest: null } : spot))
  const target = spots.find(spot => spot.id === spotId)
  if (!target) return { state, recomputed: 0 }
  let recomputed = 0
  const suggestions = state.suggestions.map(suggestion => {
    if (suggestion.spotId !== spotId || suggestion.status !== 'pending') return suggestion
    recomputed += 1
    return buildSuggestion(target, state.tiers, suggestion.version + 1, at, suggestion.id)
  })
  return { state: { ...state, spots, suggestions }, recomputed }
}

export interface IssueIdentity {
  cardId: string
  requestId: string
}

/**
 * 领卡（幂等）：同一蓝斑已有卡时原样返回旧卡，绝不新增。
 * 新卡把建议档的档号 / 档心复制为不可变快照。
 */
export function issueCard(
  state: CardDeskState,
  spotId: string,
  at: string,
  identity: IssueIdentity,
): { state: CardDeskState; card: PracticeCard; duplicated: boolean } {
  const existing = state.cards.find(card => card.spotId === spotId)
  if (existing) return { state, card: existing, duplicated: true }

  const spot = state.spots.find(item => item.id === spotId)
  if (!spot) throw new Error(`未知蓝斑：${spotId}`)

  const pending = state.suggestions.find(suggestion => suggestion.spotId === spotId && suggestion.status === 'pending')
  const basisReading = pending?.basisReading ?? latestReading(spot).reading
  const advice = pending?.advice ?? recommendCard({
    reading: basisReading,
    errorBound: spot.errorBound,
    tiers: state.tiers,
    basisSource: latestReading(spot).source,
  })
  const tier = state.tiers.find(item => item.id === advice.suggestedTierId) ?? state.tiers[0]
  const seq = state.cardSeq + 1

  const card: PracticeCard = {
    id: identity.cardId,
    cardNo: `LC-${String(seq).padStart(4, '0')}`,
    spotId,
    spotLabel: spot.label,
    tierId: tier.id,
    tierName: tier.name,
    tierCode: tier.code,
    cardName: tier.cardName,
    tierCenter: tier.center,
    basisReading: round3(basisReading),
    issuedAt: at,
    requestId: identity.requestId,
  }

  const suggestions = state.suggestions.map(suggestion =>
    suggestion.id === pending?.id
      ? { ...suggestion, status: 'issued' as const, issuedCardId: card.id, updatedAt: at }
      : suggestion,
  )

  return {
    state: { ...state, cards: [...state.cards, card], suggestions, cardSeq: seq },
    card,
    duplicated: false,
  }
}
