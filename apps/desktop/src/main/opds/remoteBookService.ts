/**
 * 远程书库「不落库阅读」。
 *
 * 目标：浏览网络书库时可以直接打开一本书，但**不写 library 表**、不出现在书架。
 * 文件按需缓存到 `<缓存根>/remote-books/`，索引写在 `<数据目录>/remote-books.json`，
 * 这样断网重启后仍能从「已缓存」里重新打开。
 *
 * 进度有两条线：
 *  - 本地进度立即写入索引，任何网络失败都不影响阅读；
 *  - Komga / Kavita 额外做一次防抖回写，失败只记 lastError，不弹错、不阻断翻页。
 *
 * 临时书通过 TransientBookSource 借给 ReaderService / NovelService；缓存目录本身
 * 用 LocalProvider 读，所以页源、PDF 整包读取、小说解析都不需要第二套实现。
 */

import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import type {
  BookFormat,
  BookItem,
  BookKind,
  BookProgress,
  FileSystemProvider
} from '@reader/core'
import type {
  CatalogRecord,
  RemoteBookCachedItem,
  RemoteBookPrepareResult,
  RemoteBookProgress,
  RemoteBookRequest
} from '../../shared/ipc'
import { createLocalProvider, type LocalProvider } from '../providers/localProvider'
import type { TransientBookSource } from '../library/transientBooks'
import type { CatalogClient } from './catalogClient'
import type { CatalogStore } from './catalogStore'

const STATE_FILE = 'remote-books.json'
const STATE_VERSION = 1
const MAX_REMOTE_BOOK_BYTES = 4 * 1024 * 1024 * 1024
const PROGRESS_SYNC_DELAY_MS = 600
const PROGRESS_EVENT_INTERVAL_MS = 120

interface RemoteBookRecord {
  id: string
  catalogId: string
  entryId: string
  title: string
  author: string | null
  summary: string | null
  coverUrl: string | null
  url: string
  extension: string
  fileName: string
  sizeBytes: number
  pageCount: number | null
  createdAt: number
  cachedAt: number | null
  progress: BookProgress | null
  progressSyncedAt: number | null
  lastError: string | null
}

interface RemoteBooksFile {
  version: number
  books: RemoteBookRecord[]
}

export interface RemoteBookServiceOptions {
  dataDir: string
  cacheDir: string
  catalogs: CatalogStore
  client: CatalogClient
  onProgress?: (progress: RemoteBookProgress) => void
  onError?: (message: string) => void
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function safeExtension(value: string): string {
  const clean = value.trim().toLowerCase().replace(/^\./, '')
  return /^[a-z0-9]{1,8}$/.test(clean) ? clean : 'bin'
}

function formatFor(extension: string): BookFormat {
  if (extension === 'cbz') return 'cbz'
  if (extension === 'zip') return 'zip'
  if (extension === 'pdf') return 'pdf'
  if (extension === 'epub') return 'epub'
  if (extension === 'mobi') return 'mobi'
  if (extension === 'azw3') return 'azw3'
  if (extension === 'txt') return 'txt'
  if (extension === 'tar') return 'tar'
  if (extension === 'cbt') return 'cbt'
  if (extension === 'pptx' || extension === 'pptm') return 'pptx'
  if (extension === 'ppt') return 'ppt'
  if (extension === 'rtf') return 'rtf'
  if (extension === 'mhtml' || extension === 'mht') return 'mhtml'
  if (extension === 'umd') return 'umd'
  if (extension === 'chm') return 'chm'
  if (extension === 'djvu' || extension === 'djv') return 'djvu'
  if (extension === 'jpg' || extension === 'jpeg' || extension === 'png' || extension === 'webp') return 'image'
  return 'unknown'
}

function kindFor(format: BookFormat): BookKind {
  if (
    format === 'epub' ||
    format === 'mobi' ||
    format === 'azw3' ||
    format === 'txt' ||
    format === 'pptx' ||
    format === 'ppt' ||
    format === 'rtf' ||
    format === 'mhtml' ||
    format === 'umd' ||
    format === 'chm'
  ) {
    return 'novel'
  }
  if (format === 'unknown') return 'unsupported'
  return 'comic'
}

function remoteBookId(catalogId: string, entryId: string): string {
  const hash = createHash('sha1').update(`${catalogId}\n${entryId}`).digest('hex').slice(0, 16)
  return `remote-${hash}`
}

function isProgress(value: unknown): value is BookProgress {
  if (typeof value !== 'object' || value === null) return false
  const row = value as Record<string, unknown>
  return (
    typeof row['permille'] === 'number' &&
    typeof row['pageIndex'] === 'number' &&
    typeof row['charOffset'] === 'number' &&
    typeof row['updatedAt'] === 'number'
  )
}

export class RemoteBookService implements TransientBookSource {
  private readonly dataDir: string
  private readonly cacheDir: string
  private readonly stateFile: string
  private readonly tempFile: string
  private readonly catalogs: CatalogStore
  private readonly client: CatalogClient
  private readonly provider: LocalProvider
  private readonly onProgress: ((progress: RemoteBookProgress) => void) | undefined
  private readonly onError: ((message: string) => void) | undefined
  private readonly records = new Map<string, RemoteBookRecord>()
  private readonly preparing = new Map<string, Promise<RemoteBookPrepareResult>>()
  private readonly syncTimers = new Map<string, NodeJS.Timeout>()
  private writeChain: Promise<void> = Promise.resolve()
  private saveTimer: NodeJS.Timeout | null = null
  private disposed = false

  constructor(options: RemoteBookServiceOptions) {
    this.dataDir = path.resolve(options.dataDir)
    this.cacheDir = path.resolve(options.cacheDir)
    this.stateFile = path.join(this.dataDir, STATE_FILE)
    this.tempFile = `${this.stateFile}.tmp`
    this.catalogs = options.catalogs
    this.client = options.client
    this.onProgress = options.onProgress
    this.onError = options.onError
    this.provider = createLocalProvider(this.cacheDir, 'lp://remote/')
    fs.mkdirSync(this.cacheDir, { recursive: true })
    this.load()
  }

  /* ── TransientBookSource ─────────────────────────────────────────── */

  getBook(bookId: string): BookItem | null {
    const record = this.records.get(bookId)
    return record === undefined ? null : this.bookOf(record)
  }

  providerFor(book: BookItem): FileSystemProvider | null {
    return book.sourceId.startsWith('remote:') ? this.provider : null
  }

  notePageCount(bookId: string, pageCount: number): void {
    const record = this.records.get(bookId)
    if (record === undefined) return
    const next = Math.max(0, Math.trunc(pageCount))
    if (record.pageCount === next) return
    record.pageCount = next
    this.scheduleSave()
  }

  /* ── 打开 / 缓存 ─────────────────────────────────────────────────── */

  prepare(request: RemoteBookRequest): Promise<RemoteBookPrepareResult> {
    const id = remoteBookId(request.catalogId, request.entryId)
    const existing = this.preparing.get(id)
    if (existing !== undefined) return existing
    const task = this.prepareInner(id, request).finally(() => {
      this.preparing.delete(id)
    })
    this.preparing.set(id, task)
    return task
  }

  private async prepareInner(id: string, request: RemoteBookRequest): Promise<RemoteBookPrepareResult> {
    const catalog = this.catalogs.get(request.catalogId)
    if (catalog === null) throw new Error('网络书库不存在，可能已被移除')

    const extension = safeExtension(request.extension)
    const format = formatFor(extension)
    if (format === 'unknown') throw new Error(`暂不支持在线阅读 .${extension} 文件`)

    const now = Date.now()
    const record: RemoteBookRecord = this.records.get(id) ?? {
      id,
      catalogId: request.catalogId,
      entryId: request.entryId,
      title: request.title,
      author: request.author ?? null,
      summary: request.summary ?? null,
      coverUrl: request.coverUrl ?? null,
      url: request.url,
      extension,
      fileName: `${id}.${extension}`,
      sizeBytes: 0,
      pageCount: null,
      createdAt: now,
      cachedAt: null,
      progress: null,
      progressSyncedAt: null,
      lastError: null
    }
    // 同一本书的元信息可能被服务端改过；地址 / 标题以本次浏览为准。
    record.title = request.title
    record.author = request.author ?? null
    record.summary = request.summary ?? null
    record.coverUrl = request.coverUrl ?? null
    record.url = request.url
    record.extension = extension
    record.fileName = `${id}.${extension}`
    this.records.set(id, record)
    this.scheduleSave()

    if (await this.isCached(record)) {
      if (record.cachedAt === null) {
        record.cachedAt = now
        this.scheduleSave()
      }
      return { book: this.bookOf(record), cached: true, offline: false, warning: null }
    }

    try {
      const downloaded = await this.download(record)
      record.sizeBytes = downloaded.bytes
      record.cachedAt = Date.now()
      record.lastError = null
      this.scheduleSave()
      return { book: this.bookOf(record), cached: false, offline: false, warning: null }
    } catch (error) {
      // 下载失败但旧缓存还在（例如上一版文件）——照常读，明确告诉用户是离线缓存。
      if (await this.isCached(record)) {
        return {
          book: this.bookOf(record),
          cached: true,
          offline: true,
          warning: `网络不可用，已打开本地缓存：${messageOf(error)}`
        }
      }
      record.lastError = messageOf(error)
      this.scheduleSave()
      throw new Error(`缓存远程书失败：${messageOf(error)}`)
    }
  }

  private async download(record: RemoteBookRecord): Promise<{ bytes: number }> {
    const catalog = this.catalogs.get(record.catalogId)
    if (catalog === null) throw new Error('网络书库不存在')
    const target = path.join(this.cacheDir, record.fileName)
    const part = `${target}.part`
    await fsp.mkdir(this.cacheDir, { recursive: true })
    await fsp.rm(part, { force: true })
    // 之前失败留下的零字节 / 半文件不能挡住 rename（Windows 不覆盖已存在目标）。
    await fsp.rm(target, { force: true }).catch(() => undefined)

    const response = await this.client.openDownload(catalog, record.url)
    if (response.status === 416) throw new Error('服务器返回的文件范围无效')
    if (response.body === null) throw new Error('服务器返回了空文件')
    const lengthHeader = response.headers.get('content-length')
    const total = lengthHeader === null ? 0 : Number(lengthHeader)
    if (Number.isFinite(total) && total > MAX_REMOTE_BOOK_BYTES) {
      throw new Error(`文件超过 ${Math.round(MAX_REMOTE_BOOK_BYTES / 1024 ** 3)} GB，请先下载到本地书库`)
    }

    const out = fs.createWriteStream(part)
    const reader = response.body.getReader()
    let received = 0
    let lastEvent = 0
    let streamError: Error | null = null
    out.on('error', (error: Error) => {
      streamError = error
    })
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value === undefined) continue
        if (streamError !== null) throw streamError
        received += value.byteLength
        if (received > MAX_REMOTE_BOOK_BYTES) throw new Error('文件超过大小上限')
        if (!out.write(Buffer.from(value))) {
          await new Promise<void>((resolve, reject) => {
            const onDrain = (): void => {
              out.off('error', onError)
              resolve()
            }
            const onError = (error: Error): void => {
              out.off('drain', onDrain)
              reject(error)
            }
            out.once('drain', onDrain)
            out.once('error', onError)
          })
        }
        const now = Date.now()
        if (now - lastEvent >= PROGRESS_EVENT_INTERVAL_MS) {
          lastEvent = now
          this.onProgress?.({ bookId: record.id, receivedBytes: received, totalBytes: total })
        }
      }
      const endError = await new Promise<Error | null>((resolve) => {
        out.end((error?: Error | null) => resolve(error ?? null))
      })
      if (endError !== null) throw endError
      if (streamError !== null) throw streamError
      await fsp.rename(part, target)
      this.onProgress?.({ bookId: record.id, receivedBytes: received, totalBytes: total })
      return { bytes: received }
    } catch (error) {
      await new Promise<void>((resolve) => {
        if (out.closed) {
          resolve()
          return
        }
        out.once('close', () => resolve())
        out.destroy()
      }).catch(() => undefined)
      // 取消 / 断网：先截断再删，避免留下半个可误读文件（Electron 的删除可能延迟）
      try {
        await fsp.truncate(part, 0)
        await fsp.unlink(part)
      } catch {
        // 文件可能还没创建；忽略
      }
      throw error
    } finally {
      reader.releaseLock()
    }
  }

  async openCached(bookId: string): Promise<BookItem> {
    const record = this.records.get(bookId)
    if (record === undefined) throw new Error('这本书不在远程缓存里')
    if (!(await this.isCached(record))) throw new Error('远程缓存已被清理，请联网后重新打开')
    return this.bookOf(record)
  }

  async cached(): Promise<RemoteBookCachedItem[]> {
    const out: RemoteBookCachedItem[] = []
    for (const record of this.records.values()) {
      if (!(await this.isCached(record))) continue
      const catalog = this.catalogs.get(record.catalogId)
      out.push({
        book: this.bookOf(record),
        catalogId: record.catalogId,
        catalogLabel: catalog?.label ?? '已移除的网络书库',
        cachedAt: record.cachedAt,
        progressSyncedAt: record.progressSyncedAt,
        lastError: record.lastError
      })
    }
    out.sort((left, right) => (right.cachedAt ?? 0) - (left.cachedAt ?? 0))
    return out
  }

  /* ── 进度 ───────────────────────────────────────────────────────── */

  isRemote(bookId: string): boolean {
    return this.records.has(bookId)
  }

  saveProgress(bookId: string, progress: Omit<BookProgress, 'updatedAt'>): void {
    const record = this.records.get(bookId)
    if (record === undefined) return
    record.progress = {
      permille: Math.max(0, Math.min(1000, Math.trunc(progress.permille))),
      pageIndex: Math.max(0, Math.trunc(progress.pageIndex)),
      charOffset: Math.max(0, Math.trunc(progress.charOffset)),
      updatedAt: Date.now()
    }
    this.scheduleSave()
    this.scheduleSync(record)
  }

  /** 打开后拿到真实页数：进度回写需要它判断 completed / 夹紧页码。 */
  setPageCount(bookId: string, pageCount: number): void {
    this.notePageCount(bookId, pageCount)
  }

  private scheduleSync(record: RemoteBookRecord): void {
    const existing = this.syncTimers.get(record.id)
    if (existing !== undefined) clearTimeout(existing)
    const timer = setTimeout(() => {
      this.syncTimers.delete(record.id)
      void this.syncProgress(record)
    }, PROGRESS_SYNC_DELAY_MS)
    this.syncTimers.set(record.id, timer)
  }

  private async syncProgress(record: RemoteBookRecord): Promise<void> {
    const catalog = this.catalogs.get(record.catalogId)
    if (catalog === null) {
      record.lastError = '网络书库已移除，进度只保留在本地'
      this.scheduleSave()
      return
    }
    if (record.progress === null) return
    try {
      const supported = await this.client.writeProgress(
        catalog,
        record.entryId,
        record.progress,
        record.pageCount ?? 0
      )
      if (!supported) return
      record.progressSyncedAt = Date.now()
      record.lastError = null
    } catch (error) {
      // 回写失败不能打断阅读：只记录，下一次翻页会再试。
      record.lastError = messageOf(error)
      this.onError?.(`阅读进度回写失败：${messageOf(error)}`)
    }
    this.scheduleSave()
  }

  /** 退出前把本地索引用同步方式落盘，避免最后几次翻页丢失。 */
  flush(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    for (const timer of this.syncTimers.values()) clearTimeout(timer)
    this.syncTimers.clear()
    this.disposed = true
    this.saveNow(true)
  }

  /* ── 持久化 ─────────────────────────────────────────────────────── */

  private load(): void {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) as unknown
      if (typeof parsed !== 'object' || parsed === null) return
      const rows = (parsed as Record<string, unknown>)['books']
      if (!Array.isArray(rows)) return
      for (const value of rows) {
        if (typeof value !== 'object' || value === null) continue
        const row = value as Record<string, unknown>
        const id = typeof row['id'] === 'string' ? row['id'] : ''
        const catalogId = typeof row['catalogId'] === 'string' ? row['catalogId'] : ''
        const entryId = typeof row['entryId'] === 'string' ? row['entryId'] : ''
        const title = typeof row['title'] === 'string' ? row['title'] : ''
        const url = typeof row['url'] === 'string' ? row['url'] : ''
        const extension = safeExtension(typeof row['extension'] === 'string' ? row['extension'] : 'bin')
        if (
          !/^remote-[a-f0-9]{16}$/.test(id) ||
          catalogId.length === 0 ||
          entryId.length === 0 ||
          title.length === 0 ||
          url.length === 0
        ) {
          continue
        }
        this.records.set(id, {
          id,
          catalogId,
          entryId,
          title,
          author: typeof row['author'] === 'string' ? row['author'] : null,
          summary: typeof row['summary'] === 'string' ? row['summary'] : null,
          coverUrl: typeof row['coverUrl'] === 'string' ? row['coverUrl'] : null,
          url,
          extension,
          // 文件名只按受控 id + 扩展名重建，不信任落盘字段，杜绝路径穿越。
          fileName: `${id}.${extension}`,
          sizeBytes: typeof row['sizeBytes'] === 'number' ? Math.max(0, Math.trunc(row['sizeBytes'])) : 0,
          pageCount:
            typeof row['pageCount'] === 'number' && Number.isFinite(row['pageCount'])
              ? Math.max(0, Math.trunc(row['pageCount']))
              : null,
          createdAt:
            typeof row['createdAt'] === 'number' && Number.isFinite(row['createdAt'])
              ? Math.trunc(row['createdAt'])
              : Date.now(),
          cachedAt:
            typeof row['cachedAt'] === 'number' && Number.isFinite(row['cachedAt'])
              ? Math.trunc(row['cachedAt'])
              : null,
          progress: isProgress(row['progress']) ? row['progress'] : null,
          progressSyncedAt:
            typeof row['progressSyncedAt'] === 'number' && Number.isFinite(row['progressSyncedAt'])
              ? Math.trunc(row['progressSyncedAt'])
              : null,
          lastError: typeof row['lastError'] === 'string' ? row['lastError'] : null
        })
      }
    } catch {
      // 坏档 / 首次启动：空索引即可；缓存文件仍在，重新打开会重新登记。
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer !== null) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.saveNow(false)
    }, 300)
  }

  private saveNow(sync: boolean): void {
    let payload: RemoteBooksFile
    try {
      payload = { version: STATE_VERSION, books: [...this.records.values()] }
      const body = JSON.stringify(payload, null, 2)
      if (sync) {
        fs.mkdirSync(this.dataDir, { recursive: true })
        fs.writeFileSync(this.tempFile, body, 'utf8')
        fs.renameSync(this.tempFile, this.stateFile)
        return
      }
      this.writeChain = this.writeChain
        .then(async () => {
          if (this.disposed) return
          await fsp.mkdir(this.dataDir, { recursive: true })
          await fsp.writeFile(this.tempFile, body, 'utf8')
          await fsp.rename(this.tempFile, this.stateFile)
        })
        .catch((error) => {
          console.warn('[remote-books] 保存索引失败：', error)
        })
    } catch (error) {
      console.warn('[remote-books] 序列化索引失败：', error)
    }
  }

  private async isCached(record: RemoteBookRecord): Promise<boolean> {
    const target = path.join(this.cacheDir, record.fileName)
    try {
      const stat = await fsp.stat(target)
      return stat.isFile() && stat.size > 0
    } catch {
      return false
    }
  }

  private bookOf(record: RemoteBookRecord): BookItem {
    const format = formatFor(record.extension)
    return {
      id: record.id,
      sourceId: `remote:${record.catalogId}`,
      uri: this.provider.uriFor(record.fileName),
      relPath: record.fileName,
      title: record.title,
      format,
      kind: kindFor(format),
      confidence: 1,
      needsConfirm: false,
      evidence: ['网络书库临时缓存'],
      overridden: false,
      sizeBytes: record.sizeBytes,
      mtime: record.cachedAt ?? 0,
      groupPath: '',
      tags: [],
      tagIds: [],
      author: record.author,
      series: null,
      seriesIndex: null,
      pageCount: record.pageCount,
      coverPath: null,
      addedAt: record.createdAt,
      progress: record.progress === null ? null : { ...record.progress }
    }
  }
}
