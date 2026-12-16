/**
 * Web 宿主验证 · 第一段：把局域网 Web 服务真起来，吐出地址与令牌。
 *
 * 为什么单独一个 harness：Web 版必须由**真的主进程**在跑（webServer 在 main 里，
 * 数据、IPC 转发、静态文件都靠它），所以这一段必须在 Electron 主进程里；
 * 而「用真浏览器打开」那一段必须在**浏览器**里，两件事没法在同一个进程做。
 *
 * 输出：`.tmp/web-host-url.json` —— `{ urls, token, directUrl, dataDir }`
 *
 * 跑法（两步都不能省，否则 Web 服务会回 503「缺少渲染层产物」）：
 *   1) `mklink /J .tmp\out apps\desktop\out`：产品主进程用 `app.getAppPath()/out/renderer`
 *      找渲染层产物，而 `electron <script>` 的 `getAppPath()` 是**脚本所在目录**；
 *   2) `node tools/qa-run-electron.cjs .tmp/qa-web-host-shim.cjs`
 *      跑 `.tmp` 里的两行 shim（`require('../tools/qa-web-host.cjs')`），
 *      这样 `getAppPath()` 正好是 `.tmp`，经 junction 命中真实产物。
 *      直接跑 `tools/qa-web-host.cjs` 时 `getAppPath()` 是 `tools`，找不到 `out/renderer`。
 *   环境变量 LP_WEB_ALIVE_MS（默认 240000）控制存活时长，够第二段跑完即可。
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const DATA = path.join(REPO, '.tmp', 'qa-web-host-data')
const USERDATA = path.join(REPO, '.tmp', 'qa-web-host-userdata')
const ALIVE_MS = Number(process.env.LP_WEB_ALIVE_MS ?? '240000')
const OUT = path.join(REPO, '.tmp', 'web-host-url.json')

/**
 * 数据根：默认复用溢出闸门那份镜像（四份语言、447 本书、真实封面），
 * 这样 Web 版打开就有书可看，不用等扫描。`LP_WEB_REUSE_DATA=0` 时重建。
 */
const MIRROR = path.join(REPO, '.tmp', 'qa-resp2-data')
const reuse = process.env.LP_WEB_REUSE_DATA !== '0' && fs.existsSync(path.join(MIRROR, 'lumenprism.db'))
if (!reuse) {
  fs.rmSync(DATA, { recursive: true, force: true })
  fs.mkdirSync(DATA, { recursive: true })
  if (fs.existsSync(MIRROR)) {
    fs.cpSync(MIRROR, DATA, { recursive: true })
  }
}
fs.rmSync(USERDATA, { recursive: true, force: true })
fs.mkdirSync(USERDATA, { recursive: true })
app.setPath('userData', USERDATA)
process.env.LUMENPRISM_DATA_DIR = reuse ? MIRROR : DATA

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await fn()
    if (value) return value
    await sleep(200)
  }
  throw new Error(`等待超时：${label}`)
}

require('../apps/desktop/out/main/index.js')

app.whenReady().then(async () => {
  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 30000, '产品窗口')
    const wc = win.webContents
    win.setOpacity(0)
    win.setPosition(-4000, -4000)
    const evalInPage = (expression) => wc.executeJavaScript(`(async () => { ${expression} })()`, true)
    await waitFor(
      () => evalInPage('return typeof window.reader === "object"').catch(() => false),
      25000,
      'preload API'
    )

    // 打开局域网访问（含 0.0.0.0 绑定），再 start()
    const status = await evalInPage(`
      await window.reader.settings.set({ webServerEnabled: true })
      const started = await window.reader.webServer.start()
      return JSON.stringify(started)
    `)
    const parsed = JSON.parse(status)
    const urls = Array.isArray(parsed.urls) ? parsed.urls : []
    const token = typeof parsed.token === 'string' ? parsed.token : null
    if (!parsed.running || urls.length === 0 || token === null) {
      throw new Error(`Web 服务未就绪：${status}`)
    }
    const base = urls[0].endsWith('/') ? urls[0] : `${urls[0]}/`
    const payload = {
      at: new Date().toISOString(),
      urls,
      tokenLength: token.length,
      token,
      base,
      directUrl: `${base}#/p=${token}`,
      dataDir: process.env.LUMENPRISM_DATA_DIR
    }
    fs.writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
    console.log(`[web-host] 服务已启动：${urls.join(' , ')}（令牌长度 ${token.length}）`)
    console.log(`[web-host] 直达链接已写入 ${OUT}；保持存活 ${Math.round(ALIVE_MS / 1000)}s`)
    await sleep(ALIVE_MS)
  } catch (error) {
    console.error(`[web-host] 失败：${String(error)}`)
    fs.writeFileSync(OUT, `${JSON.stringify({ error: String(error) }, null, 2)}\n`, 'utf8')
  } finally {
    try {
      for (const w of BrowserWindow.getAllWindows()) w.destroy()
    } catch {
      /* 退出阶段忽略 */
    }
    app.exit(0)
  }
})