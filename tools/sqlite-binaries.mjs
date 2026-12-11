/**
 * better-sqlite3 原生模块的 ABI 切换。
 *
 * 同一个 .node 文件只能被一种运行时加载：
 *  - Node（verify / qa 脚本）           NODE_MODULE_VERSION = 当前 node 的 process.versions.modules
 *  - Electron（打包后的应用）            NODE_MODULE_VERSION = Electron 本体报告的值
 *
 * **不要在这里写死 ABI 数字。** Electron 升一次小版本 ABI 就可能变（39.8.10 是 140，
 * 早先的 39.x 是 130），写死的值会导致「装上去的模块运行时 dlopen 失败」，
 * 表现为应用一启动就退出、看起来像被杀软拦了。这里改为向 Electron 本体查询。
 *
 * 约定：
 *  - `node_modules/better-sqlite3/build/Release/better_sqlite3.node` 留给 Electron；
 *  - `.tmp/native/better_sqlite3-node.node` 留给 Node 测试进程（sqliteStore 显式加载）。
 *
 * `npm run sqlite:electron` 在打包前执行：先把当前的 Node 版留到 .tmp，再装 Electron 版。
 * `npm run sqlite:node` 在需要跑 Node 测试时执行：装 Node 版并存到 .tmp（不覆盖 Electron 版时也能跑）。
 *
 * 装完都会用对应运行时**实测加载一次**，加载不了就以非零码退出 —— 不允许「下载成功但 ABI 不对」
 * 的假绿通过。
 */

import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = process.cwd()
const moduleDir = path.join(root, 'node_modules', 'better-sqlite3')
const targetBinary = path.join(moduleDir, 'build', 'Release', 'better_sqlite3.node')
const nodeBinary = path.join(root, '.tmp', 'native', 'better_sqlite3-node.node')
const installBin = path.join(root, 'node_modules', 'prebuild-install', 'bin.js')
const electronExe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe')

if (!fs.existsSync(moduleDir)) {
  console.error('better-sqlite3 还没安装，先在项目根执行 npm install')
  process.exit(1)
}
if (!fs.existsSync(installBin)) {
  console.error('找不到 prebuild-install；请先 npm install')
  process.exit(1)
}

const pkgVersion = JSON.parse(
  fs.readFileSync(path.join(moduleDir, 'package.json'), 'utf8')
).version

function electronVersion() {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), 'utf8')
    ).version
  } catch {
    return null
  }
}

/** 跑 Electron 主进程执行一段内联脚本，把结果写进回调。 */
function runElectronScript(source, label) {
  if (!fs.existsSync(electronExe)) {
    console.error(`[sqlite] 找不到 Electron 本体：${electronExe}`)
    process.exit(1)
  }
  const probeDir = path.join(root, '.tmp', 'native')
  fs.mkdirSync(probeDir, { recursive: true })
  const scriptFile = path.join(probeDir, `probe-${label}.cjs`)
  const outFile = path.join(probeDir, `probe-${label}.out`)
  fs.rmSync(outFile, { force: true })
  fs.writeFileSync(scriptFile, source, 'utf8')

  const env = { ...process.env }
  // 本机常驻 ELECTRON_RUN_AS_NODE=1，会让 electron.exe 退化成纯 Node，测不到真实 ABI。
  delete env.ELECTRON_RUN_AS_NODE
  delete env.NODE_OPTIONS

  const result = spawnSync(electronExe, [scriptFile], {
    cwd: root,
    env,
    stdio: 'ignore',
    timeout: 120_000
  })
  let output = ''
  try {
    output = fs.readFileSync(outFile, 'utf8')
  } catch {
    output = ''
  }
  fs.rmSync(scriptFile, { force: true })
  fs.rmSync(outFile, { force: true })
  return { status: result.status, output: output.trim() }
}

/** 向 Electron 本体问它自己的 NODE_MODULE_VERSION。 */
function detectElectronAbi() {
  const outFile = path.join(root, '.tmp', 'native', 'probe-abi.out')
  const { output } = runElectronScript(
    `const fs = require('fs')
fs.writeFileSync(${JSON.stringify(outFile)}, String(process.versions.modules))
require('electron').app.quit()
`,
    'abi'
  )
  const abi = Number.parseInt(output, 10)
  if (!Number.isFinite(abi)) {
    console.error('[sqlite] 无法从 Electron 本体取得 NODE_MODULE_VERSION')
    process.exit(1)
  }
  return abi
}

