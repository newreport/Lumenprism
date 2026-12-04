/*
 * qa:pdf-workflow — B10 PDF 工作流真实 Electron 验收。
 *
 * 覆盖：工作流弹窗五页签、Markdown / 图片 / 压缩三条落盘链、内部链接与前进后退。
 * 打印按钮只检查存在（点了会弹系统打印对话框，自动化里不点）。
 *
 * 只用 .tmp/qa6-* 沙箱，不碰正式 data/。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { PDFDocument, PDFName, PDFNull, StandardFonts, rgb } = require('pdf-lib')

const REPO = path.resolve(__dirname, '..')
const QA_DATA = path.join(REPO, '.tmp', 'qa6-data')
const QA_USERDATA = path.join(REPO, '.tmp', 'qa-pdf-workflow-userdata')
const MANIFEST = path.join(REPO, '.tmp', 'qa6-manifest.json')
const SRC_REL = ['文档', '工作流测试.pdf']
const TITLE = '工作流测试'
const PAGE_COUNT = 4
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failures = 0

const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`)
  if (!ok) failures += 1
}

for (const required of [QA_DATA, MANIFEST, path.join(REPO, 'apps/desktop/out/main/index.js')]) {
  if (!fs.existsSync(required)) {
    console.error(`[qa-pdf-workflow] 缺少 ${required}：请先 npm run build && npm run qa6:prepare`)
    app.exit(2)
  }
}

const SETTINGS = path.join(QA_DATA, 'settings.json')
const settingsSnapshot = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS) : null
if (fs.existsSync(SETTINGS)) {
  const settings = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'))
  settings.autoReadEnabled = false
  fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2))
}

fs.rmSync(QA_USERDATA, { recursive: true, force: true })
fs.mkdirSync(QA_USERDATA, { recursive: true })
app.setPath('userData', QA_USERDATA)
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
process.env.LUMENPRISM_DATA_DIR = QA_DATA
require(path.join(REPO, 'apps/desktop/out/main/index.js'))

async function waitFor(wc, expression, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await wc.executeJavaScript(expression).catch(() => null)
    if (value) return value
    await sleep(100)
  }
  return null
}

const clickTest = (wc, testId) =>
  wc.executeJavaScript(`(() => {
    const el = document.querySelector('[data-testid="${testId}"]')
    if (!el) return false
    el.click()
    return true
  })()`)

const attr = (wc, selector, name) =>
  wc.executeJavaScript(`document.querySelector(${JSON.stringify(selector)})?.getAttribute(${JSON.stringify(name)}) ?? null`)

async function setInput(wc, selector, value) {
  return wc.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(el, ${JSON.stringify(String(value))})
    el.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
}

const pageOf = (wc) =>
  wc.executeJavaScript(
    `Number(document.querySelector('[data-lp-reader-kind="comic"]')?.getAttribute('data-lp-reader-page') ?? -1)`
  )

async function waitPage(wc, target, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs
  let last = -1
  while (Date.now() < deadline) {
    last = await pageOf(wc)
    if (last === target) return true
    await sleep(80)
  }
  console.log(`INFO 等页 ${target} 超时，最后 ${last}`)
  return false
}

async function buildPdf() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  doc.setTitle(TITLE)
  const pages = []
  for (let index = 1; index <= PAGE_COUNT; index += 1) {
    const page = doc.addPage([400, 600])
    page.drawRectangle({ x: 0, y: 0, width: 400, height: 600, color: rgb(0.98, 0.98, 1) })
    page.drawText(`Workflow page ${index}`, {
      x: 40,
      y: 520,
      size: 24,
      font,
      color: rgb(0.1, 0.1, 0.15)
    })
    page.drawText('Body text for markdown export.', {
      x: 40,
      y: 480,
      size: 12,
      font,
      color: rgb(0.2, 0.2, 0.2)
    })
    pages.push(page)
  }
  const link = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [40, 300, 260, 350],
    Border: [0, 0, 0],
    Dest: [pages[2].ref, PDFName.of('XYZ'), PDFNull, PDFNull, PDFNull]
  })
  const linkRef = doc.context.register(link)
  pages[0].node.set(PDFName.of('Annots'), doc.context.obj([linkRef]))
  return Buffer.from(await doc.save())
}

function findFiles(dir, predicate) {
  if (!fs.existsSync(dir)) return []
  const out = []
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (predicate(entry.name, full)) out.push(full)
    }
  }
  walk(dir)
  return out.sort((left, right) => fs.statSync(right).mtimeMs - fs.statSync(left).mtimeMs)
}

async function waitFile(predicate, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const files = findFiles(path.join(QA_DATA, 'exports'), predicate)
    if (files.length > 0) return files[0]
    await sleep(150)
  }
  return null
}

app.whenReady().then(async () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
  const pdfPath = path.join(manifest.srcDir, ...SRC_REL)
  fs.mkdirSync(path.dirname(pdfPath), { recursive: true })
  fs.writeFileSync(pdfPath, await buildPdf())

  let win = null
  while (win === null) {
    win = BrowserWindow.getAllWindows()[0] ?? null
    if (win === null) await sleep(300)
  }
  const wc = win.webContents
  wc.setBackgroundThrottling(false)
  win.show()
  win.setSize(1280, 840)
  await sleep(600)

  const listId = () =>
    wc
      .executeJavaScript(
        `window.reader.library.rescanAll().then(() => window.reader.library.list()).then((list) => {
          const book = list.find((item) => item.title === ${JSON.stringify(TITLE)})
          return book ? book.id : null
        })`
      )
      .catch((error) => `error:${error.message}`)

  const first = await listId()
  check('打开前重扫能找到工作流 PDF', typeof first === 'string' && !first.startsWith('error:'), first)
  if (typeof first !== 'string' || first.startsWith('error:')) {
    app.exit(1)
    return
  }
  await wc.executeJavaScript(`window.reader.library.deleteBook(${JSON.stringify(first)}).catch(() => null)`)
  fs.writeFileSync(pdfPath, await buildPdf())
  const bookId = await listId()
  check('清理后书 id 稳定', bookId === first, { first, bookId })
  if (bookId !== first) {
    app.exit(1)
    return
  }

  // 从书架真实入口打开
  await wc.executeJavaScript(`(() => {
    const card = [...document.querySelectorAll('[data-testid="folder-card"]')].find((el) => (el.getAttribute('data-dir') || '') === '文档')
    if (card) card.click()
  })()`)
  await waitFor(wc, `document.querySelector('[data-book-card="${bookId}"]') !== null`, 15000)
  await wc.executeJavaScript(`document.querySelector('[data-book-card="${bookId}"]').click()`)
  const opened = await waitFor(
    wc,
    `document.querySelector('[data-lp-pdf-panel]') !== null &&
     Number(document.querySelector('[data-lp-reader-kind="comic"]')?.getAttribute('data-lp-reader-pages')) === ${PAGE_COUNT} &&
     (document.querySelector('[data-lp-pdf-panel] canvas')?.width ?? 0) > 0`,
    20000
  )
  check('PDF 阅读器打开且首页出图', opened === true)
  await sleep(800)
  check('起始页为第 0 页', (await pageOf(wc)) === 0, await pageOf(wc))

  // 工作流弹窗
  check('左下角有工作流入口', (await clickTest(wc, 'pdf-workflow-open')) === true)
  check(
    '弹窗打开',
    (await waitFor(wc, `document.querySelector('[data-testid="pdf-workflow-dialog"]') !== null`)) === true
  )
  const tabCount = await wc.executeJavaScript(
    `document.querySelectorAll('[data-testid^="pdf-workflow-tab-"]').length`
  )
  check('五个工作流页签', tabCount === 5, tabCount)
  check('默认范围是当前页 1 页', (await wc.executeJavaScript(
    `document.querySelector('[data-testid="pdf-workflow-range-count"]')?.textContent ?? ''`
  )).includes('1'))

  // Markdown：真实点 UI，落盘后从主进程读文件
  await clickTest(wc, 'pdf-workflow-tab-markdown')
  await sleep(150)
  check('Markdown 导出按钮可点', (await clickTest(wc, 'pdf-workflow-markdown-export')) === true)
  const markdownPath = await waitFile((name) => name.endsWith('.md') && name.includes('-text-'))
  check('Markdown 文件落盘', markdownPath !== null, markdownPath)
  if (markdownPath !== null) {
    const markdown = fs.readFileSync(markdownPath, 'utf8')
    check('Markdown 含书名标题', markdown.startsWith(`# ${TITLE}`))
    check('Markdown 含第 1 页标题', markdown.includes('## 第 1 页'))
    check('Markdown 含正文', markdown.includes('Body text for markdown export.'))
  }

  // 图片：自定义 1-2 页，PNG，1x
  await clickTest(wc, 'pdf-workflow-tab-image')
  await sleep(100)
  await clickTest(wc, 'pdf-workflow-range-custom')
  await sleep(120)
  await setInput(wc, '[data-testid="pdf-workflow-range-input"]', '1-2')
  await sleep(150)
  const rangeText = await wc.executeJavaScript(
    `document.querySelector('[data-testid="pdf-workflow-range-count"]')?.textContent ?? ''`
  )
  check('自定义范围显示 2 页', rangeText.includes('2'), rangeText)
  await clickTest(wc, 'pdf-workflow-format-png')
  await clickTest(wc, 'pdf-workflow-scale-1')
  check('图片导出按钮可点', (await clickTest(wc, 'pdf-workflow-image-export')) === true)
  const pngPath = await waitFile((name) => name.endsWith('.png'))
  check('PNG 文件落盘', pngPath !== null, pngPath)
  if (pngPath !== null) {
    const pngDir = path.dirname(pngPath)
    const pngs = fs.readdirSync(pngDir).filter((name) => name.endsWith('.png'))
    check('图片导出为 2 页', pngs.length === 2, pngs)
    check('PNG 首字节正确', fs.readFileSync(pngPath).subarray(0, 4).toString('hex') === '89504e47')
  }

  // 压缩
  await clickTest(wc, 'pdf-workflow-tab-optimize')
  await sleep(100)
  check('压缩按钮可点', (await clickTest(wc, 'pdf-workflow-optimize')) === true)
  const optimizedPath = await waitFile((name) => name.endsWith('.pdf') && name.includes('-optimized-'))
  check('压缩副本落盘', optimizedPath !== null, optimizedPath)
  if (optimizedPath !== null) {
    const optimized = await PDFDocument.load(fs.readFileSync(optimizedPath))
    check('压缩副本页数正确', optimized.getPageCount() === PAGE_COUNT, optimized.getPageCount())
  }

  // 插入页签只验入口；系统文件选择框不在自动化里弹
  await clickTest(wc, 'pdf-workflow-tab-insert')
  await sleep(100)
  check('插入页签有选择文件入口', (await wc.executeJavaScript(
    `document.querySelector('[data-testid="pdf-workflow-insert-pick"]') !== null`
  )) === true)
  check('插入页签有另存按钮', (await wc.executeJavaScript(
    `document.querySelector('[data-testid="pdf-workflow-insert-apply"]') !== null`
  )) === true)

  // 打印只检查按钮，不点系统对话框
  await clickTest(wc, 'pdf-workflow-tab-print')
  await sleep(100)
  check('打印按钮存在', (await wc.executeJavaScript(
    `document.querySelector('[data-testid="pdf-workflow-print"]') !== null`
  )) === true)

  await clickTest(wc, 'pdf-workflow-close')
  check(
    '弹窗关闭',
    (await waitFor(wc, `document.querySelector('[data-testid="pdf-workflow-dialog"]') === null`, 4000)) === true
  )

  // 内部链接：第 1 页的 Link 指向第 3 页
  await waitPage(wc, 0)
  const linkReady = await waitFor(
    wc,
    `document.querySelector('[data-testid="pdf-link"][data-target-page="3"]') !== null`,
    12000
  )
  check('内部链接覆盖层出现', linkReady === true)
  if (linkReady) {
    await wc.executeJavaScript(
      `document.querySelector('[data-testid="pdf-link"][data-target-page="3"]').click()`
    )
    check('点链接跳到第 3 页', (await waitPage(wc, 2)) === true, await pageOf(wc))
    const backEnabled = await attr(wc, '[data-testid="pdf-history-back"]', 'disabled')
    check('后退按钮可用', backEnabled === null, backEnabled)
    await clickTest(wc, 'pdf-history-back')
    check('后退回第 1 页', (await waitPage(wc, 0)) === true, await pageOf(wc))
    await sleep(700)
    await clickTest(wc, 'pdf-history-forward')
    check('前进回第 3 页', (await waitPage(wc, 2)) === true, await pageOf(wc))
  }

  // 收尾：删掉夹具书，恢复设置
  await wc.executeJavaScript(`window.reader.library.deleteBook(${JSON.stringify(bookId)}).catch(() => null)`)
  fs.rmSync(pdfPath, { force: true })
  if (settingsSnapshot !== null) fs.writeFileSync(SETTINGS, settingsSnapshot)

  console.log(`\n结果：${failures === 0 ? '全部通过' : `${failures} 项失败`}`)
  app.exit(failures === 0 ? 0 : 1)
})
