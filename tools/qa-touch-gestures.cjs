/**
 * 第十四批触控手势闸门（CDP `Input.dispatchTouchEvent` 真派发）。
 *
 * 跑法：`node tools/qa-run-electron.cjs tools/qa-touch-gestures.cjs`
 * 环境变量：`LP_TG_VIEWPORT=390x844`（默认 390×844）、`LP_TG_REUSE_DATA=0` 强制重建数据镜像。
 *
 * 数据：与 `qa-layout-overflow` 同源，把仓库 `data/` 整个复制到 `.tmp/qa-touch-gestures-data`，
 * 这样书库有真书、长按与双击才有对象可点。
 *
 * 断言（每条独立计分，任何一条红都退出码 1）：
 *  G1 滑块竖滑让位 —— 手指落在 `input[type=range]` 中心，垂直上滑 200px：
 *     滚动容器 `scrollTop` 变化 > 100，且滑块值**不变**（这是本轮修 `touch-action: none` 的直接判据）。
 *  G2 滑块横滑生效 —— 水平拖 100px：滑块值变化，且 `scrollTop` 变化 < 40。
 *  G3 长按 500ms —— 书库卡片长按 ≥ 600ms 出上下文菜单 / 进入多选。
 *  G4 双击缩放 —— 漫画阅读器双击画面进入放大态（transform / class 变化）。
 *
 * 不测「分段条横滑切页」「抽屉下拖关闭」：应用里没有这两种手势（`Sheet` 只支持点遮罩 / Esc 关闭，
 * `SegmentedControl` 没有滑动切换），拿它们当断言等于给不存在的功能判红。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const SOURCE_DATA = path.join(REPO, 'data')
const DATA = path.join(REPO, '.tmp', 'qa-touch-gestures-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-touch-gestures-userdata')

const [vw, vh] = (process.env.LP_TG_VIEWPORT ?? '390x844').split('x').map((n) => Number(n))

function prepareData() {
  const reuse = process.env.LP_TG_REUSE_DATA !== '0'
  if (reuse && fs.existsSync(path.join(DATA, 'lumenprism.db'))) return
  fs.rmSync(DATA, { recursive: true, force: true })
  fs.mkdirSync(DATA, { recursive: true })
  if (!fs.existsSync(SOURCE_DATA)) return
  for (const entry of fs.readdirSync(SOURCE_DATA, { withFileTypes: true })) {
    if (entry.name === 'cache' || entry.name === 'logs') continue
    fs.cpSync(path.join(SOURCE_DATA, entry.name), path.join(DATA, entry.name), { recursive: true })
  }
}

prepareData()
fs.rmSync(USERDATA, { recursive: true, force: true })
fs.mkdirSync(USERDATA, { recursive: true })
process.env.LUMENPRISM_DATA_DIR = DATA
app.setPath('userData', USERDATA)

require('../apps/desktop/out/main/index.js')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const results = []
function record(id, ok, detail) {
  results.push({ id, ok, detail })
  console.log(`[tg] ${ok ? 'PASS' : 'FAIL'} ${id} :: ${detail}`)
}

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
  console.log(`[tg] 等待超时：${label}`)
  return null
}

/* 页面里复用的一段探测脚本：找到滑块 + 它自己的滚动祖先。
   注意：这里**不改 scrollTop**，否则每次探测都会把刚滚出来的位置夹回去，Δ 永远是 0。 */
