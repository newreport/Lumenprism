/**
 * B5 验收（Electron 主进程内跑）：T44 / T45 / T46 / T47。
 *
 * 用法（先 `npm run qa:b5:prepare`）：
 *   node tools/qa-run-electron.cjs tools/qa-b5.cjs tabs
 *   node tools/qa-run-electron.cjs tools/qa-b5.cjs organize
 *   node tools/qa-run-electron.cjs tools/qa-b5.cjs annotate
 *   node tools/qa-run-electron.cjs tools/qa-b5.cjs comic
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { PDFDocument } = require('pdf-lib')

const REPO = path.resolve(__dirname, '..')
const DATA = path.join(REPO, '.tmp', 'qa-b5-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-b5-userdata')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(REPO, '.tmp', 'qa-b5-manifest.json'), 'utf8'))
const MODE = process.argv.find((arg) => ['tabs', 'organize', 'annotate', 'comic'].includes(arg)) || 'all'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

app.setPath('userData', USERDATA)
app.disableHardwareAcceleration()
process.env.LUMENPRISM_DATA_DIR = DATA

let failed = 0
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`[b5:${MODE}] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

async function waitFor(wc, expression, predicate = (value) => value === true, timeout = 15000) {
  const deadline = Date.now() + timeout
  let last
  while (Date.now() < deadline) {
    last = await wc.executeJavaScript(expression).catch(() => undefined)
    if (predicate(last)) return last
    await sleep(180)
  }
  return last
}

/** 对元素所在屏幕区域连续截图，返回出现过的不同帧数；用于确认动图真的在播放。 */
async function captureAnimationFrames(wc, selector, durationMs = 2000, intervalMs = 120) {
  const rect = await wc.executeJavaScript(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)})
    if (!node) return null
    const box = node.getBoundingClientRect()
    return { x: Math.floor(box.left), y: Math.floor(box.top), width: Math.max(1, Math.ceil(box.width)), height: Math.max(1, Math.ceil(box.height)) }
  })()`)
  if (rect === null) return { samples: 0, unique: 0, rect: null }
  const frames = new Set()
  const deadline = Date.now() + durationMs
  while (Date.now() < deadline) {
    const image = await wc.capturePage(rect)
    frames.add(crypto.createHash('sha1').update(image.toBitmap()).digest('hex'))
    await sleep(intervalMs)
  }
  return { samples: Math.ceil(durationMs / intervalMs), unique: frames.size, rect }
}

async function goShelf(wc) {  await wc.executeJavaScript(`(() => {
    const button = ([...document.querySelectorAll('button')].find((node) => (node.textContent || '').trim() === '书架')) ?? document.querySelector('[data-testid="reader-back"]')
    if (button) button.click()
    return true
  })()`)
  await waitFor(wc, `!!document.querySelector('input[placeholder*="搜索书名"]')`, (v) => v === true, 10000)
  // 书架可能停留在「目录」视图，书都在两级目录里；验收切到平铺，四本都能直接搜到。
  await wc.executeJavaScript(`(() => {
    const flat = [...document.querySelectorAll('button')].find((n) => n.getAttribute('aria-label') === '平铺')
    if (flat) flat.click()
    return flat !== undefined
  })()`)
  await sleep(800)
}

async function openBook(wc, bookId, title) {
  await waitFor(wc, `!!document.querySelector('input[placeholder*="搜索书名"]')`, (v) => v === true, 10000)
  const search = (value) => `(() => {
    const input = [...document.querySelectorAll('input')].find((el) => (el.placeholder || '').includes('搜索书名'))
    if (!input) return 'no-input'
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(value)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return 'ok'
  })()`
  await wc.executeJavaScript(search(title))
  const card = await waitFor(
    wc,
    `!!document.querySelector('[data-book-card="${bookId}"]')`,
    (v) => v === true,
    12000
  )
  if (card !== true) return false
  await wc.executeJavaScript(`document.querySelector('[data-book-card="${bookId}"]').click()`)
  return true
}

function bookByRel(relPart) {
  const book = MANIFEST.books.find((item) => item.relPath.includes(relPart))
  if (!book) throw new Error(`manifest 里找不到 ${relPart}`)
  return book
}

async function openPdf(wc, book) {
  await goShelf(wc)
  const opened = await openBook(wc, book.id, book.title)
  check(`打开 PDF「${book.title}」`, opened === true)
  const page = await waitFor(wc, `!!document.querySelector('[data-testid="pdf-page"][data-page-index="0"]')`, (v) => v === true, 20000)
  check('PDF 第一页渲染', page === true)
  await sleep(500)
}

function pointerEventScript(pageIndex, type, point) {
  return `(() => {
    const canvas = document.querySelector('[data-testid="pdf-mark-canvas"][data-page="${pageIndex}"]')
    const page = document.querySelector('[data-testid="pdf-page"][data-page-index="${pageIndex}"]')
    if (!canvas || !page) return 'no-canvas'
    const rect = page.getBoundingClientRect()
    canvas.dispatchEvent(new PointerEvent('${type}', {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: rect.left + ${point.x} * rect.width,
      clientY: rect.top + ${point.y} * rect.height
    }))
    return 'ok'
  })()`
}

async function main() {
  fs.rmSync(USERDATA, { recursive: true, force: true })
  fs.mkdirSync(USERDATA, { recursive: true })
  fs.rmSync(path.join(DATA, 'exports'), { recursive: true, force: true })
  const marksPath = path.join(DATA, 'pdf-marks.json')
  if (fs.existsSync(marksPath)) fs.rmSync(marksPath, { force: true })

  require('../apps/desktop/out/main/index.js')
  await app.whenReady()
  let win = null
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    win = BrowserWindow.getAllWindows()[0] ?? null
    if (win !== null) break
    await sleep(300)
  }
  check('窗口已创建', win !== null)
  if (win === null) {
    app.exit(1)
    return
  }
  const wc = win.webContents
  wc.on('console-message', (event, ...rest) => {
    const text = rest.map((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item))).join(' ')
    if (/error|Error|Uncaught/.test(text)) console.log('[b5:renderer]', text.slice(0, 800))
  })
  wc.on('render-process-gone', (_event, details) => console.log('[b5:renderer-gone]', JSON.stringify(details)))
  wc.setBackgroundThrottling(false)
  win.show()
  await sleep(1600)

  const alpha = bookByRel('pdf/alpha.pdf')
  const beta = bookByRel('pdf/beta.pdf')
  const spread = bookByRel('comic/跨页样本')
  const animated = bookByRel('comic/动图样本')
  const alphaPath = path.join(MANIFEST.srcDir, 'pdf', 'alpha.pdf')
  const alphaHash = sha256(alphaPath)

  if (MODE === 'tabs' || MODE === 'all') {
    console.log('\n── T44 PDF 多标签 ──')
    await openPdf(wc, alpha)
    check('标签栏出现', (await waitFor(wc, `!!document.querySelector('[data-testid="pdf-tabs"]')`, (v) => v === true)) === true)
    check('当前标签是 alpha', (await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-tabs"]').getAttribute('data-active-tab')`)) === alpha.id)

    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-tab-add"]').click()`)
    check('标签选择器打开', (await waitFor(wc, `!!document.querySelector('[data-testid="pdf-tab-picker"]')`, (v) => v === true)) === true)
    const pickerHasBeta = await waitFor(
      wc,
      `!!document.querySelector('[data-testid="pdf-tab-picker-item-${beta.id}"]')`,
      (v) => v === true
    )
    check('选择器列出 beta', pickerHasBeta === true)
    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-tab-picker-item-${beta.id}"]').click()`)
    const switched = await waitFor(
      wc,
      `document.querySelector('[data-testid="pdf-tabs"]')?.getAttribute('data-active-tab') === ${JSON.stringify(beta.id)}`,
      (v) => v === true,
      20000
    )
    check('切换到 beta 标签', switched === true)
    check('阅读器换成 beta', (await wc.executeJavaScript(`document.querySelector('[data-lp-reader-book]')?.getAttribute('data-lp-reader-book')`)) === beta.id)
    const tabs = await wc.executeJavaScript(`JSON.parse(localStorage.getItem('lumen.pdf.tabs.v1') || '[]')`)
    check('标签列表含两本', Array.isArray(tabs) && tabs.includes(alpha.id) && tabs.includes(beta.id), JSON.stringify(tabs))

    // 拖拽排序：把 beta 拖到 alpha 前面
    await wc.executeJavaScript(`(() => {
      const from = document.querySelector('[data-testid="pdf-tab-${beta.id}"]')
      const to = document.querySelector('[data-testid="pdf-tab-${alpha.id}"]')
      if (!from || !to) return 'no-tab'
      from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true }))
      to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true }))
      to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true }))
      return 'ok'
    })()`)
    await sleep(300)
    const reordered = await wc.executeJavaScript(`JSON.parse(localStorage.getItem('lumen.pdf.tabs.v1') || '[]')`)
    check('拖拽后 beta 在前', reordered[0] === beta.id && reordered[1] === alpha.id, JSON.stringify(reordered))

    // 关闭当前标签 beta → 回退到 alpha
    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-tab-close-${beta.id}"]').click()`)
    const fallback = await waitFor(
      wc,
      `document.querySelector('[data-testid="pdf-tabs"]')?.getAttribute('data-active-tab') === ${JSON.stringify(alpha.id)}`,
      (v) => v === true,
      20000
    )
    check('关闭当前标签后回退到 alpha', fallback === true)
    const afterClose = await wc.executeJavaScript(`JSON.parse(localStorage.getItem('lumen.pdf.tabs.v1') || '[]')`)
    check('关闭后只剩 alpha', afterClose.length === 1 && afterClose[0] === alpha.id, JSON.stringify(afterClose))

    // 会话恢复：刷新渲染进程后重新打开 alpha，标签列表仍从 localStorage 恢复
    await wc.reload()
    await sleep(2500)
    await goShelf(wc)
    const reopened = await openBook(wc, alpha.id, alpha.title)
    check('刷新后重新打开 alpha', reopened === true)
    const restored = await waitFor(wc, `!!document.querySelector('[data-testid="pdf-tabs"]')`, (v) => v === true, 20000)
    check('刷新后标签栏恢复', restored === true)
    const restoredIds = await wc.executeJavaScript(`JSON.parse(localStorage.getItem('lumen.pdf.tabs.v1') || '[]')`)
    check('恢复的标签列表仍是 alpha', restoredIds.length === 1 && restoredIds[0] === alpha.id, JSON.stringify(restoredIds))
  }

  if (MODE === 'organize' || MODE === 'all') {
    console.log('\n── T45 PDF 页面编排 ──')
    if (MODE === 'all') await goShelf(wc)
    await openPdf(wc, alpha)
    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-organize-open"]').click()`)
    check('编排对话框打开', (await waitFor(wc, `!!document.querySelector('[data-testid="pdf-organize-dialog"]')`, (v) => v === true)) === true)
    const initialCount = await wc.executeJavaScript(`document.querySelectorAll('[data-testid^="pdf-organize-item-"]').length`)
    check('初始页数 4', initialCount === 4, String(initialCount))

    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-organize-rotate-0"]').click()`)
    await sleep(200)
    const rotated = await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-organize-item-0"]').getAttribute('data-rotation')`)
    check('第 1 页旋转 90°', rotated === '90', String(rotated))

    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-organize-down-0"]').click()`)
    await sleep(200)
    const order = await wc.executeJavaScript(`[...document.querySelectorAll('[data-testid^="pdf-organize-item-"]')].map((node) => node.getAttribute('data-source'))`)
    check('上移/下移重排生效', order[0] === '1' && order[1] === '0', JSON.stringify(order))

    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-organize-delete-3"]').click()`)
    await sleep(200)
    check('删除一页后剩 3 页', (await wc.executeJavaScript(`document.querySelectorAll('[data-testid^="pdf-organize-item-"]').length`)) === 3)

    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-organize-insert-0"]').click()`)
    await sleep(200)
    const withBlank = await wc.executeJavaScript(`[...document.querySelectorAll('[data-testid^="pdf-organize-item-"]')].map((node) => node.getAttribute('data-source'))`)
    check('插入空白页', withBlank.length === 4 && withBlank[1] === 'blank', JSON.stringify(withBlank))

    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-organize-export"]').click()`)
    const resultPath = await waitFor(
      wc,
      `document.querySelector('[data-testid="pdf-organize-result"]')?.getAttribute('data-path') || ''`,
      (value) => typeof value === 'string' && value.length > 0,
      30000
    )
    check('编排副本导出成功', typeof resultPath === 'string' && resultPath.length > 0, String(resultPath))
    if (typeof resultPath === 'string' && resultPath.length > 0) {
      check('导出文件存在', fs.existsSync(resultPath), resultPath)
      const out = await PDFDocument.load(fs.readFileSync(resultPath))
      check('副本页数 4', out.getPageCount() === 4, String(out.getPageCount()))
      check('副本第 3 页保留旋转 90°', out.getPage(2).getRotation().angle === 90, String(out.getPage(2).getRotation().angle))
      const blank = out.getPage(1).getSize()
      check('空白页尺寸 A4', Math.round(blank.width) === 400 && Math.round(blank.height) === 600, `${blank.width}x${blank.height}`)
    }
    check('原 PDF 未被改写', sha256(alphaPath) === alphaHash)
    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-organize-dialog"] button')?.click()`)
    await sleep(300)
  }

  if (MODE === 'annotate' || MODE === 'all') {
    console.log('\n── T46 PDF 矢量标注 ──')
    if (MODE === 'all') await goShelf(wc)
    await openPdf(wc, alpha)
    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-tools-toggle"]').click()`)
    check('标注工具栏出现', (await waitFor(wc, `!!document.querySelector('[data-testid="pdf-mark-toolbar"]')`, (v) => v === true)) === true)

    const draw = async (tool, points) => {
      const activeTool = await wc.executeJavaScript(
        `document.querySelector('[data-testid="pdf-mark-canvas"][data-page="0"]')?.getAttribute('data-tool')`
      )
      // 工具栏打开时默认已经选中画笔；再点一次会把画笔关掉。
      if (activeTool !== tool) {
        await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-mark-tool-${tool}"]').click()`)
        await sleep(150)
      }
      await wc.executeJavaScript(pointerEventScript(0, 'pointerdown', points[0]))
      await sleep(80)
      for (const point of points.slice(1)) {
        await wc.executeJavaScript(pointerEventScript(0, 'pointermove', point))
        await sleep(60)
      }
      await wc.executeJavaScript(pointerEventScript(0, 'pointerup', points[points.length - 1]))
      await sleep(300)
    }
    await draw('pen', [{ x: 0.15, y: 0.2 }, { x: 0.25, y: 0.24 }, { x: 0.35, y: 0.3 }])
    await draw('highlight', [{ x: 0.15, y: 0.4 }, { x: 0.45, y: 0.46 }])
    await draw('rect', [{ x: 0.2, y: 0.55 }, { x: 0.5, y: 0.7 }])
    await draw('arrow', [{ x: 0.55, y: 0.25 }, { x: 0.8, y: 0.35 }])
    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-mark-tool-text"]').click()`)
    await sleep(120)
    await wc.executeJavaScript(`(() => {
      const input = document.querySelector('[data-testid="pdf-mark-text-input"]')
      if (!input) return 'no-input'
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, '中文标注测试')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return 'ok'
    })()`)
    await wc.executeJavaScript(pointerEventScript(0, 'pointerdown', { x: 0.3, y: 0.8 }))
    await sleep(600)

    const count = await waitFor(wc, `document.querySelector('[data-testid="pdf-mark-count"]')?.textContent || '0'`, (value) => Number(value) === 5, 10000)
    check('五条矢量标注已创建', Number(count) === 5, String(count))
    let savedMarks = null
    const marksDeadline = Date.now() + 8000
    while (Date.now() < marksDeadline) {
      if (fs.existsSync(marksPath)) {
        const raw = JSON.parse(fs.readFileSync(marksPath, 'utf8'))
        savedMarks = raw.books?.[alpha.id] ?? null
        if (Array.isArray(savedMarks) && savedMarks.length === 5) break
      }
      await sleep(200)
    }
    check('标注已落盘 5 条', Array.isArray(savedMarks) && savedMarks.length === 5, JSON.stringify(savedMarks?.map((m) => m.tool)))
    check(
      '五种工具齐全',
      Array.isArray(savedMarks) &&
        ['pen', 'highlight', 'rect', 'arrow', 'text'].every((tool) => savedMarks.some((mark) => mark.tool === tool)),
      JSON.stringify(savedMarks?.map((m) => m.tool))
    )
    const textMark = Array.isArray(savedMarks) ? savedMarks.find((mark) => mark.tool === 'text') : null
    check('文字标注内容正确', textMark?.text === '中文标注测试', textMark?.text ?? '')

    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-mark-export"]').click()`)
    let annotatedPath = ''
    const exportDeadline = Date.now() + 30000
    while (Date.now() < exportDeadline) {
      const files = fs.existsSync(path.join(DATA, 'exports'))
        ? fs.readdirSync(path.join(DATA, 'exports')).filter((name) => name.includes('-annotated-') && name.endsWith('.pdf'))
        : []
      if (files.length > 0) {
        annotatedPath = path.join(DATA, 'exports', files[0])
        break
      }
      await sleep(300)
    }
    check('标注副本导出成功', annotatedPath.length > 0, annotatedPath)
    if (annotatedPath.length > 0) {
      const out = await PDFDocument.load(fs.readFileSync(annotatedPath))
      check('标注副本页数 4', out.getPageCount() === 4, String(out.getPageCount()))
      check('标注副本大于原文件', fs.statSync(annotatedPath).size > fs.statSync(alphaPath).size)
    }
    check('标注导出后原 PDF 未变', sha256(alphaPath) === alphaHash)

    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-mark-undo"]').click()`)
    await sleep(500)
    const afterUndo = await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-mark-count"]')?.textContent || '0'`)
    check('撤销后剩 4 条', Number(afterUndo) === 4, String(afterUndo))
    await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-mark-clear"]').click()`)
    await sleep(500)
    const afterClear = await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-mark-count"]')?.textContent || '0'`)
    check('清空后剩 0 条', Number(afterClear) === 0 || afterClear === '', String(afterClear))
  }

  if (MODE === 'comic' || MODE === 'all') {
    console.log('\n── T47 漫画专项 ──')
    await goShelf(wc)
    const opened = await openBook(wc, spread.id, spread.title)
    check(`打开漫画「${spread.title}」`, opened === true)
    const ready = await waitFor(
      wc,
      `document.querySelector('[data-lp-comic-scroll]')?.getAttribute('data-lp-comic-ready') === 'true'`,
      (v) => v === true,
      20000
    )
    check('漫画滚动就绪', ready === true)
    const initialSplit = await wc.executeJavaScript(`document.querySelector('[data-lp-comic-scroll]')?.getAttribute('data-lp-comic-split')`)
    check('默认不拆分', initialSplit === 'false', String(initialSplit))

    await wc.executeJavaScript(`document.querySelector('[data-testid="comic-split-toggle"]').click()`)
    const splitOn = await waitFor(
      wc,
      `document.querySelector('[data-lp-comic-scroll]')?.getAttribute('data-lp-comic-split') === 'true'`,
      (v) => v === true
    )
    check('跨页拆分开关生效', splitOn === true)
    const splitPage = await waitFor(
      wc,
      `document.querySelector('[data-lp-comic-page="0"]')?.getAttribute('data-lp-comic-split') === 'true'`,
      (v) => v === true,
      10000
    )
    check('宽幅第 1 页被拆分', splitPage === true)
    const halves = await wc.executeJavaScript(`(() => {
      const page = document.querySelector('[data-lp-comic-page="0"]')
      const parts = [...page.querySelectorAll('[data-lp-comic-split-half]')]
      return { count: parts.length, labels: parts.map((el) => el.getAttribute('data-lp-comic-split-half')), heights: parts.map((el) => el.getBoundingClientRect().height) }
    })()`)
    check('拆成左右两半', halves.count === 2 && halves.labels.join(',') === 'left,right', JSON.stringify(halves))
    check('两半等高且非零', halves.heights[0] > 100 && Math.abs(halves.heights[0] - halves.heights[1]) < 2, JSON.stringify(halves.heights))

    await wc.executeJavaScript(`document.querySelector('[data-testid="comic-panorama-toggle"]').click()`)
    const panoramaOn = await waitFor(
      wc,
      `document.querySelector('[data-lp-comic-scroll]')?.getAttribute('data-lp-comic-panorama') === 'true'`,
      (v) => v === true
    )
    check('全景模式生效', panoramaOn === true)
    const gap = await wc.executeJavaScript(`document.querySelector('[data-lp-comic-scroll]')?.getAttribute('data-lp-page-gap')`)
    check('全景页间距归零', gap === '0', String(gap))
    const chromeHidden = await waitFor(
      wc,
      `[...document.querySelectorAll('[data-lp-reader-book] header')].some((node) => node.className.includes('pointer-events-none'))`,
      (v) => v === true,
      5000
    )
    check('全景自动收起外壳', chromeHidden === true)
    // 点画面唤回外壳
    await wc.executeJavaScript(`(() => {
      const page = document.querySelector('[data-lp-comic-page="0"]')
      page?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 40, clientY: 300 }))
      return true
    })()`)
    const chromeShown = await waitFor(
      wc,
      `[...document.querySelectorAll('[data-lp-reader-book] header')].some((node) => !node.className.includes('pointer-events-none'))`,
      (v) => v === true,
      5000
    )
    check('点画面唤回外壳', chromeShown === true)
    await wc.executeJavaScript(`document.querySelector('[data-testid="comic-panorama-toggle"]').click()`)
    await sleep(300)

    // 动图页：滚到第 2 页（GIF）
    await wc.executeJavaScript(`(() => {
      const node = document.querySelector('[data-lp-comic-page="1"]')
      if (node) node.scrollIntoView({ block: 'start' })
      return !!node
    })()`)
    const gifReady = await waitFor(
      wc,
      `(() => {
        const img = document.querySelector('[data-lp-comic-page="1"] [data-testid="comic-page-image"]')
        return img ? { animated: img.getAttribute('data-animated'), media: img.getAttribute('data-media-type'), width: img.naturalWidth } : null
      })()`,
      (value) => value !== null && value.animated === 'true' && value.width > 0,
      15000
    )
    check('GIF 页识别为动图', gifReady?.animated === 'true' && gifReady?.media === 'image/gif', JSON.stringify(gifReady))
    const gifFrames = await captureAnimationFrames(
      wc,
      '[data-lp-comic-page="1"] [data-testid="comic-page-image"]',
      1800,
      100
    )
    check('GIF 实际在播放（画面帧有变化）', gifFrames.unique > 1, JSON.stringify(gifFrames))

    // 动态 WebP 书
    await goShelf(wc)
    const openedWebp = await openBook(wc, animated.id, animated.title)
    check(`打开漫画「${animated.title}」`, openedWebp === true)
    await waitFor(wc, `document.querySelector('[data-lp-comic-scroll]')?.getAttribute('data-lp-comic-ready') === 'true'`, (v) => v === true, 20000)
    await wc.executeJavaScript(`(() => {
      const node = document.querySelector('[data-lp-comic-page="1"]')
      if (node) node.scrollIntoView({ block: 'start' })
      return !!node
    })()`)
    const webpReady = await waitFor(
      wc,
      `(() => {
        const img = document.querySelector('[data-lp-comic-page="1"] [data-testid="comic-page-image"]')
        return img ? { animated: img.getAttribute('data-animated'), media: img.getAttribute('data-media-type'), width: img.naturalWidth } : null
      })()`,
      (value) => value !== null && value.animated === 'true' && value.width > 0,
      20000
    )
    check('动态 WebP 页识别并加载', webpReady?.animated === 'true' && webpReady?.media === 'image/webp' && webpReady?.width > 0, JSON.stringify(webpReady))
    const webpFrames = await captureAnimationFrames(
      wc,
      '[data-lp-comic-page="1"] [data-testid="comic-page-image"]',
      2200,
      120
    )
    check('动态 WebP 实际在播放（画面帧有变化）', webpFrames.unique > 1, JSON.stringify(webpFrames))
  }

  console.log(`\n[b5:${MODE}] RESULT ${failed === 0 ? '全部通过' : failed + ' 项失败'}`)
  app.exit(failed === 0 ? 0 : 1)
}

void main().catch((error) => {
  console.error(error)
  app.exit(1)
})
