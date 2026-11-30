/**
 * 主进程入口：应用生命周期、窗口、lpcover 协议、依赖装配。
 *
 * 顺序很关键：registerSchemesAsPrivileged 必须在 app ready 之前执行，
 * 否则 lpcover:// 会被当成普通未知协议，<img src> 直接失败。
 */

import { app, BrowserWindow, Menu, nativeImage, net, protocol, screen, shell } from 'electron'
import * as fs from 'node:fs'

/*
 * 应用名必须在任何 `app.getPath('userData')` 之前定死。
 *
 * 标准构建靠 electron-builder 写进 exe 的 PE 资源提供 productName；而「兼容构建」
 * 为了保持与官方 electron.exe 字节一致，跳过了 PE 资源编辑。不显式 setName 的话，
 * 兼容构建的 userData 会退到 package.json 的 `name`（`@lumenprism/desktop`，
 * 带斜杠），窗口状态和缓存目录会跑到一个意料之外的路径。
 */
app.setName('Lumenprism')
import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
  FileSystemProvider,
  RemoteMountConfig,
  RemoteProbeResult,
  ScanProgress,
  SourceRecord
} from '@reader/core'
import { parseRemoteAddress, remoteDisplayName } from '@reader/core'
import { IPC } from '../shared/ipc'
import { detectLocaleFrom, t } from '../shared/i18n'
import { createLocalProvider } from './providers/localProvider'
import { LibraryStore, sourceIdFor } from './store/libraryStore'
import { SettingsStore } from './store/settingsStore'
import { resolveCacheRoot } from './store/cacheRoot'
import { CredentialStore, type RemoteCredential } from './store/credentialStore'
import { createRemoteProvider } from './providers/remoteFactory'
import { pointerTargetFor, resolveDataRoot, writeRootPointer } from './store/dataRoot'
import { Scanner, staleSources } from './library/scanner'
import { ReaderService } from './library/readerService'
import { NovelService } from './library/novelService'
import { CoverService } from './covers/coverService'
import { createImageTranscoder } from './covers/imageTranscoder'
import { RemotePageCache } from './covers/remotePageCache'
import { FileOpsService } from './library/fileOps'
import { registerIpcHandlers } from './ipc'
import { BookImporter } from './library/importer'
import { RuntimeLog } from './store/runtimeLog'
import { PluginManager } from './plugins/manager'
import { createPluginApi } from './plugins/apiBridge'
import { PLUGIN_SCHEME, registerPluginProtocol } from './plugins/protocol'
import { registerPluginIpc } from './plugins/ipc'

/** 无边框窗口最大化状态。shared/ipc.ts 是只读契约，这里用带前缀的私有通道。 */
const WINDOW_MAXIMIZED_CHANNEL = 'lp:window-maximized'
/** 与 preload 约定的私有通道：全屏状态变化（F11 / 系统手势 / 渲染层按 F 都会触发） */
const WINDOW_FULLSCREEN_CHANNEL = 'lp:window-fullscreen'
const COVER_SCHEME = 'lpcover'
const COVER_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'jxl'] as const

const isDev = !app.isPackaged

let mainWindow: BrowserWindow | null = null

interface WindowState {
  width: number
  height: number
  x?: number
  y?: number
  maximized?: boolean
}

const DEFAULT_WINDOW_STATE: WindowState = { width: 1320, height: 880 }

/**
 * 最小窗口尺寸。
 *
 * 1080 是桌面应用的舒适下限，但用户明确要求「缩小到手机可以用的程度」——
 * 侧栏可折叠 + 响应式布局之后，420px 宽度下依然能正常看书架与阅读。
 * 再窄就没法用了：卡片本身 150px 宽，两列就放不下了。
 */
const MIN_WINDOW_WIDTH = 420
const MIN_WINDOW_HEIGHT = 560

// ── 协议注册（必须在 ready 之前）────────────────────────────────────────

protocol.registerSchemesAsPrivileged([
  {
    scheme: COVER_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: false,
    },
  },
  {
    // 插件资源协议（图标 / 处理后的页面图）。privileges 与 lpcover 完全一致：
    // 两者都是"本地文件 → <img src>"的只读通道，没有理由给插件协议更宽的权力。
    scheme: PLUGIN_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: false,
    },
  },
])

// ── 窗口状态记忆 ────────────────────────────────────────────────────────

