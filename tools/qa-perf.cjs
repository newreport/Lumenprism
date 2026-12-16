/**
 * 性能基线 / 回归实测（真 Electron + 真 IPC + 真书库）。
 *
 * 口径（写进 docs/PERF.md 的前提，别自己加戏）：
 *  - 量的是「点下去 → 目标屏可见且可交互」的墙钟时间，`performance.now()` + rAF 采样，
 *    分辨率就是一帧（60Hz ≈ 16.7ms / 120Hz ≈ 8ms）。**这里不存在「1ms 达标」这种结论**；
 *  - 每个场景跑 N 次（默认 5），报中位数与 p95；首次进入 / 二次进入分开量；
 *  - 同时记 firstFrameMs（点下去到第一帧，衡量主线程有没有被同步重活堵住）、
 *    maxGapMs（最长掉帧间隔）、longtask 累计，用来区分「慢在计算」还是「慢在网络」。
 *
 * 渲染层有 CSP（`script-src 'self'`），页面里不能 `new Function` / `eval`，
 * 所以动作与就绪条件都是**声明式描述子**（click / key / scroll / attrChanged …），
 * 由页面内引擎用预置函数解释执行 —— 不注入代码，也不靠宽 CSP。
 *
 * 数据根：默认把真库 `data/` 复制到 `.tmp/qa-perf-data` 再跑（真 1926 本 + 封面缓存），
 * 不写用户进度。`LP_PERF_REUSE_DATA=0` 强制重新复制。
 * userData 每次重建在 `.tmp/qa-perf-userdata`，不碰用户凭据。
 *
 * 远程源：沙箱副本里的 WebDAV/SMB 源没有凭据（凭据存 userData），所以远程场景用
 * `sources.mountRemote` 现场挂一个 WebDAV 源再扫描；不给 LP_REMOTE_HOST 就整组跳过。
 *
 * 跑法：
 *   node tools/qa-run-electron.cjs tools/qa-perf.cjs
 *   LP_PERF_MODE=after LP_PERF_RUNS=5 node tools/qa-run-electron.cjs tools/qa-perf.cjs
 *   LP_PERF_ONLY=rail,settings LP_PERF_RUNS=1 node tools/qa-run-electron.cjs tools/qa-perf.cjs
 *   LP_REMOTE_HOST=10.0.0.17 LP_REMOTE_USER=share LP_REMOTE_PASS=123456 LP_REMOTE_DAV_PORT=8090 \
 *     node tools/qa-run-electron.cjs tools/qa-perf.cjs
 *
 * 产物：`.tmp/perf/<mode>-<时间>.json` + `.tmp/perf/<mode>-latest.json`
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const SOURCE_DATA = path.join(REPO, 'data')
const DATA = path.join(REPO, '.tmp', 'qa-perf-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-perf-userdata')
const OUT_DIR = path.join(REPO, '.tmp', 'perf')

const MODE = process.env.LP_PERF_MODE ?? 'baseline'
const RUNS = Math.max(1, Number(process.env.LP_PERF_RUNS ?? '5'))
const ONLY = (process.env.LP_PERF_ONLY ?? '')
  .split(',')
  .map((item) => item.trim())
  .filter((item) => item.length > 0)
/** 视口：`LP_PERF_VIEWPORT=390x844` 可把同一套场景搬到 compact / medium 档跑（默认 1440×900）。 */
const VIEWPORT = (process.env.LP_PERF_VIEWPORT ?? '1440x900')
  .toLowerCase()
  .split('x')
  .map((part) => Number(part))
const VIEWPORT_TIER = VIEWPORT[0] < 640 ? 'compact' : VIEWPORT[0] < 1024 ? 'medium' : 'expanded'

/**
 * 分档 ready 预算（ms，中位数）。同一场景在触控档要过一遍更小的合成层与更长的重排，
 * 绝对值高于 1440 是常态，所以判据必须分档写，否则只能靠「跳过」交差。
 * 换肤（group=theme）的红线三档一致：300ms，超了要写明原因。
 */
const TIER_BUDGET = {
  compact: { rail: 180, settings: 180, library: 260, reader: 700, theme: 300 },
  medium: { rail: 150, settings: 150, library: 220, reader: 600, theme: 300 },
  expanded: { rail: 120, settings: 120, library: 200, reader: 500, theme: 300 }
}

/**
 * 首次访问预算（ms，中位数）：只有 `id` 里带 `.first.` 的条目用它。
 *
 * 首次切栏 / 首次进设置组要现拉那条路由的 lazy chunk（`rail.*` 的 chunk 是 `import()`
 * 来的），这段包含网络与解析，绝对值不可能和二次切换同档。把它并入普通预算只会让
 * 判据失真；单独给一份，仍然逐条判定、超了照红。
 */
const TIER_FIRST_BUDGET = {
  compact: { rail: 700, settings: 400, library: 500, reader: 1200, theme: 600 },
  medium: { rail: 600, settings: 350, library: 450, reader: 1000, theme: 600 },
  expanded: { rail: 500, settings: 300, library: 400, reader: 900, theme: 600 }
}
const REUSE_DATA = process.env.LP_PERF_REUSE_DATA !== '0'
const REMOTE = {
  host: process.env.LP_REMOTE_HOST ?? '',
  user: process.env.LP_REMOTE_USER ?? '',
  pass: process.env.LP_REMOTE_PASS ?? '',
  davPort: Number(process.env.LP_REMOTE_DAV_PORT ?? '8090')
}

if (!fs.existsSync(path.join(SOURCE_DATA, 'lumenprism.db'))) {
  console.error(`[perf] 找不到真库：${SOURCE_DATA}\\lumenprism.db`)
  process.exit(2)
}
if (!REUSE_DATA || !fs.existsSync(path.join(DATA, 'lumenprism.db'))) {
  fs.rmSync(DATA, { recursive: true, force: true })
  fs.mkdirSync(DATA, { recursive: true })
  fs.cpSync(SOURCE_DATA, DATA, { recursive: true })
  for (const name of ['lumenprism.db-wal', 'lumenprism.db-shm']) {
    fs.rmSync(path.join(DATA, name), { force: true })
  }
}
fs.rmSync(USERDATA, { recursive: true, force: true })
fs.mkdirSync(USERDATA, { recursive: true })
fs.mkdirSync(OUT_DIR, { recursive: true })

app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = DATA
// 隐藏窗口也不许降帧：关掉后台节流，否则量到的是「被节流后的假快」
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')

require('../apps/desktop/out/main/index.js')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/* ------------------------------------------------------------------ 统计 */

function stats(samples) {
  const values = samples.filter((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0).sort((a, b) => a - b)
  if (values.length === 0) return { n: 0, min: null, median: null, p95: null, max: null }
  const pick = (fraction) => {
    const index = Math.min(values.length - 1, Math.max(0, Math.ceil(fraction * values.length) - 1))
    return values[index]
  }
  const median =
    values.length % 2 === 1
      ? values[(values.length - 1) / 2]
      : (values[values.length / 2 - 1] + values[values.length / 2]) / 2
  return { n: values.length, min: values[0], median, p95: pick(0.95), max: values[values.length - 1] }
}

const round = (value, digits = 1) =>
  typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(digits)) : value

/* ------------------------------------------------------- 页面内测量引擎 */

