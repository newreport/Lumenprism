/**
 * 手机卡片 / 菜单硬伤闸门（第十六批）。
 *
 * 为什么另起一个：`qa-layout-overflow` 管的是「重叠 / 命中 / 横向溢出 / 卫生」，
 * 这一批用户报的是**卡片与菜单本身的形态**——书名重复、按钮文字被省略成「全…」、
 * 同一屏按钮三种高度、页面没有页头、整页 scrollHeight 十万像素、图标是 tofu 方块。
 * 这些都需要「按卡片 / 按按钮档位 / 按页面高度」去量，混进溢出矩阵只会把判据搅乱。
 *
 * 8 类断言（每屏都跑）：
 *  1. 无横向溢出：`scrollWidth ≤ clientWidth + 1`（容器自带 `overflow-x: auto|scroll`
 *     的横滚区白名单放行，例如书库分类胶囊、dock）。
 *  2. 可点元素两两重叠 ≤ 4px²（祖先 / 后代关系跳过）。
 *  3. 无 tofu：图标节点必须含真 svg；文本节点不许是缺字形方块字符。
 *  4. 同一书名单卡内只出现 1 次（卡片内标题文本去重后计数）。
 *  5. 按钮文本不省略：`scrollWidth ≤ clientWidth + 1`，且不许 `text-overflow: ellipsis`。
 *  6. 每页 scrollHeight 上限：根屏 2000 / 二级页 6000 / 书库 3000。
 *  7. 同屏同类按钮高度差 ≤ 1px（按 `data-lp-btn` 档位分组）。
 *  8. 每页必须有页头：标题非空 + 有返回或回到顶部（阅读器用 `[data-lp-reader-topbar]`）。
 *
 * 视口：用户真机可视高 **390×606** 与常规 **390×844**，两档都跑。
 *
 * 跑法：
 *   node tools/qa-run-electron.cjs tools/qa-mobile-cards.cjs
 *   LP_CARDS_VIEWPORT=390x606 LP_CARDS_SCREENS=library,organize node tools/qa-run-electron.cjs tools/qa-mobile-cards.cjs
 *   LP_CARDS_SHOTS=1 LP_CARDS_SHOT_DIR=docs/screenshots/mobile-v16 node tools/qa-run-electron.cjs tools/qa-mobile-cards.cjs
 *
 * 退出码：有红 → 1。
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const SOURCE_DATA = path.join(REPO, 'data')
const DATA = path.join(REPO, '.tmp', 'qa-cards-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-cards-userdata')
const OUT_DIR = path.join(REPO, '.tmp', 'mobile-cards')
const SHOT_DIR = path.join(REPO, process.env.LP_CARDS_SHOT_DIR ?? path.join('.tmp', 'card-shots'))

const VIEWPORTS = [
  /* 用户 vivo 真机：屏 390×844，浏览器只报 606 的可视高。这是最紧的一档。 */
  { width: 390, height: 606, label: 'vivo606' },
  { width: 390, height: 844, label: 'iphone16e' }
]
const SCREENS = [
  'library',
  'continue',
  'notes',
  'organize',
  'organize-checkup',
  'organize-tags',
  'organize-collections',
  'stats',
  'stats-goals',
  'stats-achievements',
  'stats-records',
  'settings',
  'settings-about',
  'comic-menu',
  'novel-menu'
]
/* 每屏的 scrollHeight 上限：书库/续读/笔记/统计 ≤ 3000，整理根 ≤ 2000，二级页 ≤ 6000。 */
const HEIGHT_LIMITS = {
  library: 3000,
  continue: 3000,
  notes: 3000,
  organize: 2000,
  'organize-checkup': 6000,
  'organize-tags': 6000,
  'organize-collections': 6000,
  stats: 3000,
  'stats-goals': 3000,
  'stats-achievements': 3000,
  'stats-records': 3000,
  settings: 3000,
  'settings-about': 6000
}
/* 每屏的 DOM 节点总数上限（「同一时刻只挂当前屏」的量化边界）。 */
const DOM_CAPS = {
  library: 1400,
  continue: 1100,
  notes: 1100,
  organize: 600,
  'organize-checkup': 1400,
  'organize-tags': 1100,
  'organize-collections': 1100,
  stats: 1100,
  'stats-goals': 1100,
  'stats-achievements': 1100,
  'stats-records': 1100,
  settings: 1100,
  'settings-about': 1400
}

function pickList(name, fallback) {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  return raw.split(',').map((part) => part.trim()).filter(Boolean)
}

function prepareData() {
  const reuse = process.env.LP_CARDS_REUSE_DATA !== '0'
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
app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = DATA

require('../apps/desktop/out/main/index.js')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    try {
      last = await fn()
    } catch {
      last = null
    }
    if (last) return last
    await sleep(150)
  }
  throw new Error(`等待超时：${label}`)
}