function windowStatePath(): string {
  return path.join(app.getPath('userData'), 'window-state.json')
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function loadWindowState(): WindowState {
  try {
    const raw = fs.readFileSync(windowStatePath(), 'utf8')
    const parsed = JSON.parse(raw) as Partial<WindowState>
    const width = isFiniteNumber(parsed.width) ? Math.max(MIN_WINDOW_WIDTH, Math.round(parsed.width)) : 1320
    const height = isFiniteNumber(parsed.height) ? Math.max(MIN_WINDOW_HEIGHT, Math.round(parsed.height)) : 880
    const state: WindowState = { width, height, maximized: parsed.maximized === true }
    if (isFiniteNumber(parsed.x) && isFiniteNumber(parsed.y)) {
      state.x = Math.round(parsed.x)
      state.y = Math.round(parsed.y)
    }
    return state
  } catch {
    return { ...DEFAULT_WINDOW_STATE }
  }
}

function saveWindowState(state: WindowState): void {
  try {
    fs.mkdirSync(path.dirname(windowStatePath()), { recursive: true })
    fs.writeFileSync(windowStatePath(), JSON.stringify(state), 'utf8')
  } catch (error) {
    console.error('[window] 保存窗口状态失败：', error)
  }
}

/** 上次的位置可能来自已拔掉的显示器，落到不可见区域时丢弃坐标。 */
function isVisibleOnSomeDisplay(state: WindowState): boolean {
  if (state.x === undefined || state.y === undefined) return false
  const padding = 80
  for (const display of screen.getAllDisplays()) {
    const area = display.workArea
    if (
      state.x + padding < area.x + area.width &&
      state.x + state.width - padding > area.x &&
      state.y + padding < area.y + area.height &&
      state.y + state.height - padding > area.y
    ) {
      return true
    }
  }
  return false
}

// ── 封面协议 ────────────────────────────────────────────────────────────

/**
 * 在一个目录里找 `<bookId>.<ext>`。
 *
 * 本地封面与远程源的第一页缓存用同一套命名规则，所以查法一样，
 * 只是目录不同。
 */
async function findCoverFile(dir: string, bookId: string): Promise<string | null> {
  for (const extension of COVER_EXTENSIONS) {
    const candidate = path.join(dir, `${bookId}.${extension}`)
    try {
      const stats = await fsp.stat(candidate)
      if (stats.isFile()) return candidate
    } catch {
      // 继续试下一个扩展名
    }
  }
  return null
}

/**
 * 生成封面显示档（第二层缓存）。
 *
 * 背景：扫描抽出的封面已经是 400px JPEG，但书架一次铺几百张时，**解码后的位图**
 * 才是内存大头。切网格/列表会整批重挂载 → 每张图重新解码 → 用户看到「切换卡」。
 *
 * 这里按 URL query（`w` 显示宽度、`kb` 单张体积上限）压一档，落盘到
 * `<coversDir>/.display/<id>_<w>_<kb>.jpg`。第一次编码，之后直接读文件。
 * 所有参数都夹在安全区间，id 也走同一套字符白名单，不引入新的路径穿越面。
 */
async function displayCoverFile(
  coversDir: string,
  sourceFile: string,
  bookId: string,
  width: number,
  maxKb: number
): Promise<string | null> {
  const dir = path.join(coversDir, '.display')
  const target = path.join(dir, `${bookId}_${width}_${maxKb}.jpg`)
  try {
    const stat = await fsp.stat(target)
    if (stat.isFile() && stat.size > 0) return target
  } catch {
    // 没缓存，继续生成
  }
  const image = nativeImage.createFromPath(sourceFile)
  if (image.isEmpty()) return null
  const resized =
    image.getSize().width > width ? image.resize({ width, quality: 'good' }) : image
  const budget = maxKb * 1024
  for (const quality of [88, 78, 68, 58, 48, 38]) {
    const bytes = resized.toJPEG(quality)
    if (bytes.length === 0) continue
    if (bytes.length <= budget || quality === 38) {
      try {
        await fsp.mkdir(dir, { recursive: true })
        // 写临时文件再 rename：两个窗口同时请求同一张时不会读到半个文件
        const temp = `${target}.${process.pid}.${Date.now()}.tmp`
        await fsp.writeFile(temp, bytes)
        await fsp.rename(temp, target)
      } catch (error) {
        console.error('[cover] 写入显示档失败：', error)
        return sourceFile
      }
      return target
    }
  }
  return sourceFile
}

/**
 * 注册 lpcover:// 协议。
 *
 * 两个来源目录：
 *  - coversDir：本地源的封面缩略图
 *  - remoteDir：远程源扫描时缓存下来的第一页
 *
 * 查找顺序：先本地后远程。两者文件名规则一致，命中哪个都行。
 *
 * `?w=<px>&kb=<KB>` 走上面的显示档；不带参数则维持旧行为（原封面直出）。
 */
function registerCoverProtocol(coversDir: string, remoteDir: string): void {
  protocol.handle(COVER_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      if (url.hostname !== 'cover') return new Response('Not Found', { status: 404 })

      const rawBookId = url.pathname.replace(/^\/+/, '')
      let bookId: string
      try {
        bookId = decodeURIComponent(rawBookId)
      } catch {
        return new Response('Bad Request', { status: 400 })
      }
      // 只允许安全字符：彻底堵死 ../ 目录穿越
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(bookId)) return new Response('Bad Request', { status: 400 })

      // 自定义封面 `<id>.custom.<ext>` 优先于原封面；找不到再回落到本地 / 远程缓存
      let file =
        (await findCoverFile(coversDir, `${bookId}.custom`)) ??
        (await findCoverFile(coversDir, bookId)) ??
        (await findCoverFile(remoteDir, bookId))
      if (file === null) return new Response('Not Found', { status: 404 })

      const rawWidth = Number.parseInt(url.searchParams.get('w') ?? '', 10)
      const rawKb = Number.parseInt(url.searchParams.get('kb') ?? '', 10)
      if (Number.isFinite(rawWidth) && Number.isFinite(rawKb)) {
        const width = Math.min(480, Math.max(160, rawWidth))
        const maxKb = Math.min(300, Math.max(30, rawKb))
        const display = await displayCoverFile(coversDir, file, bookId, width, maxKb)
        if (display !== null) file = display
      }
      return await net.fetch(pathToFileURL(file).toString())
    } catch (error) {
      console.error('[cover] 读取封面失败：', error)
      return new Response('Not Found', { status: 404 })
    }
  })
}

