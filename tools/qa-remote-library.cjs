// 远程书库不落库阅读：真 Electron + mock OPDS / Komga / Kavita。
//
// 覆盖：
//   A LANraragi：URL 归一化 + ?key= 提取 + Bearer 认证
//   B Suwayomi：/api/opds/v1.2 归一化
//   C 在线阅读：缓存整本、不写书库、页源可读
//   D Komga 进度回写：PATCH 请求体页码正确
//   E Kavita 进度回写：POST 请求体 chapter / volume / series 正确
//   F 断网降级：服务停掉后缓存仍可打开
//   G UI：网络书库弹窗 → 目录 → 在线阅读 → ReaderView
//
// 运行：npm run qa:remote-library
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const BASE_DATA = path.join(REPO, '.tmp', 'qa6-data')
const QA_DATA = path.join(REPO, '.tmp', 'qa-remote-data')
const QA_USERDATA = path.join(REPO, '.tmp', 'qa-remote-userdata')
const MANIFEST = path.join(REPO, '.tmp', 'qa6-manifest.json')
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

for (const required of [BASE_DATA, MANIFEST, path.join(REPO, 'apps/desktop/out/main/index.js')]) {
  if (!fs.existsSync(required)) {
    console.error(`[qa-remote-library] 缺少 ${required}：请先 npm run build && npm run qa6:prepare`)
    app.exit(2)
  }
}

try {
  fs.rmSync(QA_DATA, { recursive: true, force: true })
  fs.cpSync(BASE_DATA, QA_DATA, { recursive: true })
  fs.rmSync(path.join(QA_DATA, 'remote-books.json'), { force: true })
  fs.rmSync(path.join(QA_DATA, 'catalogs.json'), { force: true })
  fs.rmSync(path.join(QA_DATA, 'downloads.json'), { force: true })
  fs.rmSync(path.join(QA_DATA, 'cache'), { recursive: true, force: true })
  fs.rmSync(QA_USERDATA, { recursive: true, force: true })
} catch {
  /* 让路 */
}
fs.mkdirSync(QA_USERDATA, { recursive: true })
app.setPath('userData', QA_USERDATA)
process.env.LUMENPRISM_DATA_DIR = QA_DATA
require(path.join(REPO, 'apps/desktop/out/main/index.js'))

/* ───────── mock 服务 ───────── */

const LAN_KEY = 'qa-lan-key'
const CBZ = fs.readFileSync(path.join(REPO, '.tmp/qa6-src/少年漫/作品A/001.cbz'))
const TXT = Buffer.from(`第一章 远程小说\n${'这是远程 TXT 的内容。'.repeat(120)}\n`, 'utf8')
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJNlE6JXwAAAABJRU5ErkJggg==',
  'base64'
)
let baseUrl = ''
const progressRequests = []
const lanAuth = []

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function atomFeed({ id, title, entries }) {
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${xmlEscape(id)}</id>
  <title>${xmlEscape(title)}</title>
  <updated>2026-12-03T00:00:00Z</updated>
  ${entries.join('\n')}
</feed>`
}

function navXml(title, href) {
  return `<entry>
    <title>${xmlEscape(title)}</title>
    <id>urn:qa:nav:${xmlEscape(title)}</id>
    <updated>2026-12-03T00:00:00Z</updated>
    <link rel="subsection" type="application/atom+xml" href="${xmlEscape(href)}"/>
  </entry>`
}

function bookXml(title, href, type = 'application/vnd.comicbook+zip', id = `urn:qa:book:${title}`) {
  return `<entry>
    <title>${xmlEscape(title)}</title>
    <id>${xmlEscape(id)}</id>
    <updated>2026-12-03T00:00:00Z</updated>
    <author><name>QA 作者</name></author>
    <summary>远程书库 QA 书目。</summary>
    <link rel="http://opds-spec.org/acquisition" type="${type}" href="${xmlEscape(href)}"/>
    <link rel="http://opds-spec.org/image/thumbnail" type="image/png" href="${baseUrl}/cover.png"/>
  </entry>`
}

function json(res, status, value) {
  const body = Buffer.from(JSON.stringify(value), 'utf8')
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length })
  res.end(body)
}

function sendBuffer(req, res, buffer, type) {
  const range = req.headers.range
  if (typeof range === 'string') {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range)
    if (match !== null) {
      const start = Number(match[1])
      const end = match[2] === '' ? buffer.length - 1 : Math.min(Number(match[2]), buffer.length - 1)
      if (start > end || start >= buffer.length) {
        res.writeHead(416, { 'Content-Range': `bytes */${buffer.length}` })
        res.end()
        return
      }
      const slice = buffer.subarray(start, end + 1)
      res.writeHead(206, {
        'Content-Type': type,
        'Content-Length': slice.length,
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${buffer.length}`
      })
      res.end(slice)
      return
    }
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': buffer.length, 'Accept-Ranges': 'bytes' })
  res.end(buffer)
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
  })
}

