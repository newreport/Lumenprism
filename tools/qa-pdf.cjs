// PDF 导航端到端：真 Electron + 真构建产物 + 真 pdf.js + 真键盘事件（sendInputEvent）。
//
//   A  打开一份带书签目录 / 页标签的 14 页 PDF：目录解析成带层级的行，页标签用印刷页码
//   B  点目录跳页，当前页所在章高亮；Esc 先收面板不退阅读器
//   C  缩略图网格：按需渲染、多列、点缩略图跳页、当前页高亮
//   D  页书签：按钮 / B 键加与移、列表与计数、跨重开持久化（SQLite 真值）、逐条移除
//
// 前置：`npm run build` + `npm run qa6:prepare`（夹具在 .tmp/qa6-data）。
// 运行：`npm run qa:pdf`
// 夹具会被临时写入一份 PDF 并重扫；收尾时走应用的「删书」把它连同进度 / 书签一起清掉，
// settings.json 原样写回。不靠「拷贝数据库文件回去」：应用还握着 WAL，拷回去是半新半旧。
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const QA_DATA = path.join(REPO, '.tmp', 'qa6-data')
const QA_USERDATA = path.join(REPO, '.tmp', 'qa-pdf-userdata')
const MANIFEST = path.join(REPO, '.tmp', 'qa6-manifest.json')
const PDF_REL = ['文档', '目录测试.pdf']
const PDF_TITLE = '目录测试'
const PAGE_COUNT = 14
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (name, ok, detail) => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`)
}

for (const required of [QA_DATA, MANIFEST, path.join(REPO, 'apps/desktop/out/main/index.js')]) {
  if (!fs.existsSync(required)) {
    console.error(`[qa-pdf] 缺少 ${required}：请先 npm run build && npm run qa6:prepare`)
    app.exit(2)
  }
}

/* ───────────────────────── 夹具清理 ───────────────────────── */

const SETTINGS = path.join(QA_DATA, 'settings.json')
const settingsSnapshot = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS) : null

/** 自动阅读保持关（它会影响别的阅读器；PDF 不参与自动阅读） */
function sanitizeSettings() {
  if (!fs.existsSync(SETTINGS)) return
  const settings = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'))
  settings.autoReadEnabled = false
  fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2))
}

/* ───────────────────────── 手工拼 PDF：14 页 + 多级书签目录 + 页标签 ───────────────────────── */

/** PDF 文本串：UTF-16BE + BOM 的十六进制串（中文标题必须这样编码，pdf.js 会正确解出来） */
function pdfText(text) {
  const body = Buffer.from(text, 'utf16le').swap16()
  return `<${Buffer.concat([Buffer.from([0xfe, 0xff]), body]).toString('hex').toUpperCase()}>`
}

// 目录结构（页索引 0 起）。期望扁平化：8 行，深度 0,1,0,1,1,0,0,1
const OUTLINE = [
  { title: '前言', page: 0, children: [{ title: '致谢', page: 1 }] },
  {
    title: '第一章',
    page: 2,
    children: [
      { title: '1.1', page: 3 },
      { title: '1.2', page: 5 }
    ]
  },
  { title: '第二章', page: 7 },
  { title: '附录', page: 12, children: [{ title: '外部链接', page: null }] }
]
// 页标签：0–1 罗马小写；2–5 从 100 起的十进制；6–11 从 1 起；12 起「A-」前缀
const PAGE_LABELS = [
  { start: 0, dict: '<< /S /r >>' },
  { start: 2, dict: '<< /S /D /St 100 >>' },
  { start: 6, dict: '<< /S /D /St 1 >>' },
  { start: 12, dict: '<< /S /D /P (A-) /St 1 >>' }
]

function countItems(items) {
  return items.reduce((sum, item) => sum + 1 + countItems(item.children ?? []), 0)
}

function buildPdf() {
  const objects = []
  const add = (body) => {
    objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'))
    return objects.length
  }
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const contentIds = []
  for (let i = 0; i < PAGE_COUNT; i += 1) {
    const stream =
      `0.95 0.96 1 rg 0 0 595 842 re f\n` +
      `0.36 0.42 0.98 RG 4 w 40 40 515 762 re S\n` +
      `0 0 0 rg BT /F1 32 Tf 90 700 Td (PDF outline test page ${i + 1}) Tj ET\n`
    contentIds.push(add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`))
  }
  const pagesId = PAGE_COUNT * 2 + 2 // 字体 1 + 每页 2 个对象，再 +1
  const pageIds = []
  for (let i = 0; i < PAGE_COUNT; i += 1) {
    pageIds.push(
      add(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] ` +
          `/Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentIds[i]} 0 R >>`
      )
    )
  }
  const kids = pageIds.map((id) => `${id} 0 R`).join(' ')
  const actualPagesId = add(`<< /Type /Pages /Count ${PAGE_COUNT} /Kids [${kids}] >>`)
  if (actualPagesId !== pagesId) throw new Error(`页树对象号算错：${actualPagesId} != ${pagesId}`)

  // 目录对象号：根 + 每项一个，按深度优先顺序预先分配（子项靠 /Parent /First /Last /Prev /Next 互相引用，必须先定号再写）
  const outlineRootId = objects.length + 1
  let nextId = outlineRootId + 1
  const ids = new Map()
  const assign = (items) => {
    for (const item of items) {
      ids.set(item, nextId++)
      assign(item.children ?? [])
    }
  }
  assign(OUTLINE)
  const dest = (item) => (item.page === null ? '' : ` /Dest [${pageIds[item.page]} 0 R /XYZ null null null]`)
  const writeItems = (items, parentId) => {
    items.forEach((item, index) => {
      const children = item.children ?? []
      const prev = index > 0 ? ` /Prev ${ids.get(items[index - 1])} 0 R` : ''
      const next = index < items.length - 1 ? ` /Next ${ids.get(items[index + 1])} 0 R` : ''
      let body = `<< /Title ${pdfText(item.title)} /Parent ${parentId} 0 R${prev}${next}${dest(item)}`
      if (children.length > 0) {
        body += ` /Count ${children.length} /First ${ids.get(children[0])} 0 R /Last ${ids.get(children[children.length - 1])} 0 R`
      }
      add(`${body} >>`)
      writeItems(children, ids.get(item))
    })
  }
  add(
    `<< /Type /Outlines /First ${ids.get(OUTLINE[0])} 0 R /Last ${ids.get(OUTLINE[OUTLINE.length - 1])} 0 R /Count ${OUTLINE.length} >>`
  )
  writeItems(OUTLINE, outlineRootId)
  if (objects.length + 1 !== outlineRootId + 1 + countItems(OUTLINE)) {
    throw new Error(`目录对象号算错：${objects.length + 1} != ${outlineRootId + 1 + countItems(OUTLINE)}`)
  }
  const nums = PAGE_LABELS.map((entry) => `${entry.start} ${entry.dict}`).join(' ')
  const labelsId = add(`<< /Nums [${nums}] >>`)
  const catalogId = add(
    `<< /Type /Catalog /Pages ${pagesId} 0 R /Outlines ${outlineRootId} 0 R /PageLabels ${labelsId} 0 R >>`
  )

  const out = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')]
  const offsets = [0]
  let length = out[0].length
  objects.forEach((body, index) => {
    offsets.push(length)
    const head = Buffer.from(`${index + 1} 0 obj\n`, 'latin1')
    const tail = Buffer.from('\nendobj\n', 'latin1')
    out.push(head, body, tail)
    length += head.length + body.length + tail.length
  })
  const xrefAt = length
  const xref = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n']
  for (const off of offsets.slice(1)) xref.push(`${String(off).padStart(10, '0')} 00000 n \n`)
  xref.push(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`)
  out.push(Buffer.from(xref.join(''), 'latin1'))
  return Buffer.concat(out)
}