// ── 内置插件播种 ────────────────────────────────────────────────────────

/**
 * 内置插件源目录：打包后在 `resources/plugins`，开发态在 `apps/desktop/resources/plugins`。
 *
 * 为什么放在 asar 外（electron-builder 的 extraResources）：插件运行时要**读源文件**
 * （`.cjs` 由 vm 直接编译），缓存还要写到数据目录；asar 里的文件对 fs 读是只读且路径特殊，
 * 与其让 vm 去啃 `app.asar/...` 这种路径，不如把整个插件目录摊在 resources 下。
 */
function builtinPluginsDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'plugins')
    : path.join(app.getAppPath(), 'resources', 'plugins')
}

/**
 * 把内置插件播种到数据目录。
 *
 * 只补不改：目标目录已存在就整目录跳过 —— 用户可能改过插件源码或已有规则缓存，
 * 每次启动覆盖会让「改了不生效」变成玄学。
 *
 * 同步执行且吞掉所有异常：插件播种失败最多是"插件没了"，绝不该让应用起不来。
 */
function seedBuiltinPlugins(pluginsRoot: string): void {
  const source = builtinPluginsDir()
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(source, { withFileTypes: true })
  } catch {
    // 打包漏了 resources/plugins 或开发态还没建目录：没有内置插件，正常情况
    return
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const target = path.join(pluginsRoot, entry.name)
    if (fs.existsSync(target)) continue
    try {
      fs.cpSync(path.join(source, entry.name), target, { recursive: true })
      console.info(`[plugin] 已播种内置插件 ${entry.name}`)
    } catch (error) {
      console.warn(`[plugin] 播种内置插件 ${entry.name} 失败：`, error)
    }
  }
}

// ── 主窗口 ──────────────────────────────────────────────────────────────

/**
 * 窗口 / 任务栏图标。
 *
 * 安装包里的 exe 图标由 electron-builder 写入 PE 资源；但「兼容构建」为了绕过
 * 杀软对修改过的 Electron 二进制的误报，会跳过 PE 资源编辑 —— 那种情况下
 * exe 图标仍是 Electron 默认图标，这里用运行时图标把窗口和任务栏补上。
 */
function appIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(app.getAppPath(), '../../build/icon.png')
}

