import {
  applyRetest as applyRetestReducer,
  clearRetest as clearRetestReducer,
  issueCard as issueCardReducer,
  isValidRf,
  seedCardDesk,
  type CardDeskState,
  type PracticeCard,
} from '../domain/cards'
import { meta } from './workspace'

/**
 * 蓝斑领卡工作台的本地存储与跨窗口协调。
 *
 * 关键不变量：同一枚蓝斑在任何时刻最多一张卡。
 * - 所有写操作都在同一个 Web Lock（同源跨窗口互斥）内完成「从存储重读 → 改 → 写回」，
 *   两个窗口同时点提交时，后拿到锁的窗口会读到先发卡的记录并走幂等返回；
 * - 刷新后状态从 localStorage 重建，再次提交仍按 spotId 命中已有卡，不重复发卡；
 * - 不支持 Web Locks 的环境退化为同页互斥 + 存储内 spot 级唯一检查（现代浏览器均支持）；
 * - 其他窗口写入后通过 storage 事件刷新本页快照。
 */

export const CARD_DESK_KEY = meta.slug + ':card-desk:v1'
export const CARD_LOCK_NAME = 'xuzhe-82:card-desk:v1'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface LockManagerLike {
  request<T>(
    name: string,
    options: { mode?: 'exclusive' | 'shared' } | undefined,
    callback: () => T | Promise<T>,
  ): Promise<T>
}

export interface ClaimResult {
  ok: boolean
  error?: string
  card: PracticeCard
  duplicated: boolean
}

export interface RetestResult {
  ok: boolean
  error?: string
  recomputed: number
}

export interface CardDeskApi {
  key: string
  state(): CardDeskState
  subscribe(refresh: () => void): () => void
  reload(): void
  claim(spotId: string, requestId?: string): Promise<ClaimResult>
  recordRetest(spotId: string, reading: number): Promise<RetestResult>
  clearRetest(spotId: string): Promise<RetestResult>
}

function memoryStorage(): StorageLike {
  const map = new Map<string, string>()
  return {
    getItem: key => (map.has(key) ? map.get(key)! : null),
    setItem: (key, value) => void map.set(key, value),
  }
}

function parseDesk(raw: string | null): CardDeskState | undefined {
  if (!raw) return undefined
  try {
    const data = JSON.parse(raw) as Partial<CardDeskState>
    if (
      data.version === 1 &&
      Array.isArray(data.spots) &&
      Array.isArray(data.tiers) &&
      Array.isArray(data.suggestions) &&
      Array.isArray(data.cards) &&
      typeof data.cardSeq === 'number'
    ) {
      return data as CardDeskState
    }
  } catch {
    // 存储内容损坏时回落到种子数据。
  }
  return undefined
}

export interface CreateCardDeskOptions {
  storage?: StorageLike
  /** 显式传 null 可禁用跨窗口锁（用于测试退化路径）。 */
  locks?: LockManagerLike | null
  key?: string
  now?: () => string
  uuid?: () => string
  /** 是否注册 window storage 事件（浏览器默认开启）。 */
  attachStorageEvents?: boolean
}

export function createCardDesk(options: CreateCardDeskOptions = {}): CardDeskApi {
  const storage: StorageLike =
    options.storage ?? (typeof localStorage !== 'undefined' ? localStorage : memoryStorage())
  const locks: LockManagerLike | null =
    options.locks === undefined
      ? typeof navigator !== 'undefined' && 'locks' in navigator
        ? (navigator.locks as unknown as LockManagerLike)
        : null
      : options.locks
  const key = options.key ?? CARD_DESK_KEY
  const now = options.now ?? (() => new Date().toISOString())
  const uuid = options.uuid ?? (() => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`))

  let current: CardDeskState = parseDesk(storage.getItem(key)) ?? seedCardDesk(now())
  const observers = new Set<() => void>()

  function notify() {
    for (const refresh of observers) refresh()
  }

  function reload() {
    const next = parseDesk(storage.getItem(key))
    if (next && next !== current) {
      current = next
      notify()
    }
  }

  function commit(next: CardDeskState): string {
    try {
      storage.setItem(key, JSON.stringify(next))
      current = next
      notify()
      return ''
    } catch {
      return '浏览器无法保存领卡记录，请释放存储空间后重试。'
    }
  }

  async function withLock<T>(task: () => T | Promise<T>): Promise<T> {
    if (locks) {
      return (await locks.request(CARD_LOCK_NAME, { mode: 'exclusive' }, () => task())) as T
    }
    return task()
  }

  /** 锁内以存储中的最新文档为准（可能刚被另一个窗口写入）。 */
  function freshState(): CardDeskState {
    return parseDesk(storage.getItem(key)) ?? current
  }

  function claim(spotId: string, requestId?: string): Promise<ClaimResult> {
    return withLock(async () => {
      const base = freshState()
      try {
        const result = issueCardReducer(base, spotId, now(), {
          cardId: uuid(),
          requestId: requestId ?? uuid(),
        })
        if (result.duplicated) {
          // 另一窗口已经发卡：同步本页快照，返回原卡。
          current = result.state
          notify()
          return { ok: true, card: result.card, duplicated: true }
        }
        const error = commit(result.state)
        if (error) return { ok: false, error, card: result.card, duplicated: false }
        return { ok: true, card: result.card, duplicated: false }
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : '领卡未完成，请重试。',
          card: base.cards.find(card => card.spotId === spotId) as PracticeCard,
          duplicated: Boolean(base.cards.some(card => card.spotId === spotId)),
        }
      }
    })
  }

  function recordRetest(spotId: string, reading: number): Promise<RetestResult> {
    return withLock(async () => {
      if (!isValidRf(reading)) {
        return { ok: false, error: '复测读数需为 0–1 之间的迁移比（如 0.43）。', recomputed: 0 }
      }
      const base = freshState()
      if (!base.spots.some(spot => spot.id === spotId)) {
        return { ok: false, error: '没有引用这枚蓝斑的领卡台记录。', recomputed: 0 }
      }
      const result = applyRetestReducer(base, spotId, Math.round(reading * 1000) / 1000, now())
      const error = commit(result.state)
      if (error) return { ok: false, error, recomputed: 0 }
      return { ok: true, recomputed: result.recomputed }
    })
  }

  function clearRetest(spotId: string): Promise<RetestResult> {
    return withLock(async () => {
      const base = freshState()
      if (!base.spots.some(spot => spot.id === spotId)) {
        return { ok: false, error: '没有引用这枚蓝斑的领卡台记录。', recomputed: 0 }
      }
      const result = clearRetestReducer(base, spotId, now())
      const error = commit(result.state)
      if (error) return { ok: false, error, recomputed: 0 }
      return { ok: true, recomputed: result.recomputed }
    })
  }

  if (options.attachStorageEvents !== false && typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('storage', event => {
      if (event.key === key) reload()
    })
    // 窗口重新获得焦点时也核对一次，覆盖个别浏览器 storage 事件遗漏。
    globalThis.addEventListener('focus', () => reload())
  }

  return {
    key,
    state: () => current,
    subscribe(refresh) {
      observers.add(refresh)
      return () => observers.delete(refresh)
    },
    reload,
    claim,
    recordRetest,
    clearRetest,
  }
}

/** 浏览器内全站单例：与现有 workspace 一样存当前站点的浏览器存储。 */
export const cardDesk = createCardDesk()

if (typeof window !== 'undefined') {
  // 便于工作台自检与外部自动化按稳定句柄核验幂等行为。
  ;(window as unknown as { __blueCardDesk?: CardDeskApi }).__blueCardDesk = cardDesk
}
