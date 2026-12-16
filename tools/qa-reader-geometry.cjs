/**
 * 阅读器几何闸门（第十五批第 5 条）。
 *
 * 为什么要有它：第十四批把顶栏「⋯」拆成常驻工具行（`data-lp-reader-toolrow`）之后，
 * 用户上手第一句话是「阅读器菜单崩了，漫画小说都不可用」。当时三道闸门全绿 ——
 * 因为它们只看「元素在不在 DOM / 有没有横向溢出」，没人量过**面板到底有多高**、
 * **按钮有没有叠在一起**、**点得到点不到**。尺寸合格 ≠ 排布合格，这里补上几何量化。
 *
 * 量法要点（踩过的三个坑，改之前先读）：
 *  1. 点画面切 HUD 只能发**一组** pointer 事件。同时发 pointerup 与 click 会被
 *     处理器各记一次 → 连切两次 → 视觉上「没出来」，误判成 bug。
 *  2. 横向滚动容器（工具行 / 页签行）里滚出视口的项，矩形仍然存在但被父级裁掉，
 *     直接做矩形相交 / elementFromPoint 会得到一堆假重叠、假点不到。
 *     所以先按「所有滚动祖先 + 视口」求裁剪矩形，只用**可见部分**判定。
 *  3. 漫画与小说的面板入口不是同一套钩子（小说有自己的 novel-tool-row），
 *     入口按候选列表依次尝试，找不到才算红。
 *
 * 跑法：
 *   node tools/qa-run-electron.cjs tools/qa-reader-geometry.cjs
 *   LP_RG_VIEWPORT=390x844 node tools/qa-run-electron.cjs tools/qa-reader-geometry.cjs
 *   LP_RG_SHOTS=1 LP_RG_SHOT_DIR=docs/screenshots/mobile-v15 node tools/qa-run-electron.cjs tools/qa-reader-geometry.cjs
 *
 * 退出码：有红项 → 1。
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const SOURCE_DATA = path.join(REPO, 'data')
const DATA = path.join(REPO, '.tmp', 'qa-resp2-data')
const USERDATA = path.join(REPO, '.tmp', 'v15-reader-userdata')
const OUT_DIR = path.join(REPO, '.tmp', 'reader-geometry')
const SHOT_DIR = path.join(REPO, process.env.LP_RG_SHOT_DIR ?? '.tmp/reader-geometry-shots')

const VIEWPORTS = [
  { width: 390, height: 844, label: 'iphone16e' },
  { width: 360, height: 800, label: 'android' },
  /* 第十八批三树断点按宽度判定：844×390 已属 medium→tablet（平板树由 qa:matrix 覆盖）；这里保留手机树短横窗 */
  { width: 639, height: 360, label: 'compact-landscape' },
  { width: 412, height: 915, label: 'vivo' }
]

function pickList(name, fallback) {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  return raw.split(',').map((part) => part.trim()).filter(Boolean)
}

function prepareData() {
  const reuse = process.env.LP_RG_REUSE_DATA !== '0'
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
fs.mkdirSync(SHOT_DIR, { recursive: true })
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
    } catch (error) {
      last = null
    }
    if (last) return last
    await sleep(150)
  }
  throw new Error(`等待超时：${label}`)
}

/* ------------------------------------------------------------ 页面内测量函数 */