function createMainWindow(): BrowserWindow {
  const state = loadWindowState()

  const window = new BrowserWindow({
    icon: appIconPath(),
    width: state.width,
    height: state.height,
    ...(isVisibleOnSomeDisplay(state) ? { x: state.x, y: state.y } : {}),
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    frame: false,
    show: false,
    backgroundColor: '#faf9f7',
    title: t('app.title'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // preload 需要 ipcRenderer，后续若接原生模块也依赖非沙箱环境
      sandbox: false,
      spellcheck: false,
    },
  })

  // 自绘标题栏，双击 / 拖拽由渲染层控制；系统菜单一律移除
  Menu.setApplicationMenu(null)

  let saveTimer: NodeJS.Timeout | null = null
  const persist = (): void => {
    if (window.isDestroyed()) return
    const bounds = window.getNormalBounds()
    const maximized = window.isMaximized()
    const next: WindowState = {
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      maximized,
    }
    saveWindowState(next)
  }
  const schedulePersist = (): void => {
    if (saveTimer !== null) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      persist()
    }, 300)
    saveTimer.unref?.()
  }

  window.on('resize', schedulePersist)
  window.on('move', schedulePersist)
  const notifyMaximized = (): void => {
    if (window.isDestroyed()) return
    window.webContents.send(WINDOW_MAXIMIZED_CHANNEL, window.isMaximized())
  }
  window.on('maximize', () => {
    notifyMaximized()
    schedulePersist()
  })
  window.on('unmaximize', () => {
    notifyMaximized()
    schedulePersist()
  })
  const notifyFullScreen = (): void => {
    if (window.isDestroyed()) return
    window.webContents.send(WINDOW_FULLSCREEN_CHANNEL, window.isFullScreen())
  }
  window.on('enter-full-screen', notifyFullScreen)
  window.on('leave-full-screen', notifyFullScreen)
  window.on('close', () => {
    if (saveTimer !== null) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    persist()
  })

  window.on('ready-to-show', () => {
    if (state.maximized === true) window.maximize()
    window.show()
  })

  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })

  // 安全兜底：不允许应用内再开新窗口，外链交给系统浏览器
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    const rendererUrl = process.env['ELECTRON_RENDERER_URL']
    const allowed = rendererUrl !== undefined && url.startsWith(rendererUrl)
    if (!allowed && !url.startsWith('file://')) {
      event.preventDefault()
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    }
  })

  if (isDev) {
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      if (!(input.control || input.meta)) return
      const key = input.key.toLowerCase()
      if (key === 'r' && !input.shift) {
        event.preventDefault()
        window.webContents.reload()
        return
      }
      if (key === 'i' && input.shift) {
        event.preventDefault()
        window.webContents.toggleDevTools()
      }
    })
  }

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  if (isDev && rendererUrl !== undefined && rendererUrl.length > 0) {
    void window.loadURL(rendererUrl)
  } else {
    void window.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  return window
}

// ── 历史封面缓存压缩（一次性）─────────────────────────────────────────────

const COMPACT_DELAY_MS = 3000
/** 启动后延迟多久开始补扫旧源：先让窗口把首屏画出来 */
const STALE_RESCAN_DELAY_MS = 2500

/**
 * 一期把原始大图直接落盘（3196 张 / 2.1GB）。这里在首屏稳定后异步压一遍，
 * 并把书库里指向旧文件名的 coverPath 回填到新的 `<id>.jpg`。
 * 任何失败只 warn —— 封面压缩失败绝不能影响阅读。
 */
async function compactCoversOnce(
  store: LibraryStore,
  covers: CoverService,
  coversDir: string,
): Promise<void> {
  try {
    const summary = await covers.compactCache()
    if (summary.scanned === 0) return

    let changed = 0
    for (const book of store.listBooks()) {
      if (book.coverPath === null) continue
      if (fs.existsSync(book.coverPath)) continue
      const candidate = path.join(coversDir, `${book.id}.jpg`)
      if (!fs.existsSync(candidate)) continue
      if (store.updateBookCover(book.id, candidate) !== null) changed += 1
    }
    // 批量回填后只落一次盘
    if (changed > 0) store.flush()

    const before = (summary.bytesBefore / 1024 / 1024).toFixed(1)
    const after = (summary.bytesAfter / 1024 / 1024).toFixed(1)
    console.info(
      `[cover] 缓存压缩完成：扫描 ${summary.scanned}，重写 ${summary.rewritten}，${before}MB → ${after}MB，回填 ${changed} 条路径`,
    )
  } catch (error) {
    console.warn('[cover] 缓存压缩失败（不影响使用）：', error)
  }
}

function scheduleCoverCompaction(
  window: BrowserWindow,
  store: LibraryStore,
  covers: CoverService,
  coversDir: string,
): void {
  const start = (): void => {
    const timer = setTimeout(() => {
      void compactCoversOnce(store, covers, coversDir)
    }, COMPACT_DELAY_MS)
    timer.unref?.()
  }
  if (window.isVisible()) {
    start()
    return
  }
  window.once('ready-to-show', start)
}

