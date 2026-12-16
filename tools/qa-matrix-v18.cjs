/**
 * 第十八批：三棵界面树的多设备布局矩阵（layout + nesting + exclusivity + screenshots）。
 *
 * 视口：手机 4（390x606/390x844/360x800/412x915）× 15 屏
 *       平板 5（768x1024/820x1180/1024x768/1180x820/844x390）× 15 屏（按宽度断点 844x390 属 medium→tablet 横屏矮窗）
 *       桌面 3（1280x800/1440x900/1920x1080）× 7 关键屏
 * 语言：zh-Hans / zh-Hant / en / ja
 * 断言：三树互斥（[data-lp-tree] 只 html 1 个、当前树根存在、他树根为 0）、
 *       同一时刻只挂当前屏、可点×文字重叠、命中 elementFromPoint、横向溢出、tofu、
 *       原始 i18n key 泄漏、DOM 最大深度上限、多余 wrapper 上限、截断按钮文字。
 * 截图：docs/screenshots/v18-matrix/<tree>-<w>x<h>-<screen>-<locale>.png（LP_MATRIX_SHOTS=0 可关）
 *
 * 用法：
 *   node tools/qa-run-electron.cjs tools/qa-matrix-v18.cjs
 *   LP_MATRIX_TREE=tablet LP_MATRIX_VIEWPORT=820x1180 LP_MATRIX_LOCALES=zh-Hans node tools/qa-run-electron.cjs tools/qa-matrix-v18.cjs
 *   LP_MATRIX_SCREENS=library,settings LP_MATRIX_SHOTS=0 node tools/qa-run-electron.cjs tools/qa-matrix-v18.cjs
 * 退出码：有红 → 1。结果 .tmp/v18-matrix/report.json。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const SOURCE_DATA = path.join(REPO, 'data')
const DATA = path.join(REPO, '.tmp', 'v18-matrix-data')
const USERDATA = path.join(REPO, '.tmp', 'v18-matrix-userdata')
const OUT_DIR = path.join(REPO, '.tmp', 'v18-matrix')
const SHOT_DIR = path.join(REPO, process.env.LP_MATRIX_SHOT_DIR ?? 'docs/screenshots/v18-matrix')

const LOCALES = ['zh-Hans', 'zh-Hant', 'en', 'ja']
const SCREENS_TOUCH = [
  'library', 'continue', 'notes', 'organize', 'organize-checkup', 'organize-tags', 'organize-collections',
  'stats', 'stats-goals', 'stats-achievements', 'stats-records', 'settings', 'settings-about', 'comic-menu', 'novel-menu'
]
const SCREENS_DESKTOP = ['library', 'continue', 'notes', 'organize', 'stats', 'settings', 'reader']
const MATRIX = {
  mobile: {
    viewports: [
      { width: 390, height: 606 }, { width: 390, height: 844 }, { width: 360, height: 800 },
      { width: 412, height: 915 }
    ],
    screens: SCREENS_TOUCH
  },
  tablet: {
    viewports: [
      { width: 768, height: 1024 }, { width: 820, height: 1180 }, { width: 1024, height: 768 }, { width: 1180, height: 820 },
      { width: 844, height: 390 }
    ],
    screens: SCREENS_TOUCH
  },
  desktop: {
    viewports: [{ width: 1280, height: 800 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 }],
    screens: SCREENS_DESKTOP
  }
}
/* DOM 嵌套上限（实测定基线后登记；先宽后紧） */
const DEPTH_LIMIT = { mobile: 28, tablet: 28, desktop: 30 }
const WRAPPER_LIMIT = { mobile: 40, tablet: 40, desktop: 220 }

function pickList(name, fallback) {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  return raw.split(',').map((part) => part.trim()).filter(Boolean)
}

function prepareData() {
  const reuse = process.env.LP_MATRIX_REUSE_DATA !== '0'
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
fs.mkdirSync(OUT_DIR, { recursive: true })
if (process.env.LP_MATRIX_SHOTS !== '0') fs.mkdirSync(SHOT_DIR, { recursive: true })
app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = DATA

const entry = process.env.LP_MATRIX_APP_ENTRY
if (entry) require(path.resolve(REPO, entry))
else require('../apps/desktop/out/main/index.js')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    try {
      const value = await fn()
      if (value) return value
      last = value
    } catch (error) {
      last = error
    }
    await sleep(150)
  }
  throw new Error(`等待超时：${label}（last=${String(last)}）`)
}

