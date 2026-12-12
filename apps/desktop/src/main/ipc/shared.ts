/**
 * IPC 公共层：上下文类型、统一包装器、参数校验器。
 *
 * 每个域（library / settings / reading / data …）各自一个文件，只写自己的 handler；
 * 这里放的是它们**都要用**的东西，所以本文件不允许出现任何业务分支。
 *
 * 铁律（与拆分前一致）：
 *  - channel 名一律取 IPC.* 常量，不在两侧硬编码字符串。
 *  - 每个 handler 都包 try/catch，抛出的 message 面向用户可读（中文），
 *    任何异常都不得让主进程崩溃。
 *  - 参数在这里做最后一道校验，业务层假设入参合法。
 */

import type { IpcMainInvokeEvent } from 'electron'
import { ipcMain } from 'electron'
import type {
  BookKind,
  BookMetaPatch,
  BookProgress,
  CollectionRule,
  FileSystemProvider,
  RemoteMountConfig,
  RemoteProbeResult,
  ScanProgress,
  SourceRecord
} from '@reader/core'
import type { LibraryStore } from '../store/libraryStore'
import type { SettingsStore } from '../store/settingsStore'
import type { CacheRootInfo } from '../store/cacheRoot'
import type { Scanner } from '../library/scanner'
import type { ReaderService } from '../library/readerService'
import type { PdfToolService } from '../library/pdfTools'
import type { NovelService } from '../library/novelService'
import type { GlobalSearchService } from '../library/globalSearch'
import type { CoverService } from '../covers/coverService'
import type { RemotePageCache } from '../covers/remotePageCache'
import type { FileOpsService } from '../library/fileOps'
import type { DataRootInfo } from '../store/dataRoot'
import type { SyncService } from '../sync/syncService'
import type { CredentialStore } from '../store/credentialStore'
import type { CatalogStore } from '../opds/catalogStore'
import type { CatalogClient } from '../opds/catalogClient'
import type { DownloadManager } from '../opds/downloadManager'
import type { RemoteBookService } from '../opds/remoteBookService'
import type { AiService } from '../ai/aiService'
import type { DictionaryService } from '../dictionary/dictionaryService'
import type { AppLockService } from '../security/appLockService'
import type { AudioTrackService } from '../audio/audioTrackService'
import type { TtsService } from '../tts/ttsService'
import type { OpdsServer } from '../opds/opdsServer'
import type { NotesExportService } from '../notes/notesExportService'
import type { TranslationStore } from '../library/translationStore'
import type { FontService } from '../fonts/fontService'
import type { ComicOcrService } from '../comic/comicOcrService'
import type { ComicSizeService } from '../comic/comicSizeService'
import type { WebServer } from '../web/webServer'
import { recordWebIpcRegistration, type WebIpcListener } from '../web/ipcRegistry'

