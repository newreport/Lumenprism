/**
 * 书库快照的清洗与规范化（纯函数）。
 *
 * 从 libraryStore.ts 里搬出来，逻辑未改：这里不碰 SQLite、不读写文件，
 * 只把旧版本 / 手改 / 脏数据收敛成可安全流到渲染层的形状。
 * `LibrarySnapshot` 仍由 libraryStore 定义，这里只做 type-only 引用。
 */

import type {
  AnnotationRect,
  BookItem,
  BookKind,
  BookMetaPatch,
  Collection,
  CollectionRule,
  SourceRecord,
  TagNode
} from '@reader/core'
import { natCompare } from '@reader/core'
import type { LibrarySnapshot } from './libraryStore'

export const MAX_TAGS_PER_BOOK = 12
export const MAX_TAG_LENGTH = 24
export const MAX_AUTHOR_LENGTH = 80
export const MAX_SERIES_LENGTH = 80
export const MAX_TAG_DEPTH = 4
export const MAX_TAGS_TOTAL = 500
export const MAX_COLLECTIONS_TOTAL = 200
export const MAX_COLLECTION_MEMBERS = 5000
export const MAX_COLLECTION_NAME_LENGTH = 60
/** 合集嵌套层数上限（与标签树同口径） */
export const MAX_COLLECTION_DEPTH = 4
export function cloneBook(book: BookItem): BookItem {
  return {
    ...book,
    evidence: [...book.evidence],
    tags: [...book.tags],
    progress: book.progress === null ? null : { ...book.progress },
  }
}

/** 矩形只接受页内归一化坐标；脏值直接丢弃，避免画出屏幕外的色块。 */
export function normalizeRects(rects: readonly AnnotationRect[]): AnnotationRect[] {
  return rects
    .filter(
      (rect) =>
        Number.isFinite(rect.pageIndex) &&
        Number.isFinite(rect.x) &&
        Number.isFinite(rect.y) &&
        Number.isFinite(rect.width) &&
        Number.isFinite(rect.height) &&
        rect.width > 0 &&
        rect.height > 0
    )
    .map((rect) => ({
      pageIndex: Math.max(0, Math.round(rect.pageIndex)),
      x: Math.min(1, Math.max(0, rect.x)),
      y: Math.min(1, Math.max(0, rect.y)),
      width: Math.min(1, Math.max(0, rect.width)),
      height: Math.min(1, Math.max(0, rect.height))
    }))
}

/** 本机时区的 YYYY-MM-DD。统计按用户的生活日切，不按 UTC。 */
export function dayKeyOf(timestamp: number): string {
  const date = new Date(timestamp)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** 本机日历上加减天数（跨夏令时也不会跳天/重天）。 */
export function shiftLocalDays(timestamp: number, deltaDays: number): number {
  const date = new Date(timestamp)
  date.setDate(date.getDate() + deltaDays)
  return date.getTime()
}

export function groupPathOf(relPath: string): string {
  const normalized = relPath.replace(/\\/g, '/')
  const slash = normalized.lastIndexOf('/')
  return slash <= 0 ? '' : normalized.slice(0, slash)
}

/** 标签清洗：去空白、去重、限长限量；顺序按用户输入保留。 */
export function normalizeTags(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of input) {
    if (typeof raw !== 'string') continue
    const tag = raw.replace(/[\r\n\t]/g, ' ').trim().slice(0, MAX_TAG_LENGTH)
    if (tag.length === 0) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length >= MAX_TAGS_PER_BOOK) break
  }
  return out
}

export function normalizeOptionalText(input: unknown, maxLength: number): string | null {
  if (typeof input !== 'string') return null
  const text = input.replace(/[\r\n\t]/g, ' ').trim().slice(0, maxLength)
  return text.length === 0 ? null : text
}

export function normalizeSeriesIndex(input: unknown): number | null {
  if (typeof input !== 'number' || !Number.isFinite(input)) return null
  const value = Math.trunc(input)
  return value >= 0 ? value : null
}

/**
 * 标签节点清洗。
 *
 * 标签树的约束比字段多：
 *  - id 必须非空且唯一（重复的会让「按标签筛选」漏书）；
 *  - name 非空、限长；
 *  - parentId 必须指向存在的节点，否则会被当成顶级（避免出现指向幽灵的环）。
 */
