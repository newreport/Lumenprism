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
  createZipPageSource,
  isImageName
} from '@reader/core'
import type { OpenBookResult, PagePayload } from '../../shared/ipc'
import type { LibraryStore } from '../store/libraryStore'

const MAX_OPEN_SOURCES = 2

interface CacheEntry {
  book: BookItem
  source: PageSource | null
  needsWholeFile: boolean
}

export class ReaderService {
  private readonly store: LibraryStore
  private readonly getProvider: (source: SourceRecord) => FileSystemProvider
  private readonly entries = new Map<string, CacheEntry>()

  constructor(store: LibraryStore, getProvider: (source: SourceRecord) => FileSystemProvider) {
    this.store = store
    this.getProvider = getProvider
  }

  async open(bookId: string): Promise<OpenBookResult> {
    const entry = await this.openEntry(bookId)
    const result = this.toResult(entry)
    // 打开后拿到真实页数（EPUB 的 spine 数可能和扫描时的估算不同），回写书架
    if (entry.source !== null && result.pageCount > 0 && entry.book.pageCount !== result.pageCount) {
      this.store.updatePageCount(bookId, result.pageCount)
    }
    return result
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

  async getFile(bookId: string): Promise<Uint8Array> {
    const book = this.requireBook(bookId)
    if (book.format !== 'pdf') {
      throw new Error('只有 PDF 需要整包读取')
    }
    const provider = this.providerFor(book)
    return provider.readAll(book.uri)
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
    if (book === null) throw new Error(`书库中找不到这本书（${bookId}）`)
    return book
  }

  private providerFor(book: BookItem): FileSystemProvider {
    const source = this.store.getSource(book.sourceId)
    if (source === null) throw new Error('这本书所属的挂载源已被移除，请重新挂载目录')
    return this.getProvider(source)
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
      throw new Error(`「${book.title}」被识别为不支持的文件，无法打开`)
    }

    const provider = this.providerFor(book)

    if (book.format === 'pdf') {
      // PDF 交给渲染层用 pdfjs 整包解析，主进程不构造页源
      return { book, source: null, needsWholeFile: true }
    }

    if (book.format === 'zip' || book.format === 'cbz') {
      const stats = await provider.stat(book.uri)
      if (stats === null) throw new Error(`文件已不存在：${book.relPath}`)
      const source = await createZipPageSource({
        size: stats.size,
        range: (offset, length) => provider.readRange(book.uri, offset, length),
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
      })
      return { book, source, needsWholeFile: false }
    }

    if (book.format === 'image') {
      const stats = await provider.stat(book.uri)
      if (stats === null) throw new Error(`文件已不存在：${book.relPath}`)
      const source = await createFolderPageSource({
        entries: [{ name: stats.name, uri: book.uri }],
        readAll: (uri) => provider.readAll(uri),
      })
      return { book, source, needsWholeFile: false }
    }

    if (book.format === 'epub') {
      // 图片型 EPUB：spine 就是一页一图，走页源逐页翻。
      // （文字型 EPUB 在上面的 kind === 'novel' 分支已经提前返回了）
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
