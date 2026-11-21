/**
 * 小说阅读服务。
 *
 * 与 ReaderService 同构：打开一次拿句柄，按章惰性读取。
 * 只保留最近 2 本的容器句柄（EPUB 的 zip 索引 + TXT 的解码缓存都不小），
 * 第 3 本打开时关掉最久未用的那本。
 *
 * 书文件被换掉（mtime / 大小变化）时重建句柄，否则用户会一直看到旧目录。
 */

import * as path from 'node:path'
import type { BookItem, FileSystemProvider, NovelSource, SourceRecord } from '@reader/core'
import { openNovel } from '@reader/core'
import type { NovelChapterResult, NovelOpenResult, PagePayload } from '../../shared/ipc'
import type { LibraryStore } from '../store/libraryStore'

const MAX_OPEN_SOURCES = 2
const MAX_RESOURCE_NAME_LENGTH = 512

interface CacheEntry {
  bookId: string
  sourceId: string
  mtime: number
  size: number
  source: NovelSource
}

export class NovelService {
  private readonly store: LibraryStore
  private readonly getProvider: (source: SourceRecord) => FileSystemProvider
  private readonly entries = new Map<string, CacheEntry>()
  /** 同一本书并发 open 时复用同一个句柄构建过程 */
  private readonly opening = new Map<string, Promise<CacheEntry>>()

  constructor(store: LibraryStore, getProvider: (source: SourceRecord) => FileSystemProvider) {
    this.store = store
    this.getProvider = getProvider
  }

  async open(bookId: string): Promise<NovelOpenResult> {
    const entry = await this.openEntry(bookId)
    const book = this.requireBook(bookId)
    const meta = entry.source.meta

    const chapterCount = meta.chapters.length
    if (book.pageCount !== chapterCount) {
      this.store.updatePageCount(bookId, chapterCount)
    }

    return {
      bookId: book.id,
      format: book.format,
      title: meta.title.length > 0 ? meta.title : book.title,
      author: meta.author,
      chapters: meta.chapters,
      charCount: meta.charCount,
      encoding: meta.encoding,
    }
  }

  async chapter(bookId: string, index: number): Promise<NovelChapterResult> {
    const entry = await this.openEntry(bookId)
    const chapters = entry.source.meta.chapters
    if (!Number.isInteger(index) || index < 0 || index >= chapters.length) {
      throw new Error(`章节序号 ${index + 1} 超出范围（共 ${chapters.length} 章）`)
    }
    const content = await entry.source.readChapter(index)
    return {
      index: content.index,
      title: content.title,
      blocks: content.blocks,
      charCount: content.charCount,
    }
  }

  async resource(bookId: string, name: string): Promise<PagePayload | null> {
    if (typeof name !== 'string' || name.length === 0 || name.length > MAX_RESOURCE_NAME_LENGTH) {
      throw new Error('资源名无效')
    }
    if (name.includes('..') || name.startsWith('/') || name.startsWith('\\')) {
      throw new Error('资源名无效：不允许跳出书籍容器')
    }
    const entry = await this.openEntry(bookId)
    const blob = await entry.source.readResource(name)
    if (blob === null) return null
    // 复制成纯 Uint8Array，避免结构化克隆带上 Buffer 元信息
    return { data: new Uint8Array(blob.data), mediaType: blob.mediaType }
  }

  /** 挂载源被移除时释放该源下所有句柄 */
  async closeSource(sourceId: string): Promise<void> {
    const closing: Promise<void>[] = []
    for (const [bookId, entry] of [...this.entries]) {
      if (entry.sourceId !== sourceId) continue
      this.entries.delete(bookId)
      closing.push(entry.source.close().catch(() => undefined))
    }
    await Promise.all(closing)
  }

  async closeAll(): Promise<void> {
    const closing: Promise<void>[] = []
    for (const entry of this.entries.values()) {
      closing.push(entry.source.close().catch(() => undefined))
    }
    this.entries.clear()
    await Promise.all(closing)
  }

  // ── 内部 ─────────────────────────────────────────────────────────────

  private requireBook(bookId: string): BookItem {
    const book = this.store.getBook(bookId)
    if (book === null) throw new Error('书库中找不到这本书，请重新扫描')
    if (book.kind !== 'novel') throw new Error('这本书不是文本内容')
    return book
  }

  private providerFor(book: BookItem): FileSystemProvider {
    const source = this.store.getSource(book.sourceId)
    if (source === null) throw new Error('这本书所属的挂载源已被移除，请重新挂载目录')
    return this.getProvider(source)
  }

  private async openEntry(bookId: string): Promise<CacheEntry> {
    const book = this.requireBook(bookId)
    const provider = this.providerFor(book)
    const stats = await provider.stat(book.uri)
    if (stats === null) throw new Error(`文件已不存在：${book.relPath}`)

    const cached = this.entries.get(bookId)
    if (cached !== undefined && cached.mtime === stats.mtime && cached.size === stats.size) {
      // 刷新 LRU 位置
      this.entries.delete(bookId)
      this.entries.set(bookId, cached)
      return cached
    }
    if (cached !== undefined) {
      this.entries.delete(bookId)
      await cached.source.close().catch(() => undefined)
    }

    const running = this.opening.get(bookId)
    if (running !== undefined) return running

    const task = this.createEntry(book, provider, stats.size, stats.mtime).finally(() => {
      this.opening.delete(bookId)
    })
    this.opening.set(bookId, task)
    const entry = await task
    this.entries.set(bookId, entry)
    await this.evict()
    return entry
  }

  private async createEntry(
    book: BookItem,
    provider: FileSystemProvider,
    size: number,
    mtime: number,
  ): Promise<CacheEntry> {
    const source = await openNovel({
      name: path.basename(book.relPath),
      size,
      range: (offset, length) => provider.readRange(book.uri, offset, length),
    })
    return { bookId: book.id, sourceId: book.sourceId, mtime, size, source }
  }

  private async evict(): Promise<void> {
    while (this.entries.size > MAX_OPEN_SOURCES) {
      const oldestKey = this.entries.keys().next().value
      if (oldestKey === undefined) return
      const evicted = this.entries.get(oldestKey)
      this.entries.delete(oldestKey)
      if (evicted !== undefined) {
        await evicted.source.close().catch(() => undefined)
      }
    }
  }
}
