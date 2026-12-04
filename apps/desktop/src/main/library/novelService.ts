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
import type { BookItem, FileSystemProvider, NovelSource, ReaderTextRules, SourceRecord } from '@reader/core'
import {
  DEFAULT_READER_TEXT_RULES,
  TXT_TOC_PRESETS,
  novelChapterText,
  openNovel,
  replaceBlocks
} from '@reader/core'
import type {
  NovelBookTextResult,
  NovelChapterResult,
  NovelOpenResult,
  NovelSearchHit,
  NovelSearchResult,
  PagePayload
} from '../../shared/ipc'
import type { LibraryStore } from '../store/libraryStore'
import type { TransientBookSource } from './transientBooks'
import { openChmNovel } from './chmNovel'
import { openLegacyPptNovel } from './pptNovel'

const MAX_OPEN_SOURCES = 2
const MAX_RESOURCE_NAME_LENGTH = 512
const MAX_SEARCH_QUERY_LENGTH = 80
const MAX_SEARCH_HITS = 500
const SEARCH_SNIPPET_RADIUS = 28
/** 单次搜索的时间预算：大书先返回部分结果，不让主进程被一次 IPC 拖住。 */
const MAX_SEARCH_TIME_MS = 8_000
const SEARCH_YIELD_EVERY = 16

export interface NovelSearchOptions {
  signal?: AbortSignal
  timeBudgetMs?: number
  onProgress?: (progress: { scanned: number; total: number; hits: number }) => void
}
/** 全书文本 + 小写副本的上限约 24M 字符；超过则改按章懒读，不占常驻内存。 */
const MAX_SEARCH_CACHE_CHARS = 12_000_000

interface CacheEntry {
  bookId: string
  sourceId: string
  mtime: number
  size: number
  source: NovelSource
  /** TXT 目录规则 / 替换规则的快照签名；变了要重建句柄与搜索缓存 */
  rulesSignature: string
  /** 首次全书搜索时构建；换文件（mtime/size 变）随句柄一起丢弃。 */
  searchChapters: Array<{ index: number; id: string; title: string; text: string; lower: string }> | null
  /** 已缓存到最后一章；false 表示下次搜索从 searchChapters.length 继续补 */
  searchCacheComplete: boolean
  /** 已缓存正文总字符数，避免每次搜索重新累加 */
  searchCacheChars: number
  /** 全书文本超过内存上限：已缓存的前缀保留，后面的章节按需懒读 */
  searchCacheTruncated: boolean
}

export class NovelService {
  private readonly store: LibraryStore
  private readonly getProvider: (source: SourceRecord) => FileSystemProvider
  private readonly transient: TransientBookSource | undefined
  private readonly getReaderTextRules: (() => ReaderTextRules) | undefined
  private readonly entries = new Map<string, CacheEntry>()
  /** 同一本书并发 open 时复用同一个句柄构建过程 */
  private readonly opening = new Map<string, Promise<CacheEntry>>()

  constructor(
    store: LibraryStore,
    getProvider: (source: SourceRecord) => FileSystemProvider,
    transient?: TransientBookSource,
    getReaderTextRules?: () => ReaderTextRules
  ) {
    this.store = store
    this.getProvider = getProvider
    this.transient = transient
    this.getReaderTextRules = getReaderTextRules
  }

  private currentRules(): { rules: ReaderTextRules; signature: string } {
    const rules = this.getReaderTextRules?.() ?? DEFAULT_READER_TEXT_RULES
    return { rules, signature: JSON.stringify(rules) }
  }

  async open(bookId: string): Promise<NovelOpenResult> {
    const entry = await this.openEntry(bookId)
    const book = this.requireBook(bookId)
    const meta = entry.source.meta

    const chapterCount = meta.chapters.length
    if (book.pageCount !== chapterCount) {
      if (this.store.getBook(bookId) !== null) {
        this.store.updatePageCount(bookId, chapterCount)
      } else {
        this.transient?.notePageCount?.(bookId, chapterCount)
      }
    }

    return {
      bookId: book.id,
      format: book.format,
      title: meta.title.length > 0 ? meta.title : book.title,
      author: meta.author,
      chapters: meta.chapters,
      charCount: meta.charCount,
      encoding: meta.encoding,
      overlayChapters: meta.overlayChapters ?? [],
    }
  }