export interface IpcContext {
  store: LibraryStore
  scanner: Scanner
  reader: ReaderService
  /** 漫画页尺寸缓存：后台按图片头懒算，结果落 SQLite */
  comicSizes: ComicSizeService
  pdf: PdfToolService
  novel: NovelService
  /** B9：全库全文检索（索引是可重建缓存） */
  globalSearch: GlobalSearchService
  covers: CoverService
  /** 远程源的第一页缓存：扫描后后台补，不阻塞扫描 */
  remotePages: RemotePageCache
  dataRoot: DataRootInfo
  settings: SettingsStore
  cacheRoot: CacheRootInfo
  fileOps: FileOpsService
  /** userData 根（窗口状态等宿主文件用它；指针位置由 dataRoot 决定） */
  userDataDir: string
  getProvider: (source: SourceRecord) => FileSystemProvider
  /** 丢掉某个源的 Provider 缓存（换凭据重挂 / 移除源时必须调） */
  forgetProvider: (sourceId: string) => void
  /** 清掉某个源落盘的凭据（移除源时必须调，否则 credentials.json 留孤儿） */
  dropCredential: (sourceId: string) => void
  /** 挂载远程源：返回建好的 source 记录 */
  mountRemote: (config: RemoteMountConfig) => Promise<SourceRecord>
  /** 修改已挂载的远程源：先探测成功再返回新记录（同一 source id） */
  editRemoteMount: (existing: SourceRecord, config: RemoteMountConfig) => Promise<SourceRecord>
  /** 挂载前自检（列根目录） */
  probeRemote: (config: RemoteMountConfig) => Promise<RemoteProbeResult>
  /** 挂载后自检（用已存凭据重连） */
  probeSource: (sourceId: string) => Promise<RemoteProbeResult>
  emitProgress: (progress: ScanProgress) => void
  /** 跨设备同步（WebDAV）：状态 / 立即同步 / 测试 / 凭据 */
  sync: SyncService
  /** 网络书库：目录清单、HTTP 客户端、下载队列 */
  catalogs: CatalogStore
  catalogClient: CatalogClient
  downloads: DownloadManager
  /** 远程书库在线阅读：临时缓存 + 不落库的进度索引 */
  remoteBooks: RemoteBookService
  /** 目录密码 / API key 与远程挂载共用同一个 safeStorage 库，key 前缀区分 */
  credentials: CredentialStore
  /** B6：可选 AI（OpenAI 兼容接口） */
  ai: AiService
  /** B6：本地词典 */
  dictionary: DictionaryService
  /** B7：应用锁（PIN 哈希在 credentials，锁状态只在内存） */
  appLock: AppLockService
  /** B12：书籍级本地音轨（侧车 JSON，音频不入库） */
  audioTracks: AudioTrackService
  /** B12：Edge / OpenAI 兼容 TTS */
  tts: TtsService
  /** B12：只读 OPDS 服务端 */
  opdsServer: OpdsServer
  /** B12：Obsidian / Notion 笔记导出 */
  notes: NotesExportService
  /** B13：批量翻译的译文仓库（只存译文，不覆盖原文） */
  translations: TranslationStore
  /** B14：自定义字体库 */
  fonts: FontService
  /** B13：可选漫画 OCR（Windows 内置，不下载模型） */
  comicOcr: ComicOcrService
  /** 局域网 Web 访问：浏览器与桌面端共用同一套 handler */
  webServer: WebServer
}

export function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message
  return String(error)
}

/** 后台队列的节流等待（封面缓存 / 暂停轮询） */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 只读 IPC 的「短 TTL + 同参数 in-flight 合并 + 数据版本失效」缓存。
 *
 * - 同一 key 的并发调用只执行一次 producer（统计页一次挂载并发 4 个 IPC 时，
 *   stats 与 achievements 共享同一次聚合）；
 * - TTL 内直接返回缓存；`revision()` 返回值变化（写路径 bump）时立即失效，
 *   TTL 只是兜底，不能替代真实写路径上的版本递增；
 * - producer 抛错时清掉 in-flight，下一次调用可以重试，不会缓存 rejected promise。
 *
 * 缓存值会被多个 IPC 调用共享引用；IPC 边界本来就会结构化克隆，调用方不得
 * 原地修改返回对象。
 */
export interface TtlInflightCacheOptions<K> {
  ttlMs: number
  /** 数据版本：通常是 store 暴露的 revision getter；变化即视为过期。 */
  revision?: () => number | string
  /** 自定义 key 序列化；默认 JSON.stringify。 */
  keyOf?: (key: K) => string
}

export class TtlInflightCache<K, V> {
  private readonly entries = new Map<
    string,
    { value: V; at: number; rev: number | string | undefined }
  >()
  private readonly inflight = new Map<string, Promise<V>>()

  constructor(private readonly options: TtlInflightCacheOptions<K>) {}

  get(key: K, producer: () => V | Promise<V>): Promise<V> {
    const cacheKey = this.options.keyOf ? this.options.keyOf(key) : JSON.stringify(key)
    const now = Date.now()
    const rev = this.options.revision?.()
    const hit = this.entries.get(cacheKey)
    if (
      hit !== undefined &&
      now - hit.at <= this.options.ttlMs &&
      hit.rev === rev
    ) {
      return Promise.resolve(hit.value)
    }

    const flying = this.inflight.get(cacheKey)
    if (flying !== undefined) return flying

    const promise = Promise.resolve()
      .then(producer)
      .then((value) => {
        this.entries.set(cacheKey, {
          value,
          at: Date.now(),
          rev: this.options.revision?.()
        })
        this.inflight.delete(cacheKey)
        return value
      })
      .catch((error: unknown) => {
        this.inflight.delete(cacheKey)
        throw error
      })
    this.inflight.set(cacheKey, promise)
    return promise
  }