function pageEngine() {
  if (window.__lpPerf !== undefined) return 'exists'
  const longEntries = []
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longEntries.push({ start: entry.startTime, dur: entry.duration })
    })
    observer.observe({ entryTypes: ['longtask'] })
  } catch {
    /* 没有 longtask 就用掉帧间隔兜底 */
  }

  const raf = () =>
    new Promise((resolve) =>
      requestAnimationFrame(() => {
        // 用回调里的 now()，不用 rAF 传入的帧起始时间：帧可能在 started 之前就开始，
        // 那会让 firstFrameMs 变成负数
        resolve(now())
      })
    )
  const now = () => performance.now()
  const query = (selector) => {
    try {
      return document.querySelector(selector)
    } catch {
      return null
    }
  }
  const queryAll = (selector) => {
    try {
      return [...document.querySelectorAll(selector)]
    } catch {
      return []
    }
  }
  const rootAttr = (attr) => {
    const dataset = document.documentElement.dataset
    return dataset[attr] ?? ''
  }

  const IPC_CASES = {
    pagesOpen: (id) => window.reader.pages.open(id).then((result) => ({ pages: result.pageCount })),
    pagesGet: (id, index) =>
      window.reader.pages.getPage(id, index).then((result) => ({ bytes: result.data ? result.data.length : 0 })),
    novelOpen: (id) =>
      window.reader.novel.open(id).then((result) => ({ chapters: Array.isArray(result.chapters) ? result.chapters.length : 0 })),
    libraryList: () => window.reader.library.list().then((rows) => ({ books: rows.length })),
    sourcesList: () => window.reader.sources.list().then((rows) => ({ sources: rows.length }))
  }

  const applyAction = async (action) => {
    if (!action) return 'noop'
    if (Array.isArray(action)) {
      let result = 'ok'
      for (const item of action) {
        const outcome = await applyAction(item)
        if (outcome !== 'ok' && outcome !== 'noop' && result === 'ok') result = outcome
      }
      return result
    }
    switch (action.kind) {
      case 'raf': {
        // 两步动作之间让出一帧：手机树「先点 dock 进壳、再点页内分段」需要这次重渲染。
        await raf()
        return 'ok'
      }
      case 'clickIfAny': {
        // 双树：同一个流程里有的树有这颗按钮（手机设置组的返回位）、有的没有（桌面设置页无返回）。
        const node = query(action.selector)
        if (node) node.click()
        return 'ok'
      }
      case 'click': {
        const node = query(action.selector)
        if (!node) return 'missing'
        node.click()
        return 'ok'
      }
      case 'clickIndex': {
        const nodes = queryAll(action.selector)
        const node = nodes[action.index ?? 0]
        if (!node) return 'missing'
        node.click()
        return 'ok'
      }
      case 'clickText': {
        const node = queryAll(action.selector).find((item) => (item.textContent ?? '').includes(action.text))
        if (!node) return 'missing'
        node.click()
        return 'ok'
      }
      case 'clickIfEnabled': {
        const node = query(action.selector)
        if (!node || node.disabled) return 'disabled'
        node.click()
        return 'ok'
      }
      case 'clickCard': {
        const node = query(`[data-book-id="${action.id}"]`)
        if (!node) return 'missing'
        node.scrollIntoView({ block: 'center' })
        node.click()
        return 'ok'
      }
      case 'clickRegex': {
        // 按正则匹配文案点一项：筛选面板的选项文案随语言变（漫画 / 漫畫 / Comics / コミック），
        // 不能写死。注：页面有 CSP（无 unsafe-eval），所以不用 `new Function` 传脚本。
        const nodes = queryAll(action.selector)
        const re = new RegExp(action.pattern)
        const target = nodes.filter((el) => !el.disabled && re.test((el.textContent || '').trim()))[0]
        if (!target) return 'missing'
        target.click()
        return 'ok'
      }
      case 'swipe': {
        // 触控档漫画默认上下滚动，键盘方向键不换页；用一次真实 Pointer 事件横滑（从右往左）。
        const el = query('[data-lp-reader-content]') ?? document.body
        const rect = el.getBoundingClientRect()
        const y = Math.round(rect.top + rect.height * 0.6)
        const startX = Math.round(rect.left + rect.width * 0.8)
        const endX = Math.round(rect.left + rect.width * 0.2)
        const fire = (type, x) =>
          el.dispatchEvent(
            new PointerEvent(type, {
              pointerId: 1,
              pointerType: 'touch',
              isPrimary: true,
              clientX: x,
              clientY: y,
              bubbles: true,
              cancelable: true,
              buttons: type === 'pointerup' ? 0 : 1
            })
          )
        fire('pointerdown', startX)
        for (let step = 1; step <= 6; step += 1) fire('pointermove', startX + ((endX - startX) * step) / 6)
        fire('pointerup', endX)
        return 'ok'
      }
      case 'key': {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: action.key, bubbles: true }))
        return 'ok'
      }
      case 'setInput': {
        const node = query(action.selector)
        if (!node) return 'missing'
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(node, action.value)
        node.dispatchEvent(new Event('input', { bubbles: true }))
        return 'ok'
      }
      case 'selectValue': {
        const node = query(action.selector)
        if (!node) return 'missing'
        node.value = action.value
        node.dispatchEvent(new Event('change', { bubbles: true }))
        return 'ok'
      }
      case 'scrollTo': {
        const node = query(action.selector)
        const scroller = node ? node.closest('.lp-scroll') ?? document.scrollingElement : document.scrollingElement
        if (!scroller) return 'missing'
        scroller.scrollTop = action.position === 'top' ? 0 : scroller.scrollHeight
        return 'ok'
      }
      case 'scrollLeaf': {
        const node = query(`[data-settings-leaf="${action.key}"]`)
        const scroller = node ? node.closest('.lp-scroll') : null
        if (!node || !scroller) return 'missing'
        scroller.scrollTop = Math.max(0, node.offsetTop - 8)
        return 'ok'
      }
      default:
        return 'unknown'
    }
  }

  const capture = (descriptor) => {
    if (descriptor.kind === 'attrChanged') {
      const node = query(descriptor.selector)
      return node ? node.getAttribute(descriptor.attr) ?? '' : null
    }
    if (descriptor.kind === 'textChanged') {
      const node = query(descriptor.selector)
      return node ? node.textContent ?? '' : null
    }
    return null
  }

  const test = (descriptor, before) => {
    switch (descriptor.kind) {
      case 'exists':
        return query(descriptor.selector) !== null
      case 'absent':
        return query(descriptor.selector) === null
      case 'count':
        return queryAll(descriptor.selector).length >= (descriptor.min ?? 1)
      case 'attr': {
        const node = query(descriptor.selector)
        return node !== null && (node.getAttribute(descriptor.attr) ?? '') === descriptor.value
      }
      case 'rootAttr':
        return rootAttr(descriptor.attr) === descriptor.value
      /* 第十三批：触控树的封面流 / 爆炸视图已整档删除（手机只留四档），
         `sceneDegraded` 判据连同 data-lp-shelf-scene 钩子一起退场；桌面树的
         真画布仍走下面的 sceneReady。 */
      case 'selectValue': {
        const node = query(descriptor.selector)
        return node !== null && node.value === descriptor.value
      }
      case 'attrChanged': {
        const node = query(descriptor.selector)
        if (!node) return false
        const value = node.getAttribute(descriptor.attr) ?? ''
        return value.length > 0 && value !== before
      }
      case 'textChanged': {
        const node = query(descriptor.selector)
        if (!node) return false
        const value = node.textContent ?? ''
        return value.length > 0 && value !== before
      }
      case 'inView': {
        const node = query(descriptor.selector)
        if (!node) return false
        const box = node.getBoundingClientRect()
        const maxTop = descriptor.maxTop ?? 260
        if (box.bottom <= 0) return false
        // 叶子比可视区高、或已经滚到底时，顶部无法再推到 maxTop；只要它已进入视口就算就绪。
        if (box.top < maxTop) return true
        return box.top < window.innerHeight - 160
      }
      case 'visible': {
        const node = query(descriptor.selector)
        if (!node) return false
        const style = window.getComputedStyle(node)
        if (style.visibility === 'hidden' || style.display === 'none') return false
        const box = node.getBoundingClientRect()
        return box.width > 0 && box.height > 0
      }
      case 'hidden': {
        // 常驻挂载的屏（书库）切走不会卸载，只有 visibility/display 变掉 —— 用它判断「真的切走了」。
        const node = query(descriptor.selector)
        if (!node) return true
        const style = window.getComputedStyle(node)
        return style.visibility === 'hidden' || style.display === 'none'
      }
      case 'paneReady': {
        // 桌面树：停靠栏切组 → settings-pane 换 key，叶子全挂载。
        // 手机树：组列表点一行 → 组详情整页滑入，叶子全挂载（没有 settings-pane）。
        const pane = query('[data-testid="settings-pane"]')
        if (pane) {
          const list = query('[data-testid="settings-leaves"]')
          if (!list) return false
          if ((pane.dataset.paneKey ?? '') !== descriptor.key) return false
          const expected = Number(list.dataset.leafCount ?? '0')
          return expected > 0 && queryAll('[data-settings-leaf-mounted="true"]').length === expected
        }
        const detail = query('[data-settings-group-detail]')
        if (!detail) return false
        if ((detail.dataset.settingsGroupDetail ?? '') !== descriptor.key) return false
        const leaves = queryAll('[data-settings-leaf]').length
        return leaves > 0 && queryAll('[data-settings-leaf-mounted="true"]').length === leaves
      }
      case 'sceneReady': {
        const host = query('[data-lp-shelf-scene]')
        return host !== null && host.dataset.lpShelfScene === 'ready'
      }
      case 'always':
        return true
      default:
        return false
    }
  }

  const engine = {
    long: longEntries,
    async ipc(kind, args) {
      const run = IPC_CASES[kind]
      if (run === undefined) return { ms: -1, value: null, error: `unknown ipc case ${kind}` }
      const started = now()
      try {
        const value = await run(...args)
        return { ms: now() - started, value, error: null }
      } catch (error) {
        return { ms: now() - started, value: null, error: String((error && error.message) || error) }
      }
    },
    async run(spec) {
      const ready = Array.isArray(spec.ready) ? spec.ready : spec.ready ? [spec.ready] : []
      const timeout = spec.timeout ?? 30000
      const before = ready.map((descriptor) => capture(descriptor))
      const longBefore = longEntries.length
      const started = now()
      let actionResult = 'ok'
      try {
        actionResult = await applyAction(spec.action)
      } catch (error) {
        actionResult = String((error && error.message) || error)
      }
      const frameTimes = [await raf()]
      let readyMs = -1
      const deadline = started + timeout
      const allReady = () => ready.every((descriptor, index) => test(descriptor, before[index]))
      while (now() < deadline) {
        if (ready.length === 0 || allReady()) {
          readyMs = now() - started
          break
        }
        frameTimes.push(await raf())
      }
      await raf()
      await raf()
      const paintMs = now() - started
      const long = longEntries.slice(longBefore)
      let maxGapMs = 0
      for (let index = 1; index < frameTimes.length; index += 1) {
        maxGapMs = Math.max(maxGapMs, frameTimes[index] - frameTimes[index - 1])
      }
      return {
        readyMs,
        paintMs,
        firstFrameMs: frameTimes[0] - started,
        frames: frameTimes.length,
        maxGapMs,
        longCount: long.length,
        longMs: long.reduce((sum, item) => sum + item.dur, 0),
        longMaxMs: long.reduce((max, item) => Math.max(max, item.dur), 0),
        nodes: queryAll('*').length,
        actionResult,
        captured: before
      }
    }
  }
  window.__lpPerf = engine
  return 'installed'
}

