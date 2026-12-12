/**
 * 远程挂载实测（真 Electron + 真 IPC + 真服务器）。
 *
 * 与 `qa:mount` 的分工：
 *  - `qa-mount-flow.cjs` 起一个本机最小 WebDAV，验的是**链路**（挂载 → 扫描 → 移除），
 *    可以在任何机器上复现；
 *  - 本脚本打的是**你这台机器上真实存在的共享**（WebDAV / FTP / SMB），验的是
 *    「协议适配器对着真服务端说话」这一段 —— 端口、认证方式、共享名、防火墙，
 *    这些只有真服器才能暴露。
 *
 * ⚠️ 连接参数**只从环境变量读**，源码里不写任何真实地址、账号或密码：
 *
 *   LP_REMOTE_HOST=10.0.0.17
 *   LP_REMOTE_USER=share
 *   LP_REMOTE_PASS=123456
 *   LP_REMOTE_DAV_PORT=8090
 *   LP_REMOTE_FTP_PORT=2121
 *   LP_REMOTE_SMB_PORT=1445
 *   LP_REMOTE_SMB_SHARE=ShareStation
 *   LP_REMOTE_SMB_DOMAIN=（可空）
 *   LP_REMOTE_APPLY=1   ← 1 = 挂进 LUMENPRISM_DATA_DIR 指向的真库（默认只跑沙箱）
 *
 * 跑法：node tools/qa-run-electron.cjs tools/qa-remote-real.cjs
 */

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const HOST = process.env.LP_REMOTE_HOST ?? ''
const USER = process.env.LP_REMOTE_USER ?? ''
const PASS = process.env.LP_REMOTE_PASS ?? ''
const DAV_PORT = Number(process.env.LP_REMOTE_DAV_PORT ?? '8090')
const FTP_PORT = Number(process.env.LP_REMOTE_FTP_PORT ?? '2121')
const SMB_PORT = Number(process.env.LP_REMOTE_SMB_PORT ?? '1445')
const SMB_SHARE = process.env.LP_REMOTE_SMB_SHARE ?? ''
const SMB_DOMAIN = process.env.LP_REMOTE_SMB_DOMAIN ?? ''
const APPLY = process.env.LP_REMOTE_APPLY === '1'
/** 只跑指定协议（逗号分隔），例如 `webdav` / `webdav,ftp`；不给则全跑。 */
const ONLY = (process.env.LP_REMOTE_ONLY ?? '')
  .split(',')
  .map((item) => item.trim())
  .filter((item) => item.length > 0)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = 0
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`[remote-real] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

if (HOST.length === 0) {
  console.error('[remote-real] 缺 LP_REMOTE_HOST，跳过（不是失败：没给服务器就没什么可测）')
  process.exit(0)
}

if (APPLY) {
  // 真库：不重定向数据根，只把 userData 保持默认，避免把凭据写进沙箱
  console.log(`[remote-real] 目标数据根 = ${process.env.LUMENPRISM_DATA_DIR ?? '(默认)'}`)
} else {
  const DATA = path.join(REPO, '.tmp', 'qa-remote-real-data')
  const USERDATA = path.join(REPO, '.tmp', 'qa-remote-real-userdata')
  for (const dir of [DATA, USERDATA]) {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.mkdirSync(dir, { recursive: true })
  }
  app.setPath('userData', USERDATA)
  process.env.LUMENPRISM_DATA_DIR = DATA
}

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

const CASES = [
  {
    key: 'webdav',
    label: 'WebDAV',
    config: {
      kind: 'webdav',
      host: HOST,
      port: DAV_PORT,
      path: '',
      secure: false,
      username: USER,
      password: PASS,
      label: '实测 WebDAV'
    }
  },
  {
    key: 'ftp',
    label: 'FTP',
    config: {
      kind: 'ftp',
      host: HOST,
      port: FTP_PORT,
      path: '',
      secure: false,
      username: USER,
      password: PASS,
      label: '实测 FTP'
    }
  },
  {
    key: 'smb',
    label: 'SMB',
    config: {
      kind: 'smb',
      host: HOST,
      port: SMB_PORT,
      share: SMB_SHARE,
      path: '',
      username: USER,
      password: PASS,
      ...(SMB_DOMAIN.length > 0 ? { domain: SMB_DOMAIN } : {}),
      label: '实测 SMB'
    }
  }
]

app.whenReady().then(async () => {
  try {
    const win = await waitFor(() => BrowserWindow.getAllWindows()[0] ?? null, 30000, '产品窗口')
    const wc = win.webContents
    win.setOpacity(0)
    win.setPosition(-4000, -4000)
    const evalInPage = (expression) => wc.executeJavaScript(expression, true)
    await waitFor(() => evalInPage('typeof window.reader === "object"').catch(() => false), 20000, 'preload API')

    for (const item of CASES) {
      if (ONLY.length > 0 && !ONLY.includes(item.key)) continue
      if (item.key === 'smb' && SMB_SHARE.length === 0) {
        console.log(`[remote-real] SKIP ${item.label}：没给 LP_REMOTE_SMB_SHARE`)
        continue
      }
      const started = Date.now()
      let probe = null
      try {
        probe = await evalInPage(
          `window.reader.sources.testRemote(${JSON.stringify(item.config)})`
        )
      } catch (error) {
        probe = { ok: false, error: String(error && error.message ? error.message : error) }
      }
      check(
        `${item.label} 连通自检（根目录条目 ≥ 1）`,
        probe !== null && probe.ok === true && Number(probe.entries) >= 1,
        `${Date.now() - started}ms / ${JSON.stringify(probe)}`
      )
      if (!(probe !== null && probe.ok === true)) continue

      let mounted = null
      try {
        mounted = await evalInPage(
          `window.reader.sources.mountRemote(${JSON.stringify(item.config)})`
        )
      } catch (error) {
        mounted = { error: String(error && error.message ? error.message : error) }
      }
      check(
        `${item.label} 挂载成功并出现在源列表`,
        mounted !== null && typeof mounted.id === 'string',
        JSON.stringify(mounted)
      )
      if (!(mounted !== null && typeof mounted.id === 'string')) continue

      const listed = await evalInPage('window.reader.sources.list()')
      check(
        `${item.label} 源列表里能查到它`,
        Array.isArray(listed) && listed.some((source) => source.id === mounted.id),
        JSON.stringify(listed && listed.map((source) => `${source.kind}:${source.label ?? ''}`))
      )

      const scan = await evalInPage(`window.reader.library.scan(${JSON.stringify(mounted.id)})`).catch(
        (error) => ({ error: String(error && error.message ? error.message : error) })
      )
      check(
        `${item.label} 扫描出书目`,
        scan !== null && Number(scan.scanned) >= 1,
        JSON.stringify(scan)
      )
    }

    const books = await evalInPage('window.reader.library.list()')
    check(
      '扫描后书库里有远程书',
      Array.isArray(books) && books.length >= 1,
      `共 ${Array.isArray(books) ? books.length : '?'} 本：${JSON.stringify(
        (Array.isArray(books) ? books : []).slice(0, 5).map((book) => book.title)
      )}`
    )
    const sources = await evalInPage('window.reader.sources.list()')
    console.log(`[remote-real] 当前源：${JSON.stringify(sources && sources.map((s) => `${s.kind}:${s.label ?? ''}`))}`)
    console.log(failed === 0 ? '[remote-real] RESULT 全部通过' : `[remote-real] RESULT ${failed} 项失败`)
  } catch (error) {
    failed += 1
    console.log(`[remote-real] FAIL 脚本异常 :: ${String(error && error.stack ? error.stack : error)}`)
  } finally {
    try {
      app.quit()
    } catch {
      /* 已退出 */
    }
    process.exit(failed === 0 ? 0 : 1)
  }
})
