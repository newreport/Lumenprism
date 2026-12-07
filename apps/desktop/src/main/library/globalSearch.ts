/**
 * 全库全文检索（B9-T58）。
 *
 * 设计取舍：
 *  - **索引是可重建缓存**，不是同步数据，也不进 SQLite schema。原因：
 *    三层共用的是「书库 / 进度 / 标注」这类真值；全文索引跟文件内容绑定，
 *    各端文件布局不同、重建成本也不同，强行同步只会把 schema 撑大。
 *  - 每本书一个 gzip JSON（`<cache>/search-index/<bookId>.json.gz`），签名是
 *    `mtime:size:规则签名`。文件被换掉或文本规则改了，下一次搜索自动重建。
 *  - 检索按时间预算分片：大库第一次搜只扫一部分，已建好的索引会留下，
 *    下一次从没索引的书继续 —— 不让一次 IPC 把主进程拖住几十秒。
 */

import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import type { BookItem, FileSystemProvider, SourceRecord } from '@reader/core'
import { searchSnippet } from '@reader/core'
import type {
  GlobalSearchHit,
  GlobalSearchProgress,
  GlobalSearchResult
} from '../../shared/ipc'
import type { LibraryStore } from '../store/libraryStore'
import type { NovelService } from './novelService'
import { extractPdfText } from './pdfText'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)
const INDEX_VERSION = 1
const MAX_QUERY_LENGTH = 80
const MAX_HITS = 300
const PER_BOOK_HITS = 12
const DEFAULT_BUDGET_MS = 30_000
const MAX_BUDGET_MS = 120_000
const YIELD_EVERY = 8

interface SearchChapter {
  index: number
  id: string
  title: string
  text: string
}

interface SearchIndexFile {
  version: number
  signature: string
  chapters: SearchChapter[]
  truncated: boolean
}

interface CachedIndex {
  signature: string
  index: SearchIndexFile
  /** 与小写查询词同一套归一化；只算一次，后续搜索直接 indexOf */
  lowerChapters: string[]
  chars: number
}

const INDEX_CACHE_ENTRIES = 16
const INDEX_CACHE_CHARS = 8_000_000

export interface GlobalSearchOptions {
  requestId?: string
  limit?: number
  timeBudgetMs?: number
  signal?: AbortSignal
  onProgress?: (progress: GlobalSearchProgress) => void
}

export class GlobalSearchService {
  private readonly store: LibraryStore
  private readonly novel: NovelService
  private readonly getProvider: (source: SourceRecord) => FileSystemProvider
  private readonly indexDir: string
  private readonly rulesSignature: () => string
  /** 同一本书并发搜索时复用同一次索引构建 */
  private readonly building = new Map<string, Promise<SearchIndexFile>>()
  /** 最近搜过的索引与其小写副本；命中同一签名时不再读盘 / gunzip / toLowerCase */
  private readonly indexCache = new Map<string, CachedIndex>()
  private indexCacheChars = 0

  constructor(options: {
    store: LibraryStore
    novel: NovelService
    getProvider: (source: SourceRecord) => FileSystemProvider
    cacheDir: string
    rulesSignature: () => string
  }) {
    this.store = options.store
    this.novel = options.novel
    this.getProvider = options.getProvider
    this.indexDir = path.join(options.cacheDir, 'search-index')
    this.rulesSignature = options.rulesSignature
  }

