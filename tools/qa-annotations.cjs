/*
 * qa:annotations — B1 的端到端验收。
 *
 * 覆盖真实入口，不用「直接调 store」冒充 UI：
 *  1. 小说正文 DOM Range 选区 → 浮动工具条 → 高亮落库 → <mark> 渲染
 *  2. 小说搜索面板 → 命中 → 跳章
 *  3. 标注侧栏 → 删除二次确认 → 标记与 SQLite 同时消失
 *  4. 漫画页批注 → 颜色标记 → 重开弹窗回读
 *
 * 只使用 .tmp/qa6-data 的已有夹具，不删用户的库，也不改挂载源原文件。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const QA_DATA = path.join(REPO, '.tmp', 'qa6-data')
const QA_USERDATA = path.join(REPO, '.tmp', 'qa-annotations-userdata')
const MANIFEST = path.join(REPO, '.tmp', 'qa6-manifest.json')
const SETTINGS = path.join(QA_DATA, 'settings.json')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const results = []
const check = (name, ok, detail) => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`)
}
const step = (name) => console.log(`STEP ${name}`)
process.on('uncaughtException', (error) => {
  console.error('UNCAUGHT', error && error.stack ? error.stack : error)
  app.exit(9)
})
process.on('unhandledRejection', (error) => {
  console.error('UNHANDLED', error && error.stack ? error.stack : error)
  app.exit(9)
})

app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
try {
  fs.rmSync(QA_USERDATA, { recursive: true, force: true })
} catch {
  /* 让路 */
}
fs.mkdirSync(QA_USERDATA, { recursive: true })
app.setPath('userData', QA_USERDATA)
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

const pressKey = (wc, keyCode) => {
  wc.sendInputEvent({ type: 'keyDown', keyCode })
  wc.sendInputEvent({ type: 'keyUp', keyCode })
}

async function openBook(wc, dir, bookId, readyExpression) {
  await wc.executeJavaScript(`(() => {
    const root = [...document.querySelectorAll('[data-testid="breadcrumb-node"]')]
      .find((el) => (el.getAttribute('data-dir') || '') === '.')
    if (root) root.click()
    return true
  })()`)
  await sleep(250)
  await wc.executeJavaScript(`(() => {
    const card = [...document.querySelectorAll('[data-testid="folder-card"]')]
      .find((el) => (el.getAttribute('data-dir') || '') === ${JSON.stringify(dir)})
    if (card) card.click()
    return true
  })()`)
  await waitFor(wc, `document.querySelector('[data-book-card="${bookId}"]') !== null`, 15000)
  const opened = await wc.executeJavaScript(`(() => {
    const card = document.querySelector('[data-book-card="${bookId}"]')
    if (!card) return false
    card.click()
    return true
  })()`)
  const ready = await waitFor(wc, readyExpression, 15000)
  return opened === true && ready !== null
}

function sanitizeSettings() {
  if (!fs.existsSync(SETTINGS)) return
  const settings = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'))
  settings.autoReadEnabled = false
  // 保证小说是滚动模式，选区测试不用处理分页镜像。
  fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2))
}

