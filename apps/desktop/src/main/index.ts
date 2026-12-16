/**
 * 主进程入口：应用生命周期、窗口、lpcover 协议、依赖装配。
 *
 * 顺序很关键：registerSchemesAsPrivileged 必须在 app ready 之前执行，
 * 否则 lpcover:// 会被当成普通未知协议，<img src> 直接失败。
 */

import { app, BrowserWindow, Menu, nativeImage, net, protocol, screen, shell } from 'electron'
import * as fs from 'node:fs'
import { Readable } from 'node:stream'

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
import { SyncService } from './sync/syncService'
import { SettingsStore } from './store/settingsStore'
import { resolveCacheRoot } from './store/cacheRoot'
import { CredentialStore, type RemoteCredential } from './store/credentialStore'
import { createRemoteProvider } from './providers/remoteFactory'
import { listWindowsShares, probeTcp } from './providers/remote/smbShares'
import { pointerTargetFor, resolveDataRoot, writeRootPointer } from './store/dataRoot'
import { Scanner, staleSources } from './library/scanner'
import { ReaderService } from './library/readerService'
import { PdfToolService } from './library/pdfTools'
import { CatalogStore } from './opds/catalogStore'
import { CatalogClient } from './opds/catalogClient'
import { DownloadManager } from './opds/downloadManager'
import { RemoteBookService } from './opds/remoteBookService'
import { NovelService } from './library/novelService'
import { GlobalSearchService } from './library/globalSearch'
import { CoverService } from './covers/coverService'
import { createImageTranscoder } from './covers/imageTranscoder'
import { RemotePageCache } from './covers/remotePageCache'
import { applyPendingRestoreFiles } from './backup/backupService'
import { FileOpsService } from './library/fileOps'
import { registerIpcHandlers } from './ipc'
import { BookImporter } from './library/importer'
import { RuntimeLog } from './store/runtimeLog'
import { PluginManager } from './plugins/manager'
import { createPluginApi } from './plugins/apiBridge'
import { PLUGIN_SCHEME, handlePluginRequest, registerPluginProtocol } from './plugins/protocol'
import { registerPluginIpc } from './plugins/ipc'
import { AiService } from './ai/aiService'
import { DictionaryService } from './dictionary/dictionaryService'
import { AppLockService } from './security/appLockService'
import { AudioTrackService } from './audio/audioTrackService'
import { TtsService } from './tts/ttsService'
import { OpdsServer } from './opds/opdsServer'
import { WebServer } from './web/webServer'
import { captureIpcMainRegistrations } from './web/ipcCapture'
import { WEB_TOKEN_CREDENTIAL_ID } from './web/auth'
import { NotesExportService } from './notes/notesExportService'
import { TranslationStore } from './library/translationStore'
import { FontService } from './fonts/fontService'
import { ComicOcrService } from './comic/comicOcrService'
import { ComicSizeService } from './comic/comicSizeService'
import { LPAUDIO_SCHEME, LPCOMIC_SCHEME } from '../shared/ipc'
import { createAppTray, type AppTray } from './tray'

/** 无边框窗口最大化状态。shared/ipc.ts 是只读契约，这里用带前缀的私有通道。 */
const WINDOW_MAXIMIZED_CHANNEL = 'lp:window-maximized'
/** 与 preload 约定的私有通道：全屏状态变化（F11 / 系统手势 / 渲染层按 F 都会触发） */
const WINDOW_FULLSCREEN_CHANNEL = 'lp:window-fullscreen'
const COVER_SCHEME = 'lpcover'
const LPFONT_SCHEME = 'lpfont'
const COVER_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'jxl'] as const

const isDev = !app.isPackaged

/**
 * 模块求值时刻。`[startup]` 日志用它量「双击 exe → 窗口首帧」的真实耗时，
 * 用户报「启动慢」时看运行日志就能定位是哪一段慢（装配 / 首帧 / 插件）。
 */
const BOOT_AT = Date.now()

/**
 * 启动分段计时：每段结束打一条 `[startup]`，格式与既有日志一致。
 * 「本段」定位是哪一步慢，「累计」对应双击 exe 后的总耗时；日志保留，
 * 用户报「启动慢」时直接按行对上装配 / 库 / 设置 / 插件 / 首帧。
 */
function bootSegment(label: string, startedAt: number): void {
  console.info(
    `[startup] ${label}：本段 ${Date.now() - startedAt}ms，累计 ${Date.now() - BOOT_AT}ms`,
  )
}

let mainWindow: BrowserWindow | null = null
/** 装配完成后指向 Web 服务；主进程主动推事件时要镜像给浏览器。 */
let webServerRef: WebServer | null = null
/** 系统托盘句柄；创建失败为 null，不影响主窗口与启动。 */
let appTray: AppTray | null = null

/**
 * 主进程主动推事件：主窗口 + 所有浏览器客户端。
 *
 * 桌面端行为不变（主窗口照收），局域网 Web 访问拿到同一份事件 —— 扫描进度、
 * 下载进度、窗口最大化 / 全屏状态在浏览器里也要能驱动界面。
 */
