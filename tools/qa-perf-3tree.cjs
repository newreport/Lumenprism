/**
 * 第十八批 B 第一波：三树（desktop / tablet / mobile）可复现性能基准。
 *
 * 只做测量与报告，不改任何产品源码。由 qa-run-electron 以 Electron 身份启动：
 *
 *   node tools/qa-run-electron.cjs tools/qa-perf-3tree.cjs
 *
 * 跑 v17 基线快照（不跑 build、不碰 apps/desktop/out）：
 *
 *   $env:LP_PERF_APP_ENTRY='../apps/desktop/.v18-baseline-out/main/index.js'
 *   $env:LP_PERF_OUT='.tmp/v18-perf-baseline.json'
 *   node tools/qa-run-electron.cjs tools/qa-perf-3tree.cjs
 *
 * 环境变量：
 *   LP_PERF_TREE=desktop|tablet|mobile|all   默认 all
 *   LP_PERF_OUT=.tmp/v18-perf-3tree.json     结果 JSON 输出路径（相对仓库根）
 *   LP_PERF_ITER=5                           每条路径计时迭代次数（热身 1 次另算）
 *   LP_PERF_APP_ENTRY=../apps/desktop/out/main/index.js
 *                                            主进程入口（相对仓库根或绝对路径）
 *   LP_PERF_VIEWPORTS=1440x900,820x1180,390x844
 *                                            覆盖默认视口列表
 *   LP_PERF_SKIP_READER=1                    跳过阅读器路径（机器不稳时用）
 *
 * 口径：
 *  - 视口期望树按 v18 新断点：<=639 mobile、640–1199 tablet、>=1200 desktop；
 *    实际树读 <html data-lp-tree>。v17 只有 desktop/mobile 两棵树（断点 1024），
 *    820/1180 会命中 mobile，结果里 expectedTree 与 actualTree 分开记录，不判失败。
 *  - 每条路径先热身 1 次，再按 LP_PERF_ITER 次计时；报 median / p95（ms，2 位小数）。
 *  - 每次采样附带 DOM 节点数、最大深度、样式表规则数、当前树与屏幕标记。
 *  - 生产构建没有 window.__lpCommits（App.tsx 仅 DEV 计数），缺省记 null + note，不伪造。
 *  - 路径失败记 ok=false + error，不吞异常；脚本最后仍写 JSON。
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const REPO = path.resolve(__dirname, '..')
const SOURCE_DATA = path.join(REPO, 'data')
const DATA = path.join(REPO, '.tmp', 'qa-perf3-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-perf3-userdata')

const TREE_FILTER = (process.env.LP_PERF_TREE ?? 'all').trim().toLowerCase()
const ITER = Math.max(1, Number(process.env.LP_PERF_ITER ?? '5') || 5)
const OUT_FILE = path.resolve(REPO, process.env.LP_PERF_OUT ?? '.tmp/v18-perf-3tree.json')
/* LP_PERF_APP_ENTRY 与 qa-mobile-cards 的 require 一样相对 tools/ 目录
   （../apps/...）；同时兼容相对仓库根的写法（apps/...）与绝对路径。 */
function resolveAppEntry(raw) {
  if (path.isAbsolute(raw)) return raw
  const fromTools = path.resolve(__dirname, raw)
  if (fs.existsSync(fromTools)) return fromTools
  const fromRoot = path.resolve(REPO, raw)
  if (fs.existsSync(fromRoot)) return fromRoot
  return fromTools
}
const APP_ENTRY = resolveAppEntry(process.env.LP_PERF_APP_ENTRY ?? '../apps/desktop/out/main/index.js')
const SKIP_READER = process.env.LP_PERF_SKIP_READER === '1'
/* LP_PERF_MERGE=1：把本次结果按 viewport/path 合并进已有 LP_PERF_OUT（定向补跑用）。 */
const MERGE = process.env.LP_PERF_MERGE === '1'

/** 每棵树的默认视口（任务指定）。desktop 另可 1280x800 轻量验证，用 LP_PERF_VIEWPORTS 覆盖。 */
const TREE_VIEWPORTS = {
  desktop: [{ width: 1440, height: 900, label: '1440x900' }],
  tablet: [
    { width: 820, height: 1180, label: '820x1180' },
    { width: 1180, height: 820, label: '1180x820' }
  ],
  mobile: [{ width: 390, height: 844, label: '390x844' }]
}

function expectedTreeForWidth(width) {
  if (width <= 639) return 'mobile'
  if (width <= 1199) return 'tablet'
  return 'desktop'
}

function parseViewports() {
  const raw = (process.env.LP_PERF_VIEWPORTS ?? '').trim()
  if (raw) {
    return raw
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const m = /^(\d{3,5})\s*[x×]\s*(\d{3,5})$/i.exec(part)
        if (!m) throw new Error(`LP_PERF_VIEWPORTS 里的视口格式不对：${part}（应为 WxH）`)
        const width = Number(m[1])
        const height = Number(m[2])
        return { width, height, label: `${width}x${height}`, expectedTree: expectedTreeForWidth(width) }
      })
  }
  const list = []
  for (const tree of ['desktop', 'tablet', 'mobile']) {
    if (TREE_FILTER !== 'all' && TREE_FILTER !== tree) continue
    for (const vp of TREE_VIEWPORTS[tree]) list.push({ ...vp, expectedTree: tree })
  }
  return list
}

const VIEWPORTS = parseViewports()

/* ------------------------------------------------------------------ 沙箱 */

function prepareData() {
  const dbPath = path.join(DATA, 'lumenprism.db')
  if (fs.existsSync(dbPath)) return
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
fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true })

app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = DATA
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')

if (!fs.existsSync(APP_ENTRY)) {
  console.error(`[perf3] 找不到主进程入口：${APP_ENTRY}`)
  process.exit(2)
}
const bootStartedAt = Date.now()
require(APP_ENTRY)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function stats(samples) {
  const values = samples
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b)
  if (values.length === 0) return { n: 0, median: null, p95: null, min: null, max: null }
  const pick = (fraction) =>
    values[Math.min(values.length - 1, Math.max(0, Math.ceil(fraction * values.length) - 1))]
  const median =
    values.length % 2 === 1
      ? values[(values.length - 1) / 2]
      : (values[values.length / 2 - 1] + values[values.length / 2]) / 2
  return {
    n: values.length,
    median: Number(median.toFixed(2)),
    p95: Number(pick(0.95).toFixed(2)),
    min: Number(values[0].toFixed(2)),
    max: Number(values[values.length - 1].toFixed(2))
  }
}

const round2 = (v) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(2)) : null)

/** 定向补跑时按主键合并新旧 JSON；新跑的 viewport 覆盖旧值，其余保留。 */
function mergePayload(fresh) {
  if (!MERGE) return fresh
  let old = null
  try {
    old = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8'))
  } catch {
    return fresh
  }
  if (!old || typeof old !== 'object') return fresh
  const runVps = new Set((fresh.viewports ?? []).map((v) => v.viewport))

  const resultMap = new Map()
  for (const r of old.results ?? []) resultMap.set(`${r.viewport}|${r.path}`, r)
  for (const r of fresh.results ?? []) resultMap.set(`${r.viewport}|${r.path}`, r)
  fresh.results = [...resultMap.values()]

  const screenMap = new Map()
  for (const s of old.screens ?? []) screenMap.set(`${s.viewport}|${s.screen}`, s)
  for (const s of fresh.screens ?? []) screenMap.set(`${s.viewport}|${s.screen}`, s)
  fresh.screens = [...screenMap.values()]

  const switchMap = new Map()
  for (const t of old.treeSwitches ?? []) {
    if (!runVps.has(t.toViewport)) switchMap.set(t.toViewport, t)
  }
  for (const t of fresh.treeSwitches ?? []) switchMap.set(t.toViewport, t)
  fresh.treeSwitches = [...switchMap.values()]

  const vmMap = new Map()
  for (const v of old.viewports ?? []) vmMap.set(v.viewport, v)
  for (const v of fresh.viewports ?? []) vmMap.set(v.viewport, v)
  fresh.viewports = [...vmMap.values()]

  fresh.skipped = [
    ...(old.skipped ?? []).filter((s) => !runVps.has(s.viewport)),
    ...(fresh.skipped ?? [])
  ]
  fresh.errors = [
    ...(old.errors ?? []).filter((e) => !runVps.has(e.viewport)),
    ...(fresh.errors ?? [])
  ]
  if (old.startedAt) fresh.startedAt = old.startedAt
  if (fresh.totals) {
    fresh.totals = {
      resultCount: fresh.results.length,
      ok: fresh.results.filter((r) => r.ok).length,
      failed: fresh.results.filter((r) => !r.ok).length,
      screenAudits: fresh.screens.length,
      treeSwitches: fresh.treeSwitches.length,
      skipped: fresh.skipped.length,
      errors: fresh.errors.length
    }
  }
  fresh.merged = true
  return fresh
}

/* ------------------------------------------------------- 页面内探针引擎 */

/**
 * 注入到渲染层的测量引擎。所有动作 / 就绪条件都是声明式描述，
 * 避免在 executeJavaScript 里拼 eval（CSP 下 new Function 不可靠）。
 */
