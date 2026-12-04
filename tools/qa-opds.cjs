// OPDS / Komga / Kavita 端到端：真 Electron、真 net.fetch、真下载、真扫描入库。
//
// 断言覆盖：
//   A OPDS 1 Atom：导航 / 书目 / OpenSearch / Basic 认证
//   B 下载：.part → 完整文件 → Scanner 入库 → bookId 回填
//   C 暂停 / 恢复（Range 续传）/ 取消清理 / 并发上限 2
//   D Komga 与 Kavita 适配：库 → 系列 → 书 / 章节
//   E 凭据：密码只进 CredentialStore，catalogs.json 不含明文
//   F UI：侧栏入口 → 弹窗 → 浏览 → 下载队列
//
// 运行：npm run qa:opds（内部用 qa-run-electron 启动）
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const QA_DATA = path.join(REPO, '.tmp', 'qa6-data')
const QA_USERDATA = path.join(REPO, '.tmp', 'qa-opds-userdata')
const MANIFEST = path.join(REPO, '.tmp', 'qa6-manifest.json')
const NETWORK_DIR = '网络下载'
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

for (const required of [QA_DATA, MANIFEST, path.join(REPO, 'apps/desktop/out/main/index.js')]) {
  if (!fs.existsSync(required)) {
    console.error(`[qa-opds] 缺少 ${required}：请先 npm run build && npm run qa6:prepare`)
    app.exit(2)
  }
}
const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
const SOURCE_ID = manifest.sourceId
const SOURCE_DIR = manifest.srcDir
const DOWNLOAD_DIR = path.join(SOURCE_DIR, NETWORK_DIR)

/* ───────── 夹具清理：只动 .tmp 下的 QA 数据 ───────── */
try {
  fs.rmSync(path.join(QA_DATA, 'catalogs.json'), { force: true })
  fs.rmSync(path.join(QA_DATA, 'downloads.json'), { force: true })
  fs.rmSync(DOWNLOAD_DIR, { recursive: true, force: true })
} catch {
  /* 让路 */
}
fs.mkdirSync(DOWNLOAD_DIR, { recursive: true })
try {
  fs.rmSync(QA_USERDATA, { recursive: true, force: true })
} catch {
  /* 让路 */
}
fs.mkdirSync(QA_USERDATA, { recursive: true })
app.setPath('userData', QA_USERDATA)
process.env.LUMENPRISM_DATA_DIR = QA_DATA
require(path.join(REPO, 'apps/desktop/out/main/index.js'))

/* ───────── 本地 HTTP 书库 ───────── */
const PASSWORD = 'qa-s3cret-pass'
const USER = 'qa-user'
const basic = `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lE6JXwAAAABJRU5ErkJggg==',
  'base64'
)
const SMALL = Buffer.from(`QA OPDS 下载内容\n${'棱光阅读器 OPDS 测试。'.repeat(400)}`, 'utf8')
const CBZ = fs.readFileSync(path.join(SOURCE_DIR, '少年漫', '作品A', '001.cbz'))
const SLOW = Buffer.alloc(2 * 1024 * 1024, 0x41)
const MEDIUM = Buffer.alloc(512 * 1024, 0x42)

let baseUrl = ''
let opdsCatalogId = ''

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function atomFeed({ id, title, entries, search = false, self = '' }) {
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opds="http://opds-spec.org/2010/catalog">
  <id>${xmlEscape(id)}</id>
  <title>${xmlEscape(title)}</title>
  <updated>2026-12-03T00:00:00Z</updated>
  ${search ? `<link rel="search" type="application/opensearchdescription+xml" href="${baseUrl}/opensearch.xml"/>` : ''}
  ${self.length > 0 ? `<link rel="self" href="${xmlEscape(self)}"/>` : ''}
  ${entries.join('\n')}
</feed>`
}

function navXml(title, href, summary) {
  return `<entry>
    <title>${xmlEscape(title)}</title>
    <id>urn:qa:nav:${xmlEscape(title)}</id>
    <updated>2026-12-03T00:00:00Z</updated>
    <summary>${xmlEscape(summary)}</summary>
    <link rel="subsection" type="application/atom+xml" href="${xmlEscape(href)}"/>
  </entry>`
}

