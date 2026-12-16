import type { NovelSearchHit } from './novel'

/**
 * 全库检索命中（B9）。
 *
 * 与单书 `NovelSearchHit` 的区别：这里带书名/作者，并且小说与 PDF 共用一套结果。
 * `chapterIndex` 对 PDF 是页码；`offset` 是章节扁平文本或 PDF 页文本内的字符偏移。
 */
export interface GlobalSearchHit {
  bookId: string
  bookTitle: string
  bookAuthor: string | null
  bookKind: 'novel' | 'pdf'
  /** 小说章节序号；PDF 为页索引 */
  chapterIndex: number
  chapterTitle: string
  offset: number
  length: number
  snippet: string
  highlightStart: number
  highlightEnd: number
}

export interface GlobalSearchResult {
  query: string
  hits: GlobalSearchHit[]
  /** 本次实际检查过的书数 / 参与检索的书总数 */
  booksScanned: number
  booksTotal: number
  /** 命中上限被截断 */
  truncated: boolean
  /** 时间预算用完，结果只是前缀（UI 必须明说） */
  timedOut: boolean
  /** 用户取消 */
  cancelled: boolean
  elapsedMs: number
}

export interface GlobalSearchProgress {
  requestId: string
  booksScanned: number
  booksTotal: number
  hits: number
  currentTitle: string
}