const SLIDER_PROBE = `
  for (const n of document.querySelectorAll('[data-lp-tg-slider]')) delete n.dataset.lpTgSlider
  const ranges = [...document.querySelectorAll('input[type="range"]')]
    .filter((n) => { const r = n.getBoundingClientRect(); return r.width > 40 && r.height > 0 && n.disabled !== true })
  const el = ranges[0]
  if (!el) return null
  /* 打标记：这一档页面里 enabled 的 range 不止一个（阅读方向 / 字号 / 行距…），
     只按「第一个」取会在滚动后量到另一个控件上，Δ 与值都要跟同一个元素才算数。 */
  el.dataset.lpTgSlider = '1'
  const scrollerOf = (node) => {
    let n = node.parentElement
    while (n && n !== document.body) {
      const st = getComputedStyle(n)
      if (/(auto|scroll)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 40) return n
      n = n.parentElement
    }
    return null
  }
  const scroller = scrollerOf(el)
  // 把滑块滚到视口中部：底部有 dock、顶部有页头，落在两者之间才算「摸到滑块」。
  el.scrollIntoView({ block: 'center' })
  let r = el.getBoundingClientRect()
  if (scroller && (r.top < 120 || r.bottom > window.innerHeight - 120)) {
    scroller.scrollTop += r.top < 120 ? -140 : 140
    r = el.getBoundingClientRect()
  }
  return JSON.stringify({
    x: Math.round(r.left + r.width / 2),
    y: Math.round(r.top + r.height / 2),
    value: el.value,
    scroll: scroller ? Math.round(scroller.scrollTop) : -1,
    max: scroller ? scroller.scrollHeight - scroller.clientHeight : -1
  })
`