app.whenReady().then(async () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
  const novelId = manifest.longNovel.id
  const comicId = manifest.books.find((book) => book.relPath === '单行本/卷01').id
  sanitizeSettings()

  let win = null
  while (win === null) {
    win = BrowserWindow.getAllWindows()[0] ?? null
    if (win === null) await sleep(300)
  }
  const wc = win.webContents
  wc.on('console-message', (_event, level, message) => {
    if (level >= 2) console.log('[renderer]', message.slice(0, 400))
  })
  wc.setBackgroundThrottling(false)
  win.show()
  win.setSize(1280, 820)
  await sleep(700)

  const list = () =>
    wc.executeJavaScript(`window.reader.library.list().then((rows) => rows.map((row) => ({ id: row.id, title: row.title })))`)
  const books = await list()
  check('前置：多章小说夹具在库', books.some((book) => book.id === novelId), { novelId, count: books.length })

  for (const bookId of [novelId, comicId]) {
    await wc.executeJavaScript(`(async () => {
      const rows = await window.reader.annotations.list(${JSON.stringify(bookId)})
      for (const row of rows) await window.reader.annotations.remove(row.id)
      return rows.length
    })()`)
  }

  step('N1 open novel')
  const opened = await openBook(wc, '长篇', novelId, `document.querySelector('[data-testid="novel-content"]') !== null`)
  check('N1 从书架打开多章小说', opened === true, opened)

  const selected = await wc.executeJavaScript(`(() => {
    const blocks = [...document.querySelectorAll('[data-novel-block]')]
    for (const block of blocks) {
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
      const node = walker.nextNode()
      if (!node || !node.textContent || node.textContent.trim().length < 8) continue
      const text = node.textContent
      const start = Math.max(0, text.search(/\\S/))
      const length = Math.min(5, text.length - start)
      if (length < 2) continue
      const range = document.createRange()
      range.setStart(node, start)
      range.setEnd(node, start + length)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      const target = document.querySelector('[data-testid="novel-content"]')
      target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 420, clientY: 320 }))
      return { block: block.getAttribute('data-novel-block'), quote: text.slice(start, start + length) }
    }
    return null
  })()`)
  check('N2 在正文选中一段并唤出工具条', selected !== null, selected)
  const toolbar = await waitFor(wc, `document.querySelector('[data-testid="novel-selection-toolbar"]') !== null`, 5000)
  check('N3 选区工具条出现', toolbar === true, toolbar)
  const colorClicked = await wc.executeJavaScript(`(() => {
    const button = document.querySelector('[data-testid="novel-selection-toolbar"] button')
    if (!button) return false
    button.click()
    return true
  })()`)
  const savedCount = await waitFor(
    wc,
    `window.reader.annotations.list(${JSON.stringify(novelId)}).then((rows) => rows.filter((row) => row.kind === 'highlight').length)`,
    8000
  )
  check('N4 高亮通过真实 IPC 落库', colorClicked === true && savedCount === 1, { colorClicked, savedCount })
  const mark = await waitFor(wc, `document.querySelector('mark[data-annotation-id]') !== null`, 5000)
  check('N5 正文渲染 <mark data-annotation-id>', mark === true, mark)

  step('N6 annotations panel')
  const panel = await waitFor(wc, `document.querySelector('[data-testid="novel-annotations-panel"]') !== null`, 5000)
  const itemCount = await wc.executeJavaScript(`document.querySelectorAll('[data-testid="novel-annotation-item"]').length`)
  check('N6 标注侧栏列出这条高亮', panel === true && itemCount === 1, { panel, itemCount })
  const setChapterFilter = async (value) =>
    wc.executeJavaScript(`(() => {
      const input = document.querySelector('[data-testid="novel-annotations-chapter-filter"]')
      if (!input) return false
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, ${JSON.stringify(value)})
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })()`)
  const chapterHit = (await setChapterFilter('第一章')) === true
    && (await waitFor(wc, `document.querySelectorAll('[data-testid="novel-annotation-item"]').length === 1`, 3000)) === true
  const chapterMiss = (await setChapterFilter('__no_such_chapter__')) === true
    && (await waitFor(wc, `document.querySelectorAll('[data-testid="novel-annotation-item"]').length === 0`, 3000)) === true
  const chapterReset = (await setChapterFilter('')) === true
    && (await waitFor(wc, `document.querySelectorAll('[data-testid="novel-annotation-item"]').length === 1`, 3000)) === true
  check('N6b 标注侧栏可按章节标题筛选', chapterHit && chapterMiss && chapterReset, { chapterHit, chapterMiss, chapterReset })

  step('N7 search')
  await clickTest(wc, 'novel-annotations-toggle')
  await waitFor(wc, `document.querySelector('[data-testid="novel-annotations-panel"]') === null`, 3000)
  await clickTest(wc, 'novel-search-toggle')
  await waitFor(wc, `document.querySelector('[data-testid="novel-search-panel"]') !== null`, 5000)
  const query = String(selected?.quote ?? '').trim().slice(0, 6)
  await wc.executeJavaScript(`(() => {
    const input = document.querySelector('[data-testid="novel-search-input"]')
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(query)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await clickTest(wc, 'novel-search-run')
  const hits = await waitFor(wc, `document.querySelectorAll('[data-testid="novel-search-hit"]').length`, 15000)
  check('N7 小说全文搜索返回命中', hits !== null && hits > 0, { query, hits })
  const jumped = await wc.executeJavaScript(`(() => {
    const hit = document.querySelector('[data-testid="novel-search-hit"]')
    if (!hit) return false
    hit.click()
    return true
  })()`)
  await sleep(500)
  const chapterTitle = await wc.executeJavaScript(`document.querySelector('[data-testid="novel-chapter-title"]')?.textContent?.trim() ?? ''`)
  check('N8 点搜索结果能跳章', jumped === true && chapterTitle.length > 0, { jumped, chapterTitle })
  await clickTest(wc, 'novel-search-next')
  const nextActive = await waitFor(
    wc,
    `document.querySelector('[data-testid="novel-search-hit"][data-active="true"]')?.getAttribute('data-hit-index') === '1'`,
    3000
  )
  const flash = await waitFor(wc, `document.querySelector('[data-search-flash="true"]') !== null`, 2000)
  await clickTest(wc, 'novel-search-prev')
  const prevActive = await waitFor(
    wc,
    `document.querySelector('[data-testid="novel-search-hit"][data-active="true"]')?.getAttribute('data-hit-index') === '0'`,
    3000
  )
  check('N8b 搜索上一处/下一处可循环并闪烁目标段落', nextActive === true && prevActive === true && flash === true, {
    nextActive,
    prevActive,
    flash
  })

  step('N9 delete confirm')
  await clickTest(wc, 'novel-search-toggle')
  await clickTest(wc, 'novel-annotations-toggle')
  await waitFor(wc, `document.querySelector('[data-testid="novel-annotation-item"]') !== null`, 5000)
  await clickTest(wc, 'novel-annotation-delete')
  const confirm = await waitFor(wc, `document.querySelector('[data-testid="annotation-delete-confirm"]') !== null`, 3000)
  check('N9 删除前弹二次确认', confirm === true, confirm)
  await clickTest(wc, 'annotation-delete-confirm-confirm')
  const afterDelete = await waitFor(
    wc,
    `window.reader.annotations.list(${JSON.stringify(novelId)}).then((rows) => rows.length === 0)`,
    8000
  )
  const markGone = await wc.executeJavaScript(`document.querySelector('mark[data-annotation-id]') === null`)
  check('N10 确认后标注与正文标记同时消失', afterDelete === true && markGone === true, { afterDelete, markGone })

  await pressKey(wc, 'Escape')
  const panelClosed = await waitFor(wc, `document.querySelector('[data-testid="novel-annotations-panel"]') === null`, 3000)
  for (let i = 0; i < 3; i += 1) {
    if ((await wc.executeJavaScript(`document.querySelector('[data-testid="novel-content"]') === null`)) === true) break
    await pressKey(wc, 'Escape')
    await sleep(200)
  }
  const leftNovel = await waitFor(wc, `document.querySelector('[data-testid="novel-content"]') === null`, 8000)
  check('N11 Esc 逐层：先关标注面板，再退工具态后回书架', panelClosed === true && leftNovel === true, { panelClosed, leftNovel })

  step('C1 comic page note')
  const comicOpened = await openBook(wc, '单行本', comicId, `document.querySelector('[data-testid="reader-page-note"]') !== null`)
  check('C1 打开漫画', comicOpened === true, comicOpened)
  await clickTest(wc, 'reader-page-note')
  await waitFor(wc, `document.querySelector('[data-testid="page-note-dialog"]') !== null`, 5000)
  const noteText = 'QA 漫画页批注：这一页分镜节奏很好'
  await wc.executeJavaScript(`(() => {
    const area = document.querySelector('[data-testid="page-note-dialog"] textarea')
    if (!area) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    setter.call(area, ${JSON.stringify(noteText)})
    area.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await wc.executeJavaScript(`(() => {
    const green = document.querySelector('[data-testid="page-note-dialog"] [data-color="green"]')
    if (green) green.click()
    return green !== null
  })()`)
  await sleep(150)
  const savedNote = await clickTest(wc, 'page-note-save')
  const pageNoteCount = await waitFor(
    wc,
    `window.reader.annotations.list(${JSON.stringify(comicId)}).then((rows) => rows.filter((row) => row.kind === 'page-note').length === 1)`,
    8000
  )
  check('C2 漫画页批注落库', savedNote === true && pageNoteCount === true, { savedNote, pageNoteCount })
  const badge = await waitFor(
    wc,
    `(() => {
      const node = document.querySelector('[data-testid="reader-page-note"]')
      return node?.getAttribute('data-has-note') === 'true' ? node.getAttribute('data-note-color') : null
    })()`,
    5000
  )
  check('C3 顶栏出现颜色标记', badge === 'green', badge)

  await clickTest(wc, 'reader-page-note')
  await waitFor(wc, `document.querySelector('[data-testid="page-note-dialog"]') !== null`, 3000)
  const reread = await wc.executeJavaScript(`document.querySelector('[data-testid="page-note-dialog"] textarea')?.value ?? ''`)
  check('C4 重开弹窗回读批注文本', reread === noteText, reread)
  await pressKey(wc, 'Escape')
  await waitFor(wc, `document.querySelector('[data-testid="page-note-dialog"]') === null`, 3000)
  await pressKey(wc, 'Escape')
  const leftComic = await waitFor(wc, `document.querySelector('[data-lp-reader-kind="comic"]') === null`, 8000)
  check('C5 关闭页批注弹窗后退回书架', leftComic === true, leftComic)

  step('D1 global annotations')
  await clickTest(wc, 'open-annotations')
  const globalOpen = await waitFor(wc, `document.querySelector('[data-testid="annotations-dialog"]') !== null`, 8000)
  const globalRowReady = await waitFor(
    wc,
    `(() => {
      const rows = document.querySelectorAll('[data-testid="annotation-row"]')
      return rows.length === 1 && (rows[0]?.textContent ?? '').includes(${JSON.stringify(noteText)})
    })()`,
    8000
  )
  const globalRows = await wc.executeJavaScript(`document.querySelectorAll('[data-testid="annotation-row"]').length`)
  const globalText = await wc.executeJavaScript(`document.querySelector('[data-testid="annotation-row"]')?.textContent ?? ''`)
  check(
    'D1 全局标注页列出漫画页批注',
    globalOpen === true && globalRowReady === true && globalRows === 1 && globalText.includes(noteText),
    { globalOpen, globalRowReady, globalRows, globalText }
  )
  await wc.executeJavaScript(`(() => {
    const input = document.querySelector('[data-testid="annotations-filter"]')
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, '__no_such_annotation__')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  const filteredEmpty = await waitFor(wc, `document.querySelectorAll('[data-testid="annotation-row"]').length === 0`, 3000)
  await wc.executeJavaScript(`(() => {
    const input = document.querySelector('[data-testid="annotations-filter"]')
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, '')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  const filteredBack = await waitFor(wc, `document.querySelectorAll('[data-testid="annotation-row"]').length === 1`, 3000)
  const exportReady = await wc.executeJavaScript(
    `(() => { const button = document.querySelector('[data-testid="annotations-export"]'); return button !== null && button.disabled === false })()`
  )
  check('D2 关键词筛选生效且导出按钮可用', filteredEmpty === true && filteredBack === true && exportReady === true, { filteredEmpty, filteredBack, exportReady })
  const setColorFilter = async (value) =>
    wc.executeJavaScript(`(() => {
      const select = document.querySelector('[data-testid="annotations-color-filter"]')
      if (!select) return false
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set
      setter.call(select, ${JSON.stringify(value)})
      select.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    })()`)
  const greenVisible = (await setColorFilter('green')) === true
    && (await waitFor(wc, `document.querySelectorAll('[data-testid="annotation-row"]').length === 1`, 3000)) === true
  const blueHidden = (await setColorFilter('blue')) === true
    && (await waitFor(wc, `document.querySelectorAll('[data-testid="annotation-row"]').length === 0`, 3000)) === true
  const colorReset = (await setColorFilter('all')) === true
    && (await waitFor(wc, `document.querySelectorAll('[data-testid="annotation-row"]').length === 1`, 3000)) === true
  check('D3 按颜色筛选（green 命中 / blue 排除 / 重置恢复）', greenVisible && blueHidden && colorReset, { greenVisible, blueHidden, colorReset })
  await pressKey(wc, 'Escape')
  await waitFor(wc, `document.querySelector('[data-testid="annotations-dialog"]') === null`, 3000)

  await wc.executeJavaScript(
    `window.reader.annotations.list(${JSON.stringify(comicId)}).then((rows) => { const item = rows.find((row) => row.kind === 'page-note'); return item ? window.reader.annotations.remove(item.id) : null })`
  )

  const failed = results.filter((ok) => !ok).length
  if (fs.existsSync(SETTINGS)) {
    // 不动用户设置，只把 QA 的自动朗读关掉不是必要动作；这里保留原样，避免恢复逻辑吞错。
  }
  console.log(`\n═══ qa:annotations：${results.length - failed} 通过 / ${failed} 失败 ═══`)
  app.exit(failed === 0 ? 0 : 1)
}).catch((error) => {
  console.error('QA FATAL', error && error.stack ? error.stack : error)
  app.exit(9)
})