function bookXml(title, href, cover, author = 'QA 作者') {
  return `<entry>
    <title>${xmlEscape(title)}</title>
    <id>urn:qa:book:${xmlEscape(title)}</id>
    <updated>2026-12-03T00:00:00Z</updated>
    <author><name>${xmlEscape(author)}</name></author>
    <summary>这是一本用于 QA 的书。</summary>
    <link rel="http://opds-spec.org/acquisition" type="text/plain" href="${xmlEscape(href)}"/>
    <link rel="http://opds-spec.org/image/thumbnail" type="image/png" href="${xmlEscape(cover)}"/>
  </entry>`
}

function json(res, status, value) {
  const body = Buffer.from(JSON.stringify(value), 'utf8')
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length })
  res.end(body)
}

function png(res) {
  res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': PNG.length })
  res.end(PNG)
}

function sendBuffer(req, res, buffer, slow) {
  const range = req.headers.range
  let start = 0
  let end = buffer.length - 1
  let status = 200
  if (typeof range === 'string') {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range)
    if (match !== null) {
      start = Number(match[1])
      end = match[2] === '' ? buffer.length - 1 : Math.min(Number(match[2]), buffer.length - 1)
      if (start > end || start >= buffer.length) {
        res.writeHead(416, { 'Content-Range': `bytes */${buffer.length}` })
        res.end()
        return
      }
      status = 206
    }
  }
  const slice = buffer.subarray(start, end + 1)
  const headers = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': slice.length,
    'Accept-Ranges': 'bytes'
  }
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${buffer.length}`
  res.writeHead(status, headers)
  if (!slow) {
    res.end(slice)
    return
  }
  const chunk = 32 * 1024
  let offset = 0
  const timer = setInterval(() => {
    if (offset >= slice.length) {
      clearInterval(timer)
      res.end()
      return
    }
    const part = slice.subarray(offset, Math.min(offset + chunk, slice.length))
    offset += part.length
    if (!res.write(part)) {
      res.once('drain', () => undefined)
    }
  }, 35)
  req.on('close', () => clearInterval(timer))
}

async function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const pathname = url.pathname
    try {
      if (pathname === '/opds') {
        const body = atomFeed({
          id: 'urn:qa:root',
          title: 'QA OPDS 根目录',
          search: true,
          entries: [navXml('系列一', `${baseUrl}/opds/series`, 'QA 系列')]
        })
        res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' })
        res.end(body)
        return
      }
      if (pathname === '/opds/series') {
        const body = atomFeed({
          id: 'urn:qa:series',
          title: '系列一',
          entries: [
            bookXml('QA 书', `${baseUrl}/files/book.txt`, `${baseUrl}/cover.png`),
            bookXml('QA 搜索目标', `${baseUrl}/files/search.txt`, `${baseUrl}/cover.png`),
            bookXml('QA 慢书', `${baseUrl}/files/slow.txt`, `${baseUrl}/cover.png`),
            bookXml('QA 并发一', `${baseUrl}/files/c1.txt`, `${baseUrl}/cover.png`),
            bookXml('QA 并发二', `${baseUrl}/files/c2.txt`, `${baseUrl}/cover.png`),
            bookXml('QA 并发三', `${baseUrl}/files/c3.txt`, `${baseUrl}/cover.png`)
          ]
        })
        res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' })
        res.end(body)
        return
      }
      if (pathname === '/opds/search') {
        const query = url.searchParams.get('q') ?? ''
        const entries =
          query.includes('目标')
            ? [bookXml('QA 搜索目标', `${baseUrl}/files/search.txt`, `${baseUrl}/cover.png`)]
            : []
        const body = atomFeed({ id: 'urn:qa:search', title: `搜索：${query}`, entries })
        res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' })
        res.end(body)
        return
      }
      if (pathname === '/opensearch.xml') {
        const body = `<?xml version="1.0"?>
<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
  <ShortName>QA</ShortName>
  <Url type="application/atom+xml" template="${baseUrl}/opds/search?q={searchTerms}"/>