/**
 * 启动时补扫「分类器版本落后」的挂载源。
 *
 * 为什么需要：升级识别规则后，旧库里每本书的分组 / 页数 / 作者 / 大小都是空的，
 * 而扫描是「按需」触发的——不自动补扫，用户看到的仍是一片扁平书架。
 * 放在后台串行执行，界面照常可用；扫描进度照常推给窗口。
 */
function scheduleStaleRescan(store: LibraryStore, scanner: Scanner): void {
  const stale = staleSources(store.listSources())
  if (stale.length === 0) return
  console.info(`[main] 分类器版本落后，后台补扫 ${stale.length} 个挂载源`)
  const run = async (): Promise<void> => {
    for (const source of stale) {
      try {
        const result = await scanner.scan(source.id)
        console.info(
          `[main] 补扫「${source.label}」完成：漫画 ${result.comic} / 小说 ${result.novel} / 未识别 ${result.unsupported}`
        )
      } catch (error) {
        console.warn(`[main] 补扫「${source.label}」失败：`, error)
      }
    }
    store.flush()
  }
  const timer = setTimeout(() => {
    void run()
  }, STALE_RESCAN_DELAY_MS)
  timer.unref?.()
}

// ── 装配 ────────────────────────────────────────────────────────────────

/**
 * 「程序目录」= 数据默认落点、指针 bootstrap.json 所在的地方。
 *
 *  - 开发期：`app.getAppPath()` 指向 apps/desktop，往上两级即仓库根；
 *  - 打包后：exe 所在目录；
 *  - **便携单文件（portable 目标）**：exe 会先解压到 %TEMP% 再运行，
 *    `dirname(app.getPath('exe'))` 拿到的是临时目录 —— 数据会落到 %TEMP% 并在重启后失联。
 *    所以优先用 electron-builder 注入的 `PORTABLE_EXECUTABLE_DIR`。
 */
function resolveAppDir(): string {
  if (!app.isPackaged) return path.resolve(app.getAppPath(), '..', '..')
  const portableDir = process.env['PORTABLE_EXECUTABLE_DIR']
  if (typeof portableDir === 'string' && portableDir.trim().length > 0) return path.resolve(portableDir)
  return path.dirname(app.getPath('exe'))
}

/**
 * 按挂载类型创建 Provider。
 *
 * 本地源用 localProvider；远程源走 createRemoteProvider。
 * 远程凭据不进 Provider 内部状态之外的任何全局变量 —— 它只活在
 * 这个 Provider 实例的生命周期里，密码不写日志、不进错误信息。
 */
function createProviderFor(source: SourceRecord): FileSystemProvider {
  if (source.kind === 'local') {
    return createLocalProvider(source.uri)
  }
  return createRemoteProvider(source.kind, source.uri, loadCredential(source.id))
}

/**
 * 远程凭据存储。模块级单例：mountRemote 是模块级函数，
 * 拿不到 bootstrap 里的局部变量。
 */
let credentialStoreRef: CredentialStore | null = null

/** 取某个源保存的凭据；没有就返回空对象。 */
function loadCredential(sourceId: string): RemoteCredential {
  try {
    return credentialStoreRef?.get(sourceId) ?? {}
  } catch {
    return {}
  }
}

/**
 * 列一次根目录，作为「地址 + 凭据 + 权限」的自检。
 *
 * 只列一层：扫描整棵目录可能几十秒，测试连接不该让用户等那么久。
 * sample 让用户确认「连到的确实是我的那个目录」，而不是同名空目录。
 */
async function probeProvider(provider: FileSystemProvider): Promise<RemoteProbeResult> {
  const startedAt = Date.now()
  const entries = await provider.list(provider.rootUri)
  return {
    ok: true,
    entries: entries.length,
    sample: entries.slice(0, 5).map((entry) => entry.name),
    elapsedMs: Date.now() - startedAt
  }
}

/** 挂载前自检：配置里的凭据只用于这一次连接，不落盘。 */
async function probeRemote(config: RemoteMountConfig): Promise<RemoteProbeResult> {
  if (config.kind === 'local') throw new Error('本地目录不需要测试远程连接')
  const provider = createRemoteProvider(config.kind, config.uri, {
    username: config.username,
    password: config.password,
    domain: config.domain,
    secure: config.secure,
    port: config.port
  })
  return probeProvider(provider)
}