/* ───────────────────────── 启动 ───────────────────────── */

// 窗口被别的窗口盖住时 Chromium 会判定「被遮挡」并暂停 requestAnimationFrame：
// 渲染层的落位校正是逐帧做的，不关掉这个判定，真机用例会在「看不见」的状态下假失败。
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
    const v = await wc.executeJavaScript(expression).catch(() => null)
    if (v) return v
    await sleep(100)
  }
  return null
}
const pageOf = (wc) =>
  wc.executeJavaScript(`Number(document.querySelector('[data-lp-reader-kind="comic"]')?.getAttribute('data-lp-reader-page') ?? -1)`)

async function waitPage(wc, target, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs
  let last = -1
  while (Date.now() < deadline) {
    last = await pageOf(wc)
    if (last === target) return true
    await sleep(80)
  }
  console.log(`INFO 等页码到 ${target} 超时，最后停在 ${last}`)
  return false
}

async function pressKey(wc, keyCode) {
  wc.sendInputEvent({ type: 'keyDown', keyCode })
  await sleep(30)
  wc.sendInputEvent({ type: 'keyUp', keyCode })
  await sleep(150)
}

const clickTest = (wc, testId) =>
  wc.executeJavaScript(`(() => { const el = document.querySelector('[data-testid="${testId}"]'); if (!el) return false; el.click(); return true })()`)
