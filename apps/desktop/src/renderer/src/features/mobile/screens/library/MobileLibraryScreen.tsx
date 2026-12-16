import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { BookItem, ShelfFormat, ShelfSortKey } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { t, useLocale, useT } from '@/lib/i18n'
import { coverGradient, formatNumber } from '@/lib/format'
import { coverSrcWithDisplay } from '@/lib/coverDisplay'
import { cn } from '@/lib/cn'
import { BookCard } from '@/components/BookCard'
import { BookMenu } from '@/components/BookMenu'
import { BookInfoDialog } from '@/components/BookInfoDialog'
import { FileOpsDialog, type FileOpsMode } from '@/components/FileOpsDialog'
import { BatchFileOpsDialog, type BatchFileOpsMode } from '@/components/BatchFileOpsDialog'
import { BulkTagDialog } from '@/components/BulkTagDialog'
import { GlobalSearchDialog } from '@/components/GlobalSearchDialog'
import { Button, Chip, Icon, IconButton, Sheet } from '@/ui'
import {
  assembleLibraryView,
  buildLibraryCounts,
  buildLibraryDerived,
  buildLibraryDirectory,
  buildLibraryGroupKeyOf,
  buildLibraryScope,
  buildLibraryTags,
  buildLibraryVisible,
  sortLibraryScope
} from '@/features/library/libraryView'
import { paginateShelfBooks, type ShelfPageSize } from '@/features/library/shelfPaging'
import { sectionize } from '@/features/library/shelfGridLayout'
import { useLibrarySelection } from '@/features/library/useLibrarySelection'
import { shelfEmptyTitle, LibraryNoSources } from '@/features/library/LibraryEmptyState'
import { SHELF_FORMAT_FILTERS } from '@/store/slices/organization'
import type { ShelfCategory } from '@/store/slices/scope'
import { SHELF_SORT_ORDER, type KindFilter } from '@/features/library/shelfControls'
import { MobilePageHeader } from '@/features/mobile/shell/MobilePageHeader'
import { useRememberScroll } from '@/features/mobile/shell/scrollMemory'
import { LONG_PRESS_MS } from '../../../../../../shared/responsive'

/**
 * 第十七批 · 手机书库屏（从零重建）。
 *
 * 数据模型与桌面 LibraryWorkspace 共用同一套纯函数（scope/directory/counts/tags/
 * visible/分页/多选 hook），呈现按手机触控重做：
 * - 页头：书库小字 + 可见数 + 搜索主操作；选择 / 筛选落在分类行下方的统计行；
 * - 分类（全部 / 小说 / 漫画 / 收藏 / 已归档）横向滚动 + scroll-snap，完整显示不省略；
 * - 封面只画封面本身，书名只在封面下方出现一次；手机树不渲染首字兜底；
 * - 四档：flat 双列大卡（medium 三列）/ folder 目录磁贴 + 下钻分组 / list 单列行 /
 *   spine 横向书脊；容器带 data-lp-shelf-format；
 * - 每页默认 12 本；筛选 / 排序 / 书源 / 标签 / 合集 / 格式 / 视图全部进底部 Sheet；
 * - 长按 500ms 出 BookMenu，头部勾选钮进多选；多选批量条在正常流底部；
 * - 滚动记忆 key 恒为 `library`。
 */

const CATEGORIES: readonly ShelfCategory[] = ['all', 'novel', 'comic', 'favorites', 'archived']

/** 分类值 → 旧 QA 钉住的 testid（收藏是单数 favorite）。 */
const CATEGORY_TESTID: Record<ShelfCategory, string> = {
  all: 'shelf-category-all',
  novel: 'shelf-category-novel',
  comic: 'shelf-category-comic',
  favorites: 'shelf-category-favorite',
  archived: 'shelf-category-archived'
}

/** 分类 / 类型 / 排序的 i18n 字面量映射（禁止模板拼 key）。 */
const CATEGORY_LABEL_KEY: Record<ShelfCategory, string> = {
  all: 'shelf.category.all',
  novel: 'shelf.category.novel',
  comic: 'shelf.category.comic',
  favorites: 'shelf.category.favorites',
  archived: 'shelf.category.archived'
}

const KIND_LABEL_KEY: Record<KindFilter, string> = {
  all: 'shelf.kind.all',
  comic: 'shelf.kind.comic',
  novel: 'shelf.kind.novel',
  unsupported: 'shelf.kind.unsupported'
}

const SORT_LABEL_KEY: Record<ShelfSortKey, string> = {
  recent: 'shelf.sort.recent',
  title: 'shelf.sort.title',
  author: 'shelf.sort.author',
  series: 'shelf.sort.series',
  added: 'shelf.sort.added',
  size: 'shelf.sort.size',
  pages: 'shelf.sort.pages',
  manual: 'shelf.sort.manual'
}

const ALL_LAYOUT_OPTIONS: ReadonlyArray<{ key: ShelfFormat; labelKey: string }> = [
  { key: 'flat', labelKey: 'shelf.format.flat' },
  { key: 'folder', labelKey: 'shelf.format.folder' },
  { key: 'list', labelKey: 'shelf.format.list' },
  { key: 'spine', labelKey: 'shelf.format.spine' },
  { key: 'coverflow', labelKey: 'shelf.format.coverflow' },
  { key: 'exploded', labelKey: 'shelf.format.exploded' }
]

/** 触控树只保留四档；coverflow / exploded 是桌面 three.js 场景。 */
const LAYOUT_OPTIONS = ALL_LAYOUT_OPTIONS.filter(
  (option) => option.key !== 'coverflow' && option.key !== 'exploded'
)

const PAGE_SIZE_OPTIONS: readonly ShelfPageSize[] = [12, 20]

/** 手机树默认平铺；不写回全局 shelfFormat，避免改桌面树的持久偏好。 */
const DEFAULT_MOBILE_FORMAT: ShelfFormat = 'flat'

interface MenuState {
  book: BookItem
  x: number
  y: number
}

