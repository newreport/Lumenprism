/**
 * 书库体检：只做「发现问题」，不替用户删书。
 *
 * 参考 Koodo / Calibre 的库维护思路，但把破坏性动作全部留给用户：
 * 这里输出重复组、缺文件、元数据缺口、空文件与不支持项，UI 只负责展示与跳转。
 *
 * 纯函数，不碰文件系统。缺文件由主进程用 `fs.access` 检查后把 id 集合传进来，
 * 这样 core 可以在 verify 里用内存数据直接跑，不需要真实路径。
 */

import type { BookFormat, BookItem, BookKind } from '../types'

export type DuplicateReason = 'same-hash' | 'same-title' | 'same-file' | 'same-series'

export interface HealthBook {
  id: string
  title: string
  author: string | null
  series: string | null
  seriesIndex: number | null
  format: BookFormat
  kind: BookKind
  sizeBytes: number
  pageCount: number | null
  coverPath: string | null
  uri: string
  relPath: string
  sourceId: string
  /** 同体积候选文件的 MD5；没有参与哈希的书为 null */
  fileHash?: string | null
}

export interface DuplicateGroup {
  /** 稳定 key，渲染层当 React key 用 */
  key: string
  reason: DuplicateReason
  /** 展示用标题（系列组是「系列 #卷号」） */
  label: string
  books: HealthBook[]
}

export interface LibraryHealthSummary {
  total: number
  /** 截断前的重复组总数（弹窗只展示前 60 组） */
  duplicateGroups: number
  /** 重复组是否被截断，界面需要提示「只显示前 60 组」 */
  duplicateGroupsTruncated?: boolean
  duplicateBooks: number
  missingFiles: number
  missingCover: number
  missingAuthor: number
  missingSeries: number
  unsupported: number
  emptyFiles: number
  /** 远程源没有做逐文件 stat，界面需要明确说明「未检查」 */
  remoteSkipped: number
}

export interface MetadataGap {
  book: HealthBook
  /** 缺什么：cover / author / series */
  missing: Array<'cover' | 'author' | 'series'>
}

export interface LibraryHealthReport {
  summary: LibraryHealthSummary
  duplicateGroups: DuplicateGroup[]
  missingFiles: HealthBook[]
  metadataGaps: MetadataGap[]
  unsupported: HealthBook[]
  emptyFiles: HealthBook[]
}

/** 单个列表最多带多少条：弹窗是「看一眼」不是数据导出，太多只会卡 DOM。 */
const MAX_LIST = 80
const MAX_DUPLICATE_GROUPS = 60

const GENERIC_TITLES = new Set([
  'book',
  'books',
  'comic',
  'manga',
  'novel',
  'untitled',
  'unknown',
  '未命名',
  '无题',
  '漫画',
  '小说',
])

