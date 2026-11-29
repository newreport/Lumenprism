/**
 * 远程挂载链路冒烟（真实 Electron + 真实 IPC）。
 *
 * ── 为什么不能只跑 verify:mount ──────────────────────────────────────────
 * `tools/verify-mount.ts` 直接在 node 里 import `registerMount` / `detachMount`
 * 和 `Scanner`，证明的是「函数本身对」；它**碰不到 ipc.ts 的 handler**。
 * 而这次现场故障恰恰是「handler 里漏了落库」——纯函数全绿、产品全坏。
 * 所以这里从**渲染层的 `window.reader.sources.mountRemote`** 发真实的 IPC：
 *   挂载 → 主进程 store 里有源 → 自动扫描出书 → 移除 → 源 / 书 / 凭据全清。
 * 任何一步接线断了，这里的断言就红。
 *
 * ── 协议为什么用 WebDAV ──────────────────────────────────────────────────
 * 三种远程协议共用同一条 IPC / store / scanner 链路，只有 Provider 不同。
 * SMB 需要一台真 NAS（还得有账号），WebDAV 在本机起一个最小服务端就能跑，
 * 于是「挂载链路」可以在任何机器上复现。
 *
 * ── 沙箱纪律 ─────────────────────────────────────────────────────────────
 * 数据根 `.tmp/qa-mount-data`、userData `.tmp/qa-mount-userdata`，
 * 每轮删掉重建 —— 绝不碰仓库根 `data/`，也绝不碰用户真实书库。
 *
 * 跑法：npm run build && npm run qa:mount
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const DATA = path.join(REPO, '.tmp', 'qa-mount-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-mount-userdata')
const DAV_ROOT = path.join(REPO, '.tmp', 'qa-mount-dav')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = 0
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`[qa-mount] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

/** 起点恒定：删掉重建；批量删除被拦时改名让路（理由同 qa-harness6）。 */
function resetDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    try {
      fs.renameSync(dir, `${dir}.old-${Date.now()}`)
    } catch {
      // 挪不动就继续，至少别整轮起不来
    }
  }
  fs.mkdirSync(dir, { recursive: true })
}

function xmlEscape(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function davXml(entries) {
  const items = entries
    .map((entry) => {
      const href = `/dav/${entry.segments.map(encodeURIComponent).join('/')}${entry.isDir ? '/' : ''}`
      return (
        '<D:response>' +
        `<D:href>${xmlEscape(href)}</D:href>` +
        '<D:propstat><D:prop>' +
        `<D:getlastmodified>${entry.mtime.toUTCString()}</D:getlastmodified>` +
        `<D:getcontentlength>${entry.size}</D:getcontentlength>` +
        `<D:resourcetype>${entry.isDir ? '<D:collection/>' : ''}</D:resourcetype>` +
        '</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>' +
        '</D:response>'
      )
    })
    .join('')
  return `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${items}</D:multistatus>`
}

/** 最小 WebDAV：PROPFIND（Depth 0/1）+ GET，够 Provider 列表与读文件。 */
function startDavServer(root) {
  const resolveFs = (rawUrl) => {
    if (!rawUrl.startsWith('/dav')) return null
    const segments = []
    for (const part of rawUrl.slice('/dav'.length).split('/')) {
      if (part.length === 0) continue
      const decoded = decodeURIComponent(part)
      if (decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\')) return null
      segments.push(decoded)
    }
    return { fsPath: path.join(root, ...segments), segments }
  }

  const server = http.createServer((request, response) => {
    const resolved = resolveFs(request.url ?? '/')
    if (resolved === null) {
      response.statusCode = 404
      response.end()
      return
    }
    let stats
    try {
      stats = fs.statSync(resolved.fsPath)
    } catch {
      response.statusCode = 404
      response.end()
      return
    }
    const self = {
      segments: resolved.segments,
      isDir: stats.isDirectory(),
      size: stats.isDirectory() ? 0 : stats.size,
      mtime: stats.mtime
    }
    const method = (request.method ?? 'GET').toUpperCase()

    if (method === 'PROPFIND') {
      const depth = String(request.headers['depth'] ?? '1')
      const entries = [self]
      if (self.isDir && depth !== '0') {
        for (const name of fs.readdirSync(resolved.fsPath)) {
          const child = fs.statSync(path.join(resolved.fsPath, name))
          entries.push({
            segments: [...resolved.segments, name],
            isDir: child.isDirectory(),
            size: child.isDirectory() ? 0 : child.size,
            mtime: child.mtime
          })
        }
      }
      response.statusCode = 207
      response.setHeader('Content-Type', 'application/xml; charset=utf-8')
      response.end(davXml(entries))
      return
    }
    if (method === 'GET' && !self.isDir) {
      response.statusCode = 200
      response.setHeader('Content-Type', 'application/octet-stream')
      response.setHeader('Content-Length', String(stats.size))
      response.end(fs.readFileSync(resolved.fsPath))
      return
    }
    response.statusCode = 405
    response.end()
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ port: server.address().port, close: () => new Promise((done) => server.close(done)) })
    })
  })
}