  async chapter(bookId: string, index: number): Promise<NovelChapterResult> {
    const entry = await this.openEntry(bookId)
    const chapters = entry.source.meta.chapters
    if (!Number.isInteger(index) || index < 0 || index >= chapters.length) {
      throw new Error(`章节序号 ${index + 1} 超出范围（共 ${chapters.length} 章）`)
    }
    const content = await entry.source.readChapter(index)
    const { rules } = this.currentRules()
    const cleaned = replaceBlocks(content.blocks, rules.replaceRules, bookId)
    return {
      index: content.index,
      title: content.title,
      blocks: cleaned.blocks,
      charCount: cleaned.blocks.reduce((sum, block) => sum + block.text.length, 0),
      ...(content.overlay === undefined ? {} : { overlay: content.overlay }),
    }
  }

  /**
   * 取全书文本（B6-T49 全书问答用）。
   *
   * 不是把整个文件无脑读进内存：按章读、按 `maxChars` 截断，并明确返回 truncated，
   * 让 UI 在确认框里告诉用户「只发送了前 N 章」。上限由 IPC 再夹一次，防止渲染层
   * 传一个巨大的数字把主进程拖死。
   */
  async bookText(bookId: string, maxChars = 120_000): Promise<NovelBookTextResult> {
    const entry = await this.openEntry(bookId)
    const chapters = entry.source.meta.chapters
    const limit = Math.max(1000, Math.min(160_000, Math.trunc(maxChars)))
    const { rules } = this.currentRules()
    const parts: string[] = []
    let charCount = 0
    let included = 0
    let truncated = false
    for (let index = 0; index < chapters.length; index += 1) {
      const content = await entry.source.readChapter(index)
      const cleaned = replaceBlocks(content.blocks, rules.replaceRules, bookId)
      const body = cleaned.blocks.map((block) => block.text).join('\n').trim()
      if (body.length === 0) continue
      const header = content.title.trim().length > 0 ? `## ${content.title.trim()}\n` : ''
      const piece = `${header}${body}\n\n`
      if (charCount + piece.length > limit) {
        const remain = limit - charCount
        if (remain > 200) {
          parts.push(piece.slice(0, remain))
          included += 1
        }
        truncated = true
        break
      }
      parts.push(piece)
      charCount += piece.length
      included += 1
    }
    const text = parts.join('').trim()
    return {
      text,
      charCount: text.length,
      chapters: included,
      totalChapters: chapters.length,
      truncated
    }
  }