function broadcast(channel: string, payload: unknown, window: BrowserWindow | null = mainWindow): void {
  if (window !== null && !window.isDestroyed()) {
    window.webContents.send(channel, payload)
  }
  webServerRef?.broadcast(channel, payload)
}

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
      // P3 封面流用 TextureLoader 取纹理；WebGL 上传跨源图片必须过 CORS。
      corsEnabled: true,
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
  {
    // B14 自定义字体：只读字体文件通道，渲染层只拿到 id。
    scheme: LPFONT_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: false,
    },
  },
  {
    // B12 音频协议：track（用户挂载的本地音轨）/ epub（Media Overlays 包内音频）。
    // <audio> 需要 stream + Range，否则长音频拖动进度条会失效。
    scheme: LPAUDIO_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: false,
    },
  },
  {
    // B18 漫画页协议：渲染层只拿 bookId + 页号，字节留在主进程。
    // stream 让 <img> / fetch 都能直接消费 Response；标准方案才能被 URL 正常解析。
    scheme: LPCOMIC_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      // 渲染层要从协议 URL fetch 字节给增强 / OCR；没有 CORS 会直接 Failed to fetch。
      corsEnabled: true,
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

/** 命中的封面源文件及其身份信息（mtime/size 用于显示档缓存失效）。 */
interface CoverSource {
  path: string
  /** custom=用户自定义封面；local=本地扫描封面；remote=远程第一页缓存 */
  kind: 'custom' | 'local' | 'remote'
  mtimeMs: number
  size: number
}

/**
 * 在一个目录里找 `<bookId>.<ext>`。
 *
 * 本地封面与远程源的第一页缓存用同一套命名规则，所以查法一样，
 * 只是目录不同。
 */
async function findCoverFile(
  dir: string,
  bookId: string,
  kind: CoverSource['kind']
): Promise<CoverSource | null> {
  for (const extension of COVER_EXTENSIONS) {
    const candidate = path.join(dir, `${bookId}.${extension}`)
    try {
      const stats = await fsp.stat(candidate)
      if (stats.isFile()) {
        return { path: candidate, kind, mtimeMs: stats.mtimeMs, size: stats.size }
      }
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
 * `<coversDir>/.display/<id>_<w>_<kb>_<version>.jpg`。第一次编码，之后直接读文件。
 * `version` 由源文件身份（自定义/本地/远程标记 + mtime + size）组成：
 * 用户换自定义封面、封面被重新写入后，文件名自然变化，不会命中旧图；
 * 所有参数都夹在安全区间，id 也走同一套字符白名单，不引入新的路径穿越面。
 */
async function displayCoverFile(
  coversDir: string,
  sourceFile: string,
  bookId: string,
  width: number,
  maxKb: number,
  version: string
): Promise<string | null> {
  const dir = path.join(coversDir, '.display')
  const target = path.join(dir, `${bookId}_${width}_${maxKb}_${version}.jpg`)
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
        // 旧版无身份后缀的显示档（<id>_<w>_<kb>.jpg）在新版本首次落盘后顺手清掉，
        // 避免每次换封面都留下一个再也不会被读取的旧文件。
        const legacyTarget = path.join(dir, `${bookId}_${width}_${maxKb}.jpg`)
        if (legacyTarget !== target) {
          await fsp.unlink(legacyTarget).catch(() => undefined)
        }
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
 * 显示档生成的 in-flight 合并表。
 *
 * 同一「书 + 宽度 + 体积档 + 源文件版本」的并发请求（书架多卡片 / 多帧 /
 * 多窗口同时挂 `<img>`）只解码编码一次，其余请求等同一个 Promise；
 * 落盘后后续请求直接走文件命中。键里带自定义标记与 mtime/size，
 * 换封面后旧 Promise 与新请求不会串结果。
 */
const displayInflight = new Map<string, Promise<string | null>>()

function displayCacheKey(
  bookId: string,
  width: number,
  maxKb: number,
  version: string
): string {
  return `${bookId}\u0000${width}\u0000${maxKb}\u0000${version}`
}

async function getDisplayCover(
  coversDir: string,
  sourceFile: string,
  bookId: string,
  width: number,
  maxKb: number,
  version: string
): Promise<string | null> {
  const key = displayCacheKey(bookId, width, maxKb, version)
  const running = displayInflight.get(key)
  if (running !== undefined) return running
  const task = displayCoverFile(coversDir, sourceFile, bookId, width, maxKb, version).finally(() => {
    // 只删自己这一代：若键已被更新的封面版本接管，不能误删新任务。
    if (displayInflight.get(key) === task) displayInflight.delete(key)
  })
  displayInflight.set(key, task)
  return task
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
function parseByteRange(
  header: string | null,
  size: number
): { start: number; end: number } | null {
  if (header === null) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (match === null) return null
  const rawStart = match[1] === '' ? null : Number(match[1])
  const rawEnd = match[2] === '' ? null : Number(match[2])
  if (rawStart !== null && rawStart >= size) return null
  const start = rawStart ?? Math.max(0, size - (rawEnd ?? 0))
  const end = rawStart === null ? size - 1 : Math.min(rawEnd ?? size - 1, size - 1)
  if (start > end) return null
  return { start, end }
}

/**
 * B12 音频协议。
 *  - lpaudio://track/<bookId>/<trackId>：用户挂到书上的本地音频，按 Range 流式读；
 *  - lpaudio://epub/<bookId>/<resource>：EPUB 包内 Media Overlays 音频，从已打开的书里取字节。
 * 渲染层只拿得到 id，拿不到磁盘绝对路径。
 */
/**
 * `lpaudio://` 的请求处理体（B12）。
 *
 * 抽成具名导出是为了让局域网 Web 访问复用**同一个**函数：Web 侧把
 * `/__lp/lpaudio/...` 还原成 `lpaudio://...` 后直接调它，Range / HEAD 语义、
 * 路径校验与错误码一个都不必重写。
 */
export async function handleAudioRequest(
  request: Request,
  audioTracks: AudioTrackService,
  novel: NovelService
): Promise<Response> {
    try {
      const url = new URL(request.url)
      const parts = url.pathname.replace(/^\/+/, '').split('/')
      const bookId = decodeURIComponent(parts.shift() ?? '')
      const resource = decodeURIComponent(parts.join('/'))
      if (bookId.length === 0 || resource.length === 0) {
        return new Response('Bad Request', { status: 400 })
      }
      if (url.hostname === 'track') {
        const resolved = audioTracks.resolve(bookId, resource)
        if (resolved === null) return new Response('Not Found', { status: 404 })
        const range = parseByteRange(request.headers.get('range'), resolved.size)
        const start = range?.start ?? 0
        const end = range?.end ?? resolved.size - 1
        const headers = new Headers({
          'Content-Type': resolved.mediaType,
          'Content-Length': String(end - start + 1),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
        })
        if (range !== null) headers.set('Content-Range', `bytes ${start}-${end}/${resolved.size}`)
        if (request.method === 'HEAD') {
          return new Response(null, { status: range === null ? 200 : 206, headers })
        }
        const stream = fs.createReadStream(resolved.path, { start, end })
        return new Response(Readable.toWeb(stream) as ReadableStream, {
          status: range === null ? 200 : 206,
          headers,
        })
      }
      if (url.hostname === 'epub') {
        const payload = await novel.resource(bookId, resource)
        if (payload === null) return new Response('Not Found', { status: 404 })
        const bytes = payload.data
        const range = parseByteRange(request.headers.get('range'), bytes.byteLength)
        const start = range?.start ?? 0
        const end = range?.end ?? bytes.byteLength - 1
        const headers = new Headers({
          'Content-Type': payload.mediaType,
          'Content-Length': String(end - start + 1),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
        })
        if (range !== null) headers.set('Content-Range', `bytes ${start}-${end}/${bytes.byteLength}`)
        return new Response(bytes.subarray(start, end + 1), {
          status: range === null ? 200 : 206,
          headers,
        })
      }
      return new Response('Not Found', { status: 404 })
    } catch (error) {
      console.warn('[audio] 协议读取失败：', error)
      return new Response('Internal Error', { status: 500 })
    }
}

function registerAudioProtocol(audioTracks: AudioTrackService, novel: NovelService): void {
  protocol.handle(LPAUDIO_SCHEME, (request) => handleAudioRequest(request, audioTracks, novel))
}

/** `lpfont://font/<fontId>` 的请求处理体（B14）。 */
export function handleFontRequest(request: Request, fonts: FontService): Response {
    try {
      const url = new URL(request.url)
      if (url.hostname !== 'font') return new Response('Not Found', { status: 404 })
      const id = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
      if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return new Response('Bad Request', { status: 400 })
      const resolved = fonts.resolve(id)
      if (resolved === null) return new Response('Not Found', { status: 404 })
      return new Response(fs.readFileSync(resolved.path), {
        headers: {
          'content-type': resolved.mediaType,
          'cache-control': 'no-cache'
        }
      })
    } catch {
      return new Response('Not Found', { status: 404 })
    }
}

function registerFontProtocol(fonts: FontService): void {
  protocol.handle(LPFONT_SCHEME, (request) => handleFontRequest(request, fonts))
}

/**
 * 漫画页的 Content-Type 只按字节头判断。
 *
 * 压缩包条目经常没有扩展名，扫描阶段猜出来的 mediaType 也可能与真实内容不一致；
 * `<img>` 只认响应头，所以这里不能把文件名当权威。字节头认不出来时才回落到
 * 源给的类型，避免把未知图片硬标成 image/jpeg。
 */
function sniffImageMediaType(bytes: Uint8Array, fallback: string): string {
  const ascii = (offset: number, length: number): string => {
    let text = ''
    for (let i = offset; i < offset + length && i < bytes.length; i += 1) {
      text += String.fromCharCode(bytes[i]!)
    }
    return text
  }

  if (bytes.length >= 6) {
    const head = ascii(0, 6)
    if (head === 'GIF87a' || head === 'GIF89a') return 'image/gif'
  }
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    return 'image/webp'
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp'
  if (bytes.length >= 12 && ascii(4, 4) === 'ftyp') {
    const brand = ascii(8, 4)
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
  }
  // JXL 有两种头：裸码流 FF 0A，或 ISO BMFF 容器 00 00 00 0C 'JXL '。
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0x0a) return 'image/jxl'
  if (bytes.length >= 12 && ascii(4, 8) === 'JXL      ') return 'image/jxl'
  if (
    bytes.length >= 4 &&
    ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
      (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a))
  ) {
    return 'image/tiff'
  }

  const lowered = fallback.toLowerCase()
  return lowered.startsWith('image/') ? lowered : 'application/octet-stream'
}

/**
 * B18：lpcomic://page/{bookId}/{index}?v={体积}-{mtime}-{页数}
 *
 * 只接受书库 / 临时书里已经登记的 bookId，不接受任何路径；真正的取图动作
 * 与 `pages:get` 共用 `ReaderService.getPage`，因此 ZIP / 文件夹 / DjVu /
 * OPDS 远程缓存都自动走同一套页源，不必在协议层重新实现。
 *
 * `v` 是书文件身份，只做缓存世代：响应带同内容的 ETag，`Cache-Control`
 * 用 no-cache 强制每次校验；文件替换后 ETag 变化，旧页不会因为固定
 * max-age 继续被浏览器复用。
 */
export async function handleComicRequest(request: Request, reader: ReaderService): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405 })
    }
    try {
      const url = new URL(request.url)
      if (url.hostname !== 'page') return new Response('Not Found', { status: 404 })

      const match = /^\/([^/]+)\/(\d+)\/?$/.exec(url.pathname)
      if (match === null) return new Response('Bad Request', { status: 400 })

      let bookId: string
      try {
        bookId = decodeURIComponent(match[1]!)
      } catch {
        return new Response('Bad Request', { status: 400 })
      }
      // bookId 只作为查表键使用，但先挡掉路径分隔符与 NUL，避免把畸形 id 传进服务层。
      if (bookId.length === 0 || bookId.length > 256 || /[/\\\0]/.test(bookId)) {
        return new Response('Bad Request', { status: 400 })
      }

      const index = Number(match[2])
      if (!Number.isSafeInteger(index) || index < 0) {
        return new Response('Bad Request', { status: 400 })
      }
      if (!reader.hasBook(bookId)) return new Response('Not Found', { status: 404 })

      /*
       * 地址里的 `v` 是书文件身份（体积 + mtime + 页数）。它不参与查页，
       * 只用来判断这次请求是不是当前世代：
       *  - 对得上 → 允许缓存，但必须每次带 ETag 回来校验（no-cache，不是 max-age）；
       *  - 对不上（文件已被替换、页面还挂着旧地址）→ 不缓存，直接回新字节。
       *
       * 不能再用 `max-age=60`：文件替换后一分钟内浏览器会直接吐旧页，
       * 而旧页地址里没有修订号，用户没有任何办法让它立刻失效。
       */
      const requestedRevision = url.searchParams.get('v')
      const currentRevision = reader.revisionOf(bookId)
      const sameRevision = requestedRevision !== null && requestedRevision === currentRevision
      const cacheControl = sameRevision ? 'private, no-cache' : 'no-store'
      const etag = `"${currentRevision ?? 'unknown'}-${index}"`

      if (sameRevision && request.headers.get('if-none-match') === etag) {
        return new Response(null, {
          status: 304,
          headers: {
            ETag: etag,
            'Cache-Control': cacheControl,
            'Access-Control-Allow-Origin': '*',
          },
        })
      }

      const payload = await reader.getPage(bookId, index)
      const headers = new Headers({
        'Content-Type': sniffImageMediaType(payload.data, payload.mediaType),
        'Content-Length': String(payload.data.byteLength),
        'Cache-Control': cacheControl,
        ETag: etag,
        'X-Content-Type-Options': 'nosniff',
        // 渲染层可能从 vite dev server / file:// 发起 fetch；只读图片，放开来源即可。
        'Access-Control-Allow-Origin': '*',
      })
      if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
      return new Response(payload.data, { status: 200, headers })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('超出范围') || message.includes('页码无效')) {
        return new Response('Not Found', { status: 404 })
      }
      console.warn('[comic] 协议读取失败：', error)
      return new Response('Internal Error', { status: 500 })
    }
}