resetDir(DATA)
resetDir(USERDATA)
resetDir(DAV_ROOT)
fs.copyFileSync(
  path.join(REPO, 'fixtures', '漫画', '测试漫画 第01话.zip'),
  path.join(DAV_ROOT, 'vol01.cbz')
)
fs.copyFileSync(path.join(REPO, 'fixtures', '小说', '测试小说 UTF8.txt'), path.join(DAV_ROOT, 'novel.txt'))

app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = DATA

const serverPromise = startDavServer(DAV_ROOT)

require('../apps/desktop/out/main/index.js')

async function waitFor(checkFn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await checkFn()
    if (value) return value
    await sleep(200)
  }
  throw new Error(`等待超时：${label}`)
}

app.whenReady().then(async () => {
  const server = await serverPromise
  console.log(`[qa-mount] WebDAV 服务端 http://127.0.0.1:${server.port}/dav`)
  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 30000, '产品窗口')
    const wc = win.webContents
    // 不在用户桌面闪屏：窗口一出现就透明并挪到屏幕外
    win.setOpacity(0)
    win.setPosition(-4000, -4000)
    const evalInPage = (expression) => wc.executeJavaScript(expression, true)
    await waitFor(() => evalInPage('typeof window.reader === "object"').catch(() => false), 20000, 'preload API')

    const initial = await evalInPage('window.reader.sources.list()')
    check('起始没有任何挂载源（沙箱干净）', Array.isArray(initial) && initial.length === 0, JSON.stringify(initial))

    const config = { kind: 'webdav', host: '127.0.0.1', port: server.port, path: 'dav', secure: false, label: 'QA DAV' }
    const mounted = await evalInPage(`window.reader.sources.mountRemote(${JSON.stringify(config)})`)
    check('挂载返回了 source 记录', mounted !== null && typeof mounted.id === 'string', JSON.stringify(mounted))

    // ★ 现场故障的核心断言：主进程的源列表里必须真的有它
    const afterMount = await evalInPage('window.reader.sources.list()')
    const listed = Array.isArray(afterMount) ? afterMount.find((item) => item.id === mounted.id) : undefined
    check('挂载后源列表里有它（重新扫描 / 移除都靠这条）', listed !== undefined, JSON.stringify(afterMount))

    // 扫描：IPC 挂载时已自动起了一轮，这里 join 同一个单飞任务
    const scanResult = await evalInPage(`window.reader.library.scan(${JSON.stringify(mounted.id)})`)
    check(
      '扫描成功了（不再报「这个挂载源已经不存在了」）',
      scanResult !== null && scanResult.scanned >= 2,
      JSON.stringify(scanResult)
    )
    const books = await evalInPage('window.reader.library.list()')
    const ownBooks = Array.isArray(books) ? books.filter((book) => book.sourceId === mounted.id) : []
    check('书库里有这个源的书', ownBooks.length >= 2, `${ownBooks.length} 本`)
    check('漫画与小说各至少一本', ownBooks.some((b) => b.kind === 'comic') && ownBooks.some((b) => b.kind === 'novel'))

    // 远程 ZIP 打开：主进程整包读进内存后翻页（现场故障「内容无法解析」的回归断言）
    const comic = ownBooks.find((book) => book.kind === 'comic')
    if (comic) {
      const opened = await evalInPage(`window.reader.pages.open(${JSON.stringify(comic.id)})`)
      check(
        '远程漫画能打开且拿到页数（不再报无法解析）',
        opened !== null && opened.pageCount > 0,
        JSON.stringify(opened)
      )
      const page = await evalInPage(
        `window.reader.pages.getPage(${JSON.stringify(comic.id)}, 0)`
      )
      const pageLength = page && page.data ? Object.keys(page.data).length : 0
      check('远程漫画第 1 页能直接取到字节', pageLength > 0, `${pageLength} B`)
    }

    // 批量改判：一次 IPC 写多本（书架多选的后端）
    const comicAndNovelIds = ownBooks.slice(0, 2).map((book) => book.id)
    const bulkUpdated = await evalInPage(
      `window.reader.library.setKinds(${JSON.stringify(comicAndNovelIds)}, 'novel')`
    )
    check(
      '批量改判一次写入多本',
      Array.isArray(bulkUpdated) && bulkUpdated.length === comicAndNovelIds.length,
      JSON.stringify(bulkUpdated && bulkUpdated.length)
    )
    const afterBulk = await evalInPage('window.reader.library.list()')
    const bulkBooks = Array.isArray(afterBulk)
      ? afterBulk.filter((book) => comicAndNovelIds.includes(book.id))
      : []
    check(
      '批量改判结果已落库（两本都变小说）',
      bulkBooks.length === comicAndNovelIds.length &&
        bulkBooks.every((book) => book.kind === 'novel' && book.overridden === true)
    )

    // 书架多选 UI：重新加载渲染层，让 store 从主进程拉回刚挂载的源
    await wc.reload()
    await waitFor(
      () => evalInPage('typeof window.reader === "object"').catch(() => false),
      20000,
      'reload 后 preload'
    )
    await waitFor(
      () => evalInPage('document.querySelector("[data-book-card]") !== null').catch(() => false),
      20000,
      '书架卡片出现'
    )
    const entered = await evalInPage(`(() => {
      const toggle = document.querySelector('[data-testid="bulk-toggle"]')
      if (!toggle) return { ok: false, reason: 'no-toggle' }
      toggle.click()
      return { ok: true }
    })()`)
    await sleep(250)
    const bulkUi = await evalInPage(`(() => {
      const bar = document.querySelector('[data-testid="bulk-bar"]')
      const card = document.querySelector('[data-book-card]')
      if (!bar) return { ok: false, reason: 'no-bar' }
      if (!card) return { ok: false, reason: 'no-card' }
      card.click()
      return { ok: true, bar: true, bookId: card.getAttribute('data-book-card') }
    })()`)
    await sleep(250)
    const selectedNow = await evalInPage(
      `(document.querySelector('[data-book-card][data-lp-bookcard-selected="true"]') !== null)`
    )
    check(
      '书架能进入多选模式并显示批量条',
      bulkUi.ok === true && bulkUi.bar === true,
      JSON.stringify(bulkUi)
    )
    check('选择模式下点卡片只勾选（不打开阅读器）', selectedNow === true, String(selectedNow))
    if (bulkUi.ok === true) {
      const applied = await evalInPage(`(() => {
        const btn = document.querySelector('[data-testid="bulk-kind-comic"]')
        if (!btn) return false
        btn.click()
        return true
      })()`)
      check('批量条能点「设为漫画」', applied === true)
      await sleep(300)
      const afterUi = await evalInPage('window.reader.library.list()')
      const uiBook = Array.isArray(afterUi)
        ? afterUi.find((book) => book.id === bulkUi.bookId)
        : null
      check(
        '批量条改判真的落库（选中那本变回漫画）',
        uiBook !== null && uiBook !== undefined && uiBook.kind === 'comic',
        JSON.stringify(uiBook && uiBook.kind)
      )
    }

    // 暂停 / 继续通道：扫描结束后调用必须给出明确错误，而不是静默无响应
    const scanApi = await evalInPage(
      '({ pause: typeof window.reader.library.pauseScan, resume: typeof window.reader.library.resumeScan })'
    )
    check(
      'preload 暴露 pauseScan / resumeScan',
      scanApi.pause === 'function' && scanApi.resume === 'function',
      JSON.stringify(scanApi)
    )
    let pauseWhenIdle = ''
    try {
      await evalInPage(`window.reader.library.pauseScan(${JSON.stringify(mounted.id)})`)
    } catch (error) {
      pauseWhenIdle = String(error && error.message)
    }
    check(
      '扫描已结束时暂停返回「没有在扫描」（通道确实接上了）',
      pauseWhenIdle.includes('没有在扫描'),
      pauseWhenIdle.slice(0, 160)
    )

    // 落盘：不重启也先确认 library.json 里有这条源
    await sleep(400)
    const libraryJson = JSON.parse(fs.readFileSync(path.join(DATA, 'library.json'), 'utf8'))
    check(
      'library.json 已持久化这条源',
      Array.isArray(libraryJson.sources) && libraryJson.sources.some((item) => item.id === mounted.id)
    )
    const credentialsPath = path.join(USERDATA, 'credentials.json')
    const credentialEntries = fs.existsSync(credentialsPath)
      ? Object.keys(JSON.parse(fs.readFileSync(credentialsPath, 'utf8')).entries ?? {})
      : []
    check('挂载后凭据已落盘', credentialEntries.includes(mounted.id), credentialEntries.join(','))

    // 移除：源 / 书 / 凭据全清，且不得抛「已经不存在了」
    const removeResult = await evalInPage(`window.reader.sources.remove(${JSON.stringify(mounted.id)})`)
    const afterRemove = await evalInPage('window.reader.sources.list()')
    check(
      '移除后源列表里没有它',
      Array.isArray(afterRemove) && afterRemove.every((item) => item.id !== mounted.id),
      JSON.stringify(afterRemove)
    )
    const booksAfterRemove = await evalInPage('window.reader.library.list()')
    check(
      '移除后它的书全部消失',
      Array.isArray(booksAfterRemove) && booksAfterRemove.every((book) => book.sourceId !== mounted.id)
    )
    await sleep(400)
    const credentialAfterRemove = fs.existsSync(credentialsPath)
      ? Object.keys(JSON.parse(fs.readFileSync(credentialsPath, 'utf8')).entries ?? {})
      : []
    check('移除后凭据被清掉（不留孤儿）', !credentialAfterRemove.includes(mounted.id), credentialAfterRemove.join(','))
    const libraryAfterRemove = JSON.parse(fs.readFileSync(path.join(DATA, 'library.json'), 'utf8'))
    check(
      '移除已落盘（重启后不会复活）',
      Array.isArray(libraryAfterRemove.sources) &&
        libraryAfterRemove.sources.every((item) => item.id !== mounted.id)
    )

    // 幻影源（store 里不存在）：移除不得抛错
    let ghostError = ''
    try {
      await evalInPage("window.reader.sources.remove('ghost-source-id')")
    } catch (error) {
      ghostError = String(error && error.message)
    }
    check('移除不存在的源不抛错', ghostError === '', ghostError)

    /* ── 挂载弹窗：自定义端口写进地址时，不能「假装」用 Windows 身份 ──────────
     *
     * 现场就是这种填法：`192.168.1.10:4455/Share/books` 整串粘进地址框。
     * 旧逻辑只检查单独的端口框 → 判定「没填端口」→ 勾着 Windows 身份、
     * 账号密码被禁用，而 Provider 实际走了内置 SMB2（自定义端口），
     * 结果只能以访客身份去连——失败信息还看不出原因。
     */
    const openDialog = await evalInPage(`(() => {
      const btn = document.querySelector('button[aria-label="挂载 SMB / FTP / WebDAV"]')
      if (!btn) return 'missing'
      btn.click()
      return 'ok'
    })()`)
    check('能打开远程挂载弹窗', openDialog === 'ok', String(openDialog))
    if (openDialog === 'ok') {
      await waitFor(
        () => evalInPage('!!document.querySelector(\'[data-testid="remote-mount-dialog"]\')'),
        5000,
        '挂载弹窗出现'
      )
      const setInput = (testid, value) =>
        evalInPage(`(() => {
          const el = document.querySelector('[data-testid="${testid}"]')
          if (!el) return 'missing'
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
          setter.call(el, ${JSON.stringify(value)})
          el.dispatchEvent(new Event('input', { bubbles: true }))
          return el.value
        })()`)
      await setInput('remote-host', '192.168.1.10:4455/Share/books')

      const form = await evalInPage(`(() => {
        const dialog = document.querySelector('[data-testid="remote-mount-dialog"]')
        const preview = dialog?.querySelector('[data-testid="remote-preview"]')?.textContent?.trim() ?? ''
        const identity = dialog?.querySelector('[data-testid="remote-windows-identity"]')
        const username = dialog?.querySelector('[data-testid="remote-username"]')
        return {
          preview,
          hasIdentity: !!identity,
          identityDisabled: identity ? identity.disabled : null,
          identityChecked: identity ? identity.checked : null,
          usernameDisabled: username ? username.disabled : null
        }
      })()`)
      check(
        '地址里的共享名 / 路径被拆对（预览可见）',
        typeof form.preview === 'string' && form.preview === 'smb://192.168.1.10:4455/Share/books',
        String(form.preview)
      )
      check('自定义端口时「Windows 身份」不可勾选', form.identityDisabled === true, JSON.stringify(form))
      check('自定义端口时账号密码可填（不再被迫访客登录）', form.usernameDisabled === false, JSON.stringify(form))

      // 清掉地址里的端口 → 恢复成默认 445，Windows 身份重新可用
      await setInput('remote-host', '192.168.1.10')
      const restored = await evalInPage(
        '(() => { const el = document.querySelector(\'[data-testid="remote-windows-identity"]\'); return el ? el.disabled : null })()'
      )
      check('默认 445 时「Windows 身份」恢复可用', restored === false, String(restored))

      // 关掉弹窗，别给后续断言留浮层
      await evalInPage(`(() => {
        const overlay = document.querySelector('[data-testid="remote-mount-overlay"]')
        if (overlay) overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        return true
      })()`)
    }
  } catch (error) {
    check('冒烟执行完成', false, String(error && error.message))
  } finally {
    await server.close()
  }

  console.log(`[qa-mount] 结束：${failed === 0 ? '全部通过' : `${failed} 项未通过`}`)
  setTimeout(() => app.exit(failed === 0 ? 0 : 1), 200)
})

