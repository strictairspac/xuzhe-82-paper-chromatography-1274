/**
 * 蓝斑领卡工作台的真实浏览器核验（Playwright + 缓存的 headless_shell 1208）。
 * 会自行启动 vite preview（dist 已构建），跑完关闭。
 * 运行：node scripts/e2e-cards.mjs
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const require = createRequire('/usr/local/lib/node_modules/@playwright/test/node_modules/')
const { chromium } = require('playwright-core')

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 18923
const BASE = `http://127.0.0.1:${PORT}/workbench`
const SHELL = '/home/node/.cache/ms-playwright/chromium_headless_shell-1208/chrome-linux/headless_shell'
const STORE_KEY = 'xuzhe-82-paper-chromatography:card-desk:v1'

let failures = 0
function check(name, cond, detail = '') {
  if (cond) {
    console.log(`  PASS  ${name}`)
  } else {
    failures += 1
    console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`)
  }
}

async function waitServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(BASE)
      if (res.ok) return
    } catch {
      /* 等待启动 */
    }
    await new Promise(r => setTimeout(r, 500))
  }
  throw new Error('preview server did not start')
}

function startServer() {
  const child = spawn(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--host', '127.0.0.1', '--strictPort'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', chunk => process.stdout.write(`[preview] ${chunk}`))
  child.stderr.on('data', chunk => process.stderr.write(`[preview] ${chunk}`))
  return child
}

function readDesk(page) {
  return page.evaluate(key => {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  }, STORE_KEY)
}

async function deskReady(page) {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="blue-card-desk"]', { timeout: 15000 })
}

