/**
 * 书架批量删除 / 批量移动真实 UI 冒烟。
 *
 * 为什么要这层：verify:fileops 证明的是「服务函数对」，碰不到
 *   · 多选栏按钮有没有接上；
 *   · 删除弹窗是不是真的要求 2；
 *   · 按键盘 2 能不能解锁确认；
 *   · 成功后选择模式有没有退出、书库有没有重拉。
 * 所以这里起一个真实 WebDAV 服务端，挂载后从 `window.reader` 发真实 IPC，
 * 再用 DOM 点击走完整 UI 链路。数据根 / userData 全在 `.tmp` 沙箱。
 *
 * 跑法：npm run build && node tools/qa-run-electron.cjs tools/qa-batch-ops.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const DATA = path.join(REPO, '.tmp', 'qa-batch-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-batch-userdata')
const DAV_ROOT = path.join(REPO, '.tmp', 'qa-batch-dav')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = 0
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`[qa-batch] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

function resetDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    try {
      fs.renameSync(dir, `${dir}.old-${Date.now()}`)
    } catch {
      // 挪不动就继续
    }
  }
  fs.mkdirSync(dir, { recursive: true })
}

function seedDavRoot() {
  fs.mkdirSync(DAV_ROOT, { recursive: true })
  for (const dir of ['60', '70']) fs.mkdirSync(path.join(DAV_ROOT, dir), { recursive: true })
  const zip = path.join(REPO, 'fixtures', '漫画', '测试漫画 第01话.zip')
  const txt = path.join(REPO, 'fixtures', '小说', '测试小说 UTF8.txt')
  for (const rel of ['60/a.zip', '60/c.zip', '70/e.zip']) {
    fs.copyFileSync(zip, path.join(DAV_ROOT, rel))
  }
  for (const rel of ['60/b.txt', '70/d.txt', '70/f.txt']) {
    fs.copyFileSync(txt, path.join(DAV_ROOT, rel))
  }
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

function startDavServer(root) {
  function resolve(rawUrl) {
    const pathname = rawUrl.startsWith('/dav') ? rawUrl.slice('/dav'.length) : null
    if (pathname === null) return null
    const segments = []
    for (const part of pathname.split('/')) {
      if (part.length === 0) continue
      const decoded = decodeURIComponent(part)
      if (decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\')) return null
      segments.push(decoded)
    }
    return { fsPath: path.join(root, ...segments), segments }
  }

  function entryOf(resolved, stats) {
    return {
      segments: resolved.segments,
      isDir: stats.isDirectory(),
      size: stats.isDirectory() ? 0 : stats.size,
      mtime: stats.mtime
    }
  }

  const server = http.createServer((request, response) => {
    const method = (request.method ?? 'GET').toUpperCase()
    const resolved = resolve(request.url ?? '/')
    if (resolved === null) {
      response.statusCode = 404
      response.end()
      return
    }

    if (method === 'MOVE') {
      const destination = request.headers['destination']
      if (typeof destination !== 'string') {
        response.statusCode = 400
        response.end()
        return
      }
      let destUrl
      try {
        destUrl = new URL(destination)
      } catch {
        response.statusCode = 400
        response.end()
        return
      }
      const dest = resolve(destUrl.pathname)
      if (dest === null) {
        response.statusCode = 400
        response.end()
        return
      }
      try {
        fs.accessSync(dest.fsPath)
        response.statusCode = 412
        response.end()
        return
      } catch {
        // 不存在才允许移动
      }
      fs.renameSync(resolved.fsPath, dest.fsPath)
      response.statusCode = 201
      response.end()
      return
    }

    if (method === 'DELETE') {
      fs.rmSync(resolved.fsPath, { recursive: true, force: false })
      response.statusCode = 204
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

    if (method === 'PROPFIND') {
      const depth = String(request.headers['depth'] ?? '1')
      const entries = [entryOf(resolved, stats)]
      if (stats.isDirectory() && depth !== '0') {
        for (const name of fs.readdirSync(resolved.fsPath)) {
          const childStats = fs.statSync(path.join(resolved.fsPath, name))
          entries.push({
            segments: [...resolved.segments, name],
            isDir: childStats.isDirectory(),
            size: childStats.isDirectory() ? 0 : childStats.size,
            mtime: childStats.mtime
          })
        }
      }
      response.statusCode = 207
      response.setHeader('Content-Type', 'application/xml; charset=utf-8')
      response.end(davXml(entries))
      return
    }

    if (method === 'HEAD') {
      response.statusCode = 200
      if (!stats.isDirectory()) response.setHeader('Content-Length', String(stats.size))
      response.end()
      return
    }

    if (method === 'GET') {
      if (stats.isDirectory()) {
        response.statusCode = 405
        response.end()
        return
      }
      response.statusCode = 200
      response.setHeader('Content-Type', 'application/octet-stream')
      response.setHeader('Content-Length', String(stats.size))
      response.end(fs.readFileSync(resolved.fsPath))
      return
    }

    response.statusCode = 405
    response.end()
  })

  return new Promise((resolvePromise, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      resolvePromise({
        port: server.address().port,
        close: () =>
          new Promise((done) => {
            server.close(() => done())
          })
      })
    })
  })
}

function countFiles(dir) {
  let count = 0
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name)
    const stats = fs.statSync(full)
    if (stats.isDirectory()) count += countFiles(full)
    else count += 1
  }
  return count
}

resetDir(DATA)
resetDir(USERDATA)
resetDir(DAV_ROOT)
seedDavRoot()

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
  let win
  try {
    win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 30000, '产品窗口')
    const wc = win.webContents
    win.setOpacity(0)
    win.setPosition(-4000, -4000)
    const evalInPage = (expression) => wc.executeJavaScript(expression, true)

    await waitFor(() => evalInPage('typeof window.reader === "object"').catch(() => false), 20000, 'preload API')

    const config = {
      kind: 'webdav',
      host: '127.0.0.1',
      port: server.port,
      path: 'dav',
      secure: false,
      label: 'QA Batch'
    }
    const mounted = await evalInPage(`window.reader.sources.mountRemote(${JSON.stringify(config)})`)
    check('挂载返回 source', mounted !== null && typeof mounted.id === 'string', JSON.stringify(mounted))

    const scan = await evalInPage(`window.reader.library.scan(${JSON.stringify(mounted.id)})`)
    check('扫描出 6 本测试书', scan !== null && scan.scanned === 6, JSON.stringify(scan))
    check('远程根文件数 6', countFiles(DAV_ROOT) === 6, String(countFiles(DAV_ROOT)))

    // 重新加载渲染层，让书架读主进程里已经挂载的源
    wc.reload()
    await sleep(500)
    await waitFor(
      () => evalInPage('document.querySelector(\'[data-testid="bulk-toggle"]\') !== null').catch(() => false),
      30000,
      '书架渲染'
    )
    await evalInPage(`document.querySelector('button[aria-label="平铺"]').click()`)
    await waitFor(
      () => evalInPage('document.querySelectorAll(\'[data-book-card]\').length >= 6').catch(() => false),
      15000,
      '平铺书目'
    )

    // ① 批量移动 UI
    await evalInPage(`document.querySelector('[data-testid="bulk-toggle"]').click()`)
    await waitFor(
      () => evalInPage('document.querySelector(\'[data-testid="bulk-bar"]\') !== null').catch(() => false),
      5000,
      '批量栏'
    )
    await evalInPage(
      `(()=>{const cards=[...document.querySelectorAll('[data-book-card]')];cards[0].click();cards[1].click();})()`
    )
    await sleep(300)
    const selected = await evalInPage(
      `document.querySelectorAll('[data-lp-bookcard-selected="true"]').length`
    )
    check('选中两本', selected === 2, String(selected))
    await evalInPage(`document.querySelector('[data-testid="bulk-move"]').click()`)
    await waitFor(
      () => evalInPage('document.querySelector(\'[data-testid="batch-move-dialog"]\') !== null').catch(() => false),
      5000,
      '批量移动弹窗'
    )
    await evalInPage(`document.querySelector('[data-testid="batch-move-confirm"]').click()`)
    await waitFor(
      () => evalInPage('document.querySelector(\'[data-testid="batch-move-dialog"]\') === null').catch(() => false),
      10000,
      '批量移动完成'
    )
    await sleep(500)
    const afterMove = await evalInPage('window.reader.library.list()')
    const rootCount = afterMove.filter((book) => book.groupPath === '').length
    check('两本已移动到挂载根', rootCount === 2, `root=${rootCount} / total=${afterMove.length}`)
    check('移动后选择模式自动退出', (await evalInPage(
      'document.querySelector(\'[data-testid="bulk-bar"]\') === null'
    )) === true)
    check('远程根文件数仍为 6（移动不是复制）', countFiles(DAV_ROOT) === 6, String(countFiles(DAV_ROOT)))

    // ② 批量删除 UI：必须先按 2
    await evalInPage(`document.querySelector('[data-testid="bulk-toggle"]').click()`)
    await waitFor(
      () => evalInPage('document.querySelector(\'[data-testid="bulk-bar"]\') !== null').catch(() => false),
      5000,
      '批量栏（删除）'
    )
    await evalInPage(
      `(()=>{const cards=[...document.querySelectorAll('[data-book-card]')];cards[0].click();cards[1].click();})()`
    )
    await sleep(300)
    await evalInPage(`document.querySelector('[data-testid="bulk-delete"]').click()`)
    await waitFor(
      () => evalInPage('document.querySelector(\'[data-testid="batch-delete-dialog"]\') !== null').catch(() => false),
      5000,
      '批量删除弹窗'
    )
    const disabledBefore = await evalInPage(
      `document.querySelector('[data-testid="batch-delete-confirm"]').disabled`
    )
    check('没输入 2 之前删除按钮禁用', disabledBefore === true, String(disabledBefore))
    await evalInPage(
      `(()=>{const input=document.querySelector('[data-testid="batch-delete-confirm-input"]');input.focus();input.dispatchEvent(new KeyboardEvent('keydown',{key:'2',bubbles:true,cancelable:true}));})()`
    )
    await sleep(300)
    const inputValue = await evalInPage(
      `document.querySelector('[data-testid="batch-delete-confirm-input"]').value`
    )
    const disabledAfter = await evalInPage(
      `document.querySelector('[data-testid="batch-delete-confirm"]').disabled`
    )
    check('按键盘 2 能填入确认码', inputValue === '2', inputValue)
    check('按 2 后删除按钮解锁', disabledAfter === false, String(disabledAfter))
    await evalInPage(`document.querySelector('[data-testid="batch-delete-confirm"]').click()`)
    await waitFor(
      () => evalInPage('document.querySelector(\'[data-testid="batch-delete-dialog"]\') === null').catch(() => false),
      10000,
      '批量删除完成'
    )
    await sleep(500)
    const afterDelete = await evalInPage('window.reader.library.list()')
    check('删除两本后书库剩 4 本', afterDelete.length === 4, String(afterDelete.length))
    check('删除后选择模式自动退出', (await evalInPage(
      'document.querySelector(\'[data-testid="bulk-bar"]\') === null'
    )) === true)
    check('磁盘文件也少了两个（不是只从书架移除）', countFiles(DAV_ROOT) === 4, String(countFiles(DAV_ROOT)))

    // ③ 跨源按钮存在但不会在单源场景误报
    const crossSource = await evalInPage(
      `document.querySelector('[data-testid="batch-move-cross-source"]') === null`
    )
    check('同源移动弹窗不显示跨源警告', crossSource === true)
  } catch (error) {
    failed += 1
    console.error('[qa-batch] 运行异常：', error)
  } finally {
    await server.close()
    if (win !== undefined && !win.isDestroyed()) win.destroy()
    app.quit()
    setTimeout(() => process.exit(failed > 0 ? 1 : 0), 500)
  }
})