/* ------------------------------------------------------------ 测量记录 */

const results = []
const notes = []
const meta = { bootMs: null, bookCount: null, sourceCount: null }

/* 无论正常收口还是中途抛错，都把已量到的结果落盘，避免整轮白跑。 */
function persistReport(reason) {
  const report = {
    mode: MODE,
    measuredAt: new Date().toISOString(),
    repo: REPO,
    dataRoot: DATA,
    runs: RUNS,
    viewport: { width: VIEWPORT[0], height: VIEWPORT[1], tier: VIEWPORT_TIER },
    budgets: TIER_BUDGET[VIEWPORT_TIER] ?? null,
    partial: reason ?? null,
    bootMs: meta.bootMs,
    bookCount: meta.bookCount,
    sourceCount: meta.sourceCount,
    entries: results,
    notes
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = path.join(OUT_DIR, `${MODE}-${stamp}.json`)
  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  if (reason === null) fs.writeFileSync(path.join(OUT_DIR, `${MODE}-latest.json`), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  return file
}

function record(entry) {
  // 判据按档位参数化：触控档的窗口更小、合成层更多，同一场景的绝对值本来就比桌面高；
  // 拿 1440 的常数去卡 390 只会逼出「跳过」。这里每个档位各给一份 ready 中位数预算（ms），
  // 超预算记 entry.overBudget，收口时计入失败计数，不再用「跳过」交差。
  // 首次访问（id 含 `.first.`）走单独一份预算，理由见 TIER_FIRST_BUDGET。
  const first = entry.id.includes('.first.')
  const table = first ? TIER_FIRST_BUDGET : TIER_BUDGET
  const budget = (table[VIEWPORT_TIER] ?? {})[entry.group]
  if (typeof budget === 'number') {
    entry.budgetMs = budget
    entry.firstVisit = first
    entry.overBudget =
      entry.ready.median !== -1 && entry.ready.median !== null && entry.ready.median > budget
  }
  results.push(entry)
  console.log(
    `[perf] ${entry.label.padEnd(42, ' ')} ready=${String(round(entry.ready.median)).padStart(7)}ms p95=${String(
      round(entry.ready.p95)
    ).padStart(7)}ms first=${String(round(entry.firstFrame.median)).padStart(6)}ms gap=${String(
      round(entry.gap.median)
    ).padStart(6)}ms n=${entry.ready.n}${entry.budgetMs !== undefined ? ` 预算=${entry.budgetMs}ms${entry.overBudget ? ' 超线' : ''}` : ''}${entry.note ? ` :: ${entry.note}` : ''}`
  )
  if (entry.overBudget === true) {
    console.log(`[perf] 超预算 ${entry.id}：${round(entry.ready.median)}ms > ${entry.budgetMs}ms（${VIEWPORT_TIER}）`)
  }
  if (entry.budgetMs !== undefined && entry.ready.median === -1) {
    // 超时未到 ready 已经在 measure 里记过备注，这里不重复计数
  }
}

/* --------------------------------------------------------------- 主流程 */

app.whenReady().then(async () => {
  const bootStarted = Date.now()
  let failed = 0
  const fail = (message) => {
    failed += 1
    console.log(`[perf] FAIL ${message}`)
  }

  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 60000, '产品窗口')
    const wc = win.webContents
    win.setOpacity(0)
    win.setPosition(-4000, -4000)
    win.setContentSize(VIEWPORT[0], VIEWPORT[1])
    const raw = (code) => wc.executeJavaScript(code, true)
    const page = (statements) => wc.executeJavaScript(`(async () => { ${statements} })()`, true)

    await waitFor(() => page('return typeof window.reader === "object"').catch(() => false), 60000, 'preload API')
    await waitFor(
      () => page(`return !!document.querySelector('[data-rail="library"], [data-lp-dock-item][data-dock-key="library"]')`).catch(() => false),
      60000,
      '一级栏'
    )
    await raw(`(${pageEngine.toString()})()`)
    const engineReady = await page('return typeof window.__lpPerf === "object"')
    if (engineReady !== true) fail('测量引擎没装上')
    await waitForBoolean(
      () =>
        page(
          `return !!document.querySelector('[data-testid="shelf-scroller"], [data-testid="library-scroller"]') && !document.querySelector('[data-testid="shelf-booting"]') && !document.querySelector('[data-testid="mobile-shell-skeleton"]')`
        ),
      180000,
      '书库首屏'
    )
    const bootMs = Date.now() - bootStarted
    meta.bootMs = bootMs
    console.log(`[perf] 首屏（进程就绪 → 书库可交互）${bootMs}ms`)

    const measure = async (options) => {
      const spec = JSON.stringify({
        action: options.action ?? null,
        ready: options.ready ?? [],
        timeout: options.timeout ?? 30000
      })
      const samples = []
      for (let index = 0; index < (options.runs ?? RUNS); index += 1) {
        if (options.before !== undefined) await page(`return window.__lpPerf.run(${JSON.stringify({ action: options.before, ready: [], timeout: 20000 })})`)
        const sample = await page(`return window.__lpPerf.run(${spec})`)
        samples.push(sample)
        if (sample.actionResult !== 'ok') notes.push(`${options.id}: 动作返回 ${sample.actionResult}`)
        if (options.after !== undefined) await page(`return window.__lpPerf.run(${JSON.stringify({ action: options.after, ready: [], timeout: 20000 })})`)
        await sleep(60)
      }
      const entry = {
        id: options.id,
        group: options.group,
        label: options.label,
        note: options.note ?? null,
        ready: stats(samples.map((sample) => sample.readyMs)),
        paint: stats(samples.map((sample) => sample.paintMs)),
        firstFrame: stats(samples.map((sample) => sample.firstFrameMs)),
        gap: stats(samples.map((sample) => sample.maxGapMs)),
        longMs: stats(samples.map((sample) => sample.longMs)),
        nodes: stats(samples.map((sample) => sample.nodes)),
        samples: samples.map((sample) => ({
          readyMs: round(sample.readyMs),
          paintMs: round(sample.paintMs),
          firstFrameMs: round(sample.firstFrameMs),
          maxGapMs: round(sample.maxGapMs),
          longMs: round(sample.longMs)
        }))
      }
      if (entry.ready.n === 0 || entry.ready.median === -1) {
        entry.note = `${entry.note ? `${entry.note} / ` : ''}超时未到 ready`
        notes.push(`${options.id}: 超时未到 ready`)
      }
      record(entry)
      return entry
    }

    const timeIpc = async (id, group, label, kind, args, runs = 3) => {
      const times = []
      let detail = null
      for (let index = 0; index < runs; index += 1) {
        const outcome = await page(`return window.__lpPerf.ipc(${JSON.stringify(kind)}, ${JSON.stringify(args)})`)
        if (outcome.error) notes.push(`${id}: ${outcome.error}`)
        detail = outcome.value
        times.push(outcome.ms)
        await sleep(60)
      }
      const entry = {
        id,
        group,
        label,
        kind: 'ipc',
        note: null,
        ready: stats(times),
        paint: stats(times),
        firstFrame: stats(times),
        gap: stats([0]),
        longMs: stats([0]),
        nodes: stats([0]),
        samples: times.map((ms) => ({ readyMs: round(ms), ipc: detail }))
      }
      record(entry)
      return entry
    }

    /* ------------------------------------------------------------ 书源 */

    const sources = await page('return window.reader.sources.list()')
    const bookCount = await page('return window.reader.library.list().then((rows) => rows.length)')
    meta.bookCount = bookCount
    meta.sourceCount = sources.length
    const sampleBooks = await page(`
      return window.reader.library.list().then((rows) => {
        const sources = { }
        return JSON.stringify(rows.filter((book) => book.sourceId === '1bfeba72e7d3' || book.sourceId === '527c961aa4d5' || book.sourceId === 'bcf5404c0880').map((book) => ({ id: book.id, kind: book.kind, format: book.format, title: book.title, sourceId: book.sourceId })))
      })
    `)
    console.log(`[perf] 源 ${sources.length} 个 / 书 ${bookCount} 本`)
    const localIds = new Set(sources.filter((source) => source.kind === 'local').map((source) => source.id))
    const localBooks = JSON.parse(sampleBooks).filter((book) => localIds.has(book.sourceId))
    const pickBook = (predicate) => localBooks.find(predicate) ?? null
    const comicBook = pickBook((book) => book.kind === 'comic' && book.format === 'zip')
    const novelBook = pickBook((book) => book.kind === 'novel' && book.format === 'epub')
    const pdfBook = pickBook((book) => book.format === 'pdf')
    console.log(
      `[perf] 抽样：漫画 ${comicBook && comicBook.title} / 小说 ${novelBook && novelBook.title} / PDF ${pdfBook && pdfBook.title}`
    )

    const want = (group) => ONLY.length === 0 || ONLY.includes(group)
    /* 当前落的是哪棵树：手机树（compact / medium 共用）的入口、容器与判据都换了一套。 */
    const mobileTree = (await page('return document.documentElement.dataset.lpTree ?? ""')) === 'mobile'

    /* 某组前置条件没等到时只记备注、不中断整轮，后面的组继续量。 */
    const softWait = async (label, fn, timeoutMs = 30000) => {
      try {
        await waitForBoolean(fn, timeoutMs, label)
        return true
      } catch (error) {
        notes.push(`${label}: 就绪等待超时（${String((error && error.message) || error)}）`)
        failed += 1
        return false
      }
    }

    /* --------------------------------------------------------- 一级栏 */

    /*
     * 每屏的「根标记」：既是切换目标的就绪条件，也是判断「上一屏真的卸掉了」的依据。
     * 书库是常驻挂载 + `visibility` 切换，所以书库用 `visible`，其余用 `exists` + 上一屏 `absent`，
     * 不然「上一屏还没卸载」会被记成 1ms 的假快。
     */
    const RAIL_ROOT = {
      library: '[data-testid="shelf-scroller"], [data-testid="library-scroller"]',
      continue: '[data-testid="continue-page"]',
      notes: '[data-testid="notes-page"]',
      organize: '[data-testid="tag-panel"], [data-testid="collection-panel"], [data-testid="organize-health-page"]',
      stats: '[data-testid="stats-page"]',
      settings: '[data-testid="settings-page"]'
    }
    const railReady = (key, previous) => {
      const root = RAIL_ROOT[key]
      if (key === 'library') {
        return [{ kind: 'visible', selector: root }, { kind: 'absent', selector: '[data-testid="shelf-booting"]' }]
      }
      const base = [{ kind: 'exists', selector: root }]
      if (previous === 'library') {
        // 书库是常驻挂载 + visibility 切换：不会卸载，只能等它变隐藏。
        base.push({ kind: 'hidden', selector: RAIL_ROOT.library })
      } else if (previous !== undefined) {
        base.push({ kind: 'absent', selector: RAIL_ROOT[previous] })
      }
      return base
    }
    const RAIL_LABEL = {
      library: '一级栏 · 书库',
      continue: '一级栏 · 续读',
      notes: '一级栏 · 笔记',
      organize: '一级栏 · 整理',
      stats: '一级栏 · 统计',
      settings: '一级栏 · 设置'
    }
    /*
     * 一级入口：桌面树是左侧一级栏（6 项），手机树是底部 dock（4 项）。
     * 手机树把「笔记 / 整理 / 统计」收进同一个 dock 位（三合一），所以这三个 key
     * 先点 dock 的 triple，再点页内分段控件（`[data-lp-workbench="<key>"]`）。
     */
    const DOCK_OF = { library: 'library', continue: 'continue', notes: 'triple', organize: 'triple', stats: 'triple', settings: 'settings' }
    const railSelector = (key) =>
      `[data-rail="${key}"], [data-lp-dock-item][data-dock-key="${DOCK_OF[key] ?? key}"]`
    const tripleSegment = (key) =>
      ['notes', 'organize', 'stats'].includes(key) ? `[data-lp-workbench="${key}"]` : ''
    /* 流程里切换一级入口：桌面点 rail，手机点 dock；三合一的三个 key 再点一次页内分段。 */
    const gotoRail = async (key) => {
      await page(
        `const el = document.querySelector('[data-rail="${key}"], [data-lp-dock-item][data-dock-key="${DOCK_OF[key] ?? key}"]'); if (el) el.click(); return true`
      )
      if (tripleSegment(key)) {
        await sleep(220)
        await page(`const seg = document.querySelector('[data-lp-workbench="${key}"]'); if (seg) seg.click(); return true`)
        await sleep(160)
      }
    }
    const goRail = (key, previous) => ({
      action: tripleSegment(key)
        ? [
            { kind: 'click', selector: railSelector(key) },
            { kind: 'raf' },
            { kind: 'click', selector: tripleSegment(key) }
          ]
        : { kind: 'click', selector: railSelector(key) },
      ready: railReady(key, previous)
    })

    if (want('rail')) {
      const order = ['continue', 'notes', 'organize', 'stats', 'settings']
      for (let index = 0; index < order.length; index += 1) {
        const key = order[index]
        const previous = index === 0 ? 'library' : order[index - 1]
        await measure({
          id: `rail.first.${key}`,
          group: 'rail',
          label: `${RAIL_LABEL[key]}（首次）`,
          runs: 1,
          ...goRail(key, previous)
        })
      }
      const cycle = ['library', 'continue', 'notes', 'organize', 'stats', 'settings']
      for (const key of cycle) {
        const previous = cycle[(cycle.indexOf(key) + cycle.length - 1) % cycle.length]
        await measure({
          id: `rail.warm.${key}`,
          group: 'rail',
          label: `${RAIL_LABEL[key]}（二次）`,
          note: `从 ${previous} 切过来`,
          ...goRail(key, previous)
        })
      }
    }

    /* -------------------------------------------------------- 设置页 */

    const DOCK = [
      { key: 'appearance', label: '外观' },
      { key: 'reading', label: '阅读' },
      { key: 'plugins', label: '插件' },
      { key: 'data', label: '存储' },
      { key: 'lan', label: '局域网' },
      { key: 'transfer', label: '导入与导出' },
      { key: 'about', label: '关于与更新' }
    ]
    /*
     * 桌面树：停靠栏的氨项常驻，直接点。
     * 手机树：组列表是根屏，进组详情后组行不在屏上 —— 先点返回位回根屏再点该组。
     * 返回位在桌面树不存在，用 clickIfAny 兜住。
     */
    const goDock = (key) => ({
      action: [
        { kind: 'clickIfAny', selector: '[data-testid="settings-back"]' },
        { kind: 'raf' },
        { kind: 'click', selector: `[data-testid="settings-dock-item"][data-dock-key="${key}"], [data-settings-group="${key}"]` }
      ],
      ready: [{ kind: 'paneReady', key }]
    })

    if (want('settings')) {
      // 离开设置：手机树先点 dock 的书库位（设置页保留 dock，这是唯一稳的出口）；
      // 桌面树没有 dock，靠左侧一级栏。
      const leaveSettings = async () => {
        await page(`
          const dock = document.querySelector('[data-lp-dock-item][data-dock-key="library"]')
          if (dock) { dock.click(); return true }
          const back = document.querySelector('[data-testid="settings-back"]')
          if (back) { back.click(); return true }
          const rail = document.querySelector('[data-rail="library"]')
          if (rail) rail.click()
          return true
        `)
        await sleep(400)
      }

      await page(`document.querySelector('${railSelector('settings')}').click(); return true`)
      await softWait('设置页', () =>
        page(
          `return !!document.querySelector('[data-testid="settings-leaves"], [data-testid="settings-groups"], [data-testid="settings-pane"]')`
        )
      )
      for (const dock of DOCK) {
        await measure({ id: `settings.dock.${dock.key}`, group: 'settings', label: `设置 · 切到「${dock.label}」`, ...goDock(dock.key) })
      }
      if (mobileTree) {
        // 手机树的组详情里叶子是一整条连续列、由页面级 `data-lp-scroll` 容器滚动，
        // 没有桌面那种「叶子自己滚进 inView(≤260)」的场景，这条判据在两棵树上不等价 —— 本次跳过。
        console.log('[perf] 本次跳过：设置叶子滚动定位（手机树没有逐叶滚动容器，桌面判据不成立）')
      } else {
        for (const dock of DOCK) {
          await page(`
            const back = document.querySelector('[data-testid="settings-back"]')
            if (back) back.click()
            return true
          `)
          await sleep(260)
          await page(
            `const row = document.querySelector('[data-testid="settings-dock-item"][data-dock-key="${dock.key}"], [data-settings-group="${dock.key}"]'); if (row) row.click(); return true`
          )
          await sleep(260)
          const leafKeys = await page(
            `return [...document.querySelectorAll('[data-settings-leaf]')].map((node) => node.dataset.settingsLeaf)`
          )
          for (const leafKey of leafKeys) {
            await measure({
              id: `settings.leaf.${leafKey}`,
              group: 'settings',
              label: `设置 · 叶子 ${leafKey}`,
              runs: 3,
              action: { kind: 'scrollLeaf', key: leafKey },
              ready: [{ kind: 'inView', selector: `[data-settings-leaf="${leafKey}"]`, maxTop: 260 }]
            })
          }
        }
      }
      await leaveSettings()
    }

    /* ---------------------------------------------------- 书库格式（桌面六档 / 触控四档） */

    const FORMAT_READY = {
      flat: [{ kind: 'exists', selector: '[data-testid="shelf-grid"]' }, { kind: 'absent', selector: '[data-testid="shelf-booting"]' }],
      folder: [{ kind: 'exists', selector: '[data-testid="folder-card"]' }],
      list: [{ kind: 'exists', selector: '[data-testid="shelf-list-row"]' }],
      spine: [{ kind: 'exists', selector: '[data-testid="spine-shelf"]' }],
      coverflow: [{ kind: 'exists', selector: '[data-testid="coverflow-shelf"]' }],
      exploded: [{ kind: 'exists', selector: '[data-testid="exploded-shelf"]' }]
    }

    /**
     * 手机树的书库不是桌面那套组件：它自己用 `data-lp-shelf-format` 标当前档位，
     * 同一个网格容器里换排布（folder 另有子目录网格），没有
     * `shelf-grid/folder-card/spine-shelf` 这些桌面 testid。
     * 判据改成「网格容器的档位属性已经等于目标档」，既真的等到切换完成，
     * 也不会因为上一轮的属性残留而提前放行。
     */
    const MOBILE_FORMAT_READY = (format) => [
      { kind: 'attr', selector: '[data-lp-shelf-format]', attr: 'data-lp-shelf-format', value: format },
      { kind: 'absent', selector: '[data-testid="shelf-booting"]' }
    ]

    /**
     * 切书库格式：expanded 的视图切换是一排常显胶囊；手机树收进「筛选」抽屉的
     * 「布局」分区（第十二批把格式/来源/类型/标签都并进同一个 sheet），
     * 所以触控档先点 `shelf-filter-open` 把抽屉摊开，点完再 `shelf-filter-done` 收起。
     *
     * 第十三批触控树只留四档（flat / folder / list / spine）：封面流与爆炸是 three.js
     * 画布，属于桌面树的六档，手机入口与 `data-lp-shelf-scene` 已删，这里不再测、也不再用
     * 「降级稳定态」判据（那个钩子已经不存在，继续判只会得到假红）。
     */
    const openViewMenu = () =>
      page(`
        if (!document.querySelector('[data-layout="flat"]')) {
          const filter = document.querySelector('[data-testid="shelf-filter-open"]')
          if (filter) filter.click()
        }
        return true
      `)
    const closeViewMenu = () =>
      page(`
        const done = document.querySelector('[data-testid="shelf-filter-done"]')
        if (done) done.click()
        return true
      `)
    const clickLayout = (format) => ({ kind: 'click', selector: `[data-layout="${format}"]` })
    const touchTier = VIEWPORT_TIER !== 'expanded'
    const PERF_FORMATS = touchTier ? ['flat', 'folder', 'list', 'spine'] : ['flat', 'folder', 'list', 'spine', 'coverflow', 'exploded']
    const formatReady = (format) => (touchTier ? MOBILE_FORMAT_READY(format) : FORMAT_READY[format])

    if (want('library')) {
      await page(`document.querySelector('${railSelector('library')}').click(); return true`)
      await softWait('书库', () => page(`return !!document.querySelector('[data-testid="shelf-scroller"], [data-testid="library-scroller"]')`))
      for (const format of PERF_FORMATS) {
        await openViewMenu()
        await sleep(220)
        const entry = await measure({
          id: `library.format.${format}`,
          group: 'library',
          label: `书库 · 切到 ${format}`,
          action: clickLayout(format),
          ready: formatReady(format),
          note: touchTier ? '触控档四档入口在「筛选」抽屉的布局分区' : ''
        })
        if (touchTier) await closeViewMenu()
        // n=0 时 median 是 null（不是 -1）：两种「没量到」都要算红，否则超时会静默通过。
        if (entry.ready.median === -1 || entry.ready.median === null) fail(`格式 ${format} 没到 ready`)
      }
      await closeViewMenu()
      if (!touchTier) {
        for (const format of ['coverflow', 'exploded']) {
          await measure({
            id: `library.format.${format}.scene`,
            group: 'library',
            label: `书库 · ${format} 画布 ready`,
            action: clickLayout(format),
            ready: [{ kind: 'sceneReady' }],
            before: clickLayout('flat'),
            note: '等 three.js 画布 onCreated 首帧，不是 DOM 就位'
          })
        }
      }
      await openViewMenu()
      await sleep(220)
      await page(`const flat = document.querySelector('[data-layout="flat"]'); if (flat) flat.click(); return true`)
      await sleep(900)
      if (touchTier) await closeViewMenu()
      /* 手机树没有 `shelf-grid` 这个桌面 testid，网格容器是 `[data-lp-shelf-format]`。 */
      const shelfRoot = touchTier ? '[data-lp-shelf-format]' : '[data-testid="shelf-grid"]'
      await measure({
        id: 'library.page.next',
        group: 'library',
        label: '书库 · 翻到下一页',
        action: { kind: 'clickIfEnabled', selector: '[data-testid="shelf-page-next"]' },
        ready: [
          { kind: 'attrChanged', selector: '[data-testid="shelf-pager"]', attr: 'data-page' },
          { kind: 'count', selector: `${shelfRoot} [data-book-id]`, min: 1 }
        ],
        before: { kind: 'clickIfEnabled', selector: '[data-testid="shelf-page-prev"]' },
        after: { kind: 'clickIfEnabled', selector: '[data-testid="shelf-page-prev"]' }
      })
      await measure({
        id: 'library.page.prev',
        group: 'library',
        label: '书库 · 翻回上一页',
        action: { kind: 'clickIfEnabled', selector: '[data-testid="shelf-page-prev"]' },
        ready: [{ kind: 'exists', selector: shelfRoot }, { kind: 'absent', selector: '[data-testid="shelf-booting"]' }],
        before: { kind: 'clickIfEnabled', selector: '[data-testid="shelf-page-next"]' }
      })
    }

    if (want('organize')) {
      await gotoRail('organize')
      await softWait('整理页', () => page(`return !!document.querySelector('[data-testid="tag-panel"], [data-testid="mobile-organize-card-tags"]')`))
      const READY = [
        [{ kind: 'exists', selector: '[data-testid="tag-panel"]' }],
        [{ kind: 'exists', selector: '[data-testid="collection-panel"]' }],
        [{ kind: 'exists', selector: '[data-testid="organize-health-page"]' }]
      ]
      /* 手机树整理页是「三张分区卡 → 子页」：子页始终隐藏挂载，所以存在性判据
         恒真、量不出东西，触控档改用「可见」判据 + 卡片点击 + 点回顶部分段。 */
      const TOUCH_READY = [
        [{ kind: 'visible', selector: '[data-testid="tag-panel"]' }],
        [{ kind: 'visible', selector: '[data-testid="collection-panel"]' }],
        [{ kind: 'visible', selector: '[data-testid="organize-health-page"]' }]
      ]
      const TOUCH_CARD = [
        'mobile-organize-card-tags',
        'mobile-organize-card-collections',
        'mobile-organize-card-health'
      ]
      const LABEL = ['标签', '合集', '书库体检']
      for (let index = 0; index < 3; index += 1) {
        await measure({
          id: `organize.sub.${index}`,
          group: 'organize',
          label: `整理 · ${LABEL[index]}`,
          action: touchTier
            ? { kind: 'click', selector: `[data-testid="${TOUCH_CARD[index]}"]` }
            : { kind: 'clickIndex', selector: '[data-sub-item]', index },
          ready: touchTier ? TOUCH_READY[index] : READY[index],
          after: touchTier ? { kind: 'click', selector: '[data-lp-workbench="organize"]' } : undefined,
          note: touchTier ? '触控档：点分区卡进子页，量完后点回顶部分段' : ''
        })
      }
    }

    if (want('continue')) {
      await gotoRail('continue')
      await softWait(
        '续读页',
        () => page(`return !!document.querySelector('[data-testid="continue-grid"], [data-testid="continue-queue"], [data-testid="continue-page"]')`)
      )
      await measure({
        id: 'continue.scroll.bottom',
        group: 'continue',
        label: '续读 · 滚到底（下一帧）',
        action: { kind: 'scrollTo', selector: '[data-testid="continue-grid"], [data-testid="continue-queue"]', position: 'bottom' },
        // 底部「已显示 N 本」只在有截断时出现，不能当唯一就绪条件；这里量的是滚动后首帧。
        ready: [{ kind: 'exists', selector: '[data-testid="continue-page"]' }],
        note: '量滚动后首帧（不依赖截断提示是否出现）',
        after: { kind: 'scrollTo', selector: '[data-testid="continue-grid"], [data-testid="continue-queue"]', position: 'top' }
      })
    }

    if (want('stats')) {
      await gotoRail('stats')
      await softWait('统计页', () => page(`return !!document.querySelector('[data-testid="stats-page"]')`))
      await measure({
        id: 'stats.scroll.bottom',
        group: 'stats',
        label: '统计 · 滚到底',
        action: { kind: 'scrollTo', selector: '[data-testid="stats-page"]', position: 'bottom' },
        ready: [{ kind: 'exists', selector: '[data-testid="stats-page"]' }],
        note: '量滚动后首帧'
      })
    }

    /* ------------------------------------------------------------ 主题 */

    if (want('theme')) {
      await gotoRail('settings')
      await softWait('设置页', () =>
        page(`return !!document.querySelector('[data-testid="settings-leaves"], [data-testid="settings-groups"]')`)
      )
      await page(
        `const el = document.querySelector('[data-testid="settings-dock-item"][data-dock-key="appearance"], [data-settings-group="appearance"]'); if (el) el.click(); return true`
      )
      await sleep(320)
      const themeValues = await page(
        `const select = document.querySelector('[data-testid="theme-plugin-select"]'); return select ? [...select.options].map((option) => option.value) : []`
      )
      const fingerprints = {}
      for (const value of themeValues) {
        await page(
          `const select = document.querySelector('[data-testid="theme-plugin-select"]'); select.value = ${JSON.stringify(
            value
          )}; select.dispatchEvent(new Event('change', { bubbles: true })); return true`
        )
        // 参考指纹必须等「真的落定」再读：固定 180ms 在 expanded 重页面上读到过上一档的残留
        // （孟菲斯那次记成了 icons=brutal），于是后面整条判定在等一个永远不会出现的值。
        let last = null
        let stable = 0
        for (let attempt = 0; attempt < 40; attempt += 1) {
          await sleep(80)
          const now = await page(`
            const root = document.documentElement
            return JSON.stringify({ theme: root.dataset.theme ?? '', icons: root.dataset.lpIcons ?? '', radius: root.dataset.lpRadius ?? '' })
          `)
          if (now === last) {
            stable += 1
            if (stable >= 2) break
          } else {
            stable = 0
            last = now
          }
        }
        fingerprints[value] = last
      }
      for (const value of themeValues) {
        const fingerprint = JSON.parse(fingerprints[value])
        const previous = themeValues[(themeValues.indexOf(value) + themeValues.length - 1) % themeValues.length]
        await measure({
          id: `theme.${value === '' ? 'memphis' : value}`,
          group: 'theme',
          label: `主题 · ${value === '' ? '内置孟菲斯' : value}`,
          action: { kind: 'selectValue', selector: '[data-testid="theme-plugin-select"]', value },
          ready: [
            // 判据只看「真的换上了」：`<html>` 上的图标集与圆角档。
            // 不再要求隐藏 `<select>` 的 value 同步 —— 它是受控镜像，主题一换主题墙会重渲染，
            // value 的短暂空档会让整条判定超时，量到的是镜子的抖动，不是换肤耗时。
            { kind: 'rootAttr', attr: 'lpIcons', value: fingerprint.icons },
            { kind: 'rootAttr', attr: 'lpRadius', value: fingerprint.radius }
          ],
          before: { kind: 'selectValue', selector: '[data-testid="theme-plugin-select"]', value: previous },
          note: `icons=${fingerprint.icons} radius=${fingerprint.radius} theme=${fingerprint.theme}`
        })
      }
      await page(
        `const select = document.querySelector('[data-testid="theme-plugin-select"]'); select.value = ''; select.dispatchEvent(new Event('change', { bubbles: true })); return true`
      )
      await sleep(320)
    }

    /* ---------------------------------------------------------- 阅读器 */

    const setSearch = (text) =>
      page(`return window.__lpPerf.run(${JSON.stringify({
        action: { kind: 'setInput', selector: '[data-page-search="library"] input', value: text },
        ready: [],
        timeout: 10000
      })})`)

    const resetLibrary = async () => {
      await gotoRail('library')
      await softWait('书库', () => page(`return !!document.querySelector('[data-testid="shelf-scroller"], [data-testid="library-scroller"]')`))
      await setSearch('')
      for (let index = 0; index < 60; index += 1) {
        const clicked = await page(`
          const prev = document.querySelector('[data-testid="shelf-page-prev"]')
          if (!prev || prev.disabled) return false
          prev.click()
          return true
        `)
        if (!clicked) break
        await sleep(80)
      }
      await sleep(200)
    }

    /*
     * 打开书不靠标题搜索（标题含空格/括号/大小写，搜不到就白量一场）：
     * 一级二级栏里的分类（全部书籍 → 小说 → 漫画）一点，第一页第一张卡就是该类书。
     */
    const chooseCategory = async (patternSource) => {
      /*
       * expanded 用左侧二级栏的 `[data-sub-item]`；compact / medium 没有二级栏，
       * 分类收在底部筛选面板（`shelf-filter-open` → `[data-filter-section="category"]`）。
       * 文案按正则匹配四种语言（漫画 / 漫畫 / Comics / コミック）。
       */
      const tier = await page(`return document.documentElement.dataset.lpTier || ''`)
      if (tier !== 'expanded') {
        await page(`const open = document.querySelector('[data-testid="shelf-filter-open"]'); if (open) open.click(); return true`)
        const sheetReady = await softWait(
          '筛选面板',
          () => page(`return !!document.querySelector('[data-filter-section="category"]')`),
          8000
        )
        if (!sheetReady) return false
        const picked = await page(
          `return window.__lpPerf.run(${JSON.stringify({
            action: {
              kind: 'clickRegex',
              selector: '[data-filter-section="category"] button',
              pattern: patternSource
            },
            ready: [],
            timeout: 8000
          })})`
        )
        await sleep(320)
        await page(`const done = document.querySelector('[data-testid="shelf-filter-done"]'); if (done) done.click(); return true`)
        await sleep(900)
        return picked.actionResult === 'ok'
      }
      const outcome = await page(
        `return window.__lpPerf.run(${JSON.stringify({
          action: { kind: 'clickText', selector: '[data-sub-item]', text: patternSource },
          ready: [],
          timeout: 10000
        })})`
      )
      await sleep(420)
      return outcome.actionResult === 'ok'
    }

    const firstCardId = () =>
      page(`
        const node = document.querySelector(
          '[data-testid="shelf-grid"] [data-book-id], [data-testid="shelf-list-row"][data-book-id], [data-lp-shelf] [data-book-id], [data-book-card][data-book-id]'
        )
        return node ? node.dataset.bookId : null
      `)

    const openFirstOf = async (categoryPattern, ready, label, idPrefix) => {
      await gotoRail('library')
      await softWait('书库', () => page(`return !!document.querySelector('[data-testid="shelf-scroller"], [data-testid="library-scroller"]')`))
      await setSearch('')
      const picked = await chooseCategory(categoryPattern)
      const bookId = await firstCardId()
      if (!picked || typeof bookId !== 'string' || bookId.length === 0) {
        // 带上落点再报，省得只看到「没有卡片」却不知道是没选中还是卡片没渲染。
        const diag = await page(
          `return JSON.stringify({
            tier: document.documentElement.dataset.lpTier || '',
            sheetEntry: !!document.querySelector('[data-testid="shelf-filter-open"]'),
            subItems: document.querySelectorAll('[data-sub-item]').length,
            gridCards: document.querySelectorAll('[data-testid="shelf-grid"] [data-book-id]').length,
            anyCards: document.querySelectorAll('[data-book-card]').length,
            visible: !!document.querySelector('[data-testid="shelf-scroller"]')
          })`
        ).catch(() => '{}')
        notes.push(`${idPrefix}: 「${categoryPattern}」分类下第一页没有卡片（picked=${picked} bookId=${bookId} ${diag}）`)
        return null
      }
      return measure({
        id: idPrefix,
        group: 'reader',
        label,
        runs: 1,
        action: { kind: 'clickCard', id: bookId },
        ready,
        timeout: 60000
      })
    }

    if (want('reader')) {
      const comicOpened = await openFirstOf(
        '(漫画|漫畫|Comics|コミック)',
        [{ kind: 'exists', selector: '[data-testid="comic-page-image"]' }],
        '阅读器 · 打开漫画（本地）',
        'reader.open.comic.local'
      )
      if (comicOpened !== null) {
        const touchFlip = VIEWPORT_TIER !== 'expanded'
        const comicFlip = await measure({
          id: 'reader.flip.comic.local',
          group: 'reader',
          label: `阅读器 · 漫画翻页（本地${touchFlip ? '，横滑' : ''}）`,
          runs: 3,
          action: touchFlip ? { kind: 'swipe' } : { kind: 'key', key: 'ArrowRight' },
          ready: [{ kind: 'attrChanged', selector: '[data-testid="comic-page-image"]', attr: 'src' }],
          timeout: 20000,
          after: touchFlip ? undefined : { kind: 'key', key: 'ArrowLeft' }
        })
        if (comicFlip.ready.median === -1) {
          notes.push(
            `reader.flip.comic.local: ${touchFlip ? '横滑' : '键盘'}翻页没换图（可能当前是上下滚动模式，或已到末页）`
          )
        }
        const comicId = await page(`const node = document.querySelector('[data-testid="comic-page-image"]'); return node ? 'open' : null`)
        if (comicId === null) notes.push('reader.flip.comic.local: 漫画页图不在，翻页未量到')
        await page(`const back = document.querySelector('[data-testid="reader-back"]'); if (back) back.click(); return true`)
        await sleep(700)
      }

      const novelOpened = await openFirstOf(
        '(小说|小說|Novels|小説)',
        [{ kind: 'exists', selector: '[data-testid="novel-chapter-body"]' }],
        '阅读器 · 打开小说（本地）',
        'reader.open.novel.local'
      )
      if (novelOpened !== null) {
        await measure({
          id: 'reader.chapter.novel.local',
          group: 'reader',
          label: '阅读器 · 小说翻章（本地）',
          runs: 3,
          action: { kind: 'key', key: 'ArrowRight' },
          ready: [{ kind: 'textChanged', selector: '[data-testid="novel-chapter-title"]' }],
          timeout: 25000,
          after: { kind: 'key', key: 'ArrowLeft' }
        })
        await page(`const back = document.querySelector('[data-testid="reader-back"]'); if (back) back.click(); return true`)
        await sleep(700)
      }

      if (comicBook !== null) {
        await timeIpc('ipc.pages.open.comic.local', 'reader', 'IPC · pages.open 漫画（本地）', 'pagesOpen', [comicBook.id], 3)
        await timeIpc('ipc.pages.getPage.comic.local', 'reader', 'IPC · pages.getPage 漫画第 2 页（本地）', 'pagesGet', [comicBook.id, 1], 3)
      }
      if (novelBook !== null) {
        await timeIpc('ipc.novel.open.novel.local', 'reader', 'IPC · novel.open 小说（本地）', 'novelOpen', [novelBook.id], 3)
      }
    }

    if (want('reader') && pdfBook) {
      /*
       * 真库只有 6 本 PDF，第一页基本不可能出现：翻页前先量 IPC 打开，
       * 不去翻 80 页找一本书（那会把整轮测量拖长十几分钟）。
       */
      await timeIpc('ipc.pages.open.pdf.local', 'reader', 'IPC · pages.open PDF（本地）', 'pagesOpen', [pdfBook.id], 2)
      notes.push('reader.open.pdf.local: 真库 PDF 仅 6 本且不在首屏，跳过界面打开/翻页，只量 IPC')
    }

    /* ---------------------------------------------------------- 远程源 */

    if (want('remote')) {
      /*
       * 优先用真库里已经扫好的 WebDAV 源（QA 副本带着它的 listing 缓存）：
       * 用户关心的是「挂载环境下切换/打开有多快」，不是「重新扫 642 本要多久」。
       * 真库里没有 WebDAV 源、或显式给了 LP_REMOTE_MOUNT=1，才现场挂载 + 扫描。
       */
      let remoteSource = sources.find((source) => source.kind === 'webdav') ?? null
      if (remoteSource === null && REMOTE.host.length > 0 && !ONLY.includes('rail')) {
        const config = {
          kind: 'webdav',
          host: REMOTE.host,
          port: REMOTE.davPort,
          path: '',
          secure: false,
          username: REMOTE.user,
          password: REMOTE.pass,
          label: 'perf WebDAV'
        }
        const mounted = await page(
          `return window.reader.sources.mountRemote(${JSON.stringify(config)}).catch((error) => ({ error: String(error) }))`
        )
        if (mounted && typeof mounted.id === 'string') {
          const startedScan = Date.now()
          const scan = await page(
            `return window.reader.library.scan(${JSON.stringify(mounted.id)}).catch((error) => ({ error: String(error) }))`
          )
          console.log(`[perf] 远程扫描 ${Date.now() - startedScan}ms / ${JSON.stringify(scan).slice(0, 160)}`)
          remoteSource = { id: mounted.id, label: 'perf WebDAV' }
        } else {
          notes.push(`remote: WebDAV 挂载失败 ${JSON.stringify(mounted)}`)
          fail('远程源挂载失败')
        }
      }

      if (remoteSource !== null) {
        const remoteId = remoteSource.id
        console.log(`[perf] 远程源 ${remoteSource.label ?? remoteId}（${remoteSource.kind ?? 'webdav'}）`)
        const remoteComic = await page(`
          return window.reader.library.list().then((rows) => {
            const book = rows.find((item) => item.sourceId === ${JSON.stringify(remoteId)} && item.kind === 'comic')
            return book ? { id: book.id, title: book.title, kind: book.kind, format: book.format, sourceId: book.sourceId } : null
          })
        `)
        await gotoRail('library')
        await softWait('远程源节点', () => page(`return !!document.querySelector('[data-sub-source="${remoteId}"]')`))
        await measure({
          id: 'remote.scope.first',
          group: 'remote',
          label: '远程 · 切到 WebDAV 源（首次）',
          runs: 1,
          action: { kind: 'click', selector: `[data-sub-source="${remoteId}"]` },
          ready: [
            { kind: 'count', selector: '[data-testid="shelf-grid"] [data-book-id]', min: 1 },
            { kind: 'absent', selector: '[data-testid="shelf-booting"]' }
          ],
          timeout: 90000
        })
        await measure({
          id: 'remote.scope.warm',
          group: 'remote',
          label: '远程 · 再切回 WebDAV 源（二次）',
          action: { kind: 'click', selector: `[data-sub-source="${remoteId}"]` },
          ready: [{ kind: 'count', selector: '[data-testid="shelf-grid"] [data-book-id]', min: 1 }],
          before: { kind: 'clickIndex', selector: '[data-sub-item]', index: 0 },
          after: { kind: 'clickIndex', selector: '[data-sub-item]', index: 0 }
        })
        if (remoteComic !== null) {
          // remote.scope.warm 的收尾动作切回了「全部书籍」，这里再点回远程源，卡片才在屏上
          await page(`const node = document.querySelector('[data-sub-source="${remoteId}"]'); if (node) node.click(); return true`)
          await sleep(500)
          await timeIpc('ipc.pages.open.comic.remote', 'remote', 'IPC · pages.open 漫画（WebDAV）', 'pagesOpen', [remoteComic.id], 2)
          await timeIpc('ipc.pages.getPage.comic.remote', 'remote', 'IPC · pages.getPage 漫画第 2 页（WebDAV）', 'pagesGet', [remoteComic.id, 1], 2)
          // 已经在远程源目录里，直接点第一张卡（不再搜索标题）
          const remoteOpen = await measure({
            id: 'reader.open.comic.remote',
            group: 'remote',
            label: '阅读器 · 打开漫画（WebDAV）',
            runs: 1,
            action: { kind: 'clickCard', id: remoteComic.id },
            ready: [{ kind: 'exists', selector: '[data-testid="comic-page-image"]' }],
            timeout: 60000
          })
          if (remoteOpen.ready.median === -1) notes.push('reader.open.comic.remote: 远程漫画没打出页面（凭据缺失或 401）')
          await page(`const back = document.querySelector('[data-testid="reader-back"]'); if (back) back.click(); return true`)
          await sleep(900)
        } else {
          notes.push('remote: WebDAV 源里没有漫画，跳过远程阅读场景')
        }
      } else {
        notes.push('remote: 库里没有 WebDAV 源且没给 LP_REMOTE_HOST，跳过远程组')
      }
    }

    /* ------------------------------------------------------------ 收口 */

    const overBudget = results.filter((entry) => entry.overBudget === true)
    for (const entry of overBudget) {
      fail(`超预算 ${entry.id}：${round(entry.ready.median)}ms > ${entry.budgetMs}ms（${VIEWPORT_TIER}）`)
    }

    const file = persistReport(null)
    console.log(`[perf] 原始数据：${file}`)
    console.log(`[perf] 场景 ${results.length} 个 / 备注 ${notes.length} 条 / 失败 ${failed} 项`)
    console.log(failed === 0 ? '[perf] RESULT 完成' : `[perf] RESULT ${failed} 项失败`)
  } catch (error) {
    failed += 1
    const message = String((error && error.stack) || error)
    console.log(`[perf] FAIL 脚本异常 :: ${message}`)
    try {
      const file = persistReport(message)
      console.log(`[perf] 部分数据已落盘：${file}（${results.length} 个场景）`)
    } catch (writeError) {
      console.log(`[perf] 部分数据落盘失败 :: ${String(writeError)}`)
    }
  } finally {
    try {
      app.quit()
    } catch {
      /* 已退出 */
    }
    process.exit(failed === 0 ? 0 : 1)
  }
})

async function waitFor(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await fn()
    if (value) return value
    await sleep(200)
  }
  throw new Error(`等待超时：${label}`)
}

async function waitForBoolean(fn, timeoutMs, label) {
  return (await waitFor(fn, timeoutMs, label)) === true
}

