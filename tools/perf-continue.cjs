/**
 * 续读页性能量测：从切到目标二级页，到第一张卡片可见，同时记录 >50ms 长任务。
 *
 * 用法（先跑 `perf:seed`，并切到 Electron ABI）：
 *   npm run perf:continue -- --label before
 * 结果写到 `.tmp/perf-continue-<label>.json`，控制台打印 3 轮中位数。
 *
 * 量测口径：
 *   - reading：从点一级「续读」开始；
 *   - queue / finished：先到「续读 · 在读」，静置后再点二级项，从二级点击开始；
 *   - 首帧 = 首张卡片插入 DOM 后的下一帧（rAF），避免把「DOM 有了但还没画」算成首帧；
 *   - 长任务 = PerformanceObserver('longtask') 中与量测窗口相交的条目，>50ms 是浏览器定义。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const DATA = path.join(REPO, '.tmp', 'perf-data')
const USERDATA = path.join(REPO, '.tmp', 'perf-userdata')
const MANIFEST = path.join(REPO, '.tmp', 'perf-manifest.json')
const labelIndex = process.argv.indexOf('--label')
const LABEL = labelIndex >= 0 ? String(process.argv[labelIndex + 1] ?? 'run') : 'run'
const ROUNDS = Math.max(1, Number(process.env.PERF_ROUNDS ?? 3) || 3)

if (!fs.existsSync(path.join(DATA, 'lumenprism.db'))) {
  console.error('[perf] 缺少 .tmp/perf-data：先 npm run sqlite:node && npm run perf:seed')
  process.exit(2)
}

try {
  fs.rmSync(USERDATA, { recursive: true, force: true })
} catch {
  try {
    fs.renameSync(USERDATA, `${USERDATA}.old-${Date.now()}`)
  } catch {
    /* 新目录能建起来就继续 */
  }
}
fs.mkdirSync(USERDATA, { recursive: true })
app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = DATA

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

require('../apps/desktop/out/main/index.js')

const PAGE_MEASURE = (view) => `(async () => {
  const waitFor = (fn, timeout = 8000) =>
    new Promise((resolve, reject) => {
      const started = performance.now()
      const tick = () => {
        const value = fn()
        if (value) return resolve(value)
        if (performance.now() - started > timeout) return reject(new Error('waitFor timeout'))
        requestAnimationFrame(tick)
      }
      tick()
    })
  const cardSelector =
    ${JSON.stringify(view)} === 'reading'
      ? '[data-testid="continue-card"]'
      : ${JSON.stringify(view)} === 'queue'
        ? '[data-testid="continue-queue"] li > button'
        : '[data-testid="finished-grid"] article'
  const visible = (el) => {
    if (!el) return false
    const rect = el.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight
  }

  document.querySelector('[data-rail="library"]')?.click()
  await waitFor(() => document.querySelector('[data-testid="library-header"]'))
  await new Promise((resolve) => setTimeout(resolve, 250))

  let target = null
  if (${JSON.stringify(view)} !== 'reading') {
    document.querySelector('[data-rail="continue"]')?.click()
    await waitFor(() => document.querySelector('[data-testid="continue-page"]'))
    await new Promise((resolve) => setTimeout(resolve, 200))
    const label =
      ${JSON.stringify(view)} === 'queue'
        ? ['连续阅读队列', '待读', 'Queue']
        : ['最近读完', '读完', 'Finished']
    target = [...document.querySelectorAll('[data-sub-item]')].find((el) =>
      label.some((item) => (el.textContent ?? '').includes(item))
    )
    if (!target) {
      const labels = [...document.querySelectorAll('[data-sub-item]')].map(
        (el) => (el.textContent ?? '').trim()
      )
      throw new Error('找不到二级项：' + label.join('/') + '；现有：' + labels.join(' | '))
    }
  }

  // 量测窗口只覆盖目标页：queue / finished 不在窗口里夹带「进入在读」那一次渲染。
  const startAt = performance.now()
  const tasks = []
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (entry.startTime >= startAt) {
        tasks.push({ start: entry.startTime - startAt, duration: entry.duration })
      }
    }
  })
  observer.observe({ type: 'longtask', buffered: false })

  const started = performance.now()
  if (${JSON.stringify(view)} === 'reading') {
    document.querySelector('[data-rail="continue"]')?.click()
  } else {
    target.click()
  }

  await waitFor(() => visible(document.querySelector(cardSelector)))
  await new Promise((resolve) => requestAnimationFrame(() => resolve()))
  const firstFrame = performance.now() - started
  await new Promise((resolve) => setTimeout(resolve, 180))
  observer.disconnect()

  const cards =
    ${JSON.stringify(view)} === 'reading'
      ? document.querySelectorAll('[data-testid="continue-card"]').length
      : ${JSON.stringify(view)} === 'queue'
        ? document.querySelectorAll('[data-testid="continue-queue"] li').length
        : document.querySelectorAll('[data-testid="finished-grid"] article').length
  const longTasks = tasks.filter((task) => task.duration > 50)
  return {
    view: ${JSON.stringify(view)},
    firstFrameMs: Number(firstFrame.toFixed(1)),
    longTaskCount: longTasks.length,
    longTaskTotalMs: Number(longTasks.reduce((sum, task) => sum + task.duration, 0).toFixed(1)),
    longTaskMaxMs: Number(Math.max(0, ...longTasks.map((task) => task.duration)).toFixed(1)),
    cards,
    longTasks
  }
})()`

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

app.whenReady().then(async () => {
  try {
    let win = null
    const deadline = Date.now() + 30000
    while (Date.now() < deadline) {
      win = BrowserWindow.getAllWindows()[0] ?? null
      if (win !== null) break
      await sleep(50)
    }
    if (win === null) throw new Error('30s 内没有 BrowserWindow')
    win.setBounds({ x: 20000, y: 0, width: 1440, height: 900 })
    win.webContents.setBackgroundThrottling(false)
    win.showInactive()
    await sleep(600)

    const runs = []
    const views = ['reading', 'queue', 'finished']
    for (let round = 0; round < ROUNDS; round += 1) {
      const order = round % 2 === 0 ? views : [...views].reverse()
      for (const view of order) {
        const result = await win.webContents.executeJavaScript(PAGE_MEASURE(view), true)
        runs.push({ round: round + 1, ...result })
        console.log(
          `[perf] ${LABEL} round ${round + 1} ${view}: ` +
            `${result.firstFrameMs}ms / 长任务 ${result.longTaskCount} 个 ${result.longTaskTotalMs}ms / ` +
            `DOM 卡片 ${result.cards}`
        )
      }
    }

    const summary = Object.fromEntries(
      views.map((view) => {
        const rows = runs.filter((row) => row.view === view)
        return [
          view,
          {
            firstFrameMs: median(rows.map((row) => row.firstFrameMs)),
            longTaskCount: median(rows.map((row) => row.longTaskCount)),
            longTaskTotalMs: median(rows.map((row) => row.longTaskTotalMs)),
            cards: median(rows.map((row) => row.cards))
          }
        ]
      })
    )
    const output = { label: LABEL, generatedAt: new Date().toISOString(), runs, summary }
    fs.writeFileSync(
      path.join(REPO, '.tmp', `perf-continue-${LABEL}.json`),
      JSON.stringify(output, null, 2),
      'utf8'
    )
    console.log(`[perf] ${LABEL} 中位数`)
    console.table(summary)
    win.destroy()
    app.exit(0)
  } catch (error) {
    console.error(`[perf] 失败：${error instanceof Error ? error.stack : String(error)}`)
    app.exit(1)
  }
})