/**
 * 挂载远程源。
 *
 * 连接在挂载时就要验证：用户填完地址立刻知道「密码错了」，
 * 而不是等到扫描几万本书之后才发现连不上。
 */
/**
 * 修改已挂载的远程源（换目录 / 换端口 / 换主机）。
 *
 * 源 id 保持不变：侧栏、进度表、凭据都按 id 对应，换 id 等于凭空多出一个源。
 * 协议（SMB / FTP / WebDAV）不允许原地改：URI 的 scheme 变了，
 * 走的是完全不同的客户端栈，只有「重新挂载」才是诚实的做法。
 */
async function editRemoteMount(
  existing: SourceRecord,
  config: RemoteMountConfig
): Promise<SourceRecord> {
  if (existing.kind === 'local') throw new Error('本地目录不能当远程源修改')
  if (config.kind !== existing.kind) throw new Error('协议不能原地修改，请移除后重新挂载')
  const kind = existing.kind
  const stored = loadCredential(existing.id)
  const credential: RemoteCredential = {
    username: config.username ?? stored.username,
    password: config.password ?? stored.password,
    domain: config.domain ?? stored.domain,
    secure: config.secure,
    port: config.port,
  }
  const provider = createRemoteProvider(kind, config.uri, credential)
  // 先列根目录：地址错了立刻报，不把坏源写进库、也不让扫描白跑
  await provider.list(provider.rootUri)

  let label = config.label
  if (label === undefined) {
    try {
      label = remoteDisplayName(kind, parseRemoteAddress(kind, config.uri))
    } catch {
      label = config.uri
    }
  }
  credentialStoreRef?.set(existing.id, credential)
  return {
    id: existing.id,
    kind: existing.kind,
    label,
    uri: config.uri,
    createdAt: existing.createdAt,
  }
}

async function mountRemote(config: RemoteMountConfig): Promise<SourceRecord> {
  if (config.kind === 'local') throw new Error('本地目录请走「添加文件夹」，不是远程挂载')
  const provider = createRemoteProvider(config.kind, config.uri, {
    username: config.username,
    password: config.password,
    domain: config.domain,
    secure: config.secure,
    port: config.port
  })
  // 列根目录 = 连通性 + 凭据验证
  await provider.list(provider.rootUri)

  const id = sourceIdFor(config.kind, config.uri)
  let label = config.label
  if (label === undefined) {
    try {
      const address = parseRemoteAddress(config.kind, config.uri)
      label = remoteDisplayName(config.kind, address)
    } catch {
      label = config.uri
    }
  }
  const source: SourceRecord = {
    id,
    kind: config.kind,
    label,
    uri: config.uri,
    createdAt: Date.now(),
  }
  // 凭据落盘（加密）：下次启动不用重新输入
  credentialStoreRef?.set(id, {
    username: config.username,
    password: config.password,
    domain: config.domain,
    secure: config.secure,
    port: config.port,
  })
  return source
}