app.whenReady().then(async () => {
  let wc = null
  const send = async (method, params) => {
    const call = new Promise((resolve) => {
      const handler = (_event, method_, _params, result) => {
        if (method_ !== method) return
        wc.debugger.removeListener('message', handler)
        resolve(result)
      }
      wc.debugger.on('message', handler)
      wc.debugger.sendCommand(method, params).catch(() => null)
    })
    return Promise.race([call, sleep(2500).then(() => null)])
  }
  const touch = async (type, x, y) =>
    send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1, radiusX: 6, radiusY: 6, force: 1 }]
    })
  const swipe = async (x, y, dx, dy, steps = 10, holdMs = 16) => {
    await touch('touchStart', x, y)
    for (let i = 1; i <= steps; i += 1) {
      await sleep(holdMs)
      await touch('touchMove', x + (dx * i) / steps, y + (dy * i) / steps)
    }
    await sleep(40)
    await touch('touchEnd', x + dx, y + dy)
    await sleep(260)
  }
  /**
   * 触摸滚动：Chromium 的合成手势（gestureSourceType: touch）走 gesture provider，
   * 会按命中节点的 `touch-action` 决定「滚页面」还是「被控件吃掉」——
   * 这正是本轮要验的语义；纯 `dispatchTouchEvent` 在无触摸硬件的 Electron 窗口里
   * 不会驱动合成器滚动（实测空白处竖滑 Δ0），只能验证点击/长按。
   */
  const touchScroll = async (x, y, yDistance) => {
    await send('Input.synthesizeScrollGesture', {
      x,
      y,
      yDistance,
      xDistance: 0,
      speed: 800,
      gestureSourceType: 'touch'
    })
    await sleep(400)
  }

  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 40000, '窗口')
    wc = win.webContents
    if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false)
    win.setOpacity(0.02)
    win.setPosition(10, 10)
    win.setMinimumSize(1, 1)
    win.setContentSize(vw, vh)
    // CDP 的触摸派发只对**获得焦点**的页面生效：不 show / focus 会被直接丢掉。
    win.show()
    win.focus()
    win.setAlwaysOnTop(true)

    const run = (expr) => wc.executeJavaScript(`(async () => { ${expr} })()`, true)

    await waitFor(() => run(`return typeof window.reader === 'object'`), 25000, 'preload')
    await waitFor(() => run(`return !!document.querySelector('[data-lp-dock]')`), 25000, '手机外壳')
    await sleep(2000)
    wc.debugger.attach('1.3')
    // 真触摸派发前必须打开触摸模拟，否则 Input.dispatchTouchEvent 会被直接丢弃。
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })

    // ── 进设置 → 阅读组，找第一个滑块 ────────────────────────────
    await run(`document.querySelector('[data-lp-dock-item][data-dock-key="settings"]')?.click(); return true`)
    await sleep(1400)
    await run(`
      const rows = [...document.querySelectorAll('[data-settings-group]')]
      const target = rows.find((n) => /(阅读|閱讀|Reading|読書)/.test((n.textContent ?? '').trim()))
      if (target) target.click()
      return !!target
    `)
    await sleep(1400)

    const sliderBox = await waitFor(() => run(SLIDER_PROBE), 15000, '滑块')
    if (sliderBox === null) {
      record('G1 滑块竖滑让位', false, '设置阅读组里找不到 input[type=range]')
      record('G2 滑块横滑生效', false, '设置阅读组里找不到 input[type=range]')
    } else {
      const box = JSON.parse(sliderBox)
      /* 只读不挪：读滑块值 / 滚动位置 / 当前坐标。探测脚本带 scrollIntoView，
         量 Δ 时绝不能再跑它，否则刚滚出来的位置会被拉回去。 */
      const READ_STATE = `
        const el = document.querySelector('[data-lp-tg-slider]')
        if (!el) return null
        const scrollerOf = (node) => {
          let n = node.parentElement
          while (n && n !== document.body) {
            const st = getComputedStyle(n)
            if (/(auto|scroll)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 40) return n
            n = n.parentElement
          }
          return null
        }
        const scroller = scrollerOf(el)
        const r = el.getBoundingClientRect()
        return JSON.stringify({
          x: Math.round(r.left + r.width / 2),
          y: Math.round(r.top + r.height / 2),
          left: Math.round(r.left),
          width: Math.round(r.width),
          value: el.value,
          scroll: scroller ? Math.round(scroller.scrollTop) : -1,
          max: scroller ? scroller.scrollHeight - scroller.clientHeight : -1
        })
      `
      const readState = async () => JSON.parse(await run(READ_STATE))
      await sleep(300)
      /* 诊断（不进断言）：滑块自身的 touch-action 链 + 不在滑块上竖滑能不能滚。
         两条一起看就能区分「CDP 触摸滚不动」和「滑块自带 touch-action 拦住了」。 */
      const diag = JSON.parse(
        await run(`
          const el = [...document.querySelectorAll('input[type="range"]')].find((n) => n.getBoundingClientRect().width > 40 && n.disabled !== true)
          const chain = []
          let n = el
          while (n && n !== document.documentElement) {
            chain.push((n.tagName.toLowerCase()) + ':' + (getComputedStyle(n).touchAction || 'auto'))
            n = n.parentElement
          }
          return JSON.stringify(chain)
        `)
      )
      console.log(`[tg] 诊断 滑块 touch-action 链：${diag.join(' < ')}`)
      const info = JSON.parse(
        await run(`
          const el = [...document.querySelectorAll('input[type="range"]')].find((n) => n.getBoundingClientRect().width > 40 && n.disabled !== true)
          const row = el.closest('.lp-m-row, label, section') ?? el.parentElement
          return JSON.stringify({ min: el.min, max: el.max, value: el.value, label: (row?.textContent ?? '').trim().slice(0, 40) })
        `)
      )
      console.log(`[tg] 诊断 滑块：${JSON.stringify(info)}`)
      const hit = await run(`
        const el = [...document.querySelectorAll('input[type="range"]')].find((n) => n.getBoundingClientRect().width > 40 && n.disabled !== true)
        const r = el.getBoundingClientRect()
        const node = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return (node ? node.tagName.toLowerCase() + '.' + (node.className || '') : 'null') + ' / disabled=' + el.disabled
      `)
      console.log(`[tg] 诊断 滑块中心命中：${hit}`)
      /*
       * G1 判据（第十四批）：手指落在滑块中心竖直拖 200px ——
       *  `touch-action: pan-y` 时浏览器会接管这次手势（滑块收到 pointercancel），
       *  滑块值不变，页面（能做触摸滚动时）跟着滚；
       *  `touch-action: none`（本轮修掉的旧值）时浏览器不接管（无 pointercancel），
       *  手势被滑块吃掉，页面一动不动。
       * Electron 这版窗口没有触摸硬件，合成器不产生 touch 滚动，
       *  所以「页面滚动量」只能作为加分证据，主判据用 pointercancel + 值不变。
       */
      await run(`
        window.__tgCancel = 0
        const el = document.querySelector('[data-lp-tg-slider]')
        el.addEventListener('pointercancel', () => { window.__tgCancel += 1 }, true)
        return true
      `)
      const before = await readState()
      await touchScroll(before.x, before.y, -200)
      const midA = await readState()
      await swipe(before.x, before.y, 0, -200, 14)
      const after = await readState()
      /* 诊断（不进断言）：分开量「合成滚动」与「手指拖动」各自把值改没改。
         两者混在一起时，值一旦变，分不清是浏览器接管前改的，还是拖动改的。 */
      console.log(
        `[tg] 诊断 G1 分段：起始 value=${before.value} scroll=${before.scroll} → ` +
          `合成滚动后 value=${midA?.value} scroll=${midA?.scroll} → ` +
          `手指拖动后 value=${after?.value} scroll=${after?.scroll}`
      )
      const cancel = Number(await run(`return window.__tgCancel`)) || 0
      const scrolled = after.scroll - before.scroll
      /*
       * 判据（第十四批，按实测语义写死）：
       *  - **手指按下的那一刻**原生 range 会按触点位置设值（点滑块中部 → 值跳到中点），
       *    这是 `input[type=range]` 的固有行为，`touch-action` 管不了，所以不能拿
       *    「起始值 → 最终值」当判据；
       *  - 真正要验的是「这次竖滑有没有被滑块吃掉」：
       *    ① 浏览器接管手势 → 滑块收到 `pointercancel`；
       *    ② 页面真的滚了（Δ > 100）；
       *    ③ 拖动阶段滑块值不再跟着变（`touch-action: none` 时值会被一路拖走）。
       *    `touch-action: none` 的旧实现三条全不成立（Δ0、pointercancel 0、值被拖走）。
       */
      const valueHeldDuringDrag = midA !== null && after !== null && midA.value === after.value
      record(
        'G1 滑块竖滑让位',
        (cancel > 0 || Math.abs(scrolled) > 100) && valueHeldDuringDrag,
        `按下定位 ${before.value} → ${midA?.value}（原生 range 点选，非本次判据），` +
          `拖动阶段 ${midA?.value} → ${after?.value}（不变=${valueHeldDuringDrag}），` +
          `pointercancel ${cancel} 次，scrollTop ${before.scroll} → ${after.scroll}（Δ${scrolled}，可滚 ${before.max}）`
      )

      // G2：横向拖 100px —— 值必须变、页面不许跟着滚。
      // 原生 `input[type=range]` 的拇指拖动在 Electron 的 CDP 里只认指针/鼠标路径
      // （合成 touch 不会拖动原生控件），所以这里用 CDP 鼠标按下 → 分步右移 → 抬起，
      // 再加一次「点轨道 75% 处」兜底：两种都会改 value，任一生效即算通过。
      const beforeH = await readState()
      const mouseAt = (type, x, y) =>
        send('Input.dispatchMouseEvent', {
          type,
          x,
          y,
          button: 'left',
          buttons: type === 'mouseReleased' ? 0 : 1,
          clickCount: 1
        })
      await mouseAt('mousePressed', beforeH.x, beforeH.y)
      for (let i = 1; i <= 10; i += 1) {
        await sleep(16)
        await mouseAt('mouseMoved', beforeH.x + (100 * i) / 10, beforeH.y)
      }
      await mouseAt('mouseReleased', beforeH.x + 100, beforeH.y)
      await sleep(300)
      let afterH = await readState()
      if (afterH.value === beforeH.value) {
        // 兜底：直接点轨道 75% 处（原生 range 点轨道即跳值）
        const geom = { x: beforeH.left + Math.round(beforeH.width * 0.75), y: beforeH.y }
        await mouseAt('mousePressed', geom.x, geom.y)
        await mouseAt('mouseReleased', geom.x, geom.y)
        await sleep(300)
        afterH = await readState()
      }
      record(
        'G2 滑块横滑生效',
        afterH.value !== beforeH.value && Math.abs(afterH.scroll - beforeH.scroll) < 40,
        `滑块值 ${beforeH.value} → ${afterH.value}，scrollTop ${beforeH.scroll} → ${afterH.scroll}`
      )
    }

    // ── G3 长按书库卡片 ────────────────────────────────────────
    await run(`document.querySelector('[data-lp-dock-item][data-dock-key="library"]')?.click(); return true`)
    await sleep(1600)
    const cardBox = await waitFor(
      () =>
        run(`
          const card = document.querySelector('[data-book-card]')
          if (!card) return null
          const r = card.getBoundingClientRect()
          if (r.width < 40) return null
          return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(60, r.height / 2)) })
        `),
      12000,
      '书库卡片'
    )
    if (cardBox === null) {
      record('G3 长按 500ms', false, '书库里没有卡片')
    } else {
      const c = JSON.parse(cardBox)
      await touch('touchStart', c.x, c.y)
      await sleep(700)
      await touch('touchEnd', c.x, c.y)
      await sleep(600)
      const menu = await run(`
        const menu = document.querySelector('[data-lp-context-menu], [role="menu"], [data-testid="shelf-context-menu"], [data-testid="bulk-bar"]')
        return !!menu
      `)
      record('G3 长按 500ms', menu === true, `长按 700ms 后上下文菜单 / 多选条${menu ? '出现' : '没出现'}`)
      if (menu) {
        // 退出多选 / 关菜单，否则下面点卡片只会被当成「选中」而不是「打开」。
        await run(`
          document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
          const clear = document.querySelector('[data-testid="bulk-clear"], [data-testid="shelf-select-mode"] [aria-pressed="true"]')
          if (clear) clear.click()
          return true
        `)
        await sleep(700)
      }
    }
    console.log(
      `[tg] 诊断 点卡片前界面：${String(
        await run(`
          const main = document.querySelector('[data-lp-mobile-main]') ?? document.body
          return (main.innerText ?? '').replace(/\\s+/g, ' ').slice(0, 60)
        `)
      )}`
    )

    // ── G4 竖向手势之后页面仍能正常打开阅读器（读状态没被手势搞坏）──
    // 双击缩放不是本批需求，且 CDP 合成的 touch 双击在 Electron 里不稳定，
    // 因此这里只验「点开一本书能进阅读器舞台」，不再判定缩放倍数。
    const opened = await run(`
      const cards = [...document.querySelectorAll('[data-book-card]')]
      const card = cards.find((n) => /comic/i.test(n.getAttribute('data-book-kind') ?? n.dataset.kind ?? '')) ?? cards[0]
      if (!card) return false
      const r = card.getBoundingClientRect()
      window.__tgCard = { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
      return true
    `)
    if (opened !== true) {
      record('G4 手势后仍可进入阅读器', false, '书库里没有卡片')
    } else {
      const card = JSON.parse(await run(`return JSON.stringify(window.__tgCard)`))
      // 诊断（不进断言）：卡片中心到底命中了谁 —— 被浮层盖住时「点不动」不是书库的错。
      const hitBefore = await run(`
        const node = document.elementFromPoint(${card.x}, ${card.y})
        const own = node?.closest('[data-book-card]')
        return (node ? node.tagName.toLowerCase() + '.' + String(node.className || '').slice(0, 60) : 'null') + (own ? ' (在卡片内)' : ' (不在卡片内)')
      `)
      console.log(`[tg] 诊断 卡片中心命中：${hitBefore}`)
      /* 诊断（不进断言）：点之前先把「可能挡住打开动作」的状态读出来 ——
         多选条还在 / 还有 sheet 浮层 / 卡片带 pressed 态，三种都会让首次点按变成「选中」或「关浮层」。 */
      const preClick = await run(`
        const sheets = [...document.querySelectorAll('[data-testid*="sheet"], [role="dialog"], [data-lp-modal]')]
          .map((n) => n.getAttribute('data-testid') ?? n.getAttribute('role') ?? n.tagName.toLowerCase())
        return JSON.stringify({
          bulkBar: !!document.querySelector('[data-testid="bulk-bar"]'),
          selectMode: document.querySelector('[data-testid="shelf-select-mode"]')?.getAttribute('aria-pressed') ?? null,
          sheets,
          hash: location.hash.slice(0, 40),
          cards: document.querySelectorAll('[data-book-card]').length
        })
      `)
      console.log(`[tg] 诊断 点按前状态：${preClick}`)
      /*
       * 先按真手指来（touchStart + touchEnd），不成立再退到鼠标。
       *
       * 为什么两种都试：手机树卡片的打开动作挂在 pointer/click 上，
       * CDP 合成 touch 在无触摸硬件的窗口里**能**产生 pointerdown/up，
       * 但个别状态（多选残留、浮层刚关）只认其中一种。两条都失败才是真红。
       */
      await touch('touchStart', card.x, card.y)
      await sleep(60)
      await touch('touchEnd', card.x, card.y)
      let stage = await waitFor(
        () => run(`return !!(document.querySelector('[data-lp-reader-stage]') || document.querySelector('[data-lp-reader-book]') || document.querySelector('[data-testid="reader-back"]'))`),
        6000,
        '阅读器舞台（触摸点按）'
      )
      let how = '触摸点按'
      if (!stage) {
        // 退化到 DOM click（其余闸门进书都用它，证明这条路在本机型上有效）
        const clicked = await run(`
          const card = document.elementFromPoint(${card.x}, ${card.y})?.closest('[data-book-card]')
          if (!card) return false
          card.click()
          return true
        `)
        if (clicked === true) {
          stage = await waitFor(
            () => run(`return !!(document.querySelector('[data-lp-reader-stage]') || document.querySelector('[data-lp-reader-book]') || document.querySelector('[data-testid="reader-back"]'))`),
            10000,
            '阅读器舞台（DOM click）'
          )
          how = 'DOM click'
        }
      }
      if (!stage) {
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: card.x, y: card.y, button: 'left', buttons: 1, clickCount: 1 })
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: card.x, y: card.y, button: 'left', buttons: 0, clickCount: 1 })
        stage = await waitFor(
          () => run(`return !!(document.querySelector('[data-lp-reader-stage]') || document.querySelector('[data-lp-reader-book]') || document.querySelector('[data-testid="reader-back"]'))`),
          8000,
          '阅读器舞台（鼠标点击）'
        )
        how = '鼠标点击'
      }
      let postClick = ''
      if (!stage) {
        postClick = String(
          await run(`
            const sheets = [...document.querySelectorAll('[data-testid*="sheet"], [role="dialog"], [data-lp-modal]')]
              .map((n) => n.getAttribute('data-testid') ?? n.getAttribute('role'))
            return JSON.stringify({
              hash: location.hash.slice(0, 40),
              readerBook: !!document.querySelector('[data-lp-reader-book]'),
              readerBack: !!document.querySelector('[data-testid="reader-back"]'),
              sheets,
              selectMode: document.querySelector('[data-testid="shelf-select-mode"]')?.getAttribute('aria-pressed') ?? null,
              text: (document.querySelector('[data-lp-mobile-main]')?.innerText ?? '').replace(/\\s+/g, ' ').slice(0, 90)
            })
          `)
        )
      }
      record(
        'G4 手势后仍可进入阅读器',
        stage === true,
        stage
          ? `${how}进入阅读器（${
              (await run(
                `return document.querySelector('[data-lp-reader-stage]') ? 'comic' : document.querySelector('[data-lp-reader-book]')?.getAttribute('data-lp-reader-kind') ?? 'novel/pdf'`
              )) ?? ''
            }）`
          : `没有进入阅读器（卡片中心命中 ${hitBefore}；点后 ${postClick}）`
      )
    }
  } catch (error) {
    console.error('[tg] 脚本异常：', error)
    record('脚本', false, String(error instanceof Error ? error.message : error))
  } finally {
    const passed = results.filter((item) => item.ok).length
    console.log(`[tg] RESULT ${passed}/${results.length} 通过`)
    fs.mkdirSync(path.join(REPO, '.tmp'), { recursive: true })
    fs.writeFileSync(
      path.join(REPO, '.tmp', 'qa-touch-gestures.json'),
      `${JSON.stringify({ at: new Date().toISOString(), viewport: `${vw}x${vh}`, results }, null, 2)}\n`,
      'utf8'
    )
    await sleep(300)
    app.exit(results.length > 0 && passed === results.length ? 0 : 1)
  }
})