function measureSource() {
  return `
  const CLICKABLE = 'button, [role="button"], a[href], input:not([type="hidden"]), [role="tab"], [role="slider"], [role="menuitem"], [role="switch"]'

  /* 裁剪矩形：视口 ∩ 所有「会裁切」的祖先（overflow 非 visible）。 */
  const clipOf = (el) => {
    let box = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
    let node = el.parentElement
    while (node && node !== document.documentElement) {
      const cs = getComputedStyle(node)
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        const r = node.getBoundingClientRect()
        box = {
          left: Math.max(box.left, r.left), top: Math.max(box.top, r.top),
          right: Math.min(box.right, r.right), bottom: Math.min(box.bottom, r.bottom)
        }
      }
      node = node.parentElement
    }
    return box
  }
  const clippedRect = (el) => {
    const r = el.getBoundingClientRect()
    const c = clipOf(el)
    const left = Math.max(r.left, c.left)
    const top = Math.max(r.top, c.top)
    const right = Math.min(r.right, c.right)
    const bottom = Math.min(r.bottom, c.bottom)
    return { left, top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) }
  }
  const visible = (el) => {
    if (!el || el.getClientRects().length === 0) return false
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || cs.display === 'none') return false
    if (Number(cs.opacity) <= 0.05) return false
    const r = clippedRect(el)
    return r.w > 1 && r.h > 1
  }
  const audit = (nodes) => {
    /*
     * 只审「真的露出来了」的控件：滚动容器里被裁到一条边（4px 高的列表项、
     * 10px 的章节标题）既量不出尺寸也点不中，把它们算进「小于 32」「点不到」
     * 只会得到一串假红。判据：可见部分面积 ≥ 原矩形面积的 40%。
     */
    const items = []
    for (const el of nodes) {
      const raw = el.getBoundingClientRect()
      const clip = clippedRect(el)
      const rawArea = raw.width * raw.height
      if (rawArea <= 0) continue
      if ((clip.w * clip.h) / rawArea < 0.4) continue
      items.push({ el, r: clip, raw: { w: raw.width, h: raw.height } })
    }
    const overlaps = []
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i]
        const b = items[j]
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue
        const w = Math.min(a.r.left + a.r.w, b.r.left + b.r.w) - Math.max(a.r.left, b.r.left)
        const h = Math.min(a.r.top + a.r.h, b.r.top + b.r.h) - Math.max(a.r.top, b.r.top)
        if (w > 0 && h > 0 && w * h > 4) {
          const describe = (it) => {
            const text = (it.el.textContent ?? '').trim().slice(0, 16)
            const aria = (it.el.getAttribute('aria-label') ?? it.el.getAttribute('data-testid') ?? '').slice(0, 20)
            return text || ('[' + it.el.tagName + (aria ? ':' + aria : '') + '.' + String(it.el.className ?? '').split(' ')[0] + ']')
          }
          overlaps.push({
            a: describe(a),
            b: describe(b),
            ra: [a.r.left, a.r.top, a.r.w, a.r.h].map((n) => Math.round(n)),
            rb: [b.r.left, b.r.top, b.r.w, b.r.h].map((n) => Math.round(n)),
            area: Math.round(w * h)
          })
        }
      }
    }
    const sizes = items.map((it) => ({
      w: Math.round(it.raw.w), h: Math.round(it.raw.h),
      label: (it.el.textContent ?? '').trim().slice(0, 14)
    }))
    const tiny = sizes.filter((s) => s.w < 32 || s.h < 32)
    const misses = []
    for (const it of items) {
      const cx = it.r.left + it.r.w / 2
      const cy = it.r.top + it.r.h / 2
      if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) continue
      const hit = document.elementFromPoint(cx, cy)
      if (!hit || !(it.el === hit || it.el.contains(hit) || hit.contains(it.el))) {
        misses.push({ label: sizes[items.indexOf(it)].label, hit: hit ? hit.tagName + '.' + String(hit.className ?? '').slice(0, 36) : 'null' })
      }
    }
    return {
      count: items.length,
      sizes,
      tiny,
      below44: sizes.filter((s) => s.h < 44 || s.w < 44),
      overlaps: overlaps.slice(0, 6),
      misses: misses.slice(0, 6)
    }
  }
  const controlled = (root) => (root ? [...root.querySelectorAll(CLICKABLE)] : [])
  const r = (el) => {
    if (!el) return null
    const box = el.getBoundingClientRect()
    return {
      top: +box.top.toFixed(1), left: +box.left.toFixed(1),
      w: +box.width.toFixed(1), h: +box.height.toFixed(1), bottom: +box.bottom.toFixed(1)
    }
  }

  window.__lpGeom = () => {
    const root = document.querySelector('[data-lp-reader-kind]')
    const topbar = document.querySelector('[data-lp-reader-topbar]')
    const bottombar = document.querySelector('[data-lp-reader-bottombar]')
    const toolrow = document.querySelector('[data-lp-reader-toolrow]')
    const panel = document.querySelector('[data-lp-reader-panel]')
    const tabs = panel ? panel.querySelector('[data-lp-panel-tabs]') : null
    const vv = window.visualViewport
    const htmlStyle = getComputedStyle(document.documentElement)
    return {
      kind: root ? root.getAttribute('data-lp-reader-kind') : '',
      chrome: root ? root.getAttribute('data-lp-reader-chrome') : '',
      hud: root ? root.getAttribute('data-lp-hud') : '',
      root: r(root),
      topbar: r(topbar),
      topbarVisible: visible(topbar),
      bottombar: r(bottombar),
      bottombarVisible: visible(bottombar),
      stacked: bottombar ? bottombar.getAttribute('data-lp-reader-bottombar-stacked') : null,
      toolrow: r(toolrow),
      toolrowVisible: visible(toolrow),
      toolrowScroll: toolrow ? { client: toolrow.clientWidth, scroll: toolrow.scrollWidth } : null,
      toolrowItems: toolrow ? audit(controlled(toolrow)) : null,
      panel: r(panel),
      panelMode: panel ? panel.getAttribute('data-lp-panel-mode') : null,
      panelClientHeight: panel ? panel.clientHeight : 0,
      panelScrollHeight: panel ? panel.scrollHeight : 0,
      panelControls: panel ? audit(controlled(panel)) : null,
      panelTabs: tabs ? audit(controlled(tabs)) : null,
      vv: vv ? { height: Math.round(vv.height), offsetTop: Math.round(vv.offsetTop) } : null,
      inner: { w: innerWidth, h: innerHeight },
      vhVar: (htmlStyle.getPropertyValue('--lp-vh') ?? '').trim(),
      safeTop: (htmlStyle.getPropertyValue('--lp-safe-top') ?? '').trim(),
      scrollTop: document.documentElement.scrollTop,
      bodyText: (document.body.innerText ?? '').length
    }
  }
  return true
  `
}