async function bootstrap(): Promise<void> {
  const userDataDir = app.getPath('userData')
  // 运行日志最先装：它把 console 接到文件上，下面每一步启动日志都能留下痕迹
  const runtimeLog = new RuntimeLog(path.join(userDataDir, 'logs'))
  void runtimeLog.install()
  // 数据根默认就在「程序目录/data」（便携，用户能直接看到并手改）；
  // 也可以被便携指针、旧指针或环境变量指到别处。解析优先级见 store/dataRoot.ts。
  const appDir = resolveAppDir()
  const dataRoot = resolveDataRoot(userDataDir, { appDir, isPackaged: app.isPackaged, env: process.env })
  console.info(
    `[data] source=${dataRoot.source} dataDir=${dataRoot.dataDir} portableDir=${dataRoot.portableDir ?? '-'} config=${dataRoot.configPath}`,
  )
  if (dataRoot.warning !== null) console.warn(`[data] ${dataRoot.warning}`)
  if (dataRoot.isCustom) console.info(`[data] 使用自定义数据目录：${dataRoot.dataDir}`)
  // 首次启动补写指针文件：让「数据目录在哪」这件事有个可见、可备份的落点。
  // 写哪张指针（便携 / 旧 / 不写）由 dataRoot.ts 的 pointerTargetFor 决定。
  const pointerTarget = pointerTargetFor(dataRoot)
  if (pointerTarget !== null && !fs.existsSync(pointerTarget)) {
    try {
      const written = writeRootPointer(dataRoot)
      if (written !== null) console.info(`[data] 已写入指针 ${written}`)
    } catch (error) {
      console.warn(`[data] 指针写入失败（不影响使用）：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // 设置先行：缓存目录的位置由 settings 决定，必须在 store 之前解析
  //
  // detectLocale 注入 app.getLocale()：REQ-08.6 首启要把「系统语言」落成
  // settings.json 里的 locale。settingsStore 自己不 import electron（验证脚本要
  // 在纯 node 下 import 它），所以这里把检测能力递进去。
  const settings = new SettingsStore(dataRoot.dataDir, {
    detectLocale: () => detectLocaleFrom(app.getLocale()),
  })
  // 凭据跟着「这台机器的用户」走，不跟着书库走：数据搬家不需要重输密码，
  // 但换机器时凭据不会跟着过去 —— 这是刻意的。
  const credentialStore = new CredentialStore(userDataDir)
  credentialStoreRef = credentialStore
  const cacheRoot = resolveCacheRoot(dataRoot.dataDir, settings.get())
  console.info(`[cache] cacheDir=${cacheRoot.cacheDir} source=${cacheRoot.source}`)
  if (cacheRoot.warning !== null) console.warn(`[cache] ${cacheRoot.warning}`)
  await fsp.mkdir(cacheRoot.coversDir, { recursive: true })
  await fsp.mkdir(cacheRoot.remoteDir, { recursive: true })

  // 旧版把封面放在 <数据目录>/covers，缓存根拆出来后要把它挪进 cache/covers，
  // 否则已有的几千张封面会集体失联（快照里存的相对路径没变，但基准目录变了）。
  const legacyCoversDir = path.join(dataRoot.dataDir, 'covers')
  if (path.resolve(legacyCoversDir) !== path.resolve(cacheRoot.coversDir)) {
    try {
      if (fs.existsSync(legacyCoversDir) && fs.readdirSync(legacyCoversDir).length > 0) {
        await fsp.cp(legacyCoversDir, cacheRoot.coversDir, { recursive: true, force: true })
        console.info(`[cache] 旧封面已复制到 ${cacheRoot.coversDir}`)
      }
    } catch (error) {
      console.warn('[cache] 搬迁旧封面失败（封面会重新抽取）：', error)
    }
  }

  const store = new LibraryStore(dataRoot.dataDir, cacheRoot.cacheDir)
  const providers = new Map<string, FileSystemProvider>()
  const getProvider = (source: SourceRecord): FileSystemProvider => {
    const cached = providers.get(source.id)
    if (cached !== undefined) return cached
    const created = createProviderFor(source)
    providers.set(source.id, created)
    return created
  }
  /**
   * 丢掉某个源的 Provider 缓存。
   *
   * 两个时必须调：① 换地址 / 换凭据重挂同一个源 —— 否则扫描还在用旧连接，
   * 表现成「新密码不生效」；② 移除源 —— 否则长连接一直挂着，且源被重挂时
   * 复用的是一个属于上一份配置的 Provider。
   */
  const forgetProvider = (sourceId: string): void => {
    providers.delete(sourceId)
  }
  /** 清掉某个源落盘的凭据（移除源时调用，避免 credentials.json 留孤儿） */
  const dropCredential = (sourceId: string): void => {
    credentialStore.remove(sourceId)
  }
  const emitProgress = (progress: ScanProgress): void => {
    if (mainWindow === null || mainWindow.isDestroyed()) return
    mainWindow.webContents.send(IPC.scanProgressEvent, progress)
  }

  /**
   * 挂载后自检：每次新建 Provider，不复用长连接。
   *
   * 复用缓存连接测出来的是「上次还活着」，不能证明「现在能连」；
   * 而用户点测试连接要回答的恰恰是后者。
   */
  const probeSource = async (sourceId: string): Promise<RemoteProbeResult> => {
    const source = store.getSource(sourceId)
    if (source === null) throw new Error('这个挂载源已经不存在了')
    if (source.kind === 'local') throw new Error('本地目录不需要测试远程连接')
    return probeProvider(createProviderFor(source))
  }

  const transcoder = createImageTranscoder()
  // 远程源的第一页缓存：扫描后后台补，不阻塞扫描本身
  const remotePages = new RemotePageCache({ remoteDir: cacheRoot.remoteDir })
  const covers = new CoverService({
    coversDir: cacheRoot.coversDir,
    transcode: (bytes, mime) => transcoder.transcode(bytes, mime),
    // 远程源的第一页已经在本地了，就不必再走网络抽封面
    remoteLookup: (sourceId, bookId) => remotePages.pathOf(sourceId, bookId),
  })
  const scanner = new Scanner({
    store,
    getProvider,
    coverService: covers,
    emit: emitProgress,
    getFolderNamePattern: () => settings.get().folderNamePattern,
  })
  const reader = new ReaderService(store, getProvider)
  const novel = new NovelService(store, getProvider)
  const fileOps = new FileOpsService({
    store,
    getProvider,
    removeCover: async (bookId) => {
      await covers.remove(bookId)
    },
  })
  registerIpcHandlers({
    store,
    scanner,
    reader,
    novel,
    covers,
    remotePages,
    dataRoot,
    settings,
    cacheRoot,
    fileOps,
    userDataDir,
    getProvider,
    forgetProvider,
    dropCredential,
    mountRemote,
    editRemoteMount,
    probeRemote,
    probeSource,
    emitProgress,
  }, { importer: new BookImporter(store, scanner), runtimeLog })

  registerCoverProtocol(cacheRoot.coversDir, cacheRoot.remoteDir)

  // ── 插件系统（v6）────────────────────────────────────────────────────────
  //
  // 装配顺序：建目录 → 播种内置插件 → 注册 lpplugin:// → 建 manager → 注册 IPC → init()。
  // 每一步都独立 try/catch：插件是**可选能力**，任何一步失败都只能降级（空列表 / 图标裂图），
  // 绝不能让「插件坏了」变成「书打不开」。
  const pluginsRoot = path.join(dataRoot.dataDir, 'plugins')
  try {
    await fsp.mkdir(pluginsRoot, { recursive: true })
    seedBuiltinPlugins(pluginsRoot)
  } catch (error) {
    console.warn('[plugin] 准备插件目录失败（内置插件本轮不可用）：', error)
  }

  try {
    registerPluginProtocol(pluginsRoot)
  } catch (error) {
    console.warn('[plugin] lpplugin:// 协议注册失败，插件图标与增强图将无法显示：', error)
  }

  // createApi 用注入而不是让 manager import apiBridge：manager 必须保持零 electron，
  // 才能在纯 Node 的验收脚本里被断言（apiBridge 是唯一允许 nativeImage 的地方）。
  const pluginManager = new PluginManager({
    pluginsRoot,
    dataDir: dataRoot.dataDir,
    createApi: (record, manager) => createPluginApi({ record, manager, dataDir: dataRoot.dataDir }),
  })
  // 先注册通道再 init：init 里插件的 activate 可能很慢（甚至卡几十秒），
  // 期间渲染层调 plugins:list 要能立刻拿到"正在加载"的空列表，而不是一直挂住等 handler 注册。
  // pluginsRoot 一并传进去：`plugins:open-dir` 要打开它，而 manager 的公开面不该为
  // 一个 shell 动作长出 getter（详见 plugins/ipc.ts 的注释）。
  registerPluginIpc(pluginManager, pluginsRoot)
  try {
    await pluginManager.init()
    console.info(`[plugin] 插件系统就绪，共 ${pluginManager.list().length} 个插件`)
  } catch (error) {
    // manager.init 内部已逐插件兜错，走到这里说明是目录级故障 → 整体降级为空列表
    console.warn('[plugin] 插件系统初始化失败，已降级为空列表：', error)
  }

  mainWindow = createMainWindow()
  scheduleCoverCompaction(mainWindow, store, covers, cacheRoot.coversDir)
  scheduleStaleRescan(store, scanner)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow()
      scheduleCoverCompaction(mainWindow, store, covers, cacheRoot.coversDir)
      scheduleStaleRescan(store, scanner)
    }
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    // 同步落盘，避免退出瞬间丢最后几次翻页进度
    store.close()
    settings.close()
    transcoder.dispose()
    // 插件实例先释放：插件的 deactivate 可能还想写配置，必须早于进程退出
    pluginManager.disposeAll()
    void reader.closeAll()
    void novel.closeAll()
  })
}

// ── 生命周期 ────────────────────────────────────────────────────────────

app.setAppUserModelId('com.lumenprism.reader')

// 单个 async 异常不该让正在读的书直接崩掉：记日志后继续
process.on('uncaughtException', (error) => {
  console.error('[main] 未捕获异常：', error)
})
process.on('unhandledRejection', (reason) => {
  console.error('[main] 未处理的 Promise 拒绝：', reason)
})

const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow === null) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })

  app
    .whenReady()
    .then(bootstrap)
    .catch((error: unknown) => {
      console.error('[main] 启动失败：', error)
      app.quit()
    })
}