async function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const pathname = url.pathname
    void (async () => {
      try {
        if (pathname === '/lanraragi/api/opds' || pathname === '/lanraragi/api/opds/series' || pathname === '/lanraragi/files/test.cbz') {
          const auth = req.headers.authorization ?? ''
          lanAuth.push({ path: pathname, auth })
          if (auth !== `Bearer ${LAN_KEY}`) {
            res.writeHead(401)
            res.end('unauthorized')
            return
          }
          if (pathname === '/lanraragi/api/opds') {
            res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' })
            res.end(
              atomFeed({
                id: 'urn:qa:lan:root',
                title: 'LANraragi QA',
                entries: [navXml('LAN 系列', `${baseUrl}/lanraragi/api/opds/series`)]
              })
            )
            return
          }
          if (pathname === '/lanraragi/api/opds/series') {
            res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' })
            res.end(
              atomFeed({
                id: 'urn:qa:lan:series',
                title: 'LAN 系列',
                entries: [bookXml('LANraragi 书', `${baseUrl}/lanraragi/files/test.cbz`, undefined, 'urn:qa:lan:book')]
              })
            )
            return
          }
          sendBuffer(req, res, CBZ, 'application/vnd.comicbook+zip')
          return
        }

        if (pathname === '/suwayomi/api/opds/v1.2') {
          res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' })
          res.end(
            atomFeed({
              id: 'urn:qa:suwayomi',
              title: 'Suwayomi QA',
              entries: [bookXml('Suwayomi 书', `${baseUrl}/remote-files/test.txt`, 'text/plain', 'urn:qa:suwayomi:book')]
            })
          )
          return
        }

        if (pathname === '/remote-files/test.txt') {
          sendBuffer(req, res, TXT, 'text/plain; charset=utf-8')
          return
        }

        if (pathname === '/cover.png') {
          res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': PNG.length })
          res.end(PNG)
          return
        }

        if (pathname === '/komga/api/v1/libraries') {
          json(res, 200, [{ id: 'lib1', name: 'Komga 漫画库' }])
          return
        }
        if (pathname === '/komga/api/v1/series') {
          json(res, 200, { content: [{ id: 's1', name: 'Komga 系列', metadata: { title: 'Komga 系列' } }], totalPages: 1 })
          return
        }
        if (pathname === '/komga/api/v1/series/s1/books') {
          json(res, 200, {
            content: [
              {
                id: 'b1',
                name: 'komga-book.cbz',
                sizeBytes: CBZ.length,
                media: { mediaType: 'application/vnd.comicbook+zip' },
                metadata: { title: 'Komga 书一', writer: 'Komga 作者' }
              }
            ],
            totalPages: 1
          })
          return
        }
        if (pathname === '/komga/api/v1/books/b1/file') {
          sendBuffer(req, res, CBZ, 'application/vnd.comicbook+zip')
          return
        }
        if (pathname === '/komga/api/v1/books/b1/read-progress') {
          const body = await readBody(req)
          progressRequests.push({ provider: 'komga', method: req.method, path: pathname, body: JSON.parse(body || '{}') })
          res.writeHead(204)
          res.end()
          return
        }

        if (pathname === '/kavita/api/Library') {
          json(res, 200, [{ id: 1, name: 'Kavita 库' }])
          return
        }
        if (pathname === '/kavita/api/Series') {
          json(res, 200, [{ id: 10, name: 'Kavita 系列', localizedName: 'Kavita 系列' }])
          return
        }
        if (pathname === '/kavita/api/Series/volumes') {
          json(res, 200, [
            {
              id: 1,
              name: '卷 1',
              chapters: [{ id: 100, title: 'Kavita 章一', number: '1', files: [{ filePath: 'a.cbz', bytes: CBZ.length }] }]
            }
          ])
          return
        }
        if (pathname === '/kavita/api/Download/chapter') {
          sendBuffer(req, res, CBZ, 'application/vnd.comicbook+zip')
          return
        }
        if (pathname === '/kavita/api/Reader/progress') {
          const body = await readBody(req)
          progressRequests.push({ provider: 'kavita', method: req.method, path: pathname, body: JSON.parse(body || '{}') })
          json(res, 200, {})
          return
        }

        res.writeHead(404)
        res.end('not found')
      } catch (error) {
        res.writeHead(500)
        res.end(String(error))
      }
    })()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${server.address().port}`
  return server
}

/* ───────── 断言辅助 ───────── */

const js = (wc, expression) => wc.executeJavaScript(expression)

async function waitFor(wc, expression, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await js(wc, expression).catch(() => null)
    if (value) return value
    await sleep(120)
  }
  return null
}

async function evalJson(wc, expression) {
  const raw = await js(wc, expression)
  return JSON.parse(raw)
}

async function addCatalog(wc, input) {
  return evalJson(wc, `window.reader.catalogs.add(${JSON.stringify(input)}).then((v) => JSON.stringify(v))`)
}

async function browse(wc, id, url) {
  return evalJson(
    wc,
    `window.reader.catalogs.browse(${JSON.stringify(id)}, ${JSON.stringify(url)}).then((v) => JSON.stringify(v))`
  )
}

async function prepare(wc, request) {
  return evalJson(
    wc,
    `window.reader.catalogs.prepareRead(${JSON.stringify(request)}).then((v) => JSON.stringify(v))`
  )
}

async function cached(wc) {
  return evalJson(wc, 'window.reader.catalogs.cached().then((v) => JSON.stringify(v))')
}

async function listBooks(wc) {
  return evalJson(wc, 'window.reader.library.list().then((v) => JSON.stringify(v))')
}

async function waitProgress(predicate, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const found = progressRequests.find(predicate)
    if (found !== undefined) return found
    await sleep(100)
  }
  return null
}

app.whenReady().then(async () => {
  const server = await startServer()
  let win = null
  while (win === null) {
    win = BrowserWindow.getAllWindows()[0] ?? null
    if (win === null) await sleep(300)
  }
  const wc = win.webContents
  wc.setBackgroundThrottling(false)
  win.show()
  win.setSize(1280, 800)
  await sleep(700)
  await waitFor(wc, 'window.reader && window.reader.catalogs !== undefined', 15000)

  try {
    const initialBooks = await listBooks(wc)
    const initialCount = initialBooks.length

    step('A LANraragi')
    const lan = await addCatalog(wc, {
      kind: 'lanraragi',
      label: 'LANraragi QA',
      url: `${baseUrl}/lanraragi?key=${LAN_KEY}`
    })
    check('A1 URL 归一化到 /api/opds 且不含 key', lan.url === `${baseUrl}/lanraragi/api/opds` && !lan.url.includes(LAN_KEY), lan.url)
    const lanRoot = await browse(wc, lan.id)
    check('A2 LANraragi 根目录可浏览', lanRoot.feed.entries.some((entry) => entry.title === 'LAN 系列'))
    check(
      'A3 LANraragi 使用 Bearer key',
      lanAuth.some((row) => row.path === '/lanraragi/api/opds' && row.auth === `Bearer ${LAN_KEY}`),
      lanAuth
    )
    const lanSeries = await browse(wc, lan.id, `${baseUrl}/lanraragi/api/opds/series`)
    const lanEntry = lanSeries.feed.entries.find((entry) => entry.title === 'LANraragi 书')
    check('A4 LANraragi 书目条目可下载', lanEntry !== undefined && lanEntry.formats[0]?.href.endsWith('/test.cbz'))

    step('B Suwayomi')
    const su = await addCatalog(wc, { kind: 'suwayomi', label: 'Suwayomi QA', url: `${baseUrl}/suwayomi` })
    check('B1 Suwayomi URL 归一化到 /api/opds/v1.2', su.url === `${baseUrl}/suwayomi/api/opds/v1.2`, su.url)
    const suPage = await browse(wc, su.id)
    check('B2 Suwayomi 书目可浏览', suPage.feed.entries.some((entry) => entry.title === 'Suwayomi 书'))

    step('C 在线阅读不落库')
    const remote = await prepare(wc, {
      catalogId: lan.id,
      entryId: 'urn:qa:lan:book',
      title: 'LANraragi 书',
      url: `${baseUrl}/lanraragi/files/test.cbz`,
      extension: 'cbz',
      author: 'QA 作者',
      summary: '远程阅读测试',
      coverUrl: `${baseUrl}/cover.png`
    })
    check('C1 首次阅读走下载缓存', remote.cached === false && remote.book.id.startsWith('remote-'), remote.book.id)
    const libraryBook = await evalJson(wc, `window.reader.library.get(${JSON.stringify(remote.book.id)}).then((v) => JSON.stringify(v))`)
    const afterReadBooks = await listBooks(wc)
    check(
      'C2 远程书不写书库',
      libraryBook === null && afterReadBooks.length === initialCount && !afterReadBooks.some((book) => book.id === remote.book.id),
      { libraryBook, before: initialCount, after: afterReadBooks.length }
    )
    const openResult = await evalJson(
      wc,
      `window.reader.pages.open(${JSON.stringify(remote.book.id)}).then((v) => JSON.stringify(v))`
    )
    check('C3 远程 CBZ 页源可打开', openResult.pageCount > 0 && openResult.format === 'cbz', openResult)
    const pageBytes = await js(wc, `window.reader.pages.getPage(${JSON.stringify(remote.book.id)}, 0).then((p) => p.data.byteLength)`)
    check('C4 能读到远程缓存页面', typeof pageBytes === 'number' && pageBytes > 0, pageBytes)
    const cachedAfter = await cached(wc)
    check('C5 已缓存列表包含远程书', cachedAfter.some((item) => item.book.id === remote.book.id), cachedAfter.map((item) => item.book.title))
    const cachedFile = path.join(QA_DATA, 'cache', 'remote', 'remote-books', `${remote.book.id}.cbz`)
    check('C6 缓存文件落盘', fs.existsSync(cachedFile) && fs.statSync(cachedFile).size > 0, cachedFile)

    const novelRemote = await prepare(wc, {
      catalogId: su.id,
      entryId: 'urn:qa:suwayomi:book',
      title: 'Suwayomi 书',
      url: `${baseUrl}/remote-files/test.txt`,
      extension: 'txt',
      author: null,
      summary: null,
      coverUrl: null
    })
    check('C7 TXT 远程书按小说打开', novelRemote.book.kind === 'novel' && novelRemote.book.format === 'txt', novelRemote.book)
    const novelOpen = await evalJson(
      wc,
      `window.reader.novel.open(${JSON.stringify(novelRemote.book.id)}).then((v) => JSON.stringify(v))`
    )
    const novelChapter = await evalJson(
      wc,
      `window.reader.novel.chapter(${JSON.stringify(novelRemote.book.id)}, 0).then((v) => JSON.stringify(v))`
    )
    check(
      'C8 远程 TXT 章节可读',
      novelOpen.chapters.length > 0 && Array.isArray(novelChapter.blocks) && novelChapter.blocks.length > 0,
      { chapters: novelOpen.chapters.length, blocks: novelChapter.blocks.length }
    )

    step('D Komga 进度回写')
    const komga = await addCatalog(wc, { kind: 'komga', label: 'Komga QA', url: `${baseUrl}/komga` })
    const komgaRoot = await browse(wc, komga.id)
    check('D1 Komga 库可浏览', komgaRoot.feed.entries.some((entry) => entry.title === 'Komga 漫画库'))
    const komgaBooks = await browse(wc, komga.id, `${baseUrl}/komga/api/v1/series/s1/books?page=0&size=50`)
    check('D2 Komga 书条目 id 可用于进度', komgaBooks.feed.entries.some((entry) => entry.id === 'komga:book:b1'))
    const komgaBook = await prepare(wc, {
      catalogId: komga.id,
      entryId: 'komga:book:b1',
      title: 'Komga 书一',
      url: `${baseUrl}/komga/api/v1/books/b1/file`,
      extension: 'cbz',
      author: null,
      summary: null,
      coverUrl: null
    })
    const komgaOpen = await evalJson(
      wc,
      `window.reader.pages.open(${JSON.stringify(komgaBook.book.id)}).then((v) => JSON.stringify(v))`
    )
    check('D3 Komga 缓存书可打开', komgaOpen.pageCount > 0, komgaOpen)
    await js(
      wc,
      `window.reader.library.saveProgress(${JSON.stringify(komgaBook.book.id)}, { permille: 500, pageIndex: 1, charOffset: 0 })`
    )
    const komgaReq = await waitProgress((row) => row.provider === 'komga')
    check(
      'D4 Komga PATCH read-progress 页码 1-based',
      komgaReq !== null && komgaReq.method === 'PATCH' && komgaReq.body.page === 2 && komgaReq.body.completed === false,
      komgaReq
    )

    step('E Kavita 进度回写')
    const kavita = await addCatalog(wc, { kind: 'kavita', label: 'Kavita QA', url: `${baseUrl}/kavita` })
    const kavitaRoot = await browse(wc, kavita.id)
    check('E1 Kavita 库可浏览', kavitaRoot.feed.entries.some((entry) => entry.title === 'Kavita 库'))
    const kavitaVolumes = await browse(wc, kavita.id, `${baseUrl}/kavita/api/Series/volumes?seriesId=10`)
    const kavitaEntry = kavitaVolumes.feed.entries.find((entry) => entry.title === 'Kavita 章一')
    check(
      'E2 Kavita 章节 id 带 volume / series',
      kavitaEntry !== undefined && kavitaEntry.id === 'kavita:chapter:100:1:10',
      kavitaEntry?.id
    )
    const kavitaBook = await prepare(wc, {
      catalogId: kavita.id,
      entryId: 'kavita:chapter:100:1:10',
      title: 'Kavita 章一',
      url: `${baseUrl}/kavita/api/Download/chapter?chapterId=100`,
      extension: 'cbz',
      author: null,
      summary: null,
      coverUrl: null
    })
    const kavitaOpen = await evalJson(
      wc,
      `window.reader.pages.open(${JSON.stringify(kavitaBook.book.id)}).then((v) => JSON.stringify(v))`
    )
    check('E3 Kavita 缓存书可打开', kavitaOpen.pageCount > 0, kavitaOpen)
    await js(
      wc,
      `window.reader.library.saveProgress(${JSON.stringify(kavitaBook.book.id)}, { permille: 250, pageIndex: 0, charOffset: 0 })`
    )
    const kavitaReq = await waitProgress((row) => row.provider === 'kavita')
    check(
      'E4 Kavita POST progress 请求体完整',
      kavitaReq !== null &&
        kavitaReq.method === 'POST' &&
        kavitaReq.body.chapterId === 100 &&
        kavitaReq.body.volumeId === 1 &&
        kavitaReq.body.seriesId === 10 &&
        kavitaReq.body.pageNum === 1,
      kavitaReq
    )

    step('F UI 在线阅读')
    // 服务还在：从侧栏进入网络书库，浏览到 LAN 系列，确认「在线阅读」按钮存在。
    await js(wc, `document.querySelector('[data-testid="catalog-open"]').click(); true`)
    const dialog = await waitFor(wc, `document.querySelector('[data-testid="catalog-dialog"]') !== null`)
    check('F1 网络书库弹窗可打开', dialog !== null)
    await js(wc, `document.querySelector('[data-testid="catalog-add-toggle"]').click(); true`)
    const kindCount = await waitFor(
      wc,
      `document.querySelectorAll('[data-testid^="catalog-kind-"]').length === 5 ? 5 : 0`
    )
    const hasNewKinds = await js(
      wc,
      `document.querySelector('[data-testid="catalog-kind-lanraragi"]') !== null &&
       document.querySelector('[data-testid="catalog-kind-suwayomi"]') !== null`
    )
    check('F1a 类型选择包含 5 种目录', kindCount === 5 && hasNewKinds === true)
    await js(wc, `document.querySelector('[data-testid="catalog-add-toggle"]').click(); true`)
    const clickedCatalog = await js(
      wc,
      `(() => {
        const item = [...document.querySelectorAll('[data-testid="catalog-item"]')].find((el) => el.getAttribute('data-label') === 'LANraragi QA');
        if (!item) return false;
        const button = item.querySelector('button');
        if (!button) return false;
        button.click();
        return true;
      })()`
    )
    check('F2 能选中 LANraragi 书库', clickedCatalog === true)
    const rootLoaded = await waitFor(
      wc,
      `document.querySelector('[data-testid="catalog-entry"][data-title="LAN 系列"]') !== null`
    )
    check('F3a LAN 根目录加载完成', rootLoaded !== null)
    const navOpened = await js(
      wc,
      `(() => {
        const entry = [...document.querySelectorAll('[data-testid="catalog-entry"]')].find((el) => el.getAttribute('data-title') === 'LAN 系列');
        if (!entry) return false;
        const button = entry.querySelector('button');
        if (!button) return false;
        button.click();
        return true;
      })()`
    )
    check('F3 能进入 LAN 系列目录', navOpened === true)
    const readButton = await waitFor(wc, `document.querySelector('[data-testid="catalog-read"]') !== null`)
    check('F4 书目卡出现在线阅读按钮', readButton !== null)
    await js(wc, `document.querySelector('[data-testid="catalog-read"]').click(); true`)
    const readVisible = await waitFor(
      wc,
      `document.querySelector('[data-testid="reader-zoom-increase"]') !== null`,
      15000
    )
    check('F5 点击在线阅读进入 ReaderView', readVisible !== null)
    const wentBack = await js(
      wc,
      `(() => {
        const favorite = document.querySelector('[data-testid="reader-favorite"]');
        const back = favorite?.previousElementSibling;
        if (!(back instanceof HTMLElement)) return false;
        back.click();
        return true;
      })()`
    )
    check('F6 阅读器可退回书架', wentBack === true)
    await waitFor(wc, `document.querySelector('[data-testid="catalog-open"]') !== null`, 15000)
    await js(wc, `document.querySelector('[data-testid="catalog-open"]').click(); true`)
    await waitFor(wc, `document.querySelector('[data-testid="catalog-dialog"]') !== null`)
    await js(wc, `document.querySelector('[data-testid="catalog-tab-cached"]').click(); true`)
    const cachedRow = await waitFor(wc, `document.querySelector('[data-testid="cached-book"]') !== null`)
    check('F7 已缓存页签能看到远程书', cachedRow !== null)
    await js(wc, `document.querySelector('[data-testid="cached-open"]').click(); true`)
    const readerVisible = await waitFor(
      wc,
      `document.querySelector('[data-testid="reader-zoom-increase"]') !== null`,
      15000
    )
    check('F8 从缓存页签打开进入 ReaderView', readerVisible !== null)

    step('G 断网降级')
    await new Promise((resolve) => {
      server.close(resolve)
      server.closeAllConnections?.()
    })
    const offlineCached = await cached(wc)
    check('G1 停服后已缓存列表仍可读', offlineCached.some((item) => item.book.id === remote.book.id))
    const reopened = await evalJson(
      wc,
      `window.reader.catalogs.openCached(${JSON.stringify(remote.book.id)}).then((v) => JSON.stringify(v))`
    )
    check('G2 停服后 openCached 返回 BookItem', reopened.id === remote.book.id && reopened.kind === 'comic', reopened.id)
    const offlineOpen = await evalJson(
      wc,
      `window.reader.pages.open(${JSON.stringify(remote.book.id)}).then((v) => JSON.stringify(v))`
    )
    check('G3 停服后仍能打开缓存页源', offlineOpen.pageCount > 0, offlineOpen)
    const offlineError = await js(
      wc,
      `window.reader.catalogs.prepareRead(${JSON.stringify({
        catalogId: lan.id,
        entryId: 'urn:qa:lan:new-offline',
        title: '离线新书',
        url: `${baseUrl}/lanraragi/files/new.cbz`,
        extension: 'cbz'
      })}).then(() => 'NO_ERROR').catch((error) => 'ERR:' + error.message)`
    )
    check('G4 无缓存且断网时给出可读错误', typeof offlineError === 'string' && offlineError.startsWith('ERR:'), offlineError)

    const finalBooks = await listBooks(wc)
    check('H1 全流程后远程书仍未进书库', finalBooks.length === initialCount, { before: initialCount, after: finalBooks.length })
  } catch (error) {
    console.error('QA ERROR', error && error.stack ? error.stack : error)
    results.push(false)
  }

  const passed = results.filter(Boolean).length
  const failed = results.length - passed
  console.log(`\n═══ qa:remote-library ${passed}/${results.length} 通过，${failed} 失败 ═══`)
  app.exit(failed === 0 ? 0 : 1)
})
