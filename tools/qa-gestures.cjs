// 阅读器手势端到端：真 Electron + 真构建产物 + 真鼠标键盘事件（sendInputEvent）。
//
//   A  点击分区 30 / 40 / 30（左 5% / 中 35% / 右 95%）
//   B  跟手拖拽：拖过门槛翻页、没过门槛弹回、拖完松手不会多吃一次 click
//   C  窄窗口（600px）双页自动收成单页并给出提示
//   D  全屏：按钮 / F 键进入，Esc 只退全屏不退阅读器，再 Esc 才回书架
//
// 前置：`npm run build` + `npm run qa6:prepare`（夹具在 .tmp/qa6-data）。
// 运行：`npm run qa:gestures`
// 夹具 settings.json 会在退出前按原样写回（阅读方向是全局设置，不能污染 qa6）。
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const QA_DATA = path.join(REPO, '.tmp', 'qa6-data')
const QA_USERDATA = path.join(REPO, '.tmp', 'qa-gestures-userdata')
const SETTINGS = path.join(QA_DATA, 'settings.json')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (name, ok, detail) => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`)
}

for (const required of [QA_DATA, path.join(REPO, 'apps/desktop/out/main/index.js')]) {
  if (!fs.existsSync(required)) {
    console.error(`[qa-gestures] 缺少 ${required}：请先 npm run build && npm run qa6:prepare`)
    app.exit(2)
  }
}
const settingsSnapshot = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS) : null
try { fs.rmSync(QA_USERDATA, { recursive: true, force: true }) } catch { /* 让路 */ }
fs.mkdirSync(QA_USERDATA, { recursive: true })
app.setPath('userData', QA_USERDATA)
process.env.LUMENPRISM_DATA_DIR = QA_DATA
require(path.join(REPO, 'apps/desktop/out/main/index.js'))

async function waitFor(wc, expression, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const v = await wc.executeJavaScript(expression).catch(() => null)
    if (v) return v
    await sleep(100)
  }
  return null
}

const pageOf = (wc) => wc.executeJavaScript(`Number(document.querySelector('[data-lp-reader-kind="comic"]')?.getAttribute('data-lp-reader-page') ?? -1)`)
const PAGE_SETTLE = 1800

async function waitPage(wc, predicate, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs
  let last = -1
  while (Date.now() < deadline) {
    last = await pageOf(wc)
    if (predicate(last)) return last
    await sleep(80)
  }
  return last
}

/** 真鼠标点击（走 Electron 的输入管线，不是 dispatchEvent） */
async function click(wc, x, y) {
  wc.sendInputEvent({ type: 'mouseMove', x, y })
  wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
  await sleep(40)
  wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
}

/** 真鼠标拖拽：按下 → 分步移动 → 松手；`steps` 越少越像甩动 */
async function drag(wc, x, y, dx, steps, stepDelay = 16) {
  wc.sendInputEvent({ type: 'mouseMove', x, y })
  wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
  await sleep(30)
  for (let i = 1; i <= steps; i += 1) {
    wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x + (dx * i) / steps), y, button: 'left' })
    await sleep(stepDelay)
  }
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x + dx), y, button: 'left', clickCount: 1 })
}

async function pressKey(wc, keyCode) {
  wc.sendInputEvent({ type: 'keyDown', keyCode })
  await sleep(30)
  wc.sendInputEvent({ type: 'keyUp', keyCode })
}

app.whenReady().then(async () => {
  let win = null
  while (win === null) {
    win = BrowserWindow.getAllWindows()[0] ?? null
    if (win === null) await sleep(300)
  }
  const wc = win.webContents
  wc.on('console-message', (_e, level, message) => {
    if (level >= 2) console.log('[renderer]', message.slice(0, 400))
  })
  wc.setBackgroundThrottling(false)
  win.show()
  win.setSize(1280, 800)
  await sleep(600)

  await waitFor(wc, `document.querySelectorAll('[data-book-card]').length >= 5`)
  const opened = await wc.executeJavaScript(`(() => {
    const card = [...document.querySelectorAll('[data-book-card]')].find((el) => (el.querySelector('p, span, div')?.textContent || el.textContent || '').includes('002'))
    if (!card) return false
    card.click()
    return true
  })()`)
  check('打开 8 页漫画', opened === true)
  await waitFor(wc, `document.querySelector('[data-lp-reader-kind="comic"]') !== null`)

  /* ---------- 切到横向翻页器（ltr） ---------- */
  await wc.executeJavaScript(`document.querySelector('[data-testid="comic-direction-inline-ltr"]')?.click()`)
  const ready = await waitFor(wc, `document.querySelector('[data-lp-comic-pager]')?.getAttribute('data-lp-comic-ready') === 'true'`)
  check('横向翻页器就绪', ready === true)
  await sleep(500)

  const box = await wc.executeJavaScript(`(() => {
    const r = document.querySelector('[data-lp-comic-pager]').getBoundingClientRect()
    return { left: r.left, top: r.top, width: r.width, height: r.height }
  })()`)
  const cx = Math.round(box.left + box.width / 2)
  const cy = Math.round(box.top + box.height / 2)
  const total = await wc.executeJavaScript(`Number(document.querySelector('[data-lp-reader-kind="comic"]').getAttribute('data-lp-reader-pages'))`)

  // 先回到第 0 页：在中间点一下不会翻页，所以用左缘连点直到页号不再变小
  for (let i = 0; i < total + 2; i += 1) {
    const p = await pageOf(wc)
    if (p <= 0) break
    await click(wc, Math.round(box.left + box.width * 0.05), cy)
    await sleep(PAGE_SETTLE)
  }
  const p0 = await pageOf(wc)
  check('起点落在第 0 页', p0 === 0, p0)

  /* ---------- A 点击分区 ---------- */
  await click(wc, Math.round(box.left + box.width * 0.95), cy)
  const afterRight = await waitPage(wc, (p) => p === p0 + 1)
  check('A1 点右侧 5% → 下一页', afterRight === p0 + 1, afterRight)
  await sleep(300)

  await click(wc, Math.round(box.left + box.width * 0.35), cy)
  await sleep(PAGE_SETTLE)
  const afterCenter = await pageOf(wc)
  check('A2 点中间 35%（40% 工具条区）→ 不翻页', afterCenter === p0 + 1, afterCenter)

  await click(wc, Math.round(box.left + box.width * 0.65), cy)
  await sleep(PAGE_SETTLE)
  check('A3 点中间 65% → 不翻页', (await pageOf(wc)) === p0 + 1)

  await click(wc, Math.round(box.left + box.width * 0.05), cy)
  const afterLeft = await waitPage(wc, (p) => p === p0)
  check('A4 点左侧 5% → 上一页', afterLeft === p0, afterLeft)
  await sleep(300)

  /* ---------- B 跟手拖拽 ---------- */
  const threshold = box.width * 0.3
  await drag(wc, cx, cy, -(threshold + 120), 14)
  const afterDrag = await waitPage(wc, (p) => p === p0 + 1)
  check('B1 向左拖过门槛 → 下一页', afterDrag === p0 + 1, afterDrag)
  await sleep(PAGE_SETTLE)
  check('B2 松手后紧跟的 click 被吞掉（没有连翻两页）', (await pageOf(wc)) === p0 + 1)

  await drag(wc, cx, cy, -40, 8)
  await sleep(PAGE_SETTLE)
  check('B3 向左轻拖 40px（没过门槛）→ 弹回原页', (await pageOf(wc)) === p0 + 1)

  await drag(wc, cx, cy, threshold + 120, 14)
  const afterDragBack = await waitPage(wc, (p) => p === p0)
  check('B4 向右拖过门槛 → 上一页', afterDragBack === p0, afterDragBack)
  await sleep(PAGE_SETTLE)

  // 甩动：位移不大（100px）但分两步快速甩完
  await drag(wc, cx, cy, -100, 2, 8)
  const afterFlick = await waitPage(wc, (p) => p === p0 + 1)
  check('B5 快速甩动 100px → 也算翻页', afterFlick === p0 + 1, afterFlick)
  await sleep(PAGE_SETTLE)

  /* ---------- C 窄窗口双页 ---------- */
  await wc.executeJavaScript(`document.querySelector('[data-testid="comic-page-mode-double"]')?.click()`)
  await sleep(900)
  const wide = await wc.executeJavaScript(`document.querySelector('[data-lp-comic-pager]').querySelectorAll('[data-spread="true"]').length`)
  check('C1 宽窗口下双页生效', wide > 0, wide)
  win.setSize(600, 800)
  await sleep(1200)
  const narrow = await wc.executeJavaScript(`(() => ({
    spreads: document.querySelector('[data-lp-comic-pager]').querySelectorAll('[data-spread="true"]').length,
    hint: document.querySelector('[data-testid="comic-spread-narrow-hint"]') !== null,
    gapDisabled: document.querySelector('[data-testid="comic-spread-gap"] input')?.disabled ?? null,
    singleDisabled: document.querySelector('[data-testid="comic-first-page-single"]')?.disabled ?? null
  }))()`)
  check('C2 窄窗口（600px）双页收成单页', narrow.spreads === 0, narrow)
  check('C3 窄窗口给出「窗口过窄，暂按单页」提示', narrow.hint === true)
  check('C4 窄窗口下中缝 / 首页单排被禁用', narrow.gapDisabled === true && narrow.singleDisabled === true, narrow)
  win.setSize(1280, 800)
  await sleep(1200)
  const wideAgain = await wc.executeJavaScript(`document.querySelector('[data-lp-comic-pager]').querySelectorAll('[data-spread="true"]').length`)
  check('C5 拉宽后双页恢复', wideAgain > 0, wideAgain)

  /* ---------- D 全屏 ---------- */
  await wc.executeJavaScript(`document.querySelector('[data-testid="reader-fullscreen-toggle"]')?.click()`)
  const fsOn = await (async () => {
    const deadline = Date.now() + 4000
    while (Date.now() < deadline) {
      if (win.isFullScreen()) return true
      await sleep(100)
    }
    return false
  })()
  check('D1 点全屏按钮 → 窗口进入全屏', fsOn === true)
  await waitFor(wc, `document.querySelector('[data-testid="reader-fullscreen-toggle"]')?.getAttribute('data-fullscreen') === 'true'`)
  const flagOn = await wc.executeJavaScript(`document.querySelector('[data-testid="reader-fullscreen-toggle"]')?.getAttribute('data-fullscreen')`)
  check('D2 按钮状态跟随主进程广播', flagOn === 'true', flagOn)

  await pressKey(wc, 'Escape')
  const fsOff = await (async () => {
    const deadline = Date.now() + 4000
    while (Date.now() < deadline) {
      if (!win.isFullScreen()) return true
      await sleep(100)
    }
    return false
  })()
  await sleep(600)
  check('D3 Esc 退出全屏', fsOff === true)
  check('D4 退全屏后阅读器还开着（Esc 逐层退出）', (await wc.executeJavaScript(`document.querySelector('[data-lp-reader-kind="comic"]') !== null`)) === true)

  await pressKey(wc, 'F')
  const fsKey = await (async () => {
    const deadline = Date.now() + 4000
    while (Date.now() < deadline) {
      if (win.isFullScreen()) return true
      await sleep(100)
    }
    return false
  })()
  check('D5 按 F 进入全屏', fsKey === true)
  await pressKey(wc, 'F')
  const fsKeyOff = await (async () => {
    const deadline = Date.now() + 4000
    while (Date.now() < deadline) {
      if (!win.isFullScreen()) return true
      await sleep(100)
    }
    return false
  })()
  check('D6 再按 F 退出全屏', fsKeyOff === true)

  await sleep(600)
  await pressKey(wc, 'Escape')
  const backToShelf = await waitFor(wc, `document.querySelector('[data-lp-reader-kind="comic"]') === null`)
  check('D7 非全屏时 Esc 才退回书架', backToShelf === true)

  const failed = results.filter((ok) => !ok).length
  console.log(`\n═══ qa:gestures：${results.length - failed} 通过 / ${failed} 失败 ═══`)
  if (settingsSnapshot !== null) fs.writeFileSync(SETTINGS, settingsSnapshot)
  app.exit(failed > 0 ? 1 : 0)
})
