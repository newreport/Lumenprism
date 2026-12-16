/**
 * 三档断点截图矩阵（390×844 / 768×1024 / 1440×900）。
 *
 * 每档 8 张：书库（平铺）/ 设置-外观 / 设置-插件 / 续读 / 笔记 / 整理-标签 / 统计 / 阅读器（漫画）。
 * 共 24 张，落 `docs/screenshots/responsive/<tier>-<screen>.png`。
 *
 * 窗口用离屏 + 透明度 0.02 + 关掉后台节流（同 qa-theme-matrix 的原因：
 * 不可见窗口的合成器会节流，截图会落后一帧）。
 *
 * 跑法：node tools/qa-run-electron.cjs tools/qa-responsive-shots.cjs
 *      LP_SHOTS_REUSE_DATA=0 强制重建数据副本
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const SOURCE_DATA = path.join(REPO, 'data')
const DATA = path.join(REPO, '.tmp', 'qa-responsive-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-responsive-userdata')
const OUT = path.join(REPO, 'docs', 'screenshots', 'responsive')

const VIEWPORTS = [
  { tier: 'compact', width: 390, height: 844 },
  { tier: 'medium', width: 768, height: 1024 },
  { tier: 'expanded', width: 1440, height: 900 }
]

function prepareData() {
  const reuse = process.env.LP_SHOTS_REUSE_DATA !== '0'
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

    const run = (expr) => wc.executeJavaScript(`(async () => { ${expr} })()`, true)
    const settle = async (ms = 320) => {
      await run(`
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))
        return true
      `).catch(() => null)
      await sleep(ms)
    }
    const capture = async (name) => {
      const image = await wc.capturePage()
      const file = path.join(OUT, `${name}.png`)
      fs.writeFileSync(file, image.toPNG())
      shots += 1
      console.log(`[shots] ${name} :: ${image.getSize().width}×${image.getSize().height}`)
    }
    const goRail = async (key) => {
      const clicked = await run(`
        const el = document.querySelector('[data-rail=${JSON.stringify(key)}]')
        if (!el) return false
        el.click()
        return true
      `)
      if (!clicked) throw new Error(`找不到一级入口 ${key}`)
      await sleep(900)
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

    await waitFor(() => run('return typeof window.reader === "object"'), 20000, 'preload')
    await waitFor(() => run(`return !!document.querySelector('[data-rail="library"]')`), 20000, '外壳')
    await sleep(1200)

    // 漫画 id 只取本地源（QA 副本没有远程凭据）
    const comicIds = JSON.parse(
      await run(`
        const sources = await window.reader.sources.list()
        const remote = new Set(sources.filter((s) => ['smb', 'ftp', 'webdav'].includes(s.kind)).map((s) => s.id))
        const books = await window.reader.library.list()
        return JSON.stringify(books.filter((b) => b.kind === 'comic' && !remote.has(b.sourceId)).map((b) => b.id))
      `)
    )

    const ensureFlat = async () => {
      const direct = await run(`
        const flat = document.querySelector('[data-testid="library-view-switch"] [data-layout="flat"]')
        if (!flat) return false
        flat.click()
        return true
      `)
      if (direct) return
      await run(`
        const more = document.querySelector('[data-lp-header-more]')
        if (more) more.click()
        return true
      `)
      await sleep(500)
      await run(`
        const flat = document.querySelector('[data-layout="flat"]')
        if (flat) flat.click()
        return true
      `)
      await sleep(500)
      // 选完格式把「⋯」收起来，截图里不压着书架（keydown 必须派发到 document 才能被 useDismissable 收到）
      await run(`
        const target = document.activeElement ?? document.body
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        return true
      `)
      await sleep(400)
    }

    /** 类型切到「漫画」：点筛选条的「类型」胶囊，再点菜单里的漫画项（三档同一入口）。 */
    const setComicKind = async () => {
      const opened = await run(`
        const chip = document.querySelector('[data-filter="kind"]')
        if (!chip) return false
        chip.click()
        return true
      `)
      if (!opened) return 'no-chip'
      await sleep(500)
      const picked = await run(`
        const items = [...document.querySelectorAll('[role="menuitem"]')]
        const target = items.find((el) => /^漫画/.test((el.textContent ?? '').trim()) && !el.hasAttribute('disabled'))
        if (!target) return false
        target.click()
        return true
      `)
      await sleep(900)
      return picked ? 'ok' : 'no-item'
    }

    const leaveReader = async () => {
      const inside = await run(`return !!document.querySelector('[data-lp-reader-stage]')`)
      if (!inside) return
      await run(`
        const back = document.querySelector('[data-testid="reader-back"]')
        if (back) back.click()
        return true
      `)
      await sleep(900)
    }

    const openComic = async () => {
      await leaveReader()
      await goRail('library')
      console.log(`[shots] 类型 → 漫画：${await setComicKind()}`)
      await ensureFlat()
      const opened = await run(`
        const ids = new Set(${JSON.stringify(comicIds)})
        const cards = [...document.querySelectorAll('[data-book-card]')]
        const card = cards.find((node) => ids.has(node.getAttribute('data-book-card'))) ?? cards[0]
        if (!card) return ''
        card.click()
        return card.getAttribute('data-book-card')
      `)
      const ready = await waitFor(
        () => run(`return !!document.querySelector('[data-testid="comic-page-image"]')`),
        30000,
        '漫画阅读器'
      ).catch(() => false)
      return { opened, ready }
    }

    for (const viewport of VIEWPORTS) {
      win.setContentSize(viewport.width, viewport.height)
      await sleep(1200)
      const tier = await run(`return document.documentElement.dataset.lpTier ?? ''`)
      console.log(`[shots] ${viewport.tier} ${viewport.width}×${viewport.height} → lpTier=${tier}`)
      if (tier !== viewport.tier) failed += 1

      // 1. 书库（平铺）
      await goRail('library')
      await ensureFlat()
      await settle(500)
      await capture(`${viewport.tier}-library`)

      // 2. 续读
      await goRail('continue')
      await settle(500)
      await capture(`${viewport.tier}-continue`)

      // 3. 笔记
      await goRail('notes')
      await settle(500)
      await capture(`${viewport.tier}-notes`)

      // 4. 整理（标签）
      await goRail('organize')
      await settle(600)
      await run(`
        const tab = document.querySelector('[data-lp-organize-view="tags"], [data-testid="organize-view-tabs"] [data-tab="tags"]')
        if (tab) tab.click()
        return true
      `).catch(() => null)
      await settle(500)
      await capture(`${viewport.tier}-organize`)

      // 5. 统计
      await goRail('stats')
      await settle(900)
      await capture(`${viewport.tier}-stats`)

      // 6/7. 设置：外观 / 插件
      await goRail('settings')
      await waitFor(
        () => run(`return !!document.querySelector('[data-testid="settings-dock"]')`),
        15000,
        '设置 dock'
      )
      await openDock('appearance')
      await settle(900)
      await capture(`${viewport.tier}-settings-appearance`)
      await openDock('plugins')
      await settle(900)
      await capture(`${viewport.tier}-settings-plugins`)

      // 8. 阅读器（漫画）
      const { opened, ready } = await openComic()
      if (!ready) {
        failed += 1
        console.log(`[shots] FAIL ${viewport.tier} 阅读器未打开 :: ${opened || 'no-card'}`)
      } else {
        await settle(1400)
        await capture(`${viewport.tier}-reader`)
        await run(`
          const back = document.querySelector('[data-testid="reader-back"]')
          if (back) back.click()
          return true
        `)
        await sleep(800)
      }
    }

    console.log(`[shots] 完成：${shots} 张，失败 ${failed}`)
  } catch (error) {
    failed += 1
    console.error('[shots] 脚本异常：', error)
  } finally {
    await sleep(300)
    app.exit(failed > 0 ? 1 : 0)
  }
})