const count = (wc, selector) => wc.executeJavaScript(`document.querySelectorAll(${JSON.stringify(selector)}).length`)
const attr = (wc, selector, name) =>
  wc.executeJavaScript(`document.querySelector(${JSON.stringify(selector)})?.getAttribute(${JSON.stringify(name)}) ?? null`)

async function openBookFromShelf(wc, bookId) {
  await wc.executeJavaScript(`(() => {
    const card = [...document.querySelectorAll('[data-testid="folder-card"]')].find((el) => (el.getAttribute('data-dir') || '') === '文档')
    if (card) card.click()
  })()`)
  await waitFor(wc, `document.querySelector('[data-book-card="${bookId}"]') !== null`, 15000)
  const opened = await wc.executeJavaScript(`(() => { const c = document.querySelector('[data-book-card="${bookId}"]'); if (!c) return false; c.click(); return true })()`)
  await waitFor(wc, `document.querySelector('[data-lp-pdf-panel]') !== null && Number(document.querySelector('[data-lp-reader-kind="comic"]')?.getAttribute('data-lp-reader-pages')) === ${PAGE_COUNT} && (document.querySelector('[data-lp-pdf-panel] canvas')?.width ?? 0) > 0`)
  return opened === true
}

app.whenReady().then(async () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
  const pdfPath = path.join(manifest.srcDir, ...PDF_REL)
  fs.mkdirSync(path.dirname(pdfPath), { recursive: true })
  fs.writeFileSync(pdfPath, buildPdf())
  sanitizeSettings()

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

  /* ---------- 重扫拿 id；上一轮没清干净的残留先走「删书」带走，再放一份干净的 ---------- */
  const findId = () =>
    wc
      .executeJavaScript(
        `window.reader.library.rescanAll().then(() => window.reader.library.list()).then((list) => { const b = list.find((x) => x.title === ${JSON.stringify(PDF_TITLE)}); return b ? b.id : null })`
      )
      .catch((error) => `error:${error.message}`)
  const firstId = await findId()
  check('A0 重扫后书库里有这份 PDF', typeof firstId === 'string' && !firstId.startsWith('error:'), firstId)
  if (typeof firstId !== 'string' || firstId.startsWith('error:')) {
    app.exit(1)
    return
  }
  // 应用层的「删书」：磁盘文件 + 书库条目 + 进度 + 书签一次带走
  await wc.executeJavaScript(`window.reader.library.deleteBook(${JSON.stringify(firstId)}).catch(() => null)`)
  fs.writeFileSync(pdfPath, buildPdf())
  const scanned = await findId()
  check('A0b 清理残留后重扫，书 id 稳定（按路径哈希）', scanned === firstId, { firstId, scanned })
  const bookId = firstId
  const startList = await wc.executeJavaScript(`window.reader.bookmarks.list(${JSON.stringify(bookId)}).then((l) => l.length)`)
  check('A0c 起点是干净的书签表', startList === 0, startList)

  check('A1 打开 PDF（14 页、首页已出图）', (await openBookFromShelf(wc, bookId)) === true)

  /* ---------- A 目录 ---------- */
  await clickTest(wc, 'pdf-panel-toggle-outline')
  const panelOpen = await waitFor(wc, `document.querySelector('[data-testid="pdf-panel"]')?.getAttribute('data-tab') === 'outline'`)
  check('A2 顶栏「目录」打开侧栏', panelOpen === true)
  const rowsOk = await waitFor(wc, `(() => {
    const rows = [...document.querySelectorAll('[data-testid="pdf-outline-item"]')]
    return rows.length === 8 ? true : false
  })()`, 15000)
  check('A3 目录解析出 8 行', rowsOk === true, await count(wc, '[data-testid="pdf-outline-item"]'))
  const rows = await wc.executeJavaScript(`JSON.stringify([...document.querySelectorAll('[data-testid="pdf-outline-item"]')].map((r) => [r.getAttribute('data-depth'), r.getAttribute('data-page'), r.textContent.trim().replace(/\\s+/g, ' ')]))`)
  const parsed = JSON.parse(rows)
  check('A4 层级缩进正确', parsed.map((r) => r[0]).join(',') === '0,1,0,1,1,0,0,1', parsed.map((r) => r[0]).join(','))
  check('A5 中文标题正确解出', parsed.map((r) => (r[2] || '').split(' ')[0]).join('|') === '前言i|致谢ii|第一章100|1.1101|1.2103|第二章2|附录A-1|外部链接', parsed.map((r) => r[2]).join('|'))
  check('A6 目录行尾用印刷页码（不是索引）', parsed[2]?.[2].endsWith('100') === true && parsed[6]?.[2].endsWith('A-1') === true, [parsed[2]?.[2], parsed[6]?.[2]])
  check('A7 没落页的外链项不可点', (await wc.executeJavaScript(`document.querySelectorAll('[data-testid="pdf-outline-item"]')[7]?.querySelector('button')?.disabled`)) === true)
  // 等首屏落定：打开后不能自己漂到别的页（估算高度 → 真实高度的校正必须收敛）
  await sleep(1200)
  check('A7b 打开后稳稳停在第 0 页（不自己漂页）', (await pageOf(wc)) === 0, await pageOf(wc))
  check('A8 当前在第 0 页：高亮第一行', (await attr(wc, '[data-testid="pdf-outline-item"]', 'data-active')) === 'true')

  await wc.executeJavaScript(`[...document.querySelectorAll('[data-testid="pdf-outline-item"]')].find((r) => r.getAttribute('data-page') === '7').querySelector('button').click()`)
  check('B1 点目录跳到第 7 页（跳过去不会被当成「点了正文左缘」再翻回来）', (await waitPage(wc, 7)) === true)
  await sleep(600)
  check('B1b 落在目标页后不再漂走', (await pageOf(wc)) === 7, await pageOf(wc))
  const activePage = await attr(wc, '[data-testid="pdf-outline-item"][data-active="true"]', 'data-page')
  check('B2 当前页所在的章高亮', activePage === '7', activePage)

  await pressKey(wc, 'Escape')
  const panelGone = await waitFor(wc, `document.querySelector('[data-testid="pdf-panel"]') === null`, 4000)
  const readerStays = await wc.executeJavaScript(`document.querySelector('[data-lp-reader-kind="comic"]') !== null`)
  check('B4 Esc 只收侧栏，不退阅读器', panelGone === true && readerStays === true)
  check('B5 收面板不动页码', (await pageOf(wc)) === 7, await pageOf(wc))

  /* ---------- C 缩略图 ---------- */
  await clickTest(wc, 'pdf-panel-toggle-grid')
  const gridOpen = await waitFor(wc, `document.querySelector('[data-testid="pdf-panel"]')?.getAttribute('data-tab') === 'grid'`)
  check('C1 切到缩略图页签', gridOpen === true)
  const thumbsReady = await waitFor(wc, `document.querySelectorAll('[data-testid="pdf-thumb"][data-status="ready"]').length >= 3`, 20000)
  check('C2 缩略图按需渲染（≥ 3 张已出图）', thumbsReady === true, await count(wc, '[data-testid="pdf-thumb"][data-status="ready"]'))
  const columns = Number(await attr(wc, '[data-testid="pdf-thumb-grid"]', 'data-columns'))
  check('C3 网格多列', Number.isFinite(columns) && columns >= 2, columns)
  const currentThumb = await wc.executeJavaScript(`[...document.querySelectorAll('[data-testid="pdf-thumb"]')].filter((t) => t.getAttribute('data-current') === 'true').map((t) => t.getAttribute('data-page')).join(',')`)
  check('C4 当前页的缩略图高亮', currentThumb === '7', currentThumb)
  // 网格打开时自动把当前页那一行滚进视野，而不是永远从第 1 页开始
  const renderedPages = await wc.executeJavaScript(`[...document.querySelectorAll('[data-testid="pdf-thumb"]')].map((t) => Number(t.getAttribute('data-page'))).sort((a, b) => a - b)`)
  check('C5 网格定位到当前页附近', renderedPages.includes(7), renderedPages)
  const target = renderedPages.find((p) => p !== 7) ?? 9
  await wc.executeJavaScript(`document.querySelector('[data-testid="pdf-thumb"][data-page="${target}"]')?.click()`)
  check(`C6 点缩略图跳到第 ${target} 页`, (await waitPage(wc, target)) === true)

  /* ---------- D 书签 ---------- */
  await clickTest(wc, 'pdf-panel-toggle-bookmarks')
  await waitFor(wc, `document.querySelector('[data-testid="pdf-panel"]')?.getAttribute('data-tab') === 'bookmarks'`)
  check('D1 一开始没有书签', (await waitFor(wc, `document.querySelector('[data-testid="pdf-bookmark-empty"]') !== null`)) === true)
  await clickTest(wc, 'pdf-bookmark-current')
  const marked = await waitFor(wc, `document.querySelector('[data-testid="reader-bookmark-current"]')?.getAttribute('data-bookmarked') === 'true'`)
  check(`D2 按钮给第 ${target} 页加书签`, marked === true)
  check('D3 列表里有这一条', (await count(wc, '[data-testid="pdf-bookmark-item"]')) === 1)
  await pressKey(wc, 'Right')
  const pageAfterRight = await pageOf(wc)
  check('D4 方向键翻页到下一页', pageAfterRight === target + 1, pageAfterRight)
  await sleep(1000)
  const settled = await pageOf(wc)
  check('D4b 跳页落定后页码不再漂走', settled === target + 1, settled)
  const badgeAfterAdd = await waitFor(wc, `document.querySelector('[data-testid="pdf-bookmark-badge"]')?.textContent === '1'`, 3000)
  check('D5 顶栏页签上的书签计数 = 1', badgeAfterAdd === true)
  await pressKey(wc, 'B')
  const two = await waitFor(wc, `document.querySelectorAll('[data-testid="pdf-bookmark-item"]').length === 2`, 4000)
  check(`D6 B 键给第 ${target + 1} 页加书签`, two === true, await count(wc, '[data-testid="pdf-bookmark-item"]'))
  await pressKey(wc, 'B')
  const backToOne = await waitFor(wc, `document.querySelectorAll('[data-testid="pdf-bookmark-item"]').length === 1`, 4000)
  check('D7 再按 B 移除当前页书签', backToOne === true, await count(wc, '[data-testid="pdf-bookmark-item"]'))
  const serverList = await wc.executeJavaScript(`window.reader.bookmarks.list('${bookId}').then((l) => JSON.stringify(l.map((m) => m.pageIndex)))`)
  check(`D8 SQLite 真值：只剩第 ${target} 页那一条`, serverList === JSON.stringify([target]), serverList)

  // 等进度落盘（800ms 节流）后退出再重开：书签必须还在
  const pageBeforeExit = await pageOf(wc)
  await sleep(1400)
  await pressKey(wc, 'Escape')
  await pressKey(wc, 'Escape')
  const exited = await waitFor(wc, `document.querySelector('[data-lp-reader-kind="comic"]') === null`, 5000)
  check('D9 Esc 退回书架', exited === true)
  await openBookFromShelf(wc, bookId)
  // 书签表是打开后异步读的，等它到位再断言
  const reopenedBadge = await waitFor(wc, `document.querySelector('[data-testid="pdf-bookmark-badge"]')?.textContent ?? ''`, 6000)
  check('D10 重开阅读器：书签还在（按书持久化）', reopenedBadge === '1', reopenedBadge)
  await sleep(800)
  const reopenedPage = await pageOf(wc)
  check('D11 重开后落在退出时那一页（打开定位不漂）', reopenedPage === pageBeforeExit, { reopenedPage, pageBeforeExit })
  const serverAfterReopen = await wc.executeJavaScript(`window.reader.bookmarks.list('${bookId}').then((l) => JSON.stringify(l.map((m) => m.pageIndex)))`)
  check('D11b 重开不影响书签表', serverAfterReopen === JSON.stringify([target]), serverAfterReopen)

  await clickTest(wc, 'pdf-panel-toggle-bookmarks')
  await waitFor(wc, `document.querySelector('[data-testid="pdf-bookmark-item"]') !== null`, 8000)
  await clickTest(wc, 'pdf-bookmark-remove')
  const emptied = await waitFor(wc, `document.querySelector('[data-testid="pdf-bookmark-empty"]') !== null`, 4000)
  check('D12 逐条移除后回到空状态', emptied === true)
  const serverEmpty = await wc.executeJavaScript(`window.reader.bookmarks.list('${bookId}').then((l) => l.length)`)
  check('D13 SQLite 真值：已清空', serverEmpty === 0, serverEmpty)

  await pressKey(wc, 'Escape')
  await pressKey(wc, 'Escape')
  await waitFor(wc, `document.querySelector('[data-lp-reader-kind="comic"]') === null`, 5000)

  const failed = results.filter((ok) => !ok).length
  // 收尾：走应用的「删书」把这本书从夹具里删干净（文件 + 书库 + 进度 + 书签）
  // deleteBook 成功时返回 null（与「书不存在」同形），所以不靠返回值判断：
  // 以「书库里找不到这本书、文件也不在磁盘上」为准。
  const cleaned = await wc.executeJavaScript(
    `window.reader.library.deleteBook(${JSON.stringify(bookId)}).then(() => window.reader.library.list()).then((list) => !list.some((x) => x.id === ${JSON.stringify(bookId)})).catch(() => false)`
  )
  const fileGone = !fs.existsSync(pdfPath)
  console.log(`INFO 夹具清理：书库条目${cleaned ? '已清' : '仍在'}，PDF 文件${fileGone ? '已删' : '仍在'}`)
  if (settingsSnapshot !== null) fs.writeFileSync(SETTINGS, settingsSnapshot)
  console.log(`\n═══ qa:pdf：${results.length - failed} 通过 / ${failed} 失败 ═══`)
  app.exit(failed > 0 || !cleaned || !fileGone ? 1 : 0)
})