  /**
   * B9 全库检索用：把整本书的章节文本按上限导出。
   *
   * 与 `bookText` 的区别：这里保留每章边界（章节序号 / 标题），
   * 供全局搜索返回「第几章命中」并支持后续跳转；不拼成一个大字符串。
   * 上限按**字符数**截断，返回 truncated 让调用方决定是否缓存半本。
   */
  async chapterTexts(
    bookId: string,
    maxChars = 8_000_000
  ): Promise<{
    chapters: Array<{ index: number; id: string; title: string; text: string }>
    truncated: boolean
    charCount: number
  }> {
    const entry = await this.openEntry(bookId)
    const chapters = entry.source.meta.chapters
    const limit = Math.max(10_000, Math.min(24_000_000, Math.trunc(maxChars)))
    const { rules } = this.currentRules()
    const out: Array<{ index: number; id: string; title: string; text: string }> = []
    let charCount = 0
    let truncated = false
    for (let index = 0; index < chapters.length; index += 1) {
      const content = await entry.source.readChapter(index)
      const cleaned = replaceBlocks(content.blocks, rules.replaceRules, bookId)
      const text = novelChapterText(cleaned.blocks)
      if (text.length === 0) continue
      if (charCount + text.length > limit) {
        const remain = limit - charCount
        if (remain > 500) {
          out.push({
            index,
            id: chapters[index]?.id ?? String(index),
            title: content.title,
            text: text.slice(0, remain)
          })
        }
        truncated = true
        break
      }
      out.push({
        index,
        id: chapters[index]?.id ?? String(index),
        title: content.title,
        text
      })
      charCount += text.length
    }
    return { chapters: out, truncated, charCount }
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

  async search(
    bookId: string,
    query: string,
    limit = 200,
    options: NovelSearchOptions = {}
  ): Promise<NovelSearchResult> {
    const needle = query.trim()
    if (needle.length === 0) throw new Error('搜索词不能为空')
    if (needle.length > MAX_SEARCH_QUERY_LENGTH) throw new Error('搜索词太长，请控制在 80 字以内')
    const maxHits = Math.max(1, Math.min(MAX_SEARCH_HITS, Math.round(limit)))
    const budget = Math.max(500, Math.min(30_000, Math.round(options.timeBudgetMs ?? MAX_SEARCH_TIME_MS)))
    const deadline = Date.now() + budget
    const startedAt = Date.now()
    const entry = await this.openEntry(bookId)
    const chapters = entry.source.meta.chapters
    const lowerNeedle = needle.toLowerCase()
    const hits: NovelSearchHit[] = []
    let truncated = false
    let timedOut = false
    let scannedChapters = 0

    const abortIfNeeded = (): void => {
      if (options.signal?.aborted !== true) return
      const error = new Error('搜索已取消')
      error.name = 'AbortError'
      throw error
    }

    const report = (): void => {
      options.onProgress?.({ scanned: scannedChapters, total: chapters.length, hits: hits.length })
    }

    const scanChapter = (chapter: {
      index: number
      id: string
      title: string
      text: string
      lower: string
    }): void => {
      let from = 0
      while (from <= chapter.lower.length && hits.length < maxHits) {
        const at = chapter.lower.indexOf(lowerNeedle, from)
        if (at < 0) break
        const snippetStart = Math.max(0, at - SEARCH_SNIPPET_RADIUS)
        const snippetEnd = Math.min(chapter.text.length, at + needle.length + SEARCH_SNIPPET_RADIUS)
        hits.push({
          chapterIndex: chapter.index,
          chapterId: chapter.id,
          chapterTitle: chapter.title,
          offset: at,
          length: needle.length,
          snippet: chapter.text.slice(snippetStart, snippetEnd).replace(/\s+/g, ' ').trim()
        })
        from = at + Math.max(1, needle.length)
      }
    }

    const shouldStop = (): boolean => {
      abortIfNeeded()
      if (Date.now() < deadline) return false
      timedOut = true
      return true
    }

    const cache = entry.searchChapters ?? []
    // 先让出一个宏任务：调用方常在发起搜索后立刻取消，缓存命中时整轮扫描可能在一个 tick 内跑完，
    // 不先让出就永远看不到取消信号。
    await new Promise<void>((resolve) => setImmediate(resolve))
    abortIfNeeded()
    const { rules } = this.currentRules()
    let buildTimedOut = false
    if (!entry.searchCacheComplete && !entry.searchCacheTruncated) {
      let totalChars = entry.searchCacheChars
      for (let index = cache.length; index < chapters.length; index += 1) {
        abortIfNeeded()
        // 缓存构建也吃时间预算：大书首次搜索先缓存一份可用前缀，余下下次继续补。
        if (Date.now() >= deadline) {
          buildTimedOut = true
          break
        }
        const content = await entry.source.readChapter(index)
        const cleaned = replaceBlocks(content.blocks, rules.replaceRules, bookId)
        const text = novelChapterText(cleaned.blocks)
        totalChars += text.length
        if (totalChars > MAX_SEARCH_CACHE_CHARS) {
          entry.searchCacheTruncated = true
          break
        }
        cache.push({
          index,
          id: chapters[index]?.id ?? String(index),
          title: content.title,
          text,
          lower: text.toLowerCase()
        })
        entry.searchCacheChars = totalChars
      }
      if (cache.length > 0) entry.searchChapters = cache
      entry.searchCacheComplete = cache.length === chapters.length
    }

    const scanCached = async (ignoreDeadline: boolean): Promise<void> => {
      for (const chapter of cache) {
        if (ignoreDeadline) {
          abortIfNeeded()
          if (hits.length >= maxHits) {
            truncated = true
            break
          }
        } else if (shouldStop()) {
          break
        }
        scannedChapters += 1
        scanChapter(chapter)
        if (scannedChapters % SEARCH_YIELD_EVERY === 0) {
          report()
          await new Promise<void>((resolve) => setImmediate(resolve))
        }
        if (hits.length >= maxHits) {
          truncated = true
          break
        }
      }
    }

    if (cache.length > 0) {
      if (buildTimedOut) {
        // 预算已花在缓存构建上：把已缓存前缀扫完再返回，至少给出部分结果。
        timedOut = true
        await scanCached(true)
      } else {
        await scanCached(false)
      }
    }

    if (!timedOut && !truncated && cache.length < chapters.length) {
      for (let index = cache.length; index < chapters.length; index += 1) {
        if (shouldStop()) break
        const content = await entry.source.readChapter(index)
        const cleaned = replaceBlocks(content.blocks, rules.replaceRules, bookId)
        const text = novelChapterText(cleaned.blocks)
        scannedChapters += 1
        scanChapter({
          index,
          id: chapters[index]?.id ?? String(index),
          title: content.title,
          text,
          lower: text.toLowerCase()
        })
        if (scannedChapters % SEARCH_YIELD_EVERY === 0) {
          report()
          await new Promise<void>((resolve) => setImmediate(resolve))
        }
        if (hits.length >= maxHits) {
          truncated = true
          break
        }
      }
    }
    // 末章扫描后可能正好停在上面的让出点：再让出一个宏任务，让排队中的取消信号有机会落地。
    await new Promise<void>((resolve) => setImmediate(resolve))
    abortIfNeeded()
    report()

    return {
      query: needle,
      hits,
      truncated,
      timedOut,
      scannedChapters,
      totalChapters: chapters.length,
      elapsedMs: Date.now() - startedAt
    }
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
    const book = this.store.getBook(bookId) ?? this.transient?.getBook(bookId) ?? null
    if (book === null) throw new Error('书库中找不到这本书，请重新扫描')
    if (book.kind !== 'novel') throw new Error('这本书不是文本内容')
    return book
  }

  private providerFor(book: BookItem): FileSystemProvider {
    const source = this.store.getSource(book.sourceId)
    if (source !== null) return this.getProvider(source)
    const transient = this.transient?.providerFor(book) ?? null
    if (transient !== null) return transient
    throw new Error('这本书所属的挂载源已被移除，请重新挂载目录')
  }

  private async openEntry(bookId: string): Promise<CacheEntry> {
    const book = this.requireBook(bookId)
    const provider = this.providerFor(book)
    const stats = await provider.stat(book.uri)
    if (stats === null) throw new Error(`文件已不存在：${book.relPath}`)
    const { signature } = this.currentRules()

    const cached = this.entries.get(bookId)
    if (
      cached !== undefined &&
      cached.mtime === stats.mtime &&
      cached.size === stats.size &&
      cached.rulesSignature === signature
    ) {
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

    const task = this.createEntry(book, provider, stats.size, stats.mtime, signature).finally(() => {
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
    rulesSignature: string,
  ): Promise<CacheEntry> {
    const { rules } = this.currentRules()
    const preset = TXT_TOC_PRESETS.find((item) => item.id === rules.txtTocPreset)
    const chapterPattern =
      rules.txtTocPreset === 'custom'
        ? rules.txtTocPattern.trim()
        : preset?.pattern ?? ''
    const source = book.format === 'chm' || book.format === 'ppt'
      ? await (async () => {
          // CHM 的 LZX / 旧 PPT 的 OLE 解析都需要整包字节；scan 已按体积放行，
          // 这里再卡一次，避免用户直接拖入一个超大文件把主进程拖死。
          if (size > 64 * 1024 * 1024) {
            throw new Error(`${book.format === 'chm' ? 'CHM' : '旧版 PPT'} 文件超过 64MB，无法打开`)
          }
          const bytes = await provider.readAll(book.uri)
          return book.format === 'chm'
            ? await openChmNovel({ bytes, fallbackTitle: book.title })
            : openLegacyPptNovel(bytes, book.title)
        })()
      : await openNovel({
          name: path.basename(book.relPath),
          size,
          range: (offset, length) => provider.readRange(book.uri, offset, length),
          chapterPattern: chapterPattern.length > 0 ? chapterPattern : undefined
        })
    return {
      bookId: book.id,
      sourceId: book.sourceId,
      mtime,
      size,
      source,
      rulesSignature,
      searchChapters: null,
      searchCacheComplete: false,
      searchCacheChars: 0,
      searchCacheTruncated: false
    }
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
