/**
 * 批 0 / 真实库基线准备（只读源）
 *
 * 用法（必须由 Electron 启动，推荐走 tools/qa-run-electron.cjs）：
 *   $env:LUMEN_PERF_LIBRARY = 'D:\\library'
 *   node tools/qa-run-electron.cjs tools/perf-real-prepare.cjs
 *
 * 只做三件事：
 *   1. 建 .tmp/perf-real-data / .tmp/perf-real-userdata；
 *   2. 把 $LUMEN_PERF_LIBRARY 下的 xs / mh / benzi 登记成三个本地源并完整扫描；
 *   3. 写 .tmp/perf-real-manifest.json（每源书数 / 文件数 / 字节数 + 扫描耗时 / 落库节奏）。
 *
 * 红线：源目录只 readdir / stat，不写、不复制；不碰正式 data/。
 */
const { app, BrowserWindow, dialog } = require('electron')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const LIBRARY = process.env.LUMEN_PERF_LIBRARY
if (!LIBRARY) {
  console.error('[perf-real] 缺少 LUMEN_PERF_LIBRARY（指向 xs / mh / benzi 的父目录）')
  process.exit(2)
}
const DATA = path.join(REPO, '.tmp', 'perf-real-data')
const USERDATA = path.join(REPO, '.tmp', 'perf-real-userdata')
const MANIFEST = path.join(REPO, '.tmp', 'perf-real-manifest.json')
const DIRS = ['xs', 'mh', 'benzi']
const ROOTS = DIRS.map((name) => path.join(LIBRARY, name))

for (const root of ROOTS) {
  if (!fs.existsSync(root)) {
    console.error(`[perf-real] 源目录不存在：${root}`)
    process.exit(2)
  }
}

try { fs.rmSync(DATA, { recursive: true, force: true }) } catch {}
try { fs.rmSync(USERDATA, { recursive: true, force: true }) } catch {}
fs.mkdirSync(DATA, { recursive: true })
fs.mkdirSync(USERDATA, { recursive: true })
app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = DATA

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const evalPage = (wc, code) => wc.executeJavaScript(`(async () => { ${code} })()`, true)
async function waitFor(wc, code, timeout = 30000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try { if (await evalPage(wc, code)) return true } catch {}
    await sleep(200)
  }
  return false
}

async function walk(root) {
  const stack = [root]
  let files = 0
  let bytes = 0
  const byExt = new Map()
  while (stack.length > 0) {
    const dir = stack.pop()
    let entries
    try { entries = await fsp.readdir(dir, { withFileTypes: true }) } catch (error) {
      console.warn(`[perf-real] 读取目录失败（跳过）：${dir} :: ${String(error.message ?? error)}`)
      continue
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        stack.push(full)
        continue
      }
      if (!entry.isFile()) continue
      try {
        const st = await fsp.stat(full)
        files += 1
        bytes += st.size
        const ext = path.extname(entry.name).toLowerCase() || '(none)'
        const prev = byExt.get(ext) ?? { files: 0, bytes: 0 }
        prev.files += 1
        prev.bytes += st.size
        byExt.set(ext, prev)
      } catch (error) {
        console.warn(`[perf-real] stat 失败（跳过）：${full} :: ${String(error.message ?? error)}`)
      }
    }
  }
  return {
    files,
    bytes,
    byExt: [...byExt.entries()].sort((a, b) => b[1].files - a[1].files).map(([ext, v]) => ({ ext, ...v }))
  }
}

// 只读统计放到窗口起来后跑：即使扫描失败，manifest 里也有源规模。
let inventory = {}
async function collectInventory() {
  inventory = {}
  for (const name of DIRS) {
    const root = path.join(LIBRARY, name)
    const started = Date.now()
    inventory[name] = { root, ...(await walk(root)), walkMs: Date.now() - started }
    console.log(`[perf-real] ${name}: ${inventory[name].files} files / ${inventory[name].bytes} bytes`)
  }
}

require('../apps/desktop/out/main/index.js')

