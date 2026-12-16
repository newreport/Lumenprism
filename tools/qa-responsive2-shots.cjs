/**
 * 第十批截图矩阵：6 视口 × 8 屏 = 48 张（zh-Hans），外加关键 3 屏的 ja 版（6 视口 × 3 = 18 张）。
 *
 * 视口：390×844（iPhone 16e 逻辑分辨率）/ 375×667（SE 下界）/ 360×800（安卓）/
 *       844×390（手机横屏）/ 768×1024（平板竖）/ 1024×768（平板横）。
 * 落 `docs/screenshots/responsive2/<label>-<screen>.png`（ja 版加 `-ja` 后缀）。
 *
 * 关键：主进程给窗口设了最小尺寸，`setContentSize(390)` 会被顶到 420。这里先
 * `setMinimumSize(1, 1)` 再设尺寸，才是真的 390 —— 不然「iPhone 16e 布局」根本没测到。
 *
 * 跑法：node tools/qa-run-electron.cjs tools/qa-responsive2-shots.cjs
 *      LP_SHOTS2_REUSE_DATA=0 强制重建数据副本
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const SOURCE_DATA = path.join(REPO, 'data')
const DATA = path.join(REPO, '.tmp', 'qa-resp2-shots-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-resp2-shots-userdata')
const OUT = path.join(REPO, 'docs', 'screenshots', 'responsive2')

const VIEWPORTS = [
  { tier: 'compact', width: 390, height: 844, label: 'iphone16e' },
  { tier: 'compact', width: 375, height: 667, label: 'se' },
  { tier: 'compact', width: 360, height: 800, label: 'android' },
  { tier: 'compact', width: 844, height: 390, label: 'landscape' },
  { tier: 'medium', width: 768, height: 1024, label: 'tablet-portrait' },
  { tier: 'medium', width: 1024, height: 768, label: 'tablet-landscape' }
]
const JA_SCREENS = ['library', 'settings-appearance', 'reader']

function prepareData() {
  const reuse = process.env.LP_SHOTS2_REUSE_DATA !== '0'
  const dbPath = path.join(DATA, 'lumenprism.db')
  if (reuse && fs.existsSync(dbPath)) return
  fs.rmSync(DATA, { recursive: true, force: true })
  fs.mkdirSync(DATA, { recursive: true })
  for (const entry of fs.readdirSync(SOURCE_DATA, { withFileTypes: true })) {
    if (entry.name.endsWith('-wal') || entry.name.endsWith('-shm')) continue
    const from = path.join(SOURCE_DATA, entry.name)
    const to = path.join(DATA, entry.name)
    if (entry.isDirectory()) fs.cpSync(from, to, { recursive: true })
    else fs.copyFileSync(from, to)
  }
}

prepareData()
fs.rmSync(USERDATA, { recursive: true, force: true })
fs.mkdirSync(USERDATA, { recursive: true })
fs.mkdirSync(OUT, { recursive: true })
app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = DATA

require('../apps/desktop/out/main/index.js')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let shots = 0
let failed = 0

async function waitFor(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    let value = null
    try {
      value = await fn()
    } catch {
      value = null
    }
    if (value) return value
    await sleep(150)
  }
  throw new Error(`等待超时：${label}`)
}

app.whenReady().then(async () => {
  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 30000, '产品窗口')
    const wc = win.webContents
    if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false)
    win.setOpacity(0.02)
    win.setPosition(10, 10)
    // 主进程把最小内容宽卡在 420；截图矩阵要真的 390 / 375 / 360，先把下限放开。
    win.setMinimumSize(1, 1)

    const run = (expr) => wc.executeJavaScript(`(async () => { ${expr} })()`, true)
    const settle = async (ms = 380) => {
      await run(`
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))
        return true
      `).catch(() => null)
      await sleep(ms)
    }
    const capture = async (name) => {
      const image = await wc.capturePage()
      fs.writeFileSync(path.join(OUT, `${name}.png`), image.toPNG())
      shots += 1
      const size = image.getSize()
      console.log(`[shots2] ${name} :: ${size.width}×${size.height}`)
    }
    const setLocale = async (locale) => {
      // 必须 reload：`window.reader.settings.set()` 只落到主进程，渲染层没有订阅
      // （preload 只有 get/set，没有 settings 推送事件）。不 reload 的话整轮截的都是
      // 启动时那份语言 —— 上一版 66 张全是日语就是栽在这里。
      await run(`await window.reader.settings.set({ locale: ${JSON.stringify(locale)} }); return true`)
      await wc.reload()
      await waitFor(
        () => run(`return typeof window.reader === 'object' && document.documentElement.lang === ${JSON.stringify(locale)}`),
        20000,
        `语言 ${locale}`
      )
      await waitFor(
        () => run(`return !!document.querySelector('[data-rail="library"], [data-lp-tab="library"]')`),
        15000,
        `外壳（${locale}）`
      )
      await sleep(1200)
    }
    const clickRail = (key) =>
      run(`
        const el = document.querySelector('[data-rail=${JSON.stringify(key)}], [data-lp-tab=${JSON.stringify(key)}]')
        if (!el) return false
        el.click()
        return true
      `)
    const goRail = async (key) => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (await clickRail(key)) {
          await sleep(900)
          return
        }
        const escaped = await run(`
          const back = document.querySelector('[data-testid="settings-back"]')
          if (back) { back.click(); return 'back' }
          return ''
        `)
        if (escaped === '') throw new Error(`找不到一级入口 ${key}`)
        await sleep(800)
      }
      throw new Error(`找不到一级入口 ${key}`)
    }
    const openDock = async (key) => {
      const clicked = await run(`
        const el = document.querySelector('[data-testid="settings-dock-item"][data-dock-key=${JSON.stringify(key)}]')
        if (!el) return false
        el.click()
        return true
      `)
      if (!clicked) throw new Error(`找不到设置组 ${key}`)
      await sleep(900)
    }
    const ensureFlat = async () => {
      const direct = await run(`
        const flat = document.querySelector('[data-testid="library-view-switch"] [data-layout="flat"]')
        if (!flat) return false
        flat.click()
        return true
      `)
      if (direct) {
        await sleep(320)
        return
      }
      await run(`const more = document.querySelector('[data-lp-header-more]'); if (more) more.click(); return true`)
      await sleep(450)
      await run(`const flat = document.querySelector('[data-layout="flat"]'); if (flat) flat.click(); return true`)
      await sleep(350)
      await run(`
        const target = document.activeElement ?? document.body
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        return true
      `)
      await sleep(350)
    }
    const pickKind = async (patternSource) => {
      await run(`const done = document.querySelector('[data-testid="shelf-filter-done"]'); if (done) done.click(); return true`)
      await sleep(300)
      await run(`const open = document.querySelector('[data-testid="shelf-filter-open"]'); if (open) open.click(); return true`)
      const opened = await waitFor(
        () => run(`return !!document.querySelector('[data-filter-section="kind"]')`),
        8000,
        '筛选 sheet'
      ).catch(() => false)
      if (opened) {
        const picked = await run(`
          const re = new RegExp(${JSON.stringify(patternSource)})
          const group = document.querySelector('[data-filter-section="kind"]')
          const buttons = group ? [...group.querySelectorAll('button')] : []
          const target = buttons.find((el) => !el.hasAttribute('disabled') && re.test((el.textContent ?? '').trim()))
          if (!target) return false
          target.click()
          return true
        `)
        await sleep(500)
        await run(`const done = document.querySelector('[data-testid="shelf-filter-done"]'); if (done) done.click(); return true`)
        await sleep(900)
        return picked ? 'ok' : 'no-item'
      }
      // 1024 宽刚好是 expanded：没有底部筛选面板，走旧的「类型」下拉。
      const pickedOld = await run(`
        const chip = document.querySelector('[data-filter="kind"]')
        if (!chip) return 'no-chip'
        chip.click()
        return 'clicked'
      `)
      if (pickedOld !== 'clicked') return pickedOld
      const menuUp = await waitFor(
        () => run(`return !!document.querySelector('[role="menuitem"]')`),
        6000,
        '类型菜单'
      ).catch(() => false)
      if (!menuUp) return 'no-menu'
      const chosen = await run(`
        const re = new RegExp(${JSON.stringify(patternSource)})
        const items = [...document.querySelectorAll('[role="menuitem"]')]
        const target = items.find((el) => re.test((el.textContent ?? '').trim()))
        if (!target) return false
        target.click()
        return true
      `)
      await sleep(900)
      await run(`
        const target = document.activeElement ?? document.body
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        return true
      `)
      await sleep(300)
      return chosen ? 'ok' : 'no-item'
    }
    const leaveReader = async () => {
      const inside = await run(
        `return !!(document.querySelector('[data-testid="reader-back"]') || document.querySelector('[data-lp-reader-stage]'))`
      )
      if (!inside) return
      await run(`const back = document.querySelector('[data-testid="reader-back"]'); if (back) back.click(); return true`)
      await sleep(900)
    }

    await waitFor(() => run('return typeof window.reader === "object"'), 20000, 'preload')
    // 首帧窗口是默认尺寸（expanded 只有左侧 rail，没有底部 tab），两种外壳都要认。
    await waitFor(
      () => run(`return !!document.querySelector('[data-rail="library"], [data-lp-tab="library"]')`),
      20000,
      '外壳'
    )
    await sleep(1200)

    const comicIds = JSON.parse(
      await run(`
        const sources = await window.reader.sources.list()
        const remote = new Set(sources.filter((s) => ['smb', 'ftp', 'webdav'].includes(s.kind)).map((s) => s.id))
        const books = await window.reader.library.list()
        return JSON.stringify(books.filter((b) => b.kind === 'comic' && !remote.has(b.sourceId)).map((b) => b.id))
      `)
    )

    const clickComicCard = () =>
      run(`
        const ids = new Set(${JSON.stringify(comicIds)})
        const cards = [...document.querySelectorAll('[data-book-card]')]
        const card = cards.find((node) => ids.has(node.getAttribute('data-book-card'))) ?? null
        if (!card) return ''
        card.click()
        return card.getAttribute('data-book-card')
      `)

    const openComic = async () => {
      await leaveReader()
      await goRail('library')
      await ensureFlat()
      let opened = await clickComicCard()
      if (opened === '') {
        console.log(`[shots2] 类型 → 漫画：${await pickKind('(漫画|漫畫|Comics|コミック|マンガ)')}`)
        await ensureFlat()
        opened = await clickComicCard()
      }
      const ready = await waitFor(
        () => run(`return !!document.querySelector('[data-testid="comic-page-image"]')`),
        30000,
        '漫画阅读器'
      ).catch(() => false)
      // 点一下画面中间让 HUD 显形，否则截图里只有一页图，看不出触控工具栏排布。
      await run(`
        const stage = document.querySelector('[data-lp-reader-stage]')
        if (stage) {
          const rect = stage.getBoundingClientRect()
          const x = rect.x + rect.width / 2
          const y = rect.y + rect.height / 2
          for (const type of ['pointerdown', 'pointerup', 'click']) {
            stage.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }))
          }
        }
        return true
      `)
      await sleep(600)
      return { opened, ready }
    }

    const captureScreens = async (label, screens, suffix = '') => {
      for (const screen of screens) {
        switch (screen) {
          case 'library':
            await leaveReader()
            await goRail('library')
            await ensureFlat()
            await settle(500)
            break
          case 'continue':
            await leaveReader()
            await goRail('continue')
            await settle(500)
            break
          case 'notes':
            await leaveReader()
            await goRail('notes')
            await settle(500)
            break
          case 'organize':
            await leaveReader()
            await goRail('organize')
            await settle(500)
            await run(`
              const tab = document.querySelector('[data-lp-organize-view="tags"], [data-testid="organize-view-tabs"] [data-tab="tags"]')
              if (tab) tab.click()
              return true
            `).catch(() => null)
            await settle(400)
            break
          case 'stats':
            await leaveReader()
            await goRail('stats')
            await settle(900)
            break
          case 'settings-appearance':
            await leaveReader()
            await goRail('settings')
            await waitFor(() => run(`return !!document.querySelector('[data-testid="settings-dock"]')`), 15000, '设置 dock')
            await openDock('appearance')
            await settle(900)
            break
          case 'settings-plugins':
            await leaveReader()
            await goRail('settings')
            await waitFor(() => run(`return !!document.querySelector('[data-testid="settings-dock"]')`), 15000, '设置 dock')
            await openDock('plugins')
            await settle(900)
            break
          case 'reader': {
            const { ready } = await openComic()
            if (!ready) {
              failed += 1
              console.log(`[shots2] FAIL ${label} 阅读器未打开`)
              continue
            }
            await settle(1200)
            break
          }
          default:
            throw new Error(`未知屏 ${screen}`)
        }
        await capture(`${label}-${screen}${suffix}`)
      }
    }

    const allScreens = [
      'library',
      'continue',
      'notes',
      'organize',
      'stats',
      'settings-appearance',
      'settings-plugins',
      'reader'
    ]

    for (const viewport of VIEWPORTS) {
      win.setContentSize(viewport.width, viewport.height)
      await sleep(1100)
      const actual = JSON.parse(await run(`return JSON.stringify({ w: innerWidth, h: innerHeight, tier: document.documentElement.dataset.lpTier })`))
      console.log(`[shots2] ${viewport.label} 目标 ${viewport.width}×${viewport.height} → 实际 ${actual.w}×${actual.h} tier=${actual.tier}`)
      if (Math.abs(actual.w - viewport.width) > 2) {
        failed += 1
        console.log(`[shots2] FAIL ${viewport.label} 宽度没到位（${actual.w} ≠ ${viewport.width}）`)
      }
      // Windows 在 150% 缩放下 `setContentSize` 会落到 ±1~2px 的舍入值（375 → 376），
      // 宽度允差 2px；档位按断点常量反推真值再比（1024 宽本来就落在 expanded，
      // 这不是失败，是「1024 平板横屏拿到桌面布局」这件事本身）。
      const expectedTier = viewport.width <= 639 ? 'compact' : viewport.width <= 1023 ? 'medium' : 'expanded'
      if (actual.tier !== expectedTier) {
        failed += 1
        console.log(`[shots2] FAIL ${viewport.label} 档位不对（${actual.tier} ≠ ${expectedTier}）`)
      }
      await setLocale('zh-Hans')
      await captureScreens(viewport.label, allScreens)
      // ja 版单独加 `-ja` 后缀，别覆盖 zh-Hans 的 48 张。
      await setLocale('ja')
      await captureScreens(viewport.label, JA_SCREENS, '-ja')
    }

    console.log(`[shots2] 完成：${shots} 张，失败 ${failed}`)
  } catch (error) {
    failed += 1
    console.error('[shots2] 脚本异常：', error)
  } finally {
    await sleep(300)
    app.exit(failed > 0 ? 1 : 0)
  }
})

