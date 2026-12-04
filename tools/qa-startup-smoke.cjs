/**
 * 跨平台启动冒烟（B7-T51）。
 *
 * 只做一件事：用真实 Electron 启动 `out/main/index.js`，等到
 * `[startup] 窗口首帧就绪：<n>ms` 就杀掉进程并以 0 退出；否则打印日志尾部并失败。
 *
 * 仓库根已有 `npm run build` 产物时可直接跑：
 *   node tools/qa-startup-smoke.cjs
 * Linux CI 需要 xvfb-run：
 *   xvfb-run -a node tools/qa-startup-smoke.cjs
 */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const REPO = path.resolve(__dirname, '..')
const ENTRY = path.join(REPO, 'apps', 'desktop', 'out', 'main', 'index.js')
const SANDBOX = path.join(REPO, '.tmp', 'ci-startup')
const DATA_DIR = path.join(SANDBOX, 'data')
const USER_DATA = path.join(SANDBOX, 'userdata')
const TIMEOUT_MS = Number(process.env.LUMENPRISM_STARTUP_TIMEOUT_MS ?? 45_000)

if (!fs.existsSync(ENTRY)) {
  console.error(`[startup-smoke] 缺少 ${ENTRY}，先 npm run build`)
  process.exit(2)
}

const electronPath = (() => {
  const resolved = require('electron')
  if (typeof resolved === 'string') return resolved
  const base = path.join(REPO, 'node_modules', 'electron', 'dist')
  if (process.platform === 'win32') return path.join(base, 'electron.exe')
  if (process.platform === 'darwin') return path.join(base, 'Electron.app', 'Contents', 'MacOS', 'Electron')
  return path.join(base, 'electron')
})()

if (!fs.existsSync(electronPath)) {
  console.error(`[startup-smoke] 找不到 Electron 可执行文件：${electronPath}`)
  process.exit(2)
}

fs.rmSync(SANDBOX, { recursive: true, force: true })
fs.mkdirSync(DATA_DIR, { recursive: true })
fs.mkdirSync(USER_DATA, { recursive: true })

const args = [
  path.join(REPO, 'apps', 'desktop'),
  '--no-sandbox',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  `--user-data-dir=${USER_DATA}`
]
const child = spawn(electronPath, args, {
  cwd: REPO,
  env: { ...process.env, LUMENPRISM_DATA_DIR: DATA_DIR },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: process.platform !== 'win32'
})

let output = ''
let finished = false
function finish(code, message) {
  if (finished) return
  finished = true
  if (message) console.log(message)
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' })
    } else if (child.pid !== undefined) {
      process.kill(-child.pid, 'SIGTERM')
    }
  } catch {
    // 进程可能已经退出
  }
  setTimeout(() => process.exit(code), 300).unref()
}

function onChunk(chunk) {
  output += chunk.toString('utf8')
  const match = output.match(/\[startup\] 窗口首帧就绪：(\d+)ms/)
  if (match?.[1] !== undefined) {
    finish(0, `[startup-smoke] 首帧就绪：${match[1]}ms`)
  }
}

child.stdout.on('data', onChunk)
child.stderr.on('data', onChunk)
child.on('error', (error) => {
  finish(1, `[startup-smoke] 启动失败：${String(error)}`)
})
child.on('exit', (code, signal) => {
  if (!finished) {
    const tail = output.trim().split('\n').slice(-12).join('\n')
    finish(1, `[startup-smoke] Electron 提前退出（code=${String(code)} signal=${String(signal)}）\n${tail}`)
  }
})

setTimeout(() => {
  if (finished) return
  const tail = output.trim().split('\n').slice(-12).join('\n')
  finish(1, `[startup-smoke] ${TIMEOUT_MS}ms 内没有看到首帧日志\n${tail}`)
}, TIMEOUT_MS).unref()