export function MobileLibraryScreen(): JSX.Element {
  const tr = useT()
  const locale = useLocale()

  const sources = useAppStore((state) => state.sources)
  const books = useAppStore((state) => state.books)
  const currentSourceId = useAppStore((state) => state.currentSourceId)
  const booted = useAppStore((state) => state.booted)
  const loading = useAppStore((state) => state.loading)
  const mountLocal = useAppStore((state) => state.mountLocal)
  const openBook = useAppStore((state) => state.openBook)
  const markKind = useAppStore((state) => state.setKind)
  const pushToast = useAppStore((state) => state.pushToast)
  const tags = useAppStore((state) => state.tags)
  const collections = useAppStore((state) => state.collections)

  const sortKey = useAppStore((state) => state.sortKey)
  const setSortKey = useAppStore((state) => state.setSortKey)
  const sortDir = useAppStore((state) => state.sortDir)
  const setSortDir = useAppStore((state) => state.setSortDir)

  const route = useAppStore((state) => state.route)
  const setLibraryScope = useAppStore((state) => state.setLibraryScope)

  const shelfQuery = useAppStore((state) => state.shelfQuery)
  const setShelfQuery = useAppStore((state) => state.setShelfQuery)
  const kind = useAppStore((state) => state.shelfKind) as KindFilter
  const setKind = useAppStore((state) => state.setShelfKind)
  const activeTag = useAppStore((state) => state.activeTag)
  const setActiveTag = useAppStore((state) => state.setActiveTag)
  const activeCollection = useAppStore((state) => state.activeCollection)
  const setActiveCollection = useAppStore((state) => state.setActiveCollection)
  const onlyFavorites = useAppStore((state) => state.onlyFavorites)
  const showArchived = useAppStore((state) => state.showArchived)
  const formatFilter = useAppStore((state) => state.formatFilter)
  const setFormatFilter = useAppStore((state) => state.setFormatFilter)
  const setFavorites = useAppStore((state) => state.setFavorites)
  const setArchivedMany = useAppStore((state) => state.setArchivedMany)

  const scrollRef = useRememberScroll<HTMLDivElement>('library')

  // 手机树自己的布局 / 分页偏好（不持久化、不影响桌面树）。
  const [mobileFormat, setMobileFormat] = useState<ShelfFormat>(DEFAULT_MOBILE_FORMAT)
  const [pageSize, setPageSize] = useState<ShelfPageSize>(12)
  const [shelfPage, setShelfPage] = useState(0)
  const [browsingDir, setBrowsingDir] = useState<string | null>(null)
  const [collapsedGroupKeys, setCollapsedGroupKeys] = useState<ReadonlySet<string>>(() => new Set())
  const [spinePreview, setSpinePreview] = useState<{ book: BookItem; x: number; y: number } | null>(null)

  const [filterOpen, setFilterOpen] = useState(false)
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false)
  const [bulkTagOpen, setBulkTagOpen] = useState(false)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [infoBook, setInfoBook] = useState<BookItem | null>(null)
  const [fileOps, setFileOps] = useState<{ book: BookItem; mode: FileOpsMode } | null>(null)

  const deferredQuery = useDeferredValue(shelfQuery)

  // ── 范围 / 目录 / 计数 / 标签（与 LibraryWorkspace 同一套纯函数）──────────
  const booksScope =
    route.name === 'library' && route.scope.kind === 'books' ? route.scope : null
  const scopeSourceId = booksScope?.sourceId ?? currentSourceId ?? ''
  const activeCategory: ShelfCategory = booksScope?.category ?? 'all'
  const categoryArchived = activeCategory === 'archived'
  const categoryFavorites = activeCategory === 'favorites'

  const scope = useMemo(
    () =>
      buildLibraryScope({
        books,
        currentSourceId: scopeSourceId === '' ? null : scopeSourceId,
        showArchived: categoryArchived || showArchived
      }),
    [books, scopeSourceId, categoryArchived, showArchived]
  )

  const directory = useMemo(
    () =>
      buildLibraryDirectory({
        libraryBooks: scope.libraryBooks,
        browsingDir,
        shelfFormat: mobileFormat
      }),
    [browsingDir, scope.libraryBooks, mobileFormat]
  )

  const counts = useMemo(() => buildLibraryCounts(scope.libraryBooks), [scope.libraryBooks])
  const shelfTags = useMemo(
    () => buildLibraryTags(scope.libraryBooks, tags),
    [scope.libraryBooks, tags]
  )
  const groupKeyOf = useMemo(
    () => buildLibraryGroupKeyOf(mobileFormat, browsingDir),
    [browsingDir, mobileFormat]
  )

  // 排序缓存：同一份书库上切收藏 / 评级不重排（逐字段整数指纹，照抄桌面）。
  const sortCache = useRef(
    new Map<string, { books: BookItem[]; signature: number; sorted: BookItem[] }>()
  )
  const sortSignature = useMemo(() => {
    let hash = 7
    const foldText = (value: string): void => {
      for (let index = 0; index < value.length; index += 1) {
        hash = (Math.imul(hash, 31) + value.charCodeAt(index)) | 0
      }
      hash = (Math.imul(hash, 31) + 0x1f) | 0
    }
    const foldNumber = (value: number | null | undefined): void => {
      hash = (Math.imul(hash, 31) + (value === null || value === undefined ? 0x7fffffff : Math.trunc(value))) | 0
      hash = (Math.imul(hash, 31) + 0x1f) | 0
    }
    for (const book of directory.browsedBooks) {
      foldText(book.id)
      foldText(book.title)
      foldText(book.relPath)
      foldNumber(book.addedAt)
      foldNumber(book.progress?.updatedAt)
      foldText(book.author ?? '')
      foldText(book.series ?? '')
      foldNumber(book.seriesIndex)
      foldNumber(book.manualOrder)
      foldNumber(book.sizeBytes)
      foldNumber(book.pageCount)
    }
    return hash
  }, [directory.browsedBooks])

  const freshBookById = useMemo(
    () => new Map(directory.browsedBooks.map((book) => [book.id, book])),
    [directory.browsedBooks]
  )

  const sortedBooks = useMemo(() => {
    const key = `${books.length}|${scopeSourceId ?? ''}|${categoryArchived || showArchived ? 1 : 0}|${browsingDir ?? ''}|${mobileFormat}|${sortKey}|${sortDir}`
    const hit = sortCache.current.get(key)
    if (hit !== undefined && hit.books === books) return hit.sorted
    if (hit !== undefined && hit.signature === sortSignature) {
      let changed = false
      const refreshed = hit.sorted.map((book) => {
        const next = freshBookById.get(book.id)
        if (next !== undefined && next !== book) {
          changed = true
          return next
        }
        return book
      })
      const result = changed ? refreshed : hit.sorted
      sortCache.current.set(key, { books, signature: sortSignature, sorted: result })
      return result
    }
    const sorted = sortLibraryScope(directory.browsedBooks, sortKey, sortDir, groupKeyOf)
    sortCache.current.set(key, { books, signature: sortSignature, sorted })
    while (sortCache.current.size > 8) {
      const oldest = sortCache.current.keys().next().value
      if (oldest === undefined) break
      sortCache.current.delete(oldest)
    }
    return sorted
  }, [
    books,
    scopeSourceId,
    categoryArchived,
    showArchived,
    browsingDir,
    mobileFormat,
    sortKey,
    sortDir,
    sortSignature,
    freshBookById,
    groupKeyOf,
    directory.browsedBooks
  ])

  const visible = useMemo(
    () =>
      buildLibraryVisible(
        {
          kind,
          onlyFavorites: onlyFavorites || categoryFavorites,
          formatFilter,
          activeTag,
          activeCollection,
          collections,
          deferredQuery,
          browsedBooks: directory.browsedBooks,
          matchesTag: shelfTags.matchesTag
        },
        sortedBooks
      ),
    [
      activeCollection,
      activeTag,
      categoryFavorites,
      collections,
      deferredQuery,
      directory.browsedBooks,
      formatFilter,
      kind,
      onlyFavorites,
      shelfTags.matchesTag,
      sortedBooks
    ]
  )

  const derived = useMemo(
    () =>
      buildLibraryDerived(visible.visibleBooks, mobileFormat, browsingDir, groupKeyOf),
    // locale 进依赖：labelOf 的目录名 / 未分组回退是在 memo 里用 t() 取的。
    [browsingDir, groupKeyOf, mobileFormat, visible.visibleBooks, locale]
  )

  const view = useMemo(
    () =>
      assembleLibraryView(
        { sources, currentSourceId: scopeSourceId, collections },
        scope,
        directory,
        counts,
        shelfTags,
        visible,
        derived,
        groupKeyOf
      ),
    [
      sources,
      scopeSourceId,
      collections,
      scope,
      directory,
      counts,
      shelfTags,
      visible,
      derived,
      groupKeyOf
    ]
  )

  const paginationResetKey = `${scopeSourceId ?? 'all'}|${deferredQuery.trim().toLowerCase()}|${kind}|${sortKey}|${sortDir}|${mobileFormat}|${activeTag ?? ''}|${activeCollection ?? ''}|${formatFilter ?? ''}|${onlyFavorites || categoryFavorites ? '★' : ''}|${categoryArchived || showArchived ? '▣' : ''}|${browsingDir ?? '∅'}`

  const paged = useMemo(
    () =>
      paginateShelfBooks({
        books: view.visibleBooks,
        page: shelfPage,
        pageSize,
        format: mobileFormat,
        groupKeyOf: view.groupKeyOf
      }),
    [mobileFormat, shelfPage, pageSize, view.groupKeyOf, view.visibleBooks]
  )

  useEffect(() => {
    setShelfPage(0)
  }, [paginationResetKey])

  useEffect(() => {
    if (paged.page !== shelfPage) setShelfPage(paged.page)
  }, [paged.page, shelfPage])

  // 筛选 / 排序 / 分页变化后回顶部；首次落地与数据刚到的两批不复位（避免冲掉滚动记忆）。
  const baselineKeyRef = useRef<string | null>(null)
  useEffect(() => {
    const hasBooks = paged.pageCount > 0 && view.visibleBooks.length > 0
    if (!hasBooks) return
    if (baselineKeyRef.current === null) {
      baselineKeyRef.current = paginationResetKey
      return
    }
    if (baselineKeyRef.current === paginationResetKey) return
    baselineKeyRef.current = paginationResetKey
    scrollRef.current?.scrollTo({ top: 0 })
  }, [paginationResetKey, paged.pageCount, view.visibleBooks.length, scrollRef])

  const changePage = useCallback(
    (next: number): void => {
      setShelfPage(Math.min(Math.max(0, next), paged.pageCount - 1))
      scrollRef.current?.scrollTo({ top: 0 })
    },
    [paged.pageCount, scrollRef]
  )

  const changePageSize = useCallback((next: ShelfPageSize): void => {
    setPageSize(next)
    setShelfPage(0)
  }, [])

  // ── 打开 / 多选（直接复用桌面 hook）────────────────────────────────────
  const handleOpen = useCallback(
    (book: BookItem) => {
      if (book.kind === 'unsupported') {
        const reason = book.evidence?.[0] ?? t('book.unreadable-hint')
        pushToast(reason, 'info', [
          { label: t('book.menu.mark-comic'), onSelect: () => void markKind(book.id, 'comic') },
          { label: t('book.menu.mark-novel'), onSelect: () => void markKind(book.id, 'novel') }
        ])
        return
      }
      void openBook(book)
    },
    [markKind, openBook, pushToast]
  )

  const selection = useLibrarySelection({
    books,
    visibleBooks: view.visibleBooks,
    handleOpen
  })
  const {
    selectMode,
    setSelectMode,
    selectedIds,
    setSelectedIds,
    batchOps,
    setBatchOps,
    selectedBooks,
    handleShelfOpen,
    toggleSelectMode,
    applyKindToSelection,
    openBatchOps,
    clearSelection,
    selectAll
  } = selection

  useEffect(() => {
    setSelectMode(false)
    setSelectedIds(new Set<string>())
    setBatchOps(null)
  }, [scopeSourceId, browsingDir, mobileFormat, setBatchOps, setSelectMode, setSelectedIds])

  // ── 目录浏览（folder 档）──────────────────────────────────────────────
  useEffect(() => {
    if (mobileFormat !== 'folder') setBrowsingDir(null)
  }, [mobileFormat])

  useEffect(() => {
    setBrowsingDir(null)
  }, [scopeSourceId, activeCategory])

  useEffect(() => {
    if (browsingDir === null || browsingDir === '') return
    if (!view.directoryStats.has(browsingDir)) setBrowsingDir(null)
  }, [browsingDir, view.directoryStats])

  useEffect(() => {
    setCollapsedGroupKeys(new Set())
  }, [browsingDir, mobileFormat, scopeSourceId, activeCategory])

  const toggleGroupCollapsed = useCallback((groupKey: string): void => {
    setCollapsedGroupKeys((previous) => {
      const next = new Set(previous)
      if (next.has(groupKey)) next.delete(groupKey)
      else next.add(groupKey)
      return next
    })
  }, [])

  const hasSubdirectories = directory.folderCards.some((entry) => entry.path !== '')
  const showFolderLayer =
    mobileFormat === 'folder' &&
    browsingDir === null &&
    hasSubdirectories &&
    !loading &&
    deferredQuery.trim() === '' &&
    activeTag === null &&
    activeCollection === null &&
    !onlyFavorites &&
    !categoryFavorites &&
    !categoryArchived &&
    formatFilter === null &&
    kind === 'all'

  const folderSections = useMemo(
    () =>
      mobileFormat === 'folder' && browsingDir !== null
        ? sectionize(paged.books, view.groupKeyOf, view.labelOf)
        : [],
    [mobileFormat, browsingDir, paged.books, view.groupKeyOf, view.labelOf]
  )

  // ── 分类 / 书源导航：scope 是路由真值 ────────────────────────────────────
  const chooseCategory = useCallback(
    (category: ShelfCategory): void => {
      const sourceId = scopeSourceId || sources[0]?.id || ''
      setLibraryScope({ kind: 'books', sourceId, category })
      setFilterOpen(false)
    },
    [scopeSourceId, sources, setLibraryScope]
  )

  const chooseSource = useCallback(
    (sourceId: string): void => {
      setLibraryScope({ kind: 'books', sourceId, category: activeCategory })
      setFilterOpen(false)
    },
    [activeCategory, setLibraryScope]
  )

  const handleMount = useCallback(() => {
    void mountLocal()
  }, [mountLocal])

  const handleMenu = useCallback((book: BookItem, x: number, y: number) => {
    setMenu({ book, x, y })
  }, [])

  const clearAllFilters = useCallback((): void => {
    setShelfQuery('')
    setKind('all')
    setActiveTag(null)
    setActiveCollection(null)
    setFormatFilter(null)
  }, [setShelfQuery, setKind, setActiveTag, setActiveCollection, setFormatFilter])

  const activeFilterCount =
    (activeCategory !== 'all' ? 1 : 0) +
    (kind !== 'all' ? 1 : 0) +
    (activeTag !== null ? 1 : 0) +
    (activeCollection !== null ? 1 : 0) +
    (formatFilter !== null ? 1 : 0)

  const emptyTitle = shelfEmptyTitle({
    showArchived: categoryArchived || showArchived,
    onlyFavorites: onlyFavorites || categoryFavorites,
    favoriteCount: counts.favoriteCount,
    kind,
    activeTag,
    formatFilter
  })

  // 页头右槽只放搜索（壳层只取第一个 action）；选择入口下沉到统计行。
  const headerActionNodes = [
    <IconButton
      key="search"
      icon="search"
      label={tr('mobile.action.search')}
      size="icon"
      className="lp-tap"
      data-testid="mobile-action-search"
      onClick={() => setGlobalSearchOpen(true)}
    />
  ]

  const renderCard = useCallback(
    (book: BookItem): JSX.Element => (
      <div
        key={book.id}
        className="lp-v17-lib-card-wrap"
        data-testid="shelf-card"
        data-card-id={book.id}
        data-selecting={selectMode ? 'true' : 'false'}
      >
        {/* 书名只由 BookCard 在封面下方渲染一次；封面内不叠书名、不画首字兜底。 */}
        <BookCard
          book={book}
          tagNames={view.tagNamesOf(book)}
          selectMode={selectMode}
          selected={selectedIds.has(book.id)}
          onOpen={handleShelfOpen}
          onMenu={handleMenu}
        />
      </div>
    ),
    [view.tagNamesOf, selectMode, selectedIds, handleShelfOpen, handleMenu]
  )

  const handleSpinePreview = useCallback((book: BookItem, x: number, y: number): void => {
    setSpinePreview({ book, x, y })
  }, [])

  const renderListRow = useCallback(
    (book: BookItem): JSX.Element => (
      <MobileListRow
        key={book.id}
        book={book}
        selected={selectedIds.has(book.id)}
        selectMode={selectMode}
        onOpen={handleShelfOpen}
        onMenu={handleMenu}
      />
    ),
    [selectedIds, selectMode, handleShelfOpen, handleMenu]
  )

  const renderSpineItem = useCallback(
    (book: BookItem): JSX.Element => (
      <MobileSpineStrip key={book.id} book={book} onPreview={handleSpinePreview} onMenu={handleMenu} />
    ),
    [handleSpinePreview, handleMenu]
  )

  // ── 筛选 Sheet 的选项 ──────────────────────────────────────────────────
  const kindOptions = (Object.keys(counts.kindCounts) as KindFilter[]).map((key) => ({
    id: key,
    label: `${tr(KIND_LABEL_KEY[key])} · ${counts.kindCounts[key]}`,
    checked: kind === key,
    onSelect: () => setKind(key)
  }))

  const tagOptions = shelfTags.tagChips.map((tag) => ({
    id: tag.id,
    label: `${tag.name} · ${tag.count}`,
    checked: activeTag === tag.id,
    onSelect: () => setActiveTag(activeTag === tag.id ? null : tag.id)
  }))

  const collectionOptions = collections.map((collection) => ({
    id: collection.id,
    label: `${collection.name} · ${collection.bookIds.length}`,
    checked: activeCollection === collection.id,
    onSelect: () =>
      setActiveCollection(activeCollection === collection.id ? null : collection.id)
  }))

  const formatOptions = [
    {
      id: 'all',
      label: tr('filter.format.all'),
      checked: formatFilter === null,
      onSelect: () => setFormatFilter(null)
    },
    ...SHELF_FORMAT_FILTERS.map((item) => ({
      id: item.key,
      label: `${item.label} · ${counts.formatCounts[item.key] ?? 0}`,
      checked: formatFilter === item.key,
      onSelect: () => setFormatFilter(item.key)
    }))
  ]

  const sortOptions = SHELF_SORT_ORDER.map((key) => ({
    id: key,
    label: tr(SORT_LABEL_KEY[key]),
    checked: sortKey === key,
    onSelect: () => setSortKey(key)
  }))

  const sheetSection = (
    key: string,
    title: string | null,
    options: Array<{
      id: string
      label: string
      checked: boolean
      disabled?: boolean
      onSelect: () => void
    }>
  ): JSX.Element => (
    <section className="lp-v17-lib-section" data-filter-section={key}>
      {title !== null ? <h3 className="lp-v17-lib-section-title">{title}</h3> : null}
      <div className="lp-v17-lib-options">
        {options.map((option) => (
          <Button
            key={option.id}
            type="button"
            variant="secondary"
            size="secondary"
            fullWidth
            aria-pressed={option.checked}
            disabled={option.disabled === true}
            onClick={option.onSelect}
            className={cn(
              'lp-v17-lib-option',
              option.checked && 'is-active'
            )}
          >
            <span className="lp-v17-lib-option-label">{option.label}</span>
            {option.checked ? (
              <Icon name="check" size={16} className="lp-v17-lib-option-check" />
            ) : null}
          </Button>
        ))}
      </div>
    </section>
  )

  const pager =
    paged.pageCount > 1 ? (
      <nav
        className="lp-v17-lib-pager"
        data-testid="shelf-pager"
        data-page={paged.page}
        data-pages={paged.pageCount}
        aria-label={tr('shelf.pager.aria')}
      >
        <IconButton
          icon="chevron-left"
          label={tr('shelf.pager.prev')}
          size="icon"
          className="lp-tap"
          data-testid="shelf-page-prev"
          disabled={paged.page <= 0}
          onClick={() => changePage(paged.page - 1)}
        />
        <span className="lp-v17-lib-pager-summary">
          {tr('shelf.pager.summary', {
            page: formatNumber(paged.page + 1),
            pages: formatNumber(paged.pageCount)
          })}
        </span>
        <IconButton
          icon="chevron-right"
          label={tr('shelf.pager.next')}
          size="icon"
          className="lp-tap"
          data-testid="shelf-page-next"
          disabled={paged.page >= paged.pageCount - 1}
          onClick={() => changePage(paged.page + 1)}
        />
        <div className="lp-v17-lib-pager-sizes" role="group" aria-label={tr('shelf.pager.page-size')}>
          {PAGE_SIZE_OPTIONS.map((size) => (
            <Button
              key={size}
              type="button"
              variant="secondary"
              size="secondary"
              className={cn('lp-v17-lib-pager-size', pageSize === size && 'is-active')}
              data-testid={`shelf-page-size-option-${size}`}
              aria-pressed={pageSize === size}
              onClick={() => changePageSize(size)}
            >
              {formatNumber(size)}
            </Button>
          ))}
        </div>
      </nav>
    ) : null

  const isEmpty =
    !loading &&
    sources.length > 0 &&
    !showFolderLayer &&
    paged.books.length === 0 &&
    folderSections.length === 0

  return (
    <div className="lp-v17-lib" data-lp-screen="library">
      <div
        ref={scrollRef}
        className="lp-v17-scroll lp-v17-lib-scroll"
        data-lp-scroll
        data-testid="library-scroller"
      >
        <MobilePageHeader
          title={tr('shell.rail.library')}
          count={formatNumber(view.visibleBooks.length)}
          testid="library-header"
          actionNodes={headerActionNodes}
        >
          <div className="lp-v17-lib-toolbar">
            {/* 分类是书库范围：横向滚动 + snap，完整显示不省略 */}
            <div
              className="lp-v17-lib-cats"
              data-testid="shelf-category-chips"
              role="group"
              aria-label={tr('shell.rail.library')}
            >
              {CATEGORIES.map((category) => (
                <Chip
                  key={category}
                  size="chip"
                  active={activeCategory === category}
                  data-testid={CATEGORY_TESTID[category]}
                  className={cn(
                    'lp-v17-lib-cat lp-tap',
                    activeCategory === category && 'is-active'
                  )}
                  onClick={() => chooseCategory(category)}
                >
                  {tr(CATEGORY_LABEL_KEY[category])}
                </Chip>
              ))}
            </div>

            {/* 统计行：页码摘要 + 选择 + 筛选入口（筛选 / 排序 / 视图 / 书源 / 类型 / 标签 / 合集都在 Sheet） */}
            <div className="lp-v17-lib-summary">
              <span
                className="lp-v17-lib-summary-text"
                data-testid="shelf-page-summary"
                data-page={paged.page}
                data-pages={paged.pageCount}
                data-page-books={paged.pageBookCount}
                data-total={view.visibleBooks.length}
              >
                {paged.paginated
                  ? tr('shelf.pager.summary-full', {
                      page: formatNumber(paged.page + 1),
                      pages: formatNumber(paged.pageCount),
                      count: formatNumber(paged.pageBookCount),
                      total: formatNumber(view.visibleBooks.length)
                    })
                  : `${formatNumber(view.visibleBooks.length)} / ${formatNumber(view.scopeCount)}`}
              </span>
              <span data-testid="shelf-select-mode" className="lp-v17-lib-select-wrap">
                <IconButton
                  icon="check"
                  label={selectMode ? tr('common.done') : tr('mobile.action.select')}
                  size="icon"
                  active={selectMode}
                  className="lp-tap"
                  data-testid="mobile-action-select"
                  onClick={toggleSelectMode}
                />
              </span>
              <Button
                type="button"
                variant="secondary"
                size="icon"
                icon="sliders"
                className="lp-v17-lib-filter-btn lp-tap"
                data-testid="shelf-filter-open"
                aria-label={tr('mobile.action.filter')}
                aria-haspopup="dialog"
                aria-expanded={filterOpen}
                onClick={() => setFilterOpen(true)}
              >
                {activeFilterCount > 0 ? (
                  <span
                    className="lp-v17-lib-filter-badge"
                    data-testid="shelf-filter-active-count"
                  >
                    {activeFilterCount}
                  </span>
                ) : null}
              </Button>
            </div>
          </div>
        </MobilePageHeader>

        {!booted ? (
          <div className="lp-v17-lib-loading" aria-busy="true">
            {Array.from({ length: 9 }, (_, index) => (
              <div key={index} className="lp-v17-lib-loading-card" />
            ))}
          </div>
        ) : sources.length === 0 ? (
          <LibraryNoSources onMount={handleMount} mounting={loading} />
        ) : showFolderLayer ? (
          <div
            className="lp-v17-lib-grid lp-v17-lib-grid--folders"
            data-lp-shelf="true"
            data-lp-shelf-format={mobileFormat}
          >
            {directory.folderCards.map((entry) => (
              <button
                key={entry.path === '' ? '__root__' : entry.path}
                type="button"
                className="lp-v17-lib-folder-tile lp-tap"
                onClick={() => setBrowsingDir(entry.path)}
              >
                <span className="lp-v17-lib-folder-icon">
                  <Icon name="folder" size={24} />
                </span>
                <span className="lp-v17-lib-folder-name">{entry.name}</span>
                <span className="lp-v17-lib-folder-count">{formatNumber(entry.count)}</span>
              </button>
            ))}
          </div>
        ) : (
          <div
            className={cn(
              'lp-v17-lib-grid',
              `lp-v17-lib-grid--${mobileFormat}`,
              mobileFormat === 'folder' && browsingDir !== null && 'lp-v17-lib-grid--folder-drill'
            )}
            data-lp-shelf="true"
            data-lp-shelf-format={mobileFormat}
          >
            {mobileFormat === 'folder' && browsingDir !== null ? (
              <div className="lp-v17-lib-breadcrumb">
                <IconButton
                  icon="chevron-left"
                  label={tr('common.back')}
                  size="icon"
                  className="lp-tap"
                  onClick={() => setBrowsingDir(null)}
                />
                <span className="lp-v17-lib-breadcrumb-name">
                  {browsingDir === ''
                    ? tr('shelf.group.root-books')
                    : view.labelOf(browsingDir)}
                </span>
              </div>
            ) : null}

            {mobileFormat === 'list'
              ? paged.books.map(renderListRow)
              : mobileFormat === 'spine'
                ? (
                    <div className="lp-v17-lib-spine-row" data-testid="mobile-shelf-spine-row">
                      {paged.books.map(renderSpineItem)}
                    </div>
                  )
                : folderSections.length > 0
                  ? folderSections.map((section) => {
                      const collapsed = collapsedGroupKeys.has(section.key)
                      return (
                        <div
                          key={section.key === '' ? '__root__' : section.key}
                          className="contents"
                        >
                          <Button
                            type="button"
                            variant="quiet"
                            size="secondary"
                            fullWidth
                            className="lp-v17-lib-section-head lp-tap"
                            data-testid="mobile-shelf-group-head"
                            data-group-key={section.key}
                            aria-expanded={!collapsed}
                            aria-label={
                              collapsed
                                ? tr('shelf.group.expand-title', { title: section.title })
                                : tr('shelf.group.collapse-title', { title: section.title })
                            }
                            title={collapsed ? tr('shelf.group.collapsed-hint') : undefined}
                            onClick={() => toggleGroupCollapsed(section.key)}
                          >
                            <Icon
                              name="chevron-right"
                              size={16}
                              className={cn(
                                'lp-v17-lib-section-chevron',
                                collapsed ? '' : 'is-open'
                              )}
                            />
                            <span className="lp-v17-lib-section-title">{section.title}</span>
                            <span className="lp-v17-lib-section-count">
                              {formatNumber(section.books.length)}
                            </span>
                          </Button>
                          {collapsed ? null : section.books.map(renderCard)}
                        </div>
                      )
                    })
                  : paged.books.map(renderCard)}

            {isEmpty ? (
              <div className="lp-v17-lib-empty" data-testid="shelf-empty">
                <p className="lp-v17-lib-empty-title">
                  {emptyTitle ?? tr('shelf.empty.title')}
                </p>
                {activeFilterCount > 0 || shelfQuery.trim() !== '' ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="secondary"
                    onClick={clearAllFilters}
                  >
                    {tr('shelf.search.clear-filters')}
                  </Button>
                ) : null}
              </div>
            ) : null}

            {pager}
          </div>
        )}
      </div>

      {selectMode ? (
        <div
          className="lp-v17-lib-bulk-bar"
          data-testid="bulk-bar"
          role="toolbar"
          aria-label={tr('shelf.bulk.title')}
        >
          <div className="lp-v17-lib-bulk-scroll">
            <span className="lp-v17-lib-bulk-count">
              {tr('collections.selected-count', { count: selectedIds.size })}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-select-all"
              onClick={selectAll}
            >
              {tr('shelf.bulk.select-all', { count: view.visibleBooks.length })}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-kind-comic"
              onClick={() => void applyKindToSelection('comic')}
            >
              {tr('shelf.bulk.set-comic')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-kind-novel"
              onClick={() => void applyKindToSelection('novel')}
            >
              {tr('shelf.bulk.set-novel')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-favorite"
              onClick={() => {
                void setFavorites([...selectedIds], true)
                setSelectMode(false)
                clearSelection()
              }}
            >
              {tr('book.favorite')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-unfavorite"
              onClick={() => {
                void setFavorites([...selectedIds], false)
                setSelectMode(false)
                clearSelection()
              }}
            >
              {tr('book.unfavorite')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-archive"
              onClick={() => {
                void setArchivedMany([...selectedIds], !categoryArchived)
                setSelectMode(false)
                clearSelection()
              }}
            >
              {categoryArchived ? tr('book.unarchive') : tr('book.archive')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-tag"
              onClick={() => setBulkTagOpen(true)}
            >
              {tr('shelf.bulk.tag')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-move"
              onClick={() => openBatchOps('move')}
            >
              {tr('shelf.bulk.move')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-delete"
              onClick={() => openBatchOps('delete')}
            >
              {tr('shelf.bulk.delete')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-v17-lib-bulk-clear lp-tap"
              data-testid="bulk-clear"
              onClick={clearSelection}
            >
              {tr('shelf.bulk.clear')}
            </Button>
          </div>
        </div>
      ) : null}

      {/* 筛选 / 布局 / 排序底部 Sheet */}
      <Sheet
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title={tr('filter.menu-label')}
        footer={
          <Button
            type="button"
            variant="primary"
            size="primary"
            fullWidth
            data-testid="shelf-filter-done"
            onClick={() => setFilterOpen(false)}
          >
            {tr('common.done')}
          </Button>
        }
      >
        <div className="lp-v17-lib-sheet">
          {sheetSection(
            'source',
            tr('filter.source'),
            sources.length > 0
              ? sources.map((source) => ({
                  id: source.id,
                  label: source.label,
                  checked: source.id === scopeSourceId,
                  onSelect: () => chooseSource(source.id)
                }))
              : [
                  {
                    id: 'none',
                    label: tr('filter.source.all'),
                    checked: false,
                    disabled: true,
                    onSelect: () => undefined
                  }
                ]
          )}

          {sheetSection('category', null, CATEGORIES.map((category) => ({
            id: category,
            label: tr(`shelf.category.${category}`),
            checked: activeCategory === category,
            disabled: scopeSourceId === '',
            onSelect: () => chooseCategory(category)
          })))}

          {sheetSection('kind', tr('common.type'), kindOptions)}

          {sheetSection('format', tr('filter.format'), formatOptions)}

          {sheetSection(
            'tag',
            tr('filter.tag'),
            tagOptions.length > 0
              ? tagOptions
              : [
                  {
                    id: 'empty',
                    label: tr('filter.tag.empty'),
                    checked: false,
                    disabled: true,
                    onSelect: () => undefined
                  }
                ]
          )}

          {sheetSection(
            'collection',
            tr('filter.collection'),
            collectionOptions.length > 0
              ? collectionOptions
              : [
                  {
                    id: 'empty',
                    label: tr('filter.collection.empty'),
                    checked: false,
                    disabled: true,
                    onSelect: () => undefined
                  }
                ]
          )}

          <section className="lp-v17-lib-section" data-filter-section="layout">
            <h3 className="lp-v17-lib-section-title">{tr('shelf.layout-mode')}</h3>
            <div className="lp-v17-lib-options">
              {LAYOUT_OPTIONS.map((option) => (
                <Button
                  key={option.key}
                  type="button"
                  variant="secondary"
                  size="secondary"
                  fullWidth
                  aria-pressed={mobileFormat === option.key}
                  data-layout={option.key}
                  className={cn(
                    'lp-v17-lib-option',
                    mobileFormat === option.key && 'is-active'
                  )}
                  onClick={() => setMobileFormat(option.key)}
                >
                  <span className="lp-v17-lib-option-label">{tr(option.labelKey)}</span>
                  {mobileFormat === option.key ? (
                    <Icon name="check" size={16} className="lp-v17-lib-option-check" />
                  ) : null}
                </Button>
              ))}
            </div>
            <div
              className="lp-v17-lib-pager-sizes lp-v17-lib-page-sizes"
              role="group"
              aria-label={tr('shelf.pager.page-size')}
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <Button
                  key={size}
                  type="button"
                  variant="secondary"
                  size="secondary"
                  className={cn('lp-v17-lib-pager-size', pageSize === size && 'is-active')}
                  aria-pressed={pageSize === size}
                  onClick={() => changePageSize(size)}
                >
                  {tr('shelf.pager.page-size-option', { count: size })}
                </Button>
              ))}
            </div>
          </section>

          <section className="lp-v17-lib-section" data-filter-section="sort">
            <h3 className="lp-v17-lib-section-title">{tr('shelf.sort.label')}</h3>
            <div className="lp-v17-lib-direction">
              {(['asc', 'desc'] as const).map((dir) => (
                <Button
                  key={dir}
                  type="button"
                  variant="secondary"
                  size="secondary"
                  fullWidth
                  aria-pressed={sortDir === dir}
                  className={cn(
                    'lp-v17-lib-option lp-v17-lib-direction-btn',
                    sortDir === dir && 'is-active'
                  )}
                  onClick={() => setSortDir(dir)}
                >
                  {dir === 'asc' ? tr('shelf.sort.asc') : tr('shelf.sort.desc')}
                </Button>
              ))}
            </div>
            <div className="lp-v17-lib-options">
              {sortOptions.map((option) => (
                <Button
                  key={option.id}
                  type="button"
                  variant="secondary"
                  size="secondary"
                  fullWidth
                  aria-pressed={option.checked}
                  className={cn(
                    'lp-v17-lib-option',
                    option.checked && 'is-active'
                  )}
                  onClick={option.onSelect}
                >
                  <span className="lp-v17-lib-option-label">{option.label}</span>
                  {option.checked ? (
                    <Icon name="check" size={16} className="lp-v17-lib-option-check" />
                  ) : null}
                </Button>
              ))}
            </div>
          </section>
        </div>
      </Sheet>

      {bulkTagOpen ? (
        <BulkTagDialog bookIds={[...selectedIds]} onClose={() => setBulkTagOpen(false)} />
      ) : null}

      {spinePreview ? (
        <Sheet
          open
          onClose={() => setSpinePreview(null)}
          title={spinePreview.book.title}
          footer={
            <div className="lp-v17-lib-spine-actions">
              <Button
                type="button"
                variant="secondary"
                size="secondary"
                fullWidth
                onClick={() => {
                  const current = spinePreview
                  setSpinePreview(null)
                  if (current) setMenu({ book: current.book, x: current.x, y: current.y })
                }}
              >
                {tr('common.more')}
              </Button>
              <Button
                type="button"
                variant="primary"
                size="primary"
                fullWidth
                onClick={() => {
                  const current = spinePreview
                  setSpinePreview(null)
                  if (current) void handleOpen(current.book)
                }}
              >
                {tr('common.open')}
              </Button>
            </div>
          }
        >
          <div className="lp-v17-lib-spine-preview">
            <MobileCoverThumb book={spinePreview.book} className="lp-v17-lib-spine-preview-cover" />
            <div className="lp-v17-lib-spine-preview-meta">
              <p className="lp-v17-lib-spine-preview-author">
                {spinePreview.book.author ?? tr('mobile.shelf.list.no-author')}
              </p>
              <p className="lp-v17-lib-spine-preview-progress">
                {spinePreview.book.progress && spinePreview.book.progress.permille > 0
                  ? `${formatNumber(Math.max(1, Math.round(spinePreview.book.progress.permille / 10)))}%`
                  : tr('book.reading.unread')}
              </p>
            </div>
          </div>
        </Sheet>
      ) : null}

      {menu ? (
        <BookMenu
          book={menu.book}
          anchor={{ x: menu.x, y: menu.y }}
          onClose={() => setMenu(null)}
          onEditInfo={(book) => {
            setMenu(null)
            setInfoBook(book)
          }}
          onFileOps={(book, mode) => {
            setMenu(null)
            setFileOps({ book, mode })
          }}
        />
      ) : null}

      {infoBook ? (
        <BookInfoDialog book={infoBook} onClose={() => setInfoBook(null)} />
      ) : null}

      {fileOps ? (
        <FileOpsDialog
          book={fileOps.book}
          mode={fileOps.mode}
          onClose={() => setFileOps(null)}
        />
      ) : null}

      {batchOps !== null ? (
        <BatchFileOpsDialog
          mode={batchOps}
          books={selectedBooks}
          onClose={() => setBatchOps(null)}
          onSettled={(failedIds) => {
            setSelectedIds(new Set(failedIds))
            if (failedIds.length === 0) {
              setSelectMode(false)
              setBatchOps(null)
            }
          }}
        />
      ) : null}

      {globalSearchOpen ? (
        <GlobalSearchDialog
          onClose={() => setGlobalSearchOpen(false)}
          onOpenBook={(bookId) => {
            const book = books.find((item) => item.id === bookId)
            if (book === undefined) return
            setGlobalSearchOpen(false)
            void openBook(book)
          }}
        />
      ) : null}
    </div>
  )
}

/**
 * 列表 / 书脊档共用的小封面：协议 URL + 渐变底（手机树不画首字）。
 */
function MobileCoverThumb({ book, className }: { book: BookItem; className?: string }): JSX.Element {
  const [coverSrc, setCoverSrc] = useState<string | null>(() =>
    book.coverPath != null || book.coverCustom != null
      ? coverSrcWithDisplay(window.reader.coverUrl(book.id), book.coverCustom ?? undefined)
      : null
  )

  useEffect(() => {
    if (book.coverPath == null && book.coverCustom == null) {
      setCoverSrc(null)
      return
    }
    setCoverSrc(
      coverSrcWithDisplay(window.reader.coverUrl(book.id), book.coverCustom ?? undefined)
    )
  }, [book.coverPath, book.coverCustom, book.id])

  const gradient = coverGradient(book.title)

  return (
    <span
      className={cn('lp-v17-lib-cover', className)}
      style={
        coverSrc
          ? undefined
          : { backgroundImage: `linear-gradient(150deg, ${gradient.from}, ${gradient.to})` }
      }
    >
      {coverSrc ? (
        <img
          src={coverSrc}
          alt={book.title}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setCoverSrc(null)}
        />
      ) : null}
    </span>
  )
}

interface MobileListRowProps {
  book: BookItem
  selected: boolean
  selectMode: boolean
  onOpen: (book: BookItem, modifiers?: { ctrlKey: boolean; shiftKey: boolean }) => void
  onMenu: (book: BookItem, x: number, y: number) => void
}

/**
 * 列表档单列行：56×76 封面 + 书名（最多两行）+ 作者 + 进度。
 * 单击打开 / 选择，长按或右侧「更多」打开 BookMenu；选择模式下右侧是勾选圈。
 */
function MobileListRow({
  book,
  selected,
  selectMode,
  onOpen,
  onMenu
}: MobileListRowProps): JSX.Element {
  const tr = useT()
  const pressTimer = useRef<number | undefined>(undefined)
  const longPressed = useRef(false)
  const permille = book.progress?.permille ?? 0
  const percent = permille > 0 ? Math.max(1, Math.round(permille / 10)) : 0

  const clearTimer = useCallback(() => {
    if (pressTimer.current !== undefined) {
      window.clearTimeout(pressTimer.current)
      pressTimer.current = undefined
    }
  }, [])

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      longPressed.current = false
      const { clientX, clientY } = event
      clearTimer()
      pressTimer.current = window.setTimeout(() => {
        longPressed.current = true
        onMenu(book, clientX, clientY)
      }, LONG_PRESS_MS)
    },
    [book, clearTimer, onMenu]
  )

  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (longPressed.current) {
        longPressed.current = false
        return
      }
      onOpen(book, {
        ctrlKey: event.ctrlKey || event.metaKey,
        shiftKey: event.shiftKey
      })
    },
    [book, onOpen]
  )

  const ariaLabel = selectMode
    ? `${selected ? tr('shelf.select.deselect') : tr('shelf.select.select')} ${book.title}`
    : tr('shelf.card.open-title', { title: book.title })

  return (
    <div
      className={cn('lp-v17-lib-list-row', selected && 'is-selected')}
      data-book-id={book.id}
      data-book-card={book.id}
      data-testid="mobile-shelf-list-row"
      data-selected={selected ? 'true' : 'false'}
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      onClick={handleClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen(book)
        }
      }}
      onPointerDown={handlePointerDown}
      onPointerUp={clearTimer}
      onPointerLeave={clearTimer}
      onPointerCancel={clearTimer}
      onContextMenu={(event) => {
        event.preventDefault()
        clearTimer()
        onMenu(book, event.clientX, event.clientY)
      }}
    >
      <MobileCoverThumb book={book} />
      <span className="lp-v17-lib-list-info">
        <span className="lp-v17-lib-list-title">{book.title}</span>
        <span className="lp-v17-lib-list-author">
          {book.author ?? tr('mobile.shelf.list.no-author')}
        </span>
        <span className="lp-v17-lib-list-progress" data-progress={percent > 0 ? 'true' : 'false'}>
          {percent > 0 ? (
            <>
              <span className="lp-v17-lib-list-progress-track">
                <span
                  className="lp-v17-lib-list-progress-fill"
                  style={{ width: `${percent}%` }}
                />
              </span>
              <span className="lp-v17-lib-list-progress-text">{formatNumber(percent)}%</span>
            </>
          ) : (
            <span className="lp-v17-lib-list-progress-text is-unread">
              {tr('book.reading.unread')}
            </span>
          )}
        </span>
      </span>
      {selectMode ? (
        <span
          className={cn('lp-v17-lib-list-check', selected && 'is-checked')}
          aria-hidden="true"
        >
          {selected ? <Icon name="check" size={16} /> : null}
        </span>
      ) : (
        <IconButton
          icon="more"
          label={tr('common.more')}
          size="icon"
          className="lp-v17-lib-list-more lp-tap"
          onClick={(event) => {
            event.stopPropagation()
            onMenu(book, event.clientX, event.clientY)
          }}
        />
      )}
    </div>
  )
}