app.whenReady().then(async () => {
  let win = null
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    win = BrowserWindow.getAllWindows()[0] ?? null
    if (win !== null) break
    await sleep(250)
  }
  if (win === null) {
    console.error('[perf-real] 没有拿到主窗口')
    app.exit(1)
    return
  }
  const wc = win.webContents
  wc.setBackgroundThrottling(false)
  win.setAlwaysOnTop(true, 'screen-saver')
  win.show()
  win.focus()

  await collectInventory()

  let dialogIndex = 0
  dialog.showOpenDialog = async () => {
    const picked = ROOTS[dialogIndex]
    dialogIndex += 1
    return picked === undefined ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [picked] }
  }

  await waitFor(wc, `return document.querySelector('[data-testid="shelf-scroller"]') !== null`, 30000)
  await evalPage(wc, `
    window.__perfScanEvents = [];
    window.__perfLongTasks = [];
    window.__perfScanUnsub = window.reader.library.onScanProgress((progress) => {
      window.__perfScanEvents.push({ t: performance.now(), ...progress });
    });
    if (window.PerformanceObserver) {
      try {
        const po = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            window.__perfLongTasks.push({ start: entry.startTime, duration: entry.duration });
          }
        });
        po.observe({ entryTypes: ['longtask'] });
        window.__perfLongTaskObserver = po;
      } catch (error) {
        window.__perfLongTaskError = String(error);
      }
    }
    return true
  `)

  const scans = []
  try {
    for (const name of DIRS) {
      const expected = ROOTS[DIRS.indexOf(name)]
      const source = await evalPage(wc, `return await window.reader.sources.mountLocal()`)
      if (source === null || source === undefined) throw new Error(`挂载失败：${name}`)
      if (path.resolve(source.uri).toLowerCase() !== path.resolve(expected).toLowerCase()) {
        throw new Error(`挂载到了错误目录：${source.uri}，预期 ${expected}`)
      }
      console.log(`[perf-real] 已挂载 ${name}: ${source.id}`)
      const startedAt = Date.now()
      const result = await evalPage(wc, `return await window.reader.library.scan(${JSON.stringify(source.id)})`)
      const elapsedMs = Date.now() - startedAt
      scans.push({ name, sourceId: source.id, elapsedMs, result })
      console.log(`[perf-real] 扫描完成 ${name}: ${elapsedMs}ms :: ${JSON.stringify(result)}`)
    }

    const events = await evalPage(wc, `return { events: window.__perfScanEvents ?? [], longTasks: window.__perfLongTasks ?? [], error: window.__perfLongTaskError ?? null }`)
    const books = await evalPage(wc, `return await window.reader.library.list()`)
    const sources = await evalPage(wc, `return await window.reader.sources.list()`)

    const perSource = DIRS.map((name) => {
      const scan = scans.find((item) => item.name === name)
      const inv = inventory[name]
      return {
        name,
        root: inv.root,
        files: inv.files,
        bytes: inv.bytes,
        byExt: inv.byExt,
        sourceId: scan?.sourceId ?? null,
        scannedBooks: scan?.result?.scanned ?? null,
        comic: scan?.result?.comic ?? null,
        novel: scan?.result?.novel ?? null,
        unsupported: scan?.result?.unsupported ?? null,
        pending: scan?.result?.pending ?? null,
        scanMs: scan?.elapsedMs ?? null
      }
    })

    const totalScanMs = scans.reduce((sum, item) => sum + item.elapsedMs, 0)
    const manifest = {
      generatedAt: new Date().toISOString(),
      library: LIBRARY,
      dataDir: DATA,
      userData: USERDATA,
      sources,
      perSource,
      total: {
        files: perSource.reduce((sum, item) => sum + item.files, 0),
        bytes: perSource.reduce((sum, item) => sum + item.bytes, 0),
        books: books.length,
        scanMs: totalScanMs
      },
      scanEvents: events.events,
      scanLongTasks: events.longTasks,
      longTaskObserverError: events.error
    }
    fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2), 'utf8')
    console.log(`[perf-real] manifest: ${MANIFEST}`)
    console.log(`[perf-real] sources=${sources.length} books=${books.length} totalScanMs=${totalScanMs} longTasks=${events.longTasks.length}`)
  } catch (error) {
    console.error(`[perf-real] 失败：${String(error && error.stack ? error.stack : error)}`)
    app.exit(1)
    return
  }
  app.exit(0)
})