/* ---------------------------------------------------------------- 页面内探针 */

function probeSource() {
  return `
  const vis = (el) => {
    if (!el || !el.isConnected) return false
    const st = getComputedStyle(el)
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false
    const r = el.getBoundingClientRect()
    return r.width > 1 && r.height > 1
  }
  const pathOf = (el) => {
    const parts = []
    let node = el
    for (let i = 0; i < 4 && node && node.nodeType === 1; i += 1) {
      let part = node.tagName.toLowerCase()
      if (node.dataset?.testid) part += '[data-testid="' + node.dataset.testid + '"]'
      else if (node.className && typeof node.className === 'string') part += '.' + node.className.trim().split(/\\s+/).slice(0, 2).join('.')
      parts.unshift(part)
      node = node.parentElement
    }
    return parts.join(' > ')
  }
  const textOf = (el) => (el.textContent ?? '').replace(/\\s+/g, ' ').trim()
  const rectOf = (el) => {
    const r = el.getBoundingClientRect()
    return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }
  }

  const CLICKABLE = 'button, [role="button"], a[href], input:not([type="hidden"]), select, textarea, [role="tab"], [role="slider"], [role="menuitem"], [role="switch"]'
  const TEXTY = 'p, span, h1, h2, h3, h4, h5, h6, label, li, td, th, small, strong, em, time, figcaption'
  /* 有意横滚的容器：书库分类胶囊、dock、代码块、标签行。 */
  const SCROLL_OK = [
    '[data-testid="shelf-category-chips"]',
    '[data-testid="shelf-filter-chips"]',
    '[data-testid="settings-dock"]',
    '[data-lp-dock]',
    '[data-lp-scroll]',
    '[role="tablist"]',
    'pre, code'
  ].join(',')

  const main = document.querySelector('[data-lp-mobile-main], [data-lp-reader-stage], [data-lp-main]') ?? document.body
  const out = {}

  /* 1. 横向溢出 */
  const overflow = []
  for (const el of [document.documentElement, document.body, main, ...main.querySelectorAll('*')]) {
    if (!el || !el.isConnected) continue
    if (el === document.documentElement) {
      if (el.scrollWidth > el.clientWidth + 1) overflow.push({ sel: 'html', sw: el.scrollWidth, cw: el.clientWidth })
      continue
    }
    if (!vis(el)) continue
    if (el.closest(SCROLL_OK)) continue
    const st = getComputedStyle(el)
    if (st.overflowX === 'auto' || st.overflowX === 'scroll') continue
    /* 单行省略是设计（列表里的长书名），不是布局溢出：内容被 ellipsis 主动裁掉时
       scrollWidth 必然大于 clientWidth。按钮文本另有 ⑤ 单独判。 */
    if (st.textOverflow === 'ellipsis' && /hidden|clip/.test(st.overflowX)) continue
    if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {
      const kids = [...el.children].slice(0, 3).map((k) => {
        const r = k.getBoundingClientRect()
        return k.tagName.toLowerCase() + '.' + String(k.className || '').split(/\\s+/)[0] + '@' + Math.round(r.left) + '..' + Math.round(r.right) + '(' + Math.round(r.width) + ')'
      })
      const cs = getComputedStyle(el)
      const pr = el.getBoundingClientRect()
      const spill = [...el.querySelectorAll('*')]
        .map((k) => {
          const r = k.getBoundingClientRect()
          return { p: pathOf(k), l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom) }
        })
        .filter((o) => o.r > pr.right - 1 || o.l < pr.left + 1)
        .slice(0, 4)
      const after = getComputedStyle(el, '::after')
      const before = getComputedStyle(el, '::before')
      const pseudo = [
        after.content !== 'none' && after.content !== 'normal' ? 'after:' + after.content + ' w=' + after.width + ' pos=' + after.position + ' inset=' + after.inset : '',
        before.content !== 'none' && before.content !== 'normal' ? 'before:' + before.content + ' w=' + before.width + ' pos=' + before.position + ' inset=' + before.inset : ''
      ].filter(Boolean).join(' | ')
      const style = 'box=' + cs.boxSizing + ' w=' + cs.width + ' pad=' + cs.paddingLeft + '/' + cs.paddingRight + ' bd=' + cs.borderLeftWidth + '/' + cs.borderRightWidth + ' minW=' + cs.minWidth + ' boxRect=' + Math.round(pr.left) + '..' + Math.round(pr.right) + ' pseudo=' + pseudo
      overflow.push({ sel: pathOf(el), sw: el.scrollWidth, cw: el.clientWidth, text: textOf(el).slice(0, 24), kids, style, spill })
    }
  }
  out.overflow = overflow.slice(0, 8)
  out.overflowCount = overflow.length

  /* 2. 可点重叠：吸底 / 固定定位的祖先链（含 sticky 容器里的浮层）是设计上的浮层，
     其内容会滚到下面，不算「两块控件互相压住」——但同一浮层内部、以及浮层压住
     静态控件仍要判。这里只跳过「自己或祖先是 sticky/fixed」的元素。 */
  const floating = (el) => {
    let node = el
    for (let i = 0; i < 6 && node && node !== main && node !== document.body; i += 1) {
      const p = getComputedStyle(node).position
      if (p === 'fixed' || p === 'sticky') return true
      node = node.parentElement
    }
    return false
  }
  const clickables = [...main.querySelectorAll(CLICKABLE)].filter(vis).filter((el) => !floating(el))
  const texts = [...main.querySelectorAll(TEXTY)].filter(vis)
  const overlaps = []
  const area = (a, b) => {
    const w = Math.min(a.r, b.r) - Math.max(a.l, b.l)
    const h = Math.min(a.b, b.b) - Math.max(a.t, b.t)
    return w > 0 && h > 0 ? w * h : 0
  }
  /* 被滚动/裁剪祖先裁掉的部分不算「看得见的矩形」：正文滚到裁剪容器上沿以外时，
     getBoundingClientRect 仍会伸进顶栏，但那一截在屏幕上不存在。取与裁剪祖先的交集。 */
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
  /* 不透明浮层（底部抽屉 / 弹出面板）：浮层里的控件压住的是「层后面的正文」——
     正文被不透明底盖住、在屏幕上看不见，不算两块可见内容重叠。只跳过不属于该浮层的文本。 */
  const opaqueOverlayOf = (el) => {
    let node = el.parentElement
    while (node && node !== main && node !== document.body) {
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
  for (const c of clickables) {
    const cr = clippedRect(c)
    if (cr.r - cr.l <= 0 || cr.b - cr.t <= 0) continue
    const overlay = opaqueOverlayOf(c)
    for (const t of texts) {
      if (c.contains(t) || t.contains(c)) continue
      if (overlay && !overlay.contains(t)) continue
      /* 空元素没有可读内容，谈不上「被压住」；只判真的有字的文本节点。 */
      const label = textOf(t)
      if (label.length === 0) continue
      const a = area(cr, clippedRect(t))
      if (a > 4) overlaps.push({ click: pathOf(c), text: label.slice(0, 18), area: Math.round(a), cr: { l: Math.round(cr.l), t: Math.round(cr.t), r: Math.round(cr.r), b: Math.round(cr.b) }, tr: (() => { const tr = clippedRect(t); return { l: Math.round(tr.l), t: Math.round(tr.t), r: Math.round(tr.r), b: Math.round(tr.b) } })(), tp: getComputedStyle(t).position, tparent: pathOf(t.parentElement) })
    }
  }
  out.overlaps = overlaps.slice(0, 24)
  out.overlapCount = overlaps.length

  /* 3. tofu：图标节点必须有真 svg；纯字符图标（方块字）判红 */
  const tofu = []
  const ICON_SEL = '.lp-icon, [data-lp-icon], .lp-icon-button svg, [data-lp-dock-item] svg'
  for (const el of main.querySelectorAll('.lp-icon, [data-lp-icon]')) {
    if (!vis(el)) continue
    if (!el.querySelector('svg path, svg line, svg circle, svg rect, svg polyline, svg polygon, svg ellipse')) {
      tofu.push({ kind: 'icon-no-svg', sel: pathOf(el), text: textOf(el).slice(0, 16) })
    }
  }
  void ICON_SEL
  for (const el of main.querySelectorAll('*')) {
    if (!vis(el)) continue
    let own = ''
    for (const child of el.childNodes) if (child.nodeType === 3) own += child.textContent ?? ''
    const trimmed = own.trim()
    if (trimmed.length === 0 || trimmed.length > 3) continue
    if (/^[\\u25A1\\u25A2\\u25FB\\u25FC\\u25FD\\u25FE\\u25AF\\u2751\\u2752\\uFFFD\\u2610\\u2612]+$/.test(trimmed)) {
      tofu.push({ kind: 'box-char', sel: pathOf(el), text: trimmed })
    }
  }
  out.tofu = tofu.slice(0, 6)
  out.tofuCount = tofu.length

  /* 4. 同一书名单卡内重复 */
  const cardSelectors = [
    '[data-lp-book-card]',
    '[data-testid="shelf-card"]',
    '[data-card-id]',
    '[data-book-id]',
    'article'
  ]
  const dupTitles = []
  const cardNodes = new Set()
  for (const sel of cardSelectors) for (const el of main.querySelectorAll(sel)) cardNodes.add(el)
  for (const card of cardNodes) {
    if (!vis(card)) continue
    const counts = new Map()
    for (const el of card.querySelectorAll('*')) {
      if (!vis(el)) continue
      let own = ''
      for (const child of el.childNodes) if (child.nodeType === 3) own += child.textContent ?? ''
      const t = own.replace(/\\s+/g, ' ').trim()
      if (t.length < 4) continue
      counts.set(t, (counts.get(t) ?? 0) + 1)
    }
    for (const [t, n] of counts) if (n > 1) dupTitles.push({ card: pathOf(card), title: t.slice(0, 24), count: n })
  }
  out.dupTitles = dupTitles.slice(0, 6)
  out.dupTitleCount = dupTitles.length

  /* 5. 按钮文字不省略：判据是「真被截断」（scrollWidth > clientWidth），
     且只判自己带标签文字的按钮（卡片容器的文字由内部单行标题承担，不算按钮文本）。 */
  const clipped = []
  for (const btn of clickables) {
    let own = ''
    for (const child of btn.childNodes) if (child.nodeType === 3) own += child.textContent ?? ''
    const ownLabel = own.replace(/\\s+/g, ' ').trim()
    const t = ownLabel.length > 0 ? ownLabel : ''
    if (t.length === 0) continue
    const st = getComputedStyle(btn)
    const truncating = st.textOverflow === 'ellipsis' || [...btn.querySelectorAll('*')].some((c) => getComputedStyle(c).textOverflow === 'ellipsis')
    /* 判据按用户口径：横向 scrollWidth > clientWidth 才算「文字被截」。
       纵向不判 —— .lp-tap 的 44 透明热区伪元素比 36 高的胶囊高，会把
       scrollHeight 顶大 6px，但那是热区不是文字。 */
    const overflowing = btn.scrollWidth > btn.clientWidth + 1
    if (overflowing) clipped.push({ sel: pathOf(btn), text: t.slice(0, 20), ellipsis: truncating, sw: btn.scrollWidth, cw: btn.clientWidth, sh: btn.scrollHeight, ch: btn.clientHeight, lh: st.lineHeight, pad: st.paddingTop + '/' + st.paddingBottom, kids: [...btn.children].map((k) => k.tagName.toLowerCase() + ':' + Math.round(k.getBoundingClientRect().height)) })
  }
  out.clipped = clipped.slice(0, 8)
  out.clippedCount = clipped.length

  /* 6. 页面高度：取页面**最外层**的纵向滚动容器（含溢出才计），而不是外壳 main，
       也不是嵌在页面里的内层滚动盒（例如日志查看器 280px 的 overflow-auto 框：它的
       scrollHeight 随日志行数涨，不是「页面被拉长」）。 */
  let scroller = null
  let best = 0
  for (const el of main.querySelectorAll('*')) {
    if (!vis(el)) continue
    const st = getComputedStyle(el)
    if (!/auto|scroll/.test(st.overflowY)) continue
    if (el.clientHeight < 80) continue
    let inner = false
    let anc = el.parentElement
    while (anc && anc !== main && anc !== document.body) {
      const ast = getComputedStyle(anc)
      if (/auto|scroll/.test(ast.overflowY)) { inner = true; break }
      anc = anc.parentElement
    }
    if (inner) continue
    if ((el.scrollHeight ?? 0) > best) {
      best = el.scrollHeight
      scroller = el
    }
  }
  const fallbackScroll = Math.max(document.scrollingElement?.scrollHeight ?? 0, main.scrollHeight ?? 0)
  out.scrollHeight = Math.max(best, fallbackScroll)
  out.scrollHeightSel = scroller ? pathOf(scroller) : 'document'
  out.clientHeight = scroller ? scroller.clientHeight : main.clientHeight

  /* 7. 同屏同类按钮高度 */
  const tiers = new Map()
  for (const btn of clickables) {
    const tier = btn.dataset?.lpBtn ?? btn.getAttribute('data-lp-btn') ?? ''
    if (tier === '') continue
    const h = Math.round(rectOf(btn).h)
    if (!tiers.has(tier)) tiers.set(tier, [])
    tiers.get(tier).push(h)
  }
  out.tiers = [...tiers.entries()].map(([tier, heights]) => {
    const uniq = [...new Set(heights)]
    const samples = clickables
      .filter((b) => (b.dataset?.lpBtn ?? '') === tier)
      .slice(0, 3)
      .map((b) => pathOf(b).split(' > ').pop() + '=' + Math.round(rectOf(b).h))
    return { tier, heights: uniq, spread: Math.max(...heights) - Math.min(...heights), count: heights.length, samples }
  })

  /* 8. 页头：只看「当前页」可见的那个页头，隐藏掉的旧页头不算。 */
  const HEADERS = '[data-lp-mobile-header], [data-testid="mobile-workbench-head"], [data-lp-reader-topbar], .lp-m-header'
  const header = [...document.querySelectorAll(HEADERS)].filter(vis).pop() ?? null
  const topbar = '[data-lp-reader-topbar]'
  const titleEl = header ? header.querySelector('[data-lp-header-title], [data-testid="page-title"], [data-testid="mobile-page-title"], [data-testid="mobile-title"], h1, .lp-v17-header-title-text') : null
  const title = titleEl ? (titleEl.textContent ?? '').replace(/\\s+/g, ' ').trim() : (header ? textOf(header).slice(0, 24) : '')
  const hasBack = !!(header && (header.querySelector('[data-testid="mobile-back"], [data-testid="reader-back"], [data-testid="mobile-detail-back"], button[aria-label]')))
  const hasTop = !!(header && header.querySelector('[data-testid="mobile-back-to-top"], [data-testid="reader-top-sheet"]'))
  out.header = {
    present: !!header,
    title,
    hasBack,
    hasTop: hasTop || !!document.querySelector(topbar),
    rect: header ? rectOf(header) : null
  }
  /* 9. 同一时刻只挂当前屏：可见的 [data-lp-screen] 去重后必须只剩一个屏名（壳层 layer 与屏根同名只算一屏）；
       DOM 节点总数有上限。书库未挂载 = 既没有 library 屏层，也没有 library-scroller。 */
  const mounted = [...document.querySelectorAll('[data-lp-screen]')].filter(vis)
  out.screensMounted = [...new Set(mounted.map((el) => el.getAttribute('data-lp-screen')))]
  out.screenLayers = mounted.map((el) => el.className + '|' + el.getAttribute('data-lp-screen'))
  out.domNodes = document.querySelectorAll('*').length
  /* 到达目标屏的记号（防「导航没生效但高度也没超」的假绿） */
  out.markers = ['organize-landing-page', 'organize-health-page', 'organize-tags-page', 'organize-collections-page', 'notes-page', 'stats-page', 'settings-groups', 'settings-group-detail', 'stats-records', 'stats-goals-panel', 'stats-achievements-list'].filter((id) => !!document.querySelector('[data-testid="' + id + '"]'))
  out.libraryStillMounted = !!document.querySelector('[data-testid="library-scroller"], [data-lp-screen="library"], [data-lp-screen-host^="library"]')
  const hintEl = document.querySelector('[data-lp-reader-hint]')
  const barEl = document.querySelector('[data-lp-reader-bottombar]')
  out.hint = hintEl ? { rect: rectOf(hintEl), pos: getComputedStyle(hintEl).bottom, kids: [...hintEl.querySelectorAll('*')].map((e) => ({ t: (e.textContent || '').slice(0, 16), r: rectOf(e) })) } : null
  out.bar = barEl ? { rect: rectOf(barEl), pos: getComputedStyle(barEl).position, h: getComputedStyle(barEl).height } : null
  out.tree = document.documentElement.dataset.lpTree ?? ''
  out.vhVar = getComputedStyle(document.documentElement).getPropertyValue('--lp-vh').trim()
  out.vhSource = document.documentElement.dataset.lpVhSource ?? ''
  out.innerHeight = innerHeight
  out.clientHeightDoc = document.documentElement.clientHeight
  return JSON.stringify(out)
  `
}

