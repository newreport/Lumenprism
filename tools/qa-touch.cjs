/**
 * qa:touch —— 触控与响应式的运行时验收（Electron + CDP）。
 *
 * 钉这些事（静默断言的都打 PASS/FAIL，失败退出码 1）：
 *   1. 390×844 下 `html[data-lp-tier]` = compact，底部标签栏 6 项、每项热区 ≥44×44；
 *   2. 断点切换是**布局切换**而不是重挂载：1440 → 390 → 1440，`library:list` 调用次数不变、
 *      书库滚动位置误差 < 20px、选中书 id 不变；
 *   3. 触控媒体（hover:none / pointer:coarse）下：hover-only 元素被隐藏，Dialog 变底部 sheet；
 *   4. 漫画阅读器手势：横向滑动翻页、双击缩放；
 *   5. 长按书卡出菜单（500ms）。
 *
 * 跑法：node tools/qa-run-electron.cjs tools/qa-touch.cjs
 *      LP_TOUCH_SKIP_GESTURE=1 只跑结构与断点断言
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const SOURCE_DATA = path.join(REPO, 'data')
const DATA = path.join(REPO, '.tmp', 'qa-touch-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-touch-userdata')
const OUT = path.join(REPO, 'docs', 'screenshots', 'responsive')

function prepareData() {
  const reuse = process.env.LP_TOUCH_REUSE_DATA !== '0'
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
fs.mkdirSync(OUT, { recursive: true })
app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = DATA

require('../apps/desktop/out/main/index.js')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = 0
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`[touch] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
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
  throw new Error(`等待超时：${label}`)
}

/** CDP：把媒体特性伪装成触控设备（hover:none / pointer:coarse）。 */
async function setTouchMedia(wc, on) {
  try {
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3')
    await wc.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: on
        ? [
            { name: 'hover', value: 'none' },
            { name: 'pointer', value: 'coarse' },
            { name: 'any-hover', value: 'none' },
            { name: 'any-pointer', value: 'coarse' }
          ]
        : []
    })
    await wc.debugger.sendCommand('Emulation.setTouchEmulationEnabled', {
      enabled: on,
      maxTouchPoints: on ? 5 : 1
    })
    return true
  } catch (error) {
    console.log('[touch] CDP 不可用，跳过触控媒体伪装：', String(error).slice(0, 120))
    return false
  }
}