  async search(query: string, options: GlobalSearchOptions = {}): Promise<GlobalSearchResult> {
    const needle = query.trim()
    if (needle.length === 0) throw new Error('搜索词不能为空')
    if (needle.length > MAX_QUERY_LENGTH) throw new Error('搜索词太长，请控制在 80 字以内')
    const lowerNeedle = needle.toLowerCase()
    const limit = Math.max(1, Math.min(MAX_HITS, Math.round(options.limit ?? MAX_HITS)))
    const budget = Math.max(
      1000,
      Math.min(MAX_BUDGET_MS, Math.round(options.timeBudgetMs ?? DEFAULT_BUDGET_MS))
    )
    const startedAt = Date.now()
    const deadline = startedAt + budget
    const requestId = options.requestId ?? `search-${startedAt}`
    const books = this.store
      .listBooks()
      .filter((book) => book.archived !== true)
      .filter((book) => book.kind === 'novel' || book.format === 'pdf')
    const hits: GlobalSearchHit[] = []
    let booksScanned = 0
    let truncated = false
    let timedOut = false
    let cancelled = false

    const abortIfNeeded = (): boolean => {
      if (options.signal?.aborted === true) {
        cancelled = true
        return true
      }
      return false
    }

    const report = (currentTitle: string): void => {
      options.onProgress?.({
        requestId,
        booksScanned,
        booksTotal: books.length,
        hits: hits.length,
        currentTitle
      })
    }

    report('')

    for (const book of books) {
      if (abortIfNeeded()) break
      if (Date.now() >= deadline) {
        timedOut = true
        break
      }
      if (hits.length >= limit) {
        truncated = true
        break
      }
      report(book.title)
      try {
        const index = await this.indexFor(book)
        const bookHits = scanIndex(index, lowerNeedle, needle.length, PER_BOOK_HITS)
        for (const hit of bookHits) {
          if (hits.length >= limit) {
            truncated = true
            break
          }
          hits.push({
            bookId: book.id,
            bookTitle: book.title,
            bookAuthor: book.author,
            bookKind: book.kind === 'novel' ? 'novel' : 'pdf',
            chapterIndex: hit.chapter.index,
            chapterTitle: hit.chapter.title,
            offset: hit.offset,
            length: needle.length,
            snippet: hit.snippet.snippet,
            highlightStart: hit.snippet.highlightStart,
            highlightEnd: hit.snippet.highlightEnd
          })
        }
        booksScanned += 1
      } catch (error) {
        // 单本失败（文件没了 / PDF 解不开 / 超大）不终止全库搜索；
        // 记在日志里，下一次搜索还会重试。
        console.warn(`[search] 跳过《${book.title}》：`, error instanceof Error ? error.message : error)
      }
      if (booksScanned % YIELD_EVERY === 0) {
        report(book.title)
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
    }
    report('')
    return {
      query: needle,
      hits,
      booksScanned,
      booksTotal: books.length,
      truncated,
      timedOut,
      cancelled,
      elapsedMs: Date.now() - startedAt
    }
  }

  /** 清掉某本书的索引（书被删 / 源被移除时顺手清，避免缓存目录越积越多）。 */
  async forget(bookId: string): Promise<void> {
    this.dropCached(bookId)
    await fs.rm(this.indexPath(bookId), { force: true }).catch(() => undefined)
  }

  private indexPath(bookId: string): string {
    const safe = /^[A-Za-z0-9._-]+$/.test(bookId) ? bookId : Buffer.from(bookId).toString('hex')
    return path.join(this.indexDir, `${safe}.json.gz`)
  }

  private signatureOf(book: BookItem): string {
    if (book.kind === 'novel') {
      return `${book.mtime}:${book.sizeBytes}:${this.rulesSignature()}`
    }
    return `${book.mtime}:${book.sizeBytes}:pdf`
  }

  private async indexFor(book: BookItem): Promise<CachedIndex> {
    const signature = this.signatureOf(book)
    const warm = this.indexCache.get(book.id)
    if (warm !== undefined && warm.signature === signature) {
      // Map 的插入顺序当 LRU：命中后移到末尾
      this.indexCache.delete(book.id)
      this.indexCache.set(book.id, warm)
      return warm
    }
    const cached = await this.readIndex(book.id)
    if (cached !== null && cached.signature === signature) {
      return this.remember(book.id, cached)
    }
    const running = this.building.get(book.id)
    if (running !== undefined) return this.remember(book.id, await running)
    const task = this.buildIndex(book, signature).finally(() => {
      this.building.delete(book.id)
    })
    this.building.set(book.id, task)
    return this.remember(book.id, await task)
  }

  private remember(bookId: string, index: SearchIndexFile): CachedIndex {
    const existing = this.indexCache.get(bookId)
    if (existing !== undefined && existing.signature === index.signature) return existing
    this.dropCached(bookId)
    const lowerChapters = index.chapters.map((chapter) => chapter.text.toLowerCase())
    let chars = 0
    for (const lower of lowerChapters) chars += lower.length
    const entry: CachedIndex = {
      signature: index.signature,
      index,
      lowerChapters,
      chars
    }
    this.indexCache.set(bookId, entry)
    this.indexCacheChars += chars
    while (
      this.indexCache.size > INDEX_CACHE_ENTRIES ||
      this.indexCacheChars > INDEX_CACHE_CHARS
    ) {
      const oldest = this.indexCache.keys().next().value
      if (oldest === undefined) break
      this.dropCached(oldest)
    }
    return entry
  }

  private dropCached(bookId: string): void {
    const existing = this.indexCache.get(bookId)
    if (existing === undefined) return
    this.indexCache.delete(bookId)
    this.indexCacheChars -= existing.chars
  }

  private async readIndex(bookId: string): Promise<SearchIndexFile | null> {
    try {
      const compressed = await fs.readFile(this.indexPath(bookId))
      const raw = await gunzipAsync(compressed)
      const parsed = JSON.parse(raw.toString('utf8')) as SearchIndexFile
      if (parsed.version !== INDEX_VERSION || !Array.isArray(parsed.chapters)) return null
      return parsed
    } catch {
      return null
    }
  }

  private async buildIndex(book: BookItem, signature: string): Promise<SearchIndexFile> {
    let chapters: SearchChapter[] = []
    let truncated = false
    if (book.kind === 'novel') {
      const text = await this.novel.chapterTexts(book.id)
      chapters = text.chapters
      truncated = text.truncated
    } else {
      const source = this.store.getSource(book.sourceId)
      if (source === null) throw new Error('所属挂载源已被移除')
      const provider = this.getProvider(source)
      const pdf = await extractPdfText(book, provider)
      chapters = pdf.pages.map((page) => ({
        index: page.index,
        id: String(page.index),
        title: page.title,
        text: page.text
      }))
      truncated = pdf.truncated
    }
    const file: SearchIndexFile = {
      version: INDEX_VERSION,
      signature,
      chapters,
      truncated
    }
    // 缓存写入不挡本次搜索：写失败只意味着下次重建，不影响结果。
    void this.writeIndex(book.id, file)
    return file
  }

  private async writeIndex(bookId: string, file: SearchIndexFile): Promise<void> {
    try {
      await fs.mkdir(this.indexDir, { recursive: true })
      const compressed = await gzipAsync(Buffer.from(JSON.stringify(file), 'utf8'))
      const target = this.indexPath(bookId)
      const temporary = `${target}.${process.pid}.tmp`
      await fs.writeFile(temporary, compressed)
      await fs.rename(temporary, target)
    } catch (error) {
      console.warn('[search] 写索引失败：', error instanceof Error ? error.message : error)
    }
  }
}

function scanIndex(
  cached: CachedIndex,
  lowerNeedle: string,
  needleLength: number,
  perBookLimit: number
): Array<{ chapter: SearchChapter; offset: number; snippet: ReturnType<typeof searchSnippet> }> {
  const found: Array<{
    chapter: SearchChapter
    offset: number
    snippet: ReturnType<typeof searchSnippet>
  }> = []
  const chapters = cached.index.chapters
  for (let index = 0; index < chapters.length; index += 1) {
    const chapter = chapters[index]!
    const lower = cached.lowerChapters[index] ?? ''
    let from = 0
    while (from <= lower.length && found.length < perBookLimit) {
      const at = lower.indexOf(lowerNeedle, from)
      if (at < 0) break
      found.push({
        chapter,
        offset: at,
        snippet: searchSnippet(chapter.text, at, needleLength)
      })
      from = at + Math.max(1, needleLength)
    }
    if (found.length >= perBookLimit) break
  }
  return found
}
