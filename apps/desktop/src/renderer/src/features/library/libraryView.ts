import { compareNames, natCompare, sortBooks } from '@reader/core'
import type { BookFormat, BookItem, ShelfFormat, ShelfSortKey, SortDirection } from '@reader/core'
import { buildDescendants, buildTagPaths } from '@/lib/tagTree'
import {
  buildDirectoryStats,
  buildDrillableDirs,
  buildRootBucketStat,
  firstLevelEntries,
  isInBrowsingDir,
  lastSegmentOf,
  nextLevelKeyOf,
  topLevelDirOf,
  type DirectoryEntry
} from '@/lib/directoryStats'
import { t } from '@/lib/i18n'
import { matchesFormatFilter } from '@/store/slices/organization'
import type { KindFilter } from './shelfControls'

export interface LibraryViewInput {
  books: BookItem[]
  sources: Array<{ id: string; label: string }>
  currentSourceId: string | null
  showArchived: boolean
  browsingDir: string | null
  tags: Parameters<typeof buildTagPaths>[0]
  collections: Array<{ id: string; name: string; bookIds: string[] }>
  shelfFormat: ShelfFormat
  deferredQuery: string
  kind: KindFilter
  onlyFavorites: boolean
  formatFilter: BookFormat | null
  activeTag: string | null
  activeCollection: string | null
  sortKey: ShelfSortKey
  sortDir: SortDirection
}

/* ── L1 作用域层：只跟书库、当前源、归档开关走 ─────────────────────── */

export interface LibraryScope {
  sourceBooks: BookItem[]
  libraryBooks: BookItem[]
  archivedCount: number
}

export function buildLibraryScope(
  input: Pick<LibraryViewInput, 'books' | 'currentSourceId' | 'showArchived'>
): LibraryScope {
  const sourceBooks = input.books.filter((book) =>
    input.currentSourceId ? book.sourceId === input.currentSourceId : true
  )
  // v2.2：已归档是独立分类，不是「包含归档」的开关。
  const libraryBooks = sourceBooks.filter((book) =>
    input.showArchived ? book.archived === true : book.archived !== true
  )
  let archivedCount = 0
  for (const book of sourceBooks) {
    if (book.archived === true) archivedCount += 1
  }
  return { sourceBooks, libraryBooks, archivedCount }
}

/* ── L2 目录层：目录统计、文件夹卡与当前浏览目录 ───────────────────── */

export interface LibraryDirectory {
  directoryStats: ReturnType<typeof buildDirectoryStats>
  rootBucketStat: { count: number; bytes: number }
  folderCards: DirectoryEntry[]
  folderCoverBooks: Map<string, BookItem[]>
  coverCandidatesOf(dir: string): BookItem[]
  browsedBooks: BookItem[]
  statsByGroupKey: Map<string, { count: number; bytes: number }> | undefined
  drillableKeys: ReadonlySet<string> | undefined
}

export function buildLibraryDirectory(
  input: Pick<LibraryViewInput, 'browsingDir' | 'shelfFormat'> & { libraryBooks: BookItem[] }
): LibraryDirectory {
  const { libraryBooks, browsingDir, shelfFormat } = input
  const directoryStats = buildDirectoryStats(libraryBooks)
  const rootBucketStat = buildRootBucketStat(libraryBooks)
  const compareFolderNames = (left: string, right: string): number =>
    compareNames(left, right) || natCompare(left, right)
  const folderCards = firstLevelEntries(directoryStats, rootBucketStat, compareFolderNames)

  const folderCoverBooks = new Map<string, BookItem[]>()
  for (const book of libraryBooks) {
    const key = topLevelDirOf(book.groupPath)
    const list = folderCoverBooks.get(key)
    if (list === undefined) folderCoverBooks.set(key, [book])
    else list.push(book)
  }
  const coverCandidatesOf = (dir: string): BookItem[] => folderCoverBooks.get(dir) ?? []
  const browsedBooks =
    browsingDir === null
      ? libraryBooks
      : libraryBooks.filter((book) => isInBrowsingDir(book.groupPath, browsingDir))

  let statsByGroupKey: Map<string, { count: number; bytes: number }> | undefined
  if (browsingDir !== null) {
    if (browsingDir === '') {
      statsByGroupKey = new Map([['', rootBucketStat]])
    } else {
      let directCount = 0
      let directBytes = 0
      for (const book of browsedBooks) {
        if (book.groupPath !== browsingDir) continue
        directCount += 1
        directBytes += Number.isFinite(book.sizeBytes) ? book.sizeBytes : 0
      }
      statsByGroupKey = new Map(directoryStats)
      statsByGroupKey.set(browsingDir, { count: directCount, bytes: directBytes })
    }
  }

  const drillableKeys = (() => {
    if (shelfFormat !== 'folder' || browsingDir === null || browsingDir === '') {
      return undefined
    }
    const dirs = buildDrillableDirs(directoryStats)
    dirs.delete(browsingDir)
    return dirs
  })()

  return {
    directoryStats,
    rootBucketStat,
    folderCards: folderCards as DirectoryEntry[],
    folderCoverBooks,
    coverCandidatesOf,
    browsedBooks,
    statsByGroupKey,
    drillableKeys
  }
}