export function sanitizeTags(raw: unknown): TagNode[] {
  if (!Array.isArray(raw)) return []
  const out: TagNode[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!isPlainObject(item)) continue
    const id = typeof item['id'] === 'string' ? item['id'].trim() : ''
    if (id.length === 0 || id.length > 64) continue
    if (seen.has(id)) continue
    const name = typeof item['name'] === 'string' ? item['name'].replace(/[\r\n\t]/g, ' ').trim() : ''
    if (name.length === 0) continue
    const createdAt = Number.isFinite(Number(item['createdAt'])) ? Number(item['createdAt']) : 0
    out.push({
      id,
      name: name.slice(0, MAX_TAG_LENGTH),
      parentId: typeof item['parentId'] === 'string' ? item['parentId'] : null,
      createdAt,
    })
    seen.add(id)
    if (out.length >= MAX_TAGS_TOTAL) break
  }
  return out
}

/** 合集规则清洗：只认白名单 kind，非法值退成 null（视为手动合集）。 */
export function sanitizeRule(raw: unknown): CollectionRule | null {
  if (!isPlainObject(raw)) return null
  const kind = raw['kind']
  const value = raw['value']
  if (typeof value !== 'string') return null
  if (kind === 'kind' && (value === 'comic' || value === 'novel' || value === 'unsupported')) {
    return { kind: 'kind', value }
  }
  if (kind === 'tag' || kind === 'source' || kind === 'series') {
    return { kind, value }
  }
  return null
}

export function sanitizeCollections(raw: unknown): Collection[] {
  if (!Array.isArray(raw)) return []
  const out: Collection[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!isPlainObject(item)) continue
    const id = typeof item['id'] === 'string' ? item['id'].trim() : ''
    if (id.length === 0 || id.length > 64 || seen.has(id)) continue
    const name = typeof item['name'] === 'string' ? item['name'].replace(/[\r\n\t]/g, ' ').trim() : ''
    if (name.length === 0) continue
    const bookIds = Array.isArray(item['bookIds'])
      ? [...new Set((item['bookIds'] as unknown[]).filter((v): v is string => typeof v === 'string'))].slice(
          0,
          MAX_COLLECTION_MEMBERS,
        )
      : []
    const createdAt = Number.isFinite(Number(item['createdAt'])) ? Number(item['createdAt']) : 0
    const updatedAt = Number.isFinite(Number(item['updatedAt'])) ? Number(item['updatedAt']) : createdAt
    out.push({
      id,
      name: name.slice(0, MAX_COLLECTION_NAME_LENGTH),
      description:
        typeof item['description'] === 'string' && item['description'].trim().length > 0
          ? item['description'].trim().slice(0, MAX_COLLECTION_NAME_LENGTH * 3)
          : null,
      bookIds,
      rule: sanitizeRule(item['rule']),
      parentId: typeof item['parentId'] === 'string' && item['parentId'].trim().length > 0
        ? item['parentId'].trim()
        : null,
      createdAt,
      updatedAt,
    })
    seen.add(id)
    if (out.length >= MAX_COLLECTIONS_TOTAL) break
  }
  return out
}

/**
 * 老快照（v2 及以前）没有 groupPath / tags / author / series 字段。
 * 这里统一补齐，而不是在每个用到的地方判空 —— 缺字段的 BookItem 一旦流到
 * 渲染层就会变成「undefined 参与排序」的隐性 bug。
 *
 * v6 起多了一个 `coverAspect`（封面宽高比，REQ-18）：v5 及更早的快照没有它，
 * 补成 `null`（= 已知但拿不到，界面回退 2:3）。**必须补成 null 而不是留
 * undefined**：undefined 在 JSON 里会整个字段消失，读回来还是 undefined，
 * 「没有这个字段」和「这个字段是 null」永远分不清。
 */
export function normalizeBook(raw: BookItem): BookItem {
  const relPath = typeof raw.relPath === 'string' ? raw.relPath : ''
  const groupPath = typeof raw.groupPath === 'string' ? raw.groupPath : groupPathOf(relPath)
  const segments = groupPath === '' ? [] : groupPath.split('/')
  const lastSegment = segments.length === 0 ? null : segments[segments.length - 1] ?? null
  const rawAspect = raw.coverAspect
  return {
    ...raw,
    relPath,
    groupPath,
    tags: normalizeTags(raw.tags),
    tagIds: Array.isArray(raw.tagIds)
      ? [...new Set((raw.tagIds as unknown[]).filter((v): v is string => typeof v === 'string'))].slice(
          0,
          MAX_TAGS_PER_BOOK,
        )
      : [],
    author: normalizeOptionalText(raw.author, MAX_AUTHOR_LENGTH),
    series:
      typeof raw.series === 'string'
        ? normalizeOptionalText(raw.series, MAX_SERIES_LENGTH)
        : lastSegment,
    status: normalizeOptionalText(raw.status, MAX_SERIES_LENGTH),
    folderNameParsed: raw.folderNameParsed === true,
    seriesIndex: normalizeSeriesIndex(raw.seriesIndex),
    coverAspect:
      typeof rawAspect === 'number' && Number.isFinite(rawAspect) && rawAspect > 0 ? rawAspect : null,
  }
}