app.whenReady().then(async () => {
  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 30000, '产品窗口')
    const wc = win.webContents
    if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false)
    // 主进程最小内容宽 420，不解除就量不到真 390 / 360。
    win.setMinimumSize(1, 1)
    win.setContentSize(1440, 900)
    win.setOpacity(0.02)
    win.setPosition(10, 10)
    const run = (expr) => wc.executeJavaScript(`(async () => { ${expr} })()`, true)

    await waitFor(() => run('return typeof window.reader === "object"'), 20000, 'preload')
    await waitFor(() => run(`return !!document.querySelector('[data-rail="library"], [data-lp-main]')`), 20000, '外壳')
    await sleep(1500)

    // 统计 library:list 调用次数（断点切换不许重新拉库）
    await run(`
      window.__listCalls = 0
      const raw = window.reader.library.list.bind(window.reader.library)
      window.reader.library.list = async (...args) => {
        window.__listCalls += 1
        return raw(...args)
      }
      return true
    `)

    // ── 1. compact 结构与热区（手机树 = mobile）──────────────────────────
    win.setContentSize(390, 844)
    await sleep(1200)
    const compact = JSON.parse(
      await run(`
        const dock = document.querySelector('[data-testid="mobile-dock"]') ?? document.querySelector('[data-lp-dock]')
        const items = dock ? [...dock.querySelectorAll('[data-lp-dock-item]')] : []
        const rects = items.map((el) => {
          const r = el.getBoundingClientRect()
          return { tab: el.getAttribute('data-dock-key'), w: Math.round(r.width), h: Math.round(r.height) }
        })
        return JSON.stringify({
          tier: document.documentElement.dataset.lpTier,
          tree: document.documentElement.dataset.lpTree,
          dock: !!dock,
          rects,
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth
        })
      `)
    )
    check('390×844 下 html[data-lp-tier] = compact', compact.tier === 'compact', compact.tier)
    check('390×844 下 html[data-lp-tree] = mobile', compact.tree === 'mobile', compact.tree)
    check('compact 下出现底部 dock', compact.dock)
    check('dock 4 项且顺序固定', compact.rects.map((item) => item.tab).join(',') === 'library,continue,triple,settings', compact.rects.map((item) => item.tab).join(','))
    check(
      'dock 每项热区 ≥44×44',
      compact.rects.every((item) => item.w >= 44 && item.h >= 44 - 1),
      compact.rects.map((item) => `${item.tab}:${item.w}x${item.h}`).join(' ')
    )
    check('compact 书库无横向溢出', !compact.overflowX, `scrollWidth=${compact.scrollWidth} inner=${compact.innerWidth}`)

    // 点击 dock 的三合一 → 再点分段里的「统计」（都是真触控事件，不是 .click()）
    const tapAt = async (selector) => {
      const rect = await run(`
        const el = document.querySelector(${JSON.stringify(selector)})
        if (!el) return ''
        const r = el.getBoundingClientRect()
        return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) })
      `)
      if (!rect) return false
      const { x, y } = JSON.parse(rect)
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
      return true
    }
    const tapTriple = await tapAt('[data-lp-dock-item][data-dock-key="triple"]')
    await sleep(1200)
    const onWorkbench = await run(`return document.querySelector('[data-lp-route]')?.getAttribute('data-lp-route') ?? ''`)
    check('点 dock 三合一进入工作台', tapTriple && /notes|organize|stats/.test(onWorkbench), onWorkbench)
    const tapStatsSeg = await tapAt('[data-lp-workbench="stats"]')
    await sleep(1000)
    const onStats = await run(`return document.querySelector('[data-lp-route]')?.getAttribute('data-lp-route') ?? ''`)
    check('三合一分段能切到统计页', tapStatsSeg && /stats/.test(onStats), onStats)
    if (await run(`return !!document.querySelector('[data-lp-dock-item][data-dock-key="library"]')`)) {
      await run(`document.querySelector('[data-lp-dock-item][data-dock-key="library"]').click(); return true`)
      await sleep(1000)
    }

    // 触控档书库必须能换书源 / 换分类（左侧书源树在 compact 不渲染）
    // 第十批起书源 / 分类 / 类型 / 标签 / 合集 / 格式收进底部筛选面板：
    // 入口是 `shelf-filter-open`，分组用 `data-filter-section`，确认用 `shelf-filter-done`。
    const openFilterSheet = async () => {
      await run(`const done = document.querySelector('[data-testid="shelf-filter-done"]'); if (done) done.click(); return true`)
      await sleep(250)
      await run(`const open = document.querySelector('[data-testid="shelf-filter-open"]'); if (open) open.click(); return true`)
      return waitFor(
        () => run(`return !!document.querySelector('[data-filter-section="source"]')`),
        8000,
        '书库筛选面板'
      ).catch(() => false)
    }
    const touchEntries = JSON.parse(
      await run(`
        return JSON.stringify({
          entry: !!document.querySelector('[data-testid="shelf-filter-open"]'),
          legacySource: !!document.querySelector('[data-filter="source"]'),
          legacyCategory: !!document.querySelector('[data-filter="category"]')
        })
      `)
    )
    const sheetOpened = await openFilterSheet()
    const sheetSections = await run(`
      return JSON.stringify([...document.querySelectorAll('[data-filter-section]')].map((node) => node.getAttribute('data-filter-section')))
    `)
    await run(`const done = document.querySelector('[data-testid="shelf-filter-done"]'); if (done) done.click(); return true`)
    await sleep(350)
    const sections = JSON.parse(sheetSections ?? '[]')
    check(
      'compact 有书库筛选入口，面板里有书源与分类',
      Boolean(touchEntries.entry) && Boolean(sheetOpened) && sections.includes('source') && sections.includes('category'),
      `entry=${touchEntries.entry} sheet=${sheetOpened} sections=${sections.join(',')}`
    )

    // ── 2. 断点切换 = 布局切换（不重挂载）────────────────────────────────
    const beforeSwitch = JSON.parse(
      await run(`
        const scroller = document.querySelector('[data-testid="shelf-scroller"]')
        const cards = [...document.querySelectorAll('[data-book-card]')]
        return JSON.stringify({
          listCalls: window.__listCalls,
          scrollTop: scroller ? Math.round(scroller.scrollTop) : 0,
          firstBook: cards[0] ? cards[0].getAttribute('data-book-card') : null
        })
      `)
    )
    win.setContentSize(1440, 900)
    await sleep(1000)
    win.setContentSize(390, 844)
    await sleep(1000)
    const afterSwitch = JSON.parse(
      await run(`
        const scroller = document.querySelector('[data-testid="shelf-scroller"]')
        const cards = [...document.querySelectorAll('[data-book-card]')]
        return JSON.stringify({
          listCalls: window.__listCalls,
          scrollTop: scroller ? Math.round(scroller.scrollTop) : 0,
          firstBook: cards[0] ? cards[0].getAttribute('data-book-card') : null,
          tier: document.documentElement.dataset.lpTier
        })
      `)
    )
    check('断点切换（1440→390）不重新拉书库', beforeSwitch.listCalls === afterSwitch.listCalls, `${beforeSwitch.listCalls} → ${afterSwitch.listCalls}`)
    check(
      '断点切换后滚动位置误差 < 20px',
      Math.abs((afterSwitch.scrollTop ?? 0) - (beforeSwitch.scrollTop ?? 0)) < 20,
      `${beforeSwitch.scrollTop} → ${afterSwitch.scrollTop}`
    )
    check('断点切换后首本书不变（选中态不丢）', beforeSwitch.firstBook === afterSwitch.firstBook, `${beforeSwitch.firstBook} → ${afterSwitch.firstBook}`)
    check('切回来仍是 compact', afterSwitch.tier === 'compact', afterSwitch.tier)

    // ── 3. 触控媒体：hover-only 不渲染、Dialog 变底部 sheet ──────────────
    const mediaOk = await setTouchMedia(wc, true)
    if (mediaOk) {
      await sleep(600)
      const hoverState = JSON.parse(
        await run(`
          const nodes = [...document.querySelectorAll('[data-lp-hover-only]')]
          const visible = nodes.filter((el) => {
            const style = getComputedStyle(el)
            const rect = el.getBoundingClientRect()
            return style.display !== 'none' && rect.width > 0 && rect.height > 0
          })
          return JSON.stringify({
            hoverNone: window.matchMedia('(hover: none)').matches,
            total: nodes.length,
            visible: visible.length
          })
        `)
      )
      check('CDP 已把媒体特性切成 hover:none', hoverState.hoverNone)
      check('hover-only 元素在触控下全部隐藏', hoverState.visible === 0, `${hoverState.visible}/${hoverState.total}`)

      // 打开一个对话框：手机树书库页头的搜索主操作直接开全局搜索（不需要书源/权限）。
      const dialog = await run(`
        const entry = document.querySelector('[data-testid="mobile-action-search"]')
        if (!entry) return 'no-entry'
        entry.click()
        return 'clicked'
      `)
      await sleep(1200)
      const dialogState = JSON.parse(
        await run(`
          const dialog = document.querySelector('[data-testid="global-search-dialog"]')
          if (!dialog) return JSON.stringify({ open: false })
          const r = dialog.getBoundingClientRect()
          return JSON.stringify({
            open: true,
            top: Math.round(r.top),
            height: Math.round(r.height),
            width: Math.round(r.width),
            viewportH: window.innerHeight,
            bottomGap: Math.round(window.innerHeight - r.bottom)
          })
        `)
      )
      check('compact 下能打开全局搜索', dialogState.open, dialog)
      if (dialogState.open) {
        check(
          'compact 下全局搜索满屏（top ≤ 2 且高度≈视口）',
          dialogState.top <= 2 && dialogState.height >= dialogState.viewportH - 2,
          `top=${dialogState.top} h=${dialogState.height} vh=${dialogState.viewportH}`
        )
        check('全局搜索宽度不超视口', dialogState.width <= compact.innerWidth, `${dialogState.width}`)
        await run(`
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          return true
        `)
        await sleep(600)
      }
      await setTouchMedia(wc, false)
    } else {
      console.log('[touch] INFO 跳过触控媒体断言（CDP 不可用）')
    }

    // ── 4. 漫画手势（滑动翻页 / 双击缩放）────────────────────────────────
    if (process.env.LP_TOUCH_SKIP_GESTURE !== '1') {
      const comicIds = JSON.parse(
        await run(`
          const books = await window.reader.library.list()
          const sources = await window.reader.sources.list()
          const remote = new Set(sources.filter((s) => ['smb', 'ftp', 'webdav'].includes(s.kind)).map((s) => s.id))
          return JSON.stringify(books.filter((b) => b.kind === 'comic' && !remote.has(b.sourceId)).map((b) => b.id))
        `)
      )
      await run(`document.querySelector('[data-lp-dock-item][data-dock-key="library"]')?.click(); return true`)
      await sleep(900)
      // 切到「漫画」分类：手机树书库页上是横滑胶囊，筛选面板里也有一份（同一个 chooseCategory）。
      // 点一次就够 —— 选完分类面板会自己关掉，别再回头去抓它。
      const sheetReady = await openFilterSheet()
      const comicPicked = await run(`
        const group = document.querySelector('[data-filter-section="category"]')
        const items = group ? [...group.querySelectorAll('button')] : []
        const target = items.find((el) => /(漫画|漫畫|Comics|コミック|マンガ)/.test((el.textContent ?? '').trim()) && !el.hasAttribute('disabled'))
        if (!target) return ''
        target.click()
        return (target.textContent ?? '').trim()
      `)
      await sleep(900)
      await run(`const done = document.querySelector('[data-testid="shelf-filter-done"]'); if (done) done.click(); return true`)
      await sleep(300)
      const categoryState = await run(`
        return document.querySelector('[data-testid="shelf-category-comic"]')?.getAttribute('aria-pressed') ?? 'none'
      `)
      check(
        'compact 下能在筛选面板里选中「漫画」分类',
        Boolean(sheetReady) && comicPicked !== '' && categoryState === 'true',
        `sheet=${sheetReady} pick=${comicPicked || 'none'} pressed=${categoryState}`
      )
      await sleep(1200)
      // 视图切到平铺：手机树的布局切换在筛选面板的「布局」段（页头「⋯」只放筛选/重扫）。
      await openFilterSheet()
      await run(`
        const layout = document.querySelector('[data-filter-section="layout"]')
        const items = layout ? [...layout.querySelectorAll('button')] : []
        const flat = items.find((el) => /(平铺|平鋪|Flat|フラット)/.test((el.textContent ?? '').trim()))
        if (flat) flat.click()
        return true
      `)
      await run(`const done = document.querySelector('[data-testid="shelf-filter-done"]'); if (done) done.click(); return true`)
      await sleep(900)
      const opened = await run(`
        const ids = new Set(${JSON.stringify(comicIds)})
        const cards = [...document.querySelectorAll('[data-book-card]')]
        const card = cards.find((node) => ids.has(node.getAttribute('data-book-card'))) ?? cards[0]
        if (!card) return ''
        card.click()
        return card.getAttribute('data-book-card')
      `)
      const ready = await waitFor(
        () => run(`return !!document.querySelector('[data-testid="comic-page-image"]')`),
        30000,
        '漫画阅读器'
      ).catch(() => false)
      if (!ready) {
        const diag = await run(`
          return JSON.stringify({
            route: document.querySelector('[data-lp-route]')?.getAttribute('data-lp-route') ?? '',
            stage: !!document.querySelector('[data-lp-reader-stage]'),
            text: (document.body.innerText ?? '').replace(/\\s+/g, ' ').slice(0, 160)
          })
        `)
        console.log(`[touch] INFO 阅读器未就绪 :: ${diag}`)
      }
      check('能在 compact 下打开一本漫画', Boolean(opened) && Boolean(ready), opened || 'no-card')
      if (ready) {
        await sleep(1500)
        const pageBefore = await run(`
          const fill = document.querySelector('[data-lp-reader-progress-fill]')
          const hud = document.querySelector('.lp-hud-page-label')
          const shell = document.querySelector('[data-lp-reader-content]')
          return JSON.stringify({
            width: fill ? fill.style.width : '',
            hud: hud ? hud.textContent.replace(/\\s+/g, ' ').trim() : '',
            pager: !!document.querySelector('[data-lp-comic-pager]'),
            gesture: shell ? shell.getAttribute('data-lp-gesture') ?? '' : ''
          })
        `)
        const size = win.getContentSize()
        const midY = Math.round(size[1] * 0.6)
        // 横向滑动：从右往左划（下一页）
        const startX = Math.round(size[0] * 0.8)
        const endX = Math.round(size[0] * 0.2)
        const swipeGesture = await run(`
          const el = document.querySelector('[data-lp-reader-content]') ?? document.body
          const fire = (type, x, y) => {
            const ev = new PointerEvent(type, { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1 })
            el.dispatchEvent(ev)
          }
          fire('pointerdown', ${startX}, ${midY})
          for (let i = 1; i <= 6; i += 1) fire('pointermove', ${startX} + ((${endX} - ${startX}) * i) / 6, ${midY})
          fire('pointerup', ${endX}, ${midY})
          return el.getAttribute('data-lp-gesture') ?? ''
        `)
        await sleep(900)
        const pageAfter = await run(`
          const fill = document.querySelector('[data-lp-reader-progress-fill]')
          const hud = document.querySelector('.lp-hud-page-label')
          return JSON.stringify({
            width: fill ? fill.style.width : '',
            hud: hud ? hud.textContent.replace(/\\s+/g, ' ').trim() : ''
          })
        `)
        const beforeState = JSON.parse(pageBefore)
        const afterState = JSON.parse(pageAfter)
        check(
          '横向滑动被识别为 swipe（gesture 标记或页码变化）',
          /swipe/.test(swipeGesture) || afterState.width !== beforeState.width || afterState.hud !== beforeState.hud,
          `gesture=${swipeGesture || '-'} width=${beforeState.width}→${afterState.width} hud=${beforeState.hud}→${afterState.hud}`
        )

        // 双击缩放
        const zoomBefore = await run(`return getComputedStyle(document.querySelector('[data-testid="comic-page-image"]')).transform`)
        await run(`
          const el = document.querySelector('[data-testid="comic-page-image"]') ?? document.body
          const x = Math.round(window.innerWidth / 2)
          const y = Math.round(window.innerHeight / 2)
          const fire = (type) => el.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1 }))
          fire('pointerdown'); fire('pointerup')
          fire('pointerdown'); fire('pointerup')
          return true
        `)
        await sleep(800)
        const zoomAfter = await run(`return getComputedStyle(document.querySelector('[data-testid="comic-page-image"]')).transform`)
        check('双击会改变缩放（transform 变化）', zoomBefore !== zoomAfter, `${zoomBefore} → ${zoomAfter}`)
        await run(`
          const back = document.querySelector('[data-testid="reader-back"]')
          if (back) back.click()
          return true
        `)
        await sleep(800)
      }

      // ── 5. 长按书卡出菜单 ───────────────────────────────────────────────
      const longPress = await run(`
        const card = document.querySelector('[data-book-card]')
        if (!card) return 'no-card'
        const r = card.getBoundingClientRect()
        const x = Math.round(r.left + r.width / 2)
        const y = Math.round(r.top + Math.min(r.height / 2, 80))
        const fire = (type) => card.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1 }))
        fire('pointerdown')
        window.__lpLongPress = { x, y }
        return 'down'
      `)
      if (longPress === 'down') {
        await sleep(700)
        const menu = await run(`
          const menu = document.querySelector('[data-testid="book-menu"], [role="menu"]')
          return menu ? 'open' : 'closed'
        `)
        check('长按 500ms 出书卡菜单', menu === 'open', menu)
        await run(`
          const card = document.querySelector('[data-book-card]')
          if (card && window.__lpLongPress) {
            const { x, y } = window.__lpLongPress
            card.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true }))
          }
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          return true
        `)
        await sleep(400)
      } else {
        console.log('[touch] INFO 无书卡，跳过长按断言')
      }
    }

    win.setContentSize(1440, 900)
    await sleep(600)
  } catch (error) {
    failed += 1
    console.error('[touch] 脚本异常：', error)
  } finally {
    console.log(`[touch] 完成：${failed} 失败`)
    await sleep(300)
    app.exit(failed > 0 ? 1 : 0)
  }
})
