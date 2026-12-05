/**
 * 用真实 Electron 跑一个 harness 脚本（qa-harness5 / qa-harness6 这类）。
 *
 * ── 为什么要多这一层 ────────────────────────────────────────────────────
 * 两个 harness 都是「同进程 require 产品主进程」的范式（`require('electron')`
 * 拿到 `app`，然后在 `app.whenReady()` 里操作真实窗口）。这种脚本**必须由
 * electron 可执行文件启动**：
 *
 *   ✅  electron tools/qa-harness6.cjs
 *   ❌  node     tools/qa-harness6.cjs
 *
 * 后者里 `require('electron')` 返回的是一段**路径字符串**，`app` 是 undefined，
 * 第一行 `app.setPath(...)` 就抛 `Cannot read properties of undefined`。
 *
 * ── 为什么还要单独清一个环境变量 ────────────────────────────────────────
 * 本机（以及不少 CI / IDE 的集成终端）默认带 `ELECTRON_RUN_AS_NODE=1`。
 * 带着它启动 electron，electron 会把自己当成**普通 node** 跑（不建 app、
 * 不开窗口），于是症状和上面那条一模一样：`app` undefined。
 *
 * 这正是「基础设施故障伪装成产品缺陷」的典型 —— 报错在 harness 第 50 行，
 * 看起来像「harness 写坏了」，实际是启动方式不对。所以这里显式删掉该变量，
 * 并在失败信息里写清楚，避免下一个人再花十分钟。
 *
 * ── `qa6` 与 `qa:ui` 为什么都在（别把其中一个"简化"掉）─────────────────
 * 这两条命令**不是重复**，是两个使用场景：
 *
 *   npm run qa6     假定已经 build 过，只跑 harness。
 *                   → **迭代时用**：改一次代码、build 一次，然后连跑五次
 *                     harness 调断言。每次都重新 build 是白丢 40 秒。
 *
 *   npm run qa:ui   `npm run build && npm run qa6`。
 *                   → **门禁 / 交付前用**：不带 build 的门禁验的是**旧产物**，
 *                     改完渲染层代码忘了 build，红/绿都跟你这次的改动无关。
 *
 * 换句话说：`qa6` 快但要求你自己保证产物是新的；`qa:ui` 慢但不需要任何前提。
 * 只留 `qa6` → 交付前会验旧产物；只留 `qa:ui` → 调断言时要多等 5 次 build。
 *
 * 用法：node tools/qa-run-electron.cjs <harness 脚本> [额外参数...]
 */
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const script = process.argv[2]
if (script === undefined) {
  console.error('用法: node tools/qa-run-electron.cjs <harness 脚本> [额外参数...]')
  process.exit(2)
}

// 关键一步：不带这个变量，electron 才会以「应用」身份启动
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

// 普通 node 下 require('electron') 返回可执行文件路径；
// 万一本脚本本身就跑在 electron 里（不该发生），退回 process.execPath。
const resolved = require('electron')
const electronPath = typeof resolved === 'string' ? resolved : process.execPath

const args = [path.resolve(__dirname, '..', script), ...process.argv.slice(3)]
/*
 * 默认补三条「别节流」的 Chromium 开关 —— 这类失败在日志里长得像产品动效坏了：
 *
 *   · `--disable-renderer-backgrounding` / `--disable-background-timer-throttling`
 *     渲染层被判成「后台」时不要降频（自动阅读、无缝切书、翻页全是 rAF 驱动的）；
 *   · `--disable-backgrounding-occluded-windows`
 *     窗口被别的窗口**盖住**时不要当它是后台（夜间跑 QA 时桌面上常有别的窗口）。
 *
 * 注意：最小化仍然会让页面「消失」，这三条挡不住 —— 那一层由 harness 里的
 * 窗口守护（最小化就立即 restore）负责。
 * 需要覆盖时用 LUMENPRISM_QA_ELECTRON_ARGS（会排在默认参数**前面**）。
 */
const DEFAULT_CHROMIUM_ARGS = [
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows'
]
// RDP / 无 GPU 会话里 Electron 会在建窗前崩（0x80000003）。允许用环境变量补启动参数，
// 参数必须放在脚本路径**前面**，否则会被当成应用参数而不是 Chromium switch。
const extraArgs = (process.env.LUMENPRISM_QA_ELECTRON_ARGS ?? '')
  .trim()
  .split(/\s+/)
  .filter((item) => item.length > 0)
const launchArgs = [...DEFAULT_CHROMIUM_ARGS, ...extraArgs, ...args]
const result = spawnSync(electronPath, launchArgs, { stdio: 'inherit', env })

if (result.error !== undefined) {
  console.error(`启动 electron 失败：${String(result.error)}`)
  process.exit(1)
}
if (result.status !== 0 && result.status !== null) {
  console.error(
    `\nharness 退出码 ${result.status} / 信号 ${String(result.signal)}\n` +
      `若报错是 "Cannot read properties of undefined (reading 'setPath')"，` +
      `说明 electron 以 node 身份启动了（ELECTRON_RUN_AS_NODE 未清掉）。`
  )
}

// 部分 Windows 会话里，Electron 进程内的物理删除会停在 delete-pending：
// unlink 返回成功，但目录项要等进程退出才消失。夹具清理不能因此把整轮 QA 判红，
// 由 harness 写出清单，父进程在 Electron 真正退出后删除并复核。
const cleanupFile = path.join(__dirname, '..', '.tmp', 'qa-pdf-cleanup.json')
let exitStatus = result.status ?? 1
if (fs.existsSync(cleanupFile)) {
  let cleanupPaths = []
  try {
    const payload = JSON.parse(fs.readFileSync(cleanupFile, 'utf8'))
    cleanupPaths = Array.isArray(payload.paths) ? payload.paths.filter((item) => typeof item === 'string') : []
  } catch (error) {
    console.error(`清理清单解析失败：${String(error)}`)
    exitStatus = 1
  }
  fs.rmSync(cleanupFile, { force: true })
  for (const target of cleanupPaths) {
    try {
      fs.rmSync(target, { force: true, recursive: true })
    } catch {
      /* 下面统一复核 */
    }
  }
  const deadline = Date.now() + 5000
  const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  while (Date.now() < deadline && cleanupPaths.some((target) => fs.existsSync(target))) sleepSync(100)
  const leftovers = cleanupPaths.filter((target) => fs.existsSync(target))
  console.log(
    leftovers.length === 0
      ? `INFO 夹具清理：${cleanupPaths.length} 个文件已在进程退出后删除`
      : `INFO 夹具清理仍残留：${leftovers.join(', ')}`
  )
  if (leftovers.length > 0) exitStatus = 1
}

process.exit(exitStatus)