/* ── L3 计数层：四个计数在一趟循环里完成 ───────────────────────────── */

export interface LibraryCounts {
  kindCounts: Record<KindFilter, number>
  favoriteCount: number
  formatCounts: Partial<Record<BookFormat, number>>
  pendingCount: number
  readableCount: number
}

export function buildLibraryCounts(libraryBooks: BookItem[]): LibraryCounts {
  const kindCounts: Record<KindFilter, number> = {
    all: libraryBooks.length,
    comic: 0,
    novel: 0,
    unsupported: 0
  }
  const formatCounts: Partial<Record<BookFormat, number>> = {}
  let favoriteCount = 0
  let pendingCount = 0

  for (const book of libraryBooks) {
    if (book.kind === 'comic') kindCounts.comic += 1
    else if (book.kind === 'novel') kindCounts.novel += 1
    else kindCounts.unsupported += 1

    if (book.favorite === true) favoriteCount += 1
    if (book.needsConfirm && book.kind !== 'unsupported') pendingCount += 1

    const key = book.format === 'azw3' ? 'mobi' : book.format
    formatCounts[key] = (formatCounts[key] ?? 0) + 1
  }

  return {
    kindCounts,
    favoriteCount,
    formatCounts,
    pendingCount,
    readableCount: kindCounts.comic + kindCounts.novel
  }
}

/* ── L4 标签层：标签树、标签计数与两个纯查函数 ─────────────────────── */

export interface LibraryTags {
  tagPaths: Map<string, string>
  tagDescendants: ReturnType<typeof buildDescendants>
  tagChips: Array<{ id: string; name: string; count: number }>
  matchesTag(book: BookItem, chipId: string): boolean
  tagNamesOf(book: BookItem): string[]
}

export function buildLibraryTags(
  libraryBooks: BookItem[],
  tags: LibraryViewInput['tags']
): LibraryTags {
  const tagPaths = buildTagPaths(tags)
  const tagDescendants = buildDescendants(tags)
  const tagCounts = new Map<string, number>()
  const tagDisplay = new Map<string, string>()
  for (const book of libraryBooks) {
    if (book.kind === 'unsupported') continue
    for (const id of book.tagIds) {
      const key = `tag:${id}`
      tagCounts.set(key, (tagCounts.get(key) ?? 0) + 1)
      if (!tagDisplay.has(key)) tagDisplay.set(key, tagPaths.get(id) ?? id)
    }
    for (const name of book.tags) {
      const key = `flat:${name}`
      tagCounts.set(key, (tagCounts.get(key) ?? 0) + 1)
      if (!tagDisplay.has(key)) tagDisplay.set(key, name)
    }
  }
  const tagChips = [...tagCounts.entries()]
    .map(([id, count]) => ({ id, name: tagDisplay.get(id) ?? id, count }))
    .sort((a, b) => b.count - a.count || compareNames(a.name, b.name))

  const matchesTag = (book: BookItem, chipId: string): boolean => {
    if (chipId.startsWith('flat:')) return book.tags.includes(chipId.slice(5))
    const descendants = tagDescendants.get(chipId.slice(4))
    if (descendants === undefined) return false
    return book.tagIds.some((id) => descendants.has(id))
  }

  const tagNamesCache = new WeakMap<BookItem, string[]>()
  const tagNamesOf = (book: BookItem): string[] => {
    const cached = tagNamesCache.get(book)
    if (cached) return cached
    const names =
      book.tagIds.length > 0 ? book.tagIds.map((id) => tagPaths.get(id) ?? id) : book.tags
    tagNamesCache.set(book, names)
    return names
  }

  return { tagPaths, tagDescendants, tagChips, matchesTag, tagNamesOf }
}

/* ── L5 可见层：先排一次全集，再在有序数组上做筛选 ─────────────────── */