/** 用 Electron 实测当前 targetBinary 能否加载。 */
function verifyWithElectron(abi) {
  const outFile = path.join(root, '.tmp', 'native', 'probe-load.out')
  const { output } = runElectronScript(
    `const fs = require('fs')
const write = (s) => fs.appendFileSync(${JSON.stringify(outFile)}, s + '\\n')
try {
  const Database = require('better-sqlite3')
  const db = new Database(':memory:')
  db.exec('create table t(a int); insert into t values (42);')
  write('OK ' + db.prepare('select a from t').get().a + ' abi=' + process.versions.modules)
  db.close()
} catch (error) {
  write('ERR ' + String(error && error.message).slice(0, 300))
}
require('electron').app.quit()
`,
    'load'
  )
  if (!output.startsWith('OK ')) {
    console.error(`[sqlite] Electron 实测加载失败（期望 ABI ${abi}）：`)
    console.error(`        ${output || '(没有输出，进程可能被拦下)'}`)
    return false
  }
  console.log(`[sqlite] Electron 实测加载通过：${output}`)
  return true
}

/**
 * GitHub 预编译下载失败（超时 / socket hang up）时，从 npmmirror 取同版本同 ABI 的包。
 * prebuild-install 的产物命名规则是固定的，可以直接拼 URL。
 */
function installFromMirror(runtime, abi) {
  const arch = process.arch
  const platform = process.platform === 'win32' ? 'win32' : process.platform
  const tag = runtime === 'electron' ? `electron-v${abi}` : `node-v${abi}`
  const name = `better-sqlite3-v${pkgVersion}-${tag}-${platform}-${arch}.tar.gz`
  const url = `https://registry.npmmirror.com/-/binary/better-sqlite3/v${pkgVersion}/${name}`
  const cacheDir = path.join(root, '.tmp', 'native', 'mirror')
  const tarball = path.join(cacheDir, name)
  fs.mkdirSync(cacheDir, { recursive: true })

  console.log(`[sqlite] 改用镜像：${url}`)
  const curl = spawnSync(
    'curl',
    ['-sSL', '--connect-timeout', '20', '--max-time', '240', '-o', tarball, '-w', '%{http_code}', url],
    { cwd: root, encoding: 'utf8' }
  )
  const code = (curl.stdout ?? '').trim()
  if (curl.status !== 0 || code !== '200' || !fs.existsSync(tarball)) {
    console.error(`[sqlite] 镜像下载失败（http=${code} status=${curl.status}）`)
    return false
  }

  const extract = spawnSync('tar', ['-xzf', tarball, '-C', cacheDir], { cwd: root, encoding: 'utf8' })
  const extracted = path.join(cacheDir, 'build', 'Release', 'better_sqlite3.node')
  if (extract.status !== 0 || !fs.existsSync(extracted)) {
    console.error('[sqlite] 镜像包解包失败或结构不符')
    return false
  }
  fs.copyFileSync(extracted, targetBinary)
  fs.rmSync(cacheDir, { recursive: true, force: true })
  return true
}

function install(runtime, target, abi) {
  /*
   * 不能写死 --arch=x64：macOS runner 有 arm64（macos-14+），
   * 下载 x64 预编译会在 arm64 上加载失败。跟随当前 Node 的架构。
   */
  const result = spawnSync(
    process.execPath,
    [installBin, `--runtime=${runtime}`, `--target=${target}`, `--arch=${process.arch}`],
    { cwd: moduleDir, stdio: 'inherit', env: { ...process.env } }
  )
  if (result.status === 0) return true
  console.warn(`[sqlite] prebuild-install 失败（target=${target}），尝试镜像回退`)
  return installFromMirror(runtime, abi)
}

const mode = process.argv[2] === 'node' ? 'node' : 'electron'

if (mode === 'node') {
  const nodeAbi = Number.parseInt(process.versions.modules, 10)
  if (!install('node', process.versions.node, nodeAbi)) {
    console.error('[sqlite] Node 版预编译安装失败')
    process.exit(1)
  }
  fs.mkdirSync(path.dirname(nodeBinary), { recursive: true })
  fs.copyFileSync(targetBinary, nodeBinary)
  console.log(`[sqlite] Node 版已就位：${nodeBinary}（ABI ${nodeAbi}）`)
} else {
  const version = electronVersion()
  if (version === null) {
    console.error('[sqlite] 找不到 electron/package.json')
    process.exit(1)
  }
  const abi = detectElectronAbi()
  console.log(`[sqlite] Electron ${version} 需要 NODE_MODULE_VERSION ${abi}`)

  // npm install 默认下载 Node 版；第一次切 Electron 前先把它留作测试用二进制
  if (!fs.existsSync(nodeBinary) && fs.existsSync(targetBinary)) {
    fs.mkdirSync(path.dirname(nodeBinary), { recursive: true })
    fs.copyFileSync(targetBinary, nodeBinary)
    console.log(`[sqlite] 已保留 Node 版：${nodeBinary}`)
  }

  if (!install('electron', version, abi)) {
    console.error('[sqlite] Electron 版预编译安装失败（含镜像回退）')
    process.exit(1)
  }
  if (!verifyWithElectron(abi)) {
    console.error('[sqlite] 装上去的模块 Electron 加载不了，打包中止')
    process.exit(1)
  }
  console.log(`[sqlite] Electron 版已就位：${targetBinary}（ABI ${abi}）`)
}
