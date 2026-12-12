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

  const applyAction = (action) => {
    if (!action) return 'noop'
    if (Array.isArray(action)) {
      for (const item of action) applyAction(item)
      return 'ok'
    }
    switch (action.kind) {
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
        const pane = query('[data-testid="settings-pane"]')
        const list = query('[data-testid="settings-leaves"]')
        if (!pane || !list) return false
        if ((pane.dataset.paneKey ?? '') !== descriptor.key) return false
        const expected = Number(list.dataset.leafCount ?? '0')
        return expected > 0 && queryAll('[data-settings-leaf-mounted="true"]').length === expected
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
        actionResult = applyAction(spec.action)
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
  results.push(entry)
  console.log(
    `[perf] ${entry.label.padEnd(42, ' ')} ready=${String(round(entry.ready.median)).padStart(7)}ms p95=${String(
      round(entry.ready.p95)
    ).padStart(7)}ms first=${String(round(entry.firstFrame.median)).padStart(6)}ms gap=${String(
      round(entry.gap.median)
    ).padStart(6)}ms n=${entry.ready.n}${entry.note ? ` :: ${entry.note}` : ''}`
  )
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
    win.setContentSize(1440, 900)
    const raw = (code) => wc.executeJavaScript(code, true)
    const page = (statements) => wc.executeJavaScript(`(async () => { ${statements} })()`, true)

    await waitFor(() => page('return typeof window.reader === "object"').catch(() => false), 60000, 'preload API')
    await waitFor(
      () => page(`return !!document.querySelector('[data-rail="library"]')`).catch(() => false),
      60000,
      '一级栏'
    )
    await raw(`(${pageEngine.toString()})()`)
    const engineReady = await page('return typeof window.__lpPerf === "object"')
    if (engineReady !== true) fail('测量引擎没装上')
    await waitForBoolean(
      () =>
        page(
          `return !!document.querySelector('[data-testid="shelf-scroller"]') && !document.querySelector('[data-testid="shelf-booting"]')`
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
      library: '[data-testid="shelf-scroller"]',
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
    const goRail = (key, previous) => ({
      action: { kind: 'click', selector: `[data-rail="${key}"]` },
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
    const goDock = (key) => ({
      action: { kind: 'click', selector: `[data-testid="settings-dock-item"][data-dock-key="${key}"]` },
      ready: [{ kind: 'paneReady', key }]
    })

    if (want('settings')) {
      await page(`document.querySelector('[data-rail="settings"]').click(); return true`)
      await softWait('设置页', () => page(`return !!document.querySelector('[data-testid="settings-leaves"]')`))
      for (const dock of DOCK) {
        await measure({ id: `settings.dock.${dock.key}`, group: 'settings', label: `设置 · 切到「${dock.label}」`, ...goDock(dock.key) })
      }
      for (const dock of DOCK) {
        await page(
          `document.querySelector('[data-testid="settings-dock-item"][data-dock-key="${dock.key}"]').click(); return true`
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

    /* ---------------------------------------------------- 书库六档格式 */

    const FORMAT_READY = {
      flat: [{ kind: 'exists', selector: '[data-testid="shelf-grid"]' }, { kind: 'absent', selector: '[data-testid="shelf-booting"]' }],
      folder: [{ kind: 'exists', selector: '[data-testid="folder-card"]' }],
      list: [{ kind: 'exists', selector: '[data-testid="shelf-list-row"]' }],
      spine: [{ kind: 'exists', selector: '[data-testid="spine-shelf"]' }],
      coverflow: [{ kind: 'exists', selector: '[data-testid="coverflow-shelf"]' }],
      exploded: [{ kind: 'exists', selector: '[data-testid="exploded-shelf"]' }]
    }

    if (want('library')) {
      await page(`document.querySelector('[data-rail="library"]').click(); return true`)
      await softWait('书库', () => page(`return !!document.querySelector('[data-testid="shelf-scroller"]')`))
      for (const format of ['flat', 'folder', 'list', 'spine', 'coverflow', 'exploded']) {
        const entry = await measure({
          id: `library.format.${format}`,
          group: 'library',
          label: `书库 · 切到 ${format}`,
          action: { kind: 'click', selector: `[data-testid="library-view-switch"] [data-layout="${format}"]` },
          ready: FORMAT_READY[format]
        })
        if (entry.ready.median === -1) fail(`格式 ${format} 没到 ready`)
      }
      for (const format of ['coverflow', 'exploded']) {
        await measure({
          id: `library.format.${format}.scene`,
          group: 'library',
          label: `书库 · ${format} 画布 ready`,
          action: { kind: 'click', selector: `[data-testid="library-view-switch"] [data-layout="${format}"]` },
          ready: [{ kind: 'sceneReady' }],
          before: { kind: 'click', selector: `[data-testid="library-view-switch"] [data-layout="flat"]` },
          note: '等 three.js 画布 onCreated 首帧，不是 DOM 就位'
        })
      }
      await page(`document.querySelector('[data-testid="library-view-switch"] [data-layout="flat"]').click(); return true`)
      await sleep(900)
      await measure({
        id: 'library.page.next',
        group: 'library',
        label: '书库 · 翻到下一页',
        action: { kind: 'clickIfEnabled', selector: '[data-testid="shelf-page-next"]' },
        ready: [
          { kind: 'attrChanged', selector: '[data-testid="shelf-pager"]', attr: 'data-page' },
          { kind: 'count', selector: '[data-testid="shelf-grid"] [data-book-id]', min: 1 }
        ],
        before: { kind: 'clickIfEnabled', selector: '[data-testid="shelf-page-prev"]' },
        after: { kind: 'clickIfEnabled', selector: '[data-testid="shelf-page-prev"]' }
      })
      await measure({
        id: 'library.page.prev',
        group: 'library',
        label: '书库 · 翻回上一页',
        action: { kind: 'clickIfEnabled', selector: '[data-testid="shelf-page-prev"]' },
        ready: [{ kind: 'exists', selector: '[data-testid="shelf-grid"]' }, { kind: 'absent', selector: '[data-testid="shelf-booting"]' }],
        before: { kind: 'clickIfEnabled', selector: '[data-testid="shelf-page-next"]' }
      })
    }

    if (want('organize')) {
      await page(`document.querySelector('[data-rail="organize"]').click(); return true`)
      await softWait('整理页', () => page(`return !!document.querySelector('[data-testid="tag-panel"]')`))
      const READY = [
        [{ kind: 'exists', selector: '[data-testid="tag-panel"]' }],
        [{ kind: 'exists', selector: '[data-testid="collection-panel"]' }],
        [{ kind: 'exists', selector: '[data-testid="organize-health-page"]' }]
      ]
      const LABEL = ['标签', '合集', '书库体检']
      for (let index = 0; index < 3; index += 1) {
        await measure({
          id: `organize.sub.${index}`,
          group: 'organize',
          label: `整理 · ${LABEL[index]}`,
          action: { kind: 'clickIndex', selector: '[data-sub-item]', index },
          ready: READY[index]
        })
      }
    }

    if (want('continue')) {
      await page(`document.querySelector('[data-rail="continue"]').click(); return true`)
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
      await page(`document.querySelector('[data-rail="stats"]').click(); return true`)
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
      await page(`document.querySelector('[data-rail="settings"]').click(); return true`)
      await softWait('设置页', () => page(`return !!document.querySelector('[data-testid="settings-leaves"]')`))
      await page(`document.querySelector('[data-testid="settings-dock-item"][data-dock-key="appearance"]').click(); return true`)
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
        await sleep(180)
        fingerprints[value] = await page(`
          const root = document.documentElement
          return JSON.stringify({ theme: root.dataset.theme ?? '', icons: root.dataset.lpIcons ?? '', radius: root.dataset.lpRadius ?? '' })
        `)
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
            { kind: 'rootAttr', attr: 'lpIcons', value: fingerprint.icons },
            { kind: 'rootAttr', attr: 'lpRadius', value: fingerprint.radius },
            { kind: 'selectValue', selector: '[data-testid="theme-plugin-select"]', value }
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
      await page(`document.querySelector('[data-rail="library"]').click(); return true`)
      await softWait('书库', () => page(`return !!document.querySelector('[data-testid="shelf-scroller"]')`))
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
    const chooseCategory = async (label) => {
      const outcome = await page(
        `return window.__lpPerf.run(${JSON.stringify({
          action: { kind: 'clickText', selector: '[data-sub-item]', text: label },
          ready: [],
          timeout: 10000
        })})`
      )
      await sleep(420)
      return outcome.actionResult === 'ok'
    }

    const firstCardId = () =>
      page(`const node = document.querySelector('[data-testid="shelf-grid"] [data-book-id], [data-testid="shelf-list-row"][data-book-id]'); return node ? node.dataset.bookId : null`)

    const openFirstOf = async (categoryLabel, ready, label, idPrefix) => {
      await page(`document.querySelector('[data-rail="library"]').click(); return true`)
      await softWait('书库', () => page(`return !!document.querySelector('[data-testid="shelf-scroller"]')`))
      await setSearch('')
      const picked = await chooseCategory(categoryLabel)
      const bookId = await firstCardId()
      if (!picked || typeof bookId !== 'string' || bookId.length === 0) {
        notes.push(`${idPrefix}: 「${categoryLabel}」分类下第一页没有卡片`)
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
        '漫画',
        [{ kind: 'exists', selector: '[data-testid="comic-page-image"]' }],
        '阅读器 · 打开漫画（本地）',
        'reader.open.comic.local'
      )
      if (comicOpened !== null) {
        const comicFlip = await measure({
          id: 'reader.flip.comic.local',
          group: 'reader',
          label: '阅读器 · 漫画翻页（本地）',
          runs: 3,
          action: { kind: 'key', key: 'ArrowRight' },
          ready: [{ kind: 'attrChanged', selector: '[data-testid="comic-page-image"]', attr: 'src' }],
          timeout: 20000,
          after: { kind: 'key', key: 'ArrowLeft' }
        })
        if (comicFlip.ready.median === -1) notes.push('reader.flip.comic.local: 键盘翻页没换图（可能当前是上下滚动模式）')
        const comicId = await page(`const node = document.querySelector('[data-testid="comic-page-image"]'); return node ? 'open' : null`)
        if (comicId === null) notes.push('reader.flip.comic.local: 漫画页图不在，翻页未量到')
        await page(`const back = document.querySelector('[data-testid="reader-back"]'); if (back) back.click(); return true`)
        await sleep(700)
      }

      const novelOpened = await openFirstOf(
        '小说',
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
        await page(`document.querySelector('[data-rail="library"]').click(); return true`)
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