function registerComicProtocol(reader: ReaderService): void {
  protocol.handle(LPCOMIC_SCHEME, (request) => handleComicRequest(request, reader))
}

/**
 * `lpcover://cover/<bookId>` 的请求处理体。
 *
 * Web 侧同样复用：字符白名单（`/^[A-Za-z0-9_-]{1,64}$/`）在这里，Web 桥不重复实现，
 * 也就没有第二套可能被写错的路径穿越校验。
 */
export async function handleCoverRequest(
  request: Request,
  coversDir: string,
  remoteDir: string
): Promise<Response> {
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
      const source =
        (await findCoverFile(coversDir, `${bookId}.custom`, 'custom')) ??
        (await findCoverFile(coversDir, bookId, 'local')) ??
        (await findCoverFile(remoteDir, bookId, 'remote'))
      if (source === null) return new Response('Not Found', { status: 404 })
      let file = source.path

      const rawWidth = Number.parseInt(url.searchParams.get('w') ?? '', 10)
      const rawKb = Number.parseInt(url.searchParams.get('kb') ?? '', 10)
      if (Number.isFinite(rawWidth) && Number.isFinite(rawKb)) {
        const width = Math.min(480, Math.max(160, rawWidth))
        const maxKb = Math.min(300, Math.max(30, rawKb))
        // 显示档版本：来源标记（c 自定义 / l 本地 / r 远程）+ 源文件 mtime + size。
        // 用户换自定义封面、封面被重新写入（如 PDF 首页回存）后版本变化，
        // 并发请求也按这个键合并成一次编码。
        const version = `${source.kind === 'custom' ? 'c' : source.kind === 'remote' ? 'r' : 'l'}-${Math.round(
          source.mtimeMs
        )}-${source.size}`
        const display = await getDisplayCover(
          coversDir,
          source.path,
          bookId,
          width,
          maxKb,
          version
        )
        if (display !== null) file = display
      }
      return await net.fetch(pathToFileURL(file).toString())
    } catch (error) {
      console.error('[cover] 读取封面失败：', error)
      return new Response('Not Found', { status: 404 })
    }
}

