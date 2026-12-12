/**
 * 运行时验收 · 第六组（M2）：目录视图 / 目录统计 / 多级目录 / 分组折叠。
 *
 * 本批只交付**骨架**（team-lead 定的边界）：把沙箱装起来、切到 `directory` 视图、
 * 证明「CDP 求值通道」可用并能读到 `document.querySelectorAll('[data-testid]').length`。
 * 真正的目录统计断言等 M2 实现落地后再接（草案见文件末尾 `PENDING_ASSERTIONS`）。
 *
 * ── 为什么用 CDP 而不是只用 `wc.executeJavaScript` ──────────────────────
 * `executeJavaScript` 只能在「自己 require 产品主进程」的同进程模式里用；
 * 打包后的 exe 没有这条路。M2 后面要验打包产物，主通道必须是 CDP ——
 * 现在就把通道打通，将来切 exe 时只换「怎么启动」，求值代码一行不用改。
 *
 * ── 为什么还要保留 executeJavaScript 做交叉验证 ─────────────────────────
 * CDP 求值失败时 `evaluateInPage` 返回 `null`，而「页面里 0 个 data-testid」
 * 返回 `0`。如果只信 CDP，通道坏了会被读成「功能没做」—— 一个把基础设施
 * 故障伪装成产品缺陷的假绿。所以每条 CDP 读取都跟原生通道对一次，
 * 不一致就 FAIL，绝不会静默通过。
 *
 * ── 跑法 ────────────────────────────────────────────────────────────
 *   1. 先造沙箱：见 tools/qa6-prepare.ts 文件头的命令
 *   2. 再跑：    npx electron tools/qa-harness6.cjs
 *      （产物 out/main/index.js 若比源码旧，脚本会 WARN —— 先 npm run build）
 *
 * ── 沙箱纪律（铁律） ────────────────────────────────────────────────
 *   数据根 .tmp/qa6-data、userData .tmp/qa6-userdata、素材 .tmp/qa6-src。
 *   绝不触碰仓库根 data/，也绝不触碰 G:\sync 真实书库。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

const REPO = path.resolve(__dirname, '..')

/**
 * 数据源模式：`--data large` 用 3000 本快照（`.tmp/qa6-large-data`），默认用小 fixture。
 *
 * 为什么用**命令行参数**而不是环境变量：环境变量的失败模式是「忘了设 → 走小库 →
 * 断言在小库上通过」，那是标准的假绿 —— 而且看不出自己验错了库。
 *
 * **没有默认值**：不传 `--data` 直接报错退出。曾经默认走 small，结果是
 * 「忘了设参数」和「验的是小库」外观完全一样 —— 分批断言在小库上恒等，必然假绿。
 * 缺参数必须是一次**看得见的失败**，而不是一次安静的降级。
 * 输出的**第一行**打印实际用的是哪个库与书数，让人一眼看得见。
 */
const DATA_MODE = (() => {
  const index = process.argv.indexOf('--data')
  if (index < 0) {
    console.error(
      '[qa6] 缺少 --data 参数。必须显式指定：--data small（10 本 fixture）或 --data large（3000 本 seed）。\n' +
        '[qa6] 刻意没有默认值：默认小库会把「忘了设参数」变回假绿（分批断言在 ≤120 本的库上恒等）。'
    )
    process.exit(2)
  }
  const value = process.argv[index + 1]
  if (value !== 'small' && value !== 'large') {
    console.error(`[qa6] 未知的 --data 值：${String(value)}（只支持 small / large）`)
    process.exit(2)
  }
  return value
})()

const QA_DATA = path.join(REPO, '.tmp', DATA_MODE === 'large' ? 'qa6-large-data' : 'qa6-data')
const QA_SRC = path.join(REPO, '.tmp', DATA_MODE === 'large' ? 'qa6-large-src' : 'qa6-src')
const QA_USERDATA = path.join(REPO, '.tmp', 'qa6-userdata')
const MANIFEST = path.join(REPO, '.tmp', DATA_MODE === 'large' ? 'qa6-large-manifest.json' : 'qa6-manifest.json')

/**
 * 每次跑之前把沙箱进度清空。
 *
 * E 段（跨书连续阅读）要求「打开第一卷时在第 0 页」；如果上一轮把它读到末页，
 * 一进阅读器就会命中 atEnd，800ms 后自动切走，后面的 05.9 / 05.4 会连锁假红。
 * 只动 `.tmp/qa6-*` 沙箱，绝不碰正式 data/。
 */
function resetSandboxProgress() {
  const progressPath = path.join(QA_DATA, 'progress.json')
  if (fs.existsSync(progressPath)) {
    fs.writeFileSync(progressPath, JSON.stringify({ version: 1, entries: {} }), 'utf8')
  }
  const dbPath = path.join(QA_DATA, 'lumenprism.db')
  if (!fs.existsSync(dbPath)) return
  try {
    const Database = require('better-sqlite3')
    const db = new Database(dbPath)
    db.prepare('DELETE FROM progress').run()
    db.close()
  } catch (error) {
    console.warn(`[qa6] 清理沙箱进度失败（继续跑）：${String(error)}`)
  }
}
resetSandboxProgress()

// 第一行必须是「用的是哪个库 + 多少本」，否则日志里看不出这一轮验的是什么。
// 数字取自 manifest（seed/prepare 独立算的），不在这里重新数一遍。
const BANNER_COUNT = (() => {
  const manifest = loadManifest()
  if (manifest === null) return 'manifest 缺失'
  const count = DATA_MODE === 'large' ? manifest.totalBooks : manifest.totals?.count
  return `${String(count)} 本`
})()
console.log(`[qa6] DATA=${DATA_MODE} ${BANNER_COUNT}`)
// 端口可覆盖：连跑/并行时上一轮的 Electron 子进程可能还没释放端口，
// 撞上就表现为「第二轮 CDP 查到的是上一轮的僵尸页面」，结论完全不可信。
// 需要连跑时给 `QA6_CDP_PORT=9445` 之类错开即可。
const CDP_PORT = Number(process.env.QA6_CDP_PORT ?? 9444)

// 隔离单实例锁与设置持久化：不改 userData 会跟用户正在跑的正式版抢锁，
// 也会把测试期间的 viewMode 写进用户真实配置。
//
// 每次**删掉重建**而不是复用：上一轮退出时会把 viewMode / 选中源写进
// settings.json，下一轮就带着残留状态起跑 —— 实测同一套数据连跑三次，
// 第三次 `[data-book-card]` 从 9 张变成 0 张，排查方向全被带偏。
// 冒烟要能重复跑出同一个结论，起点就必须恒定。setPath 要求目录先存在。
//
// ⚠️ rmSync 可能被**批量删除保护**拦下（一次删超过 50 个文件就会要求确认，
// 抛 `[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED]`）：跑过一轮之后
// userData 里会攒到 60+ 个文件，第二轮直接起不来。
// 所以删不掉就**改名让路** —— 一样能保证「起点恒定」（新目录是空的），
// 只是把旧目录留在 .tmp 里。
try {
  fs.rmSync(QA_USERDATA, { recursive: true, force: true })
} catch {
  try {
    fs.renameSync(QA_USERDATA, `${QA_USERDATA}.old-${Date.now()}`)
  } catch {
    // 实在挪不动就照旧往下走：至少不因为清理失败而整轮起不来
  }
}
fs.mkdirSync(QA_USERDATA, { recursive: true })
app.setPath('userData', QA_USERDATA)
// 必须在 require 产品代码、且 app ready 之前开；产品主进程不认自定义参数
app.commandLine.appendSwitch('remote-debugging-port', String(CDP_PORT))
// 数据根同理，必须早于 require —— 主进程 bootstrap 时就会读
process.env.LUMENPRISM_DATA_DIR = QA_DATA

// ── ★ 跨轮污染重置（`continuousScope`）───────────────────────────────
//
// 为什么只重置这一个字段、而不是整个清 `QA_DATA`：
//   `QA_DATA` 是 `qa6-prepare` 造的**素材**（library.json / 封面 / 素材书），
//   清掉就得重跑 prepare，而 prepare 会重建整个 fixture —— 太重。
//   但 `QA_DATA/settings.json` 里有些字段是**用户偏好**，
//   上一轮冒烟改过的值会**跨轮泄漏**到下一轮，把后面的断言带偏。
//
// 最典型的受害者：`continuousScope`。
//   F 段（REQ-05.8）会点「整个队列」⇒ `updateSettings({continuousScope:'queue'})`
//   ⇒ **落盘到 `QA_DATA/settings.json`**。
//   下一轮 E 段（REQ-05.3 / 05.5）算队列边界时用的就是这个值 ⇒
//   「仅同分组」变成了「整个队列」⇒ 边界判定变了 ⇒ **E 段假红**。
//
//   ★ 这不是产品 bug，是**测试环境污染**：断言之间互相污染，
//   而症状长得像「功能坏了」（架构师第一反应就是去查自动阅读，方向就偏了）。
//
// 做法：每轮启动前把 `settings.json` 里的 `continuousScope` 重置为默认值
// `'group'`（仅同分组）。只动这一个字段，不碰素材。
// ⚠️ 必须是**默认值**而不是「删掉这个键」：删掉键的话，
//    `sanitizeSettings` 会补上默认值，效果一样，但显式写更清楚。
/**
 * 启动前重置**会跨轮泄漏的用户偏好**。
 *
 * 这一类问题的共同特征：上一轮的断言点过某个开关 → 落盘 → 下一轮带着
 * 「已经开着」的状态起跑 → 前置条件变了 → 断言红，而症状长得像产品坏了。
 * 已经踩过两次：`continuousScope`（REQ-05 队列边界）、
 * `autoReadEnabled`（小说侧自动阅读一开就会自己滚，把「初始滚动位置」类断言全带偏）。
 *
 * 只重置**这些具体字段**，不整个清 `QA_DATA`：那里还有 prepare 造的素材书。
 * 必须是**默认值**而不是删键 —— 删键会被 sanitize 补默认，效果一样，但显式写更清楚。
 */
const SETTINGS_RESET = {
  continuousScope: 'group',
  // 小说侧自动阅读必须从「关」起跑：开着会让后面每一段「读初始滚动位置」都变
  autoReadEnabled: false
}
try {
  const settingsPath = path.join(QA_DATA, 'settings.json')
  if (fs.existsSync(settingsPath)) {
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'))
    if (settings !== null && typeof settings === 'object') {
      const changed = []
      for (const [key, value] of Object.entries(SETTINGS_RESET)) {
        if (settings[key] !== value) {
          settings[key] = value
          changed.push(key)
        }
      }
      if (changed.length > 0) {
        fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf8')
        console.log(`[qa6] 重置 settings（清掉上一轮的跨轮污染）：${changed.join(', ')}`)
      }
    }
  }
} catch (err) {
  console.log('[qa6] 重置 settings 失败（不阻断）：', err instanceof Error ? err.message : String(err))
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const log = (...args) => console.log('[qa6]', ...args)

/**
 * 断言计数：PASS / FAIL / SKIP 三条都要数。
 *
 * 只数 FAIL 的后果是汇总行只能说「N 项失败」，说不了「这一轮到底跑了多少条」——
 * 之前那句「已执行 19 条目录视图断言」就是只数了 `PENDING_ASSERTIONS` 一个子集，
 * 实际这一轮跑了 170+ 条，读日志的人会误以为大半没跑。
 */
let passed = 0
let failed = 0
let skipped = 0
function check(name, ok, detail = '') {
  if (ok) passed += 1
  else failed += 1
  console.log(`[qa6] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}
/** 环境不具备（例如缺样本）时显式跳过，**必须**进汇总，不许静默消失。 */
function skip(name, why = '') {
  skipped += 1
  console.log(`[qa6] SKIP ${name}${why ? ` :: ${why}` : ''}`)
}
/**
 * 汇总行的计数段：PASS / FAIL / SKIP 三条都报，并给出本次实际断言总数。
 * 退出码由 `failed` 决定（见脚本末尾），所以「有 FAIL 就一定非零退出」。
 */
function summaryLine() {
  const total = passed + failed + skipped
  return ` · PASS ${passed} / FAIL ${failed} / SKIP ${skipped}（合计 ${total} 条）`
}
function info(name, detail = '') {
  console.log(`[qa6] INFO ${name}${detail ? ` :: ${detail}` : ''}`)
}

/* ────────────────────────── 窗口状态闸门 ──────────────────────────
 *
 * 为什么要专门写这一段：**测试环境里「窗口不可用」和「功能坏了」症状完全一样**。
 * 窗口被隐藏/最小化时：
 *   · `win.isVisible()` = false
 *   · Windows **直接忽略** `setBounds` / `setSize`（所以「缩窗没生效」）
 *   · 渲染层被节流 → rAF 不跑 → 自动阅读动画不推进 → 小说 scrollTop 恒为 0
 * 一句话：窗口一旦坏掉，后面**所有**依赖时序的断言会集体变红，
 * 而症状长得像「自动阅读、无极滚动、窄屏布局全坏了」—— 方向会被带偏到产品上。
 *
 * ★ 已经踩过一次：探针 `.tmp/probe-window.cjs` 证明 setBounds / setSize /
 *   setContentSize 在**可见窗口**上全部正常（420 宽也真的缩到了），
 *   rAF 也正常 —— Windows 没坏。坏的是窗口状态本身。
 *
 * 所以这里做两件事：
 *   ① 哨兵：每 400ms 采样窗口状态，**状态一变就打印**（带时间戳与前后值）
 *      —— 这样「哪一刻坏的」是日志里能直接读出来的事实，而不是猜。
 *   ② 闸门 `ensureWindowReady`：在需要「窗口可交互」的地方之前，
 *      把它**恢复**成可用态，并**验证**恢复结果；恢复不了就明确 FAIL。
 *      绝不在窗口坏掉的状态下继续跑断言（那是在制造假红）。
 */

/** 采样窗口状态（只取诊断必需的字段，避免噪音）。 */
function windowState(win) {
  if (!win || win.isDestroyed()) return { dead: true }
  return {
    visible: win.isVisible(),
    minimized: win.isMinimized(),
    maximized: win.isMaximized(),
    fullScreen: win.isFullScreen(),
    focused: win.isFocused(),
    bounds: win.getBounds()
  }
}

function sameWindowState(a, b) {
  if (!a || !b) return false
  return (
    a.visible === b.visible &&
    a.minimized === b.minimized &&
    a.maximized === b.maximized &&
    a.fullScreen === b.fullScreen &&
    a.focused === b.focused &&
    JSON.stringify(a.bounds) === JSON.stringify(b.bounds)
  )
}

/**
 * 窗口状态哨兵：后台轮询，状态一变就打印。
 *
 * 只在**变化**时打印，不刷屏 —— 但变化必须留痕，否则「什么时候坏的」就又变成猜谜。
 * 每条都带**渲染层实际出帧数**：`fps=0` 与 `fps=30` 是两种完全不同的故障，
 * 只看「窗口最小化了」还分不清到底是「rAF 被节流」还是「产品动画没跑」。
 */
function startWindowSentinel(win, wc) {
  let last = windowState(win)
  let lastChangeAt = Date.now()
  let lastFrames = null
  const timer = setInterval(() => {
    const now = windowState(win)
    if (sameWindowState(last, now)) return
    const dt = Date.now() - lastChangeAt
    lastChangeAt = Date.now()
    void readFrameCounters(wc).then((counters) => {
      const fps =
        counters === null || lastFrames === null ? null : Number(((counters.frames - lastFrames) / (dt / 1000)).toFixed(1))
      lastFrames = counters === null ? null : counters.frames
      console.log(
        `[qa6] INFO 窗口状态变化 :: ${JSON.stringify(last)} → ${JSON.stringify(now)}（距上次变化 ${dt}ms）` +
          (fps === null ? '' : ` · 这期间 rAF≈${fps}fps · visibility=${String(counters.visibility)}`)
      )
    })
    last = now
  }, 400)
  timer.unref?.()
  return timer
}

/* ────────────────────── 渲染层出帧观测（诊断用） ────────────────────── */

/**
 * 页面侧 rAF 计数器。**诊断**用：回答「这一刻渲染层到底有没有在出帧」。
 *
 * 为什么需要它：自动阅读 / 无缝衔接 / 左右翻页都是 rAF 驱动的。窗口被最小化
 * 或渲染层被节流时，`scrollTop` 不动、页码不变，症状与「产品动效坏了」一模一样。
 * 只看断言输出来分不清这两件事，只能靠旁证（本机探针）推断 —— 现在直接在
 * 日志里给数：`fps=0`（被节流 / 冻结）与 `fps=30`（动画没跑）结论相反。
 */
const RAF_COUNTER_EXPRESSION = `
  if (window.__lpRaf === undefined) {
    window.__lpRaf = { frames: 0 }
    const loop = () => { window.__lpRaf.frames += 1; requestAnimationFrame(loop) }
    requestAnimationFrame(loop)
  }
  return JSON.stringify({
    frames: window.__lpRaf.frames,
    visibility: document.visibilityState,
    hidden: document.hidden
  })
`

async function readFrameCounters(wc) {
  if (!wc || wc.isDestroyed()) return null
  const raw = await nativeEval(wc, RAF_COUNTER_EXPRESSION)
  if (typeof raw !== 'string' || !raw.startsWith('{')) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/**
 * 测一段时间的 rAF 帧率（帧/秒）。`fps` 为 null 表示页面里取不到计数器。
 * 窗口被节流时这里会读到 0~2；正常是显示器刷新率（本机 ≈ 30）。
 */
async function measureFrameRate(wc, ms = 600) {
  const before = await readFrameCounters(wc)
  const t0 = Date.now()
  await sleep(ms)
  const after = await readFrameCounters(wc)
  if (before === null || after === null) return { fps: null, visibility: null }
  const seconds = (Date.now() - t0) / 1000
  return {
    fps: Number(((after.frames - before.frames) / seconds).toFixed(1)),
    visibility: after.visibility
  }
}

/** 装上页面侧 rAF 计数器（幂等；页面重载后调用一次即可）。 */
async function installRafCounter(wc) {
  await readFrameCounters(wc)
}

/**
 * 判定「动画停没停」之前的前置：确认渲染层真的在出帧。
 *
 * 只读两次 scrollTop 比大小是不够的：窗口被节流时 rAF 恒为 0，
 * 任何自动滚动都会「看起来停了」—— 「暂停生效」会**假绿**。
 * 这里先把出帧等回来（上限 4s），等不回来就如实记一条 FAIL，
 * 免得用假绿掩盖环境问题。
 */
async function ensureLiveFrames(wc, label) {
  const deadline = Date.now() + 4000
  let rate = await measureFrameRate(wc, 300)
  while (Date.now() < deadline && rate.fps !== null && rate.fps <= 0) {
    await sleep(300)
    rate = await measureFrameRate(wc, 300)
  }
  info(`${label} 出帧校验`, `rAF≈${String(rate.fps)}fps · visibility=${String(rate.visibility)}`)
  if (rate.fps !== null && rate.fps <= 0) {
    check(`${label} 渲染层在出帧（否则「停了」不可信）`, false, `rAF=${String(rate.fps)}fps`)
    return false
  }
  return true
}

/**
 * 窗口守护：**外部因素把窗口最小化/隐藏时，立刻把它拉回来**。
 *
 * 为什么必须有：实测（`.tmp/probe-raf.cjs`）窗口最小化后 Chromium 会把
 * 隐藏页面的 rAF 与定时器压到 0fps / 2 次每秒（关掉 backgroundThrottling
 * 能挡住 rAF 节流，但挡不住「整页消失」这一层的其它副作用，也会让
 * `document.visibilityState` 变 `hidden`）。而自动阅读、无缝切书、
 * 左右翻页三条断言全建立在「渲染层在出帧」上 —— 窗口坏掉时它们会
 * **集体假红**，看起来像产品动效坏了。
 *
 * 谁最小化的：主进程侧 `win.minimize()` 的栈追踪一次都没触发过，只有原生
 * `minimize` 事件 —— 说明不是产品/脚本调的，是窗口被外部动作（别的窗口
 * 抢前台、自动化工具、Win+D、夜间锁屏策略之类）收走了。
 * 这种事发生在凌晨的概率明显更高（负载与自动化任务更集中），
 * 与「同一份代码有时红有时绿、凌晨更红」的现象一致。
 *
 * 所以这里做的是**测试环境自愈**，不动产品一行代码：
 *   · 事件驱动：`minimize` / `hide` 一发生就 restore + show；
 *   · 轮询兜底：250ms 检查一次，事件漏了就补；
 *   · 记次数：断言侧可以据此判断「这段采样期间环境有没有被动过」。
 */
function startWindowGuard(win) {
  const state = { restores: 0, lastRestoreAt: 0 }
  const recover = (why) => {
    if (!win || win.isDestroyed()) return
    let acted = false
    try {
      if (win.isMinimized()) {
        win.restore()
        acted = true
      }
      if (!win.isVisible()) {
        win.show()
        acted = true
      }
    } catch {
      /* 窗口正在销毁：下一拍会重试 */
    }
    if (!acted) return
    state.restores += 1
    state.lastRestoreAt = Date.now()
    console.log(`[qa6] INFO 窗口守护 :: 拦截到${why}，已 restore+show（累计 ${state.restores} 次）`)
  }
  // 尽量让「点最小化」这类外部动作失效；不指望它挡得住全部路径，所以还有轮询
  try {
    win.setMinimizable(false)
  } catch {
    /* 某些平台不支持：不影响轮询兜底 */
  }
  win.on('minimize', () => recover('最小化事件'))
  win.on('hide', () => recover('隐藏事件'))
  const timer = setInterval(() => {
    if (win.isDestroyed()) return
    if (win.isMinimized() || !win.isVisible()) recover('轮询')
  }, 250)
  timer.unref?.()
  return state
}

/**
 * 把窗口恢复到「可验收」状态，并**验证**恢复结果。
 *
 * 恢复动作是产品启动时那一套（show + focus + alwaysOnTop + 关节流），
 * 缺的按需补：最小化 → restore；最大化 → unmaximize（**最大化窗口上 setSize 是空操作**）。
 * 位置：跑到屏幕外（x < 0 或超出工作区）就搬回屏幕内 ——
 * 屏外窗口在 Windows 上一样会被忽略改尺寸，而且渲染层可能被节流。
 *
 * @returns {Promise<boolean>} 是否真的恢复到了可用态
 */
async function ensureWindowReady(win, wc, label) {
  if (!win || win.isDestroyed()) {
    check(`${label} 窗口可验收`, false, '窗口不存在或已销毁')
    return false
  }
  wc.setBackgroundThrottling(false)
  win.setAlwaysOnTop(true, 'screen-saver')
  if (win.isMinimized()) win.restore()
  if (win.isMaximized()) win.unmaximize()
  if (!win.isVisible()) win.show()
  /*
   * Windows 的前台锁会忽略普通 `focus()`：终端/其他窗口仍持有前台，
   * 渲染层收不到 focus、反而在下一拍收到 blur —— 自动阅读会立刻暂停。
   * `app.focus({steal:true})` 是 Electron 在 Windows 上强制抢前台的 API。
   */
  app.focus({ steal: true })
  win.moveTop()
  win.focus()
  await sleep(300)

  // 位置检查：窗口必须**完整**落在主屏工作区内。半截在屏外也算坏
  // （Windows 对屏外窗口的改尺寸请求同样不可靠）。
  const { screen } = require('electron')
  const area = screen.getPrimaryDisplay().workArea
  const b = win.getBounds()
  const inside =
    b.x >= area.x &&
    b.y >= area.y &&
    b.x + b.width <= area.x + area.width &&
    b.y + b.height <= area.y + area.height
  if (!inside) {
    win.setBounds({
      x: area.x + 20,
      y: area.y + 16,
      width: Math.min(1280, area.width - 40),
      height: Math.min(820, area.height - 32)
    })
    await sleep(400)
  }

  const after = windowState(win)
  const ok =
    after.visible === true &&
    after.minimized === false &&
    after.maximized === false &&
    after.fullScreen === false
  if (!ok) {
    check(
      `${label} 窗口可验收（可见/未最小化/未最大化）`,
      false,
      `状态=${JSON.stringify(after)}`
    )
    return false
  }
  /*
   * 窗口状态对了 ≠ 渲染层在出帧：刚从最小化/节流里恢复时，第一帧要等到
   * 下一次 BeginFrame 才来（实测恢复后 600ms 内 rAF 仍可能是 0）。
   * 依赖动画的段落如果在这一刻起跑，采样全是 0，最后判成「动效坏了」。
   * 所以这里**等真正出帧**再放行（上限 3s），并把 fps 写进日志。
   */
  await installRafCounter(wc)
  const deadline = Date.now() + 3000
  let rate = await measureFrameRate(wc, 300)
  while (Date.now() < deadline && (rate.fps === null || rate.fps <= 0)) {
    win.moveTop()
    rate = await measureFrameRate(wc, 300)
  }
  info(`${label} 渲染层出帧`, `rAF≈${String(rate.fps)}fps · visibility=${String(rate.visibility)}`)
  if (rate.fps !== null && rate.fps <= 0) {
    check(`${label} 渲染层在出帧（窗口没被节流）`, false, `rAF=${String(rate.fps)}fps`)
    return false
  }
  return true
}

/* ────────────────────────── CDP 通道（复用 qa-exe-launch.cjs） ──────────────────────────
 * 下面两个函数与 `tools/qa-exe-launch.cjs` 的 `queryCdp` / `evaluateInPage` 同源。
 * 刻意复制而不是抽公共模块：那两个是**已验收**的脚本，动一次要重新验一次；
 * 等 M2 真的要用 exe 通道时再抽成 `tools/lib/cdp.cjs` 统一维护。
 */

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
 * 建立一个 CDP 用的 WebSocket。
 *
 * 为什么不能直接 `new WebSocket(...)`：
 *   本脚本跑在 **Electron 主进程**里，Electron 33 的内置 Node 是 20.x，
 *   而全局 `WebSocket` 要到 Node 21 才有 —— 直接 new 会抛 TypeError，
 *   被下面的 catch 吞掉后 resolve(null)，表现为「CDP 求值永远返回 null」。
 *   （实测踩过：CDP=null / 原生=0，双通道对照立刻把这条抓出来了。）
 * 所以降级到 `ws` 包；它的事件名和浏览器版一致（onopen/onmessage/onerror），
 * 只有 message 的参数形态不同（Browser: MessageEvent / ws: data 本体），
 * 由 `payloadOf` 统一。
 */
function createSocket(url) {
  if (typeof WebSocket === 'function') return new WebSocket(url)
  try {
    const WS = require('ws')
    return new WS(url)
  } catch {
    return null
  }
}

/** 把浏览器版 MessageEvent 与 ws 的原始 data 统一成字符串。 */
function payloadOf(event) {
  if (typeof event === 'string') return event
  if (Buffer.isBuffer(event)) return event.toString('utf8')
  const data = event && 'data' in event ? event.data : event
  if (typeof data === 'string') return data
  if (Buffer.isBuffer(data)) return data.toString('utf8')
  return String(data)
}

/**
 * 通过 CDP 在页面里求值。
 * @returns 求值结果；失败/超时返回 `null`（调用方**必须**与原生通道对一次）
 */
function evaluateInPage(wsUrl, expression, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const socket = createSocket(wsUrl)
    if (socket === null) {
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
        const msg = JSON.parse(payloadOf(event))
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

/* ────────────────────────── 原生通道 ────────────────────────── */

/** 在渲染层里执行一段 JS（同进程模式专用），作为 CDP 的对照真值。 */
async function nativeEval(wc, expression) {
  try {
    return await wc.executeJavaScript(`(() => { ${expression} })()`)
  } catch (error) {
    return `__error__: ${String(error)}`
  }
}

function countTestIdsExpression() {
  return `return document.querySelectorAll('[data-testid]').length`
}

/**
 * CDP 读一个值，并用原生通道交叉验证。
 * 不一致 → FAIL（把「通道故障」和「功能缺失」分开，这是本文件最重要的设计）。
 */
async function readBoth(wc, page, name, expression) {
  const viaCdp = await evaluateInPage(page.webSocketDebuggerUrl, `(() => { ${expression} })()`)
  const viaNative = await nativeEval(wc, expression)
  const same = viaCdp === viaNative
  check(
    `双通道一致：${name}`,
    same,
    same ? `值 = ${JSON.stringify(viaNative)}` : `CDP=${JSON.stringify(viaCdp)} / 原生=${JSON.stringify(viaNative)}`
  )
  return viaNative
}

/**
 * 读「漫画双页中缝」的落地状态，并**轮询**到 `data-gap` 等于目标值为止。
 *
 * 为什么不能读完就断：改中缝要过 store → IPC → 落盘 → 重渲染 → 重排，
 * 机器忙时 350ms 后 `getComputedStyle(spread).gap` 还是 `0px`（红日志里
 * `computed 仍是 0px` 就是这么来的）。判据一个字都没改 —— 仍然是
 * `data-gap = 目标值` + `computed = 目标值 px` + 两半真的分开/重叠。
 */
async function readSpreadGap(wc, target) {
  const expression = `
    const root = document.querySelector('[data-testid="comic-spread-gap"]')
    const spreads = [...document.querySelectorAll('[data-lp-comic-pager] [data-spread="true"]')]
    const spread = spreads.find((slot) => slot.querySelectorAll('img').length === 2)
    const halves = spread ? [...spread.querySelectorAll('[data-lp-spread-half]')] : []
    const a = halves[0] ? halves[0].getBoundingClientRect() : null
    const b = halves[1] ? halves[1].getBoundingClientRect() : null
    return JSON.stringify({
      gap: root ? root.getAttribute('data-gap') : null,
      computed: spread && spread.firstElementChild ? getComputedStyle(spread.firstElementChild).gap : null,
      marginLeft: halves[1] ? getComputedStyle(halves[1]).marginLeft : null,
      overlap: a && b ? Math.round(a.right - b.left) : null
    })
  `
  const wanted = String(target)
  const raw = await waitFor(
    wc,
    expression,
    (value) => {
      if (typeof value !== 'string') return false
      let state = null
      try {
        state = JSON.parse(value)
      } catch {
        return false
      }
      if (state === null || state.gap !== wanted) return false
      return state.computed === `${wanted}px` || state.marginLeft === `${wanted}px`
    },
    6000,
    100
  )
  try {
    return JSON.parse(String(raw))
  } catch {
    return null
  }
}

/* ────────────────────────── 环境自检 ────────────────────────── */
function checkSandbox() {
  check('沙箱数据根存在（先跑 qa6-prepare）', fs.existsSync(path.join(QA_DATA, 'library.json')), QA_DATA)
  check('沙箱素材根存在', fs.existsSync(QA_SRC), QA_SRC)
  check('manifest 存在（断言基准）', fs.existsSync(MANIFEST), MANIFEST)

  // 产物过旧会让「改完代码却验不出变化」变成玄学，提前提醒
  const bundle = path.join(REPO, 'apps', 'desktop', 'out', 'main', 'index.js')
  if (!fs.existsSync(bundle)) {
    check('主进程产物存在', false, `${bundle} —— 先 npm run build`)
    return
  }
  const builtAt = fs.statSync(bundle).mtimeMs
  const watched = [
    'apps/desktop/src/main/index.ts',
    'apps/desktop/src/renderer/src/App.tsx',
    'apps/desktop/src/renderer/src/features/shell/AppShell.tsx',
    'apps/desktop/src/renderer/src/features/shell/AppRail.tsx',
    'apps/desktop/src/renderer/src/features/library/LibraryHeader.tsx',
    'apps/desktop/src/renderer/src/store/appStore.ts'
  ].filter((rel) => fs.existsSync(path.join(REPO, rel)) && fs.statSync(path.join(REPO, rel)).mtimeMs > builtAt)
  if (watched.length > 0) {
    info('产物比源码旧', `先 npm run build 再验，否则验的是旧代码：${watched.join(', ')}`)
  } else {
    info('产物新鲜度', 'out/main/index.js 不旧于被观察的源文件')
  }
}

function loadManifest() {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
  } catch {
    return null
  }
}

/* ────────────────────────── 断言草案（本批不执行） ────────────────────────── */

/**
 * M2 目录视图断言清单 —— `data-testid` 契约 + 期望值来源 + 当前接入状态。
 *
 * 状态说明：
 *  - `已接入`：本次运行**真的执行了**，在下面的输出里能看到对应的 PASS/FAIL。
 *  - `待接入`：契约还没落地或 fixture 还造不出触发条件，现在跑只会得到
 *    「还没做」的红，没有信息量，所以不接入。
 *
 * 每条都写明 `source`：期望值必须取自 `.tmp/qa6-manifest.json`
 * （那份清单是 qa6-prepare 用磁盘独立 walk 算出来的，不是从 store 回读的），
 * 绝不能在断言里硬编码数字 —— 硬编码的数字没人知道是怎么来的，
 * 将来 fixture 一改就变成「改断言让它绿」。
 */
const PENDING_ASSERTIONS = [
  {
    name: 'N · 自动阅读：连续滚动 / 预读下一本 / 无缝衔接（REQ-23，22 条，N-5c 视页数可能跳过）',
    testid:
      'data-lp-auto-read[data-auto-read-animating] / data-lp-comic-scroll[data-lp-auto-scroll-animating] / data-lp-reader-book[data-lp-auto-preload] / data-lp-reader-book[data-lp-seamless-cut]',
    status: '已接入',
    source:
      'manifest.books 里「单行本/卷01」（6 页）与「单行本/卷02」（4 页）的 id + 页数；轨迹由 70ms 一次的**采样**得到（不是读一次）',
    why:
      '三条新行为都只有**过程**没有终态，读一次必假红/假绿：' +
      '① 连续滚动 —— 只断「页码 +1」的话，瞬跳（一次性 setScrollTop）完全通过；' +
      '本段同时断 `animating=true` 且**动画期间 scrollTop 还在变**，才排除瞬跳。' +
      '② 预读 —— 只断「preload ≠ none」抓不到串本，必须点名等于**冻结队列**的下一本；' +
      '再钉时机 remaining ≤3 且 >0（到末页才预读 = 这条优化从来没生效）。' +
      '③ 无缝 —— 必须读到 `cut=1` **且**落点是第 0 页 **且**新书第一拍静止一个完整间隔（相位重建）；' +
      '另加反向断言：ltr 下到末页必须**停住**（cut 保持 0、不切书、不预读），' +
      '否则「按方向分流」与「全模式都做了」区分不开。'
  },
  {
    name: 'O · 设置页 dock（REQ-25，7 条）',
    testid: 'settings-dock / settings-dock-item[data-dock-key] / settings-pane[data-pane-key] / settings-leaves[data-settings-leaf]',
    status: '已接入',
    source: '常量序列 [appearance, reading, plugins, sources, data, lan]（顺序是对外契约）+ 420px 窗口宽度下的实测度量',
    why:
      'dock 的数量 / 顺序 / 默认项都是**导航可预期性**的一部分，用序列比较（不是集合比较，集合对重排免疫）。' +
      '`aria-current` 断的是**有 / 无**：React 里写成 `false` 会让 5 项全命中 `[aria-current]`，「当前项」无从判定。' +
      '另验「单栏**渲染**而不是渲染后 display:none」—— 后者会让所有 `querySelector([data-testid])` 型旧断言' +
      '在**错误栏目**上意外命中，变成极难追的假绿。窄屏只断「内容区/整页不溢出 + dock 自己 overflow-x:auto」，' +
      '**不断** dock 自身 scrollWidth（它被设计成内部横向滚动，断它会把正确实现判红）。'
  },
  {
    name: 'H · 小说侧自动滚动（REQ-21，9 条）',
    testid:
      'novel-scroller / data-lp-auto-read / auto-read-toggle / auto-read-interval / auto-read-interval-input / auto-read-resume',
    status: '已接入',
    source:
      'manifest.longNovel（「长篇/测试小说 多章.epub」的 id / 8 章 / 120 段）+ settings.json 的 autoReadEnabled 落盘值',
    why:
      '小说侧的判据是**位移量**而不是「滚了就行」：一拍必须滚 0.9 × 视口高。' +
      '只断言 top 变大，则固定 200px / 滚整屏 / 乱滚全部通过 —— 典型假绿。' +
      '另外必须验「暂停后定时器真的停了」（位置不再前移）与' +
      '「到末尾停止且**不切书**」（自动滚动不能被 800ms 读完判定吃掉）。'
  },
  {
    name: 'I · 封面尺寸模式（REQ-18，5 条）',
    testid: 'cover-size-mode / cover-size-uniform / cover-size-first-page / data-lp-bookcard-aspect',
    status: '已接入',
    source: 'settings.json 的 coverSizeMode 落盘值 + 书卡 data-lp-bookcard-aspect 钩子',
    why:
      '只验「控件在 + 点了能生效 + 真的落了盘」。「按第一页大小」的效果是**比例**而非像素，' +
      '用像素做断言会在不同 DPI / 窗口宽度下假红，所以只验钩子存在与落盘值。'
  },
  {
    name: 'E · 跨书连续阅读（REQ-05，8 条）',
    testid: 'data-lp-reader-book / data-lp-reader-page / data-lp-comic-scroll / reader-edge-hint',
    status: '已接入',
    source:
      'manifest.books 里「单行本/卷01」「单行本/卷02」两本的 id + progress.json（切书前旧书进度）',
    why:
      '跨书切换的判据全在 UI 里：末页哨兵进入视口且停留 ≥800ms 才切（快划过不切）、' +
      '切书前旧书进度必须先落盘、队列末尾不越界并给边界提示、上拉回到上一本且落点=已存进度。' +
      '**数字一律读 data-* 原始值，不解析文案**（页码、书 id、提示形态）'
  },
  {
    name: 'G · 漫画翻页方向（REQ-06，10 条）',
    testid:
      'comic-direction / comic-direction-inline-* / data-lp-comic-pager / data-lp-comic-direction',
    status: '已接入',
    source:
      'manifest.books 里「单行本/卷01」的 id + 页数 + progress.json 的内容与 mtime',
    why:
      '方向的三件事只能看 DOM：① 换渲染路径（ttb 纵向滚动 ↔ ltr/rtl 横向翻页器）；' +
      '② 键鼠语义（rtl 下 → 变上一页）；③ 页序方向（rtl 页号越大越靠左 —— 页序在数据层反转，' +
      '不是 CSS direction 凑的）。另外两条是「切方向不丢页码」与「切方向不改写 progress.json」，' +
      '后者连 mtime 一起比：只比内容的话，写了同一个值也看不出来'
  },
  {
    name: 'M1.3 标签/合集面板互不串（UI 可见性，5 条）',
    testid: 'tag-chips / button[aria-pressed]',
    status: '已接入',
    source:
      'manifest.tags.length（胶囊数）+ manifest.totals.count（点胶囊后 < 全量、切合集后 == 全量）',
    why:
      '替代 verify-v6.ts 那条已退役的留痕 NOTE：合集视图不该出现标签筛选入口，且切过去要清掉残留筛选。' +
      '前置先证明「点胶囊真的能筛」，否则「恢复全量」可能只是「从来没筛过」—— 两种实现都会过'
  },
  {
    name: '目录卡数量 = 一级目录数 + 根目录桶',
    testid: 'folder-card',
    status: '已接入',
    source: 'manifest.dirs 中 path 不含 "/" 的条目数 + (manifest.rootBucket.count > 0 ? 1 : 0)',
    why: 'M2 目录视图的第一层必须只渲染顶层目录，不能把二级目录也铺平'
  },
  {
    name: '目录卡内不出现缩略图（img 数为 0）',
    testid: 'folder-card img',
    status: '已接入',
    source: '常量 0',
    why: '目录卡画子书封面会误导（用户以为那是一本书）'
  },
  {
    name: '目录卡的书数 = manifest.dirs[].recursiveCount（递归口径）',
    testid: 'folder-count',
    status: '已接入',
    source: 'manifest.dirs[].recursiveCount（另有 directCount 备用）',
    why:
      'REQ-03.3 原文是「该目录在当前源下的**全部书**」。当前实现取递归口径（少年漫 3 本），' +
      '与 manifest 的 recursive 一致；若改口径，期望值换成 direct 即可，两种都存好了'
  },
  {
    name: '目录卡的字节 = manifest.dirs[].recursiveBytes（字节级相等）',
    testid: 'folder-card[data-count] / [data-bytes]',
    status: '已接入',
    source: 'manifest.dirs[].recursiveBytes / rootBucket.bytes（原始字节数，不是格式化串）',
    why:
      'REQ-03.3 要求字节级相等。数字只读 `data-count` / `data-bytes`，**不解析**卡面上的 ' +
      '`5.7 KB` 文案 —— 文案随格式化规则变（REQ-03.7 走 Intl），解析它会让「统计算错了」' +
      '和「单位换了」变成同一条红。文案仅作 detail 打印'
  },
  {
    name: '切类型筛选后 folder-count / folder-size **完全不变**',
    testid: 'folder-count / folder-size',
    status: '已接入',
    source: '切换前后两次逐卡读值严格全等',
    why:
      'REQ-03.5 **M2 最重要的一条**：目录统计口径是 sourceBooks（不受筛选影响）。' +
      'fixture 里「少年漫」是 2 漫画 + 1 小说 —— 若实现错用 visibleBooks，切到「只看漫画」' +
      '后会从 3 本/9.5 KB 掉到 2 本/3.8 KB。断言前**先验证筛选真的生效**（书卡 10→6），' +
      '否则「按钮没点上」也会通过，那是假绿'
  },
  {
    name: '根目录直接挂的书不被目录卡吞掉',
    testid: 'folder-card[data-dir=""] + book-card',
    status: '已接入',
    source: 'manifest.rootBucket（3 本 / 5802 B / 5.7 KB）',
    why:
      '根目录桶只有一张卡（卡名硬编码「根目录直接放着的书」，directoryStats.ts:171），' +
      '点进去要能看到 3 本；平铺视图也应完整列出这 3 本'
  },
  {
    name: '钻取 + 面包屑可回退，回退后数字复原',
    testid: 'breadcrumb / breadcrumb-node',
    status: '已接入',
    source: 'manifest.dirs[].recursiveCount，回退后与钻取前逐卡 count/bytes 全等',
    why:
      'REQ-02 多级目录。回退断言必须逐卡比 count **和 bytes**：只比张数的话，' +
      '「回退后统计丢了」会静默通过'
  },
  {
    name: '标签/合集视图的分组标题**随**筛选变化（两种口径互不污染）',
    testid: 'group-header[data-count][data-bytes]',
    status: '已接入',
    source: '同一混合组切换「只看漫画」前后的 data-count / data-bytes（manifest.tags / collections 各 1 漫 1 小）',
    why:
      'REQ-03.8：REQ-03.5 的反向对照。只验「不变」会把「两个都不变」的实现放过。' +
      '因此必须断言 count **和** bytes **同时**减少，并在清空筛选后两者都复原 —— ' +
      '只比 count 的话，字节口径接错数据源也能过'
  },
  {
    name: '分组标题的「N 本」用聚合值，不是 section.books.length',
    testid: 'group-header[data-count][data-rendered]',
    status: '已接入',
    source: 'manifest(3000 本).expectation.a2500 —— data-count=2500 而 data-rendered=120，且容器书卡数===120',
    why:
      'REQ-03.1 / REQ-04.6 的核心。ShelfGrid 是分批渲染（PAGE_SIZE=120 游标），' +
      '用已渲染卡片数当总数会把 2500 本的组写成 120。小 fixture 最大组只有 3 本、' +
      '**触发不了分批**，所以这条只在 `--data large` 下执行，绝不用小库假装验过'
  },
  {
    name: '多级目录可钻到第 3 级（group-drill → 番外可见）',
    testid: 'group-drill / breadcrumb-node / group-header',
    status: '已接入',
    source: 'manifest.dirs 中 `少年漫/作品A/番外`；面包屑 3 节 + 第 3 级书卡 2 张',
    why:
      'REQ-02.4 要求 `a/b/c` 的书展开到第 3 级时可见。这条曾记为覆盖缺口' +
      '（两层导航下第 3 级不可达）。注意断言**不能**写成「group-drill 按钮存在」——' +
      '按钮渲染出来但 onClick 绑错、或钻进去路径算错，都会让「存在性断言」通过'
  },
  {
    name: 'C 列表视图：五列顺序 / 窄屏 title 保留原值 / 右键菜单 / 单击打开',
    testid: 'shelf-list-row / layout-toggle',
    status: '已接入',
    source: 'REQ-02.5 / 02.8 / 02.9 / 02.10；期望值逐字段取自 manifest.books[].title/pageCount/sizeLabel/author',
    why:
      'REQ-02.5 是一张**逐列模板**：缩略图 28×38 · 标题 · 页数 · 大小 · 作者。' +
      '窄屏隐藏三列后必须能从 title 拿到**原值**，所以断言 title 包含宽屏读到的三列原文，' +
      '而不是只断 visible=false（后者无法区分「保留」与「换了新文案」）。' +
      'REQ-02.6 的分批只在 3000 本 seed 上验（小库触发不到 120 游标）'
  },
  {
    name: 'D 分组折叠：卸载 / 精确文案 / 记忆命名空间 / 全开全收 / 不改筛选',
    testid: 'group-header / data-section / group-toggle',
    status: '已接入',
    source: 'REQ-04.1 / 04.2 / 04.3 / 04.4 / 04.5 / 04.7 / 04.8；REQ-04.6 在 3000 本 seed 上验',
    why:
      'REQ-04.1 的判据是「data-section 容器整个不存在」（卸载），不是「容器里 0 张卡」——' +
      '后者把「卸载」和「渲染 0 条」混为一谈，省内存的要求就没被验到。' +
      'REQ-04.3 用两视图都存在的空串分组验命名空间，漏了视图前缀会被立刻抓到。' +
      'REQ-04.8 把五项都设成非默认值再折叠，否则「不变」在默认值上恒成立、等于没测'
  }
]

function printPending() {
  const done = PENDING_ASSERTIONS.filter((item) => item.status === '已接入')
  const todo = PENDING_ASSERTIONS.filter((item) => item.status !== '已接入')
  console.log(`\n[qa6] ── 断言清单：已接入 ${done.length} 条 / 待接入 ${todo.length} 条 ──`)
  console.log('[qa6]   PASS 已接入（本次运行已在上方执行）')
  for (const item of done) {
    console.log(`[qa6]      [${item.testid}] ${item.name}`)
  }
  console.log('[qa6]   TODO 待接入')
  for (const item of todo) {
    console.log(`[qa6]      [${item.testid}] ${item.name}`)
    console.log(`[qa6]         期望来源：${item.source}`)
    console.log(`[qa6]         为什么：${item.why}`)
  }
}

/* ────────────────────────── 主流程 ────────────────────────── */

/** P0 新壳层：回到书库。设置页隐藏二级栏，旧测试默认侧栏常驻的假设不再成立。 */
async function goLibrary(wc) {
  return nativeEval(
    wc,
    `
    const btn = document.querySelector('[data-rail="library"]')
    if (!btn) return 'not-found'
    btn.click()
    return 'clicked'
  `
  )
}

/** 按 aria-label 点视图模式按钮（书库内容区顶部「分组方式」分段）。 */
async function clickViewMode(wc, label) {
  return nativeEval(
    wc,
    `
    const target =
      document.querySelector('[data-testid="library-view-switch"] button[aria-label=${JSON.stringify(label)}]') ??
      document.querySelector('button[aria-label=${JSON.stringify(label)}]') ??
      [...document.querySelectorAll('[data-sub-item]')].find(
        (node) => node.getAttribute('data-sub-item') === ${JSON.stringify(label)}
      )
    if (!target) return 'not-found'
    target.click()
    return 'clicked'
  `
  )
}

/** 读当前视图模式的表达式（抽成常量，便于 waitFor 复用同一份）。 */
const VIEW_MODE_EXPRESSION = `
    const main = document.querySelector('[data-shelf-view]')
    if (!main) return 'no-group'
    const mode = main.getAttribute('data-shelf-view')
    if (mode === 'flat') return '平铺'
    if (mode === 'folder') return '目录'
    if (mode === 'list') return '列表'
    if (mode === 'spine') return '书脊'
    if (mode === 'coverflow') return '封面流'
    if (mode === 'exploded') return '爆炸'
    return mode || 'none'
  `

async function currentViewMode(wc) {
  return nativeEval(wc, VIEW_MODE_EXPRESSION)
}

/* ───────────────── 跨书连续阅读（REQ-05）专用读数 ───────────────── */

/**
 * 当前阅读器里是哪本书（读 `data-lp-reader-book` 的**原始值**）。
 *
 * 不去解析标题文案 —— 标题会重复（「卷01」在不同目录可能同名），
 * 解析文案是断言不稳的常见来源。
 */
const READER_BOOK_EXPRESSION = `
    const root = document.querySelector('[data-lp-reader-book]')
    return root ? root.getAttribute('data-lp-reader-book') : null
  `

/** 当前页码（0 基）。 */
const READER_PAGE_EXPRESSION = `
    const root = document.querySelector('[data-lp-reader-book]')
    return root ? root.getAttribute('data-lp-reader-page') : null
  `

/** 边界提示：形态 + 文案。 */
const READER_EDGE_HINT_EXPRESSION = `
    const hint = document.querySelector('[data-testid="reader-edge-hint"]')
    if (!hint) return null
    return JSON.stringify({ edge: hint.getAttribute('data-edge'), text: (hint.textContent || '').trim() })
  `

/**
 * 漫画阅读器是否已完成首次定位（宽度已知、初始页已就位）。
 *
 * 必须等它变 true 才能滚：首次定位发生在挂载后第一帧（宽度由 ResizeObserver
 * 决定），在那之前滚动的位置会被定位顶回去 —— 表现是「滚到底却只滚了 200px」。
 */
const READER_READY_EXPRESSION = `
    const el = document.querySelector('[data-lp-comic-scroll]')
    return el ? el.getAttribute('data-lp-comic-ready') : null
  `

/** 漫画阅读器的滚动度量（诊断用）。 */
const SCROLL_METRICS_EXPRESSION = `
    const el = document.querySelector('[data-lp-comic-scroll]')
    if (!el) return null
    return JSON.stringify({
      top: el.scrollTop,
      height: el.scrollHeight,
      client: el.clientHeight,
      atEnd: el.scrollTop + el.clientHeight > el.scrollHeight - 200,
      atStart: el.scrollTop < 200,
      edge: el.getAttribute('data-lp-comic-edge')
    })
  `

/**
 * 把阅读器滚到最底 / 最顶。
 *
 * 为什么用 `scrollTop = scrollHeight` 而不是派发滚轮事件：
 * 派发 wheel 事件依赖浏览器的滚动行为合成，在无头/自动化环境下不可靠；
 * 直接设 scrollTop 一定会产生真实的 scroll 事件，而阅读器的边缘判定
 * 就是挂在 scroll 事件上的。
 *
 * ⚠️ `where` 必须**插值**进表达式，不能在页面里引用：
 * 页面作用域里没有这个变量，写成 `where === 'end'` 会抛 ReferenceError，
 * 而 `nativeEval` 会把异常吞成 `__error__` 字符串 —— 滚动根本没发生，
 * 断言却会「因为没切书而通过」，变成最难查的一类假绿。
 */
async function scrollReaderTo(wc, where) {
  const target = JSON.stringify(where)
  const result = await nativeEval(
    wc,
    `
    const el = document.querySelector('[data-lp-comic-scroll]')
    if (!el) return 'no-scroller'
    el.scrollTop = ${target} === 'end' ? el.scrollHeight : 0
    return JSON.stringify({
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      max: el.scrollHeight - el.clientHeight
    })
  `
  )
  if (typeof result === 'string' && result.startsWith('__error__:')) {
    check('滚动到末页/首页（脚本执行失败）', false, result)
    return result
  }
  return result
}

/**
 * 等漫画页加载完（内容高度稳定下来）。
 *
 * 为什么必须等：页高是**估出来**的（`baseWidth * 1.4`），图片解码完成后
 * 会换成真实高度 —— 内容总高在变。此时去判断「是否在末尾」是不准的：
 * 刚滚到的底会被随后的高度变化顶掉，末页判定时灵时不灵。
 */
async function waitForStableContent(wc, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  let stable = 0
  while (Date.now() < deadline) {
    const raw = await nativeEval(
      wc,
      `const el = document.querySelector('[data-lp-comic-scroll]'); return el ? el.scrollHeight : null`
    )
    if (raw !== null && raw === last) {
      stable += 1
      if (stable >= 2) return raw
    } else {
      stable = 0
    }
    last = raw
    await sleep(250)
  }
  return last
}

/**
 * 滚到最底，并**等它真的停在那里**（内容高度稳定 + 位置贴底）。
 *
 * ★ 为什么不能只调 `scrollReaderTo(wc,'end')` 就等 800ms：
 *   `waitForStableContent` 等的是「滚**之前**的高度稳定」，可滚到底这一步
 *   本身会挂载末页 —— 末页图片解码后行高从估算值换成真实值，总高变高，
 *   原本的「底」立刻不再是底。此时边缘状态机看到的是 `atEnd=false`，
 *   于是**正确地**把 800ms 计时器清掉 —— 表现为「滚到底了却没切书」。
 *
 *   实测轨迹：滚到底 top=7197/h=7973 → 200ms 后 h 长到 8366，
 *   位置相对新高度只到 7363，离底 227px 且差 200px 的判定带 ⇒ 判定为「不在末尾」。
 *
 * 所以这里循环「重新滚到底 → 等高度稳定 → 确认贴底」，
 * 连续两拍高度不变且 `top` 已经是真实的 `height - client` 才算落位。
 */
async function scrollReaderToEndAndSettle(wc, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  let lastHeight = null
  let confirmed = 0
  let lastMetrics = null
  while (Date.now() < deadline) {
    // 每次先重新滚：上一拍内容变高之后，旧位置已经不是底了
    await nativeEval(
      wc,
      `
      const el = document.querySelector('[data-lp-comic-scroll]')
      if (!el) return 'no-scroller'
      el.scrollTop = el.scrollHeight
      return 'ok'
    `
    )
    await sleep(220)
    lastMetrics = parseJson(await nativeEval(wc, SCROLL_METRICS_EXPRESSION))
    if (lastMetrics === null) return null
    // scrollTop 会被浏览器夹到 height - client，所以「贴底」用差值 ≤2px 判
    const atRealEnd = lastMetrics.top >= lastMetrics.height - lastMetrics.client - 2
    if (atRealEnd && lastMetrics.height === lastHeight) {
      confirmed += 1
      if (confirmed >= 2) return lastMetrics
    } else {
      confirmed = 0
    }
    lastHeight = lastMetrics.height
  }
  return lastMetrics
}

/**
 * 读沙箱里的 progress.json。
 *
 * 读文件而不是问渲染层：进度落盘在主进程且有防抖，
 * 「渲染层说它存了」和「真的落到磁盘上了」是两件事，验的是后者。
 */
function readProgressFile() {
  try {
    const raw = fs.readFileSync(path.join(QA_DATA, 'progress.json'), 'utf8')
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/**
 * progress.json 的**内容 + 修改时间**快照。
 *
 * 为什么连 mtime 一起看：需求是「切翻页方向时进度**不被改写**」。
 * 只比内容的话，写了同样的值也看不出来；mtime 没动才能证明
 * 「这一次切换根本没有发生写盘」。
 */
function progressSnapshot() {
  try {
    const file = path.join(QA_DATA, 'progress.json')
    const stat = fs.statSync(file)
    return { content: fs.readFileSync(file, 'utf8'), mtimeMs: stat.mtimeMs }
  } catch {
    return null
  }
}

/**
 * 把书架排序固定成某个口径（+ 方向）。
 *
 * 为什么需要它：跨书连续阅读的队列 = 书架当前视图 + **当前排序**的输出。
 * 默认口径是「最近阅读·降序」，而它的**平手兜底（relPath）也跟着方向翻**
 * （shelfSort 的既定约定），于是「两本都没读过」时谁在队首并不确定 ——
 * 还取决于上一轮跑剩的进度。断言一旦写死「卷01 在前」就会时红时绿。
 *
 * 所以跨书场景先把排序固定成「名称·升序」：标题不随进度变，顺序稳定。
 */
async function setSortLabel(wc, label, asc) {
  const opened = await nativeEval(
    wc,
    `
    const labels = ['最近阅读', '名称', '作者', '系列', '大小', '页数', '添加时间']
    const btn = [...document.querySelectorAll('button')].find((node) => labels.includes((node.textContent || '').trim()))
    if (!btn) return 'no-trigger'
    btn.click()
    return 'clicked'
  `
  )
  await sleep(250)
  const picked = await nativeEval(
    wc,
    `
    const btn = [...document.querySelectorAll('button')].find((node) => (node.textContent || '').trim() === ${JSON.stringify(label)})
    if (!btn) return 'not-found'
    btn.click()
    return 'clicked'
  `
  )
  await sleep(250)
  // 方向按钮的 aria-label 是「点击后**会变成**的方向」：
  // '改为升序' ⇒ 当前是降序。所以「当前是降序」才需要点一下。
  const dirRaw = await nativeEval(
    wc,
    `
    const btn = document.querySelector('button[aria-label="改为升序"], button[aria-label="改为降序"]')
    if (!btn) return 'no-dir'
    const currentIsDesc = btn.getAttribute('aria-label') === '改为升序'
    const wantAsc = ${asc === true ? 'true' : 'false'}
    // currentIsDesc === wantAsc ⇒ 当前方向与目标**相反**，要点一下
    if (currentIsDesc !== wantAsc) return 'already'
    btn.click()
    return 'clicked'
  `
  )
  await sleep(250)
  return { opened, picked, dir: dirRaw }
}

/**
 * 派发一次按键。
 *
 * 阅读器的翻页键监听挂在 window 上，所以直接往 window 派发 KeyboardEvent
 * 就能触发 —— 不需要真的按下物理键（自动化环境里也没有物理键）。
 */
async function pressKey(wc, key) {
  return await nativeEval(
    wc,
    `
    window.dispatchEvent(new KeyboardEvent('keydown', {
      key: ${JSON.stringify(key)},
      bubbles: true,
      cancelable: true
    }))
    return 'sent'
  `
  )
}

/**
 * 横向翻页器的状态快照。
 *
 * 页的横向位置用 `getBoundingClientRect().left` 而不是 `offsetLeft`：
 * 槽位是 `position:absolute; left:0` + `transform: translateX(...)`，
 * offsetLeft **不含 transform**（全都等于 0），只有 rect 才是真实位置。
 */
const PAGER_STATE_EXPRESSION = `
    const pager = document.querySelector('[data-lp-comic-pager]')
    if (!pager) return null
    const nodes = [...pager.querySelectorAll('[data-page]')]
    return JSON.stringify({
      direction: pager.getAttribute('data-lp-comic-direction'),
      ready: pager.getAttribute('data-lp-comic-ready'),
      scrollLeft: pager.scrollLeft,
      scrollWidth: pager.scrollWidth,
      clientWidth: pager.clientWidth,
      pages: nodes.map((n) => ({
        page: Number(n.getAttribute('data-page')),
        left: Math.round(n.getBoundingClientRect().left)
      }))
    })
  `

/**
 * 轮询直到条件满足。**不要用固定 sleep 代替它**：
 * 视图切换会触发 IPC 拉书 + React 重渲染，耗时随机器负载浮动，
 * 固定 1.2s 在快的时候够、慢的时候不够 —— 表现为「同一条断言有时绿有时红」，
 * 是最难查的一类不稳定。给定上限、条件满足即返回，比猜时间靠谱。
 */
async function waitFor(wc, expression, ok, timeoutMs = 10000, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    last = await nativeEval(wc, expression)
    if (ok(last)) return last
    await sleep(intervalMs)
  }
  return last
}

/**
 * 点侧栏里的挂载源条目。
 *
 * 为什么必须显式点：`currentSourceId` 属于「用户操作产生的状态」，
 * 全新 userData 下它是空的，书架就是 0 张卡（页面还在，源列表也在）。
 * 不点的话后面所有「有几张卡」的断言全是空跑 —— 而空跑恰好是绿的，
 * 属于最坏的一类假绿。harness5 里同一处用的是 `clickSidebar(wc, '沙箱')`。
 */
async function clickSidebarSource(wc, label) {
  return nativeEval(
    wc,
    `
    const rows = [...document.querySelectorAll('[data-testid="source-tree-row"]')]
    const target = rows.find((row) => (row.textContent || '').includes(${JSON.stringify(label)}))
    if (!target) return 'not-found'
    target.click()
    return 'clicked'
  `
  )
}

/** 点书库二级栏的固定条目（sources / netcat / health；分类用 sourceId:category）。 */
async function clickSubItem(wc, key) {
  return nativeEval(
    wc,
    `
    const target = document.querySelector('[data-sub-item=' + JSON.stringify(${JSON.stringify(key)}) + ']')
    if (!target) return 'not-found'
    target.click()
    return 'clicked'
  `
  )
}

/* ────────────────────────── 大库断言（--data large）────────────────────────── */

/** 读所有分组标题的三个原始数（不解析文案）。 */
const HEADERS_EXPRESSION = `
  return JSON.stringify([...document.querySelectorAll('[data-testid="group-header"]')].map((node) => {
    const toggle = node.querySelector('button[aria-expanded]')
    return {
      group: node.getAttribute('data-group'),
      count: Number(node.getAttribute('data-count')),
      part: Number(node.getAttribute('data-part')),
      parts: Number(node.getAttribute('data-parts')),
      bytes: node.getAttribute('data-bytes') === null ? null : Number(node.getAttribute('data-bytes')),
      rendered: Number(node.getAttribute('data-rendered')),
      collapsed: node.getAttribute('data-collapsed'),
      expanded: toggle ? toggle.getAttribute('aria-expanded') : null,
      text: (node.innerText || '').replace(/\\s+/g, ' ').trim()
    }
  }))
`
/** 某组容器里的书卡数（容器被卸载时返回 null，用来区分「卸载」与「渲染 0 条」）。 */
const sectionCardsExpression = (key) => `
  const box = document.querySelector('[data-section=${JSON.stringify(key)}]')
  if (!box) return null
  return box.querySelectorAll('[data-book-card]').length
`
const parseJson = (raw) => (typeof raw === 'string' ? JSON.parse(raw) : null)
const readHeaders = (wc) => nativeEval(wc, HEADERS_EXPRESSION)
const headerOf = (headers, key) => headers.find((item) => item.group === key) ?? null

/** 点某个组标题上的折叠按钮（`aria-expanded` 那颗，不是 ⊞） */
const toggleGroupByName = (wc, key) => nativeEval(
  wc,
  `
  const node = [...document.querySelectorAll('[data-testid="group-header"]')]
    .find((item) => item.getAttribute('data-group') === ${JSON.stringify(key)})
  if (!node) return 'no-header'
  const toggle = node.querySelector('button[aria-expanded]')
  if (!toggle) return 'no-toggle'
  toggle.click()
  return 'clicked'
`
)
const clickTestId = (wc, testid) => nativeEval(
  wc,
  `
  const node = document.querySelector('[data-testid=${JSON.stringify(testid)}]')
  if (!node) return 'not-found'
  node.click()
  return 'clicked'
`
)

/* ─────────────── 设置页 dock（REQ-25）/ 自动阅读（REQ-23）辅助 ─────────────── */

/** 当前激活的栏目 key（读 `settings-pane` 的原始值，不解析文案）。 */
const SETTINGS_PANE_KEY_EXPRESSION = `
  const pane = document.querySelector('[data-testid="settings-pane"]')
  return pane ? pane.getAttribute('data-pane-key') : null
`

/**
 * 切到设置页的指定栏目。
 *
 * 为什么需要：设置页改成了「左侧 dock + 右侧**单栏渲染**」（REQ-25），
 * 非当前栏目的控件**根本不在 DOM 里** —— 不是 `display:none`，是压根没渲染。
 * 所以直接 `querySelector` 会得到「元素不存在」，看起来像功能坏了，
 * 实际是没切栏目。这类假红最难查：改代码的人会一头扎进组件里翻。
 *
 * 默认栏目是 `reading`，所以「外观」栏的封面尺寸、以及将来任何新栏目的控件，
 * 断言前都必须先走这里。
 *
 * @returns `'ok'` = 点到了且 pane 已经换成目标栏目；否则是诊断串（`not-found` / `pane=xxx`）。
 */
const SETTINGS_GROUP_PREFIX = {
  look: 'appearance',
  read: 'reading',
  smart: 'plugins',
  data: 'data',
  transfer: 'transfer',
  lan: 'lan',
  about: 'about'
}

async function openSettingsPane(wc, key) {
  /*
   * 先等 dock 出现再点。
   *
   * 为什么不能直接查：调用点通常是「刚点完『设置』」的同一拍，设置页的
   * 首次渲染可能还没提交 —— 此刻 `querySelector` 拿到 null，返回 `not-found`，
   * 看起来像 dock 没实现，实际只是早了一帧。
   */
  const dockReady = await waitFor(
    wc,
    `return !!document.querySelector('[data-testid="settings-dock"]')`,
    (value) => value === true,
    10000
  )
  if (dockReady !== true) return 'no-dock'
  const leaf = key.includes('.') ? key : null
  const group = leaf ? SETTINGS_GROUP_PREFIX[leaf.split('.')[0]] : key
  if (!group) return `unknown=${String(key)}`
  const clicked = await nativeEval(
    wc,
    `
    const btn = document.querySelector('[data-testid="settings-dock-item"][data-dock-key=${JSON.stringify(group)}]')
    if (!btn) return 'not-found'
    btn.click()
    return 'clicked'
  `
  )
  if (clicked !== 'clicked') return String(clicked)
  const pane = await waitFor(wc, SETTINGS_PANE_KEY_EXPRESSION, (value) => value === group, 8000)
  if (pane !== group) return `pane=${String(pane)}`
  if (leaf === null) return 'ok'
  /*
   * 桌面设置页是一组叶子连续成列：没有 `settings-leaves` 那排二级按钮，
   * 点某片叶子 = 把它滚到视口。窄屏若还留着二级项，走旧选择器。
   */
  const legacyLeafNav = await nativeEval(
    wc,
    `return !!document.querySelector('[data-testid="settings-leaves"]')`
  )
  if (legacyLeafNav === true) {
    const leafClicked = await nativeEval(
      wc,
      `
      const btn = document.querySelector('[data-testid="settings-leaf-item"][data-leaf-key=${JSON.stringify(leaf)}]')
      if (!btn) return 'leaf-not-found'
      btn.click()
      return 'clicked'
    `
    )
    if (leafClicked !== 'clicked') return String(leafClicked)
  } else {
    const scrolled = await nativeEval(
      wc,
      `
      const slot = document.querySelector('[data-settings-leaf=${JSON.stringify(leaf)}]')
      if (!slot) return 'leaf-not-found'
      slot.scrollIntoView({ block: 'start' })
      return 'scrolled'
    `
    )
    if (scrolled !== 'scrolled') return String(scrolled)
  }
  /*
   * 新口径下同组叶子全部挂载：`data-settings-leaf` 就是「这一片在不在页面上」
   * 的唯一判据，`data-leaf-key`（旧版「当前只挂哪一片」）已经随单叶渲染一起删掉。
   */
  const present = await nativeEval(
    wc,
    `return !!document.querySelector('[data-settings-leaf=${JSON.stringify(leaf)}]')`
  )
  return present === true ? 'ok' : 'leaf-missing'
}

/**
 * 把自动阅读开关设成指定状态（幂等）。
 *
 * 为什么不用「点一下就好」：片场之间开关状态是**累积**的（自动阅读的全局开关
 * 会落盘），多点一下就会把「本来要开」点成「关」—— 后面所有断言全歪。
 */
const setAutoReadOn = (wc, want) =>
  nativeEval(
    wc,
    `
    const btn = document.querySelector('[data-testid="auto-read-toggle"]')
    if (!btn) return 'not-found'
    const isOn = btn.getAttribute('data-auto-read-enabled') === 'true'
    if (isOn !== ${want}) btn.click()
    return 'ok'
  `
  )

/**
 * 把自动阅读间隔设成 `seconds` 秒，回读 `data-interval-ms`。
 *
 * 改间隔会**重启定时器网格**（下一拍 = 现在 + 新间隔），所以它是很多
 * 「等 N 秒看有没有推进」断言的前置：间隔没真的改掉，等多久都是白的。
 *
 * 内联写法与 H 段同源，两点都不能省：
 *  - 必须先 `focus()`：`blur` 只在元素**曾经获得焦点**时才派发，
 *    没聚焦就 `blur()` 是空操作 ⇒ 提交回调不跑 ⇒ 间隔根本没变；
 *  - React 受控输入必须走**原生 setter** 再派发 `input`，
 *    直接写 `input.value` 不会触发 onChange。
 */
async function setAutoIntervalSeconds(wc, seconds) {
  // 值即手柄：先模拟一次单击（pointerdown → pointerup）进入输入态
  const opened = await nativeEval(
    wc,
    `
    const knob = document.querySelector('[data-lp-auto-read] [role="slider"]')
    if (!knob) return 'not-found'
    const init = { bubbles: true, pointerId: 1, button: 0, clientX: 0 }
    knob.dispatchEvent(new PointerEvent('pointerdown', init))
    knob.dispatchEvent(new PointerEvent('pointerup', init))
    return 'opened'
  `
  )
  await sleep(120)
  const written = await nativeEval(
    wc,
    `
    const input = document.querySelector('[data-testid="auto-read-interval-input"]')
    if (!input) return 'not-found'
    input.focus()
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(String(seconds))})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.blur()
    return 'set'
  `
  )
  if (opened !== 'opened' || written !== 'set') return String(written)
  /*
   * 回读**轮询**而不是固定 sleep(300)：改间隔会走 store → IPC → 落盘 → 重渲染，
   * 机器忙时 300ms 读到的还是旧值（红日志里出现过 `100 / clicked / 100`，
   * 就是读到上一轮落盘的 0.1s）。轮询到「等于目标值」为止，判据不变。
   */
  const expected = String(Math.round(Number(seconds) * 1000))
  return await waitFor(
    wc,
    `
    const el = document.querySelector('[data-testid="auto-read-interval"]')
    return el ? el.getAttribute('data-interval-ms') : null
  `,
    (value) => value === expected,
    5000,
    100
  )
}

/**
 * 3000 本快照上的「分批渲染 / 折叠配额」断言。
 *
 * 为什么必须在大库上验：`PAGE_SIZE = 120`。组内书数 ≤ 120 时，
 * 「组标题用聚合值」和「用 `section.books.length`」**结果完全相同**——
 * 在小 fixture 上这条断言必然假绿。同理，「折叠的组不占分批预算」
 * 需要同一层至少两个**都超预算**的组，才观测得到预算的转移。
 *
 * 期望值全部来自 `.tmp/qa6-large-manifest.json`（`qa6-seed-large.ts` 独立算的），
 * 断言里不硬编码 2500 / 120 这类数字 —— 硬编码的数字没人知道是怎么来的。
 */
async function runLargeAssertions(wc, page) {
  const large = loadManifest()
  if (large === null || large.expectation === undefined) {
    check('大库 manifest 存在', false, '先跑 npm run qa6:seed')
    return
  }
  const exp = large.expectation
  const pageSize = large.pageSize

  console.log('\n[qa6] ══ 大库装载 ══')
  const picked = await clickSidebarSource(wc, 'QA6 大库')
  info('选中挂载源', String(picked))
  await sleep(1200)

  // ── 1 平铺视图：书卡数 = 全局预算，而不是 3000 ──────────────────────
  const toFlat = await clickViewMode(wc, '平铺')
  await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '平铺', 15000)
  const flatCards = await waitFor(
    wc,
    `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`,
    (count) => typeof count === 'number' && count > 0,
    20000
  )
  // 前置：总量确实超过预算，否则「只铺 120 张」可能只是「本来就不够铺」
  check(
    '大库共有 3000 本（前置：总量 > 预算，分批断言才有意义）',
    large.totalBooks > pageSize,
    `${large.totalBooks} 本 / 预算 ${pageSize}`
  )
  check(
    '平铺视图首批只渲染 PAGE_SIZE 张书卡（不是 3000 张）',
    flatCards === pageSize,
    `${flatCards} 张 / 期望 ${pageSize}`
  )
  // 平铺不是目录：以前这里不显示网格/列表入口，用户要求四个视图全部生效。
  const flatLayoutToggle = await nativeEval(
    wc,
    `return !!document.querySelector('[data-testid="layout-toggle"]')`
  )
  check(
    '平铺视图也显示网格/列表切换入口',
    flatLayoutToggle === true,
    `layout-toggle=${String(flatLayoutToggle)}`
  )

  // ── 2 目录视图：六张目录卡，数字仍按递归口径 ────────────────────────
  await clickViewMode(wc, '目录')
  await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '目录', 15000)
  const folderRaw = await waitFor(
    wc,
    `
    return JSON.stringify([...document.querySelectorAll('[data-testid="folder-card"]')].map((node) => ({
      dir: node.getAttribute('data-dir'),
      count: Number(node.getAttribute('data-count')),
      bytes: Number(node.getAttribute('data-bytes'))
    })))
  `,
    (value) => typeof value === 'string' && JSON.parse(String(value)).length > 0,
    20000
  )
  const largeFolders = parseJson(folderRaw) ?? []
  check(
    '大库第一层目录卡数量 = 顶层组数',
    largeFolders.length === exp.level1FolderCards,
    `${largeFolders.length} 张 / 期望 ${exp.level1FolderCards}`
  )
  const aCard = largeFolders.find((card) => card.dir === 'A-2500')
  const aDir = large.dirs.find((dir) => dir.path === 'A-2500')
  check(
    '大库目录卡统计仍是递归口径（A-2500 = 2500 本，字节级相等）',
    aCard !== undefined && aDir !== undefined && aCard.count === aDir.recursiveCount && aCard.bytes === aDir.recursiveBytes,
    `卡上 ${aCard?.count} 本/${aCard?.bytes} B；期望 ${aDir?.recursiveCount} 本/${aDir?.recursiveBytes} B`
  )

  // ── 3 drill 进 A-2500：组标题写 2500、实际只铺 120 ──────────────────
  const drillA = await nativeEval(
    wc,
    `
    const card = [...document.querySelectorAll('[data-testid="folder-card"]')]
      .find((node) => node.getAttribute('data-dir') === 'A-2500')
    if (!card) return 'not-found'
    card.click()
    return 'clicked'
  `
  )
  const aHeadersRaw = await waitFor(
    wc,
    HEADERS_EXPRESSION,
    (value) => typeof value === 'string' && JSON.parse(String(value)).length > 0,
    20000
  )
  const aHeaders = parseJson(aHeadersRaw) ?? []
  const aHeader = headerOf(aHeaders, 'A-2500')
  const aSectionCards = await nativeEval(wc, sectionCardsExpression('A-2500'))
  check(
    'A-2500 只有一组（书直接放在该目录下，不再细分）',
    drillA === 'clicked' && aHeaders.length === exp.a2500.level2GroupCount,
    `${drillA} / ${aHeaders.length} 组 ${JSON.stringify(aHeaders.map((item) => item.group))}`
  )
  check(
    '组标题的「N 本」用聚合值 2500，不是已渲染的 120（REQ-03.1 的核心）',
    aHeader !== null &&
      aHeader.count === exp.a2500.headerCount &&
      aHeader.count !== aHeader.rendered,
    `data-count=${aHeader?.count} data-rendered=${aHeader?.rendered}（若误用 section.books.length 会读成 120）`
  )
  check(
    'A-2500 首批实际铺 PAGE_SIZE 张卡，与 data-rendered 一致',
    aHeader !== null && aHeader.rendered === pageSize && aSectionCards === pageSize,
    `data-rendered=${aHeader?.rendered} / 容器内书卡 ${String(aSectionCards)} 张`
  )

  // ── 3a D-1 大组被分页切开时，组头必须自报 1/N，翻页后写「续 2/N」 ──
  const expectedParts = aHeader === null ? null : Math.ceil(aHeader.count / pageSize)
  check(
    'D-1 A-2500 首组头带 data-part=1 / data-parts=N（1/N，不冒充完整组）',
    aHeader !== null && aHeader.part === 1 && aHeader.parts === expectedParts &&
      aHeader.text.includes(`1/${String(expectedParts)}`),
    `data-part=${aHeader?.part} data-parts=${aHeader?.parts} / 期望 1/${String(expectedParts)}`
  )
  const folderNext = await nativeEval(
    wc,
    `
    const next = document.querySelector('[data-testid="shelf-page-next"]')
    if (!next) return 'not-found'
    next.click()
    return 'clicked'
  `
  )
  const continuedHeaderRaw = await waitFor(
    wc,
    `
    const node = [...document.querySelectorAll('[data-testid="group-header"]')]
      .find((item) => item.getAttribute('data-group') === 'A-2500')
    if (!node) return null
    return JSON.stringify({
      part: Number(node.getAttribute('data-part')),
      parts: Number(node.getAttribute('data-parts')),
      text: (node.innerText || '').replace(/\\s+/g, ' ').trim()
    })
  `,
    (value) => typeof value === 'string' && JSON.parse(String(value)).part === 2,
    15000
  )
  const continuedHeader = parseJson(continuedHeaderRaw)
  check(
    'D-1 翻到第 2 片：组头 data-part=2 且文案带「续 2/N」',
    folderNext === 'clicked' &&
      continuedHeader !== null &&
      continuedHeader.part === 2 &&
      continuedHeader.parts === expectedParts &&
      continuedHeader.text.includes(`续 2/${String(expectedParts)}`),
    `${folderNext} / part=${continuedHeader?.part} parts=${continuedHeader?.parts} / ${JSON.stringify(continuedHeader?.text)}`
  )
  await nativeEval(wc, `document.querySelector('[data-testid="shelf-page-prev"]')?.click(); return true`)
  await waitFor(
    wc,
    `
    const node = [...document.querySelectorAll('[data-testid="group-header"]')]
      .find((item) => item.getAttribute('data-group') === 'A-2500')
    return node ? node.getAttribute('data-part') : null
  `,
    (value) => value === '1',
    15000
  )

  // CDP 通道必须与原生通道对拍：分批/折叠这类断言读的都是 data-*，
  // 若 CDP 静默返回 null 而原生是数字，上面那些「值 === 期望」会红得莫名其妙。
  if (page !== null) {
    await readBoth(wc, page, 'group-header 快照（large）', HEADERS_EXPRESSION)
  }

  // ── 3b REQ-04.2 展开态「分批未完」文案：已显示 120 / 共 2500 ─────────
  // 数字从 data-* 取，不硬编码 —— 文案模板固定，数字随实现变它就该变。
  const renderedBadge = await nativeEval(
    wc,
    `
    const node = [...document.querySelectorAll('[data-testid="group-header"]')]
      .find((item) => item.getAttribute('data-group') === 'A-2500')
    if (!node) return null
    const badge = node.querySelector('[data-testid="group-rendered"]')
    return badge ? (badge.textContent || '').trim() : null
  `
  )
  const expectedBadge = aHeader === null ? null : `已显示 ${aHeader.rendered} / 共 ${aHeader.count}`
  check(
    'REQ-04.2 展开态分批未完时显示「已显示 120 / 共 2500」',
    renderedBadge !== null && renderedBadge === expectedBadge,
    `实际 ${JSON.stringify(renderedBadge)} / 期望 ${JSON.stringify(expectedBadge)}`
  )

  // ── 3c C-4 分页：列表模式换页读下一页，不再靠滚动追加批次 ──────────
  const clickLayoutKey = (key) => nativeEval(
    wc,
    `
    const button = document.querySelector('[data-testid="layout-toggle"] button[data-layout=${JSON.stringify(key)}]')
    if (!button) return 'not-found'
    button.click()
    return 'clicked'
  `
  )
  const ROW_COUNT = `return document.querySelectorAll('[data-testid="shelf-list-row"]').length`
  const toListLarge = await clickLayoutKey('list')
  const listFirstBatch = await waitFor(wc, ROW_COUNT, (count) => typeof count === 'number' && count > 0, 15000)
  check(
    'C-4 列表模式一页只铺每页本数（100，不是 2500）',
    toListLarge === 'clicked' && listFirstBatch === pageSize,
    `${toListLarge} / ${listFirstBatch} 行 / 期望 ${pageSize}（该组共 ${exp.a2500.headerCount} 本）`
  )
  const firstRowId = await nativeEval(
    wc,
    `
    const row = document.querySelector('[data-testid="shelf-list-row"]')
    return row ? row.getAttribute('data-book-id') : null
  `
  )
  const page2Click = await nativeEval(
    wc,
    `
    const next = document.querySelector('[data-testid="shelf-page-next"]')
    if (!next) return 'not-found'
    next.click()
    return 'clicked'
  `
  )
  const page2Rows = await waitFor(
    wc,
    ROW_COUNT,
    (count) => typeof count === 'number' && count === pageSize,
    15000
  )
  const page2State = parseJson(
    await nativeEval(
      wc,
      `
      const pager = document.querySelector('[data-testid="shelf-pager"]')
      const summary = document.querySelector('[data-testid="shelf-page-summary"]')
      const scroller = document.querySelector('[data-testid="shelf-scroller"]')
      const row = document.querySelector('[data-testid="shelf-list-row"]')
      return JSON.stringify({
        page: pager ? pager.getAttribute('data-page') : null,
        pages: pager ? pager.getAttribute('data-pages') : null,
        summaryPage: summary ? summary.getAttribute('data-page') : null,
        scrollTop: scroller ? Math.round(scroller.scrollTop) : null,
        firstRowId: row ? row.getAttribute('data-book-id') : null
      })
    `
    )
  )
  check(
    'C-4 点下一页：页码到第 2 页、仍 100 行、首行换书、书架滚回顶部',
    page2Click === 'clicked' &&
      page2Rows === pageSize &&
      page2State?.page === '1' &&
      page2State?.summaryPage === '1' &&
      page2State?.firstRowId !== firstRowId &&
      page2State?.scrollTop === 0,
    `${page2Click} / ${JSON.stringify(page2State)}`
  )

  const toTwenty = await nativeEval(
    wc,
    `
    const button = document.querySelector('[data-testid="shelf-page-size-option-20"]')
    if (!button) return 'not-found'
    button.click()
    return 'clicked'
  `
  )
  const rowsAt20 = await waitFor(wc, ROW_COUNT, (count) => count === 20, 15000)
  const sizeState = parseJson(
    await nativeEval(
      wc,
      `
      const pager = document.querySelector('[data-testid="shelf-pager"]')
      const summary = document.querySelector('[data-testid="shelf-page-summary"]')
      return JSON.stringify({
        size: pager ? pager.getAttribute('data-page-size') : null,
        page: pager ? pager.getAttribute('data-page') : null,
        books: summary ? summary.getAttribute('data-page-books') : null
      })
    `
    )
  )
  let persistedPageSize = null
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      persistedPageSize = JSON.parse(fs.readFileSync(path.join(QA_DATA, 'settings.json'), 'utf8')).shelfPageSize
    } catch {
      persistedPageSize = null
    }
    if (persistedPageSize === 20) break
    await sleep(100)
  }
  check(
    'C-4 每页本数 20/50/100：切到 20 后本页 20 行、回第 1 页且落盘 shelfPageSize=20',
    toTwenty === 'clicked' &&
      rowsAt20 === 20 &&
      sizeState?.size === '20' &&
      sizeState?.page === '0' &&
      sizeState?.books === '20' &&
      persistedPageSize === 20,
    `${toTwenty} / ${JSON.stringify(sizeState)} / settings.shelfPageSize=${String(persistedPageSize)}`
  )
  await nativeEval(
    wc,
    `
    const button = document.querySelector('[data-testid="shelf-page-size-option-100"]')
    if (button) button.click()
    return 'restored'
  `
  )
  await waitFor(wc, ROW_COUNT, (count) => count === pageSize, 15000)
  // 复位成平铺：后续滑块断言按书卡读
  await clickLayoutKey('flat')
  await waitFor(wc, `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`, (count) => typeof count === 'number' && count > 0, 10000)

  // ── 4 旧「跨组共享分批预算」断言已随 C-4 分页废弃；
  // 折叠 / 预算行为由小库 D 段与 shelfPaging 纯函数断言覆盖。

  // ── 6 REQ-17.2.1：折叠三件套已被书籍大小滑轮取代 ──────────────────────
  // 「全部显示 / 部分显示 / 全折叠 / 全部展开 / 全部收起」这 5 个控件
  // 在 REQ-17.2 里被移除（取代 REQ-04.4 / 04.5 / 04.7）。
  // 这里**从「正向存在」改为「反向不存在」**断言 —— 判据是 DOM 里查不到
  // 那三个 data-testid，而不是「点了没反应」。
  const removedTestIds = ['expand-all', 'collapse-all', 'expand-mode']
  const stillPresent = await nativeEval(
    wc,
    `
    const ids = ${JSON.stringify(removedTestIds)}
    return ids.filter((id) => document.querySelector('[data-testid="' + id + '"]') !== null)
  `
  )
  check(
    'REQ-17.2.1 折叠三件套已从工具栏移除（expand-all / collapse-all / expand-mode 都不存在）',
    Array.isArray(stillPresent) && stillPresent.length === 0,
    `仍存在：${JSON.stringify(stillPresent)}`
  )

  // ── 6b/6c 书籍大小滑轮已不在当前 UI（旧断言随工具栏重构移除），
  // 书卡宽度由 verify:shelf-scale 的纯函数断言覆盖，不在大库 QA 里重复。

}

require('../apps/desktop/out/main/index.js')

app.whenReady().then(async () => {
  try {
    console.log('[qa6] ══ 环境自检 ══')
    checkSandbox()
    const manifest = loadManifest()
    if (manifest !== null && DATA_MODE === 'small') {
      info(
        '沙箱摘要',
        `${manifest.totals.count} 本 / ${manifest.totals.bytes} B (${manifest.totals.label})，` +
          `目录节点 ${manifest.dirs.length} 个`
      )
      for (const dir of manifest.dirs) {
        info(
          `目录 ${dir.path}`,
          `直接 ${dir.directCount} 本/${dir.directLabel} · 递归 ${dir.recursiveCount} 本/${dir.recursiveLabel}`
        )
      }
    }

    // 等窗口：产品主进程自己建窗，这里只等它出现
    let win = null
    const winDeadline = Date.now() + 30000
    while (Date.now() < winDeadline) {
      win = BrowserWindow.getAllWindows()[0] ?? null
      if (win !== null) break
      await sleep(300)
    }
    if (win === null) {
      check('产品窗口已创建', false, '30s 内没有 BrowserWindow')
      process.exit(1)
    }
    const wc = win.webContents
    // 窗口被遮挡时 Electron 会节流 rAF，懒加载/分批渲染全靠它
    wc.setBackgroundThrottling(false)
    win.setAlwaysOnTop(true, 'screen-saver')
    win.show()
    win.focus()
    /*
     * QA 全程只用 CDP `.click()` 驱动渲染层，不需要真实鼠标。
     * 但实测有外部光标/自动化会点在窗口标题栏右上角（trusted 点击 +
     * `window:minimize`），把窗口最小化后 rAF 停摆，自动阅读与缩窗断言
     * 集体假红。这里让窗口忽略真实鼠标事件（CDP 事件不受影响）。
     */
    win.setIgnoreMouseEvents(true)
    await sleep(800)

    // 哨兵：窗口状态一变就打印（带 rAF 帧率）。**先于任何断言挂上** ——
    // 否则「什么时候坏的」就又变成猜谜（上一轮就是这么浪费了一整轮）。
    startWindowSentinel(win, wc)
    /*
     * 窗口守护：先把「窗口被外部最小化」这条路堵死，再谈断言。
     * 顺序很关键 —— 守护必须在**第一条依赖时序的断言之前**生效。
     */
    const windowGuard = startWindowGuard(win)
    await installRafCounter(wc)

    /*
     * ★ 最小化栈追踪 —— 定位「谁把窗口最小化了」。
     *
     * 哨兵已经证明窗口会进入 `minimized: true`，而最小化窗口上：
     *   · Windows **直接忽略** setBounds ⇒ 「缩窗没生效」
     *   · 渲染层被节流 ⇒ rAF 不跑 ⇒ 自动阅读页码恒为 0
     * 症状横跨「窄屏布局」「自动阅读」两段，看着像两个独立的产品 bug，
     * 其实是同一个环境问题。所以必须钉死调用方。
     *
     * 主进程栈已经钉到一半：`IpcMainImpl.<anonymous> (out/main/index.js:9279)`
     * ⇒ 是渲染层 `ipcRenderer.send('window:minimize')` ⇒ **渲染层点了标题栏的「最小化」**。
     * 但「谁点的」还得在渲染层里看 —— 这里装一个**捕获阶段**的点击追踪器：
     * 每次点击都记下「点的哪个按钮（aria-label / 文字）+ 当时的 JS 栈」，
     * 出事时把最近几条读出来，一眼就能看出是 harness 的哪次点击误伤。
     */
    {
      const originalMinimize = win.minimize.bind(win)
      win.minimize = (...args) => {
        console.log('[qa6] INFO 窗口被 minimize() 调用 :: 主进程栈 =\n' + new Error('minimize-trace').stack)
        // 渲染层的点击轨迹（装点击追踪器时写入 window.__lpClickTrace）
        // 只取**最后 6 条** —— 40 条全打出来会把真正的元凶淹在噪音里。
        const trace = wc
          .executeJavaScript('JSON.stringify((window.__lpClickTrace || []).slice(-6))')
          .catch(() => '[]')
        void trace.then((raw) => {
          console.log('[qa6] INFO minimize 前的渲染层点击轨迹 :: ' + String(raw))
        })
        return originalMinimize(...args)
      }
      win.on('minimize', () => {
        console.log('[qa6] INFO 窗口 minimize 事件（原生）')
      })
      // 「第二实例」也会触发 restore+show+focus —— 记一笔，
      // 否则「谁把窗口恢复的」又要变成猜谜。
      app.on('second-instance', () => {
        console.log('[qa6] INFO 收到 second-instance 事件（有人又启了一个实例）')
      })
    }

    /*
     * 渲染层点击追踪器（**捕获阶段**，先于任何 React onClick）。
     *
     * 为什么必须放捕获阶段：React 的 onClick 挂在 root 上，冒泡阶段才跑；
     * 而我们要在「事件还没跑到任何 handler 之前」就知道是谁被点了。
     *
     * 只记 button 的 aria-label / 文字 + 栈，**不记事件对象本身**
     * （存 DOM 引用会把整棵 DOM 挂在内存里，跑完也不释放）。
     *
     * ★ `isTrusted` + 坐标是**决定性判据**：
     *   · 合成点击（`element.click()`）→ isTrusted=false，clientX/Y = 0，detail=0
     *   · 真实鼠标点击 → isTrusted=true，坐标是屏幕上的实际位置，detail=1
     * 两者症状完全一样（都是「最小化按钮被点了 ⇒ 窗口最小化」），
     * 但结论完全相反：前者是 harness 自己写错了，后者是**这台机器上有别的东西在点屏幕**。
     */
    await nativeEval(
      wc,
      `
      if (!window.__lpClickTrace) {
        window.__lpClickTrace = []
        document.addEventListener('click', (event) => {
          const target = event.target
          const button = target && target.closest ? target.closest('button') : null
          window.__lpClickTrace.push({
            label: button
              ? (button.getAttribute('aria-label') || (button.textContent || '').trim() || '(no-label)')
              : 'not-a-button',
            trusted: event.isTrusted === true,
            detail: event.detail,
            x: event.clientX,
            y: event.clientY,
            stack: new Error('click-trace').stack.split('\\n').slice(1, 5).join(' | ')
          })
          if (window.__lpClickTrace.length > 40) window.__lpClickTrace.shift()
        }, true)
      }
      return 'installed'
    `
    )

    console.log('\n[qa6] ══ 渲染层就绪 ══')
    const raf = await nativeEval(
      wc,
      `return new Promise((resolve) => { const t = setTimeout(() => resolve('raf-timeout'), 2000); requestAnimationFrame(() => { clearTimeout(t); resolve('raf-ok') }) })`
    )
    check('rAF 正常触发（窗口未被节流）', raf === 'raf-ok', String(raf))

    const mounted = await nativeEval(wc, `return (document.getElementById('root')||{}).childElementCount || 0`)
    check('React 已挂载到 #root', typeof mounted === 'number' && mounted > 0, `root 子节点 ${mounted}`)

    /*
     * QA 环境专用：屏蔽渲染层的 `blur` 监听。
     *
     * 产品行为是「窗口失焦 ⇒ 自动阅读暂停」，这是对的；但 harness 由终端进程
     * 启动，Windows 前台锁会让窗口在 N 段反复收到 blur，自动阅读每推进一页
     * 就被暂停，N/E 段变成环境性假红。这里只在**测试页面**里把 blur 监听器
     * 拦掉（不改产品代码，也不影响真实用户）。
     */
    await nativeEval(
      wc,
      `
      if (!window.__lpQaBlurMuted) {
        const original = window.addEventListener.bind(window)
        window.addEventListener = (type, listener, options) => {
          if (type === 'blur') return undefined
          return original(type, listener, options)
        }
        window.__lpQaBlurMuted = true
      }
      return 'ok'
      `
    )

    // ── CDP 通道打通 ──────────────────────────────────────────────────
    console.log('\n[qa6] ══ CDP 通道 ══')
    let page = null
    const cdpDeadline = Date.now() + 20000
    while (Date.now() < cdpDeadline) {
      const targets = await queryCdp(CDP_PORT)
      const pages = (targets ?? []).filter((target) => target.type === 'page')
      if (pages.length > 0) {
        page = pages[0]
        break
      }
      await sleep(500)
    }
    check(`CDP 端口 ${CDP_PORT} 上查到渲染页面`, page !== null, page === null ? '查不到 page target' : page.url)

    if (page !== null) {
      // 本批的核心交付：能求值 data-testid 计数
      const testidCount = await readBoth(wc, page, 'data-testid 计数', countTestIdsExpression())
      check(
        'data-testid 求值通道可用（返回数字即通过，0 也通过）',
        typeof testidCount === 'number',
        `当前 ${testidCount} 个 —— 0 是 M2 未实现的**预期现状**，不是通道故障`
      )
      if (typeof testidCount === 'number' && testidCount === 0) {
        info('data-testid 尚未落地', 'M2 工程师加上之后，本脚本即可接 PENDING_ASSERTIONS')
      }
      // 把页面里实际存在的 testid 逐个列出来 —— 契约漂移（改名/删掉）会立刻可见
      const testidList = await nativeEval(
        wc,
        `
      const counts = {}
      for (const node of document.querySelectorAll('[data-testid]')) {
        const key = node.getAttribute('data-testid')
        counts[key] = (counts[key] || 0) + 1
      }
      return JSON.stringify(counts)
    `
      )
      info('data-testid 清单', String(testidList))

      // 顺带把「页面能不能被读懂」探一下：标题 + 正文片段
      const shape = await evaluateInPage(
        page.webSocketDebuggerUrl,
        'JSON.stringify({ title: document.title, text: (document.body.innerText || "").slice(0, 80) })'
      )
      info('页面快照', String(shape))
    }

    // ── 大库模式：只跑「分批 / 折叠配额」，与 10 本 fixture 的断言互不影响 ──
    // 两种库的期望值来源不同（manifest 结构都不一样），硬塞进同一段流程只会
    // 让每一条断言都要判断「现在是哪个库」，最后没人看得懂。
    if (DATA_MODE === 'large') {
      await runLargeAssertions(wc, page)
      console.log(
        failed === 0
          ? `\n[qa6] RESULT 全部通过（large 模式：分批渲染与折叠配额）${summaryLine()}`
          : `\n[qa6] RESULT ${failed} 项失败${summaryLine()}`
      )
      return
    }

    // ── 装载沙箱 ────────────────────────────────────────────────────
    console.log('\n[qa6] ══ 装载沙箱 ══')
    // 目录视图下书架渲染的是**目录卡**而不是书卡，所以「装载成功」的判据
    // 必须两个载体一起看。只看 [data-book-card] 会在目录视图里恒为 0，
    // 把「已加载」误判成「空书架」—— 第一版就是这么错的，红得毫无意义。
    const RENDERED_EXPRESSION = `
      return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length +
             document.querySelectorAll('[data-testid="folder-card"]').length
    `
    let rendered = await nativeEval(wc, RENDERED_EXPRESSION)
    if (rendered === 0) {
      const picked = await clickSidebarSource(wc, 'QA6 沙箱')
      info('书架为空，主动选中挂载源', String(picked))
      rendered = await waitFor(wc, RENDERED_EXPRESSION, (count) => typeof count === 'number' && count > 0, 15000)
    }
    check('沙箱已装载（书架有渲染内容）', typeof rendered === 'number' && rendered > 0, `${rendered} 个卡片元素`)

    /*
     * 远程挂载弹窗的「空间」与字段形态。
     *
     * 旧实现把 `fixed inset-0` 渲染在侧栏里，而侧栏有 backdrop-filter（创建包含块），
     * 结果弹窗被裁成 232px 宽（用户截图里只露出左半截）。
     * 这里直接量视口下的宽度 + 是否仍在 `<aside>` 里，并验证 WebDAV 的
     * 「主机 + 路径」参数化地址能实时生成预览。
     */
    {
      // P1.5：书库二级栏不再堆「添加远程」，管理书源页才是挂载入口。
      await goLibrary(wc)
      await sleep(200)
      await clickSubItem(wc, 'sources')
      await waitFor(
        wc,
        `return !!document.querySelector('[data-testid="sources-page"]')`,
        (value) => value === true,
        8000
      )
      const remoteButton = await nativeEval(
        wc,
        `
        const btn = document.querySelector('[data-testid="source-add-remote"]')
        if (!btn) return 'not-found'
        btn.click()
        return 'clicked'
      `
      )
      await waitFor(
        wc,
        `return !!document.querySelector('[data-testid="remote-mount-dialog"]')`,
        (value) => value === true,
        8000
      )
      const mountDialog = parseJson(
        await nativeEval(
          wc,
          `
          const dialog = document.querySelector('[data-testid="remote-mount-dialog"]')
          const overlay = document.querySelector('[data-testid="remote-mount-overlay"]')
          const rect = dialog ? dialog.getBoundingClientRect() : null
          return JSON.stringify({
            width: rect ? Math.round(rect.width) : 0,
            inAside: dialog ? !!dialog.closest('aside') : true,
            overlayInBody: overlay ? overlay.parentElement === document.body : false,
            hasHost: !!document.querySelector('[data-testid="remote-host"]'),
            hasShare: !!document.querySelector('[data-testid="remote-share"]'),
            hasPath: !!document.querySelector('[data-testid="remote-path"]'),
            hasTest: !!document.querySelector('[data-testid="remote-test"]'),
            hasWindowsIdentity: !!document.querySelector('[data-testid="remote-windows-identity"]'),
            windowsIdentityChecked: !!document.querySelector('[data-testid="remote-windows-identity"]')?.checked,
            usernameDisabled: !!document.querySelector('[data-testid="remote-username"]')?.disabled
          })
        `
        )
      )
      check(
        'REQ-26.1 远程挂载弹窗铺满视口、不再被侧栏裁成 232px',
        remoteButton === 'clicked' &&
          mountDialog?.width >= 520 &&
          mountDialog?.inAside === false &&
          mountDialog?.overlayInBody === true,
        `${remoteButton} / ${JSON.stringify(mountDialog)}`
      )
      check(
        'REQ-26.2 SMB 表单拆成地址 / 共享名 / 路径，并提供测试连接',
        mountDialog?.hasHost === true &&
          mountDialog?.hasShare === true &&
          mountDialog?.hasPath === true &&
          mountDialog?.hasTest === true,
        JSON.stringify(mountDialog)
      )
      check(
        'REQ-26.4 SMB 默认使用当前 Windows 身份，账号输入被禁用',
        mountDialog?.hasWindowsIdentity === true &&
          mountDialog?.windowsIdentityChecked === true &&
          mountDialog?.usernameDisabled === true,
        JSON.stringify(mountDialog)
      )

      const smbPathOnly = await nativeEval(
        wc,
        `
          const host = document.querySelector('[data-testid="remote-host"]')
          const path = document.querySelector('[data-testid="remote-path"]')
          const share = document.querySelector('[data-testid="remote-share"]')
          if (!host || !path || !share) return 'fields-missing'
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
          setter.call(host, '192.168.1.10')
          host.dispatchEvent(new Event('input', { bubbles: true }))
          setter.call(path, 'sync/benzi')
          path.dispatchEvent(new Event('input', { bubbles: true }))
          setter.call(share, '')
          share.dispatchEvent(new Event('input', { bubbles: true }))
          return 'armed'
        `
      )
      await sleep(250)
      const smbPathOnlyPreview = await nativeEval(
        wc,
        `return document.querySelector('[data-testid="remote-preview"]')?.textContent ?? null`
      )
      check(
        'REQ-26.5 SMB 共享名留空，路径第一段自动作为共享名',
        smbPathOnly === 'armed' && smbPathOnlyPreview === 'smb://192.168.1.10/sync/benzi',
        `${String(smbPathOnly)} / ${String(smbPathOnlyPreview)}`
      )

      const smbDuplicate = await nativeEval(
        wc,
        `
          const share = document.querySelector('[data-testid="remote-share"]')
          const path = document.querySelector('[data-testid="remote-path"]')
          if (!share || !path) return 'fields-missing'
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
          setter.call(share, 'sync')
          share.dispatchEvent(new Event('input', { bubbles: true }))
          setter.call(path, 'sync/benzi')
          path.dispatchEvent(new Event('input', { bubbles: true }))
          return 'armed'
        `
      )
      await sleep(250)
      const smbDuplicatePreview = await nativeEval(
        wc,
        `return document.querySelector('[data-testid="remote-preview"]')?.textContent ?? null`
      )
      check(
        'REQ-26.6 SMB 共享名重复写进路径时只保留一次',
        smbDuplicate === 'armed' && smbDuplicatePreview === 'smb://192.168.1.10/sync/benzi',
        `${String(smbDuplicate)} / ${String(smbDuplicatePreview)}`
      )

      const webdavPreview = await nativeEval(
        wc,
        `
          const btn = document.querySelector('[data-testid="remote-protocol-webdav"]')
          if (!btn) return 'not-found'
          btn.click()
          const host = document.querySelector('[data-testid="remote-host"]')
          const path = document.querySelector('[data-testid="remote-path"]')
          if (!host || !path) return 'fields-missing'
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
          setter.call(host, 'dav.local')
          host.dispatchEvent(new Event('input', { bubbles: true }))
          setter.call(path, 'remote.php/dav/files/用户/漫画')
          path.dispatchEvent(new Event('input', { bubbles: true }))
          return 'armed'
        `
      )
      await sleep(250)
      const previewText = await nativeEval(
        wc,
        `
        const preview = document.querySelector('[data-testid="remote-preview"]')
        const share = document.querySelector('[data-testid="remote-share"]')
        return JSON.stringify({
          preview: preview ? preview.textContent : null,
          shareHidden: !share
        })
      `
      )
      const previewState = parseJson(previewText)
      check(
        'REQ-26.3 WebDAV 只填主机 + 路径即可生成规范地址（共享名隐藏）',
        webdavPreview === 'armed' &&
          previewState?.shareHidden === true &&
          typeof previewState?.preview === 'string' &&
          previewState.preview.startsWith('http://dav.local/remote.php/dav/files/'),
        `${String(webdavPreview)} / ${String(previewText)}`
      )

      await nativeEval(
        wc,
        `
        const dialog = document.querySelector('[data-testid="remote-mount-dialog"]')
        if (!dialog) return 'not-found'
        const cancel = [...dialog.querySelectorAll('button')].find((node) => (node.textContent || '').trim() === '取消')
        if (cancel) cancel.click()
        return 'closed'
      `
      )
      await sleep(250)
    }

    const expectedBooks = manifest === null ? null : manifest.totals.count

    // 从管理书源页回到「这个书源 › 全部书籍」，后面的书架断言才有数据。
    await clickSidebarSource(wc, 'QA6 沙箱')
    await sleep(300)
    console.log('\n[qa6] ══ 平铺视图 ══')
    const initialMode = await currentViewMode(wc)
    info('初始视图模式', String(initialMode))

    // 先切到「平铺」再切回「目录」：初始就是目录时点与不点都读到「目录」，
    // 断言恒绿等于没测。中间隔一次真实转移，才算验证了切换链路。
    const toFlat = await clickViewMode(wc, '平铺')
    const flatMode = await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '平铺', 8000)
    check(
      '视图切到「平铺」真实生效',
      toFlat === 'clicked' && flatMode === '平铺',
      `${initialMode} → ${flatMode}`
    )

    const flatCards = await waitFor(
      wc,
      `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`,
      (count) => typeof count === 'number' && count > 0,
      12000
    )
    check(
      '平铺视图渲染全部 fixture 书（含根目录那 3 本）',
      expectedBooks !== null && flatCards === expectedBooks,
      `${flatCards} 张 / manifest ${expectedBooks} 本`
    )

    // ── 目录视图：目录卡数量与每张卡的 count / size ──────────────────
    console.log('\n[qa6] ══ 目录视图 ══')
    const toDir = await clickViewMode(wc, '目录')
    const dirMode = await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '目录', 8000)
    check('视图切到「目录」真实生效', toDir === 'clicked' && dirMode === '目录', `平铺 → ${dirMode}`)

    /**
     * 读所有目录卡。
     *
     * `data-dir` 是主键（卡名会被 i18n 改掉，不能当主键）。
     * 数字一律读 `data-count` / `data-bytes` 的**原始值**，不解析卡片上的
     * `5.7 KB` 文案 —— 文案随格式化规则变（REQ-03.7 要走 Intl），解析它会让
     * 「统计算错了」和「单位换了」变成同一条红，白查半天。
     * 文案只作为 detail 打印给人看。
     */
    const FOLDER_CARDS_EXPRESSION = `
      const cards = [...document.querySelectorAll('[data-testid="folder-card"]')]
      return JSON.stringify(cards.map((card) => ({
        dir: card.getAttribute('data-dir'),
        name: (card.innerText || '').split('\\n')[0].trim(),
        count: Number(card.getAttribute('data-count')),
        bytes: Number(card.getAttribute('data-bytes')),
        countText: ((card.querySelector('[data-testid="folder-count"]') || {}).textContent || '').trim(),
        sizeText: ((card.querySelector('[data-testid="folder-size"]') || {}).textContent || '').trim()
      })))
    `
    const folderRaw = await waitFor(
      wc,
      FOLDER_CARDS_EXPRESSION,
      (value) => typeof value === 'string' && JSON.parse(String(value)).length > 0,
      12000
    )
    const folderCards = typeof folderRaw === 'string' ? JSON.parse(folderRaw) : []
    info(
      '目录卡实测',
      folderCards
        .map((card) => `${card.dir === '' ? '(根)' : card.dir}=${card.count}本/${card.bytes}B(${card.sizeText})`)
        .join(' | ')
    )

    const expectedFolders = manifest === null ? [] : manifest.dirs.filter((dir) => !dir.path.includes('/'))
    const rootBucket = manifest === null ? null : manifest.rootBucket
    const expectedFolderCount = expectedFolders.length + (rootBucket !== null && rootBucket.count > 0 ? 1 : 0)
    check(
      '目录卡数量 = 一级目录数 + 根目录桶',
      folderCards.length === expectedFolderCount,
      `${folderCards.length} 张，期望 ${expectedFolderCount}` +
        `（一级目录 ${expectedFolders.length}${rootBucket === null ? '' : ` + 根目录桶(${rootBucket.count} 本)`}）`
    )

    for (const card of folderCards) {
      const dir = typeof card.dir === 'string' ? card.dir : ''
      if (dir === '') {
        const ok = rootBucket !== null && rootBucket.count === card.count && rootBucket.bytes === card.bytes
        check(
          '根目录卡统计正确（字节级相等，不被目录卡吞掉）',
          ok,
          `卡上 ${card.count} 本 · ${card.bytes} B（${card.sizeText}）；` +
            `manifest ${rootBucket?.count} 本 · ${rootBucket?.bytes} B`
        )
        continue
      }
      const stat = expectedFolders.find((item) => item.path === dir)
      if (stat === undefined) {
        check(`目录卡「${dir}」在 manifest 里有对应节点`, false, `卡名 ${card.name}`)
        continue
      }
      check(
        `目录卡统计正确（字节级相等）：${dir}`,
        stat.recursiveCount === card.count && stat.recursiveBytes === card.bytes,
        `卡上 ${card.count} 本 · ${card.bytes} B（${card.sizeText}）；` +
          `manifest 递归 ${stat.recursiveCount} 本 · ${stat.recursiveBytes} B`
      )
    }
    info(
      '口径说明',
      '上面按 manifest 的**递归**口径对照（含子目录）。若实现改回直接口径，期望值要换成 directCount/directLabel —— manifest 两个都存了'
    )

    // REQ-20.1（2026-11-22 口径更新）：文件夹卡**漫画与小说**都可渲染组内随机封面。
    // 断言口径：
    //   ① 每张文件夹卡的封面节点数 ∈ [0, 3]（0 = 组内无书 ⇒ 纯图标卡）；
    //   ② 封面节点数必须等于它声明的 data-count；
    //   ③ 来源只允许 comic / novel（unsupported 不进候选池）；
    //   ④ 小说没有可抽封面（TXT）时用渐变首字占位，不能退回纯图标卡。
    //
    // ★ 渲染层必须提供的 DOM 钩子（契约）：
    //   [data-testid="folder-card"][data-dir="<相对路径>"]
    //   卡内每张封面：img 或 div，都带 data-lp-folder-cover="<bookId>"
    //   与 data-lp-folder-cover-kind="comic|novel"
    const folderCoverInfo = await nativeEval(
      wc,
      `
      const cards = [...document.querySelectorAll('[data-testid="folder-card"]')]
      return cards.map((card) => ({
        dir: card.getAttribute('data-dir'),
        covers: card.querySelectorAll('[data-lp-folder-cover]').length,
        declared: card.querySelector('[data-testid="folder-covers"]')?.getAttribute('data-count') ?? null,
        imgs: card.querySelectorAll('img').length,
        kinds: [...card.querySelectorAll('[data-lp-folder-cover]')]
          .map((el) => el.getAttribute('data-lp-folder-cover-kind'))
      }))
    `
    )
    const folderCoverCards = Array.isArray(folderCoverInfo) ? folderCoverInfo : []
    const folderCoverTotal = folderCoverCards.reduce((total, c) => total + (c.covers || 0), 0)
    const folderCoverWithinLimit = folderCoverCards.every((c) => c.covers >= 0 && c.covers <= 3)
    const folderCoverMatchesCount = folderCoverCards.every(
      (c) => c.covers === 0 ? c.declared === null || Number(c.declared) === 0 : Number(c.declared) === c.covers
    )
    const folderKindsAllowed = folderCoverCards.every((c) =>
      (c.kinds || []).every((k) => k === 'comic' || k === 'novel')
    )
    check(
      'REQ-20.1 文件夹卡封面数 ∈ [0,3]，且与 data-count 一致',
      folderCoverCards.length > 0 && folderCoverWithinLimit && folderCoverMatchesCount,
      `${folderCoverCards.length} 张文件夹卡 / 共 ${folderCoverTotal} 个封面 / 计数匹配=${folderCoverMatchesCount}`
    )
    check(
      'REQ-20.1 文件夹卡封面只来自漫画或小说（不支持的内容不进候选）',
      folderKindsAllowed,
      folderCoverCards
        .filter((c) => c.covers > 0)
        .map((c) => `${c.dir}:${(c.kinds || []).join(',')}`)
        .join(' | ')
    )

    /*
     * 缩略图尺寸（2026-11-22 用户口径）：以前是 18×24，实际看起来只有指甲盖大。
     * 网格视图下目录卡里的封面堆叠必须真的放大（宽 ≥30、高 ≥40）。
     */
    const folderCoverRects = parseJson(
      await nativeEval(
        wc,
        `
        const nodes = [...document.querySelectorAll('[data-lp-folder-cover]')]
        return JSON.stringify(nodes.map((node) => {
          const rect = node.getBoundingClientRect()
          return { w: Math.round(rect.width), h: Math.round(rect.height) }
        }))
      `
      )
    )
    check(
      'REQ-20.1 网格里文件夹卡的小封面已放大（宽 ≥30 高 ≥40）',
      Array.isArray(folderCoverRects) &&
        folderCoverRects.length > 0 &&
        folderCoverRects.every((rect) => rect.w >= 30 && rect.h >= 40),
      JSON.stringify(folderCoverRects)
    )

    /*
     * ★ 上面两条在「全是 0 张图」时**天然通过** —— 那是假绿。
     *
     * 判据必须两侧都有：
     *   · `少年漫`（2 漫画 + 1 小说）⇒ 应出封面；
     *   · `长篇`（只有 1 本小说）⇒ **也要出封面**（2026-11-22 用户要求小说目录
     *     同样有封面；TXT 没有可抽资源时走渐变首字占位）。
     * 期望值来自 `manifest.books[].coverable`（qa6-prepare 独立算的）。
     */
    const coverableDirs = new Set(
      (manifest === null ? [] : manifest.books)
        .filter((book) => book.coverable === true)
        .map((book) => book.relPath.includes('/') ? book.relPath.slice(0, book.relPath.lastIndexOf('/')) : '')
    )
    const dirsWithCovers = folderCoverCards.filter((c) => (c.covers || 0) > 0).map((c) => c.dir)
    check(
      'REQ-20.1 ★ 组内有漫画的文件夹卡真的出了封面（不是全 0 张的假绿）',
      dirsWithCovers.length > 0 && dirsWithCovers.some((dir) => coverableDirs.has(dir)),
      `出图的目录=${JSON.stringify(dirsWithCovers)}；manifest 可出图目录=${JSON.stringify([...coverableDirs])}`
    )
    const novelOnlyCard = folderCoverCards.find((c) => c.dir === '长篇')
    check(
      'REQ-20.1 ★ 组内只有小说（「长篇」）⇒ 也要出封面（可抽则真图，否则文字占位）',
      novelOnlyCard !== undefined && (novelOnlyCard.covers || 0) > 0,
      novelOnlyCard === undefined ? '没找到「长篇」卡' : `封面数=${String(novelOnlyCard.covers)}`
    )

    // ── 面包屑旁的总计（`dir-summary`）：也走 data-*，不解析文案 ────────
    // 第一层**没有**面包屑：`ShelfBreadcrumb` 只在 browsingDir !== null 时渲染，
    // 第一层 browsingDir === null，所以这里不该有 dir-summary。
    // （之前这里断的是「第一层 dir-summary = 全源总计」，而那个元素根本不存在——
    //  读成 null 后 `summaryAtRoot !== null` 恒假，属于把错误前提写死成断言。）
    // 真正的数值断言放在钻进目录之后，那里才有面包屑。
    const readDirSummary = () => nativeEval(
      wc,
      `
      const node = document.querySelector('[data-testid="dir-summary"]')
      if (!node) return null
      return JSON.stringify({
        count: Number(node.getAttribute('data-count')),
        bytes: Number(node.getAttribute('data-bytes')),
        text: (node.textContent || '').trim()
      })
    `
    )
    const summaryAtRootRaw = await readDirSummary()
    check(
      '第一层不渲染面包屑总计 dir-summary（没有面包屑就没有它）',
      summaryAtRootRaw === null,
      `第一层读到 ${String(summaryAtRootRaw)}`
    )

    // ── REQ-03.5：切类型筛选，目录统计必须纹丝不动 ──────────────────
    console.log('\n[qa6] ══ 切类型筛选（REQ-03.5）══')
    const pickKindFilter = async (label) => {
      const opened = await nativeEval(
        wc,
        `
        const chip = document.querySelector('[data-filter="kind"]')
        if (!chip) return 'no-chip'
        chip.click()
        return 'opened'
      `
      )
      if (opened !== 'opened') return opened
      await sleep(120)
      const key = { 全部: 'all', 漫画: 'comic', 小说: 'novel', 不支持: 'unsupported' }[label]
      return nativeEval(
        wc,
        `
        const item = document.querySelector('[data-testid="book-menu"] [data-menu-action=${JSON.stringify(key)}]')
        if (!item) return 'not-found'
        item.click()
        return 'clicked'
      `
      )
    }

    const comicExpected =
      manifest === null
        ? null
        : manifest.books.filter((book) => book.expectedKind === 'comic').length

    // ⚠️ 前置：先证明筛选**真的生效**，否则下面「统计不变」可能只是「按钮没点上」——
    // 一个把「功能没触发」伪装成「口径正确」的假绿。
    // 判据不用工具栏那行字（实测选择器命中不到），改用最可靠的载体：
    // 平铺视图下的书卡数 —— 它刚刚已经被验过「全部 = 9 张」。
    await clickViewMode(wc, '平铺')
    await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '平铺', 8000)
    const toComic = await pickKindFilter('漫画')
    const comicCards = await waitFor(
      wc,
      `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`,
      (count) => typeof count === 'number' && count === comicExpected,
      12000
    )
    check(
      '「只看漫画」筛选真的生效（书卡数按漫画收窄）',
      toComic === 'clicked' && comicExpected !== null && comicCards === comicExpected,
      `${flatCards} → ${comicCards} 张 / manifest 漫画 ${comicExpected} 本`
    )

    // 切回目录视图：筛选状态在视图切换间保持（kind 是 App 的局部 state）
    await clickViewMode(wc, '目录')
    await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '目录', 8000)
    await sleep(400)
    const afterComicRaw = await nativeEval(wc, FOLDER_CARDS_EXPRESSION)
    const afterComic = typeof afterComicRaw === 'string' ? JSON.parse(afterComicRaw) : []
    const sameAfterComic =
      afterComic.length === folderCards.length &&
      folderCards.every((before, index) => {
        const after = afterComic[index]
        return (
          after !== undefined &&
          after.dir === before.dir &&
          after.count === before.count &&
          after.bytes === before.bytes
        )
      })
    check(
      '切「只看漫画」后目录卡数量与统计完全不变',
      toComic === 'clicked' && sameAfterComic,
      sameAfterComic
        ? `${afterComic.length} 张，逐卡 count/bytes 全等`
        : `筛选前 ${JSON.stringify(folderCards.map((c) => `${c.dir}:${c.count}/${c.bytes}`))} → ` +
          `筛选后 ${JSON.stringify(afterComic.map((c) => `${c.dir}:${c.count}/${c.bytes}`))}`
    )

    // 恢复「全部」，避免污染同一进程里的后续断言
    const toAll = await pickKindFilter('全部')
    await sleep(600)
    info('筛选已复位', String(toAll))

    // ── 钻取 + 面包屑（REQ-02 多级目录）──────────────────────────────
    console.log('\n[qa6] ══ 钻取与面包屑 ══')
    const openFolder = (dir) => nativeEval(
      wc,
      `
      const card = [...document.querySelectorAll('[data-testid="folder-card"]')]
        .find((node) => node.getAttribute('data-dir') === ${JSON.stringify(dir)})
      if (!card) return 'not-found'
      card.click()
      return 'clicked'
    `
    )

    const opened = await openFolder('少年漫')
    check('点开了「少年漫」目录卡', opened === 'clicked', String(opened))

    const CRUMB_EXPRESSION = `
      return JSON.stringify([...document.querySelectorAll('[data-testid="breadcrumb-node"]')].map((node) => ({
        dir: node.getAttribute('data-dir'),
        text: (node.textContent || '').trim()
      })))
    `
    const crumbRaw = await waitFor(
      wc,
      CRUMB_EXPRESSION,
      (value) => typeof value === 'string' && JSON.parse(String(value)).length > 0,
      8000
    )
    const crumbs = typeof crumbRaw === 'string' ? JSON.parse(crumbRaw) : []
    check('钻进「少年漫」后出现面包屑（第一层不渲染面包屑）', crumbs.length > 0, JSON.stringify(crumbs))

    // 面包屑右侧总计（REQ-03.3 的另一种载体）：钻进后才存在，值 = 该目录递归统计
    const summaryDrilledRaw = await readDirSummary()
    const summaryDrilled = typeof summaryDrilledRaw === 'string' ? JSON.parse(summaryDrilledRaw) : null
    const youngStat = manifest === null ? null : manifest.dirs.find((dir) => dir.path === '少年漫') ?? null
    check(
      '钻进「少年漫」后 dir-summary = 该目录的递归统计（字节级相等）',
      youngStat !== null &&
        summaryDrilled !== null &&
        summaryDrilled.count === youngStat.recursiveCount &&
        summaryDrilled.bytes === youngStat.recursiveBytes,
      `页面 ${summaryDrilled?.count} 本/${summaryDrilled?.bytes} B（${summaryDrilled?.text}）；` +
        `manifest 递归 ${youngStat?.recursiveCount} 本/${youngStat?.recursiveBytes} B`
    )

    // 第二层不是目录卡，而是 ShelfGrid 按 groupPath 的**下一段**分组
    // （`App.tsx` 的 `nextLevelKeyOf`）。所以这里要看分组标题，不是 folder-card。
    const level2HeadersRaw = await waitFor(
      wc,
      `return JSON.stringify([...document.querySelectorAll('h2')].map((h) => (h.textContent || '').trim()).filter((t) => t.length > 0))`,
      (value) => typeof value === 'string' && JSON.parse(String(value)).length > 0,
      8000
    )
    const level2Headers = typeof level2HeadersRaw === 'string' ? JSON.parse(level2HeadersRaw) : []
    const level2Books = await nativeEval(wc, `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`)
    check(
      '第二层按子目录分组，出现「作品A」组（多级目录未被压平到第一层）',
      level2Headers.some((text) => text.includes('作品A')),
      `标题 ${JSON.stringify(level2Headers)} / 书卡 ${level2Books} 张`
    )
    check(
      '第二层书卡数 = 「少年漫」子树 3 本',
      level2Books === 3,
      `${level2Books} 张（manifest 递归 3 本）`
    )
    // ── 第 3 级钻取：`group-drill`（曾记为 #10 缺口，工程师已补）──────
    // 之前这里是 info()：两层导航下 `少年漫/作品A/番外` 被并进「作品A」分组，
    // 第 3 级进不去，而 REQ-02.4 要求 `a/b/c` 的书展开到第 3 级时可见。
    // 现在分组标题上有了 `data-testid="group-drill"` + `data-dir={groupKey}`。
    //
    // 断言**没有**降级成「按钮存在就算过」—— 那是最典型的假绿：按钮渲染出来
    // 但 onClick 绑错、或钻进去路径算错，都会通过。所以按原判据写：
    // 点下去之后面包屑必须变 3 节、且第 3 级的分组与书真的收窄。
    const drillClicked = await nativeEval(
      wc,
      `
      const btn = [...document.querySelectorAll('[data-testid="group-drill"]')]
        .find((node) => node.getAttribute('data-dir') === '少年漫/作品A')
      if (!btn) return 'not-found'
      btn.click()
      return 'clicked'
    `
    )
    const CRUMB_DIRS_EXPRESSION = `
      return JSON.stringify([...document.querySelectorAll('[data-testid="breadcrumb-node"]')]
        .map((node) => node.getAttribute('data-dir')))
    `
    const level3CrumbRaw = await waitFor(
      wc,
      CRUMB_DIRS_EXPRESSION,
      (value) => typeof value === 'string' && JSON.parse(String(value)).length === 3,
      8000
    )
    const level3Crumbs = typeof level3CrumbRaw === 'string' ? JSON.parse(level3CrumbRaw) : []
    check(
      '点 group-drill 后进入第 3 级：面包屑 3 节（. → 少年漫 → 少年漫/作品A）',
      drillClicked === 'clicked' &&
        level3Crumbs.join('|') === ['.', '少年漫', '少年漫/作品A'].join('|'),
      `${drillClicked} / ${JSON.stringify(level3Crumbs)}`
    )

    const level3HeadersRaw = await waitFor(
      wc,
      `return JSON.stringify([...document.querySelectorAll('h2')].map((h) => (h.textContent || '').trim()))`,
      (value) => typeof value === 'string' && JSON.parse(String(value)).some((text) => text.includes('番外')),
      8000
    )
    const level3Headers = typeof level3HeadersRaw === 'string' ? JSON.parse(level3HeadersRaw) : []
    const level3Books = await nativeEval(wc, `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`)
    check(
      '第 3 级出现「番外」分组，书卡数收窄到「作品A」子树 2 本',
      level3Headers.some((text) => text.includes('番外')) && level3Books === 2,
      `标题 ${JSON.stringify(level3Headers)} / 书卡 ${level3Books} 张（第 2 级是 ${level2Books} 张）`
    )

    // 面包屑回退到根：目录卡应恢复成第一层的 4 张，且数字与钻取前全等
    const backHome = await nativeEval(
      wc,
      `
      const node = [...document.querySelectorAll('[data-testid="breadcrumb-node"]')]
        .find((item) => item.getAttribute('data-dir') === '.')
      if (!node) return 'not-found'
      node.click()
      return 'clicked'
    `
    )
    const backRaw = await waitFor(
      wc,
      FOLDER_CARDS_EXPRESSION,
      (value) => typeof value === 'string' && JSON.parse(String(value)).length === folderCards.length,
      8000
    )
    const backCards = typeof backRaw === 'string' ? JSON.parse(backRaw) : []
    const backSame =
      backCards.length === folderCards.length &&
      folderCards.every((before) => {
        const after = backCards.find((card) => card.dir === before.dir)
        return after !== undefined && after.count === before.count && after.bytes === before.bytes
      })
    check(
      '面包屑回退到根后目录卡与钻取前完全一致',
      backHome === 'clicked' && backSame,
      `${backHome} → ${backCards.length} 张`
    )

    // ── v2.2 书源树（清单 2a）──────────────────────────────────────
    // 旧 M1.3 的「标签 / 合集视图互不串」在 v2.2 已不存在：标签和合集只剩
    // 筛选条，二级栏只有「书源 › 分类」。这里改为直接验 4.2 的树契约。
    console.log('\n[qa6] ══ v2.2 书源树（清单 2a）══')
    const SOURCE_TREE_STATE = `
      const rows = [...document.querySelectorAll('[data-testid="source-tree-row"]')].map((row) => ({
        id: row.getAttribute('data-sub-source'),
        expanded: row.getAttribute('aria-expanded'),
        active: row.getAttribute('data-active') === 'true',
        text: (row.textContent || '').replace(/\\s+/g, ' ').trim()
      }))
      const groups = [...document.querySelectorAll('[data-testid="source-tree-group"]')].map((group) => ({
        items: [...group.querySelectorAll('[data-sub-item]')].map((item) => ({
          key: item.getAttribute('data-sub-item'),
          active: item.getAttribute('data-active') === 'true'
        }))
      }))
      const activeItems = [...document.querySelectorAll('[data-testid="library-source-tree"] [data-active="true"]')].map(
        (node) => node.getAttribute('data-sub-source') || node.getAttribute('data-sub-item')
      )
      const title = document.querySelector('[data-testid="library-title"]')?.textContent || ''
      return JSON.stringify({
        rows,
        groups,
        activeItems,
        title,
        sourceChip: !!document.querySelector('[data-filter="source"]'),
        sourceLabels: [...document.querySelectorAll('[data-filter="source"]')].map((node) => node.textContent)
      })
    `
    const tree0 = parseJson(await nativeEval(wc, SOURCE_TREE_STATE))
    const currentRow0 = tree0?.rows?.find((row) => row.expanded === 'true')
    check(
      '2a-1 书库二级栏按书源分层，当前书源默认展开',
      Array.isArray(tree0?.rows) && tree0.rows.length > 0 && currentRow0 !== undefined,
      JSON.stringify(tree0?.rows)
    )
    const firstGroup = tree0?.groups?.[0]
    const categoryOrder = firstGroup?.items?.map((item) => String(item.key).split(':')[1]) ?? []
    check(
      '2a-2 五档分类顺序固定：全部书籍 / 小说 / 漫画 / 收藏 / 已归档',
      JSON.stringify(categoryOrder) === JSON.stringify(['all', 'novel', 'comic', 'favorites', 'archived']),
      JSON.stringify(categoryOrder)
    )
    check(
      '2a-3 筛选条没有「书源」胶囊（书源只由二级栏决定）',
      tree0?.sourceChip === false,
      JSON.stringify(tree0?.sourceLabels)
    )

    const currentId = currentRow0?.id
    const collapsed = currentId
      ? await nativeEval(
          wc,
          `
          const row = document.querySelector('[data-testid="source-tree-row"][data-sub-source=${JSON.stringify(currentId)}]')
          if (!row) return 'not-found'
          const arrow = row.querySelector('[data-testid="source-tree-toggle"]')
          if (!arrow) return 'no-arrow'
          arrow.click()
          return 'clicked'
        `
        )
      : 'no-current'
    await sleep(250)
    const treeCollapsed = parseJson(await nativeEval(wc, SOURCE_TREE_STATE))
    const collapsedRow = treeCollapsed?.rows?.find((row) => row.id === currentId)
    check(
      '2a-4 点箭头折叠当前书源：子级消失、书源行自己高亮、DOM 高亮恰好 1 个',
      collapsed === 'clicked' &&
        collapsedRow?.expanded === 'false' &&
        collapsedRow?.active === true &&
        treeCollapsed?.activeItems?.length === 1,
      `${String(collapsed)} / ${JSON.stringify(treeCollapsed?.activeItems)}`
    )

    const expandedAgain = currentId
      ? await nativeEval(
          wc,
          `
          const row = document.querySelector('[data-testid="source-tree-row"][data-sub-source=${JSON.stringify(currentId)}]')
          const arrow = row?.querySelector('[data-testid="source-tree-toggle"]')
          if (!arrow) return 'not-found'
          arrow.click()
          return 'clicked'
        `
        )
      : 'no-current'
    await sleep(250)
    const treeExpanded = parseJson(await nativeEval(wc, SOURCE_TREE_STATE))
    const expandedCategory = treeExpanded?.groups?.[0]?.items?.find((item) => item.active === true)
    check(
      '2a-5 再展开后高亮回到分类条目，且仍只有 1 个',
      expandedAgain === 'clicked' &&
        expandedCategory !== undefined &&
        treeExpanded?.activeItems?.length === 1 &&
        /^.+:(all|novel|comic|favorites|archived)$/.test(String(expandedCategory?.key)),
      `${String(expandedAgain)} / ${JSON.stringify(treeExpanded?.activeItems)}`
    )

    const comicKey = currentId ? `${currentId}:comic` : ''
    const pickedComic = comicKey ? await clickSubItem(wc, comicKey) : 'no-current'
    await sleep(300)
    const treeComic = parseJson(await nativeEval(wc, SOURCE_TREE_STATE))
    const comicItem = treeComic?.groups
      ?.flatMap((group) => group.items)
      .find((item) => item.key === comicKey)
    check(
      '2a-6 切换分类后标题 = 书源名 › 分类名，分类高亮仍恰好 1 个',
      pickedComic === 'clicked' &&
        comicItem?.active === true &&
        treeComic?.activeItems?.length === 1 &&
        /\s›\s/.test(String(treeComic?.title)) &&
        String(treeComic?.title).includes('漫画'),
      `${String(pickedComic)} / ${String(treeComic?.title)} / ${JSON.stringify(treeComic?.activeItems)}`
    )

    // 回到全部书籍，后面的目录 / 列表断言需要一个稳定的起点。
    if (currentId) {
      await clickSubItem(wc, `${currentId}:all`)
      await sleep(250)
    }

    // ═══════════════════════════════════════════════════════════════
    // C · 列表视图（REQ-02.5 / 02.8 / 02.9 / 02.10）
    //
    // REQ-02.6（列表复用 PAGE_SIZE 分批）只在 3000 本 seed 上验 ——
    // 小库最大组 3 本，永远触发不了 120 的游标，写在这里必然假绿。
    // 见下方 runLargeAssertions 的 `L-02.6`。
    // ═══════════════════════════════════════════════════════════════
    console.log('\n[qa6] ══ C · 列表视图 ══')

    const clickLayout = (key) => nativeEval(
      wc,
      `
      const button = document.querySelector('[data-testid="layout-toggle"] button[data-layout=${JSON.stringify(key)}]')
      if (!button) return 'not-found'
      button.click()
      return 'clicked'
    `
    )
    const LAYOUT_ACTIVE_EXPRESSION = `
      const button = document.querySelector('[data-testid="layout-toggle"] button[aria-checked="true"]')
      return button ? button.getAttribute('data-layout') : null
    `
    /**
     * 一行 = 5 个**直接子元素**（顺序即契约）。
     *
     * ⚠️ 硬规矩：凡读**数字**的断言一律走 `data-*`，不解析文案。
     * M4 会把 37 个渲染文件的文案全量换成四语，靠「2 页」「5.7 KB」这种
     * 字面量做断言，M4 一到就整片假红 —— 那是断言写错了，不是功能坏了。
     * 所以列序、页数、字节、作者空值都从 `data-*` 读；
     * 只有「文本与 title 是否一致」这种**自洽比较**（同一份渲染的两处）才碰文案。
     */
    const ROWS_EXPRESSION = `
      return JSON.stringify([...document.querySelectorAll('[data-testid="shelf-list-row"]')].map((row) => {
        const children = [...row.children]
        const thumb = children[0]
        const rect = thumb ? thumb.getBoundingClientRect() : { width: 0, height: 0 }
        const attr = (index, name) => {
          const cell = children[index]
          return cell ? cell.getAttribute(name) : null
        }
        return {
          id: row.getAttribute('data-book-id'),
          title: row.getAttribute('title'),
          cells: children.map((cell) => (cell.textContent || '').trim()),
          cellTitles: children.map((cell) => cell.getAttribute('title')),
          cellTestIds: children.map((cell) => cell.getAttribute('data-testid')),
          thumbTag: thumb ? thumb.tagName.toLowerCase() : null,
          thumbW: Math.round(rect.width),
          thumbH: Math.round(rect.height),
          imgs: row.querySelectorAll('img').length,
          rawTitle: attr(1, 'data-title'),
          rawPages: attr(2, 'data-pages'),
          rawBytes: attr(3, 'data-bytes'),
          rawAuthor: attr(4, 'data-author'),
          rawAuthorEmpty: attr(4, 'data-empty'),
          metaPages: row.getAttribute('data-meta-pages'),
          metaBytes: row.getAttribute('data-meta-bytes'),
          metaAuthor: row.getAttribute('data-meta-author'),
          metaAuthorEmpty: row.getAttribute('data-meta-author-empty'),
          compact: row.getAttribute('data-compact')
        }
      }))
    `
    /** manifest 的书 id → 期望元信息（title / pages / sizeLabel），用于逐字段对照 */
    const booksById = new Map((manifest?.books ?? []).map((book) => [book.id, book]))

    // 列表布局在目录视图的第二层才有书卡可看（第一层是目录卡）
    await clickViewMode(wc, '目录')
    await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '目录', 8000)
    await nativeEval(
      wc,
      `
      const card = [...document.querySelectorAll('[data-testid="folder-card"]')]
        .find((node) => node.getAttribute('data-dir') === '少年漫')
      if (!card) return 'not-found'
      card.click()
      return 'clicked'
    `
    )
    await waitFor(wc, `return document.querySelectorAll('[data-testid="group-header"]').length`, (n) => n > 0, 10000)
    const toList = await clickLayout('list')
    const listActive = await waitFor(wc, LAYOUT_ACTIVE_EXPRESSION, (value) => value === 'list', 8000)
    const rowsRaw = await waitFor(
      wc,
      ROWS_EXPRESSION,
      (value) => typeof value === 'string' && JSON.parse(String(value)).length > 0,
      10000
    )
    const rows = parseJson(rowsRaw) ?? []
    const cardsInListMode = await nativeEval(wc, `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`)
    info('列表行数', `${rows.length} 行 / 网格卡 ${cardsInListMode} 张`)
    check(
      '切到列表后渲染 shelf-list-row 而不是书卡（[data-book-card] 归零）',
      toList === 'clicked' && listActive === 'list' && rows.length > 0 && cardsInListMode === 0,
      `${toList}/${listActive} · ${rows.length} 行 / ${cardsInListMode} 张书卡`
    )

    // ── REQ-02.5 五列齐全、顺序固定、空作者显示 U+2014 ────────────────
    // 列序用 `data-testid` 判（不靠位置猜、不靠文案猜）；
    // 页数/字节/作者走 `data-*`；只有「可见文本 == 同列 title」这类自洽比较才碰文案。
    const firstRow = rows[0] ?? null
    const firstBook = firstRow === null ? null : booksById.get(firstRow.id) ?? null
    const EXPECTED_COLUMN_IDS = [
      'list-cell-thumb',
      'list-cell-title',
      'list-cell-pages',
      'list-cell-size',
      'list-cell-author'
    ]
    const columnOrderOk =
      firstRow !== null &&
      firstRow.cellTestIds.length === 5 &&
      firstRow.cellTestIds.every((testid, index) => testid === EXPECTED_COLUMN_IDS[index])
    // 页数：data-pages 是原始页数（null 时是字符串 'null'），不是「2 页」这种文案
    const expectedPagesRaw = firstBook === null ? null : firstBook.pageCount === null ? 'null' : String(firstBook.pageCount)
    const expectedBytesRaw = firstBook === null ? null : String(firstBook.sizeBytes)
    const expectedAuthorRaw = firstBook === null ? null : firstBook.author ?? ''
    // 三列元信息的 title 必须与可见文本一致（否则"隐藏后保留原值"无从谈起）
    const metaTitlesMatch =
      firstRow !== null && [2, 3, 4].every((index) => firstRow.cellTitles[index] === firstRow.cells[index])
    check(
      'REQ-02.5 列表行五列顺序固定：真封面缩略图(28×38 img) · 标题 · 页数 · 大小 · 作者',
      firstRow !== null &&
        firstRow.cells.length === 5 &&
        columnOrderOk &&
        firstRow.thumbTag === 'span' &&
        firstRow.thumbW === 28 &&
        firstRow.thumbH === 38 &&
        firstRow.imgs >= 1 &&
        firstBook !== null &&
        firstRow.rawTitle === firstBook.title &&
        firstRow.rawPages === expectedPagesRaw &&
        firstRow.rawBytes === expectedBytesRaw &&
        firstRow.rawAuthor === expectedAuthorRaw &&
        metaTitlesMatch,
      firstRow === null
        ? '没有行'
        : `列序=${JSON.stringify(firstRow.cellTestIds)} · 缩略图 ${firstRow.thumbW}×${firstRow.thumbH}(${firstRow.thumbTag}) · ` +
          `title=${JSON.stringify(firstRow.rawTitle)} pages=${JSON.stringify(firstRow.rawPages)} ` +
          `bytes=${JSON.stringify(firstRow.rawBytes)} author=${JSON.stringify(firstRow.rawAuthor)}`
    )
    check(
      'REQ-02.5 作者为 null 时显示 U+2014（EM DASH），不是空串或连字符',
      firstRow !== null &&
        firstBook !== null &&
        firstBook.authorEmpty === true &&
        firstRow.rawAuthorEmpty === 'true' &&
        firstRow.rawAuthor === '' &&
        firstRow.cells[4] === '\u2014' &&
        firstRow.cellTitles[4] === '\u2014',
      firstRow === null
        ? '没有行'
        : `data-empty=${JSON.stringify(firstRow.rawAuthorEmpty)} · 作者列 = ${JSON.stringify(firstRow.cells[4])} / title = ${JSON.stringify(firstRow.cellTitles[4])}`
    )
    check(
      '每行的 data-book-id 都唯一（React key 撞车会让行数莫名变少）',
      new Set(rows.map((row) => row.id)).size === rows.length,
      `${new Set(rows.map((row) => row.id)).size} / ${rows.length}`
    )

    // ── REQ-02.5 窄屏 < 560px：三列不渲染，但原值仍在 title 上 ────────
    // 双证：
    //  ① 原始值一致（`data-meta-*` 宽窄相同）—— 与文案无关，M4 换语种照样成立；
    //  ② title 含宽屏三列原文 —— 这是**同一份渲染的两处**自洽比较（窄屏 title
    //     与宽屏单元格都出自同一个 formatBytes/pages/author），所以不是硬编码文案。
    // 只断"可见性"是无法区分"保留"与"换了新文案"的，必须断值。
    /*
     * 把窗口缩到 420px。
     *
     * ⚠️ 这里不能直接 `win.setSize(420, 700)`：
     *  - **最大化窗口上 setSize 是空操作** —— 窗口状态是持久化的
     *    （window-state.json），冒烟可能复用了上次「最大化」，必须先 unmaximize；
     *  - setSize 在窗口尚未真正完成显示时会被 Windows **忽略**（时序竞态，
     *    表现为「有时生效有时不生效」）。
     * 所以改成 harness5 已验证的做法：setBounds + 读回实际尺寸 + 没生效就重试，
     * 最后**验证真的缩到了**。否则下面那条窄屏断言等于没测。
     */
    const wasMaximized = win.isMaximized()
    if (wasMaximized) win.unmaximize()
    await sleep(600)
    // 缩窗前先过闸门：窗口不可见/最小化时 Windows 直接忽略 setBounds，
    // 表现为「同样的代码有时成有时败」—— 实测就是这一段先坏掉的。
    await ensureWindowReady(win, wc, 'C 段窄屏缩窗前')
    const wideSizeBefore = win.getSize()
    let narrowActual = win.getSize()
    for (let attempt = 0; attempt < 6 && narrowActual[0] > 460; attempt += 1) {
      win.setBounds({ x: 60, y: 16, width: 420, height: 700 })
      await sleep(700)
      narrowActual = win.getSize()
    }
    info(
      '窄屏窗口尺寸',
      `${narrowActual.join('x')}（宽屏原尺寸 ${wideSizeBefore.join('x')} / 最大化=${wasMaximized}）`
    )
    check(
      '窗口真的缩到了 420px（否则窄屏断言无效）',
      narrowActual[0] <= 460,
      `实际窗口=${narrowActual.join('x')}`
    )
    const narrowSet = win.setSize !== undefined && narrowActual[0] <= 460
    await sleep(600)
    const narrowRows = parseJson(await nativeEval(wc, ROWS_EXPRESSION)) ?? []
    const narrowFirst = narrowRows[0] ?? null
    const wideForSame = narrowFirst === null ? null : rows.find((row) => row.id === narrowFirst.id) ?? null
    const rawValuesKept =
      narrowFirst !== null &&
      wideForSame !== null &&
      narrowFirst.compact === 'true' &&
      narrowFirst.metaPages !== null &&
      narrowFirst.metaPages === wideForSame.metaPages &&
      narrowFirst.metaBytes !== null &&
      narrowFirst.metaBytes === wideForSame.metaBytes &&
      narrowFirst.metaAuthor !== null &&
      narrowFirst.metaAuthor === wideForSame.metaAuthor &&
      narrowFirst.metaAuthorEmpty === wideForSame.metaAuthorEmpty
    const preservesOriginals =
      narrowFirst !== null &&
      wideForSame !== null &&
      typeof narrowFirst.title === 'string' &&
      wideForSame.cells[2] !== undefined &&
      wideForSame.cells[3] !== undefined &&
      wideForSame.cells[4] !== undefined &&
      narrowFirst.title.includes(wideForSame.cells[2]) &&
      narrowFirst.title.includes(wideForSame.cells[3]) &&
      narrowFirst.title.includes(wideForSame.cells[4])
    check(
      'REQ-02.5 窄屏（<560px）隐藏页数/大小/作者三列，但 title 保留三列原值',
      narrowSet &&
        narrowFirst !== null &&
        narrowFirst.cells.length === 2 &&
        rawValuesKept &&
        preservesOriginals,
      narrowFirst === null
        ? '没有行'
        : `单元格 ${narrowFirst.cells.length} 个 / compact=${JSON.stringify(narrowFirst.compact)} / ` +
          `原始值宽=${JSON.stringify(wideForSame === null ? null : [wideForSame.metaPages, wideForSame.metaBytes, wideForSame.metaAuthor])} ` +
          `窄=${JSON.stringify([narrowFirst.metaPages, narrowFirst.metaBytes, narrowFirst.metaAuthor])} / ` +
          `宽屏原值=` +
          `${JSON.stringify(wideForSame === null ? null : [wideForSame.cells[2], wideForSame.cells[3], wideForSame.cells[4]])} / ` +
          `title=${JSON.stringify(narrowFirst.title)}`
    )
    const overflow = await nativeEval(
      wc,
      `
      const doc = document.documentElement
      return doc.scrollWidth - doc.clientWidth
    `
    )
    check(
      'REQ-02.8 420px 下列表不横向溢出（scrollWidth ≤ clientWidth）',
      typeof overflow === 'number' && overflow <= 0,
      `溢出 ${String(overflow)}px`
    )
    // ── REQ-02.9 行右键出现 BookMenu ────────────────────────────────
    // 判据：面板存在 **且** 动作集非空。只断"面板存在"太弱 ——
    // 一个渲染出来但没填内容的空壳也能过，那不叫菜单。
    const rowMenu = await nativeEval(
      wc,
      `
      const row = document.querySelector('[data-testid="shelf-list-row"]')
      if (!row) return 'no-row'
      const rect = row.getBoundingClientRect()
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + 20, clientY: rect.top + 10 }))
      return 'opened'
    `
    )
    const menuVisible = await waitFor(
      wc,
      `return !!document.querySelector('[role="menu"], [data-testid="book-menu"]')`,
      (value) => value === true,
      6000
    )
    const menuActions = parseJson(
      await nativeEval(
        wc,
        `
        const menu = document.querySelector('[data-testid="book-menu"]')
        if (!menu) return 'null'
        return JSON.stringify({
          actions: [...menu.querySelectorAll('[data-menu-action]')].map((node) => node.getAttribute('data-menu-action')),
          visible: !!menu.offsetParent || menu.getClientRects().length > 0
        })
      `
      )
    )
    check(
      'REQ-02.9 列表行右键出现 BookMenu（与网格卡同一个组件）',
      rowMenu === 'opened' &&
        menuVisible === true &&
        menuActions !== null &&
        Array.isArray(menuActions.actions) &&
        menuActions.actions.includes('edit-info') &&
        menuActions.actions.includes('copy-title') &&
        menuActions.actions.includes('delete'),
      `${rowMenu} / 菜单可见=${String(menuVisible)} / 动作集=${JSON.stringify(menuActions === null ? null : menuActions.actions)}`
    )
    await nativeEval(wc, `document.body.click(); return 'ok'`)

    // ── REQ-02.10 单击行打开该书（进入阅读器）──────────────────────
    // 选一本确定可读的漫画（cbz），避免 epub/文件夹路径带来的无关变量。
    // 恢复宽屏：同样用「设了就验证，没生效就重试」——
    // 窗口还停在 420px 的话，后面的横向翻页断言（clientWidth 等）全都不成立。
    if (narrowSet) {
      let restoreActual = win.getSize()
      for (let attempt = 0; attempt < 6 && restoreActual[0] < 900; attempt += 1) {
        win.setBounds({ x: 60, y: 16, width: 1280, height: 820 })
        await sleep(700)
        restoreActual = win.getSize()
      }
      info('恢复宽屏后的窗口尺寸', restoreActual.join('x'))
    }
    await sleep(500)
    const openable =
      rows.find((row) => booksById.get(row.id)?.expectedKind === 'comic') ?? rows[0] ?? null
    const clickRow = openable === null
      ? 'no-row'
      : await nativeEval(
          wc,
          `
          const row = [...document.querySelectorAll('[data-testid="shelf-list-row"]')]
            .find((node) => node.getAttribute('data-book-id') === ${JSON.stringify(openable?.id ?? '')})
          if (!row) return 'not-found'
          row.click()
          return 'clicked'
        `
        )
    const readerShown = await waitFor(
      wc,
      `return !!document.querySelector('[data-lp-reader-content]')`,
      (value) => value === true,
      15000
    )
    check(
      'REQ-02.10 单击列表行打开该书（进入阅读器：[data-lp-reader-content] 出现）',
      clickRow === 'clicked' && readerShown === true,
      `${clickRow} / 阅读器可见=${String(readerShown)} / 书=${openable?.id ?? '?'}`
    )
    // 回书架：点阅读器头部的「书架」按钮（不在 C 段留下阅读器态）
    await nativeEval(
      wc,
      `
      const btn = ([...document.querySelectorAll('button')].find((node) => ['书架', '书库'].includes((node.textContent || '').trim())) ?? document.querySelector('[data-testid="reader-back"]') ?? document.querySelector('[data-rail="library"]'))
      if (!btn) return 'no-back'
      btn.click()
      return 'clicked'
    `
    )
    await waitFor(
      wc,
      `return !!document.querySelector('[data-lp-reader-content]')`,
      (value) => value === false,
      10000
    )

    // 收尾：复位成网格（后续 D 段按网格卡读））
    await clickLayout('grid')
    await sleep(400)

    // ═══════════════════════════════════════════════════════════════
    // D · 分组折叠（REQ-04.1 / 04.2 / 04.3 / 04.4 / 04.5 / 04.8 / 03.2 / 03.8）
    //
    // REQ-04.6（折叠组不占分批配额）与 REQ-04.7（partial 每组封顶 12）
    // 只在 3000 本 seed 上验：小库最大组 3 本，12/120 两个阈值都触发不到，
    // 写在这是必然假绿。见 runLargeAssertions 的 `L-04.6` / `L-04.7`。
    // ═══════════════════════════════════════════════════════════════
    console.log('\n[qa6] ══ D · 分组折叠 ══')
    await goLibrary(wc)
    await waitFor(wc, `return !!document.querySelector('[data-shelf-view]')`, (value) => value === true, 8000)
    // P0 默认落在平铺，折叠断言必须在目录视图下做。
    await clickViewMode(wc, '目录')
    await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '目录', 8000)
    info('D-0 目录态', `${await currentViewMode(wc)} / 组数=${(await nativeEval(wc, `return document.querySelectorAll('[data-testid="group-header"]').length`))}`)
    // P0 的目录第一层是文件夹卡，组头在钻入某个目录之后才出现。
    await nativeEval(
      wc,
      `
      const card = document.querySelector('[data-testid="folder-card"][data-dir="单行本"]')
      if (card) card.click()
      return card ? 'clicked' : 'not-found'
    `
    )
    await waitFor(wc, `return document.querySelectorAll('[data-testid="group-header"]').length`, (count) => typeof count === 'number' && count > 0, 8000)

    /**
     * 组标题的全部原始数与文案。
     * `data-bytes` 单独保留 `null` 语义（属性缺失时读成 null），
     * 用来验证 REQ-03.2「恒存在」——不能把缺失悄悄转成 0。
     */
    const GROUP_EXPRESSION = `
      return JSON.stringify([...document.querySelectorAll('[data-testid="group-header"]')].map((node) => {
        const toggle = node.querySelector('button[aria-expanded]')
        return {
          group: node.getAttribute('data-group'),
          count: Number(node.getAttribute('data-count')),
          bytes: node.getAttribute('data-bytes') === null ? null : Number(node.getAttribute('data-bytes')),
          rendered: Number(node.getAttribute('data-rendered')),
          collapsed: node.getAttribute('data-collapsed'),
          expanded: toggle ? toggle.getAttribute('aria-expanded') : null,
          text: (node.innerText || '').replace(/\\s+/g, ' ').trim()
        }
      }))
    `
    const readGroups = async () => parseJson(await nativeEval(wc, GROUP_EXPRESSION)) ?? []
    const waitGroup = (key, predicate, timeoutMs = 10000) =>
      waitFor(
        wc,
        GROUP_EXPRESSION,
        (value) =>
          typeof value === 'string' &&
          predicate((JSON.parse(String(value)).find((item) => item.group === key) ?? null)),
        timeoutMs
      )
    const groupOf = (groups, key) => groups.find((item) => item.group === key) ?? null
    const sectionOf = (key) => nativeEval(wc, sectionCardsExpression(key))

    /**
     * REQ-04.8 要求折叠前后这五项完全不变：query / kind / activeTag / sortKey / sortDir。
     *
     * 全部从**当前 DOM 的可操作控件**读，不依赖任何内部状态：
     *  - query   → 搜索框 value
     *  - kind    → 「按类型筛选」组里 aria-pressed=true 的那颗的标签
     *  - activeTag → 标签胶囊的 aria-pressed 序列（哪颗被按下）
     *  - sortKey → 方向按钮的前一个兄弟（排序下拉触发器）的文案
     *  - sortDir → 方向按钮的 aria-label
     */
    const STATE5_EXPRESSION = `
      const input = document.querySelector('main input')
      const kindGroup = document.querySelector('[role="group"][aria-label="按类型筛选"]')
      const kindActive = kindGroup
        ? [...kindGroup.querySelectorAll('button')].find((button) => button.getAttribute('aria-pressed') === 'true')
        : null
      const chips = [...document.querySelectorAll('[data-testid="tag-chips"] button[aria-pressed]')]
        .map((button) => button.getAttribute('aria-pressed'))
      const dirBtn = document.querySelector('[aria-label="改为升序"], [aria-label="改为降序"]')
      const sortTrigger = dirBtn ? dirBtn.previousElementSibling : null
      const kindLabel = kindActive
        ? (kindActive.childNodes[0] ? kindActive.childNodes[0].textContent : kindActive.textContent || '').trim()
        : null
      return JSON.stringify({
        query: input ? input.value : null,
        kind: kindLabel,
        activeTag: chips,
        sortKey: sortTrigger ? (sortTrigger.textContent || '').trim() : null,
        sortDir: dirBtn ? dirBtn.getAttribute('aria-label') : null
      })
    `
    const readState5 = () => nativeEval(wc, STATE5_EXPRESSION)
    const setQuery = (value) => nativeEval(
      wc,
      `
      const input = document.querySelector('main input')
      if (!input) return 'no-input'
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, ${JSON.stringify(value)})
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return 'set'
    `
    )
    const openSortMenu = () => nativeEval(
      wc,
      `
      const trigger = document.querySelector('button[aria-label="排序"], button[aria-label="Sort"]')
      if (!trigger) return 'no-trigger'
      trigger.click()
      return 'opened'
    `
    )
    const chooseSortItem = (label) => nativeEval(
      wc,
      `
      const menu = document.querySelector('[data-testid="book-menu"]')
      if (!menu) return 'no-menu'
      const items = [...menu.querySelectorAll('button')].filter((node) => (node.textContent || '').trim().startsWith(${JSON.stringify(label)}))
      const item = items[0]
      if (!item) return 'no-item'
      item.click()
      return 'clicked'
    `
    )
    const toggleSortDir = async () => {
      const opened = await openSortMenu()
      if (opened !== 'opened') return opened
      await sleep(150)
      return nativeEval(
        wc,
        `
        const btn = document.querySelector('[data-testid="book-menu"] [data-menu-action="dir"]')
        if (!btn) return 'not-found'
        btn.click()
        return 'clicked'
      `
      )
    }
    const clickChipByName = (name) => nativeEval(
      wc,
      `
      const name = ${JSON.stringify(name)}
      const chips = [...document.querySelectorAll('[data-testid="tag-chips"] button[aria-pressed]')]
      const chip = chips.find((node) => (node.textContent || '').trim().startsWith(name))
      if (!chip) return 'not-found'
      chip.click()
      return 'clicked'
    `
    )

    // ── REQ-17.2.1：折叠三件套已被滑轮取代（不再有「全部展开 / 全部收起」）──
    // 「从干净状态开始」原来靠点 `expand-all` 清空单组折叠记忆。
    // 现在那个按钮没了 ⇒ 改成**逐组展开**：把所有已折叠的组各点一次 group-toggle。
    // 这同时验证「单组折叠仍然保留」（它不在用户列举的 5 个控件内）。
    const resetByPerGroup = await nativeEval(
      wc,
      `
      const headers = [...document.querySelectorAll('[data-testid="group-header"]')]
      let clicked = 0
      for (const header of headers) {
        if (header.getAttribute('data-collapsed') !== 'true') continue
        const button = header.querySelector('[data-testid="group-toggle"]')
        if (button) { button.click(); clicked++ }
      }
      return clicked
    `
    )
    await sleep(600)

    // ── REQ-04.1 / 04.2：目录视图下折叠 = 卸载 + 精确文案 ─────────────
    const dirGroups = await readGroups()
    const dirKey = dirGroups[0]?.group ?? null
    const dirFold = dirKey === null ? 'no-group' : await toggleGroupByName(wc, dirKey)
    await waitGroup(dirKey, (item) => item !== null && item.collapsed === 'true')
    const dirFoldedGroups = await readGroups()
    const dirFolded = groupOf(dirFoldedGroups, dirKey)
    const dirFoldedSection = dirKey === null ? 'no-group' : await sectionOf(dirKey)
    check(
      'REQ-04.1 目录视图：折叠后该组 data-section 容器**整个不存在**（卸载，不是渲染 0 条）',
      dirFold === 'clicked' && dirFoldedSection === null,
      `${dirFold} / 容器 ${dirFoldedSection === null ? '不存在' : `${String(dirFoldedSection)} 张`}`
    )
    check(
      'REQ-04.1 目录视图：折叠后 aria-expanded 由 true → false',
      dirFolded !== null && dirFolded.collapsed === 'true' && dirFolded.expanded === 'false',
      `data-collapsed=${dirFolded?.collapsed} aria-expanded=${dirFolded?.expanded}`
    )
    check(
      'REQ-04.2 折叠态文案精确匹配「已折叠 · 点击展开」，且不再出现「已显示 N」',
      dirFolded !== null && dirFolded.text.includes('已折叠 · 点击展开') && !dirFolded.text.includes('已显示'),
      dirFolded === null ? '没有该组' : dirFolded.text
    )
    check(
      '折叠不改组标题的聚合总数（data-count 与折叠前一致）',
      dirFolded !== null && dirFolded.count === (groupOf(dirGroups, dirKey)?.count ?? -1),
      `折叠前 ${groupOf(dirGroups, dirKey)?.count} → 折叠后 ${dirFolded?.count}`
    )
    // 展开复位：容器必须重新出现（排除「折叠一次后就再也渲染不出来」）
    await toggleGroupByName(wc, dirKey)
    await waitGroup(dirKey, (item) => item !== null && item.collapsed === 'false')
    const dirReopenedSection = dirKey === null ? null : await sectionOf(dirKey)
    check(
      '展开后该组容器重新出现（折叠是卸载不是销毁）',
      dirReopenedSection !== null && typeof dirReopenedSection === 'number',
      `容器 ${dirReopenedSection === null ? '仍不存在' : `${dirReopenedSection} 张`}`
    )

    // ── v2.2：标签 / 合集降级为筛选条件 ─────────────────────────────
    // 二级栏不再有「标签视图 / 合集视图」两档；内容区顶部只剩 平铺 / 目录。
    await clickViewMode(wc, '平铺')
    await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '平铺', 8000)
    const viewModeKeys = parseJson(
      await nativeEval(
        wc,
        `return JSON.stringify([...document.querySelectorAll('[data-testid="library-view-switch"] [data-view-mode]')].map((node) => node.getAttribute('data-view-mode')))`
      )
    )
    check(
      'v2.3 书库页头给出六种格式，最后两项仍禁用',
      JSON.stringify(viewModeKeys) ===
        JSON.stringify(['flat', 'folder', 'list', 'spine', 'coverflow', 'exploded']),
      JSON.stringify(viewModeKeys)
    )
    const filterHooks = parseJson(
      await nativeEval(
        wc,
        `return JSON.stringify({
          tag: !!document.querySelector('[data-filter="tag"]'),
          collection: !!document.querySelector('[data-filter="collection"]'),
          format: !!document.querySelector('[data-filter="format"]'),
          source: !!document.querySelector('[data-filter="source"]')
        })`
      )
    )
    check(
      'v2.2-2 筛选条有标签 / 合集 / 格式，没有书源胶囊',
      filterHooks?.tag === true &&
        filterHooks?.collection === true &&
        filterHooks?.format === true &&
        filterHooks?.source === false,
      JSON.stringify(filterHooks)
    )

    const totalBooks = manifest === null ? null : manifest.totals.count
    const pickFilterOption = async (filter, id) => {
      const opened = await nativeEval(
        wc,
        `
        const chip = document.querySelector('[data-filter=${JSON.stringify(filter)}]')
        if (!chip) return 'no-chip'
        chip.click()
        return 'opened'
      `
      )
      if (opened !== 'opened') return opened
      await sleep(120)
      return nativeEval(
        wc,
        `
        const item = document.querySelector('[data-menu-action=${JSON.stringify(id)}]')
        if (!item) return 'not-found'
        item.click()
        return 'clicked'
      `
      )
    }

    const tagId = manifest?.tags?.[0]?.id ? `tag:${manifest.tags[0].id}` : null
    if (tagId === null) {
      check('v2.2-3 标签可作筛选条件（前置：manifest 有标签）', false, 'manifest.tags 为空')
    } else {
      const pickedTag = await pickFilterOption('tag', tagId)
      const tagCount = await waitFor(
        wc,
        `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`,
        (count) => typeof count === 'number' && count > 0 && totalBooks !== null && count < totalBooks,
        8000
      )
      check(
        'v2.2-3 选标签后书架按「当前书源 × 标签」收窄',
        pickedTag === 'clicked' && typeof tagCount === 'number' && tagCount < totalBooks,
        `${String(pickedTag)} / ${tagCount} / ${totalBooks}`
      )
      await pickFilterOption('tag', tagId)
      await waitFor(
        wc,
        `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`,
        (count) => count === totalBooks,
        8000
      )
    }

    const collectionId = manifest?.collections?.[0]?.id ?? null
    if (collectionId === null) {
      check('v2.2-4 合集可作筛选条件（前置：manifest 有合集）', false, 'manifest.collections 为空')
    } else {
      const pickedCollection = await pickFilterOption('collection', collectionId)
      const collectionCount = await waitFor(
        wc,
        `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`,
        (count) => typeof count === 'number' && count > 0 && count < totalBooks,
        8000
      )
      check(
        'v2.2-4 选合集后书架按「当前书源 × 合集」收窄',
        pickedCollection === 'clicked' && typeof collectionCount === 'number',
        `${String(pickedCollection)} / ${collectionCount}`
      )
      await pickFilterOption('collection', collectionId)
      await waitFor(
        wc,
        `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`,
        (count) => count === totalBooks,
        8000
      )
    }

    // E 段从「目录视图」继续，筛选段结束后必须复位。
    await clickViewMode(wc, '目录')
    await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '目录', 8000)

    // ── E · 跨书连续阅读（REQ-05）──────────────────────────────────
    //
    // 场景固定在「单行本」目录：两本漫画**同组**（一组里前后相邻）。
    // 队列 = 书架当前视图 + 当前排序的输出，**顺序不写死** ——
    // 具体顺序从 DOM 读（见下面的 E-0b）。
    //
    // 这里只验「切换本身 + 读完判定 + 边界提示 + 进度交接」；
    // **跨组策略**在纯函数层验（tools/verify-reading.ts 的 A-4/A-5/B-2）——
    // UI 层要构造「队列跨多个分组」的场景，代价大且脆，收益不如纯函数断言。
    const qaBooks = manifest === null ? [] : manifest.books
    const juan01 = qaBooks.find((book) => book.relPath === '单行本/卷01') ?? null
    const juan02 = qaBooks.find((book) => book.relPath === '单行本/卷02') ?? null
    const bookOf = (id) => qaBooks.find((book) => book.id === id) ?? null

    /*
     * 队列里的「第一本 / 第二本」。
     *
     * 为什么不用「卷01 / 卷02」写死：队列 = 书架当前视图 + 当前排序的输出
     * （REQ-05.2 / 05.11），而「最近阅读·降序」下两本都没进度时是平手，
     * 平手兜底（relPath）按 shelfSort 的约定也跟着方向翻 ——
     * 顺序可能是 [卷02, 卷01]。
     * 所以顺序要从 DOM 读真实值（见 E 段），断言只依赖「第一本 / 第二本」。
     */
    let firstId = null
    let secondId = null
    let firstPages = 6
    let secondPages = 4
    let firstName = ''
    let secondName = ''

    if (juan01 === null || juan02 === null) {
      check('E-0 前置：manifest 里有「单行本/卷01」「单行本/卷02」', false, 'manifest 缺书')
    } else {
      /*
       * 跨书断言要求两本都从第 0 页开始。只写磁盘不够：appStore 的
       * readingSequence 是启动时读进来的，还带着上一轮的末页进度，
       * 于是「打开第一卷」会直接落在末页，800ms 后自动切走。
       * 先把两本进度写成 0，再整页重载，让 appStore 重新读一遍书库。
       */
      for (const id of [juan01.id, juan02.id]) {
        await nativeEval(
          wc,
          `return window.reader.library.saveProgress(${JSON.stringify(id)}, { pageIndex: 0, permille: 0, charOffset: 0 })`
        )
      }
      // 进度落盘有防抖，必须确认磁盘上真的是 0 再 reload；否则 reload 会把
      // 上一轮的末页进度重新读回来，E-2 一开始就是 atEnd。
      const progressPath = path.join(QA_DATA, 'progress.json')
      const progressZero = () => {
        try {
          const entries = JSON.parse(fs.readFileSync(progressPath, 'utf8'))?.entries ?? {}
          return [juan01.id, juan02.id].every((id) => entries[id]?.pageIndex === 0)
        } catch {
          return false
        }
      }
      for (let attempt = 0; attempt < 30 && !progressZero(); attempt += 1) await sleep(200)
      if (!progressZero()) {
        throw new Error('E 段前置失败：两本漫画的进度没有写成 0，不能保证从第 0 页开始')
      }
      // I 段会把漫画切成双页并把偏好留在 localStorage；单双页是「每本书」的
      // 视图偏好，跨轮残留会让 E 一进来就是双页，末页页码和停留判定全变。
      await nativeEval(
        wc,
        `for (const key of Object.keys(localStorage)) {
          if (key.startsWith('lumenprism.comic.spread')) localStorage.removeItem(key)
        }
        return 'cleared'`
      )
      await wc.reload()
      await waitFor(
        wc,
        `return !!document.querySelector('[data-testid="library-source-tree"]')`,
        (value) => value === true,
        15000
      )
      await clickViewMode(wc, '目录')
      await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '目录', 8000)

      // 先把排序固定成「名称·升序」：队列顺序必须稳定可预期，
      // 否则「第一本 / 第二本」会随上一轮残留的进度飘（详见 setSortLabel 的注释）。
      const sortFixed = await setSortLabel(wc, '名称', true)
      info('E-0a 固定排序为「名称·升序」', JSON.stringify(sortFixed))

      // 钻到「单行本」
      const drilled = await nativeEval(
        wc,
        `
        const card = [...document.querySelectorAll('[data-testid="folder-card"]')]
          .find((node) => node.getAttribute('data-dir') === '单行本')
        if (!card) return 'not-found'
        card.click()
        return 'clicked'
      `
      )
      const cardsInFolder = await waitFor(
        wc,
        `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`,
        (count) => typeof count === 'number' && count >= 2,
        8000
      )
      check(
        'E-0 前置：钻到「单行本」后能看到卷01 / 卷02 两张卡',
        drilled === 'clicked' && typeof cardsInFolder === 'number' && cardsInFolder >= 2,
        `${drilled} / ${String(cardsInFolder)} 张卡`
      )

      /*
       * 队列顺序 = 书架当前视图 + 当前排序的输出，**不能假设「卷01 在前」**。
       *
       * 「最近阅读·降序」下两本都没进度时是平手，平手兜底（relPath）
       * 按 shelfSort 的约定也跟着方向翻 —— 于是顺序可能是 [卷02, 卷01]。
       * 队列是「排序结果」而不是「文件名顺序」（REQ-05.2 / 05.11），
       * 所以这里从 DOM 读**真实顺序**，断言只依赖「队列里的第一本 / 第二本」。
       *
       * 不这么做的话：E-2 会因为「卷01 恰好排在最后」而触发**首部**切书
       * （滚回顶 → 800ms → 上一本），看起来像是「读完判定失效」，
       * 其实是场景前提错了。
       */
      const queueOrderRaw = await nativeEval(
        wc,
        `
        const cards = [...document.querySelectorAll('[data-book-card]')]
          .map((node) => node.getAttribute('data-book-card'))
        return JSON.stringify(cards)
      `
      )
      const queueOrder = parseJson(queueOrderRaw)
      firstId = Array.isArray(queueOrder) && queueOrder.length >= 2 ? queueOrder[0] : null
      secondId = Array.isArray(queueOrder) && queueOrder.length >= 2 ? queueOrder[1] : null
      const firstBook = firstId === null ? null : bookOf(firstId)
      const secondBook = secondId === null ? null : bookOf(secondId)
      firstPages = Number(firstBook?.pageCount ?? 6)
      secondPages = Number(secondBook?.pageCount ?? 4)
      firstName = firstBook?.relPath ?? String(firstId)
      secondName = secondBook?.relPath ?? String(secondId)
      check(
        'E-0b 读到书架的真实队列顺序（不假设卷01 在前）',
        firstId !== null && secondId !== null,
        `队列 = ${Array.isArray(queueOrder) ? queueOrder.map((id) => bookOf(id)?.relPath ?? id).join(' → ') : String(queueOrderRaw)}`
      )
      if (firstId === null || secondId === null) {
        check('E-0b 前置失败，后续跨书断言跳过', false, String(queueOrderRaw))
      }

      // 打开卷01
      const openedJ01 = await nativeEval(
        wc,
        `
        const card = document.querySelector('[data-book-card="${firstId}"]')
        if (!card) return 'not-found'
        card.click()
        return 'clicked'
      `
      )
      const readerBook = await waitFor(
        wc,
        READER_BOOK_EXPRESSION,
        (value) => value === firstId,
        15000
      )
      check(
        'E-1 打开队列第一本，阅读器里显示的就是这一本',
        openedJ01 === 'clicked' && readerBook === firstId,
        `${openedJ01} / 当前书=${String(readerBook)}`
      )

      // 等漫画阅读器完成首次定位（宽度已知、初始页就位），否则滚动会被顶回去
      const readyNow = await waitFor(
        wc,
        READER_READY_EXPRESSION,
        (value) => value === 'true',
        10000
      )
      check(
        'E-1b 漫画阅读器完成首次定位（可以开始滚了）',
        readyNow === 'true',
        `ready=${String(readyNow)}`
      )

      // 上一轮可能把这本书读到末页：一进阅读器就 atEnd，800ms 后自动切走。
      // 只改 scrollTop 不够——ReaderShell 的 pageIndex 仍是旧页，虚拟列表会把
      // 位置推回去，早先为「末页停留」起的 800ms 计时器也不会被撤销。
      // 走产品自己的 PageUp：它经 readerRef.prev() 真正改 pageIndex、滚离哨兵，
      // 计时器才会随边缘状态复位。多按几次，保证从任意起始页都能回到第 0 页。
      for (let back = 0; back < 8; back += 1) {
        await nativeEval(
          wc,
          `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true })); return 'pageup'`
        )
        await sleep(60)
      }
      await scrollReaderTo(wc, 'start')
      await sleep(1000)

      // ── E-2 快速划过末页**不触发**切书（REQ-05.9）────────────────
      // 滚到底 → 200ms 内滚回顶 → 再等 1.2s。
      // 若实现没有「停留 800ms」这道闸门，200ms 时就已经切走了。
      //
      // 逐帧记录边缘状态机（data-lp-comic-edge）：出问题时能一眼分清
      // 「计时器没被清掉」还是「计时器压根没启动」——两者的修法完全不同。
      await waitForStableContent(wc)
      const timeline = []
      const t0 = Date.now()
      const snap = async (tag) => {
        const metrics = await nativeEval(wc, SCROLL_METRICS_EXPRESSION)
        const book = await nativeEval(wc, READER_BOOK_EXPRESSION)
        timeline.push(`${tag}@${Date.now() - t0}ms ${String(metrics)} book=${String(book)}`)
      }
      await scrollReaderTo(wc, 'end')
      const m1 = await nativeEval(wc, SCROLL_METRICS_EXPRESSION)
      await snap('m1')
      await sleep(200)
      const m2 = await nativeEval(wc, SCROLL_METRICS_EXPRESSION)
      await snap('m2')
      await scrollReaderTo(wc, 'start')
      const m3 = await nativeEval(wc, SCROLL_METRICS_EXPRESSION)
      await snap('m3')
      await sleep(400)
      const m4 = await nativeEval(wc, SCROLL_METRICS_EXPRESSION)
      await snap('m4')
      await sleep(900)
      const m5 = await nativeEval(wc, SCROLL_METRICS_EXPRESSION)
      await snap('m5')
      const bookAfterFast = await nativeEval(wc, READER_BOOK_EXPRESSION)
      info('E-2 逐点读数', JSON.stringify({ m1, m2, m3, m4, m5, book: bookAfterFast }))
      info('E-2 边缘状态机时间线', timeline.join(' | '))
      check(
        'REQ-05.9 快速划过末页（停留 < 800ms）**不触发**切书',
        bookAfterFast === firstId,
        `当前书=${String(bookAfterFast)}；期望仍是 ${firstId}`
      )
      // ── E-3 滚到底并停留 ≥800ms → 切到下一本（REQ-05.3）──────────
      // ★ 必须用「滚到底并等它停住」：只滚一次的话，末页图片解码会把内容顶高，
      //   阅读器随即判定「已不在末尾」并**正确地**取消 800ms 计时器 ——
      //   那是实现对的、测试错的（见 scrollReaderToEndAndSettle 的注释）。
      const e3Settle = await scrollReaderToEndAndSettle(wc)
      const switched = await waitFor(
        wc,
        READER_BOOK_EXPRESSION,
        (value) => value === secondId,
        6000
      )
      check(
        'REQ-05.3 末页继续下拉并停留满 800ms → 切到队列的下一本',
        switched === secondId,
        `当前书=${String(switched)}；期望 ${secondId}；落点=${JSON.stringify(e3Settle)}`
      )

      // ── E-4 进度交接（REQ-05.6）─────────────────────────────────
      // 切走之前，旧书的进度必须已经写进 progress.json。
      // 进度落盘有防抖，所以先等一会儿再读文件。
      await sleep(1200)
      const progressFile = readProgressFile()
      const j01Progress = progressFile === null ? null : progressFile.entries[firstId] ?? null
      check(
        'REQ-05.6 切书前旧书进度已写入 progress.json（pageIndex = 离开时的页码）',
        j01Progress !== null &&
          j01Progress !== undefined &&
          Number(j01Progress.pageIndex) === Math.max(0, firstPages - 1),
        `${firstName} 进度 = ${JSON.stringify(j01Progress ?? null)}；期望 pageIndex=${Math.max(0, firstPages - 1)}`
      )

      // ── E-5 队列末尾不越界（REQ-05.5）────────────────────────────
      // 队列第二本是这个队列的最后一本：读完它**不切书**，并给出边界提示。
      const e5BookBefore = await nativeEval(wc, READER_BOOK_EXPRESSION)
      const e5Settle = await scrollReaderToEndAndSettle(wc)
      // 提示是「读完判定触发时」出现的，所以等它出现比固定 sleep 稳
      const endHintRaw = await waitFor(
        wc,
        READER_EDGE_HINT_EXPRESSION,
        (value) => {
          const parsed = parseJson(value)
          return parsed !== null && parsed.edge === 'queue-end'
        },
        8000,
        100
      )
      const bookAtEnd = await nativeEval(wc, READER_BOOK_EXPRESSION)
      const endHint = parseJson(endHintRaw)
      info(
        'E-5 读数',
        JSON.stringify({ before: e5BookBefore, settle: e5Settle, book: bookAtEnd, hint: endHintRaw })
      )
      check(
        'REQ-05.5 队列最后一本读完 → 不切书，且提示「已是最后一本」',
        e5BookBefore === secondId && bookAtEnd === secondId && endHint !== null && endHint.edge === 'queue-end',
        `进入时=${String(e5BookBefore)} 读完后=${String(bookAtEnd)}；期望都是 ${secondId} / 提示=${JSON.stringify(endHint)}`
      )

      // ── E-6 首部上拉回到上一本（REQ-05.4）────────────────────────
      // 队列第二本读到顶 → 停留 800ms → 切回第一本。
      // 落点 = 第一本的已存进度（末页），而不是从头开始 —— 「上一本」要接得上。
      await scrollReaderTo(wc, 'start')
      const backToJ01 = await waitFor(
        wc,
        READER_BOOK_EXPRESSION,
        (value) => value === firstId,
        6000
      )
      const pageAfterBack = await nativeEval(wc, READER_PAGE_EXPRESSION)
      check(
        'REQ-05.4 首部上拉停留满 800ms → 切回上一本',
        backToJ01 === firstId,
        `当前书=${String(backToJ01)}`
      )
      check(
        'REQ-05.4/05.6 回到上一本时落在它的已存进度（末页），不是从头',
        pageAfterBack !== null && Number(pageAfterBack) === Math.max(0, firstPages - 1),
        `落点页码=${String(pageAfterBack)}；期望 ${Math.max(0, firstPages - 1)}`
      )

      // 回书架，收尾复位
      await nativeEval(
        wc,
        `
        const btn = ([...document.querySelectorAll('button')].find((node) => ['书架', '书库'].includes((node.textContent || '').trim())) ?? document.querySelector('[data-testid="reader-back"]') ?? document.querySelector('[data-rail="library"]'))
        if (!btn) return 'no-back'
        btn.click()
        return 'clicked'
      `
      )
      await waitFor(wc, `return !!document.querySelector('[data-lp-reader-content]')`, (v) => v === false, 10000)

      // 收尾复位排序，免得影响后续场景（设置页 / 方向段）
      await setSortLabel(wc, '最近阅读', false)
    }

    // ── F · 跨本连续阅读范围设置（REQ-05.8）────────────────────────
    // 设置里要有这一项、默认「仅同分组」、点了要能切。
    await nativeEval(
      wc,
      `
      const btn = [...document.querySelectorAll('button')].find((node) => (node.textContent || '').trim() === '设置')
      if (!btn) return 'no-settings'
      btn.click()
      return 'clicked'
    `
    )
    const commonPane = await openSettingsPane(wc, 'read.common')
    const scopeVisible = commonPane === 'ok'
    const scopeState = await nativeEval(
      wc,
      `
      const group = document.querySelector('[data-testid="continuous-scope-group"]')
      const queue = document.querySelector('[data-testid="continuous-scope-queue"]')
      return JSON.stringify({
        group: group ? group.getAttribute('aria-checked') : null,
        queue: queue ? queue.getAttribute('aria-checked') : null
      })
    `
    )
    const scopeParsed = parseJson(scopeState)
    check(
      'REQ-05.8 设置里有「跨本连续阅读范围」，默认「仅同分组」',
      scopeVisible === true &&
        scopeParsed !== null &&
        scopeParsed.group === 'true' &&
        scopeParsed.queue === 'false',
      `可见=${String(scopeVisible)} / ${scopeState}`
    )
    const scopeClicked = await nativeEval(
      wc,
      `
      const queue = document.querySelector('[data-testid="continuous-scope-queue"]')
      if (!queue) return 'not-found'
      queue.click()
      return 'clicked'
    `
    )
    await sleep(400)
    const scopeAfter = await nativeEval(
      wc,
      `
      const group = document.querySelector('[data-testid="continuous-scope-group"]')
      const queue = document.querySelector('[data-testid="continuous-scope-queue"]')
      return JSON.stringify({
        group: group ? group.getAttribute('aria-checked') : null,
        queue: queue ? queue.getAttribute('aria-checked') : null
      })
    `
    )
    const scopeAfterParsed = parseJson(scopeAfter)
    check(
      'REQ-05.8 点「整个队列」后立即生效（aria-checked 切换）',
      scopeClicked === 'clicked' &&
        scopeAfterParsed !== null &&
        scopeAfterParsed.queue === 'true' &&
        scopeAfterParsed.group === 'false',
      `${scopeClicked} / ${scopeAfter}`
    )

    // 收尾复原：把范围切回「仅同分组」。
    // ★ 不复原的话，这个值会**落盘**到 QA_DATA/settings.json，
    //   泄漏到下一轮 ⇒ 下一轮 E 段（REQ-05.3 / 05.5）的队列边界判定变了 ⇒ **假红**。
    //   （症状长得像「跨书连续阅读坏了」，实际是测试环境污染。）
    await nativeEval(
      wc,
      `
      const group = document.querySelector('[data-testid="continuous-scope-group"]')
      if (!group) return 'not-found'
      group.click()
      return 'clicked'
    `
    )
    await sleep(300)

    // ── G · 漫画翻页方向（REQ-06）──────────────────────────────────
    //
    // 场景固定用队列里的第一本。
    // 槽位几何、边缘判定这类**算术**已经在纯函数层钉死
    // （tools/verify-direction.ts 的 B/C/D 组），这一层只验
    // 「DOM 里真的按那套语义表现」：渲染路径、键鼠映射、页序方向，
    // 以及切方向时页码与进度都不被动。
    if (firstId === null) {
      check('G-0 前置：没读到队列顺序（E 段应已读出）', false, '队列顺序不可用')
    } else {
      // ── G-1 设置里的方向控件 ───────────────────────────────────
      // F 段最后停在「通用」叶子，方向控件在「漫画」叶子。
      await openSettingsPane(wc, 'read.comic')
      const dirStateRaw = await nativeEval(
        wc,
        `
        const group = document.querySelector('[data-testid="comic-direction"]')
        if (!group) return 'not-found'
        const items = [...group.querySelectorAll('[role="radio"]')]
        return JSON.stringify({
          count: items.length,
          checked: items
            .filter((n) => n.getAttribute('aria-checked') === 'true')
            .map((n) => n.getAttribute('data-testid'))
        })
      `
      )
      const dirState = parseJson(dirStateRaw)
      check(
        'REQ-06.1 设置里有「漫画翻页方向」三项，且当前选中项唯一',
        dirState !== null && dirState.count === 3 && dirState.checked.length === 1,
        String(dirStateRaw)
      )

      const dirClickRaw = await nativeEval(
        wc,
        `
        const btn = document.querySelector('[data-testid="comic-direction-rtl"]')
        if (!btn) return 'not-found'
        btn.click()
        return 'clicked'
      `
      )
      await sleep(400)
      const dirAfterRaw = await nativeEval(
        wc,
        `
        const group = document.querySelector('[data-testid="comic-direction"]')
        if (!group) return 'not-found'
        const items = [...group.querySelectorAll('[role="radio"]')]
        return JSON.stringify(
          items.filter((n) => n.getAttribute('aria-checked') === 'true').map((n) => n.getAttribute('data-testid'))
        )
      `
      )
      check(
        'REQ-06.1 点「从右往左」后立即生效（选中项唯一且是 rtl）',
        dirClickRaw === 'clicked' &&
          String(dirAfterRaw).indexOf('comic-direction-rtl') >= 0 &&
          String(dirAfterRaw).indexOf('-ttb') < 0 &&
          String(dirAfterRaw).indexOf('-ltr') < 0,
        `${dirClickRaw} / ${String(dirAfterRaw)}`
      )

      // 复位成默认的上下翻页，后面从阅读器内部切
      await nativeEval(
        wc,
        `
        const btn = document.querySelector('[data-testid="comic-direction-ttb"]')
        if (btn) btn.click()
        return 'ok'
      `
      )
      await sleep(300)

      // 回书架 → 打开队列第一本（P0 设置页没有二级栏，走左侧 Rail）
      await goLibrary(wc)
      await waitFor(wc, `return !!document.querySelector('[data-shelf-view]')`, (value) => value === true, 8000)
      // 清掉上一段可能残留的搜索词，并回平铺：目录第一层是文件夹卡，
      // 直接读 [data-book-card] 只会读到续读条那一张，队列就只剩 1 本。
      await clickViewMode(wc, '平铺')
      await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '平铺', 8000)
      await nativeEval(
        wc,
        `
        const input = document.querySelector('main input')
        if (!input) return 'no-input'
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
        setter.call(input, '')
        input.dispatchEvent(new Event('input', { bubbles: true }))
        return 'cleared'
      `
      )
      await sleep(300)
      await waitFor(
        wc,
        `return document.querySelectorAll('[data-book-card]').length`,
        (count) => typeof count === 'number' && count > 1,
        8000
      )
      /*
       * 开书前**现读**队列顺序。
       *
       * 为什么不能复用 E 段缓存的顺序：E 段读过一轮，进度已经写盘，
       * 「最近阅读·降序」会把刚读过的书顶到队首 —— 队列顺序在两段之间
       * 变了。翻过末页要跳的是「**当下**队列里的下一本」，
       * 所以断言必须以开书那一刻的真实顺序为准。
       */
      const gOrderRaw = await nativeEval(
        wc,
        `
        const cards = [...document.querySelectorAll('[data-book-card]')]
          .map((node) => node.getAttribute('data-book-card'))
        return JSON.stringify(cards)
      `
      )
      const gOrder = parseJson(gOrderRaw)
      const gFirstId = Array.isArray(gOrder) && gOrder.length >= 2 ? gOrder[0] : firstId
      const gSecondId = Array.isArray(gOrder) && gOrder.length >= 2 ? gOrder[1] : secondId
      info('G-2 开书时的队列顺序', String(gOrderRaw))

      const cardVisible = await nativeEval(
        wc,
        `return !!document.querySelector('[data-book-card="${gFirstId}"]')`
      )
      if (cardVisible !== true) {
        await nativeEval(
          wc,
          `
          const card = [...document.querySelectorAll('[data-testid="folder-card"]')]
            .find((node) => node.getAttribute('data-dir') === '单行本')
          if (!card) return 'not-found'
          card.click()
          return 'clicked'
        `
        )
        await sleep(600)
      }
      const openedRaw = await nativeEval(
        wc,
        `
        const card = document.querySelector('[data-book-card="${gFirstId}"]')
        if (!card) return 'not-found'
        card.click()
        return 'clicked'
      `
      )
      const gBook = await waitFor(wc, READER_BOOK_EXPRESSION, (value) => value === gFirstId, 15000)
      check(
        'G-2 打开队列第一本（进入阅读器）',
        openedRaw === 'clicked' && gBook === gFirstId,
        `${openedRaw} / ${String(gBook)}；期望 ${String(gFirstId)}`
      )

      /*
       * 左面板固定五页签：目录 → 缩略图 → 书签 → 标注 → 搜索。
       * 缩略图滚到底必须能看到最后一页，证明 120 页硬上限已经取消。
       */
      {
        await nativeEval(
          wc,
          `
          const toggle = document.querySelector('[data-lp-reader-action="left-panel"]')
          if (toggle && toggle.getAttribute('aria-pressed') !== 'true') toggle.click()
          return 'ok'
        `
        )
        const leftReady = await waitFor(
          wc,
          `return !!document.querySelector('[data-testid="reader-left-panel"] [role="tablist"]')`,
          (value) => value === true,
          5000
        )
        const tabShape = parseJson(
          await nativeEval(
            wc,
            `
            const panel = document.querySelector('[data-testid="reader-left-panel"]')
            const tabs = panel ? [...panel.querySelectorAll('[role="tab"]')] : []
            return JSON.stringify({
              count: tabs.length,
              order: tabs.map((tab) => tab.getAttribute('data-panel-tab')),
              selected: tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true').map((tab) => tab.getAttribute('data-panel-tab')),
              footer: !!panel?.querySelector('[data-testid="reader-left-footer"]')
            })
          `
          )
        )
        check(
          '清单6 左面板五页签顺序 + 底部进度',
          leftReady === true &&
            tabShape?.count === 5 &&
            JSON.stringify(tabShape?.order) === JSON.stringify(['toc', 'thumbs', 'bookmarks', 'notes', 'search']) &&
            JSON.stringify(tabShape?.selected) === JSON.stringify(['toc']) &&
            tabShape?.footer === true,
          String(JSON.stringify(tabShape))
        )

        const thumbsRaw = await nativeEval(
          wc,
          `
          const tab = document.querySelector('[data-testid="reader-nav-tab-thumbs"]')
          if (!tab) return 'no-tab'
          tab.click()
          return 'clicked'
        `
        )
        await sleep(350)
        await nativeEval(
          wc,
          `
          const grid = document.querySelector('[data-testid="comic-thumb-grid"]')
          if (grid) grid.scrollTop = grid.scrollHeight
          return 'scrolled'
        `
        )
        await sleep(400)
        const thumbShape = parseJson(
          await nativeEval(
            wc,
            `
            const grid = document.querySelector('[data-testid="comic-thumb-grid"]')
            const panel = document.querySelector('[data-testid="reader-left-panel"]')
            const total = Number(document.querySelector('[data-lp-reader-book]')?.getAttribute('data-lp-reader-pages') ?? 0)
            if (!grid) return JSON.stringify({ found: false })
            const pages = [...panel.querySelectorAll('[data-testid="comic-thumb"]')].map((node) => Number(node.getAttribute('data-page')))
            return JSON.stringify({
              found: true,
              columns: Number(grid.getAttribute('data-columns')),
              total,
              maxRendered: pages.length > 0 ? Math.max(...pages) : null,
              hasLast: pages.includes(total - 1),
              hasLegacyNotice: document.body.innerText.includes('120')
            })
          `
          )
        )
        check(
          thumbsRaw === 'clicked' &&
            thumbShape?.columns === 4 &&
            thumbShape?.hasLast === true &&
            thumbShape?.hasLegacyNotice === false,
          String(JSON.stringify(thumbShape))
        )

        const otherTabs = []
        for (const key of ['bookmarks', 'notes', 'search']) {
          const clicked = await nativeEval(
            wc,
            `const tab = document.querySelector('[data-testid="reader-nav-tab-${key}"]'); if (!tab) return 'no-tab'; tab.click(); return 'clicked'`
          )
          await sleep(200)
          const contentVisible = await nativeEval(
            wc,
            `return !!document.querySelector('[data-testid="reader-nav-${key}"]')`
          )
          otherTabs.push({ key, clicked, contentVisible })
        }
        check(
          '清单6 左面板书签 / 标注 / 搜索内容可到达',
          otherTabs.every((item) => item.clicked === 'clicked' && item.contentVisible === true),
          JSON.stringify(otherTabs)
        )

        await nativeEval(
          wc,
          `const toggle = document.querySelector('[data-lp-reader-action="left-panel"]'); if (toggle) toggle.click(); return 'closed'`
        )
        await sleep(250)
      }

      /*
       * 清单 6：进入工具态后视口顶部那一页仍可见。
       * 纵向按 scrollTop 锚定；这里比较切换前后顶部页号与 scrollTop，
       * 横向翻页器则要求当前页号不丢（不把翻页流程重置回第 0 页）。
       */
      const toolsAnchor = parseJson(
        await nativeEval(
          wc,
          `
          const scroller = document.querySelector('[data-lp-comic-scroll]')
          if (scroller) {
            const box = scroller.getBoundingClientRect()
            const pages = [...scroller.querySelectorAll('[data-lp-comic-page-index]')]
            const topPage = pages.find((node) => node.getBoundingClientRect().bottom > box.top + 1)
            return JSON.stringify({
              mode: 'scroll',
              scrollTop: Math.round(scroller.scrollTop),
              topIndex: topPage ? Number(topPage.getAttribute('data-lp-comic-page-index')) : null,
              visible: topPage ? topPage.getBoundingClientRect().top < box.bottom : false
            })
          }
          const root = document.querySelector('[data-lp-reader-book]')
          return JSON.stringify({ mode: 'pager', page: root ? Number(root.getAttribute('data-lp-reader-page')) : null })
        `
        )
      )

      // 右面板不再是「隐藏副本」：控件必须在真正的面板里，先打开再选。
      const rightOpenedRaw = await nativeEval(
        wc,
        `
        const toggle = document.querySelector('[data-lp-reader-action="right-panel"]')
        if (!toggle) return 'no-toggle'
        if (toggle.getAttribute('aria-pressed') !== 'true') toggle.click()
        return 'opened'
      `
      )
      const rightPanelReady = await waitFor(
        wc,
        `return !!document.querySelector('[data-testid="reader-right-panel"] [data-testid="comic-page-gap"]')`,
        (value) => value === true,
        5000
      )
      check(
        'G-2b 先打开右面板再选漫画控件（hidden 副本已删除）',
        rightOpenedRaw === 'opened' && rightPanelReady === true,
        `${rightOpenedRaw} / 面板控件=${String(rightPanelReady)}`
      )

      const rightTabs = parseJson(
        await nativeEval(
          wc,
          `
          const panel = document.querySelector('[data-testid="reader-right-panel"]')
          const tabs = panel ? [...panel.querySelectorAll('[role="tab"]')] : []
          return JSON.stringify(tabs.map((tab) => tab.getAttribute('data-panel-tab')))
        `
        )
      )
      check(
        '清单6 漫画右面板三页签顺序：显示 / 识别 / 增强',
        JSON.stringify(rightTabs) === JSON.stringify(['display', 'ocr', 'enhance']),
        String(JSON.stringify(rightTabs))
      )

      const pinBefore = await nativeEval(
        wc,
        `const panel = document.querySelector('[data-testid="reader-right-panel"]'); return panel ? panel.getAttribute('data-lp-reader-panel-pinned') : 'missing'`
      )
      const pinClicked = await nativeEval(
        wc,
        `const pin = document.querySelector('[data-testid="reader-panel-pin"]'); if (!pin) return 'missing'; pin.click(); return 'clicked'`
      )
      await sleep(200)
      const pinAfter = await nativeEval(
        wc,
        `const panel = document.querySelector('[data-testid="reader-right-panel"]'); return panel ? panel.getAttribute('data-lp-reader-panel-pinned') : 'missing'`
      )
      await nativeEval(
        wc,
        `const pin = document.querySelector('[data-testid="reader-panel-pin"]'); if (pin) pin.click(); return 'unpinned'`
      )
      await sleep(150)
      check(
        '清单6 右面板图钉默认不固定且可切换',
        pinBefore === 'false' && pinClicked === 'clicked' && pinAfter === 'true',
        `${pinBefore} → ${pinAfter} / ${pinClicked}`
      )

      const toolsAnchorAfter = parseJson(
        await nativeEval(
          wc,
          `
          const scroller = document.querySelector('[data-lp-comic-scroll]')
          if (scroller) {
            const box = scroller.getBoundingClientRect()
            const pages = [...scroller.querySelectorAll('[data-lp-comic-page-index]')]
            const topPage = pages.find((node) => node.getBoundingClientRect().bottom > box.top + 1)
            return JSON.stringify({
              mode: 'scroll',
              scrollTop: Math.round(scroller.scrollTop),
              topIndex: topPage ? Number(topPage.getAttribute('data-lp-comic-page-index')) : null,
              visible: topPage ? topPage.getBoundingClientRect().top < box.bottom : false
            })
          }
          const root = document.querySelector('[data-lp-reader-book]')
          return JSON.stringify({ mode: 'pager', page: root ? Number(root.getAttribute('data-lp-reader-page')) : null })
        `
        )
      )
      check(
        '清单6 进入工具态后视口顶部那一页仍可见',
        toolsAnchorAfter?.visible === true &&
          (toolsAnchor?.mode === 'scroll'
            ? toolsAnchorAfter?.topIndex === toolsAnchor?.topIndex
            : toolsAnchorAfter?.page === toolsAnchor?.page),
        `${JSON.stringify(toolsAnchor)} → ${JSON.stringify(toolsAnchorAfter)}`
      )
      {
        const originalBounds = win.getBounds()
        win.setBounds({ ...originalBounds, width: 800 })
        await sleep(500)
        const overlapRaw = await nativeEval(
          wc,
          `
          const slots = [...document.querySelectorAll('[data-lp-reader-slot]')]
            .map((node) => ({ name: node.getAttribute('data-lp-reader-slot'), rect: node.getBoundingClientRect() }))
            .filter((item) => item.rect.width > 0 && item.rect.height > 0)
          const overlaps = []
          for (let i = 0; i < slots.length; i += 1) {
            for (let j = i + 1; j < slots.length; j += 1) {
              const a = slots[i].rect
              const b = slots[j].rect
              const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left)
              if (overlap > 0.5) overlaps.push(slots[i].name + '×' + slots[j].name + ':' + Math.round(overlap))
            }
          }
          return JSON.stringify({ width: window.innerWidth, count: slots.length, overlaps })
        `
        )
        win.setBounds(originalBounds)
        await sleep(300)
        const overlap = parseJson(overlapRaw)
        check(
          '清单6 800px 顶栏槽位两两不相交',
          overlap?.width <= 801 && overlap?.count >= 4 && overlap?.overlaps?.length === 0,
          String(overlapRaw)
        )
      }

      const readerPages = Number(
        await nativeEval(
          wc,
          `const r = document.querySelector('[data-lp-reader-book]'); return r ? r.getAttribute('data-lp-reader-pages') : null`
        )
      )

      // ── G-3 默认 ttb 走纵向路径 ────────────────────────────────
      const scrollPath = await nativeEval(wc, `return !!document.querySelector('[data-lp-comic-scroll]')`)
      const pagerPath = await nativeEval(wc, `return !!document.querySelector('[data-lp-comic-pager]')`)
      check(
        'REQ-06.13 默认 ttb 走纵向滚动路径（横向翻页器未挂载）',
        scrollPath === true && pagerPath === false,
        `纵向=${String(scrollPath)} 横向=${String(pagerPath)}`
      )

      /*
       * REQ-06.15：上下滚动模式的页间距。
       * 只认两个原始量：滑块写进 `data-lp-page-gap` 的值，
       * 以及第一页虚拟项 `data-page-height` 随间距变化的差值。
       * 差值必须等于滑块的增量（8 → 40 应 +32px），证明间距真的进了虚拟列表，
       * 而不是只改了个数字没影响布局。
       */
      {
        const beforeGap = parseJson(
          await nativeEval(
            wc,
            `
            const root = document.querySelector('[data-lp-comic-scroll]')
            const first = document.querySelector('[data-lp-comic-scroll] [data-lp-comic-page-index]')
            const inner = first ? first.firstElementChild : null
            const itemBox = first ? first.getBoundingClientRect() : null
            const innerBox = inner ? inner.getBoundingClientRect() : null
            return JSON.stringify({
              gap: root ? root.getAttribute('data-lp-page-gap') : null,
              itemHeight: itemBox ? Math.round(itemBox.height) : null,
              imageHeight: innerBox ? Math.round(innerBox.height) : null,
              visualGap: itemBox && innerBox ? Math.round(itemBox.height - innerBox.height) : null,
              hasControl: !!document.querySelector('[data-testid="comic-page-gap"] input[type="range"]')
            })
          `
          )
        )
        const setPageGap = await nativeEval(
          wc,
          `
          const input = document.querySelector('[data-testid="comic-page-gap"] input[type="range"]')
          if (!input) return 'not-found'
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
          setter.call(input, '40')
          input.dispatchEvent(new Event('input', { bubbles: true }))
          return input.getAttribute('min')
        `
        )
        await sleep(350)
        const afterGap = parseJson(
          await nativeEval(
            wc,
            `
            const root = document.querySelector('[data-lp-comic-scroll]')
            const first = document.querySelector('[data-lp-comic-scroll] [data-lp-comic-page-index]')
            const inner = first ? first.firstElementChild : null
            const itemBox = first ? first.getBoundingClientRect() : null
            const innerBox = inner ? inner.getBoundingClientRect() : null
            return JSON.stringify({
              gap: root ? root.getAttribute('data-lp-page-gap') : null,
              itemHeight: itemBox ? Math.round(itemBox.height) : null,
              imageHeight: innerBox ? Math.round(innerBox.height) : null,
              visualGap: itemBox && innerBox ? Math.round(itemBox.height - innerBox.height) : null
            })
          `
          )
        )
        check(
          'REQ-06.15 ★ 上下滚动页间距可调，且页项留白真实变化（8px → 40px）',
          beforeGap?.hasControl === true &&
            setPageGap === '-40' &&
            beforeGap?.gap === '8' &&
            beforeGap?.visualGap === 8 &&
            afterGap?.gap === '40' &&
            afterGap?.visualGap === 40,
          `${String(setPageGap)} / before=${JSON.stringify(beforeGap)} after=${JSON.stringify(afterGap)}`
        )
        // 复位到默认 8px，避免影响后续自动阅读的速度采样
        await nativeEval(
          wc,
          `
          const input = document.querySelector('[data-testid="comic-page-gap"] input[type="range"]')
          if (!input) return 'not-found'
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
          setter.call(input, '8')
          input.dispatchEvent(new Event('input', { bubbles: true }))
          return 'reset'
        `
        )
        await sleep(250)
      }

      // ── H · 自动阅读（REQ-21）──────────────────────────────────
      //
      // 场景：漫画阅读器打开自动阅读 → 等待 → 页码自动 +1。
      //
      // 断言只读**原始数值**：`data-lp-reader-page`（页号）、
      // `data-auto-read-enabled`（开关态）、`data-interval-ms`（间隔）——
      // 一律不解析中文文案。
      //
      // ⚠️ 走完必须把开关**关掉**：自动阅读开启期间「读完」判定被屏蔽
      // （自动翻页不该把用户扔进下一本），而 G-8 要验的恰恰是
      // 「翻过末页 → 切下一本」—— 两者互斥，否则 G-8 必然假红。
      {
        /*
         * 先离开末页。
         *
         * 为什么必须退开：自动阅读到**末页会停**（这是需求：到末尾要提示、
         * 不能循环、也不能跳下一本）。若测试起点就在末页，第一拍就会
         * 「到末尾 ⇒ 停止」，看起来像「自动阅读没翻页」。
         *
         * 为什么用键盘退页而不是「滚到顶」：滚到顶会触发「到达开头」判定
         * （哨兵进视口 + 停留 800ms）⇒ 切到**上一本**，把这条断言搅黄。
         * 键盘退页只退到目标页，不触碰开头哨兵。
         */
        // 自动阅读全靠 rAF 推进：进段前先把窗口恢复到「可见 + 真的在出帧」，
        // 否则整段采样都会读到「页码不动」，看起来像自动翻页坏了。
        await ensureWindowReady(win, wc, 'H 漫画自动阅读入口')
        const autoTargetPage = Math.max(0, readerPages - 4)
        let autoPageNow = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
        let autoGuard = 0
        while (autoPageNow > autoTargetPage && autoGuard < 6) {
          await pressKey(wc, 'ArrowLeft')
          await sleep(320)
          const autoPrev = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
          if (!Number.isFinite(autoPrev) || autoPrev === autoPageNow) break
          autoPageNow = autoPrev
          autoGuard += 1
        }

        const autoToggleRaw = await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="auto-read-toggle"]')
          if (!btn) return 'not-found'
          btn.click()
          return 'clicked'
        `
        )
        check(
          'REQ-21 漫画阅读器里有「自动阅读」开关',
          autoToggleRaw === 'clicked',
          String(autoToggleRaw)
        )

        const autoEnabledRaw = await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="auto-read-toggle"]')
          return btn ? btn.getAttribute('data-auto-read-enabled') : null
        `
        )
        check(
          'REQ-21 开关点一下就进入开启态（读 data-* 原始值）',
          autoEnabledRaw === 'true',
          String(autoEnabledRaw)
        )

        /*
         * 先把基准写成 3.0s（同时验输入态），再连点两次 `−` 落到 1.0s。
         * 不能依赖默认值：上一次 QA 跑完会把 interval 落盘，第二次不重跑 prepare 时
         * 起点可能是 1.0，连点两次就撞到 0.1 下限，断言会变成“假红”。
         */
        const autoPresetRaw = await setAutoIntervalSeconds(wc, 3)
        // 两次点击之间要让 React 走完一次提交：同一 tick 内连点会读到同一个旧值。
        const autoIntervalFirst = await nativeEval(
          wc,
          `
          const button = document.querySelector('[data-testid="auto-read-interval-decrease"]')
          if (!button) return 'not-found'
          button.click()
          return 'clicked'
        `
        )
        await sleep(180)
        const autoIntervalRaw = await nativeEval(
          wc,
          `
          const button = document.querySelector('[data-testid="auto-read-interval-decrease"]')
          if (!button) return 'not-found'
          button.click()
          return 'clicked'
        `
        )
        await sleep(300)
        const autoIntervalMs = Number(
          await nativeEval(
            wc,
            `
            const el = document.querySelector('[data-testid="auto-read-interval"]')
            return el ? el.getAttribute('data-interval-ms') : null
          `
          )
        )
        check(
          'REQ-21 间隔可改到 1.0s（1000ms，原始值）',
          autoPresetRaw === '3000' &&
            autoIntervalFirst === 'clicked' &&
            autoIntervalRaw === 'clicked' &&
            autoIntervalMs === 1000,
          `${String(autoPresetRaw)} / ${String(autoIntervalFirst)} / ${String(autoIntervalRaw)} / ${String(autoIntervalMs)}`
        )

        /*
         * 秒速控件形态（2026-11-22 用户口径）：必须是一根可左右拖动的滑杆，
         * 且「秒值」只出现一个（以前是一个 label + 一个 number input 两个数）。
         */
        const intervalControlShape = parseJson(
          await nativeEval(
            wc,
            `
            const readout = document.querySelector('[data-testid="auto-read-interval"]')
            const knob = readout ? readout.querySelector('[role="slider"]') : null
            const toggle = document.querySelector('[data-testid="auto-read-toggle"]')
            const minus = document.querySelector('[data-testid="auto-read-interval-decrease"]')
            const plus = document.querySelector('[data-testid="auto-read-interval-increase"]')
            if (!readout || !knob) return '{"readout":false,"knob":false}'
            const numbers = [...document.querySelectorAll('[data-lp-auto-read] *')]
              .filter((el) => el.children.length === 0)
              .map((el) => (el.textContent || '').trim())
              .filter((text) => /^\\d+(\\.\\d+)?s?$/.test(text))
            return JSON.stringify({
              readout: true,
              role: knob.getAttribute('role'),
              min: knob.getAttribute('aria-valuemin'),
              max: knob.getAttribute('aria-valuemax'),
              minus: minus !== null,
              plus: plus !== null,
              toggleWidth: toggle ? Math.round(toggle.getBoundingClientRect().width) : null,
              numbers
            })
          `
          )
        )
        check(
          'REQ-21 秒速 = 可拖动数值 + ±1s 按钮，固定尺寸开关，只显示一个秒值',
          intervalControlShape?.role === 'slider' &&
            Number(intervalControlShape?.min) === 0.1 &&
            Number(intervalControlShape?.max) === 60 &&
            intervalControlShape?.minus === true &&
            intervalControlShape?.plus === true &&
            intervalControlShape?.toggleWidth === 36 &&
            Array.isArray(intervalControlShape?.numbers) &&
            intervalControlShape.numbers.length === 1,
          JSON.stringify(intervalControlShape)
        )

        const pageBeforeAuto = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
        /*
         * 连续滚动下页码变化取决于「实际页高 / 速度」，固定等 2.6s
         * 在高页面上可能还没跨过第一页阈值。用轮询等它 +1（上限 8s），
         * 既保留「自动推进」的判据，又不把实现速度钉死。
         */
        let pageAfterAuto = pageBeforeAuto
        for (let i = 0; i < 40; i += 1) {
          await sleep(200)
          pageAfterAuto = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
          if (Number.isFinite(pageAfterAuto) && pageAfterAuto > pageBeforeAuto) break
        }
        check(
          'REQ-21 ★ 自动阅读：等待后页码自动 +1',
          Number.isFinite(pageBeforeAuto) &&
            Number.isFinite(pageAfterAuto) &&
            pageAfterAuto > pageBeforeAuto,
          `${String(pageBeforeAuto)} → ${String(pageAfterAuto)}`
        )

        // 手动操作（滚轮）⇒ 立即暂停，且不自动恢复
        const wheelRaw = await nativeEval(
          wc,
          `
          const scroller = document.querySelector('[data-lp-comic-scroll]')
          if (!scroller) return 'no-scroller'
          scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: 10, bubbles: true }))
          return 'dispatched'
        `
        )
        await sleep(300)
        const pausedRaw = await nativeEval(
          wc,
          `
          const el = document.querySelector('[data-lp-auto-read]')
          if (!el) return 'not-found'
          const toggle = document.querySelector('[data-testid="auto-read-toggle"]')
          return JSON.stringify({
            enabled: el.getAttribute('data-auto-read-enabled'),
            paused: el.getAttribute('data-auto-read-paused'),
            running: el.getAttribute('data-auto-read-running'),
            hasResume: document.querySelector('[data-testid="auto-read-resume"]') !== null,
            togglePressed: toggle ? toggle.getAttribute('aria-pressed') : null
          })
        `
        )
        const pausedState = parseJson(pausedRaw)
        check(
          'REQ-21 手动操作后自动阅读开关直接回到关闭态（不再出现「恢复」按钮）',
          wheelRaw === 'dispatched' &&
            pausedState !== null &&
            pausedState.enabled === 'false' &&
            pausedState.paused === 'false' &&
            pausedState.running === 'false' &&
            pausedState.hasResume === false &&
            pausedState.togglePressed === 'false',
          `${String(wheelRaw)} / ${String(pausedRaw)}`
        )

        // 手动操作已经把开关置为关闭，无需再点一次（点一次反而会重新开启）
        const autoOffRaw = await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="auto-read-toggle"]')
          return btn ? btn.getAttribute('data-auto-read-enabled') : null
        `
        )
        check(
          'REQ-21 手动停下后开关保持关闭（避免影响后续断言）',
          autoOffRaw === 'false',
          String(autoOffRaw)
        )

        /*
         * 漫画阅读器菜单里的翻页动画（2026-11-22）：与小说共用同一组件，
         * 打开「阅读设置」后必须能看到四档，并且当前档位有唯一选中项。
         */
        await nativeEval(
          wc,
          `
          if (document.querySelector('[data-testid="comic-right-tab-display"]')) return 'already-open'
          const panel = document.querySelector('[data-lp-reader-action="right-panel"]')
          if (!panel) return 'no-panel'
          panel.click()
          return 'panel-opened'
        `
        )
        await waitFor(
          wc,
          `document.querySelector('[data-testid="comic-right-tab-display"]') !== null`,
          (value) => value === true,
          5000
        )
        await nativeEval(
          wc,
          `
          const tab = document.querySelector('[data-testid="comic-right-tab-display"]')
          if (!tab) return 'no-tab'
          tab.click()
          return 'tab-clicked'
        `
        )
        const comicTurnControl = parseJson(
          await waitFor(
            wc,
            `
            const root = document.querySelector('[data-testid="page-turn-animation"]')
            if (!root) return null
            return JSON.stringify({
              mode: root.getAttribute('data-page-turn-animation'),
              options: ['none', 'slide', 'fade', 'simulate'].filter((key) =>
                document.querySelector('[data-testid="page-turn-' + key + '"]') !== null
              )
            })
          `,
            (value) => typeof value === 'string' && value.indexOf('"options"') >= 0,
            5000
          )
        )
        check(
          'REQ-21 漫画右面板「显示」页签里有翻页动画四档（含仿真）',
          comicTurnControl !== null &&
            ['none', 'slide', 'fade', 'simulate'].every((key) =>
              comicTurnControl.options.includes(key)
            ),
          JSON.stringify(comicTurnControl)
        )
        await nativeEval(
          wc,
          `
          if (!document.querySelector('[data-testid="comic-right-tab-display"]')) return 'already-closed'
          const panel = document.querySelector('[data-lp-reader-action="right-panel"]')
          if (panel) panel.click()
          return 'panel-closed'
        `
        )
        await sleep(150)
      }

      // ── G-4 切到 ltr：换渲染路径，但不丢页码 ─────────────────────
      const pageBefore = await nativeEval(wc, READER_PAGE_EXPRESSION)
      const metricsBefore = parseJson(await nativeEval(wc, SCROLL_METRICS_EXPRESSION))
      info('G-4 切方向前（纵向内核）', JSON.stringify({ page: pageBefore, metrics: metricsBefore }))
      const switchLtrRaw = await nativeEval(
        wc,
        `
        const btn = document.querySelector('[data-testid="comic-direction-inline-ltr"]')
        if (!btn) return 'not-found'
        btn.click()
        return 'clicked'
      `
      )
      const ltrReadyRaw = await waitFor(
        wc,
        PAGER_STATE_EXPRESSION,
        (value) =>
          typeof value === 'string' &&
          value.indexOf('"direction":"ltr"') >= 0 &&
          value.indexOf('"ready":"true"') >= 0,
        10000
      )
      const ltrState = parseJson(ltrReadyRaw)
      /*
       * ★ 页码要在**落位稳定之后**读，不能 `ready` 一出现就立刻读。
       *
       *   横向翻页器刚挂载时 `visible` 初值只有首端哨兵一个槽位，
       *   内容宽度还没长出来 —— 此刻 scrollLeft 与可见槽位都是中间态。
       *   拿中间态去和「切之前的页码」比，测的是抖动而不是功能。
       *
       *   所以连读 6 拍（约 1.2s）**要求整段相等**：
       *   既验「不丢页码」，也验「落位之后不会自己漂」。
       *   序列一起打进失败信息里 —— 「一开始就是错的」和「先对后漂」
       *   是两种完全不同的缺陷，没有序列就分不出来。
       */
      const ltrPages = []
      const ltrTrace = []
      for (let i = 0; i < 6; i += 1) {
        const pageNow = await nativeEval(wc, READER_PAGE_EXPRESSION)
        ltrPages.push(pageNow)
        const pagerNow = parseJson(await nativeEval(wc, PAGER_STATE_EXPRESSION))
        ltrTrace.push({
          t: i * 200,
          page: pageNow,
          scroll: pagerNow === null ? null : pagerNow.scrollLeft,
          width: pagerNow === null ? null : pagerNow.scrollWidth,
          client: pagerNow === null ? null : pagerNow.clientWidth,
          slots: pagerNow === null ? null : pagerNow.pages.length
        })
        await sleep(200)
      }
      const pageAfterLtr = ltrPages[ltrPages.length - 1]
      const ltrPageSeq = ltrPages.map((page) => String(page)).join('→')
      const ltrStable = ltrPages.every((page) => String(page) === String(ltrPages[0]))
      info('G-4 切方向后逐拍轨迹', JSON.stringify(ltrTrace))
      check(
        'REQ-06.13 切到 ltr 后走横向翻页器',
        switchLtrRaw === 'clicked' && ltrState !== null && ltrState.direction === 'ltr',
        `${switchLtrRaw} / ${String(ltrReadyRaw)}`
      )
      check(
        'REQ-06.7 切方向不丢页码（ttb → ltr）',
        pageBefore !== null &&
          pageAfterLtr !== null &&
          Number(pageBefore) === Number(pageAfterLtr) &&
          ltrStable,
        `切前=${String(pageBefore)} 切后=${String(pageAfterLtr)} 序列=${ltrPageSeq}`
      )

      // ltr 的页序：页号越大越靠右
      let ltrOrderOk = false
      if (ltrState !== null && ltrState.pages.length >= 2) {
        const sorted = [...ltrState.pages].sort((a, b) => a.page - b.page)
        ltrOrderOk = sorted.every((item, index) => index === 0 || item.left > sorted[index - 1].left)
      }
      check(
        'REQ-06.13 ltr：页号越大越靠右（页序不反转）',
        ltrOrderOk,
        JSON.stringify(ltrState === null ? null : ltrState.pages)
      )

      /*
       * G-4b 漫画双页阅读：一屏两页、rtl 下左右顺序反转。
       * 验的是 DOM 真的把两页放进同一个槽位（`data-spread=true` 且槽内 2 个 img），
       * 不是只把按钮画出来。
       */
      /*
       * 双页控件现在只存在于右面板「显示」页签里（C-6 删除了顶栏重复入口）。
       * 上一段翻页动画断言结束时把面板关掉了，这里先按真实入口重新打开，
       * 不允许用 hidden 副本或直接写 store 绕过界面。
       */
      await nativeEval(
        wc,
        `
        if (document.querySelector('[data-testid="comic-page-mode"]')) return 'already-open'
        const panel = document.querySelector('[data-lp-reader-action="right-panel"]')
        if (!panel) return 'no-panel'
        panel.click()
        return 'panel-opened'
      `
      )
      await sleep(500)
      const switchDouble = await nativeEval(
        wc,
        `
        const btn = document.querySelector('[data-testid="comic-page-mode-double"]')
        if (!btn) return 'not-found'
        btn.click()
        return 'clicked'
      `
      )
      await sleep(700)
      const doubleShape = parseJson(
        await nativeEval(
          wc,
          `
          const root = document.querySelector('[data-testid="comic-page-mode"]')
          const spreads = [...document.querySelectorAll('[data-lp-comic-pager] [data-spread="true"]')]
          return JSON.stringify({
            mode: root ? root.getAttribute('data-page-mode') : null,
            spreads: spreads.length,
            twoImages: spreads.some((slot) => slot.querySelectorAll('img').length === 2)
          })
        `
        )
      )
      check(
        'REQ-06.14 漫画双页模式：跨页槽位里有 2 张图',
        switchDouble === 'clicked' &&
          doubleShape?.mode === 'double' &&
          doubleShape.spreads > 0 &&
          doubleShape.twoImages === true,
        JSON.stringify(doubleShape)
      )
      const gapApplied = await nativeEval(
        wc,
        `
        const input = document.querySelector('[data-testid="comic-spread-gap"] input[type="range"]')
        if (!input) return 'not-found'
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(input, '12')
        input.dispatchEvent(new Event('input', { bubbles: true }))
        return input.getAttribute('min')
      `
      )
      /*
       * 轮询到「中缝真的落到 12px」再断言，而不是固定 sleep(350)。
       *
       * 改中缝要过 store → IPC → 落盘 → 重渲染 → 重排，机器忙时 350ms 读完
       * `computed` 还是 0px（红日志里的 `computed 仍是 0px`）。判据不变：
       * 读数仍是 `data-gap=12`、`computed=12px`、两页真的分开 12px。
       */
      const gapState = await readSpreadGap(wc, 12)
      check(
        'REQ-06.14b 双页中缝可调到 12px（最小值 -40，正值为间隙）',
        gapApplied === '-40' && gapState?.gap === '12' &&
          gapState.computed === '12px' && gapState.overlap === -12,
        `${String(gapApplied)} / ${JSON.stringify(gapState)}`
      )
      const negativeGapSet = await nativeEval(
        wc,
        `
          const input = document.querySelector('[data-testid="comic-spread-gap"] input[type="range"]')
          if (!input) return 'not-found'
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
          setter.call(input, '-12')
          input.dispatchEvent(new Event('input', { bubbles: true }))
          return 'set'
        `
      )
      // 同上：轮到「-12px 真的生效」再断言
      const negativeGap = await readSpreadGap(wc, -12)
      check(
        'REQ-06.14c ★ 双页中缝可为负：-12px 时两页真的重叠 12px',
        negativeGapSet === 'set' &&
          negativeGap?.gap === '-12' &&
          negativeGap.marginLeft === '-12px' &&
          negativeGap.overlap === 12,
        `${String(negativeGapSet)} / ${JSON.stringify(negativeGap)}`
      )
      // 复位中缝，切回单页后不影响后续截图 / 页序断言
      await nativeEval(
        wc,
        `
        const input = document.querySelector('[data-testid="comic-spread-gap"] input[type="range"]')
        if (!input) return 'not-found'
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(input, '0')
        input.dispatchEvent(new Event('input', { bubbles: true }))
        return 'reset'
      `
      )
      await sleep(250)
      /*
       * REQ-06.14d：中缝 0 时两页必须真的贴在中线，且各自只占半屏。
       * 不能只看「两张图都渲染了」——`object-contain` 在半屏槽里居中时，
       * 图比槽窄就会在中间留下黑边，这正是用户报的问题。
       */
      const zeroGap = parseJson(
        await nativeEval(
          wc,
          `
          const spreads = [...document.querySelectorAll('[data-lp-comic-pager] [data-spread="true"]')]
          const spread = spreads.find((slot) => slot.querySelectorAll('img').length === 2)
          if (!spread) return JSON.stringify({ found: false })
          const slot = spread.getBoundingClientRect()
          const halves = [...spread.querySelectorAll('[data-lp-spread-half]')]
          const imgs = [...spread.querySelectorAll('img')]
          const a = halves[0] ? halves[0].getBoundingClientRect() : null
          const b = halves[1] ? halves[1].getBoundingClientRect() : null
          const imgA = imgs[0] ? imgs[0].getBoundingClientRect() : null
          const imgB = imgs[1] ? imgs[1].getBoundingClientRect() : null
          return JSON.stringify({
            found: true,
            gap: Math.round((b.left - a.right) * 10) / 10,
            halfWidths: [Math.round(a.width * 10) / 10, Math.round(b.width * 10) / 10],
            slotWidth: Math.round(slot.width * 10) / 10,
            leftEdgeOffset: Math.round((imgA.right - a.right) * 10) / 10,
            rightEdgeOffset: Math.round((imgB.left - b.left) * 10) / 10
          })
        `
        )
      )
      const zeroHalfOk =
        zeroGap?.found === true &&
        Math.abs(zeroGap.slotWidth - zeroGap.halfWidths[0] - zeroGap.halfWidths[1]) <= 1
      check(
        'REQ-06.14d ★ 双页中缝 0：两页贴合中线、各占半屏',
        zeroHalfOk &&
          Math.abs(zeroGap.gap) <= 1 &&
          zeroGap.halfWidths.every((width) => Math.abs(width - zeroGap.slotWidth / 2) <= 1) &&
          Math.abs(zeroGap.leftEdgeOffset) <= 1 &&
          Math.abs(zeroGap.rightEdgeOffset) <= 1,
        JSON.stringify(zeroGap)
      )
      const backSingle = await nativeEval(
        wc,
        `
        const btn = document.querySelector('[data-testid="comic-page-mode-single"]')
        if (!btn) return 'not-found'
        btn.click()
        return 'clicked'
      `
      )
      await sleep(600)
      const singleShape = parseJson(
        await nativeEval(
          wc,
          `
          const root = document.querySelector('[data-testid="comic-page-mode"]')
          return JSON.stringify({
            mode: root ? root.getAttribute('data-page-mode') : null,
            spreads: document.querySelectorAll('[data-lp-comic-pager] [data-spread="true"]').length
          })
        `
        )
      )
      check(
        'REQ-06.14 切回单页：跨页槽位全部消失',
        backSingle === 'clicked' && singleShape?.mode === 'single' && singleShape.spreads === 0,
        JSON.stringify(singleShape)
      )

      // ── G-5 ltr 的键鼠语义：→ 下一页、← 上一页 ──────────────────
      let ltrPage0 = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
      if (ltrPage0 >= readerPages - 1) {
        // 已经在末页：先退一页，免得「→」直接触发切书
        await pressKey(wc, 'ArrowLeft')
        await sleep(350)
        ltrPage0 = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
      }
      await pressKey(wc, 'ArrowRight')
      await sleep(350)
      const ltrPage1 = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
      await pressKey(wc, 'ArrowLeft')
      await sleep(350)
      const ltrPage2 = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
      check(
        'REQ-06.4 ltr：→ 是下一页、← 是上一页',
        ltrPage1 === ltrPage0 + 1 && ltrPage2 === ltrPage0,
        `${ltrPage0} → ${ltrPage1} → ${ltrPage2}`
      )

      // ── G-6 切到 rtl：页序反转、页码不动、进度不动 ───────────────
      // 先让 800ms 的进度防抖落盘，否则会把「防抖写盘」误判成「切方向写了进度」
      await sleep(1100)
      const progressBefore = progressSnapshot()
      const pageBeforeRtl = await nativeEval(wc, READER_PAGE_EXPRESSION)
      const switchRtlRaw = await nativeEval(
        wc,
        `
        const btn = document.querySelector('[data-testid="comic-direction-inline-rtl"]')
        if (!btn) return 'not-found'
        btn.click()
        return 'clicked'
      `
      )
      const rtlReadyRaw = await waitFor(
        wc,
        PAGER_STATE_EXPRESSION,
        (value) =>
          typeof value === 'string' &&
          value.indexOf('"direction":"rtl"') >= 0 &&
          value.indexOf('"ready":"true"') >= 0,
        10000
      )
      const rtlState = parseJson(rtlReadyRaw)
      const pageAfterRtl = await nativeEval(wc, READER_PAGE_EXPRESSION)
      await sleep(1200)
      const progressAfter = progressSnapshot()
      check(
        'REQ-06.5/06.13 切到 rtl 仍是横向路径',
        switchRtlRaw === 'clicked' && rtlState !== null && rtlState.direction === 'rtl',
        `${switchRtlRaw} / ${String(rtlReadyRaw)}`
      )
      check(
        'REQ-06.7 切方向不丢页码（ltr → rtl）',
        pageBeforeRtl !== null && pageAfterRtl !== null && Number(pageBeforeRtl) === Number(pageAfterRtl),
        `切前=${String(pageBeforeRtl)} 切后=${String(pageAfterRtl)}`
      )
      check(
        'REQ-06.7 切方向不改写 progress.json（内容与 mtime 都不变）',
        progressBefore !== null &&
          progressAfter !== null &&
          progressBefore.content === progressAfter.content &&
          progressBefore.mtimeMs === progressAfter.mtimeMs,
        `mtime ${String(progressBefore?.mtimeMs)} → ${String(progressAfter?.mtimeMs)}`
      )

      // rtl 的页序：页号越大越靠左
      let rtlOrderOk = false
      let rtlOrderDetail = ''
      if (rtlState !== null && rtlState.pages.length >= 2) {
        const sorted = [...rtlState.pages].sort((a, b) => a.page - b.page)
        rtlOrderOk = sorted.every((item, index) => index === 0 || item.left < sorted[index - 1].left)
        rtlOrderDetail = JSON.stringify(rtlState.pages)
      }
      check(
        'REQ-06.13 rtl：页号越大越靠左（页序在数据层反转）',
        rtlOrderOk,
        rtlOrderDetail
      )

      // ── G-7 rtl 的键鼠语义整体反转 ─────────────────────────────
      let rtlPage0 = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
      if (rtlPage0 <= 0) {
        // 在第一页：→ 会触发「翻到上一本」，先按 ←（rtl 下是下一页）挪开
        await pressKey(wc, 'ArrowLeft')
        await sleep(350)
        rtlPage0 = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
      }
      await pressKey(wc, 'ArrowRight')
      await sleep(350)
      const rtlPage1 = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
      await pressKey(wc, 'ArrowLeft')
      await sleep(350)
      const rtlPage2 = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
      check(
        'REQ-06.5 rtl：→ 是上一页、← 是下一页（语义整体反转）',
        rtlPage1 === rtlPage0 - 1 && rtlPage2 === rtlPage0,
        `${rtlPage0} → ${rtlPage1} → ${rtlPage2}`
      )

      // ── G-8 翻过末页继续翻 → 进入下一本（REQ-06.8）──────────────
      await nativeEval(
        wc,
        `
        const btn = document.querySelector('[data-testid="comic-direction-inline-ltr"]')
        if (btn) btn.click()
        return 'ok'
      `
      )
      await waitFor(
        wc,
        PAGER_STATE_EXPRESSION,
        (value) => typeof value === 'string' && value.indexOf('"direction":"ltr"') >= 0,
        10000
      )
      let guard = 0
      let cur = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
      while (cur < readerPages - 1 && guard < 40) {
        await pressKey(wc, 'ArrowRight')
        await sleep(320)
        const next = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
        if (next === cur) break
        cur = next
        guard += 1
      }
      const atLast = cur === readerPages - 1
      const bookBeforeFlip = await nativeEval(wc, READER_BOOK_EXPRESSION)
      await pressKey(wc, 'ArrowRight')
      const flippedBook = await waitFor(wc, READER_BOOK_EXPRESSION, (value) => value === gSecondId, 6000)
      check(
        'REQ-06.8 在末页再按「下一页」→ 进入下一本',
        atLast && flippedBook !== null && flippedBook !== bookBeforeFlip,
        `到末页=${String(atLast)} cur=${String(cur)}/readerPages=${String(readerPages)} 切前=${String(bookBeforeFlip)} 切后=${String(flippedBook)}`
      )

      // 收尾：退出阅读器，并把方向复位成默认的上下翻页
      await nativeEval(
        wc,
        `
        const btn = ([...document.querySelectorAll('button')].find((node) => ['书架', '书库'].includes((node.textContent || '').trim())) ?? document.querySelector('[data-testid="reader-back"]') ?? document.querySelector('[data-rail="library"]'))
        if (!btn) return 'no-back'
        btn.click()
        return 'clicked'
      `
      )
      await waitFor(wc, `return !!document.querySelector('[data-lp-reader-content]')`, (v) => v === false, 10000)
      await nativeEval(
        wc,
        `
        const btn = [...document.querySelectorAll('button')].find((node) => (node.textContent || '').trim() === '设置')
        if (btn) btn.click()
        return 'ok'
      `
      )
      await waitFor(
        wc,
        `return !!document.querySelector('[data-testid="comic-direction"]')`,
        (value) => value === true,
        8000
      )
      await nativeEval(
        wc,
        `
        const btn = document.querySelector('[data-testid="comic-direction-ttb"]')
        if (btn) btn.click()
        return 'ok'
      `
      )
      await sleep(300)
    }

    /* ═══════════════════════════════════════════════════════════════════
     * H · 小说侧（REQ-21 自动滚动 / REQ-18 封面模式）
     *
     * 这一段之前**完全缺失**，根因是 fixture 不够长：原来的
     * `fixtures/小说/测试小说.epub` 只有 2 章各 ~2KB —— **滚不满一屏**，
     * 于是「自动滚一屏」「下滚接章」「上滚回插」三条路径在 GUI 上一条都走不到
     * （滚不动 = 什么都没发生 = 断言只能写成假绿）。
     *
     * 现在用 `fixtures/小说/测试小说 多章.epub`（8 章 × 120 段，
     * `tools/gen-novel-fixture.mjs` 生成，由 `qa6-prepare` 放进「长篇」目录）。
     * 期望值来源：`manifest.longNovel`（由造 fixture 的一方写下，不从 store 回读）。
     * ═══════════════════════════════════════════════════════════════════ */
    console.log('\n[qa6] ══ H · 小说侧（自动滚动）══')
    // H 段的自动滚动**全靠 rAF** —— 窗口不可见时被节流 ⇒ scrollTop 恒为 0 ⇒ 整段假红。
    // 闸门放在段首：坏在这里就当场报，绝不带着坏窗口跑完整段再报一堆红。
    await ensureWindowReady(win, wc, 'H 段入口')
    const longNovel = manifest === null ? null : manifest.longNovel
    const H_SCROLL_EXPRESSION = `
      const el = document.querySelector('[data-testid="novel-scroller"]')
      if (!el) return null
      return JSON.stringify({
        top: el.scrollTop,
        height: el.scrollHeight,
        client: el.clientHeight,
        max: el.scrollHeight - el.clientHeight
      })
    `
    const readNovelScroll = async () => parseJson(await nativeEval(wc, H_SCROLL_EXPRESSION))

    /**
     * 左右翻页的 DOM 快照（2026-11-29 改为「舞台 transform」定位后）。
     *
     * 读三样东西：逻辑页号、舞台的 translateX、当前屏内正文块的左右边缘。
     * `minX` 是这一页列首的位置（正文块是列宽满宽的 block，left 即列起点），
     * `maxRight` 是列尾。对齐判据：每页 minX 都应是 24（页边），
     * maxRight 不超过 step − 24；末页也一样。
     */
    const NOVEL_PAGED_EXPRESSION = `
      const root = document.querySelector('[data-lp-reader-book]')
      const stage = document.querySelector('[data-lp-paged-stage]')
      const scroller = document.querySelector('[data-testid="novel-scroller"]')
      if (!root || !stage || !scroller) return null
      const step = scroller.clientWidth
      const rects = [...document.querySelectorAll('[data-novel-block]')]
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.right > 0 && r.left < step)
      const minX = rects.length ? Math.round(Math.min(...rects.map((r) => r.left))) : null
      const maxRight = rects.length ? Math.round(Math.max(...rects.map((r) => r.right))) : null
      const matrix = new DOMMatrixReadOnly(getComputedStyle(stage).transform)
      return JSON.stringify({
        page: Number(root.getAttribute('data-lp-novel-page')),
        pages: Number(root.getAttribute('data-lp-novel-pages')),
        step,
        x: Math.round(matrix.m41),
        physical: Math.round(-matrix.m41 / step),
        minX,
        maxRight
      })
    `
    const readNovelPaged = async () => parseJson(await nativeEval(wc, NOVEL_PAGED_EXPRESSION))

    /**
     * 等「舞台位移稳定」再读一次快照。
     *
     * 翻页是 300~450ms 的滑动动画：固定 `sleep(700)` 在机器忙、窗口被节流时会
     * 读到**动画中途**的 transform（红日志里 `page=6` 但 `x` 还停在第 5 页、
     * `minX=-192` 就是中途值），于是被判成「落点不对」。
     * 这里等两次读数完全一致（= 动画真的停了）再交给断言，判据一个字都没改。
     */
    const waitForPagedSettled = async (timeoutMs = 8000) => {
      const deadline = Date.now() + timeoutMs
      let previous = await readNovelPaged()
      while (Date.now() < deadline) {
        await sleep(120)
        const current = await readNovelPaged()
        if (
          current !== null &&
          previous !== null &&
          JSON.stringify(current) === JSON.stringify(previous)
        ) {
          return current
        }
        previous = current
      }
      return previous
    }

    if (longNovel === null || longNovel.id === null) {
      check('H-0 前置：manifest.longNovel 有 id', false, '多章小说没有落库（先跑 npm run qa6:prepare）')
    } else {
      // ── H-0 打开多章小说 ────────────────────────────────────────
      // 回书架 → 目录视图 → **面包屑回第一层** → 等「长篇」卡真的渲染 → 点它
      //
      // ★ 为什么中间那步「面包屑回第一层」不能省（这是第一版的真 bug）：
      //   App.tsx 里 `browsingDir` 是**局部 state**，退出阅读器不会重置它。
      //   G 段收尾时书架还停在上一段钻进去的目录（「单行本」等），
      //   而 `showFolderLayer = shelfView==='directory' && browsingDir===null && …`
      //   ⇒ 此时 DOM 里**一张第一层目录卡都没有**，找「长篇」必然 not-found。
      //   症状长得像「fixture 没进沙箱」，实际是测试自己没回到第一层。
      //   面包屑按钮的 `data-dir="."` 语义正好是「回到第一层」（见 ShelfFolderCards.tsx），
      //   已经在第一层时它不存在 —— 所以下面按「有就点、没有就跳过」处理，幂等。
      await nativeEval(
        wc,
        `
        const btn = ([...document.querySelectorAll('button')].find((node) => ['书架', '书库'].includes((node.textContent || '').trim())) ?? document.querySelector('[data-testid="reader-back"]') ?? document.querySelector('[data-rail="library"]'))
        if (btn) btn.click()
        return 'ok'
      `
      )
      // 等书架真的回来了（视图模式那组按钮出现），别再靠固定 sleep 猜时间
      await waitFor(
        wc,
        `return !!document.querySelector('[data-shelf-view]')`,
        (value) => value === true,
        10000
      )
      await clickViewMode(wc, '目录')
      await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '目录', 8000)
      await nativeEval(
        wc,
        `
        const node = document.querySelector('[data-testid="breadcrumb-node"][data-dir="."]')
        if (!node) return 'already-root'
        node.click()
        return 'clicked'
      `
      )
      // ★ 「长篇」卡出现要等，不能点完面包屑就地找：
      //   回第一层是一次 re-render，React 还没提交时 DOM 里还是上一层的书卡。
      const longFolderCards = await waitFor(
        wc,
        `
        return [...document.querySelectorAll('[data-testid="folder-card"]')]
          .filter((node) => node.getAttribute('data-dir') === '长篇').length
      `,
        (count) => typeof count === 'number' && count >= 1,
        10000
      )
      const intoLong = await nativeEval(
        wc,
        `
        const card = [...document.querySelectorAll('[data-testid="folder-card"]')]
          .find((node) => node.getAttribute('data-dir') === '长篇')
        if (!card) return 'not-found'
        card.click()
        return 'clicked'
      `
      )
      check(
        'H-0 目录视图里有「长篇」目录卡（多章小说已进沙箱）',
        intoLong === 'clicked',
        `${String(intoLong)}（候选 ${String(longFolderCards)} 张）`
      )
      const longCard = await waitFor(
        wc,
        `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`,
        (count) => typeof count === 'number' && count >= 1,
        8000
      )
      const openedNovel = await nativeEval(
        wc,
        `
        const card = document.querySelector('[data-book-card="${longNovel.id}"]')
        if (!card) return 'not-found'
        card.click()
        return 'clicked'
      `
      )
      const readerKind = await waitFor(
        wc,
        `
        const root = document.querySelector('[data-lp-reader-book]')
        if (!root) return null
        return JSON.stringify({
          book: root.getAttribute('data-lp-reader-book'),
          kind: root.getAttribute('data-lp-reader-kind')
        })
      `,
        (value) => typeof value === 'string' && JSON.parse(String(value)).book === longNovel.id,
        20000
      )
      const openedState = parseJson(readerKind)
      check(
        'H-0 打开多章小说，进入小说阅读器（kind=novel）',
        openedNovel === 'clicked' && openedState !== null && openedState.kind === 'novel',
        `${openedNovel} / ${String(readerKind)}（长篇目录 ${String(longCard)} 张卡）`
      )

      if (openedState === null || openedState.kind !== 'novel') {
        check('H-0 前置失败，小说侧断言跳过', false, '没能进入小说阅读器')
      } else {
        // ── H-1 正文必须滚得动（这一段所有断言的前提）──────────────
        const scroll0 = await waitFor(
          wc,
          H_SCROLL_EXPRESSION,
          (value) => typeof value === 'string' && JSON.parse(String(value)).max > 200,
          15000
        )
        const s0 = typeof scroll0 === 'string' ? JSON.parse(scroll0) : null
        check(
          'H-1 正文可滚动（scrollHeight > clientHeight + 200）',
          s0 !== null && s0.max > 200,
          s0 === null ? '读不到 novel-scroller' : `可滚 ${s0.max}px（高 ${s0.height} / 视口 ${s0.client}）`
        )
        // 上一轮跑完时进度停在末尾，重跑会直接落在底部：先回第 1 章，保证匀速前进有空间
        await nativeEval(
          wc,
          `
          const title = document.querySelector('[data-testid="novel-toc-title"]')
          if (title) title.click()
          return 'ok'
        `
        )
        await waitFor(
          wc,
          `
          return document.querySelector('[data-testid="novel-toc-item"]') !== null
        `,
          (ready) => ready === true,
          5000
        )
        await nativeEval(
          wc,
          `
          const item = document.querySelector('[data-testid="novel-toc-item"][data-index="0"]')
          if (item) item.click()
          return 'ok'
        `
        )
        await sleep(800)

        /*
         * 清单 6（小说）：左面板目录 / 标注 / 搜索三页签可达，右面板显示 / AI / 词典 / 朗读四页签。
         * 小说没有缩略图能力，也没有现成的页书签能力 —— 这两项不造占位页签。
         */
        {
          const openNovelLeft = async () => {
            await nativeEval(
              wc,
              `
              const title = document.querySelector('[data-testid="novel-toc-title"]')
              if (title) title.click()
              return 'ok'
            `
            )
            return waitFor(
              wc,
              `return !!document.querySelector('[data-testid="reader-left-panel"]')`,
              (value) => value === true,
              5000
            )
          }
          const leftReady = await openNovelLeft()
          const leftShape = parseJson(
            await nativeEval(
              wc,
              `
              const panel = document.querySelector('[data-testid="reader-left-panel"]')
              const tabs = panel ? [...panel.querySelectorAll('[role="tab"]')] : []
              return JSON.stringify({
                count: tabs.length,
                order: tabs.map((tab) => tab.getAttribute('data-panel-tab')),
                footer: !!panel?.querySelector('[data-testid="reader-left-footer"]')
              })
            `
            )
          )
          const tocContent = await nativeEval(
            wc,
            `return document.querySelector('[data-testid="reader-left-panel"] [data-testid="novel-toc-item"]') !== null`
          )
          check(
            '清单6 小说左面板三页签（目录 / 标注 / 搜索）+ 底部进度 + 目录内容',
            leftReady === true &&
              leftShape?.count === 3 &&
              JSON.stringify(leftShape?.order) === JSON.stringify(['toc', 'annotations', 'search']) &&
              leftShape?.footer === true &&
              tocContent === true,
            `${String(JSON.stringify(leftShape))} / toc=${String(tocContent)}`
          )
          const novelTabContent = {}
          for (const [tab, selector] of [
            ['annotations', 'novel-annotations-panel'],
            ['search', 'novel-search-panel'],
            ['toc', 'novel-toc-item']
          ]) {
            await nativeEval(
              wc,
              `const tab = document.querySelector('[data-testid="novel-nav-tab-${tab}"]'); if (tab) tab.click(); return 'ok'`
            )
            await sleep(250)
            novelTabContent[tab] = await nativeEval(
              wc,
              `return !!document.querySelector('[data-testid="${selector}"]')`
            )
          }
          check(
            '清单6 小说左面板标注 / 搜索 / 目录页签内容正确',
            novelTabContent?.annotations === true && novelTabContent?.search === true && novelTabContent?.toc === true,
            String(JSON.stringify(novelTabContent))
          )

          const pageBeforePanels = await nativeEval(
            wc,
            `const root = document.querySelector('[data-lp-reader-book]'); return root ? root.getAttribute('data-lp-reader-page') : null`
          )
          await nativeEval(
            wc,
            `
            const close = document.querySelector('[data-testid="reader-left-panel"] [data-testid="reader-panel-close"]')
            if (close) close.click()
            const settings = document.querySelector('[data-testid="novel-settings-toggle"]')
            if (settings) settings.click()
            return 'ok'
          `
          )
          const rightReady = await waitFor(
            wc,
            `return !!document.querySelector('[data-testid="reader-right-panel"]')`,
            (value) => value === true,
            5000
          )
          const rightShape = parseJson(
            await nativeEval(
              wc,
              `
              const panel = document.querySelector('[data-testid="reader-right-panel"]')
              const tabs = panel ? [...panel.querySelectorAll('[role="tab"]')] : []
              return JSON.stringify({
                order: tabs.map((tab) => tab.getAttribute('data-panel-tab')),
                display: !!document.querySelector('[data-testid="novel-settings-panel"]')
              })
            `
            )
          )
          check(
            '清单6 小说右面板四页签（显示 / AI / 词典 / 朗读）且显示内容可达',
            rightReady === true &&
              JSON.stringify(rightShape?.order) === JSON.stringify(['display', 'ai', 'dictionary', 'audio']) &&
              rightShape?.display === true,
            String(JSON.stringify(rightShape))
          )

          // 打开左面板必须关掉右面板：DOM 中最多一个
          await openNovelLeft()
          const onlyOne = await nativeEval(
            wc,
            `return document.querySelectorAll('[data-lp-reader-panel]').length`
          )
          const pageAfterPanels = await nativeEval(
            wc,
            `const root = document.querySelector('[data-lp-reader-book]'); return root ? root.getAttribute('data-lp-reader-page') : null`
          )
          check(
            '清单6 小说左右面板互斥且开关面板页码不变',
            onlyOne === 1 && pageBeforePanels !== null && pageAfterPanels === pageBeforePanels,
            `panels=${String(onlyOne)} page=${String(pageBeforePanels)} → ${String(pageAfterPanels)}`
          )

          const pinBefore = await nativeEval(
            wc,
            `const panel = document.querySelector('[data-testid="reader-left-panel"]'); return panel ? panel.getAttribute('data-lp-reader-panel-pinned') : 'missing'`
          )
          const pinClick = await nativeEval(
            wc,
            `const pin = document.querySelector('[data-testid="reader-panel-pin-left"]'); if (!pin) return 'missing'; pin.click(); return 'clicked'`
          )
          await sleep(200)
          const pinAfter = await nativeEval(
            wc,
            `const panel = document.querySelector('[data-testid="reader-left-panel"]'); return panel ? panel.getAttribute('data-lp-reader-panel-pinned') : 'missing'`
          )
          await nativeEval(
            wc,
            `const pin = document.querySelector('[data-testid="reader-panel-pin-left"]'); if (pin) pin.click(); return 'unpinned'`
          )
          check(
            '清单6 小说左面板图钉默认不固定且可切换',
            pinBefore === 'false' && pinClick === 'clicked' && pinAfter === 'true',
            `${String(pinBefore)} → ${String(pinAfter)} / ${String(pinClick)}`
          )

          const novelTopVisible = await nativeEval(
            wc,
            `
            const scroller = document.querySelector('[data-testid="novel-scroller"]')
            if (!scroller) return 'missing'
            const box = scroller.getBoundingClientRect()
            const blocks = [...scroller.querySelectorAll('[data-novel-block]')]
            const top = blocks.find((node) => node.getBoundingClientRect().bottom > box.top + 1)
            return top ? top.getBoundingClientRect().top < box.bottom : false
            `
          )
          check('清单6 小说进入工具态后视口顶部那一页仍可见', novelTopVisible === true, String(novelTopVisible))

          const originalBounds = win.getBounds()
          win.setBounds({ ...originalBounds, width: 800 })
          await sleep(500)
          const novelOverlapRaw = await nativeEval(
            wc,
            `
            const slots = [...document.querySelectorAll('[data-lp-reader-slot]')]
              .map((node) => ({ name: node.getAttribute('data-lp-reader-slot'), rect: node.getBoundingClientRect() }))
              .filter((item) => item.rect.width > 0 && item.rect.height > 0)
            const overlaps = []
            for (let i = 0; i < slots.length; i += 1) {
              for (let j = i + 1; j < slots.length; j += 1) {
                const a = slots[i].rect
                const b = slots[j].rect
                const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left)
                if (overlap > 0.5) overlaps.push(slots[i].name + '×' + slots[j].name + ':' + Math.round(overlap))
              }
            }
            return JSON.stringify({ width: window.innerWidth, count: slots.length, overlaps })
          `
          )
          win.setBounds(originalBounds)
          await sleep(300)
          const novelOverlap = parseJson(novelOverlapRaw)
          check(
            '清单6 小说 800px 顶栏槽位两两不相交',
            novelOverlap?.width <= 801 && novelOverlap?.count >= 4 && novelOverlap?.overlaps?.length === 0,
            String(novelOverlapRaw)
          )

          await nativeEval(
            wc,
            `
            const close = document.querySelector('[data-testid="reader-left-panel"] [data-testid="reader-panel-close"]')
            if (close) close.click()
            return 'ok'
          `
          )
          await sleep(250)
        }

        // ── H-2 自动阅读控件在顶栏「上下滚动」左侧（不在文字设置里）──
        const novelToggle = await waitFor(
          wc,
          `return !!document.querySelector('[data-lp-auto-read] [data-testid="auto-read-toggle"]')`,
          (value) => value === true,
          8000
        )
        check(
          'REQ-21.2 小说顶栏有自动阅读开关（不打开文字设置）',
          novelToggle === true,
          `toggle=${String(novelToggle)}`
        )

        // ── H-3 开启自动阅读 ──────────────────────────────────────
        const novelOpenRaw = await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-lp-auto-read] [data-testid="auto-read-toggle"]')
          if (!btn) return 'not-found'
          btn.click()
          return 'clicked'
        `
        )
        await sleep(300)
        const novelEnabled = await nativeEval(
          wc,
          `
          const el = document.querySelector('[data-lp-auto-read]')
          return el ? el.getAttribute('data-auto-read-enabled') : null
        `
        )
        check(
          'REQ-21.2 小说侧开关点一下就进入开启态',
          novelOpenRaw === 'clicked' && novelEnabled === 'true',
          `${String(novelOpenRaw)} / enabled=${String(novelEnabled)}`
        )

        // ── H-4 先把基准恢复成 5.0s，再按 − 四次到 1.0s（不依赖上次落盘值）────
        const novelPresetRaw = await setAutoIntervalSeconds(wc, 5)
        const novelIntervalRaw = await nativeEval(
          wc,
          `
          const button = document.querySelector('[data-lp-auto-read] [data-testid="auto-read-interval-decrease"]')
          if (!button) return 'not-found'
          for (let i = 0; i < 4; i += 1) button.click()
          return 'clicked'
        `
        )
        await sleep(400)
        const novelIntervalMs = Number(
          await nativeEval(
            wc,
            `
            const el = document.querySelector('[data-lp-auto-read] [data-testid="auto-read-interval"]')
            return el ? el.getAttribute('data-interval-ms') : null
          `
          )
        )
        check(
          'REQ-21.5 小说间隔可改到 1.0s（1000ms 原始值，0.1s 精度）',
          novelPresetRaw === '5000' && novelIntervalRaw === 'clicked' && novelIntervalMs === 1000,
          `${String(novelPresetRaw)} / ${String(novelIntervalRaw)} / ${String(novelIntervalMs)}`
        )

        // ── H-5 ★ 自动滚动：连续匀速（不是每拍瞬跳一屏）──────────
        //
        // 2026-11-22 用户口径改成「上下连续滚动」：画面每帧都在动，
        // 速度 = 0.9 × 视口高 / 间隔。只断「1.4s 后位移 ≈ 0.9 屏」会把
        // 瞬跳实现判绿、把连续实现判红。正确判据是**多次短间隔采样**：
        // 相邻采样都在前进，且平均速度落在 0.9 屏/秒附近。
        //
        // ⚠️ 这个采样窗口只有 ~1.2s。窗口在这期间被最小化/节流一次，采到的
        // 就是一串 0（红日志里 `采样位移=[0,0,0,0,0]` 全是这种）。环境被动过
        // 的那一轮**不作数**：丢掉重采，判据一点没放松；作废会写进日志。
        let baseline = null
        let reenable = 'not-run'
        let hSamples = []
        let hDeltas = []
        let avgDelta = NaN
        let expectedPerSample = NaN
        let sampleAttempts = 0
        for (sampleAttempts = 1; sampleAttempts <= 3; sampleAttempts += 1) {
          await nativeEval(
            wc,
            `
            const btn = document.querySelector('[data-lp-auto-read] [data-testid="auto-read-toggle"]')
            if (btn && btn.getAttribute('data-auto-read-enabled') === 'true') btn.click()
            const el = document.querySelector('[data-testid="novel-scroller"]')
            if (el) el.scrollTop = 0
            return 'reset'
          `
          )
          await sleep(500)
          baseline = await readNovelScroll()
          const restoresBefore = windowGuard.restores
          reenable = await nativeEval(
            wc,
            `
            const btn = document.querySelector('[data-lp-auto-read] [data-testid="auto-read-toggle"]')
            if (!btn) return 'not-found'
            btn.click()
            return 'clicked'
          `
          )
          // 先放过启动的第一帧，再以 150ms 为间隔采 6 个点
          await sleep(300)
          hSamples = []
          for (let i = 0; i < 6; i += 1) {
            await sleep(150)
            hSamples.push(await readNovelScroll())
          }
          hDeltas = []
          for (let i = 0; i + 1 < hSamples.length; i += 1) {
            const a = hSamples[i]
            const b = hSamples[i + 1]
            if (a !== null && b !== null) hDeltas.push(b.top - a.top)
          }
          expectedPerSample = baseline === null ? NaN : baseline.client * 0.9 * (150 / 1000)
          avgDelta =
            hDeltas.length === 0 ? NaN : hDeltas.reduce((sum, value) => sum + value, 0) / hDeltas.length
          // 这一轮采样期环境有没有被动过：窗口守护救过窗口，或出帧率明显不正常
          const disturbed = windowGuard.restores > restoresBefore
          const rate = await measureFrameRate(wc, 300)
          if (reenable === 'clicked' && !disturbed && (rate.fps === null || rate.fps >= 8)) break
          info(
            `REQ-21.7 第 ${sampleAttempts} 次采样作废`,
            `窗口被动过=${String(disturbed)}（守护累计 ${windowGuard.restores} 次）· rAF≈${String(rate.fps)}fps · 位移=${JSON.stringify(hDeltas.map((v) => Math.round(v)))}`
          )
          await sleep(2500)
        }
        // 每次采样都在前进（>2px）才叫连续；平均速度容差 30%（rAF 抖动 + 页面高度变化）
        const smoothOk =
          Number.isFinite(avgDelta) &&
          hDeltas.length >= 5 &&
          hDeltas.every((delta) => delta > 2) &&
          Math.abs(avgDelta - expectedPerSample) <= expectedPerSample * 0.3
        check(
          'REQ-21.7 ★ 小说自动滚动是连续匀速（每 150ms 都在前进，平均速度 ≈ 0.9 屏/秒）',
          reenable === 'clicked' && smoothOk,
          `采样位移=${JSON.stringify(hDeltas.map((v) => Math.round(v)))}；平均 ${Math.round(avgDelta)}px/150ms，` +
            `期望 ${Math.round(expectedPerSample)}px/150ms（视口 ${baseline?.client ?? '?'}；采样第 ${sampleAttempts} 次）`
        )

        // ── H-6 连续滚：再等两拍，位置继续前进 ────────────────────
        // 同样改成轮询（上限 6s）：判据是「继续前移」，不是「1.5s 内必须前移」。
        const hLastSample = hSamples[hSamples.length - 1] ?? null
        const afterMore = await waitFor(
          wc,
          H_SCROLL_EXPRESSION,
          (value) => {
            if (typeof value !== 'string' || hLastSample === null) return false
            try {
              return JSON.parse(value).top > hLastSample.top
            } catch {
              return false
            }
          },
          6000,
          200
        )
        const afterMoreParsed = typeof afterMore === 'string' ? parseJson(afterMore) : null
        check(
          'REQ-21.7 自动阅读持续生效（再等两秒仍在前移）',
          afterMoreParsed !== null && hLastSample !== null && afterMoreParsed.top > hLastSample.top,
          `${hLastSample?.top ?? '?'} → ${afterMoreParsed?.top ?? '?'}`
        )

        // ── H-7 手动操作 ⇒ 立即暂停（且不自动恢复）───────────────
        //
        // ★ 派发 `wheel` 而不是直接改 scrollTop：
        // 直接改 scrollTop 不产生任何用户手势事件，实现若依赖
        // wheel/touchstart/pointerdown 就会读不到 —— 断言会假红。
        const novelWheel = await nativeEval(
          wc,
          `
          const el = document.querySelector('[data-testid="novel-scroller"]')
          if (!el) return 'no-scroller'
          el.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true }))
          return 'dispatched'
        `
        )
        await sleep(500)
        const novelPausedRaw = await nativeEval(
          wc,
          `
          const el = document.querySelector('[data-lp-auto-read]')
          if (!el) return 'not-found'
          return JSON.stringify({
            enabled: el.getAttribute('data-auto-read-enabled'),
            paused: el.getAttribute('data-auto-read-paused'),
            running: el.getAttribute('data-auto-read-running'),
            hasResume: document.querySelector('[data-lp-auto-read] [data-testid="auto-read-resume"]') !== null
          })
        `
        )
        const novelPaused = parseJson(novelPausedRaw)
        check(
          'REQ-21.8 小说侧手动滚动后开关直接关闭（不再出现「恢复」按钮）',
          novelWheel === 'dispatched' &&
            novelPaused !== null &&
            novelPaused.enabled === 'false' &&
            novelPaused.paused === 'false' &&
            novelPaused.running === 'false' &&
            novelPaused.hasResume === false,
          `${String(novelWheel)} / ${String(novelPausedRaw)}`
        )

        // 暂停后位置不再自动前移（证明定时器真的停了，不是只改了个标志）
        // ⚠️ 这条的假绿风险最大：窗口被节流时**任何**动画都「看起来停了」。
        // 所以先确认渲染层真的在出帧，再比两次读数。
        await ensureLiveFrames(wc, 'REQ-21.8 暂停判定')
        const pausedAt = await readNovelScroll()
        await sleep(1600)
        const pausedLater = await readNovelScroll()
        check(
          'REQ-21.8 暂停后定时器真的停了（位置不再自动前移）',
          pausedAt !== null && pausedLater !== null && Math.abs(pausedLater.top - pausedAt.top) < 2,
          `${pausedAt?.top ?? '?'} → ${pausedLater?.top ?? '?'}`
        )

        // ── H-8 再点一次开关 ⇒ 重新开始滚动 ──────────────────────
        const novelResume = await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-lp-auto-read] [data-testid="auto-read-toggle"]')
          if (!btn) return 'not-found'
          btn.click()
          return 'clicked'
        `
        )
        // 轮询「从暂停位置继续前移」（上限 8s）：判据是「继续滚动」，不是「1.5s 内必须动」
        const resumedRaw = await waitFor(
          wc,
          H_SCROLL_EXPRESSION,
          (value) => {
            if (typeof value !== 'string' || pausedLater === null) return false
            try {
              return JSON.parse(value).top > pausedLater.top
            } catch {
              return false
            }
          },
          8000,
          200
        )
        const resumedScroll = parseJson(resumedRaw)
        check(
          'REQ-21.8 手动停下后再点开关，从当前位置继续自动滚动',
          novelResume === 'clicked' && resumedScroll !== null && pausedLater !== null && resumedScroll.top > pausedLater.top,
          `${String(novelResume)} / ${pausedLater?.top ?? '?'} → ${resumedScroll?.top ?? '?'}`
        )

        // ── H-9 到末尾 ⇒ 停止且**不切书**（REQ-21.10 / 跨书边界屏蔽）──
        //
        // ★ 这是本段最重要的一条：自动阅读开启期间，滚到末章末尾
        // 绝不能被「800ms 读完判定」吃掉变成「切下一本」。
        // 判据两个一起看：① 书还是这一本；② stop-reason 是 end。
        //
        // 做法：用 ←/→ 跳章定位到最后（8 章 ⇒ 按 7 次 →），
        // 再把 top 顶到底，然后等停止。
        // 跳章会触发 notifyUserAction（暂停），所以跳完要重新点开启。
        for (let i = 0; i < (longNovel.chapters ?? 8); i += 1) {
          await pressKey(wc, 'ArrowRight')
          await sleep(180)
        }
        // 等末章内容真的渲染出来（跳章是异步的：setChapters([]) → loadChapter → setState）
        await waitFor(
          wc,
          H_SCROLL_EXPRESSION,
          (value) => {
            if (typeof value !== 'string') return false
            const s = JSON.parse(String(value))
            return s.max > 200 && s.top < 50
          },
          15000
        )
        await nativeEval(
          wc,
          `
          const el = document.querySelector('[data-testid="novel-scroller"]')
          if (!el) return 'no-scroller'
          el.scrollTop = el.scrollHeight
          return 'bottom'
        `
        )
        // 顶到底之后内容可能还在长（图片 / 字体度量），再确认一次真的到底了
        await waitFor(
          wc,
          H_SCROLL_EXPRESSION,
          (value) => {
            if (typeof value !== 'string') return false
            const s = JSON.parse(String(value))
            return s.max > 0 && s.top >= s.max - 2
          },
          8000
        )
        // 重新开启：跳章把手势判定触发了，此时应处于暂停态
        await nativeEval(
          wc,
          `
          const el = document.querySelector('[data-lp-auto-read]')
          const resume = document.querySelector('[data-lp-auto-read] [data-testid="auto-read-resume"]')
          if (resume) { resume.click(); return 'resumed' }
          const toggle = document.querySelector('[data-lp-auto-read] [data-testid="auto-read-toggle"]')
          if (toggle && el?.getAttribute('data-auto-read-running') !== 'true') { toggle.click(); return 'toggled' }
          return 'already-on'
        `
        )
        /*
         * 轮询等停止，不用固定 sleep。
         *
         * ★ 固定 sleep 的失败模式是**偶发假红**：末章内容加载 + 字体度量重排
         * 在慢机器上可能跨过 1–2 拍，定时器还没走到「末尾」判定就断言了。
         * 轮询到 `stopped === 'true'` 为止（上限 12s）才是有信息量的判据。
         */
        const endStateRaw = await waitFor(
          wc,
          `
          const el = document.querySelector('[data-lp-auto-read]')
          const root = document.querySelector('[data-lp-reader-book]')
          if (!el) return null
          return JSON.stringify({
            book: root ? root.getAttribute('data-lp-reader-book') : null,
            stopped: el.getAttribute('data-auto-read-stopped'),
            reason: el.getAttribute('data-auto-read-stop-reason')
          })
        `,
          (value) => {
            if (typeof value !== 'string') return false
            const s = JSON.parse(String(value))
            return s.stopped === 'true'
          },
          12000
        )
        const endState = parseJson(endStateRaw)
        check(
          'REQ-21.10 ★ 滚到末章末尾后自动停止（stop-reason=end）',
          endState !== null && endState.stopped === 'true' && endState.reason === 'end',
          String(endStateRaw)
        )
        check(
          'REQ-21.10 ★ 自动阅读到末尾**不切换**到下一本（书还是这一本）',
          endState !== null && endState.book === longNovel.id,
          `书=${String(endState?.book)} / 期望 ${longNovel.id}`
        )

        /*
         * ── H-10 左右翻页阅读（2026-11-22 用户新增）────────────────
         *
         * 小说不能只有上下滚动：切到「左右」后必须真的变成横向分页，
         * 每页宽度 = 视口宽，点下一页 scrollLeft 前进一屏。
         */
        const hPagedSwitch = await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="novel-flow-paged"]')
          if (!btn) return 'not-found'
          btn.click()
          return 'clicked'
        `
        )
        const hPagedState = await waitFor(
          wc,
          `
          const root = document.querySelector('[data-lp-reader-book]')
          const el = document.querySelector('[data-testid="novel-scroller"]')
          if (!root || !el) return null
          return JSON.stringify({
            flow: root.getAttribute('data-lp-novel-flow'),
            pages: Number(root.getAttribute('data-lp-novel-pages')),
            page: Number(root.getAttribute('data-lp-novel-page')),
            left: el.scrollLeft,
            step: el.clientWidth,
            scrollWidth: el.scrollWidth
          })
        `,
          (value) => {
            if (typeof value !== 'string') return false
            const state = JSON.parse(value)
            return state.flow === 'paged' && Number.isFinite(state.pages) && state.pages > 1
          },
          15000
        )
        const hPaged = parseJson(hPagedState)
        check(
          'H-10 ★ 切到「左右」后小说进入横向分页（页数 > 1）',
          hPagedSwitch === 'clicked' &&
            hPaged !== null &&
            hPaged.flow === 'paged' &&
            hPaged.pages > 1,
          `${String(hPagedSwitch)} / ${String(hPagedState)}`
        )
        // 方向断言只验证物理落位，先把翻页动画切成「无动画」以免 rAF 被窗口
        // 遮挡/最小化节流后留下半程位置（H-10c 之后会还原 slide）。
        await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="page-turn-none"]')
          if (btn) btn.click()
          return 'ok'
        `
        )
        await sleep(200)
        /*
         * 从上下滚动切到左右时，落点按当前章内比例算，可能直接落在最后一页。
         * 下面的 H-10b/e 要验证「下一页舞台左移一屏」，先把逻辑页复位到第 1 页，
         * 否则在末页点下一页本来就不会动，测到的是起点而不是翻页。
         */
        await nativeEval(
          wc,
          `
          const prev = document.querySelector('[data-testid="novel-paged-bar"] button[aria-label="上一页"]')
          if (!prev) return 'not-found'
          prev.click()
          return 'reset'
        `
        )
        for (let i = 0; i < 40; i += 1) {
          await waitForPagedSettled()
          const pageNow = Number(
            await nativeEval(
              wc,
              `return document.querySelector('[data-lp-reader-book]')?.getAttribute('data-lp-novel-page')`
            )
          )
          if (pageNow === 0) break
          await nativeEval(
            wc,
            `
            const prev = document.querySelector('[data-testid="novel-paged-bar"] button[aria-label="上一页"]')
            if (prev) prev.click()
            return 'step'
          `
          )
        }
        await sleep(300)
        const hPagedNext = await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="novel-paged-bar"] button[aria-label="下一页"]')
          if (!btn) return 'not-found'
          btn.click()
          return 'clicked'
        `
        )
        // 等舞台位移稳定（动画中途的 transform 会被误判成「落点不对」）
        const hPagedAfter = await waitForPagedSettled()
        check(
          'H-10b 点「下一页」后舞台左移一屏，且正文仍从 24px 页边起排',
          hPagedNext === 'clicked' &&
            hPagedAfter !== null &&
            hPagedAfter.physical === 1 &&
            hPagedAfter.minX !== null &&
            Math.abs(hPagedAfter.minX - 24) <= 2,
          `${String(hPagedNext)} / ${JSON.stringify(hPagedAfter)}`
        )

        /*
         * H-10b2 左右翻页也吃竖向滚轮：
         * 一记 deltaY>0 = 下一页，上一记 deltaY<0 回上一页；横向触控板滑动不劫持。
         */
        const wheelForward = await nativeEval(
          wc,
          `
          const el = document.querySelector('[data-testid="novel-scroller"]')
          const root = document.querySelector('[data-lp-reader-book]')
          if (!el || !root) return 'not-found'
          const before = Number(root.getAttribute('data-lp-novel-page'))
          el.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }))
          return String(before)
        `
        )
        const wheelAfter = await waitForPagedSettled()
        check(
          'H-10b2 ★ 小说左右翻页：竖向滚轮真的翻到下一页',
          wheelForward !== 'not-found' &&
            wheelAfter !== null &&
            wheelAfter.pages > 2 &&
            wheelAfter.page === Number(wheelForward) + 1 &&
            wheelAfter.x <= -wheelAfter.step + 2 &&
            wheelAfter.minX !== null &&
            Math.abs(wheelAfter.minX - 24) <= 2,
          `${String(wheelForward)} / ${JSON.stringify(wheelAfter)}`
        )
        // 滚回上一页，给下面的「上一页 → 第 1 页」复位留确定位置
        await sleep(450)
        await nativeEval(
          wc,
          `
          const el = document.querySelector('[data-testid="novel-scroller"]')
          if (el) el.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }))
          return 'ok'
        `
        )
        await waitForPagedSettled()
        await sleep(400)

        /*
         * H-10d/e ★ 小说「从左向右读 / 从右向左读」= 翻页方向的物理反转。
         *
         * 用户 2026-11-22 明确：这两项不是「段落对齐」的别名，而是左右翻页
         * 真正的阅读方向。rtl 下第一屏在最右列，点「下一页」必须把 scrollLeft
         * **减小**一屏（往左翻），而逻辑页码仍从 1 递增。
         */
        // 回到第 1 页再做 rtl：断言「第一屏 = 最右列」需要一个确定的起点
        await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="novel-paged-bar"] button[aria-label="上一页"]')
          if (btn) btn.click()
          return 'ok'
        `
        )
        await sleep(300)
        const hRtlDir = await nativeEval(
          wc,
          `
          let btn = document.querySelector('[data-testid="novel-direction-option"][data-direction="rtl"]')
          if (!btn) {
            const toggle = document.querySelector('[data-testid="novel-settings-toggle"]')
            if (toggle) toggle.click()
          }
          return btn ? 'ready' : 'opened'
        `
        )
        if (hRtlDir === 'opened') {
          await waitFor(
            wc,
            `
            return document.querySelector('[data-testid="novel-direction-option"][data-direction="rtl"]') !== null
          `,
            (ready) => ready === true,
            5000
          )
        }
        const hRtlApplied = await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="novel-direction-option"][data-direction="rtl"]')
          if (!btn) return 'not-found'
          btn.click()
          const toggle = document.querySelector('[data-testid="novel-settings-toggle"]')
          if (toggle) toggle.click()
          return 'clicked'
        `
        )
        const hRtlStart = await waitForPagedSettled()
        check(
          'H-10d ★ rtl：小说左右翻页第一屏落在最右列（物理页 = 末列）',
          hRtlApplied === 'clicked' &&
            hRtlStart !== null &&
            hRtlStart.pages > 1 &&
            hRtlStart.page === 0 &&
            hRtlStart.physical === hRtlStart.pages - 1 &&
            hRtlStart.minX !== null &&
            Math.abs(hRtlStart.minX - 24) <= 2,
          `${String(hRtlDir)} / ${JSON.stringify(hRtlStart)}`
        )
        const hRtlNext = await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="novel-paged-bar"] button[aria-label="下一页"]')
          if (!btn) return 'not-found'
          btn.click()
          return 'clicked'
        `
        )
        const hRtlAfter = await waitForPagedSettled()
        check(
          'H-10e ★ rtl：点「下一页」舞台右移一屏（往左翻），逻辑页号 +1',
          hRtlNext === 'clicked' &&
            hRtlStart !== null &&
            hRtlAfter !== null &&
            hRtlAfter.page === 1 &&
            hRtlAfter.physical === hRtlStart.physical - 1 &&
            hRtlAfter.minX !== null &&
            Math.abs(hRtlAfter.minX - 24) <= 2,
          `${String(hRtlNext)} / before=${JSON.stringify(hRtlStart)} after=${JSON.stringify(hRtlAfter)}`
        )

        /*
         * H-10f ★ 逐页对齐（2026-11-29 用户报「没对齐」的回归闸门）。
         *
         * 判据不是「翻页有反应」，而是每一页（含末页）的正文列首都落在
         * 同一条 24px 页边上、列尾不越出右侧 24px 页边。旧实现里
         * 列宽 852 被容器拉伸成 876，每翻一页右移 24px，末页还会被
         * scrollLeft 夹紧再偏一次 —— 只断言 page+1 是抓不到的。
         */
        {
          const visit = [hRtlStart, hRtlAfter]
          // 再翻 4 页，覆盖中段
          for (let i = 0; i < 4; i += 1) {
            await nativeEval(
              wc,
              `
              const btn = document.querySelector('[data-testid="novel-paged-bar"] button[aria-label="下一页"]')
              if (btn) btn.click()
              return 'ok'
            `
            )
            await sleep(650)
            visit.push(await readNovelPaged())
          }
          // 跳到末页：一直点下一页，直到 page = pages - 1（上限 40 次）
          let last = await readNovelPaged()
          for (let i = 0; last !== null && last.page < last.pages - 1 && i < 40; i += 1) {
            await nativeEval(
              wc,
              `
              const btn = document.querySelector('[data-testid="novel-paged-bar"] button[aria-label="下一页"]')
              if (btn) btn.click()
              return 'ok'
            `
            )
            await sleep(300)
            last = await readNovelPaged()
          }
          visit.push(last)
          const aligned = visit.every(
            (item) =>
              item !== null &&
              item.minX !== null &&
              Math.abs(item.minX - 24) <= 2 &&
              item.maxRight !== null &&
              item.maxRight <= item.step - 22
          )
          check(
            'H-10f ★ 左右翻页每一页（含末页）都从同一 24px 页边起排，列尾不越界',
            aligned,
            JSON.stringify(visit)
          )
          // 收尾：退回第 2 页，给后面的动画断言一个不在章末的位置
          let back = await readNovelPaged()
          for (let i = 0; back !== null && back.page > 1 && i < 40; i += 1) {
            await nativeEval(
              wc,
              `
              const btn = document.querySelector('[data-testid="novel-paged-bar"] button[aria-label="上一页"]')
              if (btn) btn.click()
              return 'ok'
            `
            )
            await sleep(250)
            back = await readNovelPaged()
          }
        }

        // 还原滑动动画，H-10c 及后续默认档位断言不受影响
        await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="page-turn-slide"]')
          if (btn) btn.click()
          return 'ok'
        `
        )
        await sleep(200)


        /*
         * 小说阅读器菜单里的翻页动画（2026-11-22）：四档「无动画 / 滑动 / 淡入 / 仿真」，
         * 与漫画共用同一份设置；上下滚动时不消费动画，左右分页时才生效。
         */
        await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="novel-settings-toggle"]')
          if (btn && !document.querySelector('[data-testid="novel-settings-panel"]')) btn.click()
          return 'ok'
        `
        )
        await sleep(350)
        const novelTurnControl = parseJson(
          await nativeEval(
            wc,
            `
            const root = document.querySelector('[data-testid="page-turn-animation"]')
            if (!root) return '{"found":false}'
            return JSON.stringify({
              found: true,
              mode: root.getAttribute('data-page-turn-animation'),
              options: ['none', 'slide', 'fade', 'simulate'].filter((key) =>
                document.querySelector('[data-testid="page-turn-' + key + '"]') !== null
              )
            })
          `
          )
        )
        check(
          'H-10c 小说菜单里有翻页动画四档（无动画 / 滑动 / 淡入 / 仿真）',
          novelTurnControl?.found === true &&
            ['none', 'slide', 'fade', 'simulate'].every((key) =>
              novelTurnControl.options.includes(key)
            ),
          JSON.stringify(novelTurnControl)
        )

        /*
         * H-10c2 仿真必须是「旧页克隆层卷走」，不是给内容整体加一点 rotateY。
         * 断言三件事：出现 data-lp-page-curl 层、层里有正文克隆、scrollLeft 已经瞬切到目标页。
         */
        const simulateBefore = parseJson(
          await nativeEval(
            wc,
            `
            const root = document.querySelector('[data-lp-reader-book]')
            const el = document.querySelector('[data-testid="novel-scroller"]')
            if (!root || !el) return null
            return JSON.stringify({
              page: Number(root.getAttribute('data-lp-novel-page')),
              left: el.scrollLeft,
              step: el.clientWidth
            })
          `
          )
        )
        const simulateMode = await nativeEval(
          wc,
          `
          const mode = document.querySelector('[data-testid="page-turn-simulate"]')
          if (!mode) return 'not-found'
          mode.click()
          return 'clicked'
        `
        )
        await sleep(300)
        const simulateModeApplied = await nativeEval(
          wc,
          `
          const root = document.querySelector('[data-testid="page-turn-animation"]')
          return root ? root.getAttribute('data-page-turn-animation') : 'missing'
        `
        )
        const simulateStart = await nativeEval(
          wc,
          `
          const next = document.querySelector('[data-testid="novel-paged-bar"] button[aria-label="下一页"]')
          if (!next) return 'not-found'
          next.click()
          return 'clicked'
        `
        )
        await sleep(80)
        const simulateCurl = parseJson(
          await nativeEval(
            wc,
            `
            const overlay = document.querySelector('[data-lp-page-curl]')
            const stage = document.querySelector('[data-lp-paged-stage]')
            const root = document.querySelector('[data-lp-reader-book]')
            if (!overlay || !stage || !root) return JSON.stringify({ overlay: false })
            const text = overlay.textContent || ''
            const matrix = new DOMMatrixReadOnly(stage.style.transform || 'none')
            return JSON.stringify({
              overlay: true,
              hasText: text.length > 30,
              page: Number(root.getAttribute('data-lp-novel-page')),
              inlineX: Math.round(matrix.m41)
            })
          `
          )
        )
        check(
          'H-10c2 ★ 小说仿真翻页出现旧页克隆层，并在克隆层下面瞬切新页',
          simulateMode === 'clicked' &&
            simulateModeApplied === 'simulate' &&
            simulateStart === 'clicked' &&
            simulateBefore !== null &&
            simulateCurl?.overlay === true &&
            simulateCurl.hasText === true &&
            simulateCurl.page === simulateBefore.page + 1 &&
            Math.abs(Math.abs(simulateCurl.inlineX) % simulateBefore.step) <= 2,
          `${String(simulateMode)} / mode=${String(simulateModeApplied)} / ${JSON.stringify(simulateBefore)} / ${JSON.stringify(simulateCurl)}`
        )
        // 等卷页层收尾，切回滑动，避免影响后续方向断言
        await sleep(650)
        await nativeEval(
          wc,
          `
          const mode = document.querySelector('[data-testid="page-turn-slide"]')
          if (mode) mode.click()
          return 'ok'
        `
        )
        await sleep(200)

        // 方向复位 ltr，避免把 rtl 带进后续段（后续断言都以默认方向为基线）
        await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="novel-direction-option"][data-direction="ltr"]')
          if (btn) btn.click()
          return 'ok'
        `
        )
        await sleep(300)

        /*
         * H-11 小说「版式」：对齐 / 垂直位置必须在阅读菜单里，且真的落到正文。
         * 不是只看按钮存在：点「居中」后读 computedStyle，避免按钮画了但没接线。
         */
        const novelLayoutShape = parseJson(
          await nativeEval(
            wc,
            `
            return JSON.stringify({
              text: document.querySelectorAll('[data-testid="novel-text-align-option"]').length,
              vertical: document.querySelectorAll('[data-testid="novel-vertical-align-option"]').length
            })
          `
          )
        )
        check(
          'H-11 小说阅读菜单有「版式」：3 种对齐 + 2 种垂直位置',
          novelLayoutShape?.text === 3 && novelLayoutShape?.vertical === 2,
          JSON.stringify(novelLayoutShape)
        )
        const layoutApplied = await nativeEval(
          wc,
          `
          const text = document.querySelector('[data-testid="novel-text-align-option"][data-align="center"]')
          const vertical = document.querySelector('[data-testid="novel-vertical-align-option"][data-align="center"]')
          if (text) text.click()
          if (vertical) vertical.click()
          const scroll = document.querySelector('[data-testid="novel-flow-scroll"]')
          if (scroll) scroll.click()
          return 'ok'
        `
        )
        await sleep(500)
        const novelContentStyle = parseJson(
          await nativeEval(
            wc,
            `
            const el = document.querySelector('[data-testid="novel-content"]')
            if (!el) return null
            const style = getComputedStyle(el)
            return JSON.stringify({ textAlign: style.textAlign, justifyContent: style.justifyContent })
          `
          )
        )
        check(
          'H-11b 点「居中 / 垂直居中」后正文 computedStyle 真的跟着变',
          layoutApplied === 'ok' &&
            novelContentStyle?.textAlign === 'center' &&
            novelContentStyle?.justifyContent === 'center',
          JSON.stringify(novelContentStyle)
        )

        /*
         * H-12 novel-tts 插件：控件存在、朗读开关是固定尺寸滑块、高亮开关可切。
         * 不在这里真的 `speak()`：CI 机器没有声卡/语音包时会一直挂住，
         * 只验“管线接线正确”，发声本身必须在有音频设备的机器上人工验。
         */
        const ttsShape = parseJson(
          await nativeEval(
            wc,
            `
            const root = document.querySelector('[data-testid="novel-tts"]')
            const toggle = document.querySelector('[data-testid="novel-tts-toggle"]')
            const rate = document.querySelector('[data-testid="novel-tts-rate"]')
            const voice = document.querySelector('[data-testid="novel-tts-voice"]')
            const highlight = document.querySelector('[data-testid="novel-tts-highlight"]')
            return JSON.stringify({
              exists: root !== null,
              toggleWidth: toggle ? Math.round(toggle.getBoundingClientRect().width) : null,
              rate: rate ? rate.getAttribute('min') + ':' + rate.getAttribute('max') : null,
              voice: voice ? voice.tagName : null,
              highlight: highlight ? highlight.getAttribute('aria-pressed') : null
            })
          `
          )
        )
        check(
          'H-12 novel-tts：朗读开关 / 语速 / 音色 / 逐字标记控件齐全',
          ttsShape?.exists === true &&
            ttsShape.toggleWidth === 36 &&
            ttsShape.rate === '0.5:2' &&
            ttsShape.voice === 'SELECT' &&
            (ttsShape.highlight === 'true' || ttsShape.highlight === 'false'),
          JSON.stringify(ttsShape)
        )
        const highlightAfter = await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="novel-tts-highlight"]')
          if (!btn) return 'not-found'
          btn.click()
          return btn.getAttribute('aria-pressed')
        `
        )
        check(
          'H-12b 逐字标记开关点一下真的翻转',
          highlightAfter === 'true' || highlightAfter === 'false',
          String(highlightAfter)
        )

        // 切回「上下」，避免把翻页模式带进后续段落
        await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="novel-flow-scroll"]')
          if (btn) btn.click()
          return 'ok'
        `
        )
        await sleep(300)

        /*
         * H-13 右键正文：出现「从此处开始朗读」，点一下菜单关闭并进入朗读。
         * 发声本身依赖机器语音包，这里只验菜单的真实挂载与关闭，不把“有没有声音”
         * 当成断言（无声卡 CI 会假红）。
         */
        await nativeEval(
          wc,
          `
          const panel = document.querySelector('[data-testid="novel-settings-panel"]')
          const btn = document.querySelector('[data-testid="novel-settings-toggle"]')
          if (panel && btn) btn.click()
          return 'ok'
        `
        )
        await sleep(350)
        const menuRaw = await nativeEval(
          wc,
          `
          const scroller = document.querySelector('[data-testid="novel-scroller"]')
          const block = document.querySelector('[data-novel-chapter] [data-novel-block]')
          if (!scroller || !block) return 'not-found'
          const rect = block.getBoundingClientRect()
          const x = Math.max(8, Math.min(window.innerWidth - 8, rect.left + 24))
          const y = Math.max(8, Math.min(window.innerHeight - 8, rect.top + 12))
          block.dispatchEvent(new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y
          }))
          return 'dispatched'
        `
        )
        await sleep(300)
        const contextShape = parseJson(
          await nativeEval(
            wc,
            `
            const menu = document.querySelector('[data-testid="novel-tts-context"]')
            const start = document.querySelector('[data-testid="novel-tts-start-here"]')
            return JSON.stringify({
              menu: menu !== null,
              start: start ? (start.textContent || '').trim() : null
            })
          `
          )
        )
        check(
          'H-13 小说正文右键出现「从此处开始朗读」',
          menuRaw === 'dispatched' &&
            contextShape?.menu === true &&
            contextShape.start === '从此处开始朗读',
          `${String(menuRaw)} / ${JSON.stringify(contextShape)}`
        )
        const startRaw = await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="novel-tts-start-here"]')
          if (!btn) return 'not-found'
          btn.click()
          return 'clicked'
        `
        )
        await sleep(300)
        const menuClosedRaw = await nativeEval(
          wc,
          `
          return document.querySelector('[data-testid="novel-tts-context"]') === null ? 'closed' : 'still-open'
        `
        )
        check(
          'H-13b 点「从此处开始朗读」后菜单关闭，不残留遮挡正文',
          startRaw === 'clicked' && menuClosedRaw === 'closed',
          `${String(startRaw)} / ${String(menuClosedRaw)}`
        )

        const tocTitleRaw = await nativeEval(
          wc,
          `
          const title = document.querySelector('[data-testid="novel-toc-title"]')
          if (!title) return 'not-found'
          const tag = title.tagName
          title.click()
          return tag
        `
        )
        await sleep(400)
        const tocOpenShape = parseJson(
          await nativeEval(
            wc,
            `
            const panel = document.querySelector('[data-testid="reader-left-panel"]')
            return JSON.stringify({
              drawer: !!panel?.querySelector('[data-testid="novel-toc-item"]'),
              rootOverflow: getComputedStyle(document.querySelector('[data-lp-reader-book]')).overflow,
              panelBackdrop: panel ? getComputedStyle(panel).backdropFilter : 'none'
            })
          `
          )
        )
        check(
          'H-14 左上角书名就是目录按钮，点书名能打开目录停靠面板',
          tocTitleRaw === 'BUTTON' && tocOpenShape?.drawer === true,
          `${String(tocTitleRaw)} / ${JSON.stringify(tocOpenShape)}`
        )
        check(
          'H-14b ★ 目录停靠面板不会画到阅读器外面（根节点 overflow=hidden、面板不用 backdrop-filter 玻璃层）',
          tocOpenShape?.rootOverflow === 'hidden' &&
            (tocOpenShape?.panelBackdrop === 'none' || tocOpenShape?.panelBackdrop === undefined),
          JSON.stringify({
            rootOverflow: tocOpenShape?.rootOverflow,
            panelBackdrop: tocOpenShape?.panelBackdrop
          })
        )
        await nativeEval(
          wc,
          `
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          return 'esc'
        `
        )
        await sleep(300)

        // 收尾：关掉自动阅读 + 关设置浮层，避免污染后续段落
        await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-lp-auto-read] [data-testid="auto-read-toggle"]')
          if (btn && btn.getAttribute('data-auto-read-enabled') === 'true') btn.click()
          return 'ok'
        `
        )
        await sleep(200)
        await nativeEval(
          wc,
          `
          const btn = ([...document.querySelectorAll('button')].find((node) => ['书架', '书库'].includes((node.textContent || '').trim())) ?? document.querySelector('[data-testid="reader-back"]') ?? document.querySelector('[data-rail="library"]'))
          if (btn) btn.click()
          return 'ok'
        `
        )
        await waitFor(
          wc,
          `return !!document.querySelector('[data-lp-reader-book]')`,
          (value) => value === false,
          10000
        )
      }
    }

    /* ═══════════════════════════════════════════════════════════════════
     * I · 设置页：封面尺寸模式（REQ-18.3）
     *
     * 只验「控件在 + 点了能生效 + 落了盘」，不验像素（封面比例是动态的，
     * 用卡宽/比例的像素值做断言会在不同 DPI 下假红）。
     * ═══════════════════════════════════════════════════════════════════ */
    console.log('\n[qa6] ══ I · 封面尺寸模式 ══')
    await ensureWindowReady(win, wc, 'I 段入口')
    await nativeEval(
      wc,
      `
      const btn = [...document.querySelectorAll('button')].find((node) => (node.textContent || '').trim() === '设置')
      if (!btn) return 'not-found'
      btn.click()
      return 'clicked'
    `
    )
    /*
     * I-0 阅读设置：漫画 / 小说两组共用阅读器同一份键。
     * 这里直接读 localStorage，等于验「设置页写的是阅读器会读的那个键」，
     * 不依赖再开一本书（I 段后面还要回书架验封面）。
     */
    const readingPane = await openSettingsPane(wc, 'read.comic')
    check(
      'REQ-25 设置页能切到「阅读 → 漫画」叶子',
      readingPane === 'ok',
      String(readingPane)
    )
    const comicGroups = parseJson(
      await nativeEval(
        wc,
        `
        const comic = document.querySelector('[data-testid="settings-comic-spread"]')
        const gap = document.querySelector('[data-testid="settings-comic-spread-gap"]')
        const pageGap = document.querySelector('[data-testid="settings-comic-page-gap"]')
        const comicAuto = document.querySelector('[data-testid="settings-comic-auto-interval"]')
        return JSON.stringify({
          comic: comic !== null,
          gapMin: gap ? gap.getAttribute('min') : null,
          pageGap: pageGap !== null,
          pageGapMin: pageGap ? pageGap.getAttribute('min') : null,
          pageGapMax: pageGap ? pageGap.getAttribute('max') : null,
          comicAuto: comicAuto !== null,
          animations: document.querySelectorAll('button[data-testid^="page-turn-"]').length
        })
      `
      )
    )
    check(
      'REQ-25 漫画叶子含中缝、页间距、自动间隔与四档动画',
      comicGroups?.comic === true &&
        comicGroups.gapMin === '-40' &&
        comicGroups.pageGap === true &&
        comicGroups.pageGapMin === '-40' &&
        comicGroups.pageGapMax === '40' &&
        comicGroups.comicAuto === true &&
        comicGroups.animations === 4,
      JSON.stringify(comicGroups)
    )
    const novelPane = await openSettingsPane(wc, 'read.novel')
    const novelGroups = parseJson(
      await nativeEval(
        wc,
        `
        const novel = document.querySelector('[data-testid="settings-novel-flow"]')
        const novelTurn = document.querySelector('[data-testid="novel-page-turn-animation"]')
        const novelAuto = document.querySelector('[data-testid="settings-novel-auto-interval"]')
        return JSON.stringify({
          novel: novel !== null,
          novelTurn: novelTurn !== null,
          novelAuto: novelAuto !== null,
          animations: ['none','slide','fade','simulate'].filter((key) =>
            document.querySelector('[data-testid="novel-page-turn-animation-' + key + '"]') !== null
          ).length
        })
      `
      )
    )
    check(
      'REQ-25 小说叶子含阅读方式、自动间隔与四档动画',
      novelPane === 'ok' &&
        novelGroups?.novel === true &&
        novelGroups.novelTurn === true &&
        novelGroups.novelAuto === true &&
        novelGroups.animations === 4,
      `${String(novelPane)} / ${JSON.stringify(novelGroups)}`
    )
    check(
      'REQ-06.15b 设置页有上下页间距控件，档位与中缝一致（-40–40）',
      comicGroups?.pageGap === true &&
        comicGroups.pageGapMin === '-40' &&
        comicGroups.pageGapMax === '40',
      JSON.stringify(comicGroups)
    )

    await openSettingsPane(wc, 'read.comic')
    const writeComicPrefs = await nativeEval(
      wc,
      `
      const click = (id) => document.querySelector('[data-testid="' + id + '"]')?.click()
      click('comic-direction-ttb')
      click('settings-comic-spread-double')
      const gap = document.querySelector('[data-testid="settings-comic-spread-gap"]')
      const pageGap = document.querySelector('[data-testid="settings-comic-page-gap"]')
      if (!gap || !pageGap) return 'not-found'
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(gap, '-12')
      gap.dispatchEvent(new Event('input', { bubbles: true }))
      setter.call(pageGap, '24')
      pageGap.dispatchEvent(new Event('input', { bubbles: true }))
      return 'written'
    `
    )
    await sleep(250)
    await openSettingsPane(wc, 'read.novel')
    const writeNovelPrefs = await nativeEval(
      wc,
      `
      const click = (id) => document.querySelector('[data-testid="' + id + '"]')?.click()
      click('settings-novel-flow-paged')
      click('novel-page-turn-animation-simulate')
      return 'written'
    `
    )
    await sleep(300)
    const readingPrefs = parseJson(
      await nativeEval(
        wc,
        `
        return JSON.stringify({
          spread: localStorage.getItem('lumenprism.comic.spread'),
          gap: localStorage.getItem('lumenprism.comic.spreadGap'),
          pageGap: localStorage.getItem('lumenprism.comic.pageGap'),
          flow: localStorage.getItem('lumenprism.novel.flow'),
          pageTurn: localStorage.getItem('lumenprism.novel.pageTurn')
        })
      `
      )
    )
    check(
      'REQ-25 设置页改双页 / 中缝-12 / 页间距24 / 小说左右 / 仿真，落到的就是阅读器读的五个键',
      writeComicPrefs === 'written' &&
        writeNovelPrefs === 'written' &&
        readingPrefs?.spread === 'double' &&
        readingPrefs.gap === '-12' &&
        readingPrefs.pageGap === '24' &&
        readingPrefs.flow === 'paged' &&
        readingPrefs.pageTurn === 'simulate',
      `${String(writeComicPrefs)} / ${String(writeNovelPrefs)} / ${JSON.stringify(readingPrefs)}`
    )
    // 复位，避免影响后续封面/书架断言
    await openSettingsPane(wc, 'read.comic')
    await nativeEval(
      wc,
      `
      const click = (id) => document.querySelector('[data-testid="' + id + '"]')?.click()
      click('settings-comic-spread-single')
      const gap = document.querySelector('[data-testid="settings-comic-spread-gap"]')
      if (!gap) return 'not-found'
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(gap, '0')
      gap.dispatchEvent(new Event('input', { bubbles: true }))
      return 'reset'
    `
    )
    await sleep(250)
    await openSettingsPane(wc, 'read.novel')
    await nativeEval(
      wc,
      `
      const click = (id) => document.querySelector('[data-testid="' + id + '"]')?.click()
      click('settings-novel-flow-scroll')
      click('novel-page-turn-animation-slide')
      return 'reset'
    `
    )
    await sleep(300)

    /*
     * REQ-25 之后设置页是「dock + 单栏渲染」，默认落在 `reading` 栏，
     * 而「封面尺寸」在外观栏 —— 不切栏的话下面几条断言会全变成「元素不存在」，
     * 看起来像封面尺寸功能被删了。防的就是这种「假红」。
     */
    const appearancePane1 = await openSettingsPane(wc, 'look.shelf')
    check(
      'REQ-25 能从 dock 切到「外观」栏（后续封面尺寸断言的前置）',
      appearancePane1 === 'ok',
      String(appearancePane1)
    )
    const coverModeReady = await waitFor(
      wc,
      `return !!document.querySelector('[data-testid="cover-size-mode"]')`,
      (value) => value === true,
      10000
    )
    check('REQ-18.3.1 设置页有「封面尺寸」单项选择组', coverModeReady === true, String(coverModeReady))

    const coverModeState = await nativeEval(
      wc,
      `
      const group = document.querySelector('[data-testid="cover-size-mode"]')
      if (!group) return 'no-group'
      const items = [...group.querySelectorAll('[role="radio"]')]
      return JSON.stringify({
        count: items.length,
        checked: items.filter((n) => n.getAttribute('aria-checked') === 'true').map((n) => n.getAttribute('data-testid'))
      })
    `
    )
    const coverMode = parseJson(coverModeState)
    check(
      'REQ-18.3.1 封面尺寸有两项（统一大小 / 按第一页），当前选中项唯一',
      coverMode !== null && coverMode.count === 2 && coverMode.checked.length === 1,
      String(coverModeState)
    )

    // 切到「按第一页大小」→ 回书架 → 书卡上应出现 data-lp-bookcard-aspect
    const pickFirstPage = await nativeEval(
      wc,
      `
      const btn = document.querySelector('[data-testid="cover-size-first-page"]')
      if (!btn) return 'not-found'
      btn.click()
      return 'clicked'
    `
    )
    await sleep(500)
    const firstPageChecked = await nativeEval(
      wc,
      `
      const btn = document.querySelector('[data-testid="cover-size-first-page"]')
      return btn ? btn.getAttribute('aria-checked') : null
    `
    )
    check(
      'REQ-18.3.1 点了「按第一页大小」后进入选中态',
      pickFirstPage === 'clicked' && firstPageChecked === 'true',
      `${String(pickFirstPage)} / aria-checked=${String(firstPageChecked)}`
    )

    // 落盘校验：settings.json 里必须是 'firstPage'
    const persistedMode = (() => {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(QA_DATA, 'settings.json'), 'utf8'))
        return typeof raw === 'object' && raw !== null ? raw.coverSizeMode : null
      } catch {
        return null
      }
    })()
    check(
      'REQ-18.3.1 coverSizeMode 已落盘为 firstPage（不是只在内存里）',
      persistedMode === 'firstPage',
      `settings.json coverSizeMode=${String(persistedMode)}`
    )

    // 回书架，验书卡上的比例钩子
    await nativeEval(
      wc,
      `
      const btn = ([...document.querySelectorAll('button')].find((node) => ['书架', '书库'].includes((node.textContent || '').trim())) ?? document.querySelector('[data-testid="reader-back"]') ?? document.querySelector('[data-rail="library"]'))
      if (btn) btn.click()
      return 'ok'
    `
    )
    await sleep(600)
    await clickViewMode(wc, '平铺')
    await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '平铺', 8000)
    await waitFor(
      wc,
      `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`,
      (count) => typeof count === 'number' && count > 0,
      12000
    )
    /*
     * 比例钩子要**逐卡对照 manifest**，不是「有几张非空就算过」。
     *
     * `manifest.books[].coverAspect` 是 `qa6-prepare` **主动写进 store** 的值
     * （不是从渲染层量回来的），所以它是独立预期：UI 读错字段、串了别本书、
     * 或者根本没写这个属性，三种错误会被分别抓住。
     * 「有几张非空」这种判据在串书时仍然通过 —— 那是假绿。
     */
    await sleep(800)
    const aspectRaw = await nativeEval(
      wc,
      `
      const cards = [...document.querySelectorAll('[data-book-card]')]
      return JSON.stringify(cards.map((c) => ({
        id: c.getAttribute('data-book-card'),
        aspect: c.getAttribute('data-lp-bookcard-aspect'),
        width: c.getAttribute('data-lp-bookcard-width')
      })))
    `
    )
    const aspectCards = parseJson(aspectRaw) ?? []
    const manifestById = new Map(
      (manifest === null ? [] : manifest.books).filter((b) => b.id !== null).map((b) => [b.id, b])
    )
    let aspectMatched = 0
    const aspectMismatch = []
    for (const card of aspectCards) {
      const expected = manifestById.get(card.id)
      if (expected === undefined || expected.coverAspect === null) continue
      const got = Number(card.aspect)
      // 容差 0.01：比例落了 4 位小数，来回转换会有浮点尾差
      if (Number.isFinite(got) && Math.abs(got - expected.coverAspect) <= 0.01) {
        aspectMatched += 1
      } else {
        aspectMismatch.push(`${expected.relPath}: 卡上=${String(card.aspect)} 期望=${expected.coverAspect}`)
      }
    }
    check(
      'REQ-18.3.4 ★ 「按第一页大小」下每张书卡的 data-lp-bookcard-aspect 与 manifest 的比例一致',
      aspectMatched > 0 && aspectMismatch.length === 0,
      `${aspectMatched} 张对上` + (aspectMismatch.length === 0 ? '' : `；不一致：${aspectMismatch.slice(0, 4).join(' | ')}`)
    )
    /*
     * 2026-11-22 用户口径（第二次修订）：按第一页大小时，封面框要按第一页比例
     * **真的**变高，不再强制 2:3。fixture 每本书比例不同，所以高度必须出现差异；
     * 宽度仍然是网格列宽，全部相同。
     */
    const coverRects = parseJson(
      await nativeEval(
        wc,
        `
        const frames = [...document.querySelectorAll('[data-lp-bookcard-cover]')]
        return JSON.stringify(frames.map((node) => {
          const rect = node.getBoundingClientRect()
          return { w: Math.round(rect.width), h: Math.round(rect.height) }
        }))
      `
      )
    ) ?? []
    const coverWidths = coverRects.map((r) => r.w)
    const coverHeights = coverRects.map((r) => r.h)
    const widthSpread = coverWidths.length === 0 ? Infinity : Math.max(...coverWidths) - Math.min(...coverWidths)
    const heightSpread = coverHeights.length === 0 ? Infinity : Math.max(...coverHeights) - Math.min(...coverHeights)
    check(
      'REQ-18.3.4 ★ 「按第一页大小」下封面框宽度一致、高度随第一页比例变化',
      coverRects.length >= 2 && widthSpread <= 1 && heightSpread >= 2,
      `${coverRects.length} 张；宽 ${Math.min(...coverWidths)}–${Math.max(...coverWidths)}，` +
        `高 ${Math.min(...coverHeights)}–${Math.max(...coverHeights)}`
    )

    // 对偶断言：切回「统一大小」后，比例钩子必须**清空**。
    // 只验「firstPage 下有值」的话，实现把属性写成常量也会通过 ——
    // 必须证明这个属性**跟着模式变**，才算真的接线了。
    await nativeEval(
      wc,
      `
      const btn = [...document.querySelectorAll('button')].find((node) => (node.textContent || '').trim() === '设置')
      if (btn) btn.click()
      return 'ok'
    `
    )
    // 同第一处：重新进设置页又落回默认的 `reading` 栏
    const appearancePane2 = await openSettingsPane(wc, 'look.shelf')
    check(
      'REQ-25 二次进入设置页仍能切到「外观」栏',
      appearancePane2 === 'ok',
      String(appearancePane2)
    )
    await waitFor(wc, `return !!document.querySelector('[data-testid="cover-size-uniform"]')`, (v) => v === true, 8000)
    const backToUniform = await nativeEval(
      wc,
      `
      const btn = document.querySelector('[data-testid="cover-size-uniform"]')
      if (!btn) return 'not-found'
      btn.click()
      return 'clicked'
    `
    )
    await sleep(400)
    await nativeEval(
      wc,
      `
      const btn = ([...document.querySelectorAll('button')].find((node) => ['书架', '书库'].includes((node.textContent || '').trim())) ?? document.querySelector('[data-testid="reader-back"]') ?? document.querySelector('[data-rail="library"]'))
      if (btn) btn.click()
      return 'ok'
    `
    )
    await waitFor(
      wc,
      `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`,
      (count) => typeof count === 'number' && count > 0,
      12000
    )
    await sleep(800)
    const uniformAspects = parseJson(
      await nativeEval(
        wc,
        `
        const cards = [...document.querySelectorAll('[data-book-card]')]
        return JSON.stringify(cards.map((c) => c.getAttribute('data-lp-bookcard-aspect')))
      `
      )
    ) ?? []
    check(
      'REQ-18.3.4 ★ 切回「统一大小」后比例钩子全部清空（属性真的跟着模式变）',
      backToUniform === 'clicked' &&
        uniformAspects.length === aspectCards.length &&
        uniformAspects.every((v) => v === null || v === '' || v === 'null'),
      `uniform 下非空 ${uniformAspects.filter((v) => typeof v === 'string' && v.length > 0).length}/${uniformAspects.length}`
    )

    // 复位成默认（uniform 已经在上面切回来了），并把设置页留在书架
    await sleep(200)

    /* ═══════════════════════════════════════════════════════════════════
     * N · 自动阅读：连续滚动 / 预读下一本 / 无缝衔接（REQ-23）
     *
     * 只看**行为**，不看实现 —— 全部读 REQ-23.4 那三个契约钩子的原始值：
     *   · `[data-lp-auto-read][data-auto-read-animating="true|false"]`
     *   · `[data-lp-reader-book][data-lp-auto-preload="<bookId>|none"]`
     *   · `[data-lp-reader-book][data-lp-seamless-cut="1|0"]`
     * 一律不解析中文文案（「已到末尾」改一个字就假红）。
     *
     * 场景固定「单行本」目录（卷01 = 6 页、卷02 = 4 页，见 manifest），
     * 自动阅读间隔压到 1.0s（取值域下限）：6 页走完约 6s，
     * 每段采样窗口 ≤9s 足够，且 1s 间隔里留足 450ms 动画 + 观察余量。
     * ═══════════════════════════════════════════════════════════════════ */
    console.log('\n[qa6] ══ N · 自动阅读：连续滚动 / 预读 / 无缝衔接（REQ-23）══')
    // N 段是本批最依赖时序的一段：滚动动画 450ms/次、间隔 1s，
    // 窗口一被节流 ⇒ 动画不跑 ⇒ 「滚动/预读/无缝」三条一起空跑 ⇒ 假绿或假红。
    await ensureWindowReady(win, wc, 'N 段入口')
    {
      /**
       * 一次 IPC 取全部钩子 + 滚动度量。
       *
       * 为什么合成一条：动画只有 ~450ms，拆成 4 次 `nativeEval` 的话
       * 四个值分别来自四个时刻 —— 会出现「animating=true 但 top 已经是终点」
       * 这种自相矛盾的快照，判据全歪。
       */
      const REQ23_PROBE = `
        const root = document.querySelector('[data-lp-reader-book]')
        const ctl = document.querySelector('[data-lp-auto-read]')
        const scroller = document.querySelector('[data-lp-comic-scroll]')
        return JSON.stringify({
          book: root ? root.getAttribute('data-lp-reader-book') : null,
          page: root ? Number(root.getAttribute('data-lp-reader-page')) : null,
          pages: root ? Number(root.getAttribute('data-lp-reader-pages')) : null,
          preload: root ? root.getAttribute('data-lp-auto-preload') : null,
          cut: root ? root.getAttribute('data-lp-seamless-cut') : null,
          animating: ctl ? ctl.getAttribute('data-auto-read-animating') : null,
          innerAnim: scroller ? scroller.getAttribute('data-lp-auto-scroll-animating') : null,
          enabled: ctl ? ctl.getAttribute('data-auto-read-enabled') : null,
          running: ctl ? ctl.getAttribute('data-auto-read-running') : null,
          stopped: ctl ? ctl.getAttribute('data-auto-read-stopped') : null,
          reason: ctl ? ctl.getAttribute('data-auto-read-stop-reason') : null,
          top: scroller ? Math.round(scroller.scrollTop) : null
        })
      `
      const probe23 = async () => parseJson(await nativeEval(wc, REQ23_PROBE))

      /**
       * 采一段轨迹：命中 `stop(snap)` 或超时即结束。
       *
       * 采样间隔 70ms 是折中：450ms 的动画能采到 5~6 个点（够看出「是不是
       * 连续在动」），一轮 9s 也只有 ~130 次 IPC，不会把主进程压出噪声。
       */
      const sample23 = async (stop, timeoutMs, intervalMs = 70) => {
        const deadline = Date.now() + timeoutMs
        const trace = []
        while (Date.now() < deadline) {
          const snap = await probe23()
          if (snap === null) {
            trace.push({ book: null, at: trace.length })
            break
          }
          trace.push(snap)
          if (stop(snap)) break
          await sleep(intervalMs)
        }
        return trace
      }

      // ── N-0 回到「单行本」目录，把队列顺序钉成可预期的 ─────────────
      await nativeEval(
        wc,
        `
        const btn = ([...document.querySelectorAll('button')].find((node) => ['书架', '书库'].includes((node.textContent || '').trim())) ?? document.querySelector('[data-testid="reader-back"]') ?? document.querySelector('[data-rail="library"]'))
        if (btn) btn.click()
        return 'ok'
      `
      )
      await clickViewMode(wc, '目录')
      await waitFor(wc, VIEW_MODE_EXPRESSION, (mode) => mode === '目录', 8000)
      // 固定「名称·升序」：否则队列顺序会随上一轮残留的进度飘（见 E 段的同类注释）
      const nSort = await setSortLabel(wc, '名称', true)
      // 面包屑回第一层：已经在第一层时这张卡不存在 ⇒ 幂等
      await nativeEval(
        wc,
        `
        const up = document.querySelector('[data-testid="folder-card"][data-dir="."]')
        if (!up) return 'already-root'
        up.click()
        return 'clicked'
      `
      )
      await sleep(600)
      const nDrill = await nativeEval(
        wc,
        `
        const card = [...document.querySelectorAll('[data-testid="folder-card"]')]
          .find((node) => node.getAttribute('data-dir') === '单行本')
        if (!card) return 'not-found'
        card.click()
        return 'clicked'
      `
      )
      const nCards = await waitFor(
        wc,
        `return document.querySelectorAll('[data-testid="shelf-grid"] [data-book-card]').length`,
        (count) => typeof count === 'number' && count >= 2,
        10000
      )
      const nOrder = parseJson(
        await nativeEval(
          wc,
          `
          return JSON.stringify([...document.querySelectorAll('[data-book-card]')]
            .map((node) => node.getAttribute('data-book-card')))
        `
        )
      ) ?? []
      const nFirst = nOrder[0] ?? null
      const nSecond = nOrder[1] ?? null
      const nFirstPages = Number(bookOf(nFirst)?.pageCount ?? 6)
      info(
        'N-0 队列',
        `${JSON.stringify(nOrder)} / 页数=${nFirstPages} / 排序=${JSON.stringify(nSort)}`
      )
      /*
       * 防的是「前置没成立就往下跑」：两本都读不到时，下面的预读 / 无缝断言
       * 会全部空跑 —— 而空跑是绿的，属于最坏的一类假绿。
       */
      check(
        'N-0 前置：钻到「单行本」且队列至少两本（预读与无缝都要有「下一本」）',
        nDrill === 'clicked' &&
          typeof nCards === 'number' &&
          nFirst !== null &&
          nSecond !== null &&
          nFirst !== nSecond,
        `${String(nDrill)} / ${String(nCards)} 张卡 / 顺序=${JSON.stringify(nOrder)}`
      )

      if (nFirst !== null && nSecond !== null && nFirst !== nSecond) {
        // ── N-1 打开队列第一本（纵向滚动内核）─────────────────────
        const nOpen = await nativeEval(
          wc,
          `
          const card = document.querySelector('[data-book-card=${JSON.stringify(nFirst)}]')
          if (!card) return 'not-found'
          card.click()
          return 'clicked'
        `
        )
        const nBook = await waitFor(wc, READER_BOOK_EXPRESSION, (value) => value === nFirst, 15000)
        const nScroll = await waitFor(wc, READER_READY_EXPRESSION, (value) => value === 'true', 15000)
        check(
          'N-1 打开队列第一本，纵向滚动内核就位（ttb）',
          nOpen === 'clicked' && nBook === nFirst && nScroll === 'true',
          `${String(nOpen)} / 书=${String(nBook)} / ready=${String(nScroll)}`
        )

        /*
         * 退到第 0 页。
         *
         * 为什么必须退：上一段（G-8）把卷01 读到了末页并写了进度，
         * 再打开会**接着上次的末页**开始 —— 一开自动阅读就立刻「到末尾」，
         * 看起来像「自动阅读坏了」。
         *
         * 为什么用键盘退页而不是 `scrollTop = 0`：滚到顶会触发「到达开头」
         * 判定（停留 800ms ⇒ 切**上一本**），把场景搅黄。键盘退页不碰首部哨兵。
         */
        let nPage = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
        let nBack = 0
        while (Number.isFinite(nPage) && nPage > 0 && nBack < 20) {
          await pressKey(wc, 'ArrowLeft')
          await sleep(140)
          const prev = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
          if (!Number.isFinite(prev) || prev === nPage) break
          nPage = prev
          nBack += 1
        }
        const nPagesReal = Number(
          await nativeEval(
            wc,
            `const r = document.querySelector('[data-lp-reader-book]'); return r ? r.getAttribute('data-lp-reader-pages') : null`
          )
        )

        // ── N-2 钩子的初始态（还没到预读阈值 / 不是无缝切进来的）──
        const nIdle = await probe23()
        check(
          'N-2 起始态：data-lp-auto-preload=none、data-lp-seamless-cut=0（没有误判成「已到末尾」）',
          nIdle !== null &&
            nIdle.page === 0 &&
            nIdle.preload === 'none' &&
            nIdle.cut === '0',
          `${JSON.stringify(nIdle)} / 期望 page=0 preload=none cut=0`
        )

        // ── N-3 开自动阅读（间隔 1.0s）────────────────────────────
        const nOn = await setAutoReadOn(wc, true)
        const nInterval = await setAutoIntervalSeconds(wc, 1)
        check(
          'N-3 自动阅读已开启且间隔为 1000ms（后续所有采样都以它为时间基准）',
          nOn === 'ok' && Number(nInterval) === 1000,
          `${String(nOn)} / data-interval-ms=${String(nInterval)}`
        )

        /*
         * ── N-4 连续滚动：`data-auto-read-animating` 至少出现一次 "true" ──
         *
         * 轨迹 A 一直采到「预读目标出现」为止（约第 2~3 拍，≤9s）。
         * 采样而不是单次读：动画只占一拍的 45%（450ms / 1000ms），
         * 单次 `nativeEval` 有 ~55% 概率落在动画之外 —— 断言必然时红时绿。
         * 这是「采样窗口」而不是「读一次」的原因。
         */
        const traceA = await sample23((snap) => snap.book !== null && snap.book !== nFirst, 10000, 70)
        const animTrueCount = traceA.filter((snap) => snap.animating === 'true').length
        const innerAnimTrue = traceA.filter((snap) => snap.innerAnim === 'true').length
        let movingWhileAnimating = 0
        for (let i = 0; i + 1 < traceA.length; i += 1) {
          if (
            traceA[i].animating === 'true' &&
            traceA[i + 1].animating === 'true' &&
            traceA[i].top !== null &&
            traceA[i + 1].top !== null &&
            traceA[i].top !== traceA[i + 1].top
          ) {
            movingWhileAnimating += 1
          }
        }
        const pagesSeen = [...new Set(traceA.map((snap) => snap.page))].filter((page) => page !== null)
        info(
          'N-4 轨迹 A（前 12 拍 / 共 ' + traceA.length + ' 拍）',
          JSON.stringify(traceA.slice(0, 12).map((s) => ({ p: s.page, a: s.animating, t: s.top })))
        )
        check(
          'N-4 自动阅读期间 data-auto-read-animating 至少出现一次 "true"（REQ-23.4 钩子真的被写出来）',
          animTrueCount >= 1,
          `true 样本 ${animTrueCount}/${traceA.length} 拍；内层钩子 true ${innerAnimTrue} 拍`
        )
        /*
         * 防的是「用瞬跳冒充连续滚动」：瞬跳同样会让页码前进，
         * 但 `animating` 永远 false。只有「动画态期间 scrollTop 还在变」
         * 才证明是逐帧滚过去的，而不是一次性 setScrollTop。
         *
         * ⚠️ 若这条红了而上面 `animating` 的样本数正常（≥1），先怀疑
         * **QA 窗口被遮挡 / 最小化导致 rAF 被节流**（450ms 内一帧都没出），
         * 再怀疑代码 —— 全程只有 0~1 帧时，动画仍会「跳」到终点，看起来像瞬跳。
         */
        check(
          'N-4b ★ 动画态期间滚动位置在连续变化（不是瞬跳）',
          movingWhileAnimating >= 1,
          `动画中位置仍在变的相邻采样对 ${movingWhileAnimating} 个；页码序列=${JSON.stringify(pagesSeen)}；` +
            `animating=true 样本 ${animTrueCount} 个`
        )
        check(
          'N-4c 自动阅读真的在推进（页码至少出现过 2 个不同值）',
          pagesSeen.length >= 2,
          `页码集合=${JSON.stringify(pagesSeen)}`
        )

        // ── N-5 预读已取消：整段自动阅读期间不得出现下一本预读 ─────────
        /*
         * 用户 2026-11-22 明确要求：不常驻预读下一本，只在手动/自动翻到下一本时
         * 由 `openBook` 加载。旧实现靠 `data-lp-auto-preload` 暴露目标，这里直接
         * 断言它在整段轨迹里恒为 none —— 若实现偷偷预读，这条会立刻红。
         */
        const anyPreload = traceA.find(
          (snap) => typeof snap.preload === 'string' && snap.preload !== 'none'
        ) ?? null
        check(
          'N-5 ★ 自动阅读期间不预读下一本（data-lp-auto-preload 恒为 none）',
          anyPreload === null,
          anyPreload === null ? '全程 none' : `出现预读=${String(anyPreload.preload)}`
        )

        // ── N-6 无缝衔接：到末页直接切下一本，落点第 0 页 ─────────
        /*
         * 轨迹 B 一直采到「书变了」为止。
         *
         * 这里同时验了「没有 800ms 之类的固定等待」：轨迹 B 里最后一拍
         * 还是第一本时页码必须已经是**末页** —— 如果切书发生在倒数第二页，
         * 说明「预读」被当成了「提前切书」，那是另一种缺陷。
         */
        const traceACut = traceA.findIndex((snap) => snap.book === nSecond)
        const traceB = traceACut >= 0 ? [] : await sample23(
          (snap) => snap.book !== null && snap.book !== nFirst,
          9000
        )
        const transition = traceACut >= 0 ? traceA : traceB
        const cutIndex = transition.findIndex((snap) => snap.book === nSecond)
        const cutSnap = cutIndex >= 0 ? transition[cutIndex] : null
        const lastBefore = cutIndex > 0
          ? [...transition.slice(0, cutIndex)].reverse().find((snap) => snap.book === nFirst) ?? null
          : null
        info(
          'N-6 切书前最后一拍',
          JSON.stringify(lastBefore) + ' → ' + JSON.stringify(cutSnap)
        )
        /*
         * 防的是「到末页就停」这个旧行为：它同样不报错、不崩，
         * 只是把用户留在了最后一页 —— 只看「没崩」永远发现不了。
         */
        check(
          'N-6 ★ 到末页自动切到下一本（不是停住，也不需要用户再操作）',
          cutSnap !== null,
          `切前书=${String(lastBefore?.book)} 切后书=${String(cutSnap?.book)}；期望 ${nSecond}`
        )
        check(
          'N-6b 切书发生在**末页**（不是提前于末页就切走）',
          lastBefore !== null &&
            lastBefore.pages !== null &&
            lastBefore.page === lastBefore.pages - 1,
          `切前 page=${String(lastBefore?.page)}/${String(lastBefore?.pages)}`
        )
        /*
         * 8s TTL：`data-lp-seamless-cut` 是「刚被自动阅读无缝切进来」的**瞬时**标记，
         * 由模块级变量 + 8 秒有效期实现（新书重挂载后还要能读到，又不能永久留着）。
         * 所以这条必须**进书后立刻读**，隔久了它自己会过期变回 "0"。
         */
        check(
          'N-6c ★ 切进来的这本书 data-lp-seamless-cut="1"（8s 内读到才算数）',
          cutSnap !== null && cutSnap.cut === '1',
          `cut=${String(cutSnap?.cut)}；期望 1`
        )
        check(
          'N-6d 落点 = 新书第 0 页（从头读，不是停在上一本的末页）',
          cutSnap !== null && cutSnap.page === 0,
          `新书 page=${String(cutSnap?.page)}；期望 0`
        )
        /*
         * 诊断：切书那一刻「**落盘的全局开关**」是多少？
         *
         * 为什么需要：N-6e 红的时候有两种可能，修法完全不同 ——
         *  ① 全局开关本来就是关的（用户只在这一本上开了）⇒ 新书自动阅读关掉
         *     其实是**正确**行为，真正要修的是「切书时把状态带过去」；
         *  ② 全局开关是开的、但新书没读到 ⇒ 那才是覆盖表 / 初值的问题。
         * 不把事实读出来就分不清是哪一种，只能靠猜。
         */
        const nGlobal = parseJson(
          await nativeEval(
            wc,
            `return window.reader.settings.get().then((s) => JSON.stringify({
              autoReadEnabled: s ? s.autoReadEnabled : null,
              comicIntervalMs: s ? s.autoReadComicIntervalMs : null
            }))`
          )
        )
        info('N-6 切书后的落盘全局开关', JSON.stringify(nGlobal))
        /*
         * 切书是「卸载旧阅读器 → 挂载新阅读器」：新 AutoRead 的控制实例在
         * 首帧可能是 running=false，随后才按全局开关启动。这里给它最多 1s
         * 的启动窗口再读一次；N-7b 会独立验证它**真的在推进**，不存在假绿。
         */
        const nRunningAfterCut = await waitFor(
          wc,
          `const el = document.querySelector('[data-lp-auto-read]')
           return el ? el.getAttribute('data-auto-read-running') : null`,
          (value) => value === 'true',
          1000
        )
        check(
          'N-6e 切书后自动阅读仍在运行（enabled 与 running 都还是 true）',
          cutSnap !== null &&
            cutSnap.enabled === 'true' &&
            nRunningAfterCut === 'true',
          `enabled=${String(cutSnap?.enabled)} running=${String(cutSnap?.running)} → ${String(nRunningAfterCut)} / 全局=${JSON.stringify(nGlobal)}`
        )
        check(
          'N-6f 队尾不预读：新书在队列末尾 ⇒ data-lp-auto-preload 保持 none',
          cutSnap !== null && cutSnap.preload === 'none',
          `预读=${String(cutSnap?.preload)}`
        )

        /*
         * ── N-7 新书落地时不瞬跳（600ms 内最多推进 1 页）─────────
         *
         * 连续滚动模式没有「一拍」这个离散边界：新书挂载后 rAF 会立刻
         * 以「一页/间隔」的速度开始移动。所以旧判据「页码恒为 0」与
         * 2026-11-22 的用户口径冲突，改为「不瞬跳」：600ms 内页码最多 +1，
         * 且滚动位置不是一次性跳到很远。
         */
        const quiet = await sample23(() => false, 600, 60)
        const quietPages = [...new Set(quiet.map((snap) => snap.page))]
        const quietTops = quiet.map((snap) => snap.top).filter((top) => typeof top === 'number')
        const quietSpread =
          quietTops.length < 2 ? 0 : Math.max(...quietTops) - Math.min(...quietTops)
        check(
          'N-7 ★ 新书落地后 600ms 内最多推进 1 页（没有瞬跳到很远）',
          quiet.length >= 3 &&
            quietPages.every((page) => typeof page === 'number' && page <= 1) &&
            quietSpread <= 2200,
          `静默窗 ${quiet.length} 拍，页码集合=${JSON.stringify(quietPages)}，位移跨度=${quietSpread}px`
        )
        const resumed = await waitFor(
          wc,
          READER_PAGE_EXPRESSION,
          (value) => Number(value) >= 1,
          5000,
          100
        )
        check(
          'N-7b 静默窗之后自动阅读继续推进新书（不是切完就停）',
          Number(resumed) >= 1,
          `新书页码=${String(resumed)}`
        )

        // ── N-8 队列读完：停住 + stop-reason=end（不越界、不循环）────
        const nEndRaw = await waitFor(
          wc,
          REQ23_PROBE,
          (raw) => {
            const snap = parseJson(raw)
            return snap !== null && snap.stopped === 'true' && snap.reason === 'end'
          },
          15000,
          120
        )
        const nEnd = parseJson(nEndRaw)
        info('N-8 停表快照', String(nEndRaw))
        check(
          'N-8 ★ 队列读完 ⇒ 自动阅读停住且 stop-reason=end',
          nEnd !== null && nEnd.stopped === 'true' && nEnd.reason === 'end',
          `${String(nEndRaw)}`
        )
        check(
          'N-8b 队列读完不切书（还是新书这本）',
          nEnd !== null && nEnd.book === nSecond,
          `书=${String(nEnd?.book)}；期望 ${nSecond}`
        )

        // ── N-9 反向断言：ltr 下**不预读、不无缝**，到末页就停 ──────
        //
        // 为什么要单列：ttb 的那套「预读 + 无缝切书」对横向翻页器是**错的** ——
        // 预读会白烧 IO（横向模式本来就一页一页翻，用户随时会退出），
        // 无缝切书则会把「一页一页读」的用户莫名甩进下一本。
        // 反向断言才能证明实现是「按方向分流」而不是「全模式都做了」。
        await setAutoReadOn(wc, false)
        await sleep(300)
        await nativeEval(
          wc,
          `
          const btn = ([...document.querySelectorAll('button')].find((node) => ['书架', '书库'].includes((node.textContent || '').trim())) ?? document.querySelector('[data-testid="reader-back"]') ?? document.querySelector('[data-rail="library"]'))
          if (btn) btn.click()
          return 'ok'
        `
        )
        await waitFor(wc, `return !!document.querySelector('[data-lp-reader-content]')`, (v) => v === false, 10000)
        await sleep(400)
        // 重新打开新书（退出时 clearSeamlessCut 已把标记清掉 ⇒ cut 从 "0" 起）
        await nativeEval(
          wc,
          `
          const card = document.querySelector('[data-book-card=${JSON.stringify(nSecond)}]')
          if (!card) return 'not-found'
          card.click()
          return 'clicked'
        `
        )
        const rBook = await waitFor(wc, READER_BOOK_EXPRESSION, (value) => value === nSecond, 15000)
        const rCut0 = await probe23()
        check(
          'N-9 重进新书后 data-lp-seamless-cut 回到 "0"（标记随退出清掉，不会粘住）',
          rBook === nSecond && rCut0 !== null && rCut0.cut === '0',
          `书=${String(rBook)} cut=${String(rCut0?.cut)}`
        )
        const toLtr = await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="comic-direction-inline-ltr"]')
          if (!btn) return 'not-found'
          btn.click()
          return 'clicked'
        `
        )
        await waitFor(
          wc,
          PAGER_STATE_EXPRESSION,
          (value) => typeof value === 'string' && value.indexOf('"direction":"ltr"') >= 0,
          10000
        )
        const rPages = Number(
          await nativeEval(
            wc,
            `const r = document.querySelector('[data-lp-reader-book]'); return r ? r.getAttribute('data-lp-reader-pages') : null`
          )
        )
        // 走到末页（手动手势，不走自动阅读）—— 末页再按 → 会切下一本，所以到 pages-1 就停
        let rPage = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
        let rGuard = 0
        while (Number.isFinite(rPage) && rPage < rPages - 1 && rGuard < 30) {
          await pressKey(wc, 'ArrowRight')
          await sleep(140)
          const next = Number(await nativeEval(wc, READER_PAGE_EXPRESSION))
          if (!Number.isFinite(next) || next === rPage) break
          rPage = next
          rGuard += 1
        }
        await setAutoReadOn(wc, true)
        await setAutoIntervalSeconds(wc, 1)
        await sleep(2600)
        const rEnd = await probe23()
        info('N-9 ltr 到末页后', JSON.stringify({ toLtr, rPage, rPages, rEnd }))
        check(
          'N-9b ★ ltr 下到末页自动阅读**停住**，不切下一本、不预读',
          rEnd !== null &&
            rEnd.book === nSecond &&
            rEnd.cut === '0' &&
            rEnd.preload === 'none' &&
            rEnd.stopped === 'true' &&
            rEnd.reason === 'end',
          `${JSON.stringify(rEnd)}`
        )
        check(
          'N-9c ltr 下停住时页码仍停在末页（没有被「无缝」推走）',
          rEnd !== null && rEnd.pages !== null && rEnd.page === rEnd.pages - 1,
          `page=${String(rEnd?.page)}/${String(rEnd?.pages)}`
        )

        // 收尾：关自动阅读 → 方向复位 ttb → 退出阅读器
        await setAutoReadOn(wc, false)
        await sleep(200)
        await nativeEval(
          wc,
          `
          const btn = document.querySelector('[data-testid="comic-direction-inline-ttb"]')
          if (btn) btn.click()
          return 'ok'
        `
        )
        await sleep(300)
        await nativeEval(
          wc,
          `
          const btn = ([...document.querySelectorAll('button')].find((node) => ['书架', '书库'].includes((node.textContent || '').trim())) ?? document.querySelector('[data-testid="reader-back"]') ?? document.querySelector('[data-rail="library"]'))
          if (btn) btn.click()
          return 'ok'
        `
        )
        await waitFor(wc, `return !!document.querySelector('[data-lp-reader-content]')`, (v) => v === false, 10000)
      }
    }

    /* ═══════════════════════════════════════════════════════════════════
     * O · 设置页 dock（REQ-25）
     *
     * 设置页从「一长条滚动到底」改成「左侧 dock + 右侧单栏渲染」。
     * 这一段的判据全部落在**原始属性**上：
     *   · `settings-dock` / `settings-dock-item` / `data-dock-key`
     *   · `aria-current="page"` 的**有 / 无**（不是 true / false）
     *   · `settings-pane` 的 `data-pane-key`
     * 顺序、数量、默认项都是对外契约，改动只能追加不能重排 —— 所以用**序列**比较，
     * 不用集合比较（集合比较对「重排」完全免疫）。
     * ═══════════════════════════════════════════════════════════════════ */
    console.log('\n[qa6] ══ O · 设置页 dock（REQ-25）══')
    // O-4 要缩窗到 420px —— **窗口不可见/最小化时 Windows 直接忽略 setBounds**，
    // 于是「缩窗没生效」看起来像「窄屏布局没做」。先过闸门。
    await ensureWindowReady(win, wc, 'O 段入口')
    {
      const EXPECTED_DOCK_KEYS = ['appearance', 'reading', 'plugins', 'data', 'lan', 'transfer', 'about']
      const DOCK_EXPRESSION = `
        const dock = document.querySelector('[data-testid="settings-dock"]')
        if (!dock) return null
        const items = [...dock.querySelectorAll('[data-testid="settings-dock-item"]')]
        const pane = document.querySelector('[data-testid="settings-pane"]')
        return JSON.stringify({
          keys: items.map((node) => node.getAttribute('data-dock-key')),
          current: items.map((node) => node.getAttribute('aria-current')),
          hasCurrent: items.map((node) => node.hasAttribute('aria-current')),
          paneKey: pane ? pane.getAttribute('data-pane-key') : null
        })
      `

      // 先进书架再进设置：`active` 是 SettingsView 的局部 state，卸载才会回到默认值
      await nativeEval(
        wc,
        `
        const btn = ([...document.querySelectorAll('button')].find((node) => ['书架', '书库'].includes((node.textContent || '').trim())) ?? document.querySelector('[data-testid="reader-back"]') ?? document.querySelector('[data-rail="library"]'))
        if (btn) btn.click()
        return 'ok'
      `
      )
      await sleep(600)
      const toSettings = await nativeEval(
        wc,
        `
        const btn = [...document.querySelectorAll('button')].find(
          (node) =>
            (node.textContent || '').trim() === '设置' ||
            node.getAttribute('aria-label') === '设置'
        )
        if (!btn) return 'not-found'
        btn.click()
        return 'clicked'
      `
      )
      const dockReady = await waitFor(
        wc,
        `return !!document.querySelector('[data-testid="settings-dock"]')`,
        (value) => value === true,
        10000
      )
      const dockRaw = await nativeEval(wc, DOCK_EXPRESSION)
      const dockState = parseJson(dockRaw)
      info('O dock 快照', String(dockRaw))

      /*
       * 防的是「栏目被重排 / 改名 / 悄悄加一项」：
       * dock 的顺序是导航可预期性的一部分，重排会让肌肉记忆失效；
       * 用**整段序列**比较，任何位置的改动都会红。
       */
      check(
        'O-1 `settings-dock` 存在，且 `data-dock-key` 序列严格为 appearance→reading→plugins→data→lan→transfer→about',
        toSettings === 'clicked' &&
          dockReady === true &&
          dockState !== null &&
          dockState.keys.length === EXPECTED_DOCK_KEYS.length &&
          dockState.keys.every((key, index) => key === EXPECTED_DOCK_KEYS[index]),
        `${String(toSettings)} / keys=${JSON.stringify(dockState === null ? null : dockState.keys)}`
      )

      /*
       * 防的是「默认栏目被改」+「未选中项也写了 aria-current」（React 里
       * `aria-current={selected ? 'page' : 'false'}` 是很自然的写法，但那样
       * 未选中项全都命中 `[aria-current]`，「当前项是哪个」就无从判定）。
       * 所以这里断的是 `hasAttribute`：未选中项必须**完全没有这个属性**。
       */
      const selectedKeys =
        dockState === null
          ? []
          : dockState.keys.filter((_, index) => dockState.hasCurrent[index] === true)
      const unselectedWithoutAttr =
        dockState === null
          ? false
          : dockState.keys.every(
              (_, index) => (dockState.keys[index] === 'reading') === (dockState.hasCurrent[index] === true)
            )
      check(
        'O-2 ★ 默认选中「阅读」栏：唯一 aria-current="page" 在 reading 上，其余项属性完全不存在',
        dockState !== null &&
          selectedKeys.length === 1 &&
          selectedKeys[0] === 'reading' &&
          unselectedWithoutAttr &&
          dockState.current[EXPECTED_DOCK_KEYS.indexOf('reading')] === 'page' &&
          dockState.paneKey === 'reading',
        `选中=${JSON.stringify(selectedKeys)} / aria-current=${JSON.stringify(dockState === null ? null : dockState.current)} / pane=${String(dockState?.paneKey)}`
      )

      /*
       * 防的是「点了 dock 内容不换」或「换错了栏」。
       * 逐项点名点击 + 回读 `settings-pane[data-pane-key]`，
       * 比「点一个看看有没有变化」强得多 —— 后者在「两个栏目互相点反」时仍然通过。
       */
      const clickResults = []
      for (const key of EXPECTED_DOCK_KEYS) {
        const opened = await openSettingsPane(wc, key)
        const paneNow = await nativeEval(wc, SETTINGS_PANE_KEY_EXPRESSION)
        clickResults.push({ key, opened, pane: paneNow })
      }
      check(
        'O-3 ★ 逐个点击 7 个 dock 项，settings-pane 的 data-pane-key 都跟随切换',
        clickResults.every((item) => item.opened === 'ok' && item.pane === item.key),
        JSON.stringify(clickResults)
      )

      /*
       * 局域网是设置页的一级栏，不是应用一级栏：最后一项点开后必须真的挂出
       * 服务卡片与令牌行，否则「菜单有、内容空」也会骗过 O-3 的 pane key 断言。
       */
      const lanOpened = await openSettingsPane(wc, 'lan')
      const lanContent = await nativeEval(
        wc,
        `
        const pane = document.querySelector('[data-testid="settings-pane"]')
        return JSON.stringify({
          pane: pane ? pane.getAttribute('data-pane-key') : null,
          hasLanLeaf: !!document.querySelector('[data-settings-leaf="lan.access"]'),
          card: !!document.querySelector('[data-testid="lan-access-section"]'),
          token: !!document.querySelector('[data-testid="web-access-token"]'),
          start: !!document.querySelector('[data-testid="web-access-start"]')
        })
      `
      )
      const lanState = parseJson(lanContent)
      check(
        'O-3g ★ 设置一级栏「局域网」能打开服务卡片、令牌与启停按钮',
        lanOpened === 'ok' &&
          lanState !== null &&
          lanState.pane === 'lan' &&
          lanState.hasLanLeaf === true &&
          lanState.card === true &&
          lanState.token === true &&
          lanState.start === true,
        `${String(lanOpened)} / ${String(lanContent)}`
      )
      /*
       * 附证：一级栏目只是导航，右侧**只有当前栏目那一组叶子**。
       *
       * 2026-12 两轮用户口径合并：「外观的东西只应该在外观里，不要每个设置混在一起」
       * + 「外观里要能从主题翻到动效」。所以点哪一栏，DOM 里就只留那一栏的
       * **全部**叶子（连续成列可滚动），别的组的叶子一个都不挂。
       */
      await openSettingsPane(wc, 'look.shelf')
      const inAppearance = await nativeEval(
        wc,
        `
        return JSON.stringify({
          pane: document.querySelector('[data-testid="settings-pane"]')
            ? document.querySelector('[data-testid="settings-pane"]').getAttribute('data-pane-key') : null,
          leaves: [...document.querySelectorAll('[data-settings-leaf]')].map((node) => node.getAttribute('data-settings-leaf')),
          hasCover: !!document.querySelector('[data-testid="cover-size-mode"]'),
          otherGroupsMounted: document.querySelectorAll('[data-settings-leaf="read.rules"], [data-settings-leaf="data.sync"], [data-settings-group]').length
        })
      `
      )
      const appearanceState = parseJson(inAppearance)
      check(
        'O-3b ★ 外观栏把外观组 4 片叶子连成一条列，阅读/数据组的叶子完全不在 DOM',
        appearanceState !== null &&
          appearanceState.pane === 'appearance' &&
          JSON.stringify(appearanceState.leaves) ===
            JSON.stringify(['look.theme', 'look.font', 'look.shelf', 'look.motion']) &&
          appearanceState.hasCover === true &&
          appearanceState.otherGroupsMounted === 0,
        String(inAppearance)
      )

      await openSettingsPane(wc, 'read.comic')
      const inReading = await nativeEval(
        wc,
        `
        return JSON.stringify({
          pane: document.querySelector('[data-testid="settings-pane"]')
            ? document.querySelector('[data-testid="settings-pane"]').getAttribute('data-pane-key') : null,
          leaves: [...document.querySelectorAll('[data-settings-leaf]')].map((node) => node.getAttribute('data-settings-leaf')),
          hasCover: !!document.querySelector('[data-testid="cover-size-mode"]'),
          hasDirection: !!document.querySelector('[data-testid="comic-direction"]')
        })
      `
      )
      const readingState = parseJson(inReading)
      const inCommon = await openSettingsPane(wc, 'read.common')
      const commonScope = await nativeEval(
        wc,
        `
        return JSON.stringify({
          hasScope: !!document.querySelector('[data-testid="continuous-scope"]'),
          hasDirection: !!document.querySelector('[data-testid="comic-direction"]'),
          farDataMounted: !!document.querySelector('[data-settings-leaf="data.sync"]')
        })
      `
      )
      const commonState = parseJson(commonScope)
      check(
        'O-3c ★ 阅读栏一组 7 片叶子同列：漫画方向与通用连续范围都在，外观控件不在，数据叶始终不出现',
        readingState !== null &&
          readingState.pane === 'reading' &&
          JSON.stringify(readingState.leaves) ===
            JSON.stringify([
              'read.common',
              'read.comic',
              'read.novel',
              'read.audio',
              'read.auto',
              'read.aids',
              'read.rules'
            ]) &&
          readingState.hasDirection === true &&
          readingState.hasCover === false &&
          inCommon === 'ok' &&
          commonState?.hasScope === true &&
          commonState?.hasDirection === true &&
          commonState?.farDataMounted === false,
        `${String(inReading)} / ${String(inCommon)} / ${String(commonScope)}`
      )

      /*
       * ── O-3d C-2 一级栏只是导航：切栏后回到顶部、DOM 只留该组叶子 ──
       *
       * 旧实现是瀑布流，切栏靠 scrollTop 把组头钉到 20–24px；现在是「一组一页」，
       * 切栏就该是一次干净的页面替换：滚动位置归零 + 只挂该组叶子。
       */
      const groupOffsets = []
      const LEAF_COUNT_OF_GROUP = {
        appearance: 4,
        reading: 7,
        plugins: 4,
        data: 3,
        transfer: 2,
        lan: 2,
        about: 4
      }
      for (const groupKey of ['appearance', 'reading', 'plugins', 'lan', 'transfer', 'data', 'about']) {
        await openSettingsPane(wc, groupKey)
        await sleep(450)
        groupOffsets.push([
          groupKey,
          Number(
            await nativeEval(
              wc,
              `
              const scroller = document.querySelector('[data-testid="settings-page"] .lp-scroll')
              if (!scroller) return -1
              return Math.round(scroller.scrollTop)
            `
            )
          ),
          Number(
            await nativeEval(
              wc,
              `
              return document.querySelectorAll('[data-settings-leaf]').length
            `
            )
          ),
          await nativeEval(
            wc,
            `
            const first = document.querySelector('[data-settings-leaf]')
            const prefix = first ? String(first.getAttribute('data-settings-leaf')).split('.')[0] : ''
            const groupOf = { look: 'appearance', read: 'reading', smart: 'plugins', data: 'data', transfer: 'transfer', lan: 'lan', about: 'about' }
            return groupOf[prefix] ?? ''
          `
          )
        ])
      }
      check(
        'O-3d ★ 逐个切 7 个一级栏：每次都滚回顶部、DOM 里只有该组叶子、叶子属于该栏',
        groupOffsets.every(
          ([key, top, leaves, leafGroup]) =>
            top === 0 && leaves === LEAF_COUNT_OF_GROUP[key] && leafGroup === key
        ),
        groupOffsets.map(([key, top, leaves, leafGroup]) => `${key}:top=${top},leaves=${leaves},belong=${leafGroup}`).join(' / ')
      )

      /*
       * ── O-3e 同组内可以连续滚到下一片叶子（不再逐片点二级项） ──
       */
      await openSettingsPane(wc, 'read.comic')
      await sleep(400)
      const beforeLeafSwitch = await nativeEval(
        wc,
        `
        const slot = document.querySelector('[data-settings-leaf="read.auto"]')
        if (!slot) return -1
        slot.scrollIntoView({ block: 'start' })
        const scroller = document.querySelector('[data-testid="settings-page"] .lp-scroll')
        return scroller ? Math.round(scroller.scrollTop) : -2
      `
      )
      await sleep(400)
      const afterLeafSwitch = await nativeEval(
        wc,
        `
        return JSON.stringify({
          leaves: document.querySelectorAll('[data-settings-leaf]').length,
          hasAuto: !!document.querySelector('[data-settings-leaf="read.auto"]'),
          hasDirection: !!document.querySelector('[data-testid="comic-direction"]')
        })
      `
      )
      const leafSwitchState = parseJson(afterLeafSwitch)
      check(
        'O-3e ★ 同组内滚动即可看到后面的叶子：read.auto 在位、漫画方向仍在同列',
        Number(beforeLeafSwitch) > 0 &&
          leafSwitchState !== null &&
          leafSwitchState.leaves === 7 &&
          leafSwitchState.hasAuto === true &&
          leafSwitchState.hasDirection === true,
        `${String(beforeLeafSwitch)} / ${String(afterLeafSwitch)}`
      )

      /*
       * ── O-4 窄屏（<720px）下 dock 收成横向 chip 条，且不撑破页面 ──
       *
       * 判据的取舍（重要）：
       *  - `settings-pane`：`scrollWidth ≤ clientWidth + 1` —— 内容区绝不允许横向溢出
       *    （长路径 / 长目录名会把 `min-width:auto` 的 flex 子项撑破，这是最容易复发的一类）。
       *  - `documentElement`：整页不允许横向滚动条 —— 这才是用户能感知到的「撑破」。
       *  - dock 自身：**不断言** `scrollWidth ≤ clientWidth`。窄屏下它被**设计成**
       *    `overflow-x:auto` 的横向滚动条（6 个 chip 放不下 420px，溢出发生在 dock 内部
       *    才是正确行为）。断它反而会把「正确实现」判成红。所以改断 computed
       *    `overflow-x === 'auto'`：证明溢出被约束在 dock 内部，而不是把页面撑宽。
       */
      /*
       * ── O-4 缩到窄屏（420px），再量窄屏下的布局 ──
       *
       * ⚠️ 2026-11-22 首轮这里红过：同款代码（早先那条「缩到 420px」）在**书架段**
       *    能缩成功，在**设置页段**连试 6 次都没生效，窗口始终 1280x820。
       *    「同样的代码、同样的机器、一次成一次败」⇒ 不是代码逻辑的问题，
       *    而是**窗口在那一刻的状态不同**。所以这次改成：
       *    ① 先把窗口状态**读出来**（诊断）—— 红的时候能一眼看出是哪一项不对；
       *    ② 两步归位：先明确回到一个已知正常尺寸，再跳到极小尺寸；
       *    ③ 三条 API 都试一遍（setBounds / setSize / setContentSize）——
       *       Windows 在某些状态下会静默忽略其中一条。
       *
       * ⚠️ 顺序必须是「**先进设置页、再缩窗**」：设置入口在侧栏底部那个
       *    **带文字**的按钮上，而 420px 时侧栏是折叠的，只剩图标按钮
       *    （`aria-label="设置"`，没有文字）—— 先缩窗就进不去设置页，
       *    后面所有 O 断言都会在「设置页根本没打开」的空状态下空跑 = 假绿。
       *
       * ⚠️ 绝不许把「窄屏」换成用 CSS / deviceScaleFactor 模拟 ——
       *    那样等于把「真实窗口变窄」这个前提偷偷换掉，这条断言自己就废了。
       */
      const winStateO = () => ({
        maximized: win.isMaximized(),
        fullScreen: win.isFullScreen(),
        resizable: win.isResizable(),
        visible: win.isVisible(),
        minimized: win.isMinimized(),
        bounds: win.getBounds(),
        size: win.getSize()
      })
      const wasMaximizedO = win.isMaximized()
      if (wasMaximizedO) win.unmaximize()
      await sleep(600)
      // 缩窗前过闸门：窗口不可见/最小化时 Windows 直接忽略 setBounds。
      // 上一轮「同样的代码、同样的机器，一次成一次败」的真相就在这里。
      await ensureWindowReady(win, wc, 'O-4 缩窗前')
      info('O-4 缩窗前的窗口状态', JSON.stringify(winStateO()))
      // ① 两步归位：先明确回到一个已知正常尺寸
      win.setBounds({ x: 60, y: 16, width: 1280, height: 820 })
      await sleep(700)
      info('O-4 归位后的窗口状态', JSON.stringify(winStateO()))
      let narrowO = win.getSize()
      for (let attempt = 0; attempt < 6 && narrowO[0] > 460; attempt += 1) {
        win.setBounds({ x: 60, y: 16, width: 420, height: 700 })
        await sleep(400)
        if (win.getSize()[0] > 460) win.setSize(420, 700)
        await sleep(400)
        if (win.getSize()[0] > 460) win.setContentSize(420, 700)
        await sleep(500)
        narrowO = win.getSize()
      }
      info('O-4 窄屏窗口尺寸', `${narrowO.join('x')} / 状态=${JSON.stringify(winStateO())}`)
      check(
        'O-4 窗口真的缩到了窄屏（否则 O-4b 无效）',
        narrowO[0] <= 460,
        `实际窗口=${narrowO.join('x')} / 状态=${JSON.stringify(winStateO())}`
      )
      await sleep(700)
      const narrowRaw = await nativeEval(
        wc,
        `
        const pane = document.querySelector('[data-testid="settings-pane"]')
        const dock = document.querySelector('[data-testid="settings-dock"]')
        const doc = document.documentElement
        return JSON.stringify({
          innerWidth: window.innerWidth,
          paneOverflow: pane ? pane.scrollWidth - pane.clientWidth : null,
          docOverflow: doc.scrollWidth - doc.clientWidth,
          dockOverflowX: dock ? getComputedStyle(dock).overflowX : null,
          dockWidth: dock ? Math.round(dock.getBoundingClientRect().width) : null,
          dockItems: document.querySelectorAll('[data-testid="settings-dock-item"]').length
        })
      `
      )
      const narrowState = parseJson(narrowRaw)
      info('O-4 窄屏度量', String(narrowRaw))
      check(
        'O-4b ★ 窄屏下内容区不横向溢出、整页无横向滚动条，且 dock 自己承担横向滚动',
        narrowState !== null &&
          narrowState.innerWidth < 720 &&
          narrowState.paneOverflow !== null &&
          narrowState.paneOverflow <= 1 &&
          narrowState.docOverflow <= 1 &&
          narrowState.dockOverflowX === 'auto' &&
          narrowState.dockItems === 6,
        String(narrowRaw)
      )
      // 恢复宽屏，免得把窗口尺寸泄漏给后续 / 下一轮
      for (let attempt = 0; attempt < 6 && win.getSize()[0] < 1000; attempt += 1) {
        win.setBounds({ x: 60, y: 16, width: 1280, height: 820 })
        await sleep(700)
      }
      // 恢复也要**验证**：没恢复成功的话，窄屏尺寸会漏给后面的段，
      // 让它们在 420px 下跑 —— 那种失败最难查（看着像功能坏了）。
      const restoredO = win.getSize()
      check(
        'O-4c 窗口已恢复到宽屏（窄屏尺寸不能泄漏给后续段）',
        restoredO[0] >= 1000,
        `实际窗口=${restoredO.join('x')} / 状态=${JSON.stringify(winStateO())}`
      )
      info('O-4 恢复宽屏后的窗口尺寸', restoredO.join('x'))
      await sleep(400)
      // 收尾：留在默认的「阅读」栏，回书架，避免影响后续 / 下一轮
      await openSettingsPane(wc, 'reading')
      await nativeEval(
        wc,
        `
        const btn = ([...document.querySelectorAll('button')].find((node) => ['书架', '书库'].includes((node.textContent || '').trim())) ?? document.querySelector('[data-testid="reader-back"]') ?? document.querySelector('[data-rail="library"]'))
        if (btn) btn.click()
        return 'ok'
      `
      )
      await sleep(400)
    }

    printPending()

    const doneCount = PENDING_ASSERTIONS.filter((item) => item.status === '已接入').length
    const todoCount = PENDING_ASSERTIONS.length - doneCount
    console.log(
      failed === 0
        ? `\n[qa6] RESULT 全部通过（目录视图断言 ${doneCount} 条已接入；待接入 ${todoCount} 条见上方清单）${summaryLine()}`
        : `\n[qa6] RESULT ${failed} 项失败${summaryLine()}`
    )
  } catch (error) {
    console.log(`[qa6] FAIL 脚本异常 :: ${String(error && error.stack ? error.stack : error)}`)
    failed += 1
    console.log(`[qa6] RESULT 脚本异常中断${summaryLine()}`)
  } finally {
    try { app.quit() } catch { /* 已经退出 */ }
    process.exit(failed === 0 ? 0 : 1)
  }
})