interface MobileSpineStripProps {
  book: BookItem
  onPreview: (book: BookItem, x: number, y: number) => void
  onMenu: (book: BookItem, x: number, y: number) => void
}

/**
 * 书脊档：等宽竖向书名条，横向紧排；点按弹预览 Sheet，右键 / 长按坐标直接开 BookMenu。
 */
function MobileSpineStrip({ book, onPreview, onMenu }: MobileSpineStripProps): JSX.Element {
  const tr = useT()
  const permille = book.progress?.permille ?? 0
  const percent = permille > 0 ? Math.max(1, Math.round(permille / 10)) : 0
  const gradient = coverGradient(book.title)

  return (
    <button
      type="button"
      className="lp-v17-lib-spine-item"
      data-book-id={book.id}
      data-book-card={book.id}
      data-testid="mobile-shelf-spine-item"
      data-progress={percent > 0 ? 'true' : 'false'}
      aria-label={tr('shelf.card.open-title', { title: book.title })}
      style={{
        backgroundImage: `linear-gradient(160deg, ${gradient.from}, ${gradient.to})`
      }}
      onClick={(event) => onPreview(book, event.clientX, event.clientY)}
      onContextMenu={(event) => {
        event.preventDefault()
        onMenu(book, event.clientX, event.clientY)
      }}
    >
      <span className="lp-v17-lib-spine-title">{book.title}</span>
      {percent > 0 ? (
        <span
          className="lp-v17-lib-spine-progress"
          style={{ height: `${Math.max(3, percent * 0.5)}%` }}
        />
      ) : null}
    </button>
  )
}