/* ---------------------------------------------------------------- 主流程 */

const onlyViewport = process.env.LP_RG_VIEWPORT ?? ''
const wantShots = process.env.LP_RG_SHOTS === '1' || process.env.LP_RG_SHOTS === 'true'
const formats = pickList('LP_RG_FORMATS', ['comic', 'novel'])

const LEFT_ENTRIES = ['[data-lp-reader-action="left-panel"]', '[data-testid="reader-compact-toc"]', '[data-testid="novel-toc-title"]']
const RIGHT_ENTRIES = ['[data-lp-reader-action="right-panel"]', '[data-testid="reader-compact-display"]', '[data-testid="novel-compact-settings"]', '[data-testid="novel-settings-toggle"]']

app.whenReady().then(async () => {
  let failures = 0
  const report = { startedAt: new Date().toISOString(), viewports: [] }
  const fail = (line) => {
    failures += 1
    console.log(`[rg] RED  ${line}`)
  }
  const pass = (line) => console.log(`[rg] ok   ${line}`)
  const check = (ok, label, detail) => (ok ? pass(`${label} :: ${detail}`) : fail(`${label} :: ${detail}`))

  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 30000, '产品窗口')
    const wc = win.webContents
    if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false)
    win.setOpacity(0.02)
    win.setPosition(10, 10)
    win.setMinimumSize(1, 1)
    const run = (expr) => wc.executeJavaScript(`(async () => { ${expr} })()`, true)
    const dbg = wc.debugger
    if (!dbg.isAttached()) dbg.attach('1.3')
    await dbg.sendCommand('Page.enable')

    await waitFor(() => run('return typeof window.reader === "object"'), 20000, 'preload')
    await waitFor(() => run(`return !!document.querySelector('[data-rail="library"]')`), 20000, '外壳')
    await sleep(1000)
    await run(measureSource())

    const ids = JSON.parse(
      await run(`
        const sources = await window.reader.sources.list()
        const remote = new Set(sources.filter((s) => ['smb', 'ftp', 'webdav'].includes(s.kind)).map((s) => s.id))
        const books = await window.reader.library.list()
        return JSON.stringify(books.filter((b) => !remote.has(b.sourceId)).map((b) => ({ id: b.id, kind: b.kind })))
      `)
    )
    const comicIds = ids.filter((b) => b.kind === 'comic').map((b) => b.id)
    const novelIds = ids.filter((b) => b.kind === 'novel').map((b) => b.id)
    console.log(`[rg] 本地书 ${ids.length} 本：漫画 ${comicIds.length} / 小说 ${novelIds.length}`)

    const clickDock = async (key) =>
      run(`
        const item = document.querySelector('[data-lp-dock-item][data-dock-key=${JSON.stringify(key)}]')
        if (!item) return false
        item.click()
        return true
      `)

    const goLibrary = async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (await clickDock('library')) {
          await sleep(900)
          return
        }
        const escaped = await run(`
          const back = document.querySelector('[data-testid="reader-back"]')
          if (back) { back.click(); return 'reader-back' }
          const detailBack = document.querySelector('[data-testid="mobile-back"]')
          if (detailBack) { detailBack.click(); return 'mobile-back' }
          return ''
        `)
        if (escaped === '') throw new Error('找不到书库入口')
        await sleep(900)
      }
      throw new Error('找不到书库入口')
    }

    const ensureFlat = async () => {
      const direct = await run(`
        const flat = document.querySelector('[data-testid="library-view-switch"] [data-layout="flat"]')
        if (!flat) return false
        flat.click()
        return true
      `)
      if (direct) {
        await sleep(300)
        return
      }
      await run(`
        const open = document.querySelector('[data-testid="shelf-filter-open"]')
        if (open) open.click()
        return true
      `)
      await sleep(400)
      await run(`
        const flat = document.querySelector('[data-filter-section="layout"] [data-layout="flat"]')
        if (flat) flat.click()
        return true
      `)
      await sleep(300)
      await run(`
        const done = document.querySelector('[data-testid="shelf-filter-done"]')
        if (done) done.click()
        return true
      `)
      await sleep(300)
    }

    const pickKind = async (patternSource) => {
      await run(`
        const done = document.querySelector('[data-testid="shelf-filter-done"]')
        if (done) done.click()
        if (document.querySelector('[role="menu"]')) {
          const target = document.activeElement ?? document.body
          target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        }
        return true
      `)
      await sleep(300)
      await run(`
        const open = document.querySelector('[data-testid="shelf-filter-open"]')
        if (open) open.click()
        return true
      `)
      const opened = await waitFor(
        () => run(`return !!document.querySelector('[data-filter-section="kind"]')`),
        5000,
        '筛选抽屉的类型分组'
      ).catch(() => false)
      if (!opened) {
        await run(`
          if (document.querySelector('[role="menu"]')) {
            const target = document.activeElement ?? document.body
            target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          }
          return true
        `)
        await sleep(300)
        const clicked = await run(`
          const chip = document.querySelector('[data-filter="kind"]')
          if (!chip) return false
          chip.click()
          return true
        `)
        if (!clicked) return 'no-entry'
        await sleep(450)
        const picked = await run(`
          const re = new RegExp(${JSON.stringify(patternSource)})
          const items = [...document.querySelectorAll('[role="menuitem"]')]
          const target = items.find((el) => !el.hasAttribute('disabled') && re.test((el.textContent ?? '').trim()))
          if (!target) return false
          target.click()
          return true
        `)
        await sleep(700)
        await run(`
          const target = document.activeElement ?? document.body
          target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          return true
        `)
        await sleep(350)
        return picked ? 'ok-legacy' : 'no-item'
      }
      await sleep(300)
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
      await run(`
        const done = document.querySelector('[data-testid="shelf-filter-done"]')
        if (done) done.click()
        return true
      `)
      await sleep(900)
      return picked ? 'ok' : 'no-item'
    }

    const resetKind = async () => pickKind('.')
    const KIND_PATTERN = {
      comic: '(漫画|漫畫|Comics|コミック|マンガ)',
      novel: '(小说|小說|Novels|小説)'
    }

    const clickCard = async (idList) =>
      run(`
        const ids = new Set(${JSON.stringify(idList)})
        const cards = [...document.querySelectorAll('[data-book-card]')]
        const card = cards.find((node) => ids.has(node.getAttribute('data-book-card'))) ?? null
        if (!card) return ''
        card.click()
        return card.getAttribute('data-book-card')
      `)

    const openBook = async (format) => {
      await goLibrary()
      await ensureFlat()
      await resetKind()
      await sleep(400)
      let opened = await clickCard(format === 'comic' ? comicIds : novelIds)
      let kind = 'already'
      for (let attempt = 0; attempt < 2 && opened === ''; attempt += 1) {
        kind = await pickKind(KIND_PATTERN[format])
        await sleep(700)
        await ensureFlat()
        opened = await clickCard(format === 'comic' ? comicIds : novelIds)
        if (opened !== '' || kind.startsWith('no-item')) break
        await run(`
          const target = document.activeElement ?? document.body
          target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          return true
        `)
        await sleep(400)
      }
      if (opened === '') throw new Error(`${format} 书库里点不到卡片（类型筛选 ${kind}）`)
      const ready = await waitFor(
        () => run(`return !!document.querySelector('[data-lp-reader-kind=${JSON.stringify(format)}]')`),
        30000,
        `${format} 阅读器`
      ).catch(() => false)
      await sleep(1200)
      return ready
    }

    /* 点画面切 HUD：只发一个 click。
       实测：处理器认 click，pointerdown/pointerup 不计数；pointerup + click 会被记两次
       → 连切两下回到隐藏态，看起来像「点不出来」。 */
    const tapCenter = async () =>
      run(`
        const root = document.querySelector('[data-lp-reader-kind]')
        if (!root) return false
        const box = root.getBoundingClientRect()
        const x = box.left + box.width / 2
        const y = box.top + box.height * 0.45
        /* 事件只向上冒泡：必须发在**那一点上真正的元素**（翻页区）上，
           发在舞台根节点不会往下传，处理器收不到。 */
        const target = document.elementFromPoint(x, y) ?? root
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }))
        return true
      `)

    const showChrome = async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const chrome = await run(`
          const root = document.querySelector('[data-lp-reader-kind]')
          return root ? root.getAttribute('data-lp-reader-chrome') : ''
        `)
        if (chrome === 'tools' || chrome === 'panel') return chrome
        await tapCenter()
        await sleep(700)
      }
      return await run(`
        const root = document.querySelector('[data-lp-reader-kind]')
        return root ? root.getAttribute('data-lp-reader-chrome') : ''
      `)
    }

    const clickAny = async (selectors) =>
      run(`
        const list = ${JSON.stringify(selectors)}
        for (const sel of list) {
          const el = document.querySelector(sel)
          if (el && el.getClientRects().length > 0) { el.click(); return sel }
        }
        return ''
      `)

    const closePanel = async () => {
      await run(`
        const close = document.querySelector('[data-testid="reader-panel-close"], [data-testid="reader-panel-close-right"]')
        if (close) { close.click(); return 'close' }
        const backdrop = document.querySelector('[data-lp-panel-backdrop]')
        if (backdrop) { backdrop.click(); return 'backdrop' }
        return ''
      `)
      await sleep(700)
    }

    const measure = async () => JSON.parse(await run('return JSON.stringify(window.__lpGeom())'))

    const shot = async (name) => {
      if (!wantShots) return null
      const image = await wc.capturePage()
      const file = path.join(SHOT_DIR, `${name}.png`)
      fs.writeFileSync(file, image.toPNG())
      return file
    }

    const viewports = onlyViewport === '' ? VIEWPORTS : VIEWPORTS.filter((v) => `${v.width}x${v.height}` === onlyViewport)
    if (viewports.length === 0) throw new Error(`未知视口 ${onlyViewport}`)

    for (const viewport of viewports) {
      const vpLabel = `${viewport.width}x${viewport.height}`
      const tag = (format, name) => `${vpLabel} ${format} ${name}`
      /* CDP 模拟视口：真实窗口会被屏幕/工作区夹紧（412×915 等竖屏不可靠） */
      await dbg.sendCommand('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: false,
        screenWidth: viewport.width,
        screenHeight: viewport.height
      })
      await waitFor(() => run(`return innerWidth === ${viewport.width} && innerHeight === ${viewport.height}`), 8000, `视口 ${vpLabel}`)
      await sleep(900)
      const entry = { ...viewport, formats: [] }

      for (const format of formats) {
        const formatEntry = { format, states: [], failures: [] }
        const mark = (ok, name, detail) => {
          if (!ok) formatEntry.failures.push(`${name} :: ${detail}`)
          check(ok, tag(format, name), detail)
        }
        try {
          const ready = await openBook(format)
          mark(ready, '打开', ready ? '阅读器已挂载' : '打不开阅读器')

          // ── 状态 1：默认沉浸态
          let state = await measure()
          formatEntry.states.push({ name: 'default', ...state })
          mark(state.root !== null, '沉浸态', `根节点 ${state.root ? '在' : '缺失'}`)
          if (state.root) {
            const okGeom = Math.abs(state.root.h - viewport.height) <= 2 && Math.abs(state.root.top) <= 1
            mark(okGeom, '沉浸态/根矩形', `top=${state.root.top} h=${state.root.h}（视口 ${viewport.height}）`)
          }
          mark(state.bodyText > 20, '沉浸态/正文', `${state.bodyText} 字`)
          await shot(`${vpLabel}-${format}-default`)

          // ── 状态 2：呼出顶栏 + 工具行
          const chrome = await showChrome()
          mark(chrome === 'tools', '呼出工具栏', `data-lp-reader-chrome=${chrome}`)
          state = await measure()
          formatEntry.states.push({ name: 'tools', ...state })
          mark(state.topbarVisible, '顶栏', `可见=${state.topbarVisible} ${JSON.stringify(state.topbar)}`)
          mark(state.toolrowVisible, '工具行', `可见=${state.toolrowVisible} ${JSON.stringify(state.toolrow)}`)
          if (state.toolrowItems) {
            const items = state.toolrowItems
            mark(items.count >= 2, '工具行/项数', `${items.count} 个可见可点项`)
            /* 不允许「要横滑才找得到入口」：第十五批就是被这条坑的（9 项只露 4 项）。 */
            mark(
              state.toolrowScroll.scroll <= state.toolrowScroll.client + 2,
              '工具行/免横滑',
              `client=${state.toolrowScroll.client} scroll=${state.toolrowScroll.scroll}`
            )
            mark(
              items.overlaps.length === 0,
              '工具行/重叠',
              items.overlaps.length === 0 ? '0 处' : `${items.overlaps.length} 处 ${JSON.stringify(items.overlaps)}`
            )
            mark(
              items.below44.length === 0,
              '工具行/44 热区',
              items.below44.length === 0 ? '全部 ≥44' : `${items.below44.length} 项不足 44：${JSON.stringify(items.below44)}`
            )
            mark(
              items.misses.length === 0,
              '工具行/命中',
              items.misses.length === 0 ? '全部可命中' : `${items.misses.length} 项点不到 ${JSON.stringify(items.misses)}`
            )
            console.log(
              `[rg]     ${tag(format, '工具行明细')} client=${state.toolrowScroll.client} scroll=${state.toolrowScroll.scroll} 高=${state.toolrow.h} 尺寸=${JSON.stringify(items.sizes)}`
            )
          }
          /* 小说滚动模式本来就没有底栏（进度在页内 HUD / 分页条），null 不是红。 */
          if (state.bottombar === null) {
            console.log(`[rg]     ${tag(format, '底栏')} 该格式无 data-lp-reader-bottombar（不算红）`)
          } else {
            mark(state.bottombarVisible && state.bottombar.h >= 40, '底栏', `可见=${state.bottombarVisible} ${JSON.stringify(state.bottombar)}`)
          }
          await shot(`${vpLabel}-${format}-tools`)

          // ── 状态 2.5：「⋯」面板（工具行放不下的条目）
          const sheetSel = await clickAny([
            '[data-testid="reader-tool-sheet-toggle"]',
            '[data-testid="novel-tool-sheet-toggle"]'
          ])
          mark(sheetSel !== '', '⋯面板/入口', sheetSel === '' ? '找不到 ⋯ 入口' : sheetSel)
          if (sheetSel !== '') {
            await sleep(600)
            const sheet = JSON.parse(
              await run(`
                const box = document.querySelector('[data-lp-reader-tool-sheet], [data-lp-reader-drawer], [data-lp-novel-drawer]')
                if (!box) return JSON.stringify({ present: false })
                const r = box.getBoundingClientRect()
                const controls = [...box.querySelectorAll('button, [role="button"], [role="slider"], [role="switch"], input:not([type="hidden"])')]
                  .filter((el) => { const b = el.getBoundingClientRect(); return b.width > 1 && b.height > 1 })
                const sizes = controls.map((el) => {
                  const b = el.getBoundingClientRect()
                  return { w: Math.round(b.width), h: Math.round(b.height), label: (el.textContent ?? '').trim().slice(0, 12) }
                })
                return JSON.stringify({
                  present: true,
                  rect: { top: +r.top.toFixed(1), h: +r.height.toFixed(1), bottom: +r.bottom.toFixed(1) },
                  count: controls.length,
                  sizes,
                  small: sizes.filter((s) => s.h < 44 || s.w < 44)
                })
              `)
            )
            mark(sheet.present === true, '⋯面板/弹出', sheet.present === true ? '已弹出' : '点了没弹')
            if (sheet.present === true) {
              mark(sheet.count >= 3, '⋯面板/条目数', `${sheet.count} 个可见控件`)
              mark(
                sheet.small.length === 0,
                '⋯面板/44 热区',
                sheet.small.length === 0 ? '全部 ≥44' : `${sheet.small.length} 项不足：${JSON.stringify(sheet.small)}`
              )
              mark(
                sheet.rect.top >= -1 && sheet.rect.bottom <= viewport.height + 1,
                '⋯面板/在视口内',
                `top=${sheet.rect.top} bottom=${sheet.rect.bottom} 视口=${viewport.height}`
              )
              /* 面板弹出后底栏必须还在视口里：面板是 absolute，绝不能把工具行顶出屏幕
                 （第十五批截图复核发现的形态问题：面板一开，目次/表示/注釈 被挤出底边）。 */
              const openState = JSON.parse(
                await run(`
                  const rect = (el) => {
                    if (!el) return null
                    const r = el.getBoundingClientRect()
                    return { top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), h: +r.height.toFixed(1) }
                  }
                  const bar = document.querySelector('[data-lp-reader-bottombar]')
                  const row = document.querySelector('[data-lp-reader-toolrow]')
                  const items = row
                    ? [...row.querySelectorAll('button, [role="button"]')]
                        /* 「⋯」面板在小说侧是工具行的子树，面板里的条目本来就可能在滚动容器
                           之外（那是滚动位置的产物，不是被挤出屏幕），这里必须排掉。 */
                        .filter((el) => el.closest('[data-lp-reader-tool-sheet], [data-lp-reader-drawer], [data-lp-novel-drawer]') === null)
                        .map((el) => {
                          const b = el.getBoundingClientRect()
                          return { bottom: +b.bottom.toFixed(1), h: +b.height.toFixed(1), text: (el.textContent ?? '').trim().slice(0, 8) }
                        })
                    : []
                  return JSON.stringify({
                    bar: rect(bar),
                    row: rect(row),
                    vh: innerHeight,
                    outItems: items.filter((i) => i.bottom > innerHeight + 1)
                  })
                `)
              )
              mark(
                openState.bar === null || openState.bar.bottom <= openState.vh + 1,
                '⋯面板打开后底栏仍在视口内',
                openState.bar === null ? '该格式无底栏（不算红）' : `bar.bottom=${openState.bar.bottom} 视口=${openState.vh}`
              )
              mark(
                openState.outItems.length === 0,
                '⋯面板打开后工具行按钮没被挤出屏幕',
                openState.outItems.length === 0
                  ? '全部在视口内'
                  : `${openState.outItems.length} 个越界：${JSON.stringify(openState.outItems)}`
              )
              /* 工具行不能比底栏还高：底栏一旦被固定高度裁短，工具行的文字只露出上半截
                 （第十五批截图复核发现的形态，量 rect 才看得出来）。 */
              mark(
                openState.bar === null || (openState.row !== null && openState.row.bottom <= openState.bar.bottom + 1),
                '工具行没被底栏裁掉（工具行底 ≤ 底栏底）',
                openState.bar === null
                  ? '该格式无底栏（不算红）'
                  : `row.bottom=${openState.row?.bottom} bar.bottom=${openState.bar.bottom}`
              )
              mark(
                openState.row === null || openState.row.bottom <= openState.vh + 1,
                '工具行整体在视口内',
                `row.bottom=${openState.row?.bottom} 视口=${openState.vh}`
              )
              await shot(`${vpLabel}-${format}-tool-sheet`)
            }
            await clickAny(['[data-testid="reader-tool-sheet-toggle"]', '[data-testid="novel-tool-sheet-toggle"]'])
            await sleep(400)
          }

          // ── 状态 3：左面板（目录）
          const leftSel = await clickAny(LEFT_ENTRIES)
          await sleep(900)
          state = await measure()
          formatEntry.states.push({ name: 'panel-left', entry: leftSel, ...state })
          mark(leftSel !== '', '左面板/入口', leftSel === '' ? '找不到入口' : leftSel)
          mark(state.panel !== null, '左面板/挂载', state.panel === null ? 'data-lp-reader-panel 缺失' : '已挂载')
          if (state.panel) {
            mark(state.panelMode === 'drawer', '左面板/形态', `mode=${state.panelMode}`)
            mark(state.panelClientHeight > 200, '左面板/高度', `clientHeight=${state.panelClientHeight}`)
            mark(
              state.panel.h <= viewport.height * 0.8 + 2,
              '左面板/≤80%',
              `高 ${state.panel.h} / 上限 ${Math.round(viewport.height * 0.8)}`
            )
            mark(state.panel.bottom <= viewport.height + 1, '左面板/贴底', `bottom=${state.panel.bottom} 视口=${viewport.height}`)
            const pc = state.panelControls
            mark(pc.count >= 3, '左面板/控件数', `${pc.count} 个可见控件`)
            mark(
              pc.overlaps.length === 0,
              '左面板/重叠',
              pc.overlaps.length === 0 ? '0 处' : `${pc.overlaps.length} 处 ${JSON.stringify(pc.overlaps)}`
            )
            mark(pc.tiny.length === 0, '左面板/最小 32', pc.tiny.length === 0 ? '无 <32px 控件' : JSON.stringify(pc.tiny))
            mark(
              pc.misses.length === 0,
              '左面板/命中',
              pc.misses.length === 0 ? '全部可命中' : `${pc.misses.length} 项点不到 ${JSON.stringify(pc.misses)}`
            )
            console.log(`[rg]     ${tag(format, '左面板明细')} ${JSON.stringify(state.panel)} client=${state.panelClientHeight} 控件=${pc.count}`)
          }
          await shot(`${vpLabel}-${format}-panel-left`)

          // ── 状态 4：右面板（显示 / 设置）
          await closePanel()
          /* 小说的「设置」入口在 ⋯ 面板里（工具行只留阅读方式 + ⋯），
             找不到可见入口时先把 ⋯ 打开再点，别把它记成「入口缺失」。 */
          let rightSel = await clickAny(RIGHT_ENTRIES)
          if (rightSel === '') {
            await clickAny(['[data-testid="novel-tool-sheet-toggle"]', '[data-testid="reader-tool-sheet-toggle"]'])
            await sleep(500)
            rightSel = await clickAny(RIGHT_ENTRIES)
          }
          await sleep(900)
          state = await measure()
          formatEntry.states.push({ name: 'panel-right', entry: rightSel, ...state })
          mark(rightSel !== '', '右面板/入口', rightSel === '' ? '找不到入口' : rightSel)
          mark(state.panel !== null, '右面板/挂载', state.panel === null ? '没打开' : '已挂载')
          if (state.panel) {
            mark(state.panelClientHeight > 200, '右面板/高度', `clientHeight=${state.panelClientHeight}`)
            mark(
              state.panelControls.overlaps.length === 0,
              '右面板/重叠',
              state.panelControls.overlaps.length === 0 ? '0 处' : JSON.stringify(state.panelControls.overlaps)
            )
            mark(
              state.panelControls.misses.length === 0,
              '右面板/命中',
              state.panelControls.misses.length === 0 ? '全部可命中' : JSON.stringify(state.panelControls.misses)
            )
          }
          await shot(`${vpLabel}-${format}-panel-right`)

          // ── 状态 5：面板内切第二个页签
          const tabSel = await run(`
            const tabs = [...document.querySelectorAll('[data-lp-panel-tabs] [role="tab"]')].filter((el) => el.getClientRects().length > 0)
            if (tabs.length < 2) return ''
            tabs[1].click()
            return (tabs[1].textContent ?? '').trim()
          `)
          await sleep(800)
          state = await measure()
          formatEntry.states.push({ name: 'panel-tab2', tab: tabSel, ...state })
          if (tabSel !== '') {
            mark(state.panelClientHeight > 200, '切页签/高度', `clientHeight=${state.panelClientHeight}（页签 ${tabSel}）`)
            mark(
              state.panelTabs.overlaps.length === 0 && state.panelTabs.misses.length === 0,
              '切页签/页签行',
              `重叠 ${state.panelTabs.overlaps.length} / 点不到 ${state.panelTabs.misses.length}`
            )
            await shot(`${vpLabel}-${format}-panel-tab2`)
          } else {
            console.log(`[rg]     ${tag(format, '切页签')} 该格式面板没有页签行，跳过`)
          }
        } catch (error) {
          const message = String(error instanceof Error ? error.message : error)
          formatEntry.failures.push(message)
          fail(`${tag(format, '脚本')} :: 异常 ${message}`)
        } finally {
          await run(`
            const close = document.querySelector('[data-testid="reader-panel-close"], [data-testid="reader-panel-close-right"]')
            if (close) close.click()
            const back = document.querySelector('[data-testid="reader-back"]')
            if (back) back.click()
            return true
          `).catch(() => null)
          await sleep(1000)
        }
        entry.formats.push(formatEntry)
      }
      report.viewports.push(entry)
      fs.writeFileSync(path.join(OUT_DIR, `${vpLabel}.json`), JSON.stringify(entry, null, 2))
    }
  } catch (error) {
    failures += 1
    console.log(`[rg] RED  顶层异常 ${String(error)}`)
  }

  report.failures = failures
  report.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2))
  console.log(`\n[rg] 汇总：${failures === 0 ? '全绿' : `${failures} 项红`} · 报告 .tmp/reader-geometry/report.json`)
  app.exit(failures === 0 ? 0 : 1)
})