/**
 * 打包产物冒烟：真的启动 dist\win-unpacked\Lumenprism.exe，确认应用能起来。
 *
 * 为什么必须单独测：
 * webdav@5 是纯 ESM 包，Electron 主进程产物是 CommonJS。
 * 这个问题在 typecheck / build / verify（都不真正跑主进程）里全都看不出来，
 * 只有真正启动打包后的 exe 才会暴露 —— 一旦踩到，应用直接起不来。
 *
 * 判据（从弱到强）：
 *  1. 进程存活（exitCode 仍为 null）
 *  2. stdout 里出现 [data] / [cache] 启动日志 —— 说明 bootstrap 跑到了
 *  3. CDP /json/list 能查到渲染页面 —— 说明**窗口真的画出来了**
 *     （标题应为「棱光 · 阅读」；只判进程存活的话，主进程崩了但残留进程
 *      还活着也会误判为通过）
 *  4. 启动日志里没有模块加载错误（ERR_REQUIRE_ESM 之类）
 *  5. 数据根落在临时目录，没碰用户真实书库
 *
 * 两个必须注意的坑（都踩过）：
 *  - ELECTRON_RUN_AS_NODE 是**存在性检查**，父进程里它是 "1" 时，
 *    把它设成空字符串也会让 Electron 以 Node 模式启动 —— 表现为
 *    「进程秒退、exitCode=0、无任何日志」，看起来像 exe 起不来，其实不是。
 *    必须 delete 掉，而不是赋空串。
 *  - Electron 不认 --user-data-dir 之外的自定义参数；但 --user-data-dir
 *    本身可用，用它隔离单实例锁，否则用户正在跑的正式版会让本脚本抢不到锁、
 *    直接退出（表现为「exe 起不来」）。
 */
const { spawn, execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

const REPO = path.resolve(__dirname, '..')
const EXE = path.join(REPO, 'dist', 'win-unpacked', 'Lumenprism.exe')
// 数据根用环境变量指到临时目录：绝对不碰用户的真实书库。
const QA_DATA = path.join(REPO, '.tmp', 'qa-exe-data')
// userData 隔离单实例锁：用户正式跑着的实例会让本脚本抢不到锁直接退出。
const QA_USER_DATA = path.join(REPO, '.tmp', 'qa-exe-userdata')
const CDP_PORT = 9333
// 第二轮换一个端口：第一轮被 taskkill 之后 9333 会留在 TIME_WAIT，
// 同一轮次复用会让 devtools_http_handler 报 `bind() ... 只允许使用一次`，
// 于是「进程活着、窗口在、CDP 查不到页面」。见 2026-12-13 的实测记录。
const CDP_PORT_CLEAN = 9347
const EXPECTED_TITLE = '棱光 · 阅读'

let failures = 0
function check(name, ok, detail = '') {
  if (!ok) failures += 1
  console.log(`[exe] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 查 CDP 的页面列表；端口没起来返回 null。 */
function queryCdp(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/json/list', timeout: 4000 }, (res) => {
      let body = ''
      res.on('data', (chunk) => { body += chunk })
      res.on('end', () => {
        try { resolve(JSON.parse(body)) } catch { resolve(null) }
      })
    })
    req.on('error', () => resolve(null))
    req.on('timeout', () => { req.destroy(); resolve(null) })
  })
}

/**
 * 通过 CDP 在页面里求值。
 * 比看 CDP 的 title 字段可靠：页面刚创建时 title 还是 index.html，
 * 要等 React 挂载、document.title 被改写后才拿得到真实标题。
 */
function evaluateInPage(wsUrl, expression, timeoutMs = 8000) {
  return new Promise((resolve) => {
    let socket
    try {
      socket = new WebSocket(wsUrl)
    } catch {
      resolve(null)
      return
    }
    const timer = setTimeout(() => {
      try { socket.close() } catch { /* 已关闭 */ }
      resolve(null)
    }, timeoutMs)
    socket.onopen = () => {
      socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }))
    }
    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data))
        if (msg.id === 1) {
          clearTimeout(timer)
          try { socket.close() } catch { /* 已关闭 */ }
          resolve(msg.result?.result?.value ?? null)
        }
      } catch {
        /* 忽略非 JSON 帧 */
      }
    }
    socket.onerror = () => {
      clearTimeout(timer)
      resolve(null)
    }
  })
}

/** 枚举系统里存活的 Lumenprism.exe 进程数（GBK 输出，用 TextDecoder 解）。 */
function countProcesses() {
  try {
    const raw = execFileSync(
      'tasklist.exe',
      ['/FI', 'IMAGENAME eq Lumenprism.exe', '/NH', '/FO', 'CSV'],
      { encoding: 'buffer' }
    )
    const text = new TextDecoder('gbk').decode(raw)
    return text.split('\n').filter((line) => line.includes('Lumenprism.exe')).length
  } catch {
    return -1
  }
}

/**
 * 杀干净所有 Lumenprism.exe 并**等它们真的消失**（第十三批修 qa:exe 第 2 轮红）。
 *
 * 原来的写法是 `taskkill /F /IM` + 固定 sleep(1500)。实测不够：
 * taskkill 返回时进程还在退出流程里，第 2 轮照样启动、抢同一个数据根里的
 * SQLite 文件，于是第二轮报 `SqliteError: disk I/O error / SQLITE_IOERR_TRUNCATE`
 * —— 报错长得像产品坏了（数据库打不开），其实是**上一轮的进程还攥着库**。
 * 这里改成「杀 → 轮询进程数 → 到 0 才算清场」，给进程一个真的退出的窗口。
 */
async function killAllAndWait(maxMs = 15000) {
  const deadline = Date.now() + maxMs
  while (Date.now() < deadline) {
    try {
      execFileSync('taskkill.exe', ['/F', '/IM', 'Lumenprism.exe'], { stdio: 'ignore' })
    } catch {
      /* 没有进程可杀 */
    }
    await sleep(400)
    if (countProcesses() === 0) return true
  }
  return countProcesses() === 0
}

/**
 * 直接读 exe 里的 fuse wire，断言关键开关是「禁用」。
 *
 * 不依赖行为推断 —— 行为断言（脏环境能启动）已经覆盖了，
 * 但二进制层面的断言能挡住「重新打包时漏掉 fuses 配置」这类回归。
 *
 * fuse wire 是一串单字符：'0'=DISABLE(48)、'1'=ENABLE(49)、'r'=REMOVED(114)，
 * 前面跟一段哨兵字符串定位。索引顺序见 @electron/fuses 的 FuseV1Options。
 */
function readFuseWire(exePath) {
  const SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'
  const FUSE_NAMES = [
    'RunAsNode',
    'EnableCookieEncryption',
    'EnableNodeOptionsEnvironmentVariable',
    'EnableNodeCliInspectArguments',
    'EnableEmbeddedAsarIntegrityValidation',
    'OnlyLoadAppFromAsar',
    'LoadBrowserProcessSpecificV8Snapshot',
    'GrantFileProtocolExtraPrivileges'
  ]
  try {
    const buf = fs.readFileSync(exePath)
    const idx = buf.indexOf(SENTINEL, 0, 'latin1')
    if (idx < 0) return null
    // sentinel 之后：版本字符、长度字符，然后才是 fuse 状态字符
    const wireStart = idx + SENTINEL.length + 2
    const states = []
    for (let i = 0; i < FUSE_NAMES.length; i += 1) {
      states.push(buf[wireStart + i])
    }
    const map = {}
    FUSE_NAMES.forEach((name, i) => { map[name] = states[i] })
    return map
  } catch {
    return null
  }
}

/**
 * 启动一轮 exe 并观察。
 * @param {object} opts
 * @param {Record<string,string|undefined>} opts.env 传给子进程的环境
 * @param {string[]} opts.args 命令行参数
 * @param {number} opts.timeoutMs 等待窗口出现的上限
 */
async function runOnce(opts) {
  const port = opts.port ?? CDP_PORT
  const child = spawn(EXE, opts.args, {
    cwd: path.dirname(EXE),
    env: opts.env,
    // 用 pipe 而不是 ignore：要读 stdout 里的 [data]/[cache] 启动日志。
    // Electron 是 GUI 子系统程序，但 stdout 管道依然能拿到 console 输出。
    stdio: ['ignore', 'pipe', 'pipe']
  })

  let output = ''
  child.stdout?.on('data', (chunk) => { output += String(chunk) })
  child.stderr?.on('data', (chunk) => { output += String(chunk) })

  let exited = null
  child.on('exit', (code, signal) => { exited = { code, signal } })

  // 打包后的 exe 启动 + 首屏渲染要几秒，轮询 CDP 而不是死等固定时间。
  // 注意：CDP 的 target.title 在页面刚建时是 index.html，要等 React 挂载后
  // 才会变成「棱光 · 阅读」—— 所以不能一查到 page 就 break。
  const deadline = Date.now() + opts.timeoutMs
  let page = null
  while (Date.now() < deadline) {
    if (exited !== null) break
    const targets = await queryCdp(port)
    const pages = (targets ?? []).filter((t) => t.type === 'page')
    if (pages.length > 0) {
      const titled = pages.find((t) => t.title === EXPECTED_TITLE)
      if (titled !== undefined) {
        page = titled
        break
      }
      page = pages[0]
    }
    await sleep(600)
  }

  // ── 在杀进程之前取所有证据 ────────────────────────────────────────────
  // 顺序很关键：一旦 taskkill，exit 事件就会触发（强制终止 → code=1），
  // 把「我杀死的」误判成「它自己崩了」。
  const alive = exited === null && child.exitCode === null
  const exitSnapshot = exited
  const outputSnapshot = output

  // 往里钻一层：确认 React 真的挂载了（DOM 里有内容），而不只是空壳页面。
  //
  // 标题和 DOM 挂载是异步的：CDP 报出正确 title 时，React 可能还没 commit，
  // #root 仍然是空的。所以这里要轮询重试，而不是查一次就下结论。
  let dom = null
  if (page !== null) {
    const domDeadline = Date.now() + 15000
    while (Date.now() < domDeadline) {
      const raw = await evaluateInPage(
        page.webSocketDebuggerUrl,
        'JSON.stringify({ title: document.title, rootChildren: (document.getElementById("root")||{}).childElementCount || 0, text: (document.body.innerText||"").slice(0,120) })'
      )
      try { dom = JSON.parse(String(raw)) } catch { dom = null }
      if (dom !== null && dom.rootChildren > 0) break
      await sleep(600)
    }
  }

  // ── 收尾 ─────────────────────────────────────────────────────────────
  // 把窗口关掉，否则会跟下一轮抢单实例锁。
  // 端口要等它真的释放，否则下一轮 CDP 查询会读到上一轮的残留 target。
  // 进程要等它真的消失，否则下一轮会撞同一个 SQLite 文件（第十三批的根因）。
  await killAllAndWait()
  try { child.kill() } catch { /* 已经死了 */ }

  // 确认 CDP 端口已释放（下一轮要复用它）
  for (let i = 0; i < 20; i += 1) {
    const leftover = await queryCdp(port)
    if (leftover === null || leftover.length === 0) break
    await sleep(300)
  }

  return { alive, exit: exitSnapshot, output: outputSnapshot, page, dom }
}

if (!fs.existsSync(EXE)) {
  console.log('[exe] FAIL 产物不存在，请先 npm run dist')
  process.exit(1)
}

;(async () => {
  // 清场：上一轮残留的进程会占着单实例锁，让本轮直接退出。
  // 第十三批：改成「杀到进程数归 0」，不再靠固定 sleep 赌它退干净。
  if (!(await killAllAndWait())) {
    console.log('[exe] WARN 仍有 Lumenprism.exe 残留，后续断言可能被上一轮进程污染')
  }

  fs.rmSync(QA_DATA, { recursive: true, force: true })
  fs.mkdirSync(QA_DATA, { recursive: true })
  fs.rmSync(QA_USER_DATA, { recursive: true, force: true })
  fs.mkdirSync(QA_USER_DATA, { recursive: true })

  // ── 第 1 轮：脏环境 ────────────────────────────────────────────────────
  // 故意保留 ELECTRON_RUN_AS_NODE=1 与 NODE_OPTIONS，模拟「用户在自己电脑上
  // 双击 exe」的真实环境。这两个变量会让 Electron 以纯 Node 模式启动，
  // 表现为进程秒退、退出码 0、无任何日志 —— 用户眼里就是「一点就没」。
  //
  // 打包时用 Electron Fuses 烧掉了 RunAsNode 后门，所以现在必须能扛住。
  const dirtyEnv = {
    ...process.env,
    LUMENPRISM_DATA_DIR: QA_DATA,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_OPTIONS: '--max-old-space-size=2048'
  }
  const dirty = await runOnce({
    env: dirtyEnv,
    args: [`--user-data-dir=${QA_USER_DATA}`, `--remote-debugging-port=${CDP_PORT}`],
    timeoutMs: 30000
  })
  check(
    '脏环境下也能启动（ELECTRON_RUN_AS_NODE 后门已烧掉）',
    dirty.alive && dirty.page !== null && dirty.page.title === EXPECTED_TITLE,
    dirty.exit !== null
      ? `已退出 code=${dirty.exit.code} signal=${dirty.exit.signal}`
      : `标题：${dirty.page?.title ?? '(无页面)'}`
  )

  // 二进制层面的断言：fuse 位确实是「禁用」。
  // 行为断言管「现在没问题」，这条管「下次重新打包别把 fuses 配置弄丢了」。
  const fuses = readFuseWire(EXE)
  check(
    'fuse: RunAsNode 已禁用',
    fuses !== null && fuses.RunAsNode === 48,
    fuses === null ? '没找到 fuse wire' : `RunAsNode=${fuses.RunAsNode}（48=禁用）`
  )
  check(
    'fuse: NODE_OPTIONS 环境变量已禁用',
    fuses !== null && fuses.EnableNodeOptionsEnvironmentVariable === 48,
    fuses === null ? '没找到 fuse wire' : `值=${fuses.EnableNodeOptionsEnvironmentVariable}（48=禁用）`
  )

  // 打包产物里 webdav 必须走动态 import —— 这是当初应用起不来的根因：
  // webdav@5 是纯 ESM（"type": "module"），顶层 import 被 Rollup 外部化成
  // require('webdav')，运行时抛 ERR_REQUIRE_ESM。
  // typecheck / build / verify 全都看不出来，只有真跑才暴露。
  const bundle = fs.readFileSync(path.join(REPO, 'dist', 'win-unpacked', 'resources', 'app.asar'))
  const bundleText = bundle.toString('latin1')
  const dynamicCount = (bundleText.match(/await import\(["']webdav["']\)/g) ?? []).length
  const requireCount = (bundleText.match(/require\(["']webdav["']\)/g) ?? []).length
  check(
    '打包产物里 webdav 走动态 import（无 require ESM）',
    dynamicCount > 0 && requireCount === 0,
    `动态 import ${dynamicCount} 处 / require ${requireCount} 处`
  )

  // 第十二批瘦身把三个渲染层专属包（three / @react-three/fiber / zustand 等）
  // 从 node_modules 排除了。它们在 vite 里是**内联**进 lazy chunk 的（three 落在
  // coverTextures-*.js），运行时不该再出现任何 require / import 到这些包 ——
  // 一旦哪天有人把它们写回主进程或外部化，这里先红，而不是等用户点开 3D 书库白屏。
  const EXCLUDED = ['three', '@react-three/fiber', 'react-reconciler', 'its-fine', 'react-use-measure', 'zustand']
  const requireHits = EXCLUDED.flatMap((name) => {
    const pattern = new RegExp(`require\\(["']${name.replace('/', '\\/')}["']\\)`, 'g')
    return (bundleText.match(pattern) ?? []).map(() => name)
  })
  check(
    '渲染层专属包没有被外部化成 require（three / fiber / zustand 等 6 个）',
    requireHits.length === 0,
    requireHits.length === 0 ? '0 处' : requireHits.join(', ')
  )

  // ── 第 2 轮：干净环境，跑完整断言 ─────────────────────────────────────
  // 两轮用**不同的 userData 目录**：同一个目录复用时，第 1 轮被 taskkill 掉之后
  // Chromium 的 `lockfile` 句柄会在系统里多悬一会儿（杀毒/索引器扫描），第二轮
  // 起来就撞 `Lock file can not be created! Error code: 32` 并以 code=0 秒退。
  // 实测（2026-12-13）第 1 轮永远 PASS、第 2 轮稳定 6 项失败，产物本身是好的：
  // 手工用独立 userData + 独立 CDP 端口启动，标题与窗口都正常。
  const CLEAN_USER_DATA = path.join(REPO, '.tmp', 'qa-exe-userdata-clean')
  fs.rmSync(CLEAN_USER_DATA, { recursive: true, force: true })
  fs.mkdirSync(CLEAN_USER_DATA, { recursive: true })
  /*
   * 数据根也要换一份（第十三批的第二个根因）。
   * 两轮共用 `.tmp/qa-exe-data` 时，第 1 轮的 SQLite 库刚被 taskkill 掐断，
   * 第 2 轮开同一个库会报 `SqliteError: disk I/O error / SQLITE_IOERR_TRUNCATE`
   * —— 脚本把它当成「产品打不开数据库」判红，实际只是两轮抢同一个文件。
   * 换库之后第 2 轮是真正的「干净环境」。
   */
  const QA_DATA_CLEAN = path.join(REPO, '.tmp', 'qa-exe-data-clean')
  fs.rmSync(QA_DATA_CLEAN, { recursive: true, force: true })
  fs.mkdirSync(QA_DATA_CLEAN, { recursive: true })
  const env = {
    ...process.env,
    LUMENPRISM_DATA_DIR: QA_DATA_CLEAN
  }
  // 关键：delete，不是赋空串（Electron 做的是存在性检查）
  delete env.ELECTRON_RUN_AS_NODE
  delete env.NODE_OPTIONS

  const { alive, exit, output, page, dom } = await runOnce({
    env,
    port: CDP_PORT_CLEAN,
    args: [`--user-data-dir=${CLEAN_USER_DATA}`, `--remote-debugging-port=${CDP_PORT_CLEAN}`],
    timeoutMs: 40000
  })

  check(
    '打包后的 exe 起来了（进程未退出）',
    alive,
    exit !== null ? `已退出 code=${exit.code} signal=${exit.signal}` : '存活'
  )

  // 进程数是辅助信号：Electron 是多进程（主/渲染/GPU/utility），数量对不上，
  // 只打印不作为硬判据。
  const procCount = countProcesses()
  console.log(`[exe] INFO 系统内 Lumenprism.exe 进程数：${procCount}`)

  check(
    `渲染窗口真的加载出来了（标题「${EXPECTED_TITLE}」）`,
    page !== null && page.title === EXPECTED_TITLE,
    page === null ? 'CDP 没查到页面' : `标题：${page.title}`
  )

  // 再往里钻一层：确认 React 真的挂载了（DOM 里有内容），而不只是空壳页面
  check(
    'React 应用已挂载到 #root',
    dom !== null && dom.rootChildren > 0,
    dom === null ? 'CDP 求值失败' : `root 子节点 ${dom.rootChildren}，正文「${dom.text}」`
  )

  const hasDataLog = /\[data\]\s+source=/.test(output)
  const hasCacheLog = /\[cache\]\s+cacheDir=/.test(output)
  check('主进程 bootstrap 跑完了（有 [data] 日志）', hasDataLog, hasDataLog ? '' : output.slice(0, 300))
  check('缓存根解析成功（有 [cache] 日志）', hasCacheLog, hasCacheLog ? '' : output.slice(0, 300))

  const crashed = /App threw an error during load|ERR_REQUIRE_ESM|Cannot find module|MODULE_NOT_FOUND/.test(output)
  check('启动过程没有抛模块加载错误', !crashed, crashed ? output.slice(0, 500) : '无')

  // 数据根必须落在临时目录，不能碰用户真实书库
  const usedQaData = fs.existsSync(path.join(QA_DATA_CLEAN, 'cache')) || fs.existsSync(path.join(QA_DATA, 'cache'))
  check('数据根指向临时目录（没碰真实书库）', usedQaData, QA_DATA_CLEAN)

  // 关键：确认真的用的是临时数据根，而不是回退到了程序目录的 data/
  const dataLine = output.split('\n').find((line) => line.includes('[data] source='))
  const pointedToQa =
    dataLine !== undefined &&
    (dataLine.includes(path.basename(QA_DATA_CLEAN)) || dataLine.includes(path.basename(QA_DATA)))
  check('启动日志确认数据根 = 临时目录', pointedToQa, dataLine ?? '（无 [data] 日志）')

  if (!alive || page === null || page.title !== EXPECTED_TITLE) {
    console.log('[exe] 输出片段:\n' + output.slice(0, 2000))
  }

  console.log(failures === 0 ? '[exe] RESULT 全部通过' : `[exe] RESULT ${failures} 项失败`)
  process.exit(failures === 0 ? 0 : 1)
})()