function pageProbe() {
  if (window.__lp3 !== undefined) return 'exists'

  const q = (selector) => {
    try {
      return document.querySelector(selector)
    } catch {
      return null
    }
  }
  const qa = (selector) => {
    try {
      return [...document.querySelectorAll(selector)]
    } catch {
      return []
    }
  }
  const visible = (el) => {
    if (!el || !el.isConnected) return false
    const st = getComputedStyle(el)
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false
    const r = el.getBoundingClientRect()
    return r.width > 1 && r.height > 1
  }
  const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms))

  /* 长任务观察（注入之后的；早期任务拿不到，报告里注明）。 */
  const longTasks = []
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longTasks.push(entry.duration)
    })
    observer.observe({ entryTypes: ['longtask'], buffered: true })
  } catch {
    /* 不支持就留空 */
  }

  function audit() {
    const all = document.querySelectorAll('*')
    let maxDepth = 0
    const stack = [[document.body, 0]]
    while (stack.length) {
      const [el, depth] = stack.pop()
      if (depth > maxDepth) maxDepth = depth
      for (const child of el.children) stack.push([child, depth + 1])
    }
    /* wrapper：无 id/testid、无直接文本、只有 1 个元素子节点的 div/span。 */
    let wrappers = 0
    for (const el of all) {
      if (el.tagName !== 'DIV' && el.tagName !== 'SPAN') continue
      if (el.id || el.hasAttribute('data-testid') || el.dataset.testid) continue
      if (el.children.length !== 1) continue
      let directText = ''
      for (const node of el.childNodes) {
        if (node.nodeType === 3) directText += node.nodeValue
      }
      if (directText.trim().length > 0) continue
      wrappers += 1
    }
    let rules = 0
    for (const sheet of document.styleSheets) {
      try {
        rules += sheet.cssRules.length
      } catch {
        /* 跨域样式表跳过 */
      }
    }
    const visibleScreens = qa('[data-lp-screen]')
      .filter(visible)
      .map((el) => el.getAttribute('data-lp-screen'))
    const routeEl = q('[data-lp-route]')
    const nav = performance.getEntriesByType('navigation')[0] || null
    return {
      nodes: all.length,
      maxDepth,
      wrappers,
      rules,
      tree: document.documentElement.dataset.lpTree ?? '',
      tier: document.documentElement.dataset.lpTier ?? '',
      density: document.documentElement.dataset.lpDensity ?? '',
      route: routeEl ? routeEl.getAttribute('data-lp-route') : null,
      screens: [...new Set(visibleScreens)],
      commits: typeof window.__lpCommits === 'number' ? window.__lpCommits : null,
      longtaskCount: longTasks.length,
      longtaskMaxMs: longTasks.length ? Math.max(...longTasks) : 0,
      fcpMs: nav ? Math.round(nav.responseStart) : null,
      domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
      loadMs: nav ? Math.round(nav.loadEventEnd) : null
    }
  }

  function evalReady(d) {
    if (!d || !d.kind) return true
    switch (d.kind) {
      case 'exists':
        return !!q(d.selector)
      case 'visible': {
        /* 选择器可能是逗号分隔的 OR 列表，任一可见即算就绪。 */
        return qa(d.selector).some(visible)
      }
      case 'hidden': {
        const el = q(d.selector)
        return !el || !visible(el)
      }
      case 'absent':
        return !q(d.selector)
      case 'screen': {
        /* 桌面树没有 data-lp-screen 标记：此时该条件不参与判定（避免误杀）。 */
        const allScreens = qa('[data-lp-screen]')
        if (allScreens.length === 0) return true
        return allScreens.some(
          (el) => el.getAttribute('data-lp-screen') === d.name && visible(el)
        )
      }
      case 'rootAttrChanged': {
        const root = document.documentElement
        return root.getAttribute(d.attr) !== d.from
      }
      case 'attrChanged': {
        const el = q(d.selector)
        return !!el && el.getAttribute(d.attr) !== d.from
      }
      case 'comicReady': {
        const img = q('[data-testid="comic-page-image"]')
        return !!img && visible(img) && img.complete && img.naturalWidth > 0
      }
      case 'readerStage': {
        /* 漫画滚动模式首图可能懒加载；舞台/阅读器宿主出现即算打开。 */
        const stage = q('[data-lp-reader-stage], [data-lp-screen="reader"], [data-lp-reader-kind]')
        return !!stage && visible(stage)
      }
      case 'settingsReady': {
        const detail = q('[data-testid="settings-group-detail"]')
        if (detail) return true
        const leaves = qa('[data-settings-leaf]')
        const mounted = qa('[data-settings-leaf-mounted="true"]')
        return leaves.length > 0 && mounted.length > 0
      }
      case 'settingsGroupIs': {
        /* 移动详情页带 data-settings-group-detail="<key>"；
           必须等到目标组真正替换旧详情，避免旧 detail 常驻导致 0ms 假阳性。 */
        const detail = q('[data-testid="settings-group-detail"]')
        return !!detail && detail.getAttribute('data-settings-group-detail') === d.key
      }
      case 'readerGone': {
        const stage = q('[data-lp-reader-stage], [data-lp-screen="reader"]')
        return !stage || !visible(stage)
      }
      case 'overlayClosed': {
        const panel = q('[data-lp-reader-panel]')
        const drawer = q('[data-lp-reader-drawer]')
        return (!panel || !visible(panel)) && (!drawer || !visible(drawer))
      }
      default:
        return false
    }
  }

  async function waitReady(descriptors, timeoutMs) {
    const deadline = performance.now() + timeoutMs
    while (performance.now() < deadline) {
      let ok = true
      for (const d of descriptors) {
        if (!evalReady(d)) {
          ok = false
          break
        }
      }
      if (ok) return performance.now()
      await sleepMs(16)
    }
    return null
  }

  function clickEl(el) {
    if (!el) return false
    el.scrollIntoView({ block: 'center', inline: 'center' })
    el.click()
    return true
  }

  async function doAction(action) {
    if (!action || !action.kind) return { result: 'noop' }
    switch (action.kind) {
      case 'click': {
        const el = q(action.selector)
        if (!el) return { result: 'missing', selector: action.selector }
        clickEl(el)
        return { result: 'ok' }
      }
      case 'clickVisible': {
        const el = qa(action.selector).find(visible)
        if (!el) return { result: 'missing', selector: action.selector }
        clickEl(el)
        return { result: 'ok' }
      }
      case 'clickBookCard': {
        /* [data-card-id] 可能是外层包裹（无 onClick），真正的 BookCard 根是 firstElementChild；
           与 tools/qa-mobile-cards.cjs 的 clickKindCard 一致。 */
        const wraps = qa('[data-card-id], [data-book-id]')
        const hit = wraps.find(
          (w) => (w.getAttribute('data-card-id') ?? w.getAttribute('data-book-id')) === action.bookId
        )
        if (!hit) return { result: 'missing', bookId: action.bookId }
        const root = hit.firstElementChild ?? hit
        clickEl(root)
        return { result: 'ok' }
      }
      case 'clickText': {
        const re = new RegExp(action.text, 'i')
        const candidates = qa(action.selector).filter(visible)
        const el = candidates.find((node) => re.test((node.textContent || '').replace(/\s+/g, ' ').trim()))
        if (!el) return { result: 'missing', text: action.text }
        clickEl(el)
        return { result: 'ok' }
      }
      case 'clickAria': {
        const re = new RegExp(action.label, 'i')
        const el = qa('button[aria-label]').find(
          (node) => visible(node) && re.test(node.getAttribute('aria-label') || '')
        )
        if (!el) return { result: 'missing', label: action.label }
        clickEl(el)
        return { result: 'ok' }
      }
      case 'tripleNav': {
        /* 移动树三合一：先点 dock，等分段条出现再点目标段（轮询，不固定 sleep）。 */
        const dock = q(action.dockSelector)
        if (!dock) return { result: 'missing', selector: action.dockSelector }
        clickEl(dock)
        const deadline = performance.now() + 3000
        while (performance.now() < deadline) {
          const seg = q(`[data-lp-workbench="${action.segment}"]`)
          if (seg) {
            clickEl(seg)
            return { result: 'ok' }
          }
          await sleepMs(16)
        }
        return { result: 'missing', segment: action.segment }
      }
      case 'settingsGroup': {
        /* 移动树：详情页先返回组列表，再点目标组；桌面树直接点停靠项。
           返回键实际为 mobile-back（MobilePageHeader.tsx:106）。 */
        const back = q('[data-testid="mobile-back"], [data-testid="settings-back"]')
        if (back && visible(back)) {
          back.click()
          /* 等组列表真正挂载再点，不用固定 220ms 地板（否则会被计入耗时）。 */
          const listDeadline = performance.now() + 2000
          while (performance.now() < listDeadline) {
            if (document.querySelectorAll('[data-settings-group]').length > 0) break
            await sleepMs(16)
          }
        }
        const el = q(action.selector)
        if (!el) return { result: 'missing', selector: action.selector }
        clickEl(el)
        return { result: 'ok' }
      }
      case 'setSelect': {
        const el = q(action.selector)
        if (!el) return { result: 'missing', selector: action.selector }
        el.scrollIntoView({ block: 'center' })
        el.value = action.value
        el.dispatchEvent(new Event('change', { bubbles: true }))
        return { result: 'ok', value: el.value }
      }
      case 'key': {
        const target = document.activeElement || document.body
        target.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: action.key,
            code: action.key === 'ArrowRight' ? 'ArrowRight' : action.key,
            bubbles: true,
            cancelable: true
          })
        )
        return { result: 'ok' }
      }
      case 'comicTurn': {
        /* 桌面默认方向键；触控档的横滑由 Node 侧失败后补，这里只发键盘。 */
        const target = document.activeElement || document.body
        target.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true })
        )
        return { result: 'ok' }
      }
      case 'closeReaderOverlay': {
        const close = q(
          '[data-lp-reader-panel] button[aria-label*="关闭"], [data-testid="reader-panel-close"], [data-lp-drawer-handle]'
        )
        if (close) {
          clickEl(close)
          return { result: 'ok', via: 'close' }
        }
        const toggle = q(
          '[data-lp-reader-action="right-panel"], [data-testid="reader-compact-display"], [data-testid="reader-tool-sheet-toggle"]'
        )
        if (toggle) {
          clickEl(toggle)
          return { result: 'ok', via: 'toggle' }
        }
        return { result: 'missing' }
      }
      case 'sleep':
        await sleepMs(action.ms || 0)
        return { result: 'ok' }
      default:
        return { result: 'unknown', kind: action.kind }
    }
  }

  async function run(spec) {
    const timeout = spec.timeout || 30000
    const ready = Array.isArray(spec.ready) ? spec.ready : []
    /* attrChanged 类条件需要动作前的基准值。 */
    const prepared = ready.map((d) => {
      if (d.kind === 'rootAttrChanged') {
        return { ...d, from: document.documentElement.getAttribute(d.attr) }
      }
      if (d.kind === 'attrChanged') {
        const el = q(d.selector)
        return { ...d, from: el ? el.getAttribute(d.attr) : null }
      }
      return d
    })
    const t0 = performance.now()
    let actionOutcome
    try {
      actionOutcome = await doAction(spec.action)
    } catch (error) {
      actionOutcome = { result: 'error', error: String(error && error.message ? error.message : error) }
    }
    const readyAt = await waitReady(prepared, timeout)
    const t1 = performance.now()
    /* 强制一次布局，把样式失效 / 重排成本逼出来（不声称等于真实绘制帧）。 */
    let forceLayoutMs = null
    try {
      const fl0 = performance.now()
      void document.body.offsetHeight
      forceLayoutMs = Number((performance.now() - fl0).toFixed(3))
    } catch {
      forceLayoutMs = null
    }
    if (spec.settleAfter) await sleepMs(spec.settleAfter)
    return {
      ms: readyAt === null ? null : Number((readyAt - t0).toFixed(2)),
      actionMs: Number((t1 - t0).toFixed(2)),
      timedOut: readyAt === null,
      actionResult: actionOutcome && actionOutcome.result,
      actionError: actionOutcome && actionOutcome.error ? actionOutcome.error : null,
      forceLayoutMs,
      audit: audit()
    }
  }

  function check(descriptors) {
    return descriptors.every((d) => evalReady(d))
  }

  /* 切档采样：在 resize 前安装，记录 html 属性变化、旧壳移除、新壳挂载与瞬时计数。 */
  let switchSampler = null
  function installSwitchSampler() {
    const start = performance.now()
    const root = document.documentElement
    let attrChangedAt = null
    let oldRemovedAt = null
    let newAddedAt = null
    let oldRoute = q('[data-lp-route]')
    const oldTree = root.dataset.lpTree || ''
    let maxTreeAttrCount = 1
    let maxScreenDedup = 0
    const counts = () => {
      maxTreeAttrCount = Math.max(maxTreeAttrCount, qa('[data-lp-tree]').length)
      const screens = qa('[data-lp-screen]').filter(visible).map((e) => e.getAttribute('data-lp-screen'))
      maxScreenDedup = Math.max(maxScreenDedup, new Set(screens).size)
    }
    const attrObserver = new MutationObserver(() => {
      if (attrChangedAt === null && root.dataset.lpTree !== oldTree) {
        attrChangedAt = performance.now() - start
      }
      counts()
    })
    attrObserver.observe(root, { attributes: true, attributeFilter: ['data-lp-tree', 'data-lp-tier', 'data-lp-density'] })
    const shellSelector = '[data-lp-route], [data-lp-tree-root], [data-lp-mobile-main], [data-lp-main]'
    const bodyObserver = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.removedNodes) {
          if (node.nodeType !== 1) continue
          if (node.matches?.(shellSelector) || node.querySelector?.(shellSelector)) {
            if (oldRemovedAt === null) oldRemovedAt = performance.now() - start
          }
        }
        for (const node of mutation.addedNodes) {
          if (node.nodeType !== 1) continue
          if (node.matches?.(shellSelector) || node.querySelector?.(shellSelector)) {
            if (newAddedAt === null) newAddedAt = performance.now() - start
          }
        }
      }
      counts()
    })
    bodyObserver.observe(document.body, { childList: true, subtree: true })
    const timer = setInterval(counts, 16)
    switchSampler = {
      start,
      oldTree,
      oldRoutePresent: !!oldRoute,
      attrObserver,
      bodyObserver,
      timer,
      collect() {
        clearInterval(timer)
        attrObserver.disconnect()
        bodyObserver.disconnect()
        counts()
        const newRoute = q('[data-lp-route]')
        return {
          elapsedMs: Number((performance.now() - start).toFixed(2)),
          oldTree,
          newTree: root.dataset.lpTree || '',
          attrChangedAt: attrChangedAt === null ? null : Number(attrChangedAt.toFixed(2)),
          oldShellRemovedAt: oldRemovedAt === null ? null : Number(oldRemovedAt.toFixed(2)),
          newShellAddedAt: newAddedAt === null ? null : Number(newAddedAt.toFixed(2)),
          newShellPresent: !!newRoute,
          maxTreeAttrCount,
          maxVisibleScreenDedup: maxScreenDedup,
          nodesBefore: oldRoute ? oldRoute.querySelectorAll('*').length : null,
          nodesAfter: newRoute ? newRoute.querySelectorAll('*').length : null
        }
      }
    }
    return { start: Number(start.toFixed(2)) }
  }

  function collectSwitchSample() {
    return switchSampler ? switchSampler.collect() : null
  }

  window.__lp3 = { audit, run, check, installSwitchSampler, collectSwitchSample }
  return 'ok'
}

