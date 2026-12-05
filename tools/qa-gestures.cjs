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
// 起点消毒：上一轮 harness 可能把自动阅读留在「开」—— 开着的话阅读器会自己翻页、读完自己切书，
// 手势断言全被它带偏。纵向起跑（手势部分再切横向），自动阅读关。
if (settingsSnapshot !== null) {
  const settings = JSON.parse(settingsSnapshot.toString('utf8'))
  settings.autoReadEnabled = false
  settings.comicDirection = 'ttb'
  fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2))
}
/*
 * 「打开在末页」用例的起点：把一本 8 页漫画的进度写成末页。
 * 它验证的是边缘判定 —— 首次定位逐步落位时经过的「不在末尾」不该算成「离开过末尾」，
 * 否则一本停在末页的书一打开就被判成读完，800ms 后自动跳进下一本。
 */
const PROGRESS = path.join(QA_DATA, 'progress.json')
const progressSnapshot = fs.existsSync(PROGRESS) ? fs.readFileSync(PROGRESS) : null
let lastPageBookId = null
let lastPageTarget = null
let lastPageRoot = null
if (progressSnapshot !== null) {
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO, '.tmp', 'qa6-manifest.json'), 'utf8'))
  // 用 8 页那一本：末页 = 第 7 页
  const target = manifest.books.find((b) => b.relPath === '少年漫/作品A/番外/002.cbz')
  if (target) {
    lastPageBookId = target.id
    lastPageTarget = target
    lastPageRoot = manifest.srcDir
    lastPageTarget.dirs = target.relPath.split('/').slice(0, -1)
    const progress = JSON.parse(progressSnapshot.toString('utf8'))
    progress.entries[target.id] = { permille: 1000, pageIndex: target.pageCount - 1, charOffset: 0, updatedAt: Date.now() }
    fs.writeFileSync(PROGRESS, JSON.stringify(progress))
  }
}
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

  /*
   * 目录视图在根层只摆文件夹卡：按书所在的目录逐层点进去，再点书卡。
   * 不依赖书架停在哪个文件夹、也不依赖「继续阅读」那一排里有谁。
   */
  if (lastPageTarget === null) {
    console.error('[qa-gestures] 夹具里找不到目标漫画，无法继续')
    app.exit(2)
  }
  // 文件夹卡上的 data-dir 是相对书库根的展示路径（根层那一张是空串）
  let relative = ''
  const folderMisses = []
  for (const segment of lastPageTarget.dirs) {
    relative = relative === '' ? segment : `${relative}/${segment}`
    const clicked = await wc.executeJavaScript(`(() => {
      const norm = (value) => (value || '').replace(/\\\\/g, '/').replace(/^\\/+|\\/+$/g, '')
      const card = [...document.querySelectorAll('[data-testid="folder-card"]')].find((el) => norm(el.getAttribute('data-dir')) === ${JSON.stringify(relative)})
      if (!card) return false
      card.click()
      return true
    })()`)
    if (!clicked) folderMisses.push(relative)
    await sleep(600)
  }
  const cardReady = await waitFor(wc, `document.querySelector('[data-book-card="${lastPageBookId}"]') !== null`, 15000)
  if (cardReady === null) {
    console.log('CARDS', await wc.executeJavaScript(`JSON.stringify([...document.querySelectorAll('[data-book-card]')].map((el) => el.getAttribute('data-book-card') + ':' + (el.textContent || '').slice(0, 12)))`))
    console.log('FOLDERS', await wc.executeJavaScript(`JSON.stringify([...document.querySelectorAll('[data-testid="folder-card"]')].map((el) => el.getAttribute('data-dir')))`), '未找到的文件夹：', JSON.stringify(folderMisses))
  }
  const opened = await wc.executeJavaScript(`(() => {
    const card = document.querySelector('[data-book-card="${lastPageBookId}"]')
    if (!card) return false
    card.click()
    return true
  })()`)
  check('打开 8 页漫画', opened === true)
  await waitFor(wc, `document.querySelector('[data-lp-reader-kind="comic"]') !== null`)

  /* ---------- E 打开在末页：什么都不做，不能自己跳进下一本 ---------- */
  // 自动阅读必须关：开着的话阅读器会自己翻页、读完自己切书，那是它的设计行为。
  // 状态不只在 settings.json 里（按书覆盖表），所以像用户一样用开关关掉。
  const autoOn = await wc.executeJavaScript(`document.querySelector('[data-testid="auto-read-toggle"]')?.getAttribute('data-auto-read-enabled') ?? null`)
  if (autoOn === 'true') {
    await wc.executeJavaScript(`document.querySelector('[data-testid="auto-read-toggle"]')?.click()`)
    await sleep(150)
  }
  const autoOff = await wc.executeJavaScript(`document.querySelector('[data-testid="auto-read-toggle"]')?.getAttribute('data-auto-read-enabled') ?? null`)
  check('E3 自动阅读是关的（否则下面的「不跳书」不成立）', autoOff === 'false', { before: autoOn, after: autoOff })
  await sleep(2600)
  const stillBook = await wc.executeJavaScript(`document.querySelector('[data-lp-reader-book]')?.getAttribute('data-lp-reader-book') ?? null`)
  const lastPage = await pageOf(wc)
  check('E1 停在末页的书打开 2.6s 后还是这一本（首次落位不算「离开过末尾」）', stillBook === lastPageBookId, { stillBook, lastPageBookId })
  // 已知限制：纵向虚拟列表按估算行高落位，上方页没解码时落点会偏前（这里可能落在第 2 页附近）。
  // 只记录，不判定 —— 它是「继续阅读落点精度」的问题，不是边缘判定的问题。
  console.log(`INFO E2 打开时落在第 ${lastPage} 页（进度写的是第 7 页）`)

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

  // 事件取证（只在失败时打印）：每个指针 / 点击事件相对内容容器与翻页器的落点，以及页号何时变
  await wc.executeJavaScript(`(() => {
    window.__ev = []
    const page = () => document.querySelector('[data-lp-reader-kind="comic"]')?.getAttribute('data-lp-reader-page') ?? null
    const rec = (e) => {
      const c = document.querySelector('[data-lp-reader-content]')?.getBoundingClientRect()
      const p = document.querySelector('[data-lp-comic-pager]')?.getBoundingClientRect()
      window.__ev.push([Math.round(e.timeStamp), e.type, Math.round(e.clientX), Math.round(e.clientY), e.target?.tagName ?? null,
        c ? Math.round(c.left) + '/' + Math.round(c.width) : null, p ? Math.round(p.left) + '/' + Math.round(p.width) : null, page()])
    }
    for (const t of ['pointerdown', 'pointerup', 'click', 'wheel']) document.addEventListener(t, rec, true)
    let last = page()
    new MutationObserver(() => { const now = page(); if (now !== last) { window.__ev.push([Math.round(performance.now()), 'PAGE', last, now]); last = now } }).observe(document.querySelector('[data-lp-reader-kind="comic"]'), { attributes: true, attributeFilter: ['data-lp-reader-page'] })
  })()`)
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
  const afterClick = await pageOf(wc)
  check('B2 松手后紧跟的 click 被吞掉（没有连翻两页）', afterClick === p0 + 1, afterClick)

  await drag(wc, cx, cy, -40, 8)
  await sleep(PAGE_SETTLE)
  const afterLight = await pageOf(wc)
  check('B3 向左轻拖 40px（没过门槛）→ 弹回原页', afterLight === p0 + 1, afterLight)

  await drag(wc, cx, cy, threshold + 120, 14)
  const afterDragBack = await waitPage(wc, (p) => p === p0)
  check('B4 向右拖过门槛 → 上一页', afterDragBack === p0, afterDragBack)
  await sleep(PAGE_SETTLE)

  // 甩动：位移不大（100px）但分两步快速甩完
  await drag(wc, cx, cy, -100, 2, 8)
  const afterFlick = await waitPage(wc, (p) => p === p0 + 1)
  check('B5 快速甩动 100px → 也算翻页', afterFlick === p0 + 1, afterFlick)
  await sleep(PAGE_SETTLE)
  if (results.includes(false)) console.log('INFO 事件取证（A / B）', await wc.executeJavaScript(`window.__ev ? JSON.stringify(window.__ev) : 'n/a'`))

  /* ---------- C 窄窗口双页 ---------- */
  // 控件在右面板里：先打开，再从真实面板点击。
  await wc.executeJavaScript(`(() => {
    const toggle = document.querySelector('[data-lp-reader-action="right-panel"]')
    if (toggle && toggle.getAttribute('aria-pressed') !== 'true') toggle.click()
    return true
  })()`)
  await sleep(300)
  await wc.executeJavaScript(`document.querySelector('[data-testid="comic-page-mode-double"]')?.click()`)
  const wideReady = await waitFor(wc, `document.querySelector('[data-lp-comic-pager]')?.querySelectorAll('[data-spread="true"]').length > 0`, 6000)
  const wide = wideReady ? await wc.executeJavaScript(`document.querySelector('[data-lp-comic-pager]').querySelectorAll('[data-spread="true"]').length`) : 0
  check('C1 宽窗口下双页生效', wide > 0, wide)
  /*
   * 窗口缩放不是「调了就一定生效」：Windows 对最小化的窗口会静默忽略 setSize
   * （实测过一次：测试窗口被桌面上的别的动作最小化了，后面 C 组全部假失败）。
   * 所以先确认它没被最小化，再调尺寸，没变就换 setBounds 重试。
   */
  {
    if (win.isMinimized()) {
      console.log('INFO C 组：测试窗口处于最小化状态（外部动作），先还原')
      win.restore()
      win.show()
      await sleep(400)
    }
    win.setSize(600, 800)
    let tries = 0
    while (win.getBounds().width !== 600 && tries < 10) {
      tries += 1
      win.setBounds({ width: 600, height: 800 }, false)
      await sleep(200)
    }
    if (tries > 0) console.log(`INFO C 组：setSize 没生效，重试 ${tries} 次；maximized=${win.isMaximized()} resizable=${win.isResizable()} minimized=${win.isMinimized()} bounds=${JSON.stringify(win.getBounds())}`)
  }
  // 窗口尺寸变了 → ResizeObserver → 重排 → 侧栏控件禁用，是一条异步链：轮询等它到位，不靠固定睡眠
  const narrow = await waitFor(
    wc,
    `(() => { const s = document.querySelector('[data-lp-comic-pager]')?.querySelectorAll('[data-spread="true"]').length ?? -1; if (s !== 0) return false; return { spreads: s, hint: document.querySelector('[data-testid="comic-spread-narrow-hint"]') !== null, gapDisabled: document.querySelector('[data-testid="comic-spread-gap"] input')?.disabled ?? null, singleDisabled: document.querySelector('[data-testid="comic-first-page-single"]')?.disabled ?? null } })()`,
    6000
  )
  if (narrow === null) {
    const bounds = win.getBounds()
    console.log(
      'INFO C 组超时时的尺寸：',
      JSON.stringify({
        window: [bounds.width, bounds.height],
        innerWidth: await wc.executeJavaScript('window.innerWidth'),
        contentWidth: await wc.executeJavaScript(`document.querySelector('[data-lp-comic-pager]')?.clientWidth ?? null`),
        spreads: await wc.executeJavaScript(`document.querySelector('[data-lp-comic-pager]')?.querySelectorAll('[data-spread="true"]').length ?? null`)
      })
    )
  }
  const narrowState = narrow ?? { spreads: -1, hint: false, gapDisabled: null, singleDisabled: null }
  check('C2 窄窗口（600px）双页收成单页', narrowState.spreads === 0, narrowState)
  check('C3 窄窗口给出「窗口过窄，暂按单页」提示', narrowState.hint === true)
  check('C4 窄窗口下中缝 / 首页单排被禁用', narrowState.gapDisabled === true && narrowState.singleDisabled === true, narrowState)
  win.setSize(1280, 800)
  const wideAgain = await waitFor(wc, `document.querySelector('[data-lp-comic-pager]')?.querySelectorAll('[data-spread="true"]').length > 0`, 6000)
  check('C5 拉宽后双页恢复', wideAgain === true, wideAgain)

  // 面板先收起，否则 Esc 的第一层会落在面板上，D 组全屏断言失焦。
  await wc.executeJavaScript(`(() => {
    const toggle = document.querySelector('[data-lp-reader-action="right-panel"]')
    if (toggle && toggle.getAttribute('aria-pressed') === 'true') toggle.click()
    return true
  })()`)
  await sleep(250)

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
  // P2 起 Esc 逐层退出：工具态 → 沉浸态 → 书架。最多按三次。
  let backToShelf = false
  for (let attempt = 0; attempt < 3 && !backToShelf; attempt += 1) {
    await pressKey(wc, 'Escape')
    backToShelf = await waitFor(wc, `document.querySelector('[data-lp-reader-kind="comic"]') === null`, 3000)
  }
  check('D7 非全屏时 Esc 逐层退出并最终回到书架', backToShelf === true)

  const failed = results.filter((ok) => !ok).length
  console.log(`\n═══ qa:gestures：${results.length - failed} 通过 / ${failed} 失败 ═══`)
  if (settingsSnapshot !== null) fs.writeFileSync(SETTINGS, settingsSnapshot)
  if (progressSnapshot !== null) fs.writeFileSync(PROGRESS, progressSnapshot)
  app.exit(failed > 0 ? 1 : 0)
})