export function buildLibraryGroupKeyOf(
  shelfFormat: ShelfFormat,
  browsingDir: string | null
): (book: BookItem) => string {
  return (book: BookItem): string => {
    if (shelfFormat !== 'folder') return ''
    if (browsingDir === null || browsingDir === '') {
      return topLevelDirOf(book.groupPath)
    }
    return nextLevelKeyOf(book.groupPath, browsingDir)
  }
}

/**
 * 排序缓存：调用方按 `browsedBooks` 引用 + 排序口径 + 分组口径做 memo，
 * 同一份输入只排一次。筛选在结果上 filter，保序即等价于「先筛后排」。
 */
export function sortLibraryScope(
  browsedBooks: BookItem[],
  sortKey: ShelfSortKey,
  sortDir: SortDirection,
  groupKeyOf: (book: BookItem) => string
): BookItem[] {
  return sortBooks(browsedBooks, sortKey, sortDir, groupKeyOf)
}

export interface LibraryVisible {
  visibleBooks: BookItem[]
  sceneBooks: BookItem[]
  browsedKindCount: number
  scopeCount: number
}

/**
 * 书库搜索的归一化缓存。4k 本书每个键都缓存「标题 / 作者 / 系列」的小写拼接串：
 * 同一本书对象在多次输入之间复用，连续输入时只做 includes，不再重复 toLowerCase。
 * 书对象被替换（改名 / 重新扫描）后 WeakMap 自动释放旧值。
 */
const searchTextCache = new WeakMap<
  BookItem,
  { title: string; author: string | null; series: string | null; text: string }
>()

function searchTextOf(book: BookItem): string {
  const cached = searchTextCache.get(book)
  if (
    cached !== undefined &&
    cached.title === book.title &&
    cached.author === book.author &&
    cached.series === book.series
  ) {
    return cached.text
  }
  const text = `${book.title}\u0000${book.author ?? ''}\u0000${book.series ?? ''}`.toLowerCase()
  searchTextCache.set(book, {
    title: book.title,
    author: book.author,
    series: book.series,
    text
  })
  return text
}

export function buildLibraryVisible(
  input: Pick<
    LibraryViewInput,
    | 'kind'
    | 'onlyFavorites'
    | 'formatFilter'
    | 'activeTag'
    | 'activeCollection'
    | 'collections'
    | 'deferredQuery'
  > & { browsedBooks: BookItem[]; matchesTag(book: BookItem, chipId: string): boolean },
  sortedBooks: BookItem[]
): LibraryVisible {
  const keyword = input.deferredQuery.trim().toLowerCase()
  const formatFilter = input.formatFilter
  const activeCollection =
    input.activeCollection === null
      ? null
      : input.collections.find((collection) => collection.id === input.activeCollection) ?? null
  // 合集成员用 Set 判定：includes 在「几千本 × 合集几百本」时是纯线性空转
  const activeCollectionIds =
    activeCollection === null ? null : new Set(activeCollection.bookIds)
  const inScope = (book: BookItem): boolean => {
    if (input.kind !== 'all' && book.kind !== input.kind) return false
    if (input.onlyFavorites && book.favorite !== true) return false
    if (formatFilter !== null && !matchesFormatFilter(book, formatFilter)) return false
    if (input.activeTag !== null && !input.matchesTag(book, input.activeTag)) return false
    if (activeCollectionIds !== null && !activeCollectionIds.has(book.id)) return false
    return true
  }
  // visible 走已排好的全集；scene 保持书库原始顺序，爆炸视图的分组顺序不变。
  const byCollection = sortedBooks.filter(inScope)
  const sceneBooks = input.browsedBooks.filter(inScope)
  const visibleBooks = keyword
    ? byCollection.filter((book) => searchTextOf(book).includes(keyword))
    : byCollection

  const browsedKindCount =
    input.kind === 'all'
      ? input.browsedBooks.length
      : input.browsedBooks.filter((book) => book.kind === input.kind).length
  const scopeCount =
    input.kind === 'all'
      ? input.browsedBooks.length
      : input.activeTag === null && input.activeCollection === null
        ? browsedKindCount
        : visibleBooks.length

  return { visibleBooks, sceneBooks, browsedKindCount, scopeCount }
}

/* ── L6 派生层：续读与目录系列标签 ─────────────────────────────────── */

export interface LibraryDerived {
  continueBooks: BookItem[]
  directorySeriesLabels: Map<string, string>
  labelOf(key: string): string
}