</OpenSearchDescription>`
        res.writeHead(200, { 'Content-Type': 'application/opensearchdescription+xml; charset=utf-8' })
        res.end(body)
        return
      }
      if (pathname === '/secure/opds' || pathname.startsWith('/secure/files/')) {
        if (req.headers.authorization !== basic) {
          res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="qa"' })
          res.end()
          return
        }
        if (pathname === '/secure/opds') {
          const body = atomFeed({
            id: 'urn:qa:secure',
            title: 'QA 受保护书库',
            entries: [bookXml('QA 受保护书', `${baseUrl}/secure/files/secure.txt`, `${baseUrl}/cover.png`)]
          })
          res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' })
          res.end(body)
          return
        }
        sendBuffer(req, res, SMALL, false)
        return
      }
      if (pathname === '/cover.png') {
        png(res)
        return
      }
      if (pathname.startsWith('/files/')) {
        const name = pathname.slice('/files/'.length)
        if (name === 'slow.txt') sendBuffer(req, res, SLOW, true)
        else if (name === 'book.cbz') sendBuffer(req, res, CBZ, false)
        else if (name.startsWith('c')) sendBuffer(req, res, MEDIUM, true)
        else sendBuffer(req, res, SMALL, false)
        return
      }

      if (pathname === '/komga/api/v1/libraries') {
        json(res, 200, [{ id: 'lib1', name: 'Komga 漫画库' }])
        return
      }
      if (pathname === '/komga/api/v1/series') {
        json(res, 200, {
          content: [{ id: 's1', name: 'Komga 系列', metadata: { title: 'Komga 系列', summary: '测试系列' } }],
          totalPages: 1,
          number: 0
        })
        return
      }
      if (pathname === '/komga/api/v1/series/s1/books') {
        json(res, 200, {
          content: [
            {
              id: 'b1',
              name: 'komga-book.cbz',
              sizeBytes: 1234,
              media: { mediaType: 'application/vnd.comicbook+zip' },
              metadata: { title: 'Komga 书一', writer: 'Komga 作者' }
            }
          ],
          totalPages: 1,
          number: 0
        })
        return
      }
      if (pathname === '/komga/api/v1/series/s1/thumbnail' || pathname === '/komga/api/v1/books/b1/thumbnail') {
        png(res)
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
            chapters: [{ id: 100, title: 'Kavita 章一', number: '1', files: [{ filePath: 'a.cbz', bytes: 2048 }] }]
          }
        ])
        return
      }
      if (pathname === '/kavita/api/Image/series-cover' || pathname === '/kavita/api/Image/chapter-cover') {
        png(res)
        return
      }
      res.writeHead(404)
      res.end('not found')
    } catch (error) {
      res.writeHead(500)
      res.end(String(error))
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  baseUrl = `http://127.0.0.1:${address.port}`
  return server
}

/* ───────── 断言辅助 ───────── */
async function waitFor(wc, expression, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await wc.executeJavaScript(expression).catch(() => null)
    if (value) return value
    await sleep(100)
  }
  return null
}

const js = (wc, expression) => wc.executeJavaScript(expression)

async function jobs(wc) {
  const raw = await js(wc, 'window.reader.downloads.list().then((l) => JSON.stringify(l))')
  return JSON.parse(raw)
}

async function waitJob(wc, id, predicate, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const list = await jobs(wc).catch(() => [])
    const job = list.find((item) => item.id === id)
    if (job !== undefined && predicate(job)) return job
    await sleep(150)
  }
  return null
}

