/*
 * qa:reader-aids — B8 运行时验收。
 *
 * 真实 Electron 打开多章小说，覆盖：
 *   1. 仿生阅读：开关落盘 + 正文出现 <b> 前缀；
 *   2. 段落聚焦：指针所在段落高亮、其余段落 data 标记为 dimmed；
 *   3. 阅读标尺：开关落盘 + 覆盖层跟随指针移动；
 *   4. 三项偏好的 localStorage 持久化。
 *
 * 使用 qa6 夹具，不读写正式 data/。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const QA_DATA = path.join(REPO, '.tmp', 'qa6-data')
const QA_USERDATA = path.join(REPO, '.tmp', 'qa-reader-aids-userdata')
const QA_SRC = path.join(REPO, '.tmp', 'qa6-src')
const EN_BOOK = path.join(QA_SRC, 'qa-reader-aids-en.txt')
const SETTINGS = path.join(QA_DATA, 'settings.json')

fs.writeFileSync(
  EN_BOOK,
  [
    'Chapter 1',
    '',
    'Reading is thinking. A reader lives a thousand lives before he dies.',
    '',
    'The library was quiet. She opened the book and began to read.',
    '',
    'Every page turned slowly, like a door opening into another world.'
  ].join('\n'),
  'utf8'
)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failures = 0
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`)
  if (!ok) failures += 1
}

fs.rmSync(QA_USERDATA, { recursive: true, force: true })
fs.mkdirSync(QA_USERDATA, { recursive: true })
app.setPath('userData', QA_USERDATA)
process.env.LUMENPRISM_DATA_DIR = QA_DATA
require(path.join(REPO, 'apps/desktop/out/main/index.js'))

async function waitFor(wc, expression, timeoutMs = 15_000) {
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

async function openBook(wc, bookId) {
  const visible = await wc.executeJavaScript(
    `document.querySelector('[data-book-card="${bookId}"]') !== null`
  )
  if (!visible) {
    await wc.executeJavaScript(`(() => {
      const root = [...document.querySelectorAll('[data-testid="folder-card"]')]
        .find((el) => (el.getAttribute('data-dir') || '') === '')
      if (root) root.click()
      return true
    })()`)
  }
  await waitFor(wc, `document.querySelector('[data-book-card="${bookId}"]') !== null`)
  const opened = await wc.executeJavaScript(`(() => {
    const card = document.querySelector('[data-book-card="${bookId}"]')
    if (!card) return false
    card.click()
    return true
  })()`)
  const ready = await waitFor(wc, `document.querySelector('[data-testid="novel-content"]') !== null`, 20_000)
  return opened === true && ready !== null
}

function sanitizeSettings() {
  if (!fs.existsSync(SETTINGS)) return
  const settings = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'))
  settings.autoReadEnabled = false
  fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2))
}

app.whenReady().then(async () => {
  try {
    sanitizeSettings()

    const win = await (async () => {
      const deadline = Date.now() + 30_000
      while (Date.now() < deadline) {
        const found = BrowserWindow.getAllWindows()[0] ?? null
        if (found !== null) return found
        await sleep(200)
      }
      throw new Error('窗口未创建')
    })()
    const wc = win.webContents
    wc.setBackgroundThrottling(false)
    win.show()
    win.setSize(1280, 820)
    await sleep(700)

    const sources = await wc.executeJavaScript(`window.reader.sources.list()`)
    const source = sources.find((item) => item.kind === 'local') ?? sources[0]
    if (!source) throw new Error('没有本地挂载源')
    await wc.executeJavaScript(`window.reader.library.scan(${JSON.stringify(source.id)})`)
    const book = await waitFor(
      wc,
      `window.reader.library.list().then((rows) => rows.find((row) => row.relPath === 'qa-reader-aids-en.txt') ?? null)`,
      20_000
    )
    if (!book) throw new Error('英文夹具未落库')

    // 扫描只改库，书架是内存快照；刷新一次让卡片真实出现在当前视图。
    await wc.executeJavaScript(`window.location.reload(); true`)
    await sleep(800)
    const debugShelf = await wc.executeJavaScript(`(() => ({
      cards: [...document.querySelectorAll('[data-book-card]')].map((el) => el.getAttribute('data-book-card')),
      folders: [...document.querySelectorAll('[data-testid="folder-card"]')].map((el) => el.getAttribute('data-dir')),
      text: document.body.innerText.slice(0, 300)
    }))()`)
    const opened = await openBook(wc, book.id)
    check('R1 从书架打开含英文的夹具', opened === true, { bookId: book.id, cards: debugShelf.cards.length })
    if (!opened) throw new Error('小说未打开')

    const settingsOpened = await clickTest(wc, 'novel-settings-toggle')
    const panel = await waitFor(wc, `document.querySelector('[data-testid="novel-settings-panel"]') !== null`)
    check('R2 打开 Aa 阅读面板', settingsOpened === true && panel === true)

    // 1) 仿生阅读
    const bionicClicked = await clickTest(wc, 'novel-aid-bionic')
    const bionicOn = await waitFor(
      wc,
      `document.querySelector('[data-lp-reader-kind="novel"]')?.getAttribute('data-lp-novel-bionic') === 'true'`,
      5000
    )
    const bionicDom = await wc.executeJavaScript(`(() => {
      const body = document.querySelector('[data-testid="novel-chapter-body"]')
      return body ? { bold: body.querySelectorAll('b').length, text: body.textContent.length } : null
    })()`)
    check(
      'R3 仿生阅读开关生效并渲染 <b> 前缀',
      bionicClicked === true && bionicOn === true && bionicDom !== null && bionicDom.bold > 0,
      bionicDom
    )

    // 2) 段落聚焦
    const focusClicked = await clickTest(wc, 'novel-aid-focus')
    const focusOn = await waitFor(
      wc,
      `document.querySelector('[data-lp-reader-kind="novel"]')?.getAttribute('data-lp-novel-focus') === 'true'`,
      5000
    )
    const focusResult = await wc.executeJavaScript(`(() => {
      const block = document.querySelector('[data-novel-block]')
      if (!block) return null
      const rect = block.getBoundingClientRect()
      block.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true,
        clientX: rect.left + Math.min(30, rect.width / 2),
        clientY: rect.top + Math.min(20, rect.height / 2)
      }))
      return { index: block.getAttribute('data-novel-block'), rect: { x: rect.x, y: rect.y } }
    })()`)
    const focusActive = await waitFor(
      wc,
      `document.querySelector('[data-novel-focus-active]:not([data-novel-focus-active=""])') !== null`,
      5000
    )
    const dimmedCount = await wc.executeJavaScript(
      `document.querySelectorAll('[data-novel-focus-dimmed="true"]').length`
    )
    check(
      'R4 段落聚焦锁定指针所在段并淡化其余段',
      focusClicked === true && focusOn === true && focusResult !== null && focusActive === true && dimmedCount > 0,
      { focusResult, dimmedCount }
    )

    // 3) 阅读标尺
    const rulerClicked = await clickTest(wc, 'novel-aid-ruler')
    const rulerOn = await waitFor(
      wc,
      `document.querySelector('[data-lp-reader-kind="novel"]')?.getAttribute('data-lp-novel-ruler') === 'true'`,
      5000
    )
    const rulerBefore = await wc.executeJavaScript(
      `document.querySelector('[data-testid="novel-reading-ruler"]')?.style.top ?? null`
    )
    await wc.executeJavaScript(`(() => {
      const scroller = document.querySelector('[data-testid="novel-scroller"]')
      if (!scroller) return false
      const rect = scroller.getBoundingClientRect()
      scroller.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height * 0.65
      }))
      return true
    })()`)
    const rulerAfter = await waitFor(
      wc,
      `(() => {
        const el = document.querySelector('[data-testid="novel-reading-ruler"]')
        return el ? el.style.top : null
      })()`,
      5000
    )
    check(
      'R5 阅读标尺开启并跟随指针',
      rulerClicked === true && rulerOn === true && rulerBefore !== null && rulerAfter !== null && rulerAfter !== rulerBefore,
      { rulerBefore, rulerAfter }
    )

    // 4) 持久化
    const persisted = await wc.executeJavaScript(`(() => {
      const layout = JSON.parse(localStorage.getItem('lumenprism.novel.layout.${book.id}') || '{}')
      return {
        bionic: layout.bionic === true,
        focusMode: layout.focusMode === true,
        ruler: localStorage.getItem('lumenprism.novel.readingRuler') === 'true'
      }
    })()`)
    check(
      'R6 三项偏好写入 localStorage',
      persisted.bionic === true && persisted.focusMode === true && persisted.ruler === true,
      persisted
    )

    // 夹具是临时文件：先走产品删除（会删文件 + 库记录），避免后续 qa6 断言看到 11 本书。
    await wc.executeJavaScript(`window.reader.library.deleteBook(${JSON.stringify(book.id)})`)
    fs.rmSync(EN_BOOK, { force: true })
    const afterCleanup = await wc.executeJavaScript(
      `window.reader.library.list().then((rows) => rows.some((row) => row.relPath === 'qa-reader-aids-en.txt'))`
    )
    check('R7 临时夹具已从库中移除', afterCleanup === false, afterCleanup)

    if (failures > 0) {
      console.error(`\n[qa-reader-aids] ${failures} 项失败`)
      app.exit(1)
    } else {
      console.log('\n[qa-reader-aids] 全部通过')
      app.exit(0)
    }
  } catch (error) {
    console.error('[qa-reader-aids] harness 失败：', error)
    app.exit(1)
  }
})
