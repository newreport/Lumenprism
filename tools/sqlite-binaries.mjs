/**
 * better-sqlite3 原生模块的 ABI 切换。
 *
 * 同一个 .node 文件只能被一种运行时加载：
 *  - Node 22（verify / qa 脚本）      NODE_MODULE_VERSION 127
 *  - Electron 39（打包后的应用）      NODE_MODULE_VERSION 130（以 electron/package.json 为准）
 *
 * 约定：
 *  - `node_modules/better-sqlite3/build/Release/better_sqlite3.node` 留给 Electron；
 *  - `.tmp/native/better_sqlite3-node.node` 留给 Node 测试进程（sqliteStore 显式加载）。
 *
 * `npm run sqlite:electron` 在打包前执行：先把当前的 Node 版留到 .tmp，再下载 Electron 版。
 * `npm run sqlite:node` 在需要跑 Node 测试时执行：下载 Node 版并存到 .tmp（不覆盖 Electron 版时也能跑）。
 */

import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'

const root = process.cwd()
const moduleDir = path.join(root, 'node_modules', 'better-sqlite3')
const targetBinary = path.join(moduleDir, 'build', 'Release', 'better_sqlite3.node')
const nodeBinary = path.join(root, '.tmp', 'native', 'better_sqlite3-node.node')
const installBin = path.join(root, 'node_modules', 'prebuild-install', 'bin.js')

if (!fs.existsSync(moduleDir)) {
  console.error('better-sqlite3 还没安装，先在项目根执行 npm install')
  process.exit(1)
}
if (!fs.existsSync(installBin)) {
  console.error('找不到 prebuild-install；请先 npm install')
  process.exit(1)
}

function electronVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), 'utf8')).version
  } catch {
    return '33.4.11'
  }
}

function install(runtime, target) {
  /*
   * 不能写死 --arch=x64：macOS runner 有 arm64（macos-14+），
   * 下载 x64 预编译会在 arm64 上加载失败。跟随当前 Node 的架构。
   */
  const result = spawnSync(
    process.execPath,
    [installBin, `--runtime=${runtime}`, `--target=${target}`, `--arch=${process.arch}`],
    { cwd: moduleDir, stdio: 'inherit', env: { ...process.env } }
  )
  if (result.status !== 0) {
    console.error(`[sqlite] ${runtime} 预编译下载失败（target=${target} arch=${process.arch}）`)
    process.exit(result.status ?? 1)
  }
}

const mode = process.argv[2] === 'node' ? 'node' : 'electron'

if (mode === 'node') {
  install('node', process.versions.node)
  fs.mkdirSync(path.dirname(nodeBinary), { recursive: true })
  fs.copyFileSync(targetBinary, nodeBinary)
  console.log(`[sqlite] Node 版已就位：${nodeBinary}`)
} else {
  // npm install 默认下载 Node 版；第一次切 Electron 前先把它留作测试用二进制
  if (!fs.existsSync(nodeBinary) && fs.existsSync(targetBinary)) {
    fs.mkdirSync(path.dirname(nodeBinary), { recursive: true })
    fs.copyFileSync(targetBinary, nodeBinary)
    console.log(`[sqlite] 已保留 Node 版：${nodeBinary}`)
  }
  install('electron', electronVersion())
  console.log(`[sqlite] Electron 版已就位：${targetBinary}`)
}
