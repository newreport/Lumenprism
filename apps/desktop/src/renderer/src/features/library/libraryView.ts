import { compareNames, natCompare, sortBooks } from '@reader/core'
import type { BookFormat, BookItem, ShelfSortKey, ShelfViewMode, SortDirection } from '@reader/core'
import { buildDescendants, buildRootAncestors, buildTagPaths } from '@/lib/tagTree'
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
  shelfView: ShelfViewMode
  deferredQuery: string
  kind: KindFilter
  onlyFavorites: boolean
  formatFilter: BookFormat | null
  activeTag: string | null
  activeCollection: string | null
  sortKey: ShelfSortKey
  sortDir: SortDirection
}

/** 书架的派生数据全部集中在这里：组件只负责装配与交互。 */
export function buildLibraryView(input: LibraryViewInput) {
  const sourceBooks = input.books.filter((book) =>
    input.currentSourceId ? book.sourceId === input.currentSourceId : true
  )
  // v2.2：已归档是独立分类，不是「包含归档」的开关。
  const libraryBooks = sourceBooks.filter((book) =>
    input.showArchived ? book.archived === true : book.archived !== true
  )
  const archivedCount = sourceBooks.filter((book) => book.archived === true).length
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
    input.browsingDir === null
      ? libraryBooks
      : libraryBooks.filter((book) => isInBrowsingDir(book.groupPath, input.browsingDir as string))

  let statsByGroupKey: Map<string, { count: number; bytes: number }> | undefined
  if (input.browsingDir !== null) {
    if (input.browsingDir === '') {
      statsByGroupKey = new Map([['', rootBucketStat]])
    } else {
      let directCount = 0
      let directBytes = 0
      for (const book of browsedBooks) {
        if (book.groupPath !== input.browsingDir) continue
        directCount += 1
        directBytes += Number.isFinite(book.sizeBytes) ? book.sizeBytes : 0
      }
      statsByGroupKey = new Map(directoryStats)
      statsByGroupKey.set(input.browsingDir, { count: directCount, bytes: directBytes })
    }
  }

  const drillableKeys = (() => {
    if (input.shelfView !== 'directory' || input.browsingDir === null || input.browsingDir === '') {
      return undefined
    }
    const dirs = buildDrillableDirs(directoryStats)
    dirs.delete(input.browsingDir)
    return dirs
  })()

  const kindCounts: Record<KindFilter, number> = {
    all: libraryBooks.length,
    comic: 0,
    novel: 0,
    unsupported: 0
  }
  for (const book of libraryBooks) {
    if (book.kind === 'comic') kindCounts.comic += 1
    else if (book.kind === 'novel') kindCounts.novel += 1
    else kindCounts.unsupported += 1
  }

  const tagPaths = buildTagPaths(input.tags)
  const tagRoots = buildRootAncestors(input.tags)
  const tagDescendants = buildDescendants(input.tags)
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

  const groupKeyOf = (book: BookItem): string => {
    switch (input.shelfView) {
      case 'directory': {
        if (input.browsingDir === null || input.browsingDir === '') {
          return topLevelDirOf(book.groupPath)
        }
        return nextLevelKeyOf(book.groupPath, input.browsingDir)
      }
      case 'tags': {
        if (book.tagIds.length === 0) return ''
        let bestRoot = ''
        let bestPath = ''
        for (const id of book.tagIds) {
          const root = tagRoots.get(id) ?? id
          const path = tagPaths.get(root) ?? root
          if (bestRoot === '' || path.localeCompare(bestPath, 'zh-Hans-CN') < 0) {
            bestRoot = root
            bestPath = path
          }
        }
        return bestRoot
      }
      case 'collections': {
        for (const collection of input.collections) {
          if (collection.bookIds.includes(book.id)) return collection.id
        }
        return ''
      }
      case 'flat':
      default:
        return ''
    }
  }

  const tagNamesOf = (book: BookItem): string[] => {
    if (book.tagIds.length > 0) return book.tagIds.map((id) => tagPaths.get(id) ?? id)
    return book.tags
  }

  const readableCount = kindCounts.comic + kindCounts.novel
  const keyword = input.deferredQuery.trim().toLowerCase()
  let scoped = input.kind === 'all' ? browsedBooks : browsedBooks.filter((book) => book.kind === input.kind)
  if (input.onlyFavorites) scoped = scoped.filter((book) => book.favorite === true)
  const formatFilter = input.formatFilter
  if (formatFilter !== null) {
    scoped = scoped.filter((book) => matchesFormatFilter(book, formatFilter))
  }
  const byTag = input.activeTag === null ? scoped : scoped.filter((book) => matchesTag(book, input.activeTag as string))
  const activeCollection =
    input.activeCollection === null
      ? null
      : input.collections.find((collection) => collection.id === input.activeCollection) ?? null
  const byCollection =
    activeCollection === null
      ? byTag
      : byTag.filter((book) => activeCollection.bookIds.includes(book.id))
  const filtered = keyword
    ? byCollection.filter(
        (book) =>
          book.title.toLowerCase().includes(keyword) ||
          (book.author !== null && book.author.toLowerCase().includes(keyword)) ||
          (book.series !== null && book.series.toLowerCase().includes(keyword))
      )
    : byCollection.slice()
  const visibleBooks = sortBooks(filtered, input.sortKey, input.sortDir, groupKeyOf)

  const favoriteCount = libraryBooks.filter((book) => book.favorite === true).length
  const formatCounts: Partial<Record<BookFormat, number>> = {}
  for (const book of libraryBooks) {
    const key = book.format === 'azw3' ? 'mobi' : book.format
    formatCounts[key] = (formatCounts[key] ?? 0) + 1
  }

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
  if (input.shelfView === 'directory') {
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
    switch (input.shelfView) {
      case 'directory':
        if (key === '') return input.browsingDir === '' ? t('common.root') : t('shelf.group.ungrouped')
        return directorySeriesLabels.get(key) ?? lastSegmentOf(key)
      case 'tags':
        return key === '' ? t('shelf.group.uncategorized') : (tagPaths.get(key) ?? key)
      case 'collections':
        if (key === '') return t('shelf.group.no-collection')
        return input.collections.find((collection) => collection.id === key)?.name ?? t('common.collection')
      case 'flat':
      default:
        return t('common.all')
    }
  }

  const browsedKindCount =
    input.kind === 'all'
      ? browsedBooks.length
      : browsedBooks.filter((book) => book.kind === input.kind).length
  const scopeCount =
    input.kind === 'all'
      ? browsedBooks.length
      : input.activeTag === null && input.activeCollection === null
        ? browsedKindCount
        : visibleBooks.length
  const pendingCount = libraryBooks.filter(
    (book) => book.needsConfirm && book.kind !== 'unsupported'
  ).length

  return {
    sourceLabel: input.sources.find((source) => source.id === input.currentSourceId)?.label ?? null,
    sourceBooks,
    libraryBooks,
    archivedCount,
    directoryStats,
    folderCards: folderCards as DirectoryEntry[],
    coverCandidatesOf,
    browsedBooks,
    statsByGroupKey,
    drillableKeys,
    kindCounts,
    tagChips,
    matchesTag,
    groupKeyOf,
    tagNamesOf,
    readableCount,
    visibleBooks,
    favoriteCount,
    formatCounts,
    continueBooks,
    labelOf,
    browsedKindCount,
    scopeCount,
    pendingCount
  }
}

export type LibraryView = ReturnType<typeof buildLibraryView>