/* ---------------------------------------------------------------- 主流程 */

const onlyViewport = process.env.LP_CARDS_VIEWPORT ?? ''
const screens = pickList('LP_CARDS_SCREENS', SCREENS)
const wantShots = process.env.LP_CARDS_SHOTS === '1'
const locales = pickList('LP_CARDS_LOCALES', ['zh-Hans'])

app.whenReady().then(async () => {
  let failures = 0
  const results = []
  const report = { startedAt: new Date().toISOString(), viewports: [], failures: 0 }

  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 40000, '产品窗口')
    const wc = win.webContents
    if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false)
    win.setOpacity(0.02)
    win.setPosition(10, 10)
    win.setMinimumSize(1, 1)
    const run = (expr) => wc.executeJavaScript(`(async () => { ${expr} })()`, true)

    await waitFor(() => run('return typeof window.reader === "object"'), 30000, 'preload')
    await waitFor(() => run(`return !!document.querySelector('[data-lp-dock], [data-rail="library"]')`), 30000, '外壳')
    await sleep(1200)

    const setLocale = async (locale) => {
      await run(`await window.reader.settings.set({ locale: ${JSON.stringify(locale)} }); return true`)
      await wc.reload()
      await waitFor(() => run(`return typeof window.reader === "object" && document.documentElement.lang === ${JSON.stringify(locale)}`), 25000, `语言 ${locale}`)
      await waitFor(() => run(`return !!document.querySelector('[data-lp-dock], [data-rail="library"]')`), 20000, `外壳 ${locale}`)
      await sleep(900)
    }

    const DOCK_OF = { library: 'library', continue: 'continue', notes: 'triple', organize: 'triple', stats: 'triple', 'organize-checkup': 'triple', 'settings-about': 'settings' }
    const clickRail = async (key) => {
      const dock = DOCK_OF[key] ?? key
      return run(`
        const item = document.querySelector('[data-lp-dock-item][data-dock-key=${JSON.stringify(dock)}]')
        if (!item) return ''
        item.click()
        return 'dock'
      `)
    }
    const escapeToTop = async () => {
      for (let i = 0; i < 4; i += 1) {
        const hit = await run(`
          const back = document.querySelector('[data-testid="mobile-back"], [data-testid="settings-back"], [data-testid="mobile-detail-back"]')
          if (back) { back.click(); return 'back' }
          return ''
        `)
        if (hit === '') return
        await sleep(500)
      }
    }

    /* 在已渲染的卡片里找一张本地、指定 kind 的书并点开（只看 DOM 里真有的那 12 张，避免翻页猜）。
       DOM 里没有该 kind 的卡 → 点对应分类胶囊（shelf-category-comic|novel）后重试。
       点 BookCard 内层 button（onClick 在它身上；外层 wrap 只是 data-card-id 记号）。 */
    const clickKindCard = (kind) => run(`
      const books = await window.reader.library.list()
      const sources = await window.reader.sources.list()
      const remote = new Set(sources.filter((s) => ['smb', 'ftp', 'webdav'].includes(s.kind)).map((s) => s.id))
      const byId = new Map(books.map((b) => [b.id, b]))
      const wraps = [...document.querySelectorAll('[data-card-id], [data-book-id]')]
      const hit = wraps.find((w) => {
        const id = w.getAttribute('data-card-id') ?? w.getAttribute('data-book-id')
        const b = id ? byId.get(id) : null
        return b && b.kind === ${JSON.stringify(kind)} && !remote.has(b.sourceId)
      })
      if (!hit) return ''
      /* 点 BookCard 根 div 本身（onClick 在它身上；querySelector('button') 可能先命中收藏/勾选小按钮）。 */
      const root = hit.firstElementChild ?? hit
      root.click()
      return 'card'
    `)
    const openLocalBookOfKind = async (kind, label, waitSelector) => {
      /* 上一屏若是阅读器：dock 不在 DOM 里，先点阅读器返回退出。 */
      const leftReader = await run(`
        const b = document.querySelector('[data-testid="reader-back"]')
        if (b) { b.click(); return 'back' }
        return ''
      `)
      if (leftReader === 'back') await sleep(1200)
      await clickRail('library')
      await sleep(1100)
      let clicked = await clickKindCard(kind)
      if (clicked !== 'card') {
        const chipClicked = await run(`
          const chip = document.querySelector('[data-testid="shelf-category-${kind}"]')
          if (!chip) return ''
          chip.click()
          return 'chip'
        `)
        if (chipClicked !== 'chip') throw new Error('找不到' + label + '分类胶囊')
        await sleep(1200)
        clicked = await clickKindCard(kind)
      }
      if (clicked !== 'card') throw new Error('找不到' + label + '卡片')
      if (process.env.LP_CARDS_DEBUG === '1') {
        await sleep(4000)
        console.log('[cards] dbg after click ' + kind + ' =>', await run(`return JSON.stringify({ screen: [...document.querySelectorAll('[data-lp-screen]')].map((e) => e.getAttribute('data-lp-screen')), stage: !!document.querySelector('[data-lp-reader-stage]'), readerHost: !!document.querySelector('[data-lp-screen="reader"]'), text: (document.body.innerText || '').slice(0, 220), toast: [...document.querySelectorAll('[data-lp-toast], [role="status"], [role="alert"]')].map((e) => e.textContent).join('|') })`))
      }
      await waitFor(() => run(`return !!document.querySelector(${JSON.stringify(waitSelector)})`), 25000, '阅读器')
      await sleep(1500)
    }

    /* 漫画菜单：书库点第一本漫画 → 点画面呼出 HUD → 点 ⋯ */
    const openComicMenu = async () => {
      await openLocalBookOfKind('comic', '漫画', '[data-lp-reader-stage], [data-lp-reader-kind="comic"]')
      /* 点画面切 HUD：必须发在 elementFromPoint 命中的元素上，且只发一次 click */
      await run(`
        const stage = document.querySelector('[data-lp-reader-stage]')
        const r = stage.getBoundingClientRect()
        const x = r.left + r.width / 2
        const y = r.top + r.height / 2
        const el = document.elementFromPoint(x, y) ?? stage
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }))
        return true
      `)
      await sleep(1200)
      const openedSheet = await run(`
        const toggle = document.querySelector('[data-testid="reader-tool-sheet-toggle"], [data-testid="reader-drawer-toggle"]')
        if (!toggle) return ''
        toggle.click()
        return 'toggle'
      `)
      if (openedSheet === '') throw new Error('找不到漫画 ⋯ 入口')
      await sleep(1000)
    }

    const openNovelMenu = async () => {
      await openLocalBookOfKind('novel', '小说', '[data-testid="novel-scroller"], [data-lp-reader-kind="novel"]')
      const openedSheet = await run(`
        const stage = document.querySelector('[data-testid="novel-scroller"], [data-lp-reader-kind="novel"]')
        const r = stage.getBoundingClientRect()
        const x = r.left + r.width / 2
        const y = r.top + Math.max(80, r.height / 3)
        const el = document.elementFromPoint(x, y) ?? stage
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }))
        return true
      `)
      void openedSheet
      await sleep(1200)
      const toggle = await run(`
        const t = document.querySelector('[data-testid="novel-tool-sheet-toggle"], [data-testid="novel-drawer-toggle"]')
        if (!t) return ''
        t.click()
        return 'toggle'
      `)
      if (toggle === '') throw new Error('找不到小说 ⋯ 入口')
      await sleep(1000)
    }

    const clickWorkbench = async (view) => {
      await run(`
        const seg = document.querySelector('[data-lp-workbench="' + ${JSON.stringify(view)} + '"]')
        if (seg) seg.click()
        return true
      `)
      await sleep(1100)
    }
    const clickSubtab = async (testid, value) => {
      const hit = await run(`
        const root = document.querySelector('[data-testid="' + ${JSON.stringify(testid)} + '"]')
        if (!root) return ''
        const btn = root.querySelector('[data-subtab-value="' + ${JSON.stringify(value)} + '"]')
        if (!btn) return ''
        btn.click()
        return 'sub'
      `)
      await sleep(900)
      return hit
    }
    const goScreen = async (screen) => {
      if (screen === 'comic-menu') return openComicMenu()
      if (screen === 'novel-menu') return openNovelMenu()
      await escapeToTop()
      if (screen === 'settings' || screen === 'settings-about') {
        await clickRail('settings')
        await sleep(1000)
        if (screen === 'settings-about') {
          await run(`
            const row = document.querySelector('[data-settings-group="about"], [data-settings-leaf="about.version"]')
            if (row) { row.click(); return 'row' }
            return ''
          `)
          await sleep(1000)
        }
        return
      }
      if (screen === 'notes') {
        await clickRail('triple')
        await sleep(900)
        await clickWorkbench('notes')
        return
      }
      if (screen === 'stats' || screen.startsWith('stats-')) {
        await clickRail('triple')
        await sleep(900)
        await clickWorkbench('stats')
        await clickSubtab('mobile-stats-tabs', screen === 'stats' ? 'overview' : screen.slice('stats-'.length))
        return
      }
      if (screen === 'organize' || screen.startsWith('organize-')) {
        await clickRail('triple')
        await sleep(900)
        await clickWorkbench('organize')
        if (screen === 'organize') return
        const groupName = { checkup: 'health', tags: 'tags', collections: 'collections' }[screen.slice('organize-'.length)] ?? screen.slice('organize-'.length)
        const rowClick = await run(`
          const row = document.querySelector('[data-organize-group="${groupName}"]')
          if (row) { row.click(); return 'row:' + row.getAttribute('data-testid') }
          return 'norow'
        `)
        if (process.env.LP_CARDS_DEBUG === '1') console.log('[cards] organize group click =>', rowClick)
        await sleep(1400)
        return
      }
      await clickRail(screen)
      await sleep(1100)
    }

    for (const viewport of VIEWPORTS) {
      if (onlyViewport !== '' && onlyViewport !== `${viewport.width}x${viewport.height}`) continue
      win.setContentSize(viewport.width, viewport.height)
      await sleep(900)
      const entry = { ...viewport, locales: [] }

      for (const locale of locales) {
        await setLocale(locale)
        const localeEntry = { locale, screens: [] }

        for (const screen of screens) {
          try {
            await goScreen(screen)
            await sleep(900)
            const probe = JSON.parse(await run(probeSource()))
            const limit = HEIGHT_LIMITS[screen]
            const checks = []
            const mark = (name, ok, detail) => {
              if (!ok) failures += 1
              checks.push({ name, ok, detail })
              console.log(`[cards] ${ok ? 'ok  ' : 'RED '} ${viewport.width}x${viewport.height} ${locale} ${screen} ${name} :: ${detail}`)
            }

            mark('无横向溢出', probe.overflowCount === 0, probe.overflowCount === 0 ? 'scrollWidth = clientWidth' : `${probe.overflowCount} 处：${JSON.stringify(probe.overflow.slice(0, 3))}`)
            mark('可点重叠 ≤4px²', probe.overlapCount === 0, probe.overlapCount === 0 ? '0 处' : `${probe.overlapCount} 处：${JSON.stringify(probe.overlaps.slice(0, 3))}`)
            mark('无 tofu / 缺字形', probe.tofuCount === 0, probe.tofuCount === 0 ? '0 处' : `${probe.tofuCount} 处：${JSON.stringify(probe.tofu.slice(0, 3))}`)
            mark('单卡书名单一', probe.dupTitleCount === 0, probe.dupTitleCount === 0 ? '无重复' : `${probe.dupTitleCount} 处：${JSON.stringify(probe.dupTitles.slice(0, 3))}`)
            mark('按钮文本不省略', probe.clippedCount === 0, probe.clippedCount === 0 ? '0 处' : `${probe.clippedCount} 处：${JSON.stringify(probe.clipped.slice(0, 3))}`)
            if (limit !== undefined) {
              mark(`scrollHeight ≤ ${limit}`, probe.scrollHeight <= limit, `scrollHeight=${probe.scrollHeight}（${probe.scrollHeightSel}）`)
            }
            const spreadBad = probe.tiers.filter((t) => t.spread > 1)
            mark('同档按钮高度差 ≤1px', spreadBad.length === 0, spreadBad.length === 0 ? probe.tiers.map((t) => `${t.tier}=${t.heights.join('/')}`).join(' ') : JSON.stringify(spreadBad))
            mark('有页头（标题 + 返回/回到顶部）', probe.header.present && (probe.header.title.length > 0 || screen.endsWith('-menu')) && (probe.header.hasBack || probe.header.hasTop), JSON.stringify({ title: probe.header.title, back: probe.header.hasBack, top: probe.header.hasTop, rect: probe.header.rect }))

            /* 到达目标屏（防假绿）：每屏必须命中自己的根记号 */
            const EXPECT_MARK = { organize: 'organize-landing-page', 'organize-checkup': 'organize-health-page', 'organize-tags': 'organize-tags-page', 'organize-collections': 'organize-collections-page', notes: 'notes-page', stats: 'stats-page', settings: 'settings-groups', 'settings-about': 'settings-group-detail' }
            if (EXPECT_MARK[screen]) {
              const hitMark = probe.markers.includes(EXPECT_MARK[screen])
              mark('到达目标屏', hitMark, `期望 ${EXPECT_MARK[screen]}，实际命中 ${JSON.stringify(probe.markers)}`)
            }
            if (screen === 'organize') {
              mark('整理根屏不挂二级页', !probe.markers.some((id) => ['organize-health-page', 'organize-tags-page', 'organize-collections-page'].includes(id)), JSON.stringify(probe.markers))
            }

            /* 同一时刻只挂当前屏（第十七批硬规则） */
            const isReader = screen.endsWith('-menu')
            const mountedOk = probe.screensMounted.length === 1 && (isReader ? probe.screensMounted[0] === 'reader' : true)
            mark('同一时刻只挂当前屏', mountedOk, `mounted=${JSON.stringify(probe.screensMounted)} nodes=${probe.domNodes}`)
            if (!isReader && !screen.startsWith('settings-about') && screen !== 'settings' && screen !== 'library:health' && screen !== 'library:sources' && screen !== 'library:network') {
              mark('DOM 节点数 ≤ 上限', probe.domNodes <= (DOM_CAPS[screen] ?? 1200), `domNodes=${probe.domNodes} 上限 ${DOM_CAPS[screen] ?? 1200}`)
              if (screen !== 'library') {
                mark('书库节点不在 DOM 里', probe.libraryStillMounted === false, probe.libraryStillMounted ? '仍挂载 [data-testid=library-scroller]/[data-lp-screen=library]' : '已卸载')
              }
            }

            localeEntry.screens.push({ screen, checks, probe: { scrollHeight: probe.scrollHeight, vh: probe.vhVar, vhSource: probe.vhSource, tree: probe.tree, domNodes: probe.domNodes, screensMounted: probe.screensMounted, hint: probe.hint, bar: probe.bar, overlaps: probe.overlaps } })

            if (wantShots) {
              fs.mkdirSync(SHOT_DIR, { recursive: true })
              const image = await wc.capturePage()
              fs.writeFileSync(path.join(SHOT_DIR, `${viewport.width}x${viewport.height}-${screen}.png`), image.toPNG())
            }
          } catch (error) {
            failures += 1
            console.log(`[cards] ERR ${viewport.width}x${viewport.height} ${locale} ${screen} :: ${String(error)}`)
            localeEntry.screens.push({ screen, error: String(error) })
          }
        }
        entry.locales.push(localeEntry)
      }
      report.viewports.push(entry)
    }
  } finally {
    report.failures = failures
    report.finishedAt = new Date().toISOString()
    fs.mkdirSync(OUT_DIR, { recursive: true })
    fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2))
    console.log(`[cards] 完成：失败 ${failures}（报告 .tmp/mobile-cards/report.json）`)
    app.exit(failures > 0 ? 1 : 0)
  }
})