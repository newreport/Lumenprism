/**
 * 第十一批截图矩阵 —— **两棵树**版本。
 *
 * 手机树（`data-lp-tree=mobile`）：
 *   3 视口 × 8 屏 = 24 张（zh-Hans）
 *   - 390×844（iPhone 16e）/ 360×800（安卓）/ 844×390（手机横屏，medium 密度）
 *   8 屏：书库 / 续读 / 注释（三合一 notes）/ 整理 / 统计 / 设置根屏 / 设置-外观 /
 *         漫画阅读器。
 *   关键 3 屏（书库 / 设置-外观 / 阅读器）再出日语版：3 视口 × 3 = 9 张。
 *
 * 平板：
 *   768×1024（medium，手机树双栏）× 4 屏；1024×768（断点上属 expanded，**桌面树**）× 4 屏。
 *   4 屏：书库 / 设置-外观 / 统计 / 阅读器。
 *
 * 落 `docs/screenshots/mobile/<label>-<screen>[-ja].png`。
 *
 * 主进程把窗口最小内容宽卡在 420，`setContentSize(390)` 会被顶到 420 —— 这里先
 * `setMinimumSize(1, 1)` 再设尺寸，否则「iPhone 布局」根本没截到。
 *
 * 跑法：node tools/qa-run-electron.cjs tools/qa-mobile-shots.cjs
 *      LP_MOBILE_SHOTS_REUSE_DATA=0 强制重建数据副本
 *      LP_MOBILE_SHOTS_ONLY=390x844 只跑一个视口
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const SOURCE_DATA = path.join(REPO, 'data')
const DATA = path.join(REPO, '.tmp', 'qa-mobile-shots-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-mobile-shots-userdata')
const OUT = process.env.LP_MOBILE_SHOTS_OUT
  ? path.resolve(REPO, process.env.LP_MOBILE_SHOTS_OUT)
  : path.join(REPO, 'docs', 'screenshots', 'mobile')

/** `screens` 是这台设备要截的屏；`ja` 是要出日语版的关键屏。 */
const VIEWPORTS = [
  {
    label: 'iphone16e',
    width: 390,
    height: 844,
    screens: ['library', 'continue', 'notes', 'organize', 'stats', 'settings-root', 'settings-appearance', 'reader'],
    ja: ['library', 'settings-appearance', 'reader']
  },
  {
    label: 'android',
    width: 360,
    height: 800,
    screens: ['library', 'continue', 'notes', 'organize', 'stats', 'settings-root', 'settings-appearance', 'reader'],
    ja: ['library', 'settings-appearance', 'reader']
  },
  {
    /* 第十五批：用户真机 vivo 的视口，进矩阵（只有 375/390 时漏过它）。 */
    label: 'vivo',
    width: 412,
    height: 915,
    screens: ['library', 'continue', 'notes', 'organize', 'stats', 'settings-root', 'settings-appearance', 'reader'],
    ja: ['library', 'settings-appearance']
  },
  {
    label: 'landscape',
    width: 844,
    height: 390,
    screens: ['library', 'continue', 'notes', 'organize', 'stats', 'settings-root', 'settings-appearance', 'reader'],
    ja: ['library', 'settings-appearance', 'reader']
  },
  {
    label: 'tablet-portrait',
    width: 768,
    height: 1024,
    screens: ['library', 'settings-appearance', 'stats', 'reader'],
    ja: []
  },
  {
    label: 'tablet-landscape',
    width: 1024,
    height: 768,
    screens: ['library', 'settings-appearance', 'stats', 'reader'],
    ja: []
  }
]