export function buildLibraryDerived(
  visibleBooks: BookItem[],
  shelfFormat: ShelfFormat,
  browsingDir: string | null,
  groupKeyOf: (book: BookItem) => string
): LibraryDerived {
  const continueBooks = visibleBooks
    .filter((book) => {
      const progress = book.progress
      return (
        progress !== undefined &&
        progress !== null &&
        (progress.permille > 0 || (progress.pageIndex ?? 0) > 0)
      )
    })
    .sort((left, right) => (right.progress?.updatedAt ?? 0) - (left.progress?.updatedAt ?? 0))
    .slice(0, 8)

  const directorySeriesLabels = new Map<string, string>()
  if (shelfFormat === 'folder') {
    for (const book of visibleBooks) {
      const key = groupKeyOf(book)
      if (book.folderNameParsed !== true) continue
      const label = book.series
      if (label !== null && label !== undefined && label !== '' && !directorySeriesLabels.has(key)) {
        directorySeriesLabels.set(key, label)
      }
    }
  }

  const labelOf = (key: string): string => {
    if (shelfFormat !== 'folder') return t('common.all')
    if (key === '') return browsingDir === '' ? t('common.root') : t('shelf.group.ungrouped')
    return directorySeriesLabels.get(key) ?? lastSegmentOf(key)
  }

  return { continueBooks, directorySeriesLabels, labelOf }
}

/* ── 组装：字段名与顺序保持原样 ────────────────────────────────────── */

export function assembleLibraryView(
  input: Pick<LibraryViewInput, 'sources' | 'currentSourceId' | 'collections'>,
  scope: LibraryScope,
  directory: LibraryDirectory,
  counts: LibraryCounts,
  tags: LibraryTags,
  visible: LibraryVisible,
  derived: LibraryDerived,
  groupKeyOf: (book: BookItem) => string
) {
  return {
    sourceLabel: input.sources.find((source) => source.id === input.currentSourceId)?.label ?? null,
    sourceBooks: scope.sourceBooks,
    libraryBooks: scope.libraryBooks,
    collections: input.collections,
    archivedCount: scope.archivedCount,
    directoryStats: directory.directoryStats,
    folderCards: directory.folderCards,
    coverCandidatesOf: directory.coverCandidatesOf,
    browsedBooks: directory.browsedBooks,
    statsByGroupKey: directory.statsByGroupKey,
    drillableKeys: directory.drillableKeys,
    kindCounts: counts.kindCounts,
    tagChips: tags.tagChips,
    matchesTag: tags.matchesTag,
    groupKeyOf,
    tagNamesOf: tags.tagNamesOf,
    readableCount: counts.readableCount,
    visibleBooks: visible.visibleBooks,
    /**
     * 爆炸书库用的「搜索前」集合：已叠加类型 / 收藏 / 格式 / 标签 / 合集，
     * 但保留不匹配搜索的书。这样搜索时组不会整块消失，只淡化。
     */
    sceneBooks: visible.sceneBooks,
    favoriteCount: counts.favoriteCount,
    formatCounts: counts.formatCounts,
    continueBooks: derived.continueBooks,
    labelOf: derived.labelOf,
    browsedKindCount: visible.browsedKindCount,
    scopeCount: visible.scopeCount,
    pendingCount: counts.pendingCount
  }
}

/** 书架的派生数据全部集中在这里：组件只负责装配与交互。 */
export function buildLibraryView(input: LibraryViewInput) {
  const scope = buildLibraryScope(input)
  const directory = buildLibraryDirectory({ ...input, libraryBooks: scope.libraryBooks })
  const counts = buildLibraryCounts(scope.libraryBooks)
  const tags = buildLibraryTags(scope.libraryBooks, input.tags)
  const groupKeyOf = buildLibraryGroupKeyOf(input.shelfFormat, input.browsingDir)
  const sortedBooks = sortLibraryScope(
    directory.browsedBooks,
    input.sortKey,
    input.sortDir,
    groupKeyOf
  )
  const visible = buildLibraryVisible(
    {
      kind: input.kind,
      onlyFavorites: input.onlyFavorites,
      formatFilter: input.formatFilter,
      activeTag: input.activeTag,
      activeCollection: input.activeCollection,
      collections: input.collections,
      deferredQuery: input.deferredQuery,
      browsedBooks: directory.browsedBooks,
      matchesTag: tags.matchesTag
    },
    sortedBooks
  )
  const derived = buildLibraryDerived(
    visible.visibleBooks,
    input.shelfFormat,
    input.browsingDir,
    groupKeyOf
  )
  return assembleLibraryView(input, scope, directory, counts, tags, visible, derived, groupKeyOf)
}

export type LibraryView = ReturnType<typeof buildLibraryView>