  /** 主动清空（一般由 revision 变化自动失效；显式调用用于无法挂版本的写路径）。 */
  invalidate(): void {
    this.entries.clear()
  }
}

/**
 * `ipcMain.handle` 的两种包装。
 *
 * - `handle`：普通通道，handler 只收参数。
 * - `handleWithEvent`：需要向发起方 `webContents` 推事件（迁移进度）或校验来源窗口时用。
 *
 * 两者都把任何异常收敛为「一条可读的中文 message」再抛给渲染层，
 * 所以主进程永远不因 IPC 抛异常而崩。
 *
 * 另外：注册时**同时**把 listener 镜像进 `web/ipcRegistry`，局域网 Web 访问
 * 用同一个 listener 处理浏览器请求 —— 域文件一行都不用改。
 */
export interface IpcHandle {
  handle(channel: string, fn: (...args: unknown[]) => unknown): void
  handleWithEvent(
    channel: string,
    fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
  ): void
}

export function createHandle(): IpcHandle {
  const handle: IpcHandle['handle'] = (channel, fn) => {
    const listener = async (_event: IpcMainInvokeEvent, ...args: unknown[]): Promise<unknown> => {
      try {
        return await fn(...args)
      } catch (error) {
        throw new Error(messageOf(error))
      }
    }
    recordWebIpcRegistration({ channel, kind: 'invoke', listener: listener as unknown as WebIpcListener })
    ipcMain.handle(channel, listener)
  }
  const handleWithEvent: IpcHandle['handleWithEvent'] = (channel, fn) => {
    const listener = async (event: IpcMainInvokeEvent, ...args: unknown[]): Promise<unknown> => {
      try {
        return await fn(event, ...args)
      } catch (error) {
        throw new Error(messageOf(error))
      }
    }
    recordWebIpcRegistration({ channel, kind: 'invoke', listener: listener as unknown as WebIpcListener })
    ipcMain.handle(channel, listener)
  }
  return { handle, handleWithEvent }
}

/* ───────────────────────── 校验器 ───────────────────────── */

export function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`参数 ${field} 无效`)
  return value
}

export function requireBookKind(value: unknown): BookKind {
  if (value === 'comic' || value === 'novel' || value === 'unsupported') return value
  throw new Error('参数 kind 无效：只能是 comic / novel / unsupported')
}

export function requireProgress(value: unknown): Omit<BookProgress, 'updatedAt'> {
  if (typeof value !== 'object' || value === null) throw new Error('参数 progress 无效')
  const raw = value as Record<string, unknown>
  const permille = raw['permille']
  const pageIndex = raw['pageIndex']
  const charOffset = raw['charOffset']
  if (typeof permille !== 'number' || !Number.isFinite(permille)) throw new Error('进度 permille 必须是有限数字')
  return {
    permille,
    pageIndex: typeof pageIndex === 'number' && Number.isFinite(pageIndex) ? pageIndex : 0,
    charOffset: typeof charOffset === 'number' && Number.isFinite(charOffset) ? charOffset : 0,
  }
}

/**
 * 元信息 patch 校验：只收白名单字段，其余忽略。
 * 真正的清洗（去重 / 限长 / 限量）在 store.updateMeta 里做，这里只保证形状正确，
 * 避免把 undefined / 函数 / 嵌套对象放进结构化克隆通道。
 */
export function requireMetaPatch(value: unknown): BookMetaPatch {
  if (typeof value !== 'object' || value === null) throw new Error('参数 patch 无效')
  const raw = value as Record<string, unknown>
  const patch: BookMetaPatch = {}
  if ('tags' in raw) {
    if (!Array.isArray(raw['tags'])) throw new Error('标签必须是字符串数组')
    patch.tags = (raw['tags'] as unknown[]).filter((tag): tag is string => typeof tag === 'string')
  }
  if ('tagIds' in raw) {
    if (!Array.isArray(raw['tagIds'])) throw new Error('标签 ID 必须是字符串数组')
    patch.tagIds = (raw['tagIds'] as unknown[]).filter((id): id is string => typeof id === 'string')
  }
  if ('author' in raw) {
    if (raw['author'] !== null && typeof raw['author'] !== 'string') throw new Error('作者必须是字符串或 null')
    patch.author = raw['author'] as string | null
  }
  if ('series' in raw) {
    if (raw['series'] !== null && typeof raw['series'] !== 'string') throw new Error('系列必须是字符串或 null')
    patch.series = raw['series'] as string | null
  }
  if ('seriesIndex' in raw) {
    const index = raw['seriesIndex']
    if (index !== null && (typeof index !== 'number' || !Number.isFinite(index))) {
      throw new Error('卷号必须是数字或 null')
    }
    patch.seriesIndex = index as number | null
  }
  if ('rating' in raw) {
    const rating = raw['rating']
    if (rating !== null && (typeof rating !== 'number' || !Number.isFinite(rating))) {
      throw new Error('评分必须是数字或 null')
    }
    patch.rating = rating as number | null
  }
  if ('review' in raw) {
    if (raw['review'] !== null && typeof raw['review'] !== 'string') {
      throw new Error('书评必须是字符串或 null')
    }
    patch.review = raw['review'] as string | null
  }
  if ('readingStatus' in raw) {
    const status = raw['readingStatus']
    if (
      status !== null &&
      status !== 'unread' &&
      status !== 'reading' &&
      status !== 'finished' &&
      status !== 'paused'
    ) {
      throw new Error('阅读状态无效')
    }
    patch.readingStatus = status as BookMetaPatch['readingStatus']
  }
  if (Object.keys(patch).length === 0) throw new Error('patch 里没有任何可更新的字段')
  return patch
}

/** 合集规则校验：kind 走白名单，避免把任意对象塞进结构化克隆通道。 */
export function requireRule(value: unknown): CollectionRule | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object') throw new Error('参数 rule 无效')
  const raw = value as Record<string, unknown>
  const kind = raw['kind']
  const ruleValue = raw['value']
  if (kind === 'rating') {
    const rating = typeof ruleValue === 'number' ? ruleValue : Number(ruleValue)
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error('评分规则必须是 1–5')
    return { kind: 'rating', value: rating }
  }
  if (typeof ruleValue !== 'string') throw new Error('参数 rule 无效')
  if (kind === 'kind') {
    if (ruleValue !== 'comic' && ruleValue !== 'novel' && ruleValue !== 'unsupported') {
      throw new Error('参数 rule 无效')
    }
    return { kind: 'kind', value: ruleValue }
  }
  if (kind === 'tag' || kind === 'source' || kind === 'series' || kind === 'author') {
    return { kind, value: ruleValue }
  }
  if (kind === 'reading') {
    if (
      ruleValue !== 'unread' &&
      ruleValue !== 'reading' &&
      ruleValue !== 'finished' &&
      ruleValue !== 'paused'
    ) {
      throw new Error('参数 rule 无效')
    }
    return { kind: 'reading', value: ruleValue }
  }
  throw new Error('参数 rule 无效')
}

export function requireStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) throw new Error(`参数 ${field} 必须是字符串数组`)
  return (value as unknown[]).filter((item): item is string => typeof item === 'string')
}

/** 批量文件操作的 id 列表：去重、拒绝空列表、设上限，避免一次误删整库。 */
export function requireBookIds(value: unknown, action: string, max = 5000): string[] {
  if (!Array.isArray(value)) throw new Error(`${action}需要书目 id 数组`)
  const ids = value
    .map((item) => requireString(item, 'bookId'))
    .filter((item, index, list) => list.indexOf(item) === index)
  if (ids.length === 0) throw new Error('没有选中任何书')
  if (ids.length > max) throw new Error(`一次最多${action} ${max} 本`)
  return ids
}

/** 封面字节：renderer 传过来的是 Uint8Array（结构化克隆后仍是），其余一律拒绝。 */
export function requireBytes(value: unknown, field: string): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
  }
  throw new Error(`参数 ${field} 无效：需要二进制数据`)
}

export function requireIndex(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('参数 index 无效')
  return Math.trunc(value)
}

const MEDIA_TYPE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

/** mediaType 只用于推断扩展名；推断不出就按 jpg 交给 nativeImage 重新编码。 */
export function extensionForMediaType(mediaType: string): string {
  return MEDIA_TYPE_EXTENSIONS[mediaType.toLowerCase()] ?? 'jpg'
}