/* ------------------------------------------------------------- Node 侧流程 */

app.whenReady().then(async () => {
  const startedAt = new Date().toISOString()
  const results = []
  const screens = []
  const treeSwitches = []
  const skipped = []
  const errors = []
  const viewportMeta = []
  let win = null
  let wc = null
  let lastFinishLoadAt = 0

  const record = (entry) => {
    results.push(entry)
    const tag = entry.ok ? 'ok  ' : 'FAIL'
    console.log(
      `[perf3] ${tag} ${entry.viewport || '-'} ${entry.tree || '-'} ${entry.path}` +
        ` median=${entry.medianMs ?? 'null'} p95=${entry.p95Ms ?? 'null'}` +
        ` nodes=${entry.nodes ?? '-'} depth=${entry.maxDepth ?? '-'} rules=${entry.rules ?? '-'}` +
        (entry.note ? ` :: ${entry.note}` : '')
    )
  }
  const skip = (tree, viewport, path, reason) => {
    skipped.push({ tree, viewport, path, reason })
    console.log(`[perf3] SKIP ${viewport} ${path} :: ${reason}`)
  }

  /* 长任务每完成一个视口就增量落盘；最终 payload 会覆盖为完整版。 */
  const writePartial = (phase) => {
    try {
      const partial = mergePayload({
        schema: 'v18-perf-3tree/1',
        partial: true,
        phase,
        startedAt,
        updatedAt: new Date().toISOString(),
        appEntry: APP_ENTRY,
        electron: process.versions.electron,
        node: process.versions.node,
        chrome: process.versions.chrome,
        machine: {
          cpus: os.cpus().length,
          model: os.cpus()[0]?.model ?? '',
          totalMemMB: Math.round(os.totalmem() / 1024 / 1024)
        },
        iterations: ITER,
        viewports: viewportMeta,
        results,
        screens,
        treeSwitches,
        skipped,
        errors
      })
      fs.writeFileSync(OUT_FILE, JSON.stringify(partial, null, 2))
    } catch {
      /* 增量写失败不影响主流程 */
    }
  }

  try {
    win = await waitForWindow()
    wc = win.webContents
    wc.setBackgroundThrottling(false)
    win.setOpacity(0.02)
    win.setPosition(10, 10)
    win.setMinimumSize(1, 1)
    wc.on('did-finish-load', () => {
      lastFinishLoadAt = Date.now()
    })

    const raw = (code) => wc.executeJavaScript(code, true)
    const page = (statements) => wc.executeJavaScript(`(async () => { ${statements} })()`, true)

    await waitFor(() => page('return typeof window.reader === "object"').catch(() => false), 60000, 'preload')
    await waitFor(
      () =>
        page(
          `return !!document.querySelector('[data-rail="library"], [data-lp-dock-item][data-dock-key="library"]')`
        ).catch(() => false),
      60000,
      '外壳导航'
    )
    await raw(`(${pageProbe.toString()})()`)
    await waitFor(() => page('return typeof window.__lp3 === "object"'), 15000, '探针')

    /* 书库首屏就绪判据（桌面 shelf-scroller / 移动 library-scroller，且无 boot 骨架）。 */
    const libraryReady = () =>
      page(`return window.__lp3.check([
        {kind:'visible', selector:'[data-testid="shelf-scroller"], [data-testid="library-scroller"]'},
        {kind:'absent', selector:'[data-testid="shelf-booting"]'},
        {kind:'absent', selector:'[data-testid="mobile-shell-skeleton"]'}
      ])`).catch(() => false)

    await waitFor(libraryReady, 120000, '书库首屏')
    const coldBootMs = Date.now() - bootStartedAt
    console.log(`[perf3] 冷启动（进程就绪→书库可交互）${coldBootMs}ms`)

    const audit = async () => {
      try {
        return await page('return window.__lp3.audit()')
      } catch (error) {
        return { error: String(error && error.message ? error.message : error) }
      }
    }

    const runSpec = async (spec) => {
      try {
        return await page(`return window.__lp3.run(${JSON.stringify(spec)})`)
      } catch (error) {
        return {
          ms: null,
          timedOut: true,
          actionResult: 'error',
          actionError: String(error && error.message ? error.message : error),
          audit: null
        }
      }
    }

    const currentTree = async () => (await audit()).tree || ''

    /* reload / 渲染进程崩溃后探针会丢，按需重注入。 */
    const ensureProbe = async () => {
      const ok = await page('return typeof window.__lp3 === "object"').catch(() => false)
      if (ok) return true
      await raw(`(${pageProbe.toString()})()`)
      await waitFor(
        () => page('return typeof window.__lp3 === "object"').catch(() => false),
        15000,
        '探针重注入'
      )
      return true
    }

    /* 任意树的主区可见（切档后不一定在书库）。 */
    const mainReady = () =>
      page(
        `return window.__lp3.check([{kind:'visible', selector:'[data-lp-main], [data-lp-mobile-main], [data-lp-reader-stage], [data-lp-screen]'}])`
      ).catch(() => false)

    /* 各屏就绪条件。 */
    const READY = {
      library: [
        { kind: 'visible', selector: '[data-testid="shelf-scroller"], [data-testid="library-scroller"]' },
        { kind: 'absent', selector: '[data-testid="shelf-booting"]' }
      ],
      continue: [
        { kind: 'visible', selector: '[data-testid="continue-page"]' },
        { kind: 'screen', name: 'continue' }
      ],
      notes: [
        { kind: 'visible', selector: '[data-testid="notes-page"]' },
        { kind: 'screen', name: 'notes' }
      ],
      organize: [
        {
          kind: 'visible',
          selector:
            '[data-testid="tag-panel"], [data-testid="collection-panel"], [data-testid="organize-health-page"], [data-testid="organize-landing-page"], [data-testid="organize-tags-page"], [data-testid="organize-collections-page"], [data-lp-screen="organize"]'
        }
      ],
      stats: [
        { kind: 'visible', selector: '[data-testid="stats-page"]' },
        { kind: 'screen', name: 'stats' }
      ],
      settings: [
        {
          kind: 'visible',
          selector:
            '[data-testid="settings-page"], [data-testid="settings-groups"], [data-testid="settings-leaves"], [data-testid="settings-pane"]'
        }
      ]
    }
    const DOCK_KEY = { library: 'library', continue: 'continue', notes: 'triple', organize: 'triple', stats: 'triple', settings: 'settings' }
    const TRIPLE_SEG = { notes: 'notes', organize: 'organize', stats: 'stats' }
    const skippedOnce = new Set()
    const skipOnce = (tree, viewport, path, reason) => {
      const dedup = `${viewport}|${path}`
      if (skippedOnce.has(dedup)) return
      skippedOnce.add(dedup)
      skip(tree, viewport, path, reason)
    }

    /** 各树一级导航选择器。tablet 为第十八批新树，控件名按 tablet-rail-* 预留。 */
    const railSelectorFor = (tree, key) => {
      if (tree === 'desktop') return `[data-rail="${key}"]`
      if (tree === 'tablet')
        return `[data-testid="tablet-rail-${key}"], [data-tablet-rail="${key}"], [data-testid^="tablet-rail"][data-key="${key}"]`
      return `[data-lp-dock-item][data-dock-key="${DOCK_KEY[key]}"]`
    }

    /** 只导航、不计时；已在目标屏则直接返回。 */
    const ensureScreen = async (key, viewport) => {
      const readyNow = await page(`return window.__lp3.check(${JSON.stringify(READY[key])})`).catch(() => false)
      if (readyNow) return 'already'
      const tree = await currentTree()
      if (tree === 'tablet') {
        const hasTabletRail = await page(
          `return !!document.querySelector('[data-testid^="tablet-rail-"], [data-lp-tablet-rail], [data-tablet-rail]')`
        )
        if (!hasTabletRail) {
          skipOnce('tablet', viewport, `nav.${key}`, 'tablet 树/tablet-rail-* 未实现（v17 基线），回退 mobile dock')
        }
      }
      const selector = railSelectorFor(tree, key)
      const clickResult = await page(`
        const el = document.querySelector(${JSON.stringify(selector)})
        if (!el) return 'missing:' + ${JSON.stringify(selector)}
        el.click()
        return 'clicked'
      `)
      /* 仅移动树的三合一需要点页内分段；桌面/平板是直接落点。 */
      if (tree === 'mobile' && TRIPLE_SEG[key]) {
        const segDeadline = Date.now() + 3000
        while (Date.now() < segDeadline) {
          const clicked = await page(`
            const seg = document.querySelector('[data-lp-workbench="${TRIPLE_SEG[key]}"]')
            if (seg) { seg.click(); return true }
            return false
          `)
          if (clicked) break
          await sleep(16)
        }
      }
      const deadline = Date.now() + 30000
      while (Date.now() < deadline) {
        const ok = await page(`return window.__lp3.check(${JSON.stringify(READY[key])})`).catch(() => false)
        if (ok) return clickResult
        await sleep(120)
      }
      throw new Error(`导航超时：${key}（${clickResult}）`)
    }

    const pushScreenAudit = async (viewport, expectedTree, key) => {
      const a = await audit()
      if (!a || a.error) return
      const screenName = key === 'library' ? 'library' : key
      const dedupKey = `${viewport.label}|${screenName}`
      const row = {
        viewport: viewport.label,
        expectedTree,
        actualTree: a.tree,
        screen: screenName,
        route: a.route,
        nodes: a.nodes,
        maxDepth: a.maxDepth,
        wrappers: a.wrappers,
        rules: a.rules,
        longtaskCount: a.longtaskCount,
        longtaskMaxMs: round2(a.longtaskMaxMs),
        visibleScreens: a.screens,
        tier: a.tier,
        density: a.density
      }
      const idx = screens.findIndex((s) => s.dedupKey === dedupKey)
      if (idx >= 0) screens[idx] = { ...row, dedupKey }
      else screens.push({ ...row, dedupKey })
    }

    /* ------------------------------------------------------- 视口切换 */

    const measureResize = async (vp, previousLabel) => {
      await ensureProbe()
      const before = await audit()
      await page('return window.__lp3.installSwitchSampler()')
      const t0 = Date.now()
      win.setContentSize(vp.width, vp.height)
      /* 等 html 树属性稳定（v17 断点 1024；820 仍 mobile）。 */
      let stable = 0
      let lastTree = ''
      const deadline = Date.now() + 15000
      while (Date.now() < deadline) {
        const a = await audit()
        if (a.tree === lastTree && a.tree) stable += 1
        else {
          stable = 0
          lastTree = a.tree
        }
        if (stable >= 3) break
        await sleep(80)
      }
      /* 等新树主区可见（不含异步 IPC 数据填充）。 */
      let interactiveMs = null
      const readyDeadline = Date.now() + 30000
      while (Date.now() < readyDeadline) {
        if (await mainReady()) {
          interactiveMs = Date.now() - t0
          break
        }
        await sleep(100)
      }
      await sleep(300) // 等首屏提交稳定
      const sample = await page('return window.__lp3.collectSwitchSample()')
      const after = await audit()
      const expected = expectedTreeForWidth(vp.width)
      const row = {
        fromViewport: previousLabel ?? null,
        toViewport: vp.label,
        width: vp.width,
        height: vp.height,
        expectedTree: expected,
        actualTree: after.tree,
        treeChanged: before.tree !== after.tree,
        resizeWallMs: Date.now() - t0,
        mainInteractiveMs: interactiveMs,
        attrChangedAtMs: sample?.attrChangedAt ?? null,
        oldShellRemovedAtMs: sample?.oldShellRemovedAt ?? null,
        newShellAddedAtMs: sample?.newShellAddedAt ?? null,
        maxTreeAttrCount: sample?.maxTreeAttrCount ?? null,
        maxVisibleScreenDedup: sample?.maxVisibleScreenDedup ?? null,
        nodesBefore: sample?.nodesBefore ?? before.nodes ?? null,
        nodesAfter: sample?.nodesAfter ?? after.nodes ?? null,
        note:
          expected !== after.tree
            ? `期望 ${expected} 树，实际 ${after.tree}（v17 仅 desktop/mobile 两树，断点 1024）`
            : null
      }
      treeSwitches.push(row)
      console.log(
        `[perf3] switch ${previousLabel ?? '-'} -> ${vp.label} expected=${expected} actual=${after.tree}` +
          ` attr=${row.attrChangedAtMs} oldUnmount=${row.oldShellRemovedAtMs} newMount=${row.newShellAddedAtMs}` +
          ` treeAttrMax=${row.maxTreeAttrCount} screenDedupMax=${row.maxVisibleScreenDedup}`
      )
      return row
    }

    const RELOAD_PER_VIEWPORT = process.env.LP_PERF_RELOAD === '1'

    const recordBoot = async (vp, cold, switchRow) => {
      if (cold) {
        viewportMeta.push({
          viewport: vp.label,
          expectedTree: vp.expectedTree,
          actualTree: (await audit()).tree,
          boot: {
            mode: 'cold-process',
            processToInteractiveMs: coldBootMs,
            didFinishLoadToInteractiveMs: null,
            note: '进程启动→书库可交互（含主进程启动、IPC 首拉与 React 首屏）；did-finish-load 未单独留存'
          }
        })
        return
      }
      if (!RELOAD_PER_VIEWPORT) {
        viewportMeta.push({
          viewport: vp.label,
          expectedTree: vp.expectedTree,
          actualTree: (await audit()).tree,
          boot: {
            mode: 'resize',
            resizeToInteractiveMs: switchRow?.mainInteractiveMs ?? null,
            note:
              '默认不 reload：resize 后等新树主区可见（不含异步 IPC 数据填充）；LP_PERF_RELOAD=1 可改为每视口 reload 测冷渲染'
          }
        })
        return
      }
      const finishPromise = new Promise((resolve) => {
        const handler = () => {
          wc.removeListener('did-finish-load', handler)
          resolve(Date.now())
        }
        wc.on('did-finish-load', handler)
      })
      const reloadStart = Date.now()
      await wc.reload()
      const finishAt = await finishPromise
      await waitFor(libraryReady, 120000, `书库首屏 reload ${vp.label}`)
      await ensureProbe()
      const interactiveAt = Date.now()
      const a = await audit()
      viewportMeta.push({
        viewport: vp.label,
        expectedTree: vp.expectedTree,
        actualTree: a.tree,
        boot: {
          mode: 'reload',
          reloadToInteractiveMs: interactiveAt - reloadStart,
          didFinishLoadToInteractiveMs: interactiveAt - finishAt,
          note: 'reload 后 did-finish-load→书库可交互（含 IPC 首拉与 React 首屏）'
        }
      })
      console.log(
        `[perf3] boot reload ${vp.label}: reload→交互 ${interactiveAt - reloadStart}ms, did-finish→交互 ${interactiveAt - finishAt}ms`
      )
    }

    /* ------------------------------------------------------- 阅读器 */

    const pickLocalComic = async () => {
      const books = await page('return window.reader.library.list()').catch(() => [])
      const sources = await page('return window.reader.sources.list()').catch(() => [])
      const localIds = new Set(sources.filter((s) => s.kind === 'local').map((s) => s.id))
      const comic = books.find((b) => b && b.kind === 'comic' && localIds.has(b.sourceId))
      return comic ? { id: comic.id, title: comic.title } : null
    }

    const ensureComicCategory = async (tree) => {
      if (tree === 'desktop') {
        const clicked = await runSpec({
          action: { kind: 'clickText', selector: '[data-sub-item]', text: '(漫画|漫畫|Comics|コミック)' },
          ready: [],
          timeout: 8000
        })
        if (clicked.actionResult !== 'ok') {
          /* 桌面二级栏可能已在漫画分类，或选择器不同；不致命，继续找卡。 */
        }
        await sleep(500)
        return
      }
      /* 移动树：优先直接点分类胶囊；没有就开筛选面板。 */
      const direct = await page(`
        const chip = document.querySelector('[data-testid="shelf-category-comic"]')
        if (chip && chip.offsetParent !== null) { chip.click(); return 'chip' }
        return ''
      `)
      if (direct === 'chip') {
        await sleep(700)
        return
      }
      await page(`const open = document.querySelector('[data-testid="shelf-filter-open"]'); if (open) open.click(); return true`)
      await sleep(500)
      await runSpec({
        action: { kind: 'clickText', selector: '[data-filter-section="category"] button', text: '(漫画|漫畫|Comics|コミック)' },
        ready: [],
        timeout: 8000
      })
      await sleep(300)
      await page(`const done = document.querySelector('[data-testid="shelf-filter-done"]'); if (done) done.click(); return true`)
      await sleep(900)
    }

    const runReaderPhase = async (vp, expectedTree) => {
      if (SKIP_READER) {
        skip(vp.actualTree || 'unknown', vp.label, 'reader.*', 'LP_PERF_SKIP_READER=1')
        return
      }
      const comic = await pickLocalComic()
      if (!comic) {
        skip('unknown', vp.label, 'reader.open.comic', '本地书源没有 kind=comic 的书（fixture 限制）')
        return
      }
      await ensureScreen('library', vp)
      await sleep(400)
      const treeBefore = await currentTree()

      /* 先看当前 DOM 有没有目标卡；没有再按树切漫画分类（移动直接点胶囊，
         与 qa-mobile-cards.openLocalBookOfKind 一致，避免误开筛选面板）。 */
      let cardPresent = await page(
        `return !!document.querySelector('[data-book-id="${comic.id}"], [data-card-id="${comic.id}"]')`
      )
      if (!cardPresent && treeBefore === 'mobile') {
        const chip = await page(`
          const c = document.querySelector('[data-testid="shelf-category-comic"]')
          if (c && c.offsetParent !== null) { c.click(); return 'chip' }
          return ''
        `)
        if (chip === 'chip') {
          await sleep(1200)
          cardPresent = await page(
            `return !!document.querySelector('[data-book-id="${comic.id}"], [data-card-id="${comic.id}"]')`
          )
        }
      }
      if (!cardPresent && treeBefore === 'desktop') {
        await ensureComicCategory('desktop')
        await sleep(700)
        cardPresent = await page(
          `return !!document.querySelector('[data-book-id="${comic.id}"], [data-card-id="${comic.id}"]')`
        )
      }
      if (!cardPresent) {
        skip(
          treeBefore,
          vp.label,
          'reader.open.comic',
          `漫画《${comic.title}》不在当前分类/分页 DOM 中（虚拟化或分类未选中），未翻页`
        )
        return
      }

      const openSpec = {
        action: { kind: 'clickBookCard', bookId: comic.id },
        ready: [{ kind: 'readerStage' }],
        timeout: 45000
      }
      /* 热身开/退。 */
      const warm = await runSpec(openSpec)
      if (warm.ms === null || warm.timedOut) {
        record({
          tree: treeBefore,
          expectedTree,
          actualTree: treeBefore,
          viewport: vp.label,
          path: 'reader.open.comic',
          metric: 'medianMs',
          medianMs: null,
          p95Ms: null,
          n: 0,
          nodes: null,
          maxDepth: null,
          rules: null,
          ok: false,
          note: `热身打开失败：${warm.actionError || 'readerStage 超时'}`
        })
        return
      }
      await sleep(treeBefore === 'mobile' ? 1200 : 500)
      await page(`const b = document.querySelector('[data-testid="reader-back"]'); if (b) b.click(); return true`)
      await waitFor(() => page(`return window.__lp3.check([{kind:'visible',selector:'[data-testid="shelf-scroller"],[data-testid="library-scroller"]'}])`), 20000, '退出阅读器')
      await sleep(500)

      const openSamples = []
      const exitSamples = []
      const openAudits = []
      let openError = null
      for (let i = 0; i < ITER; i += 1) {
        await ensureScreen('library', vp)
        await sleep(250)
        const opened = await runSpec(openSpec)
        if (opened.ms !== null && !opened.timedOut) {
          openSamples.push(opened.ms)
          openAudits.push(opened.audit)
        } else {
          openError = opened.actionError || 'readerStage 超时'
          break
        }
        await sleep(300)
        const exitSpec = {
          action: { kind: 'click', selector: '[data-testid="reader-back"]' },
          ready: [{ kind: 'visible', selector: '[data-testid="shelf-scroller"], [data-testid="library-scroller"]' }],
          timeout: 20000
        }
        const exited = await runSpec(exitSpec)
        if (exited.ms !== null && !exited.timedOut) exitSamples.push(exited.ms)
        await sleep(350)
      }
      const openSt = stats(openSamples)
      const exitSt = stats(exitSamples)
      const openAudit = openAudits[openAudits.length - 1]
      record({
        tree: await currentTree(),
        expectedTree,
        actualTree: await currentTree(),
        viewport: vp.label,
        path: 'reader.open.comic',
        metric: 'medianMs',
        medianMs: openSt.median,
        p95Ms: openSt.p95,
        n: openSt.n,
        nodes: openAudit?.nodes ?? null,
        maxDepth: openAudit?.maxDepth ?? null,
        rules: openAudit?.rules ?? null,
        wrappers: openAudit?.wrappers ?? null,
        ok: openSt.n > 0,
        note:
          openSt.n > 0
            ? `漫画《${comic.title}》本地打开（readerStage 出现，不含首图解码）`
            : `打开失败：${openError || '未知'}`
      })
      if (openSt.n === 0) {
        skip(treeBefore, vp.label, 'reader.flip', '漫画未成功打开，跳过翻页/面板')
        return
      }
      record({
        tree: await currentTree(),
        expectedTree,
        actualTree: await currentTree(),
        viewport: vp.label,
        path: 'reader.exit',
        metric: 'medianMs',
        medianMs: exitSt.median,
        p95Ms: exitSt.p95,
        n: exitSt.n,
        nodes: null,
        maxDepth: null,
        rules: null,
        ok: exitSt.n > 0,
        note: exitSt.n > 0 ? '点 reader-back 到书库可交互' : '退出超时/失败'
      })

      /* 最后一次打开做翻页与面板。 */
      await ensureScreen('library', vp)
      await sleep(300)
      const lastOpen = await runSpec(openSpec)
      if (lastOpen.timedOut) {
        skip(await currentTree(), vp.label, 'reader.flip', '最后一次打开漫画超时，跳过翻页/面板')
        return
      }
      await sleep(600)

      /* 翻页：热身 1 次 + ITER 次。
         判据优先读阅读器公布的语义当前页 data-lp-comic-page（虚拟滚动列表的 DOM 会
         因为 overscan 在视口上方多挂前后页，取「第一个 comic-page-image」的 src 会被
         异步尺寸补齐后的 overscan 误判成换图/未换图）。旧内核没有该属性时回退到 src。 */
      const flipSamples = []
      let flipFail = null
      const semanticState = () =>
        page(`const el=document.querySelector('[data-lp-comic-scroll][data-lp-comic-page], [data-lp-comic-pager][data-lp-comic-page]'); if(!el) return null; const cur=Number(el.getAttribute('data-lp-comic-page')); const raw=el.getAttribute('data-lp-comic-page-count') ?? el.getAttribute('data-page-count'); return { cur, count: raw == null ? null : Number(raw) }`)
      const semanticPage = async () => {
        const st = await semanticState()
        return st && Number.isFinite(st.cur) ? String(st.cur) : null
      }
      const semanticFlipReady = () =>
        page(`return !!document.querySelector('[data-lp-comic-scroll][data-lp-comic-page], [data-lp-comic-pager][data-lp-comic-page]')`)
      const useSemantic = await semanticFlipReady()
      let prevSrc = useSemantic
        ? await semanticPage()
        : await page(`const i=document.querySelector('[data-testid="comic-page-image"]'); return i?i.getAttribute('src'):null`)
      for (let i = 0; i < ITER + 1; i += 1) {
        /* 进度会在多次基准运行间累积：若已停在最后一页，ArrowRight 本来就不会换页。
           先按一次 ArrowLeft（不计时）退离末页，再测「上一次翻页」的响应。 */
        if (useSemantic) {
          const st = await semanticState()
          if (st && Number.isFinite(st.cur) && Number.isFinite(st.count) && st.cur >= st.count - 1) {
            const backFrom = String(st.cur)
            await runSpec({ action: { kind: 'key', key: 'ArrowLeft' }, ready: [{ kind: 'attrChanged', selector: '[data-lp-comic-scroll][data-lp-comic-page], [data-lp-comic-pager][data-lp-comic-page]', attr: 'data-lp-comic-page' }], timeout: 3000 }).catch(() => null)
            const st2 = await semanticState()
            if (!st2 || String(st2.cur) === backFrom) await sleep(120)
          }
        }
        const r = useSemantic
          ? await runSpec({
              action: { kind: 'comicTurn' },
              ready: [{ kind: 'attrChanged', selector: '[data-lp-comic-scroll][data-lp-comic-page], [data-lp-comic-pager][data-lp-comic-page]', attr: 'data-lp-comic-page' }],
              timeout: 8000
            })
          : await runSpec({
              action: { kind: 'comicTurn' },
              ready: [{ kind: 'attrChanged', selector: '[data-testid="comic-page-image"]', attr: 'src' }],
              timeout: 8000
            })
        if (r.ms !== null && !r.timedOut) {
          if (i > 0) flipSamples.push(r.ms)
          prevSrc = useSemantic
            ? await semanticPage()
            : await page(`const i=document.querySelector('[data-testid="comic-page-image"]'); return i?i.getAttribute('src'):null`)
        } else if (i > 0) {
          flipFail = r.actionError || (useSemantic ? '方向键翻页未换页（阅读器当前页标记未变）' : '方向键翻页未换图（默认上下滚动模式下常见，见 docs/PERF.md）')
          break
        }
        await sleep(120)
      }
      const flipSt = stats(flipSamples)
      record({
        tree: await currentTree(),
        expectedTree,
        actualTree: await currentTree(),
        viewport: vp.label,
        path: 'reader.flip.next',
        metric: 'medianMs',
        medianMs: flipSt.median,
        p95Ms: flipSt.p95,
        n: flipSt.n,
        nodes: lastOpen.audit?.nodes ?? null,
        maxDepth: lastOpen.audit?.maxDepth ?? null,
        rules: lastOpen.audit?.rules ?? null,
        ok: flipSt.n > 0,
        note: flipFail || (flipSt.n > 0 ? 'ArrowRight 换图' : '未量到翻页')
      })

      /* 面板 / 工具抽屉：桌面右面板（data-lp-reader-action=right-panel），
         移动底部“显示”抽屉（reader-compact-display）。先点舞台中央唤出 chrome。 */
      const tree = await currentTree()
      const openSelector =
        tree === 'mobile'
          ? '[data-testid="reader-compact-display"]'
          : '[data-lp-reader-action="right-panel"]'
      /* 仅当目标控件当前不可见时才点舞台唤出 chrome：刚翻完页 bumpChrome 已把工具条
         叫出来，此时再点舞台中心反而会把 chrome 收起（桌面 HUD 的点击语义），
         导致随后点 right-panel 超时被跳过。 */
      const revealNeeded = await page(`
        const el = document.querySelector(${JSON.stringify(openSelector)})
        if (!el || !el.isConnected) return true
        const st = getComputedStyle(el)
        const r = el.getBoundingClientRect()
        const visible = st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) > 0.05 && r.width > 1 && r.height > 1
        return !visible
      `)
      if (revealNeeded) {
        await page(`const s=document.querySelector('[data-lp-reader-stage]'); if(s) s.click(); return true`)
        await sleep(450)
      } else {
        await sleep(120)
      }
      const openPanelSpec = {
        action: { kind: 'clickVisible', selector: openSelector },
        ready: [{ kind: 'visible', selector: '[data-lp-reader-panel], [data-lp-reader-drawer]' }],
        timeout: 8000
      }
      const closePanelSpec = {
        action: { kind: 'closeReaderOverlay' },
        ready: [{ kind: 'overlayClosed' }],
        timeout: 8000
      }
      const warmOpen = await runSpec(openPanelSpec)
      if (warmOpen.ms === null || warmOpen.timedOut) {
        skip(tree, vp.label, 'reader.panel', `面板打开失败：${warmOpen.actionError || '超时/控件不可见'}`)
      } else {
        await runSpec(closePanelSpec)
        await sleep(200)
        const openSamples = []
        const closeSamples = []
        let panelAudit = null
        let panelErr = null
        for (let i = 0; i < ITER; i += 1) {
          const o = await runSpec(openPanelSpec)
          if (o.ms !== null && !o.timedOut) {
            openSamples.push(o.ms)
            panelAudit = o.audit
          } else {
            panelErr = o.actionError || '打开超时'
          }
          await sleep(150)
          const c = await runSpec(closePanelSpec)
          if (c.ms !== null && !c.timedOut) closeSamples.push(c.ms)
          else if (!panelErr) panelErr = c.actionError || '关闭超时'
          await sleep(150)
        }
        const openSt = stats(openSamples)
        const closeSt = stats(closeSamples)
        record({
          tree,
          expectedTree,
          actualTree: tree,
          viewport: vp.label,
          path: 'reader.panel.open',
          metric: 'medianMs',
          medianMs: openSt.median,
          p95Ms: openSt.p95,
          n: openSt.n,
          nodes: panelAudit?.nodes ?? null,
          maxDepth: panelAudit?.maxDepth ?? null,
          rules: panelAudit?.rules ?? null,
          wrappers: panelAudit?.wrappers ?? null,
          ok: openSt.n > 0,
          note: panelErr || (tree === 'mobile' ? '移动底部抽屉' : '桌面右侧设置面板')
        })
        record({
          tree,
          expectedTree,
          actualTree: tree,
          viewport: vp.label,
          path: 'reader.panel.close',
          metric: 'medianMs',
          medianMs: closeSt.median,
          p95Ms: closeSt.p95,
          n: closeSt.n,
          nodes: null,
          maxDepth: null,
          rules: null,
          ok: closeSt.n > 0,
          note: panelErr || '关闭面板/抽屉'
        })
      }

      /* 退出阅读器回书库。 */
      await page(`const b = document.querySelector('[data-testid="reader-back"]'); if (b) b.click(); return true`)
      await waitFor(
        () => page(`return window.__lp3.check([{kind:'visible',selector:'[data-testid="shelf-scroller"],[data-testid="library-scroller"]'}])`),
        20000,
        '退出阅读器'
      ).catch(() => {})
    }

    /* ------------------------------------------------------- 设置 / 主题 */

    const runSettingsPhase = async (vp, expectedTree) => {
      await ensureScreen('settings', vp)
      await sleep(500)
      const tree = await currentTree()

      /* 切组：reading <-> appearance 双向。
         桌面点停靠栏；移动详情页先返回组列表再点组（引擎 settingsGroup 动作）。
         每次采样前无计时地回到起点组，避免“重复点已激活项”量到 0ms。 */
      const groupSelector = (key) =>
        tree === 'mobile'
          ? `[data-settings-group="${key}"]`
          : `[data-testid="settings-dock-item"][data-dock-key="${key}"], [data-settings-group="${key}"]`

      /* 移动详情页返回组列表：轮询直到组行出现、返回键消失，避免固定 220ms 竞态。
         注意：移动页头返回键是 [data-testid="mobile-back"]（MobilePageHeader.tsx:106），
         不是 settings-back；820 双栏列表常驻时不依赖它，390 单栏必须点它。 */
      const mobileBackToList = async () => {
        for (let i = 0; i < 24; i += 1) {
          const st = await page(`
            const back = document.querySelector('[data-testid="mobile-back"], [data-testid="settings-back"]')
            const rows = document.querySelectorAll('[data-settings-group]').length
            let visible = false
            if (back) {
              const r = back.getBoundingClientRect()
              const cs = getComputedStyle(back)
              visible = r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden'
            }
            return JSON.stringify({ back: visible, rows })
          `)
          const s = JSON.parse(st)
          if (s.rows > 0 && !s.back) return true
          if (s.back) {
            await page(`
              const b = document.querySelector('[data-testid="mobile-back"], [data-testid="settings-back"]')
              if (b) b.click()
              return true
            `)
          }
          await sleep(140)
        }
        return false
      }

      const targetReady = (key) =>
        tree === 'mobile'
          ? [{ kind: 'settingsGroupIs', key }]
          : [{ kind: 'settingsReady' }]

      const resetToGroup = async (key) => {
        if (tree === 'mobile') {
          await mobileBackToList()
          /* 组列表可能虚拟化：滚动直到目标行进入 DOM（JS click 不要求可见）。 */
          for (let i = 0; i < 10; i += 1) {
            const exists = await page(`return !!document.querySelector(${JSON.stringify(groupSelector(key))})`)
            if (exists) break
            await page(`
              const sc = document.querySelector('[data-testid="settings-groups-scroll"], [data-lp-scroll]')
              if (sc) sc.scrollTop += sc.clientHeight * 0.8
              return true
            `)
            await sleep(180)
          }
        }
        const r = await runSpec({
          action: { kind: 'click', selector: groupSelector(key) },
          ready: targetReady(key),
          timeout: 15000
        })
        /* 移动端若旧详情常驻导致判据假阳性/超时，回列表重试一次。 */
        if (tree === 'mobile' && (r.timedOut || r.ms === null)) {
          await mobileBackToList()
          await sleep(200)
          await runSpec({
            action: { kind: 'click', selector: groupSelector(key) },
            ready: targetReady(key),
            timeout: 15000
          })
        }
      }

      const measureGroupTransition = async (fromKey, toKey, path) => {
        const samples = []
        let audit = null
        let err = null
        await resetToGroup(fromKey)
        /* 热身一次真实切换。 */
        await runSpec({
          action: { kind: 'settingsGroup', selector: groupSelector(toKey) },
          ready: targetReady(toKey),
          timeout: 15000
        })
        for (let i = 0; i < ITER; i += 1) {
          await resetToGroup(fromKey)
          const r = await runSpec({
            action: { kind: 'settingsGroup', selector: groupSelector(toKey) },
            ready: targetReady(toKey),
            timeout: 15000
          })
          if (r.ms !== null && !r.timedOut) {
            samples.push(r.ms)
            audit = r.audit
          } else {
            err = r.actionError || 'settingsReady 超时'
          }
        }
        const st = stats(samples)
        record({
          tree,
          expectedTree,
          actualTree: tree,
          viewport: vp.label,
          path,
          metric: 'medianMs',
          medianMs: st.median,
          p95Ms: st.p95,
          n: st.n,
          nodes: audit?.nodes ?? null,
          maxDepth: audit?.maxDepth ?? null,
          rules: audit?.rules ?? null,
          wrappers: audit?.wrappers ?? null,
          ok: st.n > 0,
          note: err || (tree === 'mobile' ? '移动树：返回组列表+点组' : '桌面设置停靠栏切组')
        })
      }

      await measureGroupTransition('reading', 'appearance', 'settings.group.appearance')
      await measureGroupTransition('appearance', 'reading', 'settings.group.reading')

      /* 主题切换前先进入外观组（上一步结束在 reading）。
         移动树若组切换竞态停在别的组，整体重试一次。 */
      let selectExists = false
      for (let attempt = 0; attempt < 2 && !selectExists; attempt += 1) {
        await resetToGroup('appearance')
        await sleep(300)
        /* 移动树外观叶子可能靠 IntersectionObserver 懒挂载：逐步滚动所有候选滚动容器直到 select 出现。 */
        selectExists = await page(`return !!document.querySelector('[data-testid="theme-plugin-select"]')`)
        for (let step = 0; step < 24 && !selectExists; step += 1) {
        await page(`
          const candidates = [
            ...document.querySelectorAll(
              '[data-testid="settings-leaves-scroll"], [data-testid="settings-group-detail"], [data-lp-scroll], main'
            )
          ]
          for (const scroller of candidates) {
            if (scroller.scrollHeight > scroller.clientHeight + 4) {
              scroller.scrollTop += Math.max(200, scroller.clientHeight * 0.7)
              scroller.dispatchEvent(new Event('scroll', { bubbles: true }))
            }
          }
          window.scrollBy(0, 300)
          return true
        `)
          await sleep(220)
          selectExists = await page(`return !!document.querySelector('[data-testid="theme-plugin-select"]')`)
        }
      }
      if (!selectExists) {
        /* 抓现场：当前详情文本与可点行，便于区分“组没切过去 / 主题在子页 / 窄屏不渲染”。 */
        const diag = await page(`
          const d = document.querySelector('[data-testid="settings-group-detail"]')
          const scope = d || document
          const buttons = [...scope.querySelectorAll('button,[role="tab"],[role="button"],[data-settings-group]')]
            .map((b) => (b.innerText || b.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim())
            .filter(Boolean).slice(0, 24)
          return JSON.stringify({
            detailText: (d?.innerText || '').replace(/\\s+/g, ' ').slice(0, 260),
            buttons,
            leavesScroll: !!document.querySelector('[data-testid="settings-leaves-scroll"]'),
            groupRows: [...document.querySelectorAll('[data-settings-group]')].map((g) => g.getAttribute('data-settings-group'))
          })
        `)
        skip(tree, vp.label, 'theme.switch', `外观组滚动后仍未找到 theme-plugin-select；诊断=${diag}`)
        return
      }
      const options = await page(
        `return [...document.querySelectorAll('[data-testid="theme-plugin-select"] option')].map(o=>o.value)`
      )
      const current = await page(`return document.querySelector('[data-testid="theme-plugin-select"]').value`)
      const target = options.find((v) => v !== current) ?? options.find((v) => v !== '')
      if (!target) {
        skip(tree, vp.label, 'theme.switch', '主题选项不足两个，无法切一次再切回')
        return
      }
      const themeSamples = []
      const backSamples = []
      let themeAudit = null
      let themeErr = null
      const switchTheme = async (value) => {
        const before = await page(`return document.documentElement.getAttribute('data-lp-theme-swapped-at')`)
        const r = await runSpec({
          action: { kind: 'setSelect', selector: '[data-testid="theme-plugin-select"]', value },
          ready: [{ kind: 'rootAttrChanged', attr: 'data-lp-theme-swapped-at' }],
          timeout: 20000
        })
        /* 就绪后再强制布局一次（runSpec 内已做），并等两帧让图标/字体提交。 */
        await sleep(120)
        void before
        return r
      }
      /* 热身 A->B->A。 */
      await switchTheme(target)
      await sleep(200)
      await switchTheme(current)
      await sleep(200)
      for (let i = 0; i < ITER; i += 1) {
        const r1 = await switchTheme(target)
        if (r1.ms !== null && !r1.timedOut) {
          themeSamples.push(r1.ms)
          themeAudit = r1.audit
        } else themeErr = r1.actionError || '主题切换超时'
        await sleep(150)
        const r2 = await switchTheme(current)
        if (r2.ms !== null && !r2.timedOut) backSamples.push(r2.ms)
        await sleep(150)
      }
      const st1 = stats(themeSamples)
      const st2 = stats(backSamples)
      const commits = themeAudit?.commits ?? null
      record({
        tree,
        expectedTree,
        actualTree: tree,
        viewport: vp.label,
        path: 'theme.switch',
        metric: 'medianMs',
        medianMs: st1.median,
        p95Ms: st1.p95,
        n: st1.n,
        nodes: themeAudit?.nodes ?? null,
        maxDepth: themeAudit?.maxDepth ?? null,
        rules: themeAudit?.rules ?? null,
        wrappers: themeAudit?.wrappers ?? null,
        ok: st1.n > 0,
        note:
          (themeErr ? themeErr + ' / ' : '') +
          `切换 ${current || '(默认)'} -> ${target}；window.__lpCommits=${commits === null ? 'null（生产构建不计数，App.tsx 仅 DEV）' : commits}`
      })
      record({
        tree,
        expectedTree,
        actualTree: tree,
        viewport: vp.label,
        path: 'theme.switchBack',
        metric: 'medianMs',
        medianMs: st2.median,
        p95Ms: st2.p95,
        n: st2.n,
        nodes: themeAudit?.nodes ?? null,
        maxDepth: themeAudit?.maxDepth ?? null,
        rules: themeAudit?.rules ?? null,
        ok: st2.n > 0,
        note: `切回 ${current || '(默认)'}`
      })
    }

    /* ------------------------------------------------------- 单视口主流程 */

    const runViewport = async (vp, isFirst, switchRow) => {
      const expectedTree = vp.expectedTree
      await ensureProbe()
      await recordBoot(vp, isFirst, switchRow)
      await sleep(1200) // 等首屏 IPC 与懒 chunk 稳定
      const tree = await currentTree()

      /* 首屏审计。 */
      await pushScreenAudit(vp, expectedTree, 'library')

      /* 主屏循环：书库→续读→笔记→整理→统计→设置→书库。 */
      const cycle = ['continue', 'notes', 'organize', 'stats', 'settings', 'library']
      for (const key of cycle) {
        const path = `nav.${key}`
        /* 每次采样前无计时回到上一屏，计时动作是点目标。 */
        const source = key === 'continue' ? 'library' : cycle[cycle.indexOf(key) - 1]
        await ensureScreen(source, vp)
        const actionSelector = railSelectorFor(tree, key)
        /* 只有移动树的三合一需要 dock+分段两步；桌面/平板直接点一级控件。 */
        const navAction =
          tree === 'mobile' && TRIPLE_SEG[key]
            ? { kind: 'tripleNav', dockSelector: actionSelector, segment: TRIPLE_SEG[key] }
            : { kind: 'click', selector: actionSelector }
        const samples = []
        let audit = null
        let err = null
        /* 热身 1 次（起点已由 ensureScreen 保证）。 */
        await runSpec({ action: navAction, ready: READY[key], timeout: 30000 })
        for (let i = 0; i < ITER; i += 1) {
          await ensureScreen(source, vp)
          const r = await runSpec({ action: navAction, ready: READY[key], timeout: 30000 })
          if (r.ms !== null && !r.timedOut && r.actionResult === 'ok') {
            samples.push(r.ms)
            audit = r.audit
          } else {
            err = r.actionError || (r.timedOut ? 'ready 超时' : '动作失败')
          }
        }
        const st = stats(samples)
        record({
          tree,
          expectedTree,
          actualTree: tree,
          viewport: vp.label,
          path,
          metric: 'medianMs',
          medianMs: st.median,
          p95Ms: st.p95,
          n: st.n,
          nodes: audit?.nodes ?? null,
          maxDepth: audit?.maxDepth ?? null,
          rules: audit?.rules ?? null,
          wrappers: audit?.wrappers ?? null,
          ok: st.n > 0,
          note:
            err ||
            (tree === 'mobile' && TRIPLE_SEG[key]
              ? 'dock+页内分段两步（轮询分段条出现）'
              : tree === 'tablet'
                ? 'tablet 树未就绪，实际走 mobile 控件'
                : null)
        })
        await pushScreenAudit(vp, expectedTree, key)
      }

      /* 设置组 + 主题。 */
      try {
        await runSettingsPhase(vp, expectedTree)
      } catch (error) {
        errors.push({ viewport: vp.label, phase: 'settings', error: String(error && error.message ? error.message : error) })
        record({
          tree,
          expectedTree,
          actualTree: tree,
          viewport: vp.label,
          path: 'settings.*',
          metric: 'medianMs',
          medianMs: null,
          p95Ms: null,
          ok: false,
          note: `设置阶段异常：${error}`
        })
      }

      /* 阅读器。 */
      try {
        await runReaderPhase(vp, expectedTree)
      } catch (error) {
        errors.push({ viewport: vp.label, phase: 'reader', error: String(error && error.message ? error.message : error) })
        record({
          tree,
          expectedTree,
          actualTree: tree,
          viewport: vp.label,
          path: 'reader.*',
          metric: 'medianMs',
          medianMs: null,
          p95Ms: null,
          ok: false,
          note: `阅读器阶段异常：${error}`
        })
        await page(`const b=document.querySelector('[data-testid="reader-back"]'); if(b)b.click(); return true`).catch(() => {})
        await sleep(800)
      }
    }

    /* 逐视口跑：默认 resize 切档（不 reload，避免 4GB 机上 reload 抖动）；
       LP_PERF_RELOAD=1 时每个视口 reload 测冷渲染。 */
    let previousLabel = null
    for (let i = 0; i < VIEWPORTS.length; i += 1) {
      const vp = VIEWPORTS[i]
      try {
        const switchRow = await measureResize(vp, previousLabel)
        await runViewport(vp, i === 0, switchRow)
        previousLabel = vp.label
        writePartial(`viewport:${vp.label}`)
      } catch (error) {
        errors.push({ viewport: vp.label, phase: 'viewport', error: String(error && error.message ? error.message : error) })
        console.error(`[perf3] 视口 ${vp.label} 失败：`, error)
        writePartial(`error:${vp.label}`)
      }
    }

    /* 连续两次 resize：1440 -> 820 -> 390（desktop→tablet 期望→mobile 期望）。 */
    try {
      await ensureScreen('library', VIEWPORTS[0])
      await sleep(500)
      const v1440 = { width: 1440, height: 900, label: '1440x900' }
      const v820 = { width: 820, height: 1180, label: '820x1180' }
      const v390 = { width: 390, height: 844, label: '390x844' }
      await measureResize(v1440, null)
      await sleep(400)
      await measureResize(v820, '1440x900')
      await sleep(400)
      await measureResize(v390, '820x1180')
      writePartial('tree-switch')
    } catch (error) {
      errors.push({ phase: 'tree-switch', error: String(error && error.message ? error.message : error) })
      writePartial('error:tree-switch')
    }

    const finishedAt = new Date().toISOString()
    const payload = {
      schema: 'v18-perf-3tree/1',
      startedAt,
      finishedAt,
      appEntry: APP_ENTRY,
      electron: process.versions.electron,
      node: process.versions.node,
      chrome: process.versions.chrome,
      machine: {
        cpus: os.cpus().length,
        model: os.cpus()[0]?.model ?? '',
        totalMemMB: Math.round(os.totalmem() / 1024 / 1024)
      },
      iterations: ITER,
      viewports: viewportMeta,
      results,
      screens,
      treeSwitches,
      skipped,
      errors,
      totals: {
        resultCount: results.length,
        ok: results.filter((r) => r.ok).length,
        failed: results.filter((r) => !r.ok).length,
        screenAudits: screens.length,
        treeSwitches: treeSwitches.length,
        skipped: skipped.length,
        errors: errors.length
      }
    }
    mergePayload(payload)
    fs.writeFileSync(OUT_FILE, JSON.stringify(payload, null, 2), 'utf8')

    /* stdout 简洁汇总（无 emoji）。 */
    console.log('\n[perf3] ================= 汇总 =================')
    for (const vp of VIEWPORTS) {
      console.log(`-- ${vp.label} (expected=${vp.expectedTree}) --`)
      for (const r of results.filter((x) => x.viewport === vp.label)) {
        console.log(
          `  ${r.ok ? 'OK ' : 'FAIL'} ${r.path.padEnd(26)} med=${String(r.medianMs ?? '-').padStart(8)}` +
            ` p95=${String(r.p95Ms ?? '-').padStart(8)} nodes=${String(r.nodes ?? '-').padStart(5)}` +
            ` depth=${String(r.maxDepth ?? '-').padStart(3)} rules=${String(r.rules ?? '-').padStart(5)}`
        )
      }
    }
    console.log(`[perf3] JSON 已写入 ${OUT_FILE}`)
    console.log(
      `[perf3] 结果 ${payload.totals.resultCount}（ok=${payload.totals.ok} failed=${payload.totals.failed}）` +
        ` 屏审计=${payload.totals.screenAudits} 切档=${payload.totals.treeSwitches}` +
        ` 跳过=${payload.totals.skipped} 异常=${payload.totals.errors}`
    )
    app.exit(errors.length > 0 ? 1 : 0)
  } catch (error) {
    console.error('[perf3] 致命错误：', error)
    try {
      fs.writeFileSync(
        OUT_FILE,
        JSON.stringify(
          {
            schema: 'v18-perf-3tree/1',
            startedAt,
            finishedAt: new Date().toISOString(),
            appEntry: APP_ENTRY,
            fatalError: String(error && error.stack ? error.stack : error),
            results,
            screens,
            treeSwitches,
            skipped,
            errors
          },
          null,
          2
        )
      )
    } catch {
      /* 写不进去也只能退出 */
    }
    app.exit(1)
  }
})

function waitForWindow() {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 60000
    const tick = () => {
      const win = BrowserWindow.getAllWindows()[0]
      if (win) return resolve(win)
      if (Date.now() > deadline) return reject(new Error('等待产品窗口超时'))
      setTimeout(tick, 150)
    }
    tick()
  })
}

function waitFor(fn, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs
    const tick = async () => {
      try {
        const value = await fn()
        if (value) return resolve(value)
      } catch {
        /* 继续轮询 */
      }
      if (Date.now() > deadline) return reject(new Error(`等待超时：${label}`))
      setTimeout(tick, 150)
    }
    tick()
  })
}