/**
 * 书架默认顺序：最近读过的在前，未读的排在后面；
 * 同组内按 relPath 自然序（「第02话」不会跑到「第01话」前面）。
 * 顺序不依赖扫描插入顺序 —— 并发扫描的完成顺序对结果没有任何影响。
 */
export function compareForShelf(left: BookItem, right: BookItem): number {
  const leftRecent = left.progress === null ? -1 : left.progress.updatedAt
  const rightRecent = right.progress === null ? -1 : right.progress.updatedAt
  if (leftRecent !== rightRecent) return rightRecent - leftRecent
  return natCompare(left.relPath, right.relPath)
}

export function clampPermille(value: number): number {
  if (!Number.isFinite(value)) return 0
  const rounded = Math.round(value)
  if (rounded < 0) return 0
  if (rounded > 1000) return 1000
  return rounded
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isBookKind(value: unknown): value is BookKind {
  return value === 'comic' || value === 'novel' || value === 'unsupported'
}

/** 只做必要校验：宁可放过形状可疑的单条，也不要因为一条脏数据丢整库。 */
export function sanitizeSnapshot(raw: unknown): LibrarySnapshot | null {
  if (!isPlainObject(raw)) return null
  const sources = Array.isArray(raw['sources']) ? (raw['sources'] as SourceRecord[]) : []
  const rawBooks = Array.isArray(raw['books']) ? (raw['books'] as BookItem[]) : []
  const rawOverrides = raw['overrides']
  const overrides: Record<string, BookKind> = {}
  if (isPlainObject(rawOverrides)) {
    for (const [key, value] of Object.entries(rawOverrides)) {
      if (isBookKind(value)) overrides[key] = value
    }
  }
  const meta: Record<string, BookMetaPatch> = {}
  if (isPlainObject(raw['meta'])) {
    for (const [key, value] of Object.entries(raw['meta'] as Record<string, unknown>)) {
      if (!isPlainObject(value)) continue
      const patch: BookMetaPatch = {}
      if ('tags' in value) patch.tags = normalizeTags(value['tags'])
      if ('tagIds' in value && Array.isArray(value['tagIds'])) {
        patch.tagIds = [
          ...new Set((value['tagIds'] as unknown[]).filter((v): v is string => typeof v === 'string')),
        ].slice(0, MAX_TAGS_PER_BOOK)
      }
      if ('author' in value) patch.author = normalizeOptionalText(value['author'], MAX_AUTHOR_LENGTH)
      if ('series' in value) patch.series = normalizeOptionalText(value['series'], MAX_SERIES_LENGTH)
      if ('seriesIndex' in value) patch.seriesIndex = normalizeSeriesIndex(value['seriesIndex'])
      if (Object.keys(patch).length > 0) meta[key] = patch
    }
  }
  const rawVersion = raw['version']
  const tags = sanitizeTags(raw['tags'])
  const tagIds = new Set(tags.map((tag) => tag.id))
  // parentId 指向不存在节点的标签降级为顶级：宁可少一层，也不留一条断链
  for (const tag of tags) {
    if (tag.parentId !== null && !tagIds.has(tag.parentId)) tag.parentId = null
  }
  return {
    // 缺失版本号的是 S0 之前的快照，按 v1 处理
    version: typeof rawVersion === 'number' && Number.isFinite(rawVersion) ? Math.trunc(rawVersion) : 1,
    sources: sources.filter((item) => isPlainObject(item) && typeof item['id'] === 'string'),
    books: rawBooks
      .filter((item) => isPlainObject(item) && typeof item['id'] === 'string')
      .map(normalizeBook),
    overrides,
    meta,
    tags,
    collections: sanitizeCollections(raw['collections']),
  }
}