async function enqueue(wc, title, url, extension, totalBytes = 0) {
  const raw = await js(
    wc,
    `window.reader.downloads.enqueue(${JSON.stringify({
      catalogId: opdsCatalogId,
      title,
      url,
      extension,
      totalBytes,
      targetSourceId: SOURCE_ID
    })}).then((j) => JSON.stringify(j))`
  ).catch((error) => `error:${error.message}`)
  return raw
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
  await waitFor(wc, 'window.reader && window.reader.sources !== undefined', 15000)

  try {
    const sources = JSON.parse(await js(wc, 'window.reader.sources.list().then((l) => JSON.stringify(l))'))
    check('A0 本地源存在', sources.some((source) => source.id === SOURCE_ID), sources.map((s) => s.id))

    step('A OPDS browse/search')
    const catalogRaw = await js(
      wc,
      `window.reader.catalogs.add(${JSON.stringify({
        kind: 'opds',
        label: 'QA OPDS',
        url: `${baseUrl}/opds`
      })}).then((c) => JSON.stringify(c))`
    )
    const catalog = JSON.parse(catalogRaw)
    opdsCatalogId = catalog.id
    check('A1 添加 OPDS 目录并先连一次', typeof catalog.id === 'string' && catalog.id.startsWith('cat-'), catalog)

    const rootRaw = await js(wc, `window.reader.catalogs.browse(${JSON.stringify(catalog.id)}).then((p) => JSON.stringify(p))`)
    const root = JSON.parse(rootRaw)
    check('A2 根目录解析出导航条目', root.feed.entries.length === 1 && root.feed.entries[0].navigation === true, root.feed.entries)
    check('A3 OpenSearch 模板已解析为 {searchTerms}', String(root.searchTemplate).includes('{searchTerms}'), root.searchTemplate)

    const seriesHref = root.feed.entries[0].links.find((link) => link.rel === 'subsection')?.href
    const seriesRaw = await js(
      wc,
      `window.reader.catalogs.browse(${JSON.stringify(catalog.id)}, ${JSON.stringify(seriesHref)}).then((p) => JSON.stringify(p))`
    )
    const series = JSON.parse(seriesRaw)
    check('A4 子目录返回 6 本书', series.feed.entries.length === 6, series.feed.entries.map((e) => e.title))
    check(
      'A5 书目格式识别为 txt',
      series.feed.entries[0].formats[0]?.label === 'TXT',
      series.feed.entries[0].formats
    )

    const searchRaw = await js(
      wc,
      `window.reader.catalogs.search(${JSON.stringify(catalog.id)}, ${JSON.stringify(root.searchTemplate)}, '目标').then((p) => JSON.stringify(p))`
    )
    const search = JSON.parse(searchRaw)
    check('A6 OpenSearch 搜索命中', search.feed.entries.length === 1 && search.feed.entries[0].title.includes('目标'), search.feed.entries.map((e) => e.title))

    step('B download → scan')
    const runTag = Date.now().toString(36)
    const bTitle = `B 下载书 ${runTag}`
    const download = JSON.parse(
      await enqueue(wc, bTitle, `${baseUrl}/files/book.cbz`, 'cbz', CBZ.length).catch((error) => `{"error":"${error.message}"}`)
    )
    check('B1 入队并开始下载', download.status === 'queued' || download.status === 'downloading', download)
    const done = await waitJob(wc, download.id, (job) => job.status === 'done')
    check('B2 下载完成且 bookId 回填', done !== null && typeof done.bookId === 'string', done)
    const expectedPath = done?.filePath ?? download.filePath
    check('B3 目标文件存在且非空', expectedPath !== null && fs.existsSync(expectedPath) && fs.statSync(expectedPath).size > 0, expectedPath)
    check('B4 没有遗留 .part', expectedPath === null || !fs.existsSync(`${expectedPath}.part`))
    const libraryHit = await js(
      wc,
      `window.reader.library.list().then((l) => { const b = l.find((x) => x.id === ${JSON.stringify(done?.bookId ?? '')}); return b ? JSON.stringify({title:b.title,format:b.format,sourceId:b.sourceId}) : null })`
    )
    check('B5 扫描入库且书名正确', libraryHit !== null && JSON.parse(libraryHit).title === '测试漫画', libraryHit)

    step('C pause/resume/cancel/concurrency')
    const slowTitle = `QA 慢书 ${runTag}`
    const slow = JSON.parse(await enqueue(wc, slowTitle, `${baseUrl}/files/slow.txt`, 'txt', SLOW.length))
    const started = await waitJob(wc, slow.id, (job) => job.status === 'downloading' && job.receivedBytes > 0, 15000)
    check('C1 慢书开始接收字节', started !== null, started && { received: started.receivedBytes })
    await js(wc, `window.reader.downloads.pause(${JSON.stringify(slow.id)})`)
    await sleep(350)
    const paused = await waitJob(wc, slow.id, (job) => job.status === 'paused', 5000)
    const pausedBytes = paused?.receivedBytes ?? 0
    await sleep(500)
    const stillPaused = await jobs(wc)
    const pausedAgain = stillPaused.find((job) => job.id === slow.id)
    check('C2 暂停后字节不再增长', pausedAgain?.status === 'paused' && pausedAgain.receivedBytes === pausedBytes, {
      pausedBytes,
      after: pausedAgain?.receivedBytes
    })
    await js(wc, `window.reader.downloads.resume(${JSON.stringify(slow.id)})`)
    const resumed = await waitJob(wc, slow.id, (job) => job.status === 'done', 30000)
    check('C3 恢复后 Range 续传完成', resumed !== null, resumed && { received: resumed.receivedBytes })
    check('C4 续传文件大小正确', fs.existsSync(slow.filePath) && fs.statSync(slow.filePath).size === SLOW.length)

    const cancelTitle = `QA 取消书 ${runTag}`
    const cancelled = JSON.parse(await enqueue(wc, cancelTitle, `${baseUrl}/files/slow.txt`, 'txt', SLOW.length))
    await waitJob(wc, cancelled.id, (job) => job.status === 'downloading' && job.receivedBytes > 0, 15000)
    await js(wc, `window.reader.downloads.cancel(${JSON.stringify(cancelled.id)})`)
    const cancelRow = await waitJob(wc, cancelled.id, (job) => job.status === 'cancelled', 5000)
    await sleep(1200)
    const cancelPart = `${cancelled.filePath}.part`
    const cancelPartGone = !fs.existsSync(cancelPart)
    const cancelPartEmpty = cancelPartGone || fs.statSync(cancelPart).size === 0
    check(
      'C5 取消状态与 .part 清理',
      cancelRow !== null && cancelPartEmpty,
      { status: cancelRow?.status, partGone: cancelPartGone, partSize: cancelPartGone ? null : fs.statSync(cancelPart).size }
    )

    const concurrent = []
    for (const [title, file] of [
      ['QA 并发一', 'c1.txt'],
      ['QA 并发二', 'c2.txt'],
      ['QA 并发三', 'c3.txt']
    ]) {
      concurrent.push(JSON.parse(await enqueue(wc, title, `${baseUrl}/files/${file}`, 'txt', MEDIUM.length)))
    }
    await sleep(500)
    const mid = await jobs(wc)
    const active = mid.filter((job) => concurrent.some((c) => c.id === job.id) && job.status === 'downloading')
    check('C6 并发上限 2', active.length === 2, active.map((job) => job.title))
    for (const job of concurrent) await waitJob(wc, job.id, (item) => item.status === 'done', 30000)

    step('D auth + adapters')
    const secureListBefore = JSON.parse(await js(wc, 'window.reader.catalogs.list().then((l) => JSON.stringify(l))'))
    const badAuth = await js(
      wc,
      `window.reader.catalogs.add(${JSON.stringify({
        kind: 'opds',
        label: 'QA 受保护',
        url: `${baseUrl}/secure/opds`
      })}).then(() => 'ok').catch((e) => e.message)`
    )
    const secureListAfterBad = JSON.parse(await js(wc, 'window.reader.catalogs.list().then((l) => JSON.stringify(l))'))
    check('D1 无凭据添加受保护库失败且不落目录', badAuth !== 'ok' && secureListAfterBad.length === secureListBefore.length, badAuth)

    const secureRaw = await js(
      wc,
      `window.reader.catalogs.add(${JSON.stringify({
        kind: 'opds',
        label: 'QA 受保护',
        url: `${baseUrl}/secure/opds`,
        username: USER,
        password: PASSWORD
      })}).then((c) => JSON.stringify(c))`
    )
    const secure = JSON.parse(secureRaw)
    check('D2 带 Basic 凭据添加成功', typeof secure.id === 'string', secure)
    const catalogsFile = fs.readFileSync(path.join(QA_DATA, 'catalogs.json'), 'utf8')
    check('D3 catalogs.json 不含明文密码', !catalogsFile.includes(PASSWORD), catalogsFile.includes(PASSWORD))
    const credentialsFile = fs.readFileSync(path.join(QA_USERDATA, 'credentials.json'), 'utf8')
    check('D4 credentials.json 不含明文密码', !credentialsFile.includes(PASSWORD))

    const komgaRaw = await js(
      wc,
      `window.reader.catalogs.add(${JSON.stringify({
        kind: 'komga',
        label: 'QA Komga',
        url: `${baseUrl}/komga`
      })}).then((c) => JSON.stringify(c))`
    )
    const komga = JSON.parse(komgaRaw)
    const komgaRoot = JSON.parse(await js(wc, `window.reader.catalogs.browse(${JSON.stringify(komga.id)}).then((p) => JSON.stringify(p))`))
    check('D5 Komga 库列表', komgaRoot.feed.entries.length === 1 && komgaRoot.feed.entries[0].title === 'Komga 漫画库', komgaRoot.feed.entries)
    const komgaSeriesHref = komgaRoot.feed.entries[0].links[0].href
    const komgaSeries = JSON.parse(
      await js(wc, `window.reader.catalogs.browse(${JSON.stringify(komga.id)}, ${JSON.stringify(komgaSeriesHref)}).then((p) => JSON.stringify(p))`)
    )
    check('D6 Komga 系列', komgaSeries.feed.entries[0]?.title === 'Komga 系列', komgaSeries.feed.entries)
    const komgaBooksHref = komgaSeries.feed.entries[0].links[0].href
    const komgaBooks = JSON.parse(
      await js(wc, `window.reader.catalogs.browse(${JSON.stringify(komga.id)}, ${JSON.stringify(komgaBooksHref)}).then((p) => JSON.stringify(p))`)
    )
    check(
      'D7 Komga 书与 CBZ 格式',
      komgaBooks.feed.entries[0]?.title === 'Komga 书一' && komgaBooks.feed.entries[0].formats[0]?.label === 'CBZ',
      komgaBooks.feed.entries[0]
    )

    const kavitaRaw = await js(
      wc,
      `window.reader.catalogs.add(${JSON.stringify({
        kind: 'kavita',
        label: 'QA Kavita',
        url: `${baseUrl}/kavita`
      })}).then((c) => JSON.stringify(c))`
    )
    const kavita = JSON.parse(kavitaRaw)
    const kavitaRoot = JSON.parse(await js(wc, `window.reader.catalogs.browse(${JSON.stringify(kavita.id)}).then((p) => JSON.stringify(p))`))
    check('D8 Kavita 库列表', kavitaRoot.feed.entries.length === 1 && kavitaRoot.feed.entries[0].title === 'Kavita 库', kavitaRoot.feed.entries)
    const kavitaSeriesHref = kavitaRoot.feed.entries[0].links[0].href
    const kavitaSeries = JSON.parse(
      await js(wc, `window.reader.catalogs.browse(${JSON.stringify(kavita.id)}, ${JSON.stringify(kavitaSeriesHref)}).then((p) => JSON.stringify(p))`)
    )
    check('D9 Kavita 系列', kavitaSeries.feed.entries[0]?.title === 'Kavita 系列', kavitaSeries.feed.entries)
    const kavitaVolumesHref = kavitaSeries.feed.entries[0].links[0].href
    const kavitaChapters = JSON.parse(
      await js(wc, `window.reader.catalogs.browse(${JSON.stringify(kavita.id)}, ${JSON.stringify(kavitaVolumesHref)}).then((p) => JSON.stringify(p))`)
    )
    check(
      'D10 Kavita 章节与 CBZ 格式',
      kavitaChapters.feed.entries[0]?.title === 'Kavita 章一' && kavitaChapters.feed.entries[0].formats[0]?.label === 'CBZ',
      kavitaChapters.feed.entries[0]
    )

    step('E UI')
    const opened = await js(wc, `(() => { const b = document.querySelector('[data-testid="catalog-open"]'); if (!b) return false; b.click(); return true })()`)
    check('E1 侧栏入口打开弹窗', opened === true && (await waitFor(wc, 'document.querySelector(\'[data-testid="catalog-dialog"]\') !== null', 5000)) === true)
    const addOpened = await js(
      wc,
      `(() => { const b = document.querySelector('[data-testid="catalog-add-toggle"]'); if (!b) return false; b.click(); return true })()`
    )
    const kindKinds = addOpened === true
      ? await waitFor(
          wc,
          `(() => {
            const nodes = [...document.querySelectorAll('[data-testid^="catalog-kind-"]')];
            return nodes.length === 5 ? nodes.map((el) => el.getAttribute('data-testid').replace('catalog-kind-', '')) : null;
          })()`,
          6000
        )
      : null
    check(
      'E1b 订阅源类型来自插件声明（五种）',
      Array.isArray(kindKinds) &&
        ['opds', 'komga', 'kavita', 'lanraragi', 'suwayomi'].every((kind) => kindKinds.includes(kind)),
      kindKinds
    )
    const urlHint = await js(
      wc,
      `(() => { const el = document.querySelector('[data-testid="catalog-kind-opds"]'); if (!el) return null; el.click(); const input = document.querySelector('input[inputmode="url"]'); return input ? input.getAttribute('placeholder') : null })()`
    )
    check('E1c 地址提示来自插件 urlHint', urlHint === 'https://example.com/opds', urlHint)
    // 收回表单，避免挡住目录列表的点击区域
    await js(wc, `document.querySelector('[data-testid="catalog-add-toggle"]').click()`)
    const itemClicked = await js(
      wc,
      `(() => { const row = [...document.querySelectorAll('[data-testid="catalog-item"]')].find((el) => el.getAttribute('data-label') === 'QA OPDS'); if (!row) return false; row.querySelector('button').click(); return true })()`
    )
    check('E2 目录列表可选中', itemClicked === true)
    const rootReady = await waitFor(wc, `document.querySelector('[data-testid="catalog-entry"][data-title="系列一"]') !== null`, 10000)
    check('E2b OPDS 根导航加载', rootReady === true)
    await js(wc, `document.querySelector('[data-testid="catalog-entry"][data-title="系列一"] button').click()`)
    const navCount = await waitFor(wc, `document.querySelectorAll('[data-testid="catalog-entry"]').length === 6`, 10000)
    const navTitles = await js(wc, `[...document.querySelectorAll('[data-testid="catalog-entry"]')].map((el) => el.getAttribute('data-title'))`)
    check('E3 OPDS 系列显示 6 本书', navCount === true && navTitles.includes('QA 书'), navTitles)
    const bookVisible = await waitFor(wc, `document.querySelector('[data-title="QA 书"]') !== null`, 8000)
    check('E4 系列书目可见', bookVisible === true)
    const downloadClicked = await js(
      wc,
      `(() => { const card = [...document.querySelectorAll('[data-testid="catalog-entry"]')].find((el) => el.getAttribute('data-title') === 'QA 书'); const b = card?.querySelector('[data-testid="catalog-download"]'); if (!b) return false; b.click(); return true })()`
    )
    check('E5 卡片下载按钮可点', downloadClicked === true)
    await js(wc, `document.querySelector('[data-testid="catalog-tab-downloads"]').click()`)
    const uiJob = await waitFor(wc, `(() => { const rows = [...document.querySelectorAll('[data-testid="download-job"]')]; return rows.some((r) => r.textContent.includes('QA 书')) })()`, 8000)
    check('E6 下载队列出现新任务', uiJob === true)
    const uiDone = await waitFor(wc, `(() => { const rows = [...document.querySelectorAll('[data-testid="download-job"]')]; const row = rows.find((r) => r.textContent.includes('QA 书')); return row?.getAttribute('data-status') === 'done' })()`, 20000)
    check('E7 UI 队列看到完成状态', uiDone === true)
  } catch (error) {
    console.error('QA ERROR', error && error.stack ? error.stack : error)
    check('整体流程未抛异常', false, String(error))
  }

  const failed = results.filter((value) => !value).length
  console.log(`\n═══ 汇总（opds）═══`)
  console.log(`通过 ${results.length - failed} / 失败 ${failed}`)
  server.close()
  await sleep(200)
  app.exit(failed === 0 ? 0 : 1)
})