function registerCoverProtocol(coversDir: string, remoteDir: string): void {
  protocol.handle(COVER_SCHEME, (request) => handleCoverRequest(request, coversDir, remoteDir))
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
  if (app.isPackaged) return path.join(process.resourcesPath, 'plugins')
  // 开发态有三种启动方式：`electron .`（cwd=apps/desktop）、仓库根目录直接跑
  // out/main/index.js（QA harness）、以及工作区脚本。按存在性挑，避免某一种启动
  // 方式静默看不到内置插件。
  const candidates = [
    path.join(app.getAppPath(), 'resources', 'plugins'),
    path.join(app.getAppPath(), 'apps', 'desktop', 'resources', 'plugins'),
    path.join(__dirname, '..', '..', 'resources', 'plugins')
  ]
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0]!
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
  const createdAt = Date.now()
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
    broadcast(WINDOW_MAXIMIZED_CHANNEL, window.isMaximized(), window)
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
    broadcast(WINDOW_FULLSCREEN_CHANNEL, window.isFullScreen(), window)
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
    console.info(
      `[startup] 窗口首帧就绪：累计 ${Date.now() - BOOT_AT}ms（窗口创建后 ${Date.now() - createdAt}ms）`,
    )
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
    /*
     * 之前放行任意 file:// —— 页面里只要有一个被注入的链接（或拖进来的 HTML）
     * 就能把整个应用导航到本地任意文件，等于绕开 preload 的边界。
     * 生产只允许应用自己的 index.html（含 # / ? 后缀）。
     */
    const entryUrl = pathToFileURL(path.join(__dirname, '../renderer/index.html')).toString()
    const allowed =
      (rendererUrl !== undefined && url.startsWith(rendererUrl)) ||
      url === entryUrl ||
      url.startsWith(`${entryUrl}#`) ||
      url.startsWith(`${entryUrl}?`)
    if (!allowed) {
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

// ── 旧封面迁移（一次性）─────────────────────────────────────────────────

/**
 * 旧版把封面放在 `<数据目录>/covers`，缓存根拆出来后要挪进 `cache/covers`，
 * 否则已有的几千张封面会集体失联（快照里存的相对路径没变，但基准目录变了）。
 *
 * 这里**不能**用 `fsp.cp(..., { force: true })`：cp 不删源，判断条件永远成立，
 * 于是每次启动都要把全部封面重写一遍。实测 3677 张要 10s 以上——整条启动链路
 * 10.2s，去掉这一步只剩 0.57s；封面越多越慢。用户等不及再点一次，第二个实例
 * 拿不到单实例锁就静默退出，表现成「点了没反应 / 起不来」。
 *
 * 现在的规则：
 *   ① 目标里已存在的文件跳过（增量，绝不覆盖用户正在用的那份）；
 *   ② 缺的文件优先 `link`——同一数据卷上硬链接只加一个目录项，几千张也是百毫秒级；
 *      跨卷 / 无权限时回退 `copyFile`；
 *   ③ 一次搬完落一个标记，之后启动只 stat 这一个文件，几乎零成本。
 *
 * 硬链接只决定「这张封面有几个目录项指向同一份数据」：CoverService 换封面走的是
 * `写临时文件 + rename`，替换的是目录项，不会写穿到旧目录里的那份。
 */
const LEGACY_COVERS_MARKER = '.legacy-covers-migrated.json'
/** 迁移并发度：目录项操作为主，太高反而被 Windows 的 IO 队列拖慢 */
const COVER_MIGRATE_CONCURRENCY = 32

interface CoverMigrateSummary {
  linked: number
  copied: number
  skipped: number
  failed: number
  ms: number
}

/**
 * 把旧封面目录增量搬进缓存目录。返回 null 表示「不适用 / 已经搬过」。
 * 标记文件放在 coversDir 的**父目录**：covers 目录里的任何文件都会被
 * `compactCache()` 当成封面去读。
 */
async function migrateLegacyCoversOnce(
  legacyDir: string,
  coversDir: string,
  markerPath: string,
): Promise<CoverMigrateSummary | null> {
  if (path.resolve(legacyDir) === path.resolve(coversDir)) return null
  if (fs.existsSync(markerPath)) return null

  let names: string[]
  try {
    const dirents = await fsp.readdir(legacyDir, { withFileTypes: true })
    names = dirents.filter((item) => item.isFile()).map((item) => item.name)
  } catch {
    // 没有旧目录：不是从旧版升级上来的用户
    return null
  }
  if (names.length === 0) return null

  const startedAt = Date.now()
  const summary: CoverMigrateSummary = { linked: 0, copied: 0, skipped: 0, failed: 0, ms: 0 }
  // 目标目录一次 readdir 建索引：几千次 existsSync 在 Windows 上会被杀软逐个拦，
  // 比一次列目录慢一个量级（实测 3.6k 次 stat ≈ 0.5s，readdir ≈ 30ms）。
  const existing = new Set<string>()
  try {
    for (const name of await fsp.readdir(coversDir)) existing.add(name)
  } catch {
    // 目录刚建出来，读不到就是空的
  }
  let cursor = 0

  const worker = async (): Promise<void> => {
    while (cursor < names.length) {
      const name = names[cursor]
      cursor += 1
      if (name === undefined) return
      if (existing.has(name)) {
        summary.skipped += 1
        continue
      }
      const source = path.join(legacyDir, name)
      const target = path.join(coversDir, name)
      try {
        try {
          await fsp.link(source, target)
          summary.linked += 1
        } catch {
          await fsp.copyFile(source, target)
          summary.copied += 1
        }
        existing.add(name)
      } catch (error) {
        summary.failed += 1
        if (summary.failed === 1) console.warn(`[cache] 旧封面迁移失败：${name}`, error)
      }
    }
  }

  const lanes = Math.min(COVER_MIGRATE_CONCURRENCY, names.length)
  await Promise.all(Array.from({ length: lanes }, worker))
  summary.ms = Date.now() - startedAt

  // 有失败就先不落标记：下次启动再增量补一遍（已成功的会被跳过，代价只有一次 readdir + stat）
  if (summary.failed === 0) {
    try {
      await fsp.writeFile(
        markerPath,
        JSON.stringify({ version: 1, at: new Date().toISOString(), ...summary }),
        'utf8',
      )
    } catch (error) {
      console.warn('[cache] 旧封面迁移标记写入失败（下次启动会再补一遍）：', error)
    }
  }
  return summary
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
    /*
     * 逐本 existsSync 是两次同步 stat × 整库，几千本时会把主线程卡住几百毫秒。
     * 改成异步 access，一次 32 本并发（机械盘也不会被拍死）。
     */
    const candidates = store.listBooks().filter((book) => book.coverPath !== null)
    const CONCURRENCY = 32
    for (let start = 0; start < candidates.length; start += CONCURRENCY) {
      await Promise.all(
        candidates.slice(start, start + CONCURRENCY).map(async (book) => {
          const current = book.coverPath
          if (current === null) return
          try {
            await fsp.access(current)
            return
          } catch {
            // 旧路径不存在：尝试新命名的 <id>.jpg
          }
          const candidate = path.join(coversDir, `${book.id}.jpg`)
          try {
            await fsp.access(candidate)
          } catch {
            return
          }
          if (store.updateBookCover(book.id, candidate) !== null) changed += 1
        })
      )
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

/**
 * 首帧之后再跑的后台任务延迟：让渲染层首批 IPC（书库 / 设置）先拿到主线程。
 * 这些任务（局域网 / OPDS 监听、自动同步调度）都不参与「书库可点」，
 * 内部各自有失败兜底；这里再包一层 try/catch，任何一个失败都不影响阅读与退出。
 */
const POST_FRAME_IDLE_DELAY_MS = 1000

function scheduleAfterFirstFrame(
  window: BrowserWindow,
  tasks: ReadonlyArray<() => void>,
): void {
  const run = (): void => {
    const timer = setTimeout(() => {
      for (const task of tasks) {
        try {
          task()
        } catch (error) {
          console.warn('[startup] 首帧后后台任务失败（不影响阅读）：', error)
        }
      }
    }, POST_FRAME_IDLE_DELAY_MS)
    timer.unref?.()
  }
  if (window.isVisible()) {
    run()
    return
  }
  window.once('ready-to-show', run)
}

/**
 * 把 plugins:* IPC 的方法调用包成「先等插件 init 完成」的 ready 代理。
 *
 * 背景：pluginManager.init() 现在在窗口创建后后台执行（扫描 + 逐个 activate，
 * 慢插件可能耗时数百毫秒到数秒）。通道在 init 前就已注册，若 init 期间直接调
 * manager.list()/themes() 会拿到空数组，设置页主题下拉会闪成「空列表」。
 *
 * 做法：registerPluginIpc 的每个 handler 都经 `await fn(...args)` 调用，
 * 代理把方法调用变成「先等 pluginReady，再调真实方法」的 Promise，IPC 层会
 * 自动 await。pluginReady 即使 init 失败也会 resolve（后台链内部已兜底），
 * 不会把调用方挂死。
 *
 * 注意：createPluginApi 必须继续注入**真实** manager —— 插件 activate 期间
 * 会经 apiBridge 回调 manager 的设置 / 授权方法；若这些调用也等自己的 init
 * 完成，就会形成死锁。代理只给 IPC 注册层用。
 */
function createPluginReadyProxy(manager: PluginManager, ready: Promise<void>): PluginManager {
  return new Proxy(manager, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver)
      if (typeof value === 'function') {
        return (...args: unknown[]): Promise<unknown> =>
          ready.then(() =>
            Reflect.apply(value as (...callArgs: unknown[]) => unknown, target, args),
          )
      }
      return value
    },
  }) as PluginManager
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

/**
 * 共享名（目录名）留空时的「测试连接」。
 *
 * Windows + 默认 445 + 当前系统身份：直接枚举共享，用户能立刻看到服务器上有什么；
 * 内置 smb2（自定义端口 / 显式账号）没有枚举共享的 RPC 能力，退化成端口可达性
 * 探测 —— 至少把地址、端口、网络验证掉，而不是因为「没填共享名」连测试都点不了。
 */
async function probeSmbServer(config: RemoteMountConfig): Promise<RemoteProbeResult> {
  const startedAt = Date.now()
  const address = parseRemoteAddress('smb', config.uri)
  const host = address.host
  const port = address.port ?? 445
  const hasExplicitCredential =
    (config.username ?? '').length > 0 || (config.password ?? '').length > 0
  const canEnumerate = process.platform === 'win32' && port === 445 && !hasExplicitCredential
  if (canEnumerate) {
    const shares = await listWindowsShares(host)
    return {
      ok: true,
      entries: shares.length,
      sample: shares.slice(0, 5),
      elapsedMs: Date.now() - startedAt
    }
  }
  await probeTcp(host, port, 8000)
  return { ok: true, entries: 0, sample: [], elapsedMs: Date.now() - startedAt }
}

/** 挂载前自检：配置里的凭据只用于这一次连接，不落盘。 */
async function probeRemote(config: RemoteMountConfig): Promise<RemoteProbeResult> {
  if (config.kind === 'local') throw new Error('本地目录不需要测试远程连接')
  if (config.kind === 'smb') {
    // 目录名留空 = 整台服务器：交给服务器级探测，别在这里要求补共享名
    const address = parseRemoteAddress('smb', config.uri)
    if (address.share === null || address.share.length === 0) return probeSmbServer(config)
  }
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
  const tSettings = Date.now()
  const settings = new SettingsStore(dataRoot.dataDir, {
    detectLocale: () => detectLocaleFrom(app.getLocale()),
  })
  bootSegment('设置加载（SettingsStore：读 settings.json/清洗/一次性迁移）', tSettings)
  // 凭据跟着「这台机器的用户」走，不跟着书库走：数据搬家不需要重输密码，
  // 但换机器时凭据不会跟着过去 —— 这是刻意的。
  const tCredentials = Date.now()
  const credentialStore = new CredentialStore(userDataDir)
  credentialStoreRef = credentialStore
  bootSegment('凭据存储初始化（CredentialStore）', tCredentials)
  /*
   * 局域网 Web 访问：协议桥先建空表，等下面各协议注册时把**同一个** handler
   * 函数塞进去（Web 侧不重新实现任何取文件逻辑）。
   */
  const webProtocols = new Map<string, (request: Request) => Response | Promise<Response>>()
  const webServer = new WebServer({
    settings: () => {
      const current = settings.get()
      return {
        enabled: current.webServerEnabled,
        port: current.webPort,
        bind: current.webBind,
        accessMode: current.webAccessMode
      }
    },
    getToken: () => credentialStore.get(WEB_TOKEN_CREDENTIAL_ID)?.password ?? null,
    saveToken: (token) => {
      credentialStore.set(WEB_TOKEN_CREDENTIAL_ID, { password: token })
      // set 在系统安全存储不可用时是静默不写的：读回来对不上就当失败
      return credentialStore.get(WEB_TOKEN_CREDENTIAL_ID)?.password === token
    },
    rendererDir: () => {
      const dir = path.join(app.getAppPath(), 'out', 'renderer')
      return fs.existsSync(path.join(dir, 'index.html')) ? dir : null
    },
    bridgeFile: () => {
      const file = path.join(app.getAppPath(), 'out', 'web', 'bridge.js')
      return fs.existsSync(file) ? file : null
    },
    protocols: webProtocols
  })
  // B7：应用锁。构造时按「设置开启 + 凭据存在」决定本次启动是否锁定；
  // 锁状态只在内存，退出应用后下次必然重新锁定。
  const appLock = new AppLockService({ settings, credentials: credentialStore })
  console.info(`[app-lock] enabled=${appLock.status().enabled} locked=${appLock.status().locked}`)
  const tCache = Date.now()
  const cacheRoot = resolveCacheRoot(dataRoot.dataDir, settings.get())
  console.info(`[cache] cacheDir=${cacheRoot.cacheDir} source=${cacheRoot.source}`)
  if (cacheRoot.warning !== null) console.warn(`[cache] ${cacheRoot.warning}`)
  await fsp.mkdir(cacheRoot.coversDir, { recursive: true })
  await fsp.mkdir(cacheRoot.remoteDir, { recursive: true })
  bootSegment('缓存目录准备（resolveCacheRoot + mkdir）', tCache)

  // 旧版封面目录 → 缓存根：**一次性**增量迁移，不再每次启动全量重写。
  // 这段必须留在建窗口之前（封面文件不在位时渲染层会判定「无封面」并重抽），
  // 但硬链接让它从 10s 级降到百毫秒级；搬过之后启动只 stat 一个标记文件。
  const legacyCoversDir = path.join(dataRoot.dataDir, 'covers')
  const tLegacyCovers = Date.now()
  let legacyMigrated: CoverMigrateSummary | null = null
  try {
    legacyMigrated = await migrateLegacyCoversOnce(
      legacyCoversDir,
      cacheRoot.coversDir,
      path.join(cacheRoot.cacheDir, LEGACY_COVERS_MARKER),
    )
    if (legacyMigrated !== null) {
      console.info(
        `[cache] 旧封面迁移完成：链接 ${legacyMigrated.linked}，复制 ${legacyMigrated.copied}，跳过 ${legacyMigrated.skipped}，失败 ${legacyMigrated.failed}，用时 ${legacyMigrated.ms}ms`,
      )
    }
  } catch (error) {
    console.warn('[cache] 搬迁旧封面失败（封面会重新抽取）：', error)
  } finally {
    bootSegment(
      legacyMigrated === null
        ? '旧封面迁移检查（标记已存在，仅 stat）'
        : `旧封面迁移（链接 ${legacyMigrated.linked}/复制 ${legacyMigrated.copied}）`,
      tLegacyCovers,
    )
  }

  // 恢复必须在任何 SQLite 连接打开之前落地：替换 db 与封面目录都是 rename。
  const tRestore = Date.now()
  try {
    if (applyPendingRestoreFiles(dataRoot.dataDir, cacheRoot.coversDir)) {
      console.info('[backup] 已完成待恢复快照的替换')
    }
  } catch (error) {
    console.error('[backup] 应用待恢复快照失败（继续使用当前库）：', error)
  } finally {
    bootSegment('待恢复快照应用（applyPendingRestoreFiles）', tRestore)
  }

  const tLibrary = Date.now()
  const store = new LibraryStore(dataRoot.dataDir, cacheRoot.cacheDir)
  // 书库首帧的硬依赖：渲染层 booted 要等 library:list。构造内部包含打开 SQLite、
  // 读全量书目、progress.json 解析，以及仅在旧 JSON 存在且 DB 未初始化时才跑的
  // JSON→SQLite 一次性迁移与读回校验（详见 libraryStore.ts）。本轮只允许改
  // index.ts，无法把构造内部再拆成 DB 打开 / 读全库 / JSON 解析三段；若本段慢，
  // 下一步需在 libraryStore.ts 内补计时（已在交付说明列出）。
  bootSegment('书库加载（LibraryStore：开库/读全量/进度/一次性迁移校验）', tLibrary)
  // 跨设备同步：默认关，配置好 WebDAV 后在设置页打开。它只读 store/settings，
  // 不参与扫描与阅读链路，初始化失败也不能影响书能不能打开。
  const tServices = Date.now()
  const syncService = new SyncService({
    store,
    settings,
    credentials: credentialStore,
    appVersion: app.getVersion()
  })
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
    broadcast(IPC.scanProgressEvent, progress)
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
    // 封面被删 / 换自定义封面 / 恢复原封面时，把远程首页缓存一起作废
    remoteInvalidateBook: (bookId) => remotePages.invalidateBook(bookId),
  })
  const scanner = new Scanner({
    store,
    getProvider,
    coverService: covers,
    emit: emitProgress,
    getFolderNamePattern: () => settings.get().folderNamePattern,
  })
  // 网络书库：目录清单 + HTTP 客户端 + 下载队列。都只依赖 store / scanner，
  // 不参与本地源扫描链路；目录连不上时书架照常可用。
  const catalogs = new CatalogStore(dataRoot.dataDir)
  const catalogClient = new CatalogClient(credentialStore)
  const downloads = new DownloadManager({
    dataDir: dataRoot.dataDir,
    catalogs,
    client: catalogClient,
    library: store,
    scanner,
    onProgress: (progress) => {
      broadcast(IPC.downloadsProgressEvent, progress)
    },
  })
  // 远程书库在线阅读：只缓存到 <cache>/remote-books，不写 library 表。
  const remoteBooks = new RemoteBookService({
    dataDir: dataRoot.dataDir,
    cacheDir: path.join(cacheRoot.remoteDir, 'remote-books'),
    catalogs,
    client: catalogClient,
    onProgress: (progress) => {
      broadcast(IPC.catalogsReadProgressEvent, progress)
    },
    onError: (message) => {
      console.warn('[remote-books]', message)
    },
  })
  const reader = new ReaderService(store, getProvider, remoteBooks)
  const comicSizes = new ComicSizeService(store, reader, path.join(__dirname, 'comicSizeWorker.js'))
  const pdf = new PdfToolService(reader, store, dataRoot.dataDir, getProvider)
  const novel = new NovelService(store, getProvider, remoteBooks, () => settings.get().readerTextRules)
  const globalSearch = new GlobalSearchService({
    store,
    novel,
    getProvider,
    cacheDir: cacheRoot.cacheDir,
    rulesSignature: () => JSON.stringify(settings.get().readerTextRules)
  })
  const ai = new AiService({
    settings: () => {
      const current = settings.get()
      return {
        enabled: current.aiEnabled,
        provider: current.aiProvider,
        baseUrl: current.aiBaseUrl,
        model: current.aiModel
      }
    },
    getKey: () => credentialStore.getAiApiKey()
  })
  const dictionary = new DictionaryService({
    settings: () => ({ dictionaryDir: settings.get().dictionaryDir })
  })
  const fileOps = new FileOpsService({
    store,
    getProvider,
    removeCover: async (bookId) => {
      await covers.remove(bookId)
    },
  })
  // ── B12：听书与互操作 ────────────────────────────────────────────────
  const audioTracks = new AudioTrackService(dataRoot.dataDir)
  const tts = new TtsService({
    settings: () => {
      const current = settings.get()
      return {
        engine: current.ttsEngine,
        edgeVoice: current.ttsEdgeVoice,
        openAiBaseUrl: current.ttsOpenAiBaseUrl,
        openAiModel: current.ttsOpenAiModel,
        openAiVoice: current.ttsOpenAiVoice,
      }
    },
    getKey: () => credentialStore.getTtsOpenAiKey(),
  })
  const notes = new NotesExportService({
    store,
    settings: () => {
      const current = settings.get()
      return {
        obsidianDir: current.notesObsidianDir,
        notionEnabled: current.notesNotionEnabled,
        notionParentId: current.notesNotionParentId,
      }
    },
    notionToken: () => credentialStore.getNotionToken(),
  })
  const translations = new TranslationStore(dataRoot.dataDir)
  const fonts = new FontService(dataRoot.dataDir)
  const comicOcr = new ComicOcrService()
  const opdsServer = new OpdsServer({
    store,
    covers,
    getProvider,
    settings: () => {
      const current = settings.get()
      return {
        enabled: current.opdsServerEnabled,
        bind: current.opdsBind,
        port: current.opdsPort,
        requireAuth: current.opdsRequireAuth,
        user: current.opdsUser,
      }
    },
    password: () => credentialStore.getOpdsPassword(),
  })
  // 20+ 个业务服务的构造（scanner/reader/covers/AI/词典/听书/OPDS…）。
  // 它们大多只存依赖引用；若实测本段仍慢，再在 index.ts 内逐服务细分计时。
  bootSegment('业务服务装配（sync/scanner/reader/covers/AI/…）', tServices)
  const tIpc = Date.now()
  webServerRef = webServer
  // 包一层作用域捕获：window.ts / plugins 直接用 ipcMain 注册的通道也镜像进 Web 注册表
  captureIpcMainRegistrations(() =>
    registerIpcHandlers({
      store,
      scanner,
      reader,
      comicSizes,
      pdf,
      novel,
      globalSearch,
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
      sync: syncService,
      catalogs,
      catalogClient,
      downloads,
      remoteBooks,
      credentials: credentialStore,
      ai,
      dictionary,
      appLock,
      audioTracks,
      tts,
      opdsServer,
      notes,
      translations,
      fonts,
      comicOcr,
      webServer
    }, { importer: new BookImporter(store, scanner), runtimeLog })
  )

  registerCoverProtocol(cacheRoot.coversDir, cacheRoot.remoteDir)
  registerComicProtocol(reader)
  registerFontProtocol(fonts)
  registerAudioProtocol(audioTracks, novel)
  // Web 协议桥：与 protocol.handle 用的是**同一个** handler 函数，不重新实现取文件逻辑
  webProtocols.set(COVER_SCHEME, (request) => handleCoverRequest(request, cacheRoot.coversDir, cacheRoot.remoteDir))
  webProtocols.set(LPCOMIC_SCHEME, (request) => handleComicRequest(request, reader))
  webProtocols.set(LPFONT_SCHEME, (request) => handleFontRequest(request, fonts))
  webProtocols.set(LPAUDIO_SCHEME, (request) => handleAudioRequest(request, audioTracks, novel))
  bootSegment('IPC 通道与自定义协议注册', tIpc)
  // OPDS 默认关闭；只有设置里显式开启才启动。它不参与书库首帧，统一挪到
  // 首帧后的空闲调度（见 scheduleAfterFirstFrame）；syncFromSettings 内部
  // 对 start 失败已有 catch，不会影响阅读。

  // ── 插件系统（v6）────────────────────────────────────────────────────────
  //
  // 装配顺序：注册 lpplugin:// → 建 manager → 注册 IPC → 建窗口；
  // 建目录 / 播种 / init() 全部放进后台链 pluginReady，不挡窗口与书库首帧。
  // 每一步都独立 try/catch：插件是**可选能力**，任何一步失败都只能降级（空列表 / 图标裂图），
  // 绝不能让「插件坏了」变成「书打不开」。
  const pluginsRoot = path.join(dataRoot.dataDir, 'plugins')

  // 协议只在渲染层请求插件资源时才读盘，目录尚未播种也不影响注册；窗口前同步完成。
  try {
    registerPluginProtocol(pluginsRoot)
    webProtocols.set(PLUGIN_SCHEME, (request) => handlePluginRequest(request, pluginsRoot))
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

  // 插件后台初始化链：建目录 → 播种内置插件 → 扫描 / activate。
  // 为什么可以不等：渲染层 booted 只等 sources/library/tags/collections/settings
  // 五个核心 IPC（见 renderer store/library.ts），书库首帧不依赖插件；主题下拉、
  // 插件设置、阅读器增强面板都是用户进入对应页面后才会问。
  // 失败兜底：整条链内部 try/catch，init 失败只 warn 并降级为空列表，不影响阅读。
  const pluginReady: Promise<void> = (async () => {
    try {
      await fsp.mkdir(pluginsRoot, { recursive: true })
      seedBuiltinPlugins(pluginsRoot)
    } catch (error) {
      console.warn('[plugin] 准备插件目录失败（内置插件本轮不可用）：', error)
    }
    const tInit = Date.now()
    try {
      await pluginManager.init()
      console.info(
        `[startup] 插件扫描/初始化完成：init ${Date.now() - tInit}ms，累计 ${Date.now() - BOOT_AT}ms，共 ${pluginManager.list().length} 个插件`,
      )
    } catch (error) {
      // manager.init 内部已逐插件兜错，走到这里说明是目录级故障 → 整体降级为空列表
      console.warn('[plugin] 插件系统初始化失败，已降级为空列表：', error)
    }
  })()

  // 先注册通道再让窗口加载：init 期间渲染层调 plugins:* 不会拿到空数组，
  // 而是经 createPluginReadyProxy 挂到 pluginReady，init 结束后拿到完整列表
  // （设置页主题下拉因此不会出现「加载中 → 空」的空档；主题 QA 同理）。
  // pluginsRoot 一并传进去：`plugins:open-dir` 要打开它，而 manager 的公开面不该为
  // 一个 shell 动作长出 getter（详见 plugins/ipc.ts 的注释）。
  // plugins:* 通道直接用 ipcMain（不经 createHandle）：包一层捕获，把它们也镜像进
  // Web 注册表 —— plugins.invoke 会传整页图片字节，Web 侧必须能走到同一个 handler。
  captureIpcMainRegistrations(() => {
    registerPluginIpc(createPluginReadyProxy(pluginManager, pluginReady), pluginsRoot)
  })

  // 窗口创建：renderer 立刻开始加载，插件 init 与渲染层加载并行。
  const tWindow = Date.now()
  mainWindow = createMainWindow()
  bootSegment('窗口创建（loadFile 已发起；首帧另计）', tWindow)

  // 托盘必须在 app.whenReady() 之后创建（bootstrap 本身就跑在 ready 之后），
  // 开发态同样创建。createAppTray 内部已吞掉图标 / 菜单异常并打 [tray] 日志，
  // 这里再包一层兜底：托盘失败绝不能拖垮启动。
  try {
    appTray = createAppTray(() => mainWindow)
  } catch (error) {
    console.warn('[tray] 初始化失败（不影响启动）：', error)
  }
  console.info(
    `[startup] 主进程装配完成：累计 ${Date.now() - BOOT_AT}ms（窗口已创建；插件初始化与网络任务在后台/首帧后继续）`,
  )
  scheduleCoverCompaction(mainWindow, store, covers, cacheRoot.coversDir)
  scheduleStaleRescan(store, scanner)

  // 首帧后再启动不参与书库可点的网络 / 同步任务（各自内部已有失败兜底）：
  //  - webServer：局域网监听。必须在全部 IPC 注册完成后才起（上面两处
  //    captureIpcMainRegistrations 已同步跑完），但监听本身不挡首屏；
  //  - opdsServer：默认关闭，syncFromSettings 内部对 start 失败有 catch；
  //  - syncService：自动同步首次联网 tick 内部还有 8s 延迟，失败不影响本地阅读。
  scheduleAfterFirstFrame(mainWindow, [
    () => void webServer.syncFromSettings(),
    () => void opdsServer.syncFromSettings(),
    () => {
      try {
        syncService.startAuto()
      } catch (error) {
        console.warn('[sync] 自动同步调度启动失败（不影响本地阅读）：', error)
      }
    },
  ])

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
    // 托盘随退出销毁（Electron 正常也会回收，显式销毁避免退出瞬间残留图标）。
    appTray?.destroy()
    // 同步落盘，避免退出瞬间丢最后几次翻页进度
    downloads.flush()
    remoteBooks.flush()
    void comicSizes.close()
    store.close()
    settings.close()
    syncService.dispose()
    transcoder.dispose()
    // 插件实例先释放：插件的 deactivate 可能还想写配置，必须早于进程退出。
    // init 已后台化：若退出时 init 仍在跑，这里**不 await**（await 会让退出被
    // 慢插件卡住，违背「不能卡住退出」）。插件配置写的是独立的
    // plugins/<id>/config.json，disposeAll 本身不写状态，与上面已同步关闭的
    // library/settings SQLite 不共享文件，因此不会抢进度 flush、不会丢书库数据。
    pluginManager.disposeAll()
    void reader.closeAll()
    void novel.closeAll()
    void opdsServer.stop()
    void webServer.stop()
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
  const revealMainWindow = (): void => {
    if (mainWindow === null || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  }
  app.on('second-instance', () => {
    if (mainWindow !== null) {
      revealMainWindow()
      return
    }
    // 主实例还在 bootstrap（窗口没建）。以前这里直接 return，用户连点第二次
    // 完全没反馈；现在等窗口出来立刻把它顶到前面。
    const timer = setInterval(() => {
      if (mainWindow === null) return
      clearInterval(timer)
      revealMainWindow()
    }, 200)
    timer.unref?.()
    const giveUp = setTimeout(() => clearInterval(timer), 60_000)
    giveUp.unref?.()
  })

  app
    .whenReady()
    .then(bootstrap)
    .catch((error: unknown) => {
      console.error('[main] 启动失败：', error)
      app.quit()
    })
}
