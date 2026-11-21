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
const result = spawnSync(electronPath, args, { stdio: 'inherit', env })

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
process.exit(result.status ?? 1)