async function main() {
  const server = startServer()
  let browser
  try {
    await waitServer()
    browser = await chromium.launch({
      executablePath: SHELL,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    })

    const consoleErrors = []
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    context.on('page', page => {
      page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
      page.on('pageerror', err => consoleErrors.push('pageerror: ' + err.message))
    })

    // ---------- 场景 0：首页入口可直达领卡台锚点 ----------
    console.log('\n[场景0] 首页入口')
    const home = await context.newPage()
    await home.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle' })
    await home.waitForSelector('[data-testid="card-desk-entry"]', { timeout: 15000 })
    const entryText = (await home.locator('[data-testid="card-desk-entry"]').textContent()) ?? ''
    check('首页领卡入口含任务关键数值',
      /蓝斑练习卡/.test(entryText) && /0\.41/.test(entryText) && /0\.40/.test(entryText) && /0\.44/.test(entryText),
      entryText.replace(/\s+/g, ' ').slice(0, 160))
    await home.locator('[data-testid="card-desk-entry"]').click()
    await home.waitForURL(/\/workbench/, { timeout: 10000 })
    await home.waitForSelector('[data-testid="blue-card-desk"]', { timeout: 15000 })
    check('入口跳转到工作台领卡建议面板', await home.locator('[data-testid="advice-card-name"]').isVisible())
    await home.close()

    // ---------- 场景 1：首屏建议 = 甲档 0.40，理由完整 ----------
    console.log('\n[场景1] 首屏领卡建议')
    const p1 = await context.newPage()
    p1.on('console', msg => { if (msg.type() === 'error') consoleErrors.push('p1: ' + msg.text()) })
    p1.on('pageerror', err => consoleErrors.push('p1 pageerror: ' + err.message))
    await deskReady(p1)

    const adviceName = (await p1.locator('[data-testid="advice-card-name"]').textContent()) ?? ''
    check('建议领取甲档练习卡', /甲档练习卡/.test(adviceName), adviceName.trim())
    check('建议含档心 0.40', /0\.40/.test(adviceName), adviceName.trim())
    const reasons = (await p1.locator('[data-testid="advice-reasons"]').textContent()) ?? ''
    for (const token of ['0.41', '0.40', '0.44', '0.03', '0.42', '明早复测']) {
      check(`理由包含 ${token}`, reasons.includes(token))
    }
    check('读数显示 0.41', ((await p1.locator('[data-testid="spot-reading"]').textContent()) ?? '').trim() === '0.41')
    const band = (await p1.locator('[data-testid="error-band"]').textContent()) ?? ''
    check('不确定带 0.38–0.44', /0\.38.*0\.44/.test(band), band)
    check('初始发卡数为 0', (await p1.locator('[data-testid="card-count"]').getAttribute('data-count')) === '0')
    check('暴露自检句柄 window.__blueCardDesk', await p1.evaluate(() => Boolean(window.__blueCardDesk)))
    check('工作台原有演算区仍在', await p1.locator('form .el-button, form button').first().count() > 0)

    // ---------- 场景 2：同机两窗同时提交 → 只发一张 ----------
    console.log('\n[场景2] 两窗并发提交幂等')
    const p2 = await context.newPage()
    p2.on('console', msg => { if (msg.type() === 'error') consoleErrors.push('p2: ' + msg.text()) })
    p2.on('pageerror', err => consoleErrors.push('p2 pageerror: ' + err.message))
    await deskReady(p2)

    await Promise.all([
      p1.locator('[data-testid="claim-card"]').click(),
      p2.locator('[data-testid="claim-card"]').click(),
    ])
    await p1.waitForSelector('[data-testid="issued-card"]', { timeout: 15000 })
    await p2.waitForSelector('[data-testid="issued-card"]', { timeout: 15000 })
    const noticeSettled = page => page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="claim-notice"]')
      return Boolean(el && /发卡成功|没有重复发卡|幂等|原卡/.test(el.textContent || ''))
    }, null, { timeout: 10000 })
    await noticeSettled(p1)
    await noticeSettled(p2)

    const no1 = (await p1.locator('[data-testid="card-no"]').textContent())?.trim()
    const no2 = (await p2.locator('[data-testid="card-no"]').textContent())?.trim()
    check('两窗展示同一卡号', no1 === 'LC-0001' && no2 === 'LC-0001', `p1=${no1} p2=${no2}`)
    const tier1 = (await p1.locator('[data-testid="issued-tier"]').textContent()) ?? ''
    const center1 = (await p1.locator('[data-testid="issued-center"]').textContent()) ?? ''
    check('卡面为甲档', tier1.includes('甲档'), tier1)
    check('卡面档心快照 0.40', center1.includes('0.40'), center1)

    const desk1 = await readDesk(p1)
    check('存储中只有 1 张卡', desk1?.cards?.length === 1, `cards=${desk1?.cards?.length}`)
    check('存储卡档心为 0.40', desk1?.cards?.[0]?.tierCenter === 0.4, String(desk1?.cards?.[0]?.tierCenter))
    check('存储建议状态 issued', desk1?.suggestions?.[0]?.status === 'issued')
    const notice1 = (await p1.locator('[data-testid="claim-notice"]').textContent()) ?? ''
    const notice2 = (await p2.locator('[data-testid="claim-notice"]').textContent()) ?? ''
    const successWindows = [notice1, notice2].filter(text => /发卡成功/.test(text)).length
    const dupWindows = [notice1, notice2].filter(text => /没有重复发卡|幂等返回原卡|按同一蓝斑幂等返回/.test(text)).length
    check('并发两窗中恰有一个真正发卡（成功提示）', successWindows === 1, `success=${successWindows}; n1=${notice1.slice(0, 40)}; n2=${notice2.slice(0, 40)}`)
    check('并发两窗中恰有一个幂等返回原卡提示', dupWindows === 1, `dup=${dupWindows}`)
    check('两窗卡计数均为 1',
      (await p1.locator('[data-testid="card-count"]').getAttribute('data-count')) === '1' &&
      (await p2.locator('[data-testid="card-count"]').getAttribute('data-count')) === '1')

    // ---------- 场景 2b：直接用全局句柄在两个页面同时提交，压真实 Web Lock ----------
    console.log('\n[场景2b] 真实 Web Lock 并发竞态')
    const ctxRace = await browser.newContext({ viewport: { width: 1200, height: 900 } })
    const rp1 = await ctxRace.newPage()
    const rp2 = await ctxRace.newPage()
    await deskReady(rp1)
    await deskReady(rp2)
    const raceResults = await Promise.all([
      rp1.evaluate(spotId => window.__blueCardDesk.claim(spotId, 'race-a'), 'blue-spot-041'),
      rp2.evaluate(spotId => window.__blueCardDesk.claim(spotId, 'race-b'), 'blue-spot-041'),
    ])
    const raceIssued = raceResults.filter(result => result.ok && !result.duplicated)
    const raceDup = raceResults.filter(result => result.ok && result.duplicated)
    check('锁竞态：恰一个调用发卡', raceIssued.length === 1, `issued=${raceIssued.length}`)
    check('锁竞态：恰一个调用幂等返回', raceDup.length === 1, `dup=${raceDup.length}`)
    check('锁竞态：两结果同卡号同卡 ID', raceResults.every(result => result.card?.cardNo === 'LC-0001' && result.card?.id === raceIssued[0]?.card?.id))
    const raceDesk = await readDesk(rp1)
    check('锁竞态：共享存储仅 1 张卡', raceDesk?.cards?.length === 1, `cards=${raceDesk?.cards?.length}`)
    await ctxRace.close()

    // ---------- 场景 3：刷新后重试不重复 ----------
    console.log('\n[场景3] 刷新重试')
    await p1.reload({ waitUntil: 'networkidle' })
    await p1.waitForSelector('[data-testid="issued-card"]', { timeout: 15000 })
    check('刷新后仍显示原卡 LC-0001', ((await p1.locator('[data-testid="card-no"]').textContent()) ?? '').includes('LC-0001'))
    await p1.locator('[data-testid="claim-card"]').click()
    await p1.waitForFunction(() => {
      const el = document.querySelector('[data-testid="claim-notice"]')
      return el && /没有重复发卡|幂等|原卡/.test(el.textContent || '')
    }, { timeout: 10000 })
    const deskAfterRetry = await readDesk(p1)
    check('刷新后重试仍只有 1 张卡', deskAfterRetry?.cards?.length === 1, `cards=${deskAfterRetry?.cards?.length}`)

    // 第三个全新窗口再提交一次
    const p3 = await context.newPage()
    await deskReady(p3)
    await p3.locator('[data-testid="claim-card"]').click()
    await p3.waitForFunction(() => {
      const el = document.querySelector('[data-testid="claim-notice"]')
      return el && /没有重复发卡|幂等|原卡/.test(el.textContent || '')
    }, { timeout: 10000 })
    const deskAfterP3 = await readDesk(p3)
    check('第三窗口提交仍只有 1 张卡', deskAfterP3?.cards?.length === 1)

    // ---------- 场景 4：全新存储 → 先复测 0.44 → 待领建议改判乙 → 领乙卡 ----------
    console.log('\n[场景4] 复测先于领卡：待领建议重算为乙')
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    const p4 = await ctx2.newPage()
    p4.on('pageerror', err => consoleErrors.push('p4 pageerror: ' + err.message))
    await deskReady(p4)
    await p4.locator('[data-testid="retest-reading"]').fill('0.44')
    await p4.locator('[data-testid="submit-retest"]').click()
    await p4.waitForFunction(() => {
      const el = document.querySelector('[data-testid="card-advice"] [data-testid="advice-card-name"]')
      return el && /乙档练习卡/.test(el.textContent || '')
    }, { timeout: 10000 })
    const advice4 = (await p4.locator('[data-testid="advice-card-name"]').textContent()) ?? ''
    check('复测 0.44 后建议乙档练习卡', /乙档练习卡/.test(advice4), advice4.trim())
    const rowTier = await p4.locator('[data-testid="suggestion-row"]').getAttribute('data-tier')
    const rowStatus = await p4.locator('[data-testid="suggestion-row"]').getAttribute('data-status')
    const rowText = (await p4.locator('[data-testid="suggestion-row"]').textContent()) ?? ''
    check('台账待领建议 data-tier=yi', rowTier === 'yi', rowTier)
    check('台账状态仍为 pending', rowStatus === 'pending', rowStatus)
    check('台账版本升到 v2', /v2/.test(rowText), rowText.replace(/\s+/g, ' ').slice(0, 160))
    check('复测后发卡数仍为 0', (await p4.locator('[data-testid="card-count"]').getAttribute('data-count')) === '0')
    await p4.locator('[data-testid="claim-card"]').click()
    await p4.waitForSelector('[data-testid="issued-card"]', { timeout: 10000 })
    check('复测后领卡为乙档', ((await p4.locator('[data-testid="issued-tier"]').textContent()) ?? '').includes('乙档'))
    check('乙卡档心快照 0.44', ((await p4.locator('[data-testid="issued-center"]').textContent()) ?? '').includes('0.44'))
    const desk4 = await readDesk(p4)
    check('场景4 存储一张乙卡', desk4?.cards?.length === 1 && desk4.cards[0].tierId === 'yi' && desk4.cards[0].tierCenter === 0.44)
    await p4.reload({ waitUntil: 'networkidle' })
    await p4.waitForSelector('[data-testid="issued-card"]')
    check('场景4 刷新后乙卡快照保持', ((await p4.locator('[data-testid="issued-center"]').textContent()) ?? '').includes('0.44'))
    await ctx2.close()

    // ---------- 场景 5：先领甲卡 → 复测 0.44 → 只重算待领（无待领），卡定格甲 ----------
    console.log('\n[场景5] 已领卡后复测：卡保留当时档号')
    const ctx3 = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    const p5 = await ctx3.newPage()
    p5.on('pageerror', err => consoleErrors.push('p5 pageerror: ' + err.message))
    await deskReady(p5)
    await p5.locator('[data-testid="claim-card"]').click()
    await p5.waitForSelector('[data-testid="issued-card"]', { timeout: 10000 })
    check('场景5 先领甲卡 0.40',
      ((await p5.locator('[data-testid="issued-tier"]').textContent()) ?? '').includes('甲档') &&
      ((await p5.locator('[data-testid="issued-center"]').textContent()) ?? '').includes('0.40'))

    await p5.locator('[data-testid="retest-preset-yi"]').click()
    await p5.waitForFunction(() => {
      const el = document.querySelector('[data-testid="snapshot-divergence"]')
      return Boolean(el)
    }, { timeout: 10000 })
    const advice5 = (await p5.locator('[data-testid="advice-card-name"]').textContent()) ?? ''
    check('复测后最新建议翻为乙档', /乙档练习卡/.test(advice5), advice5.trim())
    const cardTier5 = (await p5.locator('[data-testid="issued-tier"]').textContent()) ?? ''
    const cardCenter5 = (await p5.locator('[data-testid="issued-center"]').textContent()) ?? ''
    check('已领卡面仍是甲档', cardTier5.includes('甲档'), cardTier5)
    check('已领卡档心仍是 0.40', cardCenter5.includes('0.40'), cardCenter5)
    const row5 = await p5.locator('[data-testid="suggestion-row"]')
    check('台账已领建议冻结在 jia', (await row5.getAttribute('data-tier')) === 'jia')
    check('台账状态为 issued', (await row5.getAttribute('data-status')) === 'issued')
    const desk5 = await readDesk(p5)
    check('存储卡快照仍为甲 0.4', desk5?.cards?.[0]?.tierId === 'jia' && desk5.cards[0].tierCenter === 0.4)
    check('复测读数已落库 0.44', desk5?.spots?.[0]?.retest?.reading === 0.44)
    check('发卡总数仍为 1', desk5?.cards?.length === 1)

    await p5.reload({ waitUntil: 'networkidle' })
    await p5.waitForSelector('[data-testid="issued-card"]')
    check('刷新后卡仍是甲 0.40',
      ((await p5.locator('[data-testid="issued-center"]').textContent()) ?? '').includes('0.40') &&
      ((await p5.locator('[data-testid="advice-card-name"]').textContent()) ?? '').includes('乙档练习卡'))
    await ctx3.close()
    await context.close()

    const realErrors = consoleErrors.filter(text => !/Failed to load resource|favicon|Download the Vue Devtools/i.test(text))
    check('浏览器无未捕获脚本错误', realErrors.length === 0, realErrors.slice(0, 5).join(' | '))
  } finally {
    if (browser) await browser.close().catch(() => {})
    server.kill('SIGTERM')
    setTimeout(() => process.exit(failures ? 1 : 0), 300)
  }
}

main().catch(err => {
  console.error(err)
  process.exit(2)
})