function normalizeText(value: string | null | undefined): string {
  if (typeof value !== 'string') return ''
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\.(zip|cbz|cbr|pdf|epub|mobi|azw3?|txt|md|markdown)$/i, '')
    // 只去掉**开头**的方括号标签（[作者] / 【完结】），不能把书名里的
    // 「[第 2 卷]」也吃掉，否则同系列不同卷会被误判成重复。
    .replace(/^\s*(?:[\[【(（][^\]】)）]{0,40}[\]】)）]\s*)+/g, '')
    .replace(/\s*[（(]\s*(?:copy|副本|\d{1,2})\s*[)）]\s*$/i, ' ')
    .replace(/[\s_·•.,，。:：;；!！?？'"“”‘’\-—~～/\\|]+/g, '')
    .trim()
}

function normalizeAuthor(value: string | null): string {
  if (value === null) return ''
  return value
    .normalize('NFKC')
    .toLowerCase()
    .split(/[;,/、，；]/)[0]
    ?.replace(/[\s_·•.,，。:：;；!！?？'"“”‘’\-—~～/\\|]+/g, '')
    .trim() ?? ''
}

function toHealthBook(book: BookItem): HealthBook {
  return {
    id: book.id,
    title: book.title,
    author: book.author,
    series: book.series,
    seriesIndex: book.seriesIndex,
    format: book.format,
    kind: book.kind,
    sizeBytes: book.sizeBytes,
    pageCount: book.pageCount,
    coverPath: book.coverPath,
    uri: book.uri,
    relPath: book.relPath,
    sourceId: book.sourceId,
  }
}

function groupKey(prefix: string, parts: Array<string | number | null>): string {
  return `${prefix}:${parts.map((part) => (part === null ? '' : String(part))).join('|')}`
}

function makeGroup(
  reason: DuplicateReason,
  label: string,
  books: BookItem[],
  hashOf?: ReadonlyMap<string, string>,
): DuplicateGroup {
  return {
    key: groupKey(reason, [label, ...books.map((book) => book.id)]),
    reason,
    label,
    books: books.map((book) => {
      const item = toHealthBook(book)
      const hash = hashOf?.get(book.id)
      return hash === undefined ? item : { ...item, fileHash: hash }
    }),
  }
}

/**
 * 找出三类重复：
 *  1. 同名同作者（最强，跨格式也算）；
 *  2. 同名但作者都为空时，要求格式 + 页数 + 体积也一致（防「第01话」这种同名不同书）；
 *  3. 同系列同卷号（常见于 EPUB / MOBI / PDF 三份同一卷）。
 *
 * 一本书只进一个组：先同名，再同系列，最后同文件签名，避免同一批书在界面上
 * 被报三遍，让「到底该删哪本」更难判断。
 */
export function findDuplicateGroups(
  books: readonly BookItem[],
  hashOf: ReadonlyMap<string, string> = new Map(),
): DuplicateGroup[] {
  return collectDuplicateGroups(books, hashOf).groups
}

/**
 * 同 `findDuplicateGroups`，但额外带回**截断前**的组数。
 *
 * 弹窗只展示前 60 组（再多 DOM 会卡），以前截断是静默的：
 * summary 报「重复 60 组」，用户以为只有 60 组，其实后面还有。
 */
export function collectDuplicateGroups(
  books: readonly BookItem[],
  hashOf: ReadonlyMap<string, string> = new Map(),
): { groups: DuplicateGroup[]; total: number } {
  const allGroups: DuplicateGroup[] = []
  const claimed = new Set<string>()

  // 0) 内容完全相同（MD5）：比书名可靠，优先命中并标记，避免下面的同名/同系列重复报。
  const byHash = new Map<string, BookItem[]>()
  for (const book of books) {
    if (book.kind === 'unsupported') continue
    const hash = hashOf.get(book.id)
    if (hash === undefined || hash.length === 0) continue
    const list = byHash.get(hash)
    if (list === undefined) byHash.set(hash, [book])
    else list.push(book)
  }
  for (const [hash, bucket] of byHash) {
    if (bucket.length < 2) continue
    const first = bucket[0]
    if (first === undefined) continue
    allGroups.push(makeGroup('same-hash', first.title, bucket, hashOf))
    for (const book of bucket) claimed.add(book.id)
  }

  const byTitle = new Map<string, BookItem[]>()
  for (const book of books) {
    if (book.kind === 'unsupported') continue
    if (claimed.has(book.id)) continue
    const title = normalizeText(book.title)
    if (title.length < 2 || GENERIC_TITLES.has(title)) continue
    const list = byTitle.get(title)
    if (list === undefined) byTitle.set(title, [book])
    else list.push(book)
  }

  for (const list of byTitle.values()) {
    if (list.length < 2) continue
    const byAuthor = new Map<string, BookItem[]>()
    for (const book of list) {
      const author = normalizeAuthor(book.author)
      const key = author.length > 0 ? `a:${author}` : 'a:'
      const bucket = byAuthor.get(key)
      if (bucket === undefined) byAuthor.set(key, [book])
      else bucket.push(book)
    }
    for (const [authorKey, bucket] of byAuthor) {
      if (bucket.length < 2) continue
      if (authorKey === 'a:') {
        // 作者都为空：再按格式 + 页数 + 体积分桶，避免把同名的不同话数并成一组
        const bySignature = new Map<string, BookItem[]>()
        for (const book of bucket) {
          const signature = `${book.format}|${book.pageCount ?? ''}|${book.sizeBytes}`
          const signatureBucket = bySignature.get(signature)
          if (signatureBucket === undefined) bySignature.set(signature, [book])
          else signatureBucket.push(book)
        }
        for (const same of bySignature.values()) {
          if (same.length < 2) continue
          allGroups.push(makeGroup('same-file', same[0]?.title ?? '', same, hashOf))
          for (const book of same) claimed.add(book.id)
        }
        continue
      }
      allGroups.push(makeGroup('same-title', bucket[0]?.title ?? '', bucket, hashOf))
      for (const book of bucket) claimed.add(book.id)
    }
  }

  // 同系列同卷：跨格式的三份同一卷。标题/作者都给不出线索时尤其有用。
  const bySeries = new Map<string, BookItem[]>()
  for (const book of books) {
    if (book.kind === 'unsupported' || claimed.has(book.id)) continue
    const series = normalizeText(book.series)
    if (series.length < 2 || book.seriesIndex === null) continue
    const key = `${series}#${book.seriesIndex}`
    const bucket = bySeries.get(key)
    if (bucket === undefined) bySeries.set(key, [book])
    else bucket.push(book)
  }
  for (const bucket of bySeries.values()) {
    if (bucket.length < 2) continue
    const first = bucket[0]
    if (first === undefined) continue
    allGroups.push(makeGroup('same-series', `${first.series ?? ''} #${first.seriesIndex ?? ''}`, bucket, hashOf))
    for (const book of bucket) claimed.add(book.id)
  }

  const groups = allGroups
    .sort((left, right) => right.books.length - left.books.length)
  return { groups: groups.slice(0, MAX_DUPLICATE_GROUPS), total: groups.length }
}

/**
 * 生成完整报告。`missingIds` 是主进程 stat 失败的书 id；远程源不传，
 * 由 `remoteSkipped` 单独说明，避免把「网络没连上」误报成「文件被删」。
 */
export function buildLibraryHealth(
  books: readonly BookItem[],
  missingIds: ReadonlySet<string> = new Set(),
  remoteSkipped = 0,
  fileHashes: ReadonlyMap<string, string> = new Map(),
): LibraryHealthReport {
  const collected = collectDuplicateGroups(books, fileHashes)
  const duplicateGroups = collected.groups
  const duplicateBooks = duplicateGroups.reduce((sum, group) => sum + group.books.length, 0)

  const missingFiles: HealthBook[] = []
  const metadataGaps: MetadataGap[] = []
  const unsupported: HealthBook[] = []
  const emptyFiles: HealthBook[] = []

  let missingFilesCount = 0
  let missingCover = 0
  let missingAuthor = 0
  let missingSeries = 0

  for (const book of books) {
    if (missingIds.has(book.id)) {
      missingFilesCount += 1
      if (missingFiles.length < MAX_LIST) missingFiles.push(toHealthBook(book))
    }
    if (book.kind === 'unsupported') {
      if (unsupported.length < MAX_LIST) unsupported.push(toHealthBook(book))
      continue
    }
    if (book.sizeBytes <= 0) {
      if (emptyFiles.length < MAX_LIST) emptyFiles.push(toHealthBook(book))
    }

    const missing: MetadataGap['missing'] = []
    if (book.coverPath === null || book.coverPath.trim() === '') {
      missingCover += 1
      missing.push('cover')
    }
    if ((book.author ?? '').trim() === '') {
      missingAuthor += 1
      missing.push('author')
    }
    if ((book.series ?? '').trim() === '') {
      missingSeries += 1
      missing.push('series')
    }
    if (missing.length > 0 && metadataGaps.length < MAX_LIST) {
      metadataGaps.push({ book: toHealthBook(book), missing })
    }
  }

  return {
    summary: {
      total: books.length,
      duplicateGroups: collected.total,
      duplicateBooks,
      duplicateGroupsTruncated: collected.total > duplicateGroups.length,
      missingFiles: missingFilesCount,
      missingCover,
      missingAuthor,
      missingSeries,
      unsupported: books.filter((book) => book.kind === 'unsupported').length,
      emptyFiles: books.filter((book) => book.sizeBytes <= 0).length,
      remoteSkipped,
    },
    duplicateGroups,
    missingFiles,
    metadataGaps,
    unsupported,
    emptyFiles,
  }
}
