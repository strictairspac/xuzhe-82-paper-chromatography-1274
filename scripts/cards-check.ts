/**
 * 蓝斑领卡规则与跨窗口幂等的 Node 核验。
 * 运行：npm run test:cards（经 esbuild 打包后用 node:test 执行）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  BLUE_TIERS,
  BLUE_SPOT_ID,
  recommendCard,
  seedCardDesk,
  applyRetest,
  issueCard,
} from '../src/domain/cards'
import { createCardDesk, type StorageLike, type LockManagerLike } from '../src/core/card-desk'

const SPOT = BLUE_SPOT_ID
const KEY = 'xuzhe-82-paper-chromatography:card-desk:v1'
const fixedNow = '2026-12-07T08:00:00.000Z'

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { map: Map<string, string> } {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: key => (map.has(key) ? map.get(key) ?? null : null),
    setItem: (key, value) => void map.set(key, String(value)),
  }
}

/** 模拟浏览器 Web Locks：同一把锁的回调跨「窗口实例」串行执行。 */
class SerialLocks implements LockManagerLike {
  chain: Promise<unknown> = Promise.resolve()
  request<T>(_name: string, _options: { mode?: 'exclusive' | 'shared' } | undefined, callback: () => T | Promise<T>): Promise<T> {
    const run = this.chain.then(() => callback()) as Promise<T>
    this.chain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }
}

test('初读 0.41 ± 0.03 建议甲档（档心 0.40），理由含全部关键数值', () => {
  const advice = recommendCard({ reading: 0.41, errorBound: 0.03, tiers: BLUE_TIERS })
  assert.equal(advice.suggestedTierId, 'jia')
  assert.equal(advice.alternativeTierId, 'yi')
  assert.match(advice.headline, /甲档练习卡/)
  assert.match(advice.headline, /0\.40/)
  const byId = Object.fromEntries(advice.distances.map(d => [d.tierId, d.distance])) as Record<string, number>
  assert.equal(byId.jia, 0.01)
  assert.equal(byId.yi, 0.03)
  assert.equal(advice.boundary, 0.42)
  assert.equal(advice.intervalLow, 0.38)
  assert.equal(advice.intervalHigh, 0.44)
  const shares = Object.fromEntries(advice.sideShares.map(s => [s.tierId, s.length])) as Record<string, number>
  assert.equal(shares.jia, 0.04)
  assert.equal(shares.yi, 0.02)
  assert.equal(advice.certainty, 'lean')
  assert.equal(advice.centerReachable.jia, true)
  assert.equal(advice.centerReachable.yi, true) // 0.44 恰好是不确定带上端
  const text = advice.reasons.join('\n')
  for (const token of ['0.41', '0.40', '0.44', '0.03', '0.42', '甲档练习卡', '明早复测']) {
    assert.ok(text.includes(token), `理由应包含 ${token}`)
  }
})

test('复测读数改判乙档时建议随读数重算', () => {
  const at44 = recommendCard({ reading: 0.44, errorBound: 0.03, tiers: BLUE_TIERS, basisSource: 'retest' })
  assert.equal(at44.suggestedTierId, 'yi')
  assert.equal(at44.distances[0].distance, 0)
  const at43 = recommendCard({ reading: 0.43, errorBound: 0.03, tiers: BLUE_TIERS, basisSource: 'retest' })
  assert.equal(at43.suggestedTierId, 'yi')
  assert.equal(at43.certainty, 'lean') // |0.43-0.42|=0.01 仍在尺差内
  const at46 = recommendCard({ reading: 0.46, errorBound: 0.03, tiers: BLUE_TIERS, basisSource: 'retest' })
  assert.equal(at46.suggestedTierId, 'yi')
  assert.equal(at46.certainty, 'clear')
})