/* ---------------------------------------------------------------- 页面内探针 */
function probeSource() {
  return `
  const CLICKABLE = 'button, [role="button"], a[href], input:not([type="hidden"]), select, textarea, [role="tab"], [role="slider"], [role="switch"]'
  const TEXTY = 'p, span, h1, h2, h3, h4, h5, h6, label, li, td, th, dt, dd, small, strong, em, time, figcaption'
  const SCROLL_OK = [
    '[data-testid="shelf-filter-chips"]', '[data-testid="shelf-category-chips"]', '[data-testid="shelf-pagination"]',
    '[data-testid="mobile-continue-tabs"]', '[data-testid="tablet-continue-tabs"]',
    '[data-testid="mobile-notes-tabs"]', '[data-testid="tablet-notes-tabs"]',
    '[data-testid="mobile-stats-tabs"]', '[data-testid="tablet-stats-tabs"]',
    '[data-testid="mobile-workbench-tabs"]', '[data-testid="tablet-rail"]',
    '[data-lp-reader-topbar] [data-lp-scroll-x]', '.lp-scroll-x', '.lp-hide-scrollbar',
    '[role="tablist"]', 'pre', 'code'
  ].join(',')
  const textOf = (el) => (el && el.textContent ? el.textContent : '').replace(/\\s+/g, ' ').trim()
  const normText = (v) => String(v ?? '').normalize('NFKC').toLowerCase().replace(/[\\s\\u3000·.,，。:：;；!！?？'"“”‘’()（）\\[\\]【】<>《》\\/\\\\|+＋-]/g, '')
  const vis = (el) => {
    if (!el || !el.isConnected) return false
    const st = getComputedStyle(el)
    if (st.display === 'none' || st.visibility === 'hidden' || st.visibility === 'collapse' || Number(st.opacity) < 0.05) return false
    const r = el.getBoundingClientRect()
    return r.width > 1 && r.height > 1
  }
  const pathOf = (el) => {
    const parts = []
    let node = el
    for (let i = 0; i < 4 && node && node.nodeType === 1; i += 1) {
      let part = node.tagName.toLowerCase()
      const testid = node.getAttribute && node.getAttribute('data-testid')
      if (testid) part += '[data-testid="' + testid + '"]'
      else if (node.className && typeof node.className === 'string') part += '.' + node.className.trim().split(/\\s+/).slice(0, 2).join('.')
      parts.unshift(part)
      node = node.parentElement
    }
    return parts.join(' > ')
  }
  const root = document.querySelector('.lp-v17-shell, .lp-t-shell, .lp-t20-shell') || document.querySelector('[data-lp-main], #root') ||document.body
  const out = {}
  out.tree = document.documentElement.dataset.lpTree || ''
  out.tier = document.documentElement.dataset.lpTier || ''
  out.density = document.documentElement.dataset.lpDensity || ''
  out.treeAttrCount = document.querySelectorAll('[data-lp-tree]').length
  out.roots = {
    desktop: document.querySelectorAll('[data-rail]').length,
    tablet: document.querySelectorAll('[data-testid="tablet-rail"], .lp-t-shell').length,
    mobile: document.querySelectorAll('[data-lp-dock], .lp-v17-shell').length
  }
  const screens = [...document.querySelectorAll('[data-lp-screen]')].filter(vis)
  out.screensMounted = [...new Set(screens.map((el) => el.getAttribute('data-lp-screen')))]
  out.screenLayers = screens.map((el) => String(el.className || '').slice(0, 60) + '|' + el.getAttribute('data-lp-screen'))
  out.nodes = document.querySelectorAll('*').length

  /* DOM 最大深度 + 多余 wrapper 计数 */
  let maxDepth = 0
  let deepestPath = ''
  let wrappers = 0
  const wrapperSamples = []
  const walk = (el, depth) => {
    if (depth > maxDepth) { maxDepth = depth; deepestPath = pathOf(el).slice(-120) }
    if (el.matches && el.matches('div, span, section, article, main, aside, nav')) {
      const hasId = el.id && el.id.length > 0
      const hasTestId = el.hasAttribute('data-testid') || el.hasAttribute('data-lp-screen') || el.hasAttribute('data-lp-screen-host') || el.hasAttribute('role')
      let ownText = ''
      let elementKids = 0
      for (const child of el.childNodes) {
        if (child.nodeType === 3) ownText += child.textContent || ''
        else if (child.nodeType === 1) elementKids += 1
      }
      const own = ownText.trim()
      const touchesSvg = el.querySelector && el.querySelector('svg, img, canvas, input, button') !== null
      if (!hasId && !hasTestId && own.length === 0 && elementKids <= 1 && !touchesSvg) {
        wrappers += 1
        if (wrapperSamples.length < 8) wrapperSamples.push(pathOf(el).slice(-100))
      }
    }
    for (const child of el.children) walk(child, depth + 1)
  }
  if (document.body) { walk(document.body, 1) }
  out.maxDepth = maxDepth
  out.deepestPath = deepestPath
  out.wrappers = wrappers
  out.wrapperSamples = wrapperSamples
  out.styleRules = (() => {
    let n = 0
    for (const sheet of [...document.styleSheets]) {
      try { n += sheet.cssRules ? sheet.cssRules.length : 0 } catch { /* cross-origin */ }
    }
    return n
  })()

  /* 溢出 / 重叠 / 命中 工具 */
  const clippedRect = (el) => {
    const r = el.getBoundingClientRect()
    let box = { l: r.left, t: r.top, r: r.right, b: r.bottom }
    let node = el.parentElement
    while (node && node !== document.documentElement && node !== document.body) {
      const st = getComputedStyle(node)
      const cx = /(hidden|auto|scroll|clip)/.test(st.overflowX)
      const cy = /(hidden|auto|scroll|clip)/.test(st.overflowY)
      if (cx || cy) {
        const nr = node.getBoundingClientRect()
        if (cx) { box.l = Math.max(box.l, nr.left); box.r = Math.min(box.r, nr.right) }
        if (cy) { box.t = Math.max(box.t, nr.top); box.b = Math.min(box.b, nr.bottom) }
      }
      node = node.parentElement
    }
    return box
  }
  const floating = (el) => {
    let node = el
    for (let i = 0; i < 6 && node && node !== document.body; i += 1) {
      const p = getComputedStyle(node).position
      if (p === 'fixed' || p === 'sticky') return true
      node = node.parentElement
    }
    return false
  }
  const opaqueOverlayOf = (el) => {
    let node = el.parentElement
    while (node && node !== document.body) {
      const st = getComputedStyle(node)
      if (st.position === 'absolute' || st.position === 'fixed') {
        const m = st.backgroundColor.match(/rgba?\\(([^)]+)\\)/)
        if (m) {
          const parts = m[1].split(',').map((v) => Number(v.trim()))
          const alpha = parts.length > 3 ? parts[3] : 1
          if (alpha >= 0.8) return node
        }
      }
      node = node.parentElement
    }
    return null
  }
  const area = (a, b) => {
    const w = Math.min(a.r, b.r) - Math.max(a.l, b.l)
    const h = Math.min(a.b, b.b) - Math.max(a.t, b.t)
    return w > 0 && h > 0 ? w * h : 0
  }

  /* 1. 横向溢出（与 qa-mobile-cards 同口径） */
  const overflow = []
  for (const el of document.querySelectorAll('*')) {
    if (!vis(el)) continue
    if (el.closest(SCROLL_OK)) continue
    let inHScroll = false
    for (let a = el.parentElement; a && a !== root.parentElement; a = a.parentElement) {
      const ox = getComputedStyle(a).overflowX
      if (ox === 'auto' || ox === 'scroll') { inHScroll = true; break }
    }
    if (inHScroll) continue
    const st = getComputedStyle(el)
    if (st.overflowX === 'auto' || st.overflowX === 'scroll') continue
    if (st.textOverflow === 'ellipsis' && /hidden|clip/.test(st.overflowX)) continue
    if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) {
      const er = el.getBoundingClientRect()
      if (er.left >= -0.5 && er.right <= window.innerWidth + 0.5) continue
      overflow.push({ sel: pathOf(el), sw: el.scrollWidth, cw: el.clientWidth, text: textOf(el).slice(0, 24) })
      if (overflow.length >= 10) break
    }
  }
  out.overflow = overflow
  out.overflowCount = overflow.length

  /* 2. 可点 × 文字重叠 + 命中 */
  const clickables = [...root.querySelectorAll(CLICKABLE)].filter(vis).filter((el) => !floating(el))
  const texts = [...root.querySelectorAll(TEXTY)].filter(vis)
  const overlaps = []
  const misses = []
  for (const c of clickables) {
    const cr = clippedRect(c)
    if (cr.r - cr.l <= 0 || cr.b - cr.t <= 0) continue
    const overlay = opaqueOverlayOf(c)
    for (const t of texts) {
      if (c.contains(t) || t.contains(c)) continue
      if (overlay && !overlay.contains(t)) continue
      const label = textOf(t)
      if (label.length === 0) continue
      const a = area(cr, clippedRect(t))
      if (a > 4) {
        overlaps.push({ click: pathOf(c), text: label.slice(0, 18), area: Math.round(a) })
        if (overlaps.length >= 12) break
      }
    }
    if (overlaps.length >= 12) break
  }
  out.overlaps = overlaps
  out.overlapCount = overlaps.length
  for (const c of clickables) {
    const cr = clippedRect(c)
    if (cr.r - cr.l <= 0 || cr.b - cr.t <= 0) continue
    const cx = (cr.l + cr.r) / 2
    const cy = (cr.t + cr.b) / 2
    if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) continue
    const stack = document.elementsFromPoint(cx, cy)
    const hitStack = stack.length > 0 ? stack : []
    const ok = hitStack.some((h) => c === h || c.contains(h) || h.contains(c))
    if (!ok) {
      misses.push({ sel: pathOf(c), label: textOf(c).slice(0, 16), top: hitStack[0] ? pathOf(hitStack[0]).slice(-60) : 'null' })
      if (misses.length >= 10) break
    }
  }
  out.misses = misses
  out.missCount = misses.length

  /* 3. tofu + 原始 key 泄漏 */
  const tofu = []
  for (const el of root.querySelectorAll('.lp-icon, [data-lp-icon]')) {
    if (!vis(el)) continue
    if (!el.querySelector('svg path, svg line, svg circle, svg rect, svg polyline, svg polygon, svg ellipse')) {
      tofu.push({ kind: 'icon-no-svg', sel: pathOf(el), text: textOf(el).slice(0, 16) })
    }
  }
  for (const el of root.querySelectorAll('*')) {
    if (!vis(el)) continue
    let own = ''
    for (const child of el.childNodes) if (child.nodeType === 3) own += child.textContent || ''
    const trimmed = own.trim()
    if (trimmed.length === 0 || trimmed.length > 3) continue
    if (/^[\\u25A1\\u25A2\\u25FB\\u25FC\\u25FD\\u25FE\\u25AF\\u2751\\u2752\\uFFFD\\u2610\\u2612]+$/.test(trimmed)) {
      tofu.push({ kind: 'box-char', sel: pathOf(el), text: trimmed })
    }
  }
  out.tofu = tofu.slice(0, 8)
  out.tofuCount = tofu.length
  const leaks = []
  for (const el of root.querySelectorAll('*')) {
    if (el.matches('input, textarea, select, script, style, pre, code')) continue
    if (el.closest('[data-testid="log-section"], [data-testid="log-view"], .log-view')) continue
    if (!vis(el)) continue
    let own = ''
    for (const child of el.childNodes) if (child.nodeType === 3) own += child.textContent || ''
    const t = own.trim()
    if (t.length < 4) continue
    if (/\\b(shell|shelf|settings|stats|organize|reader|common|novel|health|mobile|library|continue|notes)\\.[a-zA-Z][a-zA-Z0-9]+(\\.[a-zA-Z][a-zA-Z0-9]+)*\\b/.test(t)) {
      leaks.push({ sel: pathOf(el), text: t.slice(0, 40) })
      if (leaks.length >= 6) break
    }
  }
  out.leaks = leaks
  out.leakCount = leaks.length

  /* 4. 截断按钮文字 */
  const clippedText = []
  for (const btn of clickables) {
    let own = ''
    for (const child of btn.childNodes) if (child.nodeType === 3) own += child.textContent || ''
    const label = own.replace(/\\s+/g, ' ').trim()
    if (label.length === 0) continue
    if (btn.scrollWidth > btn.clientWidth + 1) {
      clippedText.push({ sel: pathOf(btn), text: label.slice(0, 20), sw: btn.scrollWidth, cw: btn.clientWidth })
    }
  }
  out.clippedText = clippedText.slice(0, 8)
  out.clippedTextCount = clippedText.length

  /* 5. 页头 / 目标记号 / 滚动高度 */
  const HEADERS = '.lp-v17-header, .lp-t-header, [data-lp-tablet-header], [data-lp-mobile-header], [data-testid="tablet-header"], [data-lp-reader-topbar], header'
  const visibleHeaders = [...root.querySelectorAll(HEADERS)].filter(vis)
  out.header = { present: visibleHeaders.length > 0, title: '' }
  for (const h of visibleHeaders) {
    const titleEl = h.querySelector('.lp-v17-header-title-text, .lp-t-header-title-text, .lp-t-header-title, [data-lp-header-title], [data-testid="mobile-title"], [data-testid="tablet-title"], h1')
    if (titleEl && vis(titleEl)) { out.header.title = textOf(titleEl).slice(0, 40); break }
  }
  out.markers = ['organize-landing-page', 'organize-health-page', 'organize-tags-page', 'organize-collections-page', 'notes-page', 'stats-page', 'stats-goals', 'stats-achievements', 'stats-records', 'settings-groups', 'settings-group-detail', 'settings-intro', 'library-scroller', 'continue-page', 'reader-stage']
    .filter((id) => !!document.querySelector('[data-testid="' + id + '"], [data-lp-reader-stage]'))
  out.libraryStillMounted = !!document.querySelector('[data-lp-screen="library"], [data-lp-screen-host^="library"], [data-testid="library-scroller"]')
  const main = document.querySelector('[data-lp-mobile-main], [data-lp-tablet-main], [data-lp-main], .lp-t-main') || root
  let scrollH = document.documentElement.scrollHeight
  for (const el of root.querySelectorAll('*')) {
    if (!vis(el)) continue
    const st = getComputedStyle(el)
    if (!/auto|scroll/.test(st.overflowY)) continue
    if (el.clientHeight < 120) continue
    let inner = false
    let anc = el.parentElement
    while (anc && anc !== root && anc !== document.body) {
      if (/auto|scroll/.test(getComputedStyle(anc).overflowY)) { inner = true; break }
      anc = anc.parentElement
    }
    if (!inner) scrollH = Math.max(scrollH, el.scrollHeight)
  }
  out.scrollHeight = scrollH
  out.mainWidthRatio = Math.round((main.getBoundingClientRect().width / innerWidth) * 100)
  return JSON.stringify(out)
  `
}