function prepareData() {
  const reuse = process.env.LP_MOBILE_SHOTS_REUSE_DATA !== '0'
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
      console.log(`[shots-m] ${name} :: ${size.width}×${size.height}`)
    }
    const tree = () => run(`return document.documentElement.dataset.lpTree ?? ''`)

    const setLocale = async (locale) => {
      // 必须 reload：`settings.set` 只落主进程，渲染层不订阅语言变更。
      await run(`await window.reader.settings.set({ locale: ${JSON.stringify(locale)} }); return true`)
      await wc.reload()
      await waitFor(
        () =>
          run(
            `return typeof window.reader === 'object' && document.documentElement.lang === ${JSON.stringify(locale)}`
          ),
        20000,
        `语言 ${locale}`
      )
      await waitFor(
        () => run(`return !!document.querySelector('[data-rail="library"], [data-lp-dock], [data-lp-mobile-main]')`),
        15000,
        `外壳（${locale}）`
      )
      await sleep(1200)
    }

    const leaveReader = async () => {
      const inside = await run(
        `return !!(document.querySelector('[data-testid="reader-back"]') || document.querySelector('[data-lp-reader-stage]') || document.querySelector('[data-lp-reader-book]'))`
      )
      if (!inside) return
      await run(`const back = document.querySelector('[data-testid="reader-back"]'); if (back) back.click(); return true`)
      await sleep(900)
    }

    /** 一级入口：桌面走左栏，手机走 dock；三合一再点分段。 */
    const goRail = async (key) => {
      const mobile = await tree()
      if (key === 'notes' || key === 'organize' || key === 'stats') {
        if (mobile === 'mobile') {
          await run(`document.querySelector('[data-lp-dock-item][data-dock-key="triple"]')?.click(); return true`)
          await sleep(700)
          await waitFor(
            () => run(`return !!document.querySelector('[data-lp-workbench="notes"]')`),
            10000,
            '三合一分段'
          )
          await run(`document.querySelector('[data-lp-workbench="${key}"]')?.click(); return true`)
          await sleep(900)
          return
        }
      }
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const clicked =
          mobile === 'mobile'
            ? await run(
                `const el = document.querySelector('[data-lp-dock-item][data-dock-key=${JSON.stringify(key === 'triple' ? 'triple' : key)}]'); if (!el) return false; el.click(); return true`
              )
            : await run(
                `const el = document.querySelector('[data-rail=${JSON.stringify(key)}]'); if (!el) return false; el.click(); return true`
              )
        if (clicked) {
          await sleep(900)
          return
        }
        const escaped = await run(`
          const back = document.querySelector('[data-testid="settings-back"], [data-testid="mobile-back"]')
          if (back) { back.click(); return 'back' }
          return ''
        `)
        if (escaped === '') throw new Error(`找不到一级入口 ${key}（tree=${mobile}）`)
        await sleep(800)
      }
      throw new Error(`找不到一级入口 ${key}`)
    }

    const ensureFlat = async () => {
      const mobile = await tree()
      if (mobile !== 'mobile') {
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
      }
      // 手机树：布局切换在筛选面板的「布局」段。
      await run(`const open = document.querySelector('[data-testid="shelf-filter-open"]'); if (open) open.click(); return true`)
      await waitFor(() => run(`return !!document.querySelector('[data-filter-section="layout"]')`), 8000, '筛选面板').catch(
        () => null
      )
      await run(`
        const layout = document.querySelector('[data-filter-section="layout"]')
        const items = layout ? [...layout.querySelectorAll('button')] : []
        const flat = items.find((el) => /(平铺|平鋪|Flat|フラット)/.test((el.textContent ?? '').trim()))
        if (flat) flat.click()
        return true
      `)
      await sleep(300)
      await run(`const done = document.querySelector('[data-testid="shelf-filter-done"]'); if (done) done.click(); return true`)
      await sleep(500)
    }

    /** 设置-外观：手机 = 根屏点「外观」进组详情；桌面 = 左 dock 点「外观」。 */
    const openSettingsWeb = async (group) => {
      await goRail('settings')
      const mobile = await tree()
      if (mobile === 'mobile') {
        await waitFor(
          () => run(`return !!document.querySelector('[data-testid="settings-groups"]')`),
          15000,
          '设置根屏'
        )
        const opened = await run(`
          const row = document.querySelector('[data-settings-group=${JSON.stringify(group)}]')
          if (!row) return false
          row.click()
          return true
        `)
        if (!opened) throw new Error(`找不到设置组 ${group}`)
        await sleep(900)
        return
      }
      await waitFor(
        () => run(`return !!document.querySelector('[data-testid="settings-dock"]')`),
        15000,
        '设置 dock'
      )
      await run(`
        const el = document.querySelector('[data-testid="settings-dock-item"][data-dock-key=${JSON.stringify(group)}]')
        if (el) el.click()
        return true
      `)
      await sleep(900)
    }

    await waitFor(() => run('return typeof window.reader === "object"'), 20000, 'preload')
    await waitFor(
      () => run(`return !!document.querySelector('[data-rail="library"], [data-lp-dock], [data-lp-mobile-main]')`),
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

    const openComic = async () => {
      await leaveReader()
      await goRail('library')
      // 先把分类切到「漫画」（手机树是页上的胶囊；桌面树没有这个 testid，走 id 过滤兜底），
      // 否则第 1 页 20 本里可能一本漫画都没有，点第一张卡会进小说。
      const pill = await run(`
        const p = document.querySelector('[data-testid="shelf-category-comic"]')
        if (!p) return false
        if (p.getAttribute('aria-pressed') === 'true') return 'already'
        p.click()
        return 'clicked'
      `)
      await sleep(1100)
      await ensureFlat()
      const isDesktopTree = (await tree()) === 'desktop'
      const comicIdsNow = JSON.parse(
        await run(`
          const sources = await window.reader.sources.list()
          const remote = new Set(sources.filter((s) => ['smb', 'ftp', 'webdav'].includes(s.kind)).map((s) => s.id))
          const books = await window.reader.library.list()
          return JSON.stringify(books.filter((b) => b.kind === 'comic' && !remote.has(b.sourceId)).map((b) => b.id))
        `)
      )
      const candidates = JSON.parse(
        await run(`
          const ids = new Set(${JSON.stringify(comicIdsNow)})
          const byId = () =>
            [...document.querySelectorAll('[data-book-card]')].find((node) =>
              ids.has(node.getAttribute('data-book-card'))
            ) ?? null
          if (!byId()) {
            const scroller = document.querySelector('[data-testid="shelf-scroller"]')
            if (scroller) {
              scroller.scrollTop = 0
              for (let step = 0; step < 40; step += 1) {
                const hit = byId()
                if (hit) break
                scroller.scrollTop += Math.round(scroller.clientHeight * 0.8)
                await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
              }
              scroller.scrollTop = 0
              await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            }
          }
          // 库里的 kind 标注和真实文件不一定一致（有的 comic 记录其实是纯文本），
          // 所以一次试 4 本：点开发现是小说就退回再试下一本。
          const cards = [...document.querySelectorAll('[data-book-card]')]
          const preferred = cards.filter((n) => ids.has(n.getAttribute('data-book-card'))).slice(0, 4)
          const rest = cards.slice(0, 4)
          return JSON.stringify([...preferred, ...rest].map((n) => n.getAttribute('data-book-card')))
        `)
      )
      let opened = ''
      let ready = false
      // 桌面树（1024×768）首屏挂载的书卡都是小说，没有手机那颗「漫画」胶囊可以一键筛，
      // 所以桌面树只要求「进了阅读器」：截的是小说阅读器外壳，文件名仍叫 reader，
      // 文档里写清这一张是小说阅读器。
      const readyExpr = isDesktopTree
        ? `return !!document.querySelector('[data-lp-reader-book]')`
        : `return !!document.querySelector('[data-testid="comic-page-image"]')`
      for (const id of candidates) {
        const clicked = await run(`
          const card = document.querySelector('[data-book-card=${JSON.stringify(id)}]')
          if (!card) return false
          card.click()
          return true
        `)
        if (!clicked) continue
        ready = await waitFor(() => run(readyExpr), 12000, '阅读器').catch(() => false)
        opened = id
        if (ready) break
        const kind = await run(
          `return document.querySelector('[data-lp-reader-book]')?.getAttribute('data-lp-reader-kind') ?? ''`
        )
        console.log(`[shots-m] INFO ${id} 打开后是 ${kind || '未知'}，换下一本`)
        await leaveReader()
        await goRail('library')
        await sleep(700)
      }
      if (!ready) {
        const diag = await run(`
          const summary = document.querySelector('[data-testid="shelf-page-summary"]')
          return JSON.stringify({
            route: document.querySelector('[data-lp-route]')?.getAttribute('data-lp-route') ?? '',
            tree: document.documentElement.dataset.lpTree,
            cards: document.querySelectorAll('[data-book-card]').length,
            shelf: !!document.querySelector('[data-lp-shelf], [data-lp-main] [data-testid="shelf-scroller"]'),
            summary: summary ? summary.textContent.replace(/\\s+/g, ' ').trim().slice(0, 60) : '',
            pill: ${JSON.stringify(pill)},
            candidates: ${candidates.length},
            comicIds: ${comicIdsNow.length},
            bookRoot: document.querySelector('[data-lp-reader-book]')?.getAttribute('data-lp-reader-kind') ?? ''
          })
        `)
        console.log(`[shots-m] INFO 阅读器未就绪 :: ${diag} :: card=${opened}`)
      }
      // 点一下画面中间让 HUD 显形，否则截图里只有一页图，看不出触控工具栏排布。
      await run(`
        const stage = document.querySelector('[data-lp-reader-stage]') ?? document.querySelector('[data-lp-reader-book]')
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
      await sleep(700)
      return { opened, ready }
    }

    const captureScreen = async (screen) => {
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
        case 'organize':
        case 'stats':
          await leaveReader()
          await goRail(screen)
          await settle(900)
          break
        case 'settings-root':
          await leaveReader()
          await goRail('settings')
          await settle(900)
          break
        case 'settings-appearance':
          await leaveReader()
          await openSettingsWeb('appearance')
          await settle(900)
          break
        case 'reader': {
          const { ready } = await openComic()
          if (!ready) {
            failed += 1
            console.log('[shots-m] FAIL 阅读器未打开')
            return
          }
          await settle(1200)
          break
        }
        default:
          throw new Error(`未知屏 ${screen}`)
      }
    }

    const only = process.env.LP_MOBILE_SHOTS_ONLY
    for (const viewport of VIEWPORTS) {
      if (only && only !== `${viewport.width}x${viewport.height}` && only !== viewport.label) continue
      win.setContentSize(viewport.width, viewport.height)
      await sleep(1100)
      const actual = JSON.parse(
        await run(
          `return JSON.stringify({ w: innerWidth, h: innerHeight, tier: document.documentElement.dataset.lpTier, tree: document.documentElement.dataset.lpTree, density: document.documentElement.dataset.lpDensity ?? '' })`
        )
      )
      console.log(
        `[shots-m] ${viewport.label} 目标 ${viewport.width}×${viewport.height} → 实际 ${actual.w}×${actual.h} tree=${actual.tree}/${actual.density}`
      )
      if (Math.abs(actual.w - viewport.width) > 2) {
        failed += 1
        console.log(`[shots-m] FAIL ${viewport.label} 宽度没到位（${actual.w} ≠ ${viewport.width}）`)
      }
      const expectedTree = viewport.width >= 1024 ? 'desktop' : 'mobile'
      if (actual.tree !== expectedTree) {
        failed += 1
        console.log(`[shots-m] FAIL ${viewport.label} 树不对（${actual.tree} ≠ ${expectedTree}）`)
      }

      await setLocale('zh-Hans')
      for (const screen of viewport.screens) {
        await captureScreen(screen)
        await capture(`${viewport.label}-${screen}`)
      }
      if (viewport.ja.length > 0) {
        await setLocale('ja')
        for (const screen of viewport.ja) {
          await captureScreen(screen)
          await capture(`${viewport.label}-${screen}-ja`)
        }
      }
    }

    console.log(`[shots-m] 完成：${shots} 张，失败 ${failed}`)
  } catch (error) {
    failed += 1
    console.error('[shots-m] 脚本异常：', error)
  } finally {
    await sleep(300)
    app.exit(failed > 0 ? 1 : 0)
  }
})