test('复测只重算 pending 建议；已领卡保留当时档号快照', () => {
  let state = seedCardDesk(fixedNow)
  assert.equal(state.suggestions[0].status, 'pending')
  assert.equal(state.suggestions[0].advice.suggestedTierId, 'jia')

  const retested = applyRetest(state, SPOT, 0.44, '2026-12-08T01:00:00Z')
  assert.equal(retested.recomputed, 1)
  assert.equal(retested.state.suggestions[0].version, 2)
  assert.equal(retested.state.suggestions[0].advice.suggestedTierId, 'yi')
  assert.equal(retested.state.cards.length, 0)

  const issued = issueCard(retested.state, SPOT, '2026-12-08T01:05:00Z', { cardId: 'c1', requestId: 'r1' })
  assert.equal(issued.duplicated, false)
  assert.equal(issued.card.tierId, 'yi')
  assert.equal(issued.card.tierCenter, 0.44)
  assert.equal(issued.card.cardNo, 'LC-0001')
  assert.equal(issued.state.suggestions[0].status, 'issued')

  const again = issueCard(issued.state, SPOT, '2026-12-08T01:06:00Z', { cardId: 'c2', requestId: 'r2' })
  assert.equal(again.duplicated, true)
  assert.equal(again.card.id, 'c1')
  assert.equal(again.state.cards.length, 1)

  const after = applyRetest(issued.state, SPOT, 0.41, '2026-12-08T02:00:00Z')
  assert.equal(after.recomputed, 0)
  assert.equal(after.state.cards[0].tierId, 'yi')
  assert.equal(after.state.cards[0].tierCenter, 0.44)
  assert.equal(after.state.suggestions[0].status, 'issued')
})

test('先领甲卡再复测 0.44：卡仍是甲档 0.40，台账建议已 issued 不被改写', () => {
  const state = seedCardDesk(fixedNow)
  const issued = issueCard(state, SPOT, fixedNow, { cardId: 'c-jia', requestId: 'r-jia' })
  assert.equal(issued.card.tierId, 'jia')
  assert.equal(issued.card.tierCenter, 0.4)
  const after = applyRetest(issued.state, SPOT, 0.44, '2026-12-08T01:00:00Z')
  assert.equal(after.recomputed, 0)
  assert.equal(after.state.cards.length, 1)
  assert.equal(after.state.cards[0].tierCode, '蓝甲·0.40')
  assert.equal(after.state.cards[0].tierCenter, 0.4)
  assert.equal(after.state.spots[0].retest?.reading, 0.44)
})

test('同机两窗并发提交只发一张卡；刷新后重试仍幂等', async () => {
  const storage = memoryStorage()
  const locks = new SerialLocks()
  const deskA = createCardDesk({ storage, locks, attachStorageEvents: false, now: () => fixedNow, uuid: () => 'uuid-A' })
  const deskB = createCardDesk({ storage, locks, attachStorageEvents: false, now: () => fixedNow, uuid: () => 'uuid-B' })

  const [ra, rb] = await Promise.all([deskA.claim(SPOT, 'win-a-click'), deskB.claim(SPOT, 'win-b-click')])
  assert.equal(ra.ok && rb.ok, true)
  const issued = [ra, rb].filter(r => !r.duplicated)
  const duplicates = [ra, rb].filter(r => r.duplicated)
  assert.equal(issued.length, 1, '两个窗口中应只有一个真正发卡')
  assert.equal(duplicates.length, 1, '另一个窗口应幂等返回原卡')
  assert.equal(ra.card.cardNo, rb.card.cardNo)
  assert.equal(ra.card.id, rb.card.id)
  assert.equal(ra.card.tierId, 'jia')

  const persisted = JSON.parse(storage.map.get(KEY) as string)
  assert.equal(persisted.cards.length, 1)
  assert.equal(persisted.cards[0].tierCenter, 0.4)
  assert.equal(deskA.state().cards.length, 1)
  assert.equal(deskB.state().cards.length, 1)

  const deskC = createCardDesk({ storage, locks, attachStorageEvents: false, now: () => fixedNow, uuid: () => 'uuid-C' })
  const rc = await deskC.claim(SPOT, 'after-refresh-retry')
  assert.equal(rc.duplicated, true)
  assert.equal(rc.card.cardNo, 'LC-0001')
  assert.equal((JSON.parse(storage.map.get(KEY) as string) as { cards: unknown[] }).cards.length, 1)
})

test('复测后再领卡走新读数；非法读数被拒绝', async () => {
  const storage = memoryStorage()
  const locks = new SerialLocks()
  const desk = createCardDesk({ storage, locks, attachStorageEvents: false, now: () => fixedNow })
  const bad = await desk.recordRetest(SPOT, 1.7)
  assert.equal(bad.ok, false)
  const ok = await desk.recordRetest(SPOT, 0.43)
  assert.equal(ok.ok, true)
  assert.equal(ok.recomputed, 1)
  const claim = await desk.claim(SPOT)
  assert.equal(claim.duplicated, false)
  assert.equal(claim.card.tierId, 'yi')
  assert.equal(claim.card.tierCenter, 0.44)
  assert.equal(claim.card.basisReading, 0.43)
})