/* ---------------------------------------------------------------- 主流程 */
const wantTree = pickList('LP_MATRIX_TREE', ['mobile', 'tablet', 'desktop'])
const onlyViewport = process.env.LP_MATRIX_VIEWPORT ?? ''
const locales = pickList('LP_MATRIX_LOCALES', LOCALES)
const screenFilter = pickList('LP_MATRIX_SCREENS', [])
const wantShots = process.env.LP_MATRIX_SHOTS !== '0'
const shotDir = SHOT_DIR
const reportPath = path.join(REPO, process.env.LP_MATRIX_OUT ?? '.tmp/v18-matrix/report.json')

/* 断点续跑：同一最终构建上中途失败后，LP_MATRIX_RESUME=1 复用已通过组合（不重复导航/截图） */
const keptReport = (() => {
  if (process.env.LP_MATRIX_RESUME !== '1' || !fs.existsSync(reportPath)) return null
  try { return JSON.parse(fs.readFileSync(reportPath, 'utf8')) } catch { return null }
})()
const doneKeys = new Set((keptReport?.viewports ?? []).map((v) => `${v.tree}|${v.width}x${v.height}|${v.locale}|${v.screen}`))

app.whenReady().then(async () => {
  let failures = 0
  const report = keptReport
    ? {
        ...keptReport,
        switchChecks: [],
        totals: { combos: keptReport.totals?.combos ?? 0, checks: keptReport.totals?.checks ?? 0, failed: 0 }
      }
    : {
        startedAt: new Date().toISOString(),
        viewports: [],
        switchChecks: [],
        totals: { combos: 0, checks: 0, failed: 0 }
      }
  const fail = (view, locale, screen, msg) => {
    failures += 1
    report.totals.failed += 1
    console.log(`[mx] RED  ${view.tree} ${view.width}x${view.height} ${locale} ${screen} :: ${msg}`)
  }
  const check = (view, locale, screen, ok, name, detail) => {
    report.totals.checks += 1
    if (!ok) fail(view, locale, screen, `${name} :: ${detail ?? ''}`)
  }

  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 30000, '产品窗口')
    const wc = win.webContents
    if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false)
    win.setOpacity(0.02)
    win.setPosition(10, 10)
    win.setMinimumSize(1, 1)
    const run = (expr) => wc.executeJavaScript(`(async () => { ${expr} })()`, true)

    await waitFor(() => run('return typeof window.reader === "object"'), 20000, 'preload')
    await waitFor(() => run(`return !!document.querySelector('[data-rail="library"], [data-lp-dock], [data-testid="tablet-rail"]')`), 20000, '外壳')
    await sleep(1000)

    const setLocale = async (locale) => {
      await run(`await window.reader.settings.set({ locale: ${JSON.stringify(locale)} }); return true`)
      await wc.reload()
      await waitFor(() => run(`return typeof window.reader === "object" && document.documentElement.lang === ${JSON.stringify(locale)}`), 25000, `语言 ${locale}`)
      await waitFor(() => run(`return !!document.querySelector('[data-rail="library"], [data-lp-dock], [data-testid="tablet-rail"]')`), 20000, `外壳(${locale})`)
      await sleep(700)
    }
    const dbg = wc.debugger
    if (!dbg.isAttached()) dbg.attach('1.3')
    await dbg.sendCommand('Page.enable')
    const setViewport = async (viewport) => {
      /* 用 CDP 设备指标模拟视口：真实窗口会被本机屏幕尺寸夹紧，412x915 / 1180 高 / 1920 宽都不可靠 */
      await dbg.sendCommand('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: false,
        screenWidth: viewport.width,
        screenHeight: viewport.height
      })
      await waitFor(() => run(`return innerWidth === ${viewport.width} && innerHeight === ${viewport.height}`), 8000, `视口 ${viewport.width}x${viewport.height}`)
      await sleep(500)
    }
    const treeOf = () => run(`return document.documentElement.dataset.lpTree || ''`)

    /* 导航（按当前树） */
    const clickAny = (selectors, text) => run(`
      const sels = ${JSON.stringify(selectors)}
      for (const sel of sels) {
        const el = [...document.querySelectorAll(sel)].find((e) => {
          if (!e || e.getClientRects().length === 0) return false
          const r = e.getBoundingClientRect()
          return r.width > 1 && r.height > 1
        })
        if (el) { el.click(); return sel }
      }
      return ''
    `)
    const waitTree = async (tree, timeout = 15000) => {
      await waitFor(() => run(`return document.documentElement.dataset.lpTree === ${JSON.stringify(tree)} && !!document.querySelector('[data-rail="library"], [data-lp-dock], [data-testid="tablet-rail"]')`), timeout, `切到 ${tree} 树`)
      await sleep(700)
    }

    const exitReader = async () => {
      for (let i = 0; i < 3; i += 1) {
        const back = await clickAny(['[data-testid="reader-back"]', '[data-testid="novel-reader-back"]'])
        if (!back) break
        await sleep(900)
      }
    }
    const clickCardOfKind = (kind) => run(`
      const books = await window.reader.library.list()
      const sources = await window.reader.sources.list()
      const remote = new Set(sources.filter((s) => ['smb', 'ftp', 'webdav'].includes(s.kind)).map((s) => s.id))
      const byId = new Map(books.map((b) => [b.id, b]))
      const wraps = [...document.querySelectorAll('[data-card-id], [data-book-id], [data-book-card], [data-lp-book-card]')]
      const hit = wraps.find((w) => {
        const id = w.getAttribute('data-card-id') ?? w.getAttribute('data-book-id') ?? w.getAttribute('data-book-card') ?? w.getAttribute('data-lp-book-card')
        const b = id ? byId.get(id) : null
        return b && b.kind === ${JSON.stringify(kind)} && !remote.has(b.sourceId)
      })
      if (!hit) return ''
      const btn = hit.matches('button') ? hit : (hit.querySelector('button') ?? hit.firstElementChild ?? hit)
      btn.click()
      return 'card'
    `)
    const openKind = async (tree, kind) => {
      await exitReader()
      await clickAny(['[data-testid="tablet-rail-library"]', '[data-rail="library"]', '[data-lp-dock-item][data-dock-key="library"]'])
      await sleep(900)
      if (tree === 'desktop') {
        const flat = await run(`const b = document.querySelector('[data-view-mode="flat"]'); if (b) { b.click(); return true } return false`)
        if (flat) await sleep(900)
      }
      let clicked = await clickCardOfKind(kind)
      if (clicked !== 'card' && tree === 'desktop') {
        await clickAny(['[data-filter="kind"]'])
        await sleep(450)
        await clickAny([`[data-menu-action="${kind}"]`])
        await sleep(900)
        clicked = await clickCardOfKind(kind)
      }
      if (clicked !== 'card' && tree !== 'desktop') {
        await clickAny(['[data-testid="shelf-category-' + kind + '"]'])
        await sleep(900)
        clicked = await clickCardOfKind(kind)
      }
      if (clicked !== 'card') {
        const dbg = await run(`
          return JSON.stringify({
            cards: [...document.querySelectorAll('[data-book-card],[data-card-id],[data-book-id],[data-lp-book-card]')].slice(0, 3).map((e) => ({ tag: e.tagName, attrs: e.getAttributeNames().join(' ') })),
            views: [...document.querySelectorAll('[data-view-mode]')].map((e) => e.getAttribute('data-view-mode')),
            buttons: [...document.querySelectorAll('button')].slice(0, 12).map((b) => (b.textContent || '').trim().slice(0, 12)),
            folders: document.querySelectorAll('[data-testid="folder-card"]').length,
            shelfFormat: document.querySelector('[data-lp-shelf-format]')?.getAttribute('data-lp-shelf-format') ?? null
          })
        `)
        throw new Error('找不到 ' + kind + ' 卡片 dbg=' + dbg)
      }
      await waitFor(() => run(`return !!document.querySelector('[data-lp-reader-stage], [data-lp-reader-kind]')`), 20000, '阅读器打开')
      await sleep(1200)
      void tree
    }
    const openComicMenu = async (tree) => {
      await openKind(tree, 'comic')
      await run(`
        const stage = document.querySelector('[data-lp-reader-stage]')
        const r = stage.getBoundingClientRect()
        const x = r.left + r.width / 2
        const y = r.top + r.height / 2
        const el = document.elementFromPoint(x, y) ?? stage
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }))
        return true
      `)
      await sleep(900)
      const toggle = await clickAny(['[data-testid="reader-tool-sheet-toggle"]', '[data-testid="reader-drawer-toggle"]', '[data-testid="reader-compact-display"]'])
      if (!toggle) throw new Error('找不到漫画抽屉入口')
      await sleep(900)
    }
    const openNovelMenu = async (tree) => {
      await openKind(tree, 'novel')
      await run(`
        const stage = document.querySelector('[data-testid="novel-scroller"], [data-lp-reader-kind="novel"], [data-lp-reader-stage]')
        const r = stage.getBoundingClientRect()
        const x = r.left + r.width / 2
        const y = r.top + Math.max(80, r.height / 3)
        const el = document.elementFromPoint(x, y) ?? stage
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }))
        return true
      `)
      await sleep(900)
      const toggle = await clickAny(['[data-testid="novel-tool-sheet-toggle"]', '[data-testid="novel-drawer-toggle"]'])
      if (!toggle) throw new Error('找不到小说抽屉入口')
      await sleep(900)
    }
    const clickSubtab = async (testids, value) => run(`
      for (const tid of ${JSON.stringify(testids)}) {
        const root = document.querySelector('[data-testid="' + tid + '"]')
        if (!root) continue
        const btn = root.querySelector('[data-subtab-value="${value}"], [data-subtab="${value}"]')
        if (btn) { btn.click(); return tid }
      }
      return ''
    `)
    const clickAttr = async (selectors) => run(`
      for (const sel of ${JSON.stringify(selectors)}) {
        const el = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length > 0)
        if (el) { el.click(); return sel }
      }
      return ''
    `)

    const navigate = async (tree, screen) => {
      await exitReader()
      if (screen === 'comic-menu') { await openComicMenu(tree); return }
      if (screen === 'novel-menu') { await openNovelMenu(tree); return }
      if (screen === 'reader') {
        await openKind(tree, 'comic')
        return
      }
      if (tree === 'mobile') {
        const DOCK = { library: 'library', continue: 'continue', notes: 'triple', organize: 'triple', stats: 'triple', settings: 'settings' }
        const group = screen.startsWith('organize-') ? screen.slice('organize-'.length) : ''
        const key = screen.startsWith('organize') ? 'organize' : screen.startsWith('stats') ? 'stats' : screen.startsWith('settings') ? 'settings' : screen
        if (group) {
          await clickAny(['[data-testid="mobile-back"]'])
          await sleep(450)
        }
        await clickAny([`[data-lp-dock-item][data-dock-key="${DOCK[key] ?? key}"]`])
        await sleep(700)
        if (['notes', 'organize', 'stats'].includes(key)) {
          await clickAny([`[data-lp-workbench="${key}"]`])
          await sleep(600)
        }
        if (group) {
          const g = group === 'checkup' ? 'health' : group
          await clickAttr([`[data-organize-group="${g}"]`, `[data-testid="mobile-organize-${g}"]`, `[data-testid="organize-${g}"]`])
          await sleep(700)
        }
        if (key === 'stats' && screen !== 'stats') {
          await clickSubtab(['mobile-stats-tabs'], screen.slice('stats-'.length))
          await sleep(600)
        }
        if (screen === 'settings-about') {
          await clickAttr(['[data-settings-group="about"]'])
          await sleep(600)
        }
      } else if (tree === 'tablet') {
        const railKey = screen.startsWith('organize') ? 'organize' : screen.startsWith('stats') ? 'stats' : screen.startsWith('settings') ? 'settings' : screen
        const clicked = await clickAttr([`[data-testid="tablet-rail-${railKey}"]`, `[data-rail="${railKey}"]`])
        if (!clicked) throw new Error('找不到平板导轨 ' + railKey)
        await sleep(750)
        if (screen.startsWith('organize-')) {
          await clickAny(['[data-testid="mobile-back"]'])
          await sleep(450)
          const g = screen.slice('organize-'.length) === 'checkup' ? 'health' : screen.slice('organize-'.length)
          await clickAttr([`[data-testid="tablet-organize-${g}"]`, `[data-organize-group="${g}"]`, `[data-testid="organize-${g}"]`])
          await sleep(650)
        }
        if (screen.startsWith('stats-')) {
          await clickSubtab(['tablet-stats-tabs', 'mobile-stats-tabs'], screen.slice('stats-'.length))
          await sleep(600)
        }
        if (screen === 'notes') {
          await clickSubtab(['tablet-notes-tabs'], 'all')
          await sleep(400)
        }
        if (screen === 'settings-about') {
          await clickAttr(['[data-settings-group="about"]', '[data-settings-group-id="about"]', '[data-settings-group="appearance"]'])
          await sleep(600)
        }
      } else {
        const railKey = screen === 'reader' ? 'library' : screen
        const clicked = await clickAttr([`[data-rail="${railKey}"]`])
        if (!clicked) throw new Error('找不到桌面一级栏 ' + railKey)
        await sleep(800)
      }
    }

    const runGate = async (view, locale, screen) => {
      const raw = await run(probeSource())
      const probe = JSON.parse(raw)
      const tag = `${view.tree}-${view.width}x${view.height}`
      report.totals.combos += 1
      check(view, locale, screen, probe.tree === view.tree, '树命中正确', `html[data-lp-tree]=${probe.tree}`)
      check(view, locale, screen, probe.treeAttrCount === 1, '[data-lp-tree] 只 1 个', `count=${probe.treeAttrCount}`)
      const otherRoots = Object.entries(probe.roots).filter(([k, n]) => k !== view.tree && n > 0)
      check(view, locale, screen, otherRoots.length === 0, '他树根节点为 0', JSON.stringify(probe.roots))
      const rootOk = probe.roots[view.tree] > 0 || (view.tree === 'desktop' && ['reader', 'comic-menu', 'novel-menu'].includes(screen))
      check(view, locale, screen, rootOk, '当前树根存在', JSON.stringify(probe.roots))
      const screenKeyOk = view.tree === 'desktop'
        ? probe.screensMounted.length <= 1
        : probe.screensMounted.length === 1
      check(view, locale, screen, screenKeyOk, '同一时刻只挂当前屏', `mounted=${JSON.stringify(probe.screensMounted)}`)
      if (view.tree !== 'desktop') {
        const wantMarker = {
          organize: 'organize-landing-page',
          'organize-checkup': 'organize-health-page',
          'organize-tags': 'organize-tags-page',
          'organize-collections': 'organize-collections-page',
          'stats-goals': 'stats-goals',
          'stats-achievements': 'stats-achievements',
          'stats-records': 'stats-records'
        }[screen]
        if (wantMarker) check(view, locale, screen, probe.markers.includes(wantMarker), `子页命中 ${wantMarker}`, `markers=${JSON.stringify(probe.markers)}`)
      }
      if (!['comic-menu', 'novel-menu', 'reader'].includes(screen) && view.tree !== 'desktop') {
        check(view, locale, screen, probe.libraryStillMounted === false || screen === 'library', '旧屏已卸载（无书库残留）', `libraryStillMounted=${probe.libraryStillMounted}`)
      }
      check(view, locale, screen, probe.overlapCount === 0, '重叠 0', JSON.stringify(probe.overlaps.slice(0, 3)))
      check(view, locale, screen, probe.missCount === 0, '命中 0 漏', JSON.stringify(probe.misses.slice(0, 3)))
      check(view, locale, screen, probe.overflowCount === 0, '横向溢出 0', JSON.stringify(probe.overflow.slice(0, 3)))
      check(view, locale, screen, probe.tofuCount === 0, 'tofu 0', JSON.stringify(probe.tofu.slice(0, 3)))
      check(view, locale, screen, probe.leakCount === 0, 'i18n key 泄漏 0', JSON.stringify(probe.leaks.slice(0, 2)))
      check(view, locale, screen, probe.clippedTextCount === 0, '按钮文字不截断', JSON.stringify(probe.clippedText.slice(0, 2)))
      check(view, locale, screen, probe.maxDepth <= DEPTH_LIMIT[view.tree], `DOM 深度 ≤${DEPTH_LIMIT[view.tree]}`, `depth=${probe.maxDepth} deepest=${probe.deepestPath}`)
      check(view, locale, screen, probe.wrappers <= WRAPPER_LIMIT[view.tree], `多余 wrapper ≤${WRAPPER_LIMIT[view.tree]}`, `wrappers=${probe.wrappers} ${JSON.stringify(probe.wrapperSamples.slice(0, 2))}`)
      if (!['comic-menu', 'novel-menu', 'reader'].includes(screen)) {
        const nonEmpty = probe.nodes > 20 && probe.mainWidthRatio >= 55
        check(view, locale, screen, nonEmpty, '内容真实在主区', `nodes=${probe.nodes} width=${probe.mainWidthRatio}%`)
      }
      if (wantShots) {
        const name = `${tag}-${screen}-${locale}.png`
        try {
          const shot = await dbg.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: true })
          fs.writeFileSync(path.join(shotDir, name), Buffer.from(shot.data, 'base64'))
        } catch (error) {
          check(view, locale, screen, false, '截图', String(error))
        }
      }
      return probe
    }

    for (const tree of wantTree) {
      const cfg = MATRIX[tree]
      for (const viewport of cfg.viewports) {
        if (onlyViewport !== '' && onlyViewport !== `${viewport.width}x${viewport.height}`) continue
        const view = { tree, width: viewport.width, height: viewport.height }
        const allDone = locales.every((locale) => cfg.screens
          .filter((screen) => screenFilter.length === 0 || screenFilter.includes(screen))
          .every((screen) => doneKeys.has(`${tree}|${viewport.width}x${viewport.height}|${locale}|${screen}`)))
        if (allDone) continue
        await setViewport(viewport)
        /* 每个视口先重载，防止上一视口停在阅读器/浮层里导致切树等待超时 */
        await wc.reload()
        await waitFor(() => run(`return typeof window.reader === "object" && innerWidth === ${viewport.width} && innerHeight === ${viewport.height}`), 25000, `视口重载 ${viewport.width}x${viewport.height}`)
        await waitTree(tree)
        for (const locale of locales) {
          await setLocale(locale)
          for (const screen of cfg.screens) {
            if (screenFilter.length > 0 && !screenFilter.includes(screen)) continue
            if (doneKeys.has(`${tree}|${viewport.width}x${viewport.height}|${locale}|${screen}`)) continue
            try {
              await navigate(tree, screen)
              await sleep(450)
              const probe = await runGate(view, locale, screen)
              console.log(`[mx] ok   ${view.tree} ${view.width}x${view.height} ${locale} ${screen} :: nodes=${probe.nodes} depth=${probe.maxDepth} wrap=${probe.wrappers} rules=${probe.styleRules} mounted=${JSON.stringify(probe.screensMounted)}`)
              report.viewports.push({ tree: view.tree, width: view.width, height: view.height, locale, screen, nodes: probe.nodes, depth: probe.maxDepth, wrappers: probe.wrappers, rules: probe.styleRules, mounted: probe.screensMounted, scrollHeight: probe.scrollHeight, widthRatio: probe.mainWidthRatio })
            } catch (error) {
              report.totals.combos += 1
              fail(view, locale, screen, `导航/探针异常 :: ${error instanceof Error ? error.message : String(error)}`)
            }
          }
        }
      }
    }

    /* 三树互斥切换：desktop → tablet → mobile → desktop，旧树独有节点必须归零 */
    if (wantTree.length > 1 && onlyViewport === '' && screenFilter.length === 0) {
      const steps = [
        { from: 'desktop', w: 1440, h: 900, to: 'tablet', tw: 820, th: 1180, oldSel: '[data-rail]' },
        { from: 'tablet', w: 820, h: 1180, to: 'mobile', tw: 390, th: 844, oldSel: '[data-testid="tablet-rail"], .lp-t-shell' },
        { from: 'mobile', w: 390, h: 844, to: 'desktop', tw: 1280, th: 800, oldSel: '[data-lp-dock], .lp-v17-shell' }
      ]
      for (const step of steps) {
        if (!wantTree.includes(step.from) || !wantTree.includes(step.to)) continue
        await setViewport({ width: step.w, height: step.h })
        /* 上一屏可能停在阅读器全屏（桌面无 rail），先重载回书库再开始切树计时 */
        await wc.reload()
        await waitFor(() => run(`return typeof window.reader === "object" && innerWidth === ${step.w} && innerHeight === ${step.h}`), 25000, `切档重载 ${step.w}x${step.h}`)
        await waitTree(step.from)
        const t0 = Date.now()
        await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: step.tw, height: step.th, deviceScaleFactor: 1, mobile: false, screenWidth: step.tw, screenHeight: step.th })
        await waitTree(step.to)
        const ms = Date.now() - t0
        const probe = JSON.parse(await run(`
          return JSON.stringify({
            tree: document.documentElement.dataset.lpTree || '',
            treeAttrCount: document.querySelectorAll('[data-lp-tree]').length,
            old: document.querySelectorAll(${JSON.stringify(step.oldSel)}).length,
            nodes: document.querySelectorAll('*').length,
            mounted: [...new Set([...document.querySelectorAll('[data-lp-screen]')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 }).map((el) => el.getAttribute('data-lp-screen')))]
          })
        `))
        const ok = probe.tree === step.to && probe.treeAttrCount === 1 && probe.old === 0
        report.switchChecks.push({ ...step, ms, ...probe, ok })
        check({ tree: step.to, width: step.tw, height: step.th }, '-', 'switch', ok, '切档卸载旧树', JSON.stringify(probe))
        console.log(`[mx] ${ok ? 'ok  ' : 'RED '} switch ${step.from}->${step.to} :: ${ms}ms old=${probe.old} nodes=${probe.nodes} mounted=${JSON.stringify(probe.mounted)}`)
      }
    }
  } catch (error) {
    console.error('[mx] 致命错误:', error)
    failures += 1
    report.totals.failed += 1
  }

  report.finishedAt = new Date().toISOString()
  report.failures = failures
  fs.mkdirSync(path.dirname(reportPath), { recursive: true })
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2))
  console.log(`[mx] 完成：组合 ${report.totals.combos}，断言 ${report.totals.checks}，失败 ${report.totals.failed}，报告 ${reportPath}`)
  app.exit(failures > 0 ? 1 : 0)
})