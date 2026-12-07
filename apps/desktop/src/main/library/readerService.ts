/**
 * 页源缓存。
 *
 * 阅读会话是「打开一本 → 翻完 → 换一本」，因此只保留最近 2 本的 PageSource：
 * 第 3 本打开时关闭最久未用的一本，防止连续翻书把内存吃满（ZIP 页缓存不清会累积）。
 */

import type { BookItem, FileSystemProvider, PageSource, SourceRecord } from '@reader/core'
import {
  createEpubPageSource,
  createFolderPageSource,
  createMobiPageSource,
  createTarPageSource,
  createUmdPageSource,
  createZipPageSource,
  isImageName
} from '@reader/core'
import { createArchivePageSource, type ArchiveFormat } from './archiveLoader'
import { createDjvuPageSource } from './djvuPageSource'
import type { OpenBookResult, PagePayload } from '../../shared/ipc'
import { comicRevision } from '../../shared/ipc'
import type { LibraryStore } from '../store/libraryStore'
import type { TransientBookSource } from './transientBooks'

const MAX_OPEN_SOURCES = 2
/**
 * 远程容器「整包进内存」的体积上限。
 *
 * 2.6GB 的合集 ZIP 在 Node 里连 Buffer 都分配不出来（单 Buffer 上限约 2GB），
 * 硬读会直接 OOM。超过这个阈值就退回按范围读 —— 范围读本身已经修好
 * （null 回调 + 短读续读），大文件慢一点但能打开；中小文件仍然是一次读入内存。
 */
export const MAX_MEMORY_OPEN_BYTES = 512 * 1024 * 1024
/** 远程容器是否适合整包读进内存（供测试钉住阈值，避免超大合集 OOM）。 */
export function shouldLoadRemoteIntoMemory(size: number): boolean {
  return Number.isFinite(size) && size >= 0 && size <= MAX_MEMORY_OPEN_BYTES
}

/**
 * 整本文件经 IPC 传给渲染层的上限。
 *
 * 比内存打开上限更保守：IPC 结构化克隆会再复制一份，256MB 的 PDF
 * 峰值就要 512MB 以上，低配机器直接卡死。
 */
export const MAX_WHOLE_FILE_BYTES = 256 * 1024 * 1024

interface CacheEntry {
  book: BookItem
  source: PageSource | null
  needsWholeFile: boolean
}

export class ReaderService {
  private readonly store: LibraryStore
  private readonly getProvider: (source: SourceRecord) => FileSystemProvider
  private readonly transient: TransientBookSource | undefined
  private readonly entries = new Map<string, CacheEntry>()

  constructor(
    store: LibraryStore,
    getProvider: (source: SourceRecord) => FileSystemProvider,
    transient?: TransientBookSource
  ) {
    this.store = store
    this.getProvider = getProvider
    this.transient = transient
  }

  async open(bookId: string): Promise<OpenBookResult> {
    const entry = await this.openEntry(bookId)
    const result = this.toResult(entry)
    // 打开后拿到真实页数（EPUB 的 spine 数可能和扫描时的估算不同），回写书架。
    // 远程临时书不在 library 表里，只把页数交给远程索引，不能调 store。
    if (entry.source !== null && result.pageCount > 0 && entry.book.pageCount !== result.pageCount) {
      if (this.store.getBook(bookId) !== null) {
        this.store.updatePageCount(bookId, result.pageCount)
      } else {
        this.transient?.notePageCount?.(bookId, result.pageCount)
      }
    }
    return result
  }

  /**
   * bookId 是否属于当前会话可读的书。
   *
   * 协议入口只拿 URL，不能像 IPC 那样先拿到经过参数校验的调用方；
   * 这里复用与 `getPage` 完全相同的书库 / 临时书判定，避免协议变成
   * 「任意 id 都能试着打开」的旁路。
   */
  hasBook(bookId: string): boolean {
    return this.store.getBook(bookId) !== null || (this.transient?.getBook(bookId) ?? null) !== null
  }

  /**
   * 当前书文件身份；协议层用它生成 ETag，文件被替换后强校验会让旧缓存失效。
   * 找不到书时返回 null（协议随后会走 hasBook 的 404 分支）。
   */
  revisionOf(bookId: string): string | null {
    const book = this.store.getBook(bookId) ?? (this.transient?.getBook(bookId) ?? null)
    return book === null ? null : comicRevision(book.sizeBytes, book.mtime, book.pageCount)
  }

  async getPage(bookId: string, index: number): Promise<PagePayload> {
    if (!Number.isInteger(index) || index < 0) {
      throw new Error(`页码无效：${String(index)}`)
    }
    const entry = await this.openEntry(bookId)
    if (entry.source === null) {
      if (entry.book.kind === 'novel') throw new Error('小说阅读器将在下一阶段接入')
      throw new Error('这本书需要整包读取，不支持按页获取')
    }
    if (index >= entry.source.pageCount) {
      throw new Error(`页码 ${index + 1} 超出范围（共 ${entry.source.pageCount} 页）`)
    }

    const blob = await entry.source.getPage(index)
    // 复制成纯 Uint8Array，避免结构化克隆带上 Buffer/子视图元信息
    return { data: new Uint8Array(blob.data), mediaType: blob.mediaType }
  }

  /** 只取一页图片头（不解码像素），供漫画页尺寸后台预解析。 */
  async getPageHeader(bookId: string, index: number, maxBytes: number): Promise<Uint8Array> {
    if (!Number.isInteger(index) || index < 0) throw new Error(`页码无效：${String(index)}`)
    const entry = await this.openEntry(bookId)
    if (entry.source === null) throw new Error('这本书没有可逐页读取的图片页')
    if (index >= entry.source.pageCount) {
      throw new Error(`页码 ${index + 1} 超出范围（共 ${entry.source.pageCount} 页）`)
    }
    if (entry.source.getPageHeader !== undefined) {
      return entry.source.getPageHeader(index, maxBytes)
    }
    // RAR / 7z 等解压器没有前缀接口时的兜底：整页解出后只截头部。
    const blob = await entry.source.getPage(index)
    return blob.data.subarray(0, Math.max(1, Math.trunc(maxBytes)))
  }

  /** 页源自己知道尺寸时直接读（DjVu），否则返回 null。 */
  async getPageSize(bookId: string, index: number): Promise<{ width: number; height: number } | null> {
    if (!Number.isInteger(index) || index < 0) return null
    const entry = await this.openEntry(bookId)
    if (entry.source === null || entry.source.getPageSize === undefined) return null
    if (index >= entry.source.pageCount) return null
    return entry.source.getPageSize(index)
  }

  /**
   * 整包读取（PDF 走这条）。
   *
   * 上限不是性能优化而是稳定性红线：几百 MB 的 PDF 经 IPC 结构化克隆
   * 会瞬间把渲染进程和主进程的内存顶上去，还会让界面卡死。
   */
  async getFile(bookId: string): Promise<Uint8Array> {
    const book = this.requireBook(bookId)
    if (book.format !== 'pdf') {
      throw new Error('只有 PDF 需要整包读取')
    }
    if (book.sizeBytes > MAX_WHOLE_FILE_BYTES) {
      throw new Error(
        `PDF 体积 ${(book.sizeBytes / 1024 / 1024).toFixed(1)} MB，超过整包读取上限 ${MAX_WHOLE_FILE_BYTES / 1024 / 1024} MB`
      )
    }
    const provider = this.providerFor(book)
    const data = await provider.readAll(book.uri)
    // sizeBytes 可能缺失 / 过期，读回后再核一次
    if (data.byteLength > MAX_WHOLE_FILE_BYTES) {
      throw new Error(`PDF 实际体积超过整包读取上限 ${MAX_WHOLE_FILE_BYTES / 1024 / 1024} MB`)
    }
    return data
  }

  /** 挂载源被移除时立刻释放其页源 */
  async closeSource(sourceId: string): Promise<void> {
    const closing: Promise<void>[] = []
    for (const [bookId, entry] of [...this.entries]) {
      if (entry.book.sourceId !== sourceId) continue
      this.entries.delete(bookId)
      if (entry.source !== null) closing.push(entry.source.close().catch(() => undefined))
    }
    await Promise.all(closing)
  }

  async closeAll(): Promise<void> {
    const closing: Promise<void>[] = []
    for (const entry of this.entries.values()) {
      if (entry.source !== null) closing.push(entry.source.close().catch(() => undefined))
    }
    this.entries.clear()
    await Promise.all(closing)
  }

  private toResult(entry: CacheEntry): OpenBookResult {
    return {
      bookId: entry.book.id,
      format: entry.book.format,
      kind: entry.book.kind,
      pageCount: entry.source?.pageCount ?? entry.book.pageCount ?? 0,
      needsWholeFile: entry.needsWholeFile,
    }
  }

  private requireBook(bookId: string): BookItem {
    const book = this.store.getBook(bookId)
    if (book !== null) return book
    const transient = this.transient?.getBook(bookId) ?? null
    if (transient !== null) return transient
    throw new Error(`书库中找不到这本书（${bookId}）`)
  }

  private providerFor(book: BookItem): FileSystemProvider {
    const source = this.store.getSource(book.sourceId)
    if (source !== null) return this.getProvider(source)
    const transient = this.transient?.providerFor(book) ?? null
    if (transient !== null) return transient
    throw new Error('这本书所属的挂载源已被移除，请重新挂载目录')
  }

  /**
   * 远程容器的读取策略：中小文件打开时整包读入内存；超大文件退回范围读。
   *
   * 为什么不在远程文件上逐页做范围读：SMB 的每次 `open/read/close`
   * 都要全新往返，一本 500MB 的 ZIP 翻几十页就是几百次网络请求；任何一次抖动
   * 都会让解压器拿到截断数据，最终表现成「文件损坏 / 并非漫画格式」。
   * 打开时一次性读进内存后，页源就只切内存，后续翻页、跳页、缩放与本地文件完全一致。
   *
   * 代价是打开瞬间要下载整个文件 —— 34MB 量级不到一秒；只有点开的那一本会占用内存，
   * ReaderService 本身只保留最近 2 本（MAX_OPEN_SOURCES），换书即释放。
   * 超过 MAX_MEMORY_OPEN_BYTES 的文件不强行进内存，避免 2GB+ 合集把进程打爆。
   */
  private async remoteRange(
    provider: FileSystemProvider,
    uri: string
  ): Promise<{ size: number; range: (offset: number, length: number) => Promise<Uint8Array> }> {
    const stats = await provider.stat(uri)
    if (stats !== null && stats.size === 0) {
      throw new Error(
        '远程文件是 0 字节（可能尚未同步完成或只是占位），当前没有内容可读；请在共享端重新上传/同步后再打开'
      )
    }
    if (stats !== null && !shouldLoadRemoteIntoMemory(stats.size)) {
      return {
        size: stats.size,
        range: (offset: number, length: number): Promise<Uint8Array> =>
          provider.readRange(uri, offset, length)
      }
    }
    const bytes = await provider.readAll(uri)
    return {
      size: bytes.length,
      range: async (offset: number, length: number): Promise<Uint8Array> => {
        if (!Number.isFinite(offset) || offset < 0 || !Number.isFinite(length) || length < 0) {
          throw new Error('读取范围非法')
        }
        const from = Math.max(0, Math.trunc(offset))
        const to = Math.min(bytes.length, from + Math.trunc(length))
        return bytes.subarray(from, to)
      }
    }
  }

  /** 命中缓存则刷新 LRU 位置；书籍文件变化（mtime/格式）则重建。 */
  private async openEntry(bookId: string): Promise<CacheEntry> {
    const book = this.requireBook(bookId)
    const cached = this.entries.get(bookId)
    if (cached !== undefined && cached.book.mtime === book.mtime && cached.book.format === book.format) {
      this.entries.delete(bookId)
      this.entries.set(bookId, cached)
      return cached
    }
    if (cached !== undefined) {
      this.entries.delete(bookId)
      await cached.source?.close().catch(() => undefined)
    }

    const entry = await this.createEntry(book)
    this.entries.set(bookId, entry)
    await this.evict()
    return entry
  }

  private async createEntry(book: BookItem): Promise<CacheEntry> {
    // 小说（EPUB / TXT 及其它被改判成 novel 的容器）：主进程不构造页源，
    // 只回结构化结果，由渲染层按 kind 展示「下一阶段接入」的提示页。
    if (book.kind === 'novel') {
      return { book, source: null, needsWholeFile: false }
    }

    // 明确不支持的内容（rar / 7z / 未知二进制）仍要给出可读错误，
    // 否则用户点开只会看到空白阅读器，不知道发生了什么。
    if (book.kind === 'unsupported') {
      if (book.sizeBytes === 0) {
        throw new Error(
          `「${book.title}」在共享里是 0 字节（可能尚未同步完成或只是占位），当前没有内容可读；请在共享端重新上传/同步后再扫描`
        )
      }
      throw new Error(`「${book.title}」被识别为不支持的文件，无法打开`)
    }

    const provider = this.providerFor(book)

    if (book.format === 'pdf') {
      // PDF 交给渲染层用 pdfjs 整包解析，主进程不构造页源
      return { book, source: null, needsWholeFile: true }
    }

    if (book.format === 'rar' || book.format === 'cbr' || book.format === '7z') {
      const format: ArchiveFormat = book.format
      const range =
        provider.kind === 'local'
          ? null
          : await this.remoteRange(provider, book.uri)
      if (range !== null) {
        const source = await createArchivePageSource({ format, size: range.size, range: range.range })
        return { book, source, needsWholeFile: false }
      }
      const stats = await provider.stat(book.uri)
      if (stats === null) throw new Error(`文件已不存在：${book.relPath}`)
      const source = await createArchivePageSource({
        format,
        size: stats.size,
        range: (offset, length) => provider.readRange(book.uri, offset, length)
      })
      return { book, source, needsWholeFile: false }
    }

    if (book.format === 'zip' || book.format === 'cbz') {
      const range =
        provider.kind === 'local'
          ? null
          : await this.remoteRange(provider, book.uri)
      if (range !== null) {
        const source = await createZipPageSource({ size: range.size, range: range.range })
        return { book, source, needsWholeFile: false }
      }
      const stats = await provider.stat(book.uri)
      if (stats === null) throw new Error(`文件已不存在：${book.relPath}`)
      const source = await createZipPageSource({
        size: stats.size,
        range: (offset, length) => provider.readRange(book.uri, offset, length),
      })
      return { book, source, needsWholeFile: false }
    }

    if (book.format === 'tar' || book.format === 'cbt') {
      const range = provider.kind === 'local' ? null : await this.remoteRange(provider, book.uri)
      if (range !== null) {
        const source = await createTarPageSource({ size: range.size, range: range.range })
        return { book, source, needsWholeFile: false }
      }
      const stats = await provider.stat(book.uri)
      if (stats === null) throw new Error(`文件已不存在：${book.relPath}`)
      const source = await createTarPageSource({
        size: stats.size,
        range: (offset, length) => provider.readRange(book.uri, offset, length)
      })
      return { book, source, needsWholeFile: false }
    }

    if (book.format === 'umd') {
      const range = provider.kind === 'local' ? null : await this.remoteRange(provider, book.uri)
      if (range !== null) {
        const source = await createUmdPageSource({ size: range.size, range: range.range })
        return { book, source, needsWholeFile: false }
      }
      const stats = await provider.stat(book.uri)
      if (stats === null) throw new Error(`文件已不存在：${book.relPath}`)
      const source = await createUmdPageSource({
        size: stats.size,
        range: (offset, length) => provider.readRange(book.uri, offset, length)
      })
      return { book, source, needsWholeFile: false }
    }

    if (book.format === 'djvu') {
      const range = provider.kind === 'local' ? null : await this.remoteRange(provider, book.uri)
      if (range !== null) {
        const source = await createDjvuPageSource({ size: range.size, range: range.range })
        return { book, source, needsWholeFile: false }
      }
      const stats = await provider.stat(book.uri)
      if (stats === null) throw new Error(`文件已不存在：${book.relPath}`)
      const source = await createDjvuPageSource({
        size: stats.size,
        range: (offset, length) => provider.readRange(book.uri, offset, length)
      })
      return { book, source, needsWholeFile: false }
    }

    if (book.format === 'folder') {
      const children = await provider.list(book.uri)
      const images = children.filter((child) => !child.isDir && isImageName(child.name))
      if (images.length === 0) throw new Error('这个目录里已经没有图片了，建议重新扫描')
      const source = await createFolderPageSource({
        entries: images.map((child) => ({ name: child.name, uri: child.uri })),
        readAll: (uri) => provider.readAll(uri),
        readHead: (uri, maxBytes) => provider.readRange(uri, 0, maxBytes),
      })
      return { book, source, needsWholeFile: false }
    }

    if (book.format === 'image') {
      const stats = await provider.stat(book.uri)
      if (stats === null) throw new Error(`文件已不存在：${book.relPath}`)
      const source = await createFolderPageSource({
        entries: [{ name: stats.name, uri: book.uri }],
        readAll: (uri) => provider.readAll(uri),
        readHead: (uri, maxBytes) => provider.readRange(uri, 0, maxBytes),
      })
      return { book, source, needsWholeFile: false }
    }

    if (book.format === 'epub') {
      // 图片型 EPUB：spine 就是一页一图，走页源逐页翻。
      // （文字型 EPUB 在上面的 kind === 'novel' 分支已经提前返回了）
      if (provider.kind !== 'local') {
        const whole = await this.remoteRange(provider, book.uri)
        const source = await createEpubPageSource({ size: whole.size, range: whole.range })
        return { book, source, needsWholeFile: false }
      }
      const stats = await provider.stat(book.uri)
      if (stats === null) throw new Error(`文件已不存在：${book.relPath}`)
      const source = await createEpubPageSource({
        size: stats.size,
        range: (offset, length) => provider.readRange(book.uri, offset, length),
      })
      return { book, source, needsWholeFile: false }
    }

    if (book.format === 'mobi' || book.format === 'azw3') {
      // 漫画型 MOBI / KF8(AZW3)：正文里的图片引用即页序。
      // 小说型同样在前面 kind === 'novel' 的分支返回了，不会走到这里。
      if (provider.kind !== 'local') {
        const whole = await this.remoteRange(provider, book.uri)
        const source = await createMobiPageSource({ size: whole.size, range: whole.range })
        return { book, source, needsWholeFile: false }
      }
      const stats = await provider.stat(book.uri)
      if (stats === null) throw new Error(`文件已不存在：${book.relPath}`)
      const source = await createMobiPageSource({
        size: stats.size,
        range: (offset, length) => provider.readRange(book.uri, offset, length),
      })
      return { book, source, needsWholeFile: false }
    }

    if (book.format === 'txt') {
      // kind 已被用户改判成 comic 之类，但容器本身没有图片页
      throw new Error('这个 txt 文件没有可逐页读取的图片页')
    }

    if (book.format === 'unknown') {
      // 用户把「未识别」的文件手动改判成漫画后打开，这里要给得出人话的解释
      throw new Error(`「${book.title}」的内容无法解析，可能是损坏文件或并非漫画格式；可检查文件完整性后重新扫描`)
    }

    throw new Error(`暂不支持的格式：${book.format}`)
  }

  private async evict(): Promise<void> {
    while (this.entries.size > MAX_OPEN_SOURCES) {
      const oldestKey = this.entries.keys().next().value
      if (oldestKey === undefined) return
      const evicted = this.entries.get(oldestKey)
      this.entries.delete(oldestKey)
      if (evicted !== undefined && evicted.source !== null) {
        await evicted.source.close().catch(() => undefined)
      }
    }
  }
}

