import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { BookItem, ShelfFormat, ShelfSortKey } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { useWebReadOnly } from '@/lib/webAccess'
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
import { LONG_PRESS_MS } from '../../../../../shared/responsive'
import type { RefObject } from 'react'
import {
  CATEGORIES,
  CATEGORY_TESTID,
  CATEGORY_LABEL_KEY,
  KIND_LABEL_KEY,
  SORT_LABEL_KEY,
  ALL_LAYOUT_OPTIONS,
  LAYOUT_OPTIONS,
  PAGE_SIZE_OPTIONS,
  DEFAULT_MOBILE_FORMAT,
  type MenuState
} from './libraryConstants'
import { TouchListRow, TouchSpineStrip } from './TouchLibraryCards'

/**
 * 触控双树书库屏共享模型：scope / 目录 / 计数 / 标签 / 可见集 / 分页 / 多选 /
 * 目录浏览 / 筛选排序等全部状态与派生。scrollRef 由各树壳层的滚动记忆 hook 创建并传入。
 */
export function useTouchLibraryModel(scrollRef: RefObject<HTMLDivElement>) {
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
  // WP-E/F 只读模式：所有写操作在只读时静默失效（UI 层另做隐藏/禁用）。
  const readOnly = useWebReadOnly()
  const rawSetFavorites = useAppStore((state) => state.setFavorites)
  const rawSetArchivedMany = useAppStore((state) => state.setArchivedMany)
  const setFavorites = useCallback(
    (...args: any[]) => {
      if (!readOnly) (rawSetFavorites as (...a: unknown[]) => void)(...args)
    },
    [readOnly, rawSetFavorites]
  )
  const setArchivedMany = useCallback(
    (...args: any[]) => {
      if (!readOnly) (rawSetArchivedMany as (...a: unknown[]) => void)(...args)
    },
    [readOnly, rawSetArchivedMany]
  )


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
    selectMode: rawSelectMode,
    setSelectMode: rawSetSelectMode,
    selectedIds,
    setSelectedIds,
    batchOps,
    setBatchOps,
    selectedBooks,
    handleShelfOpen,
    toggleSelectMode: rawToggleSelectMode,
    applyKindToSelection: rawApplyKindToSelection,
    openBatchOps: rawOpenBatchOps,
    clearSelection,
    selectAll: rawSelectAll
  } = selection

  // 只读模式：强制退出选择态，且禁止进入 / 批量写 / 打开批量操作弹层。
  const selectMode = readOnly ? false : rawSelectMode
  const setSelectMode = useCallback(
    (next: boolean) => {
      if (readOnly && next) return
      rawSetSelectMode(next)
    },
    [readOnly, rawSetSelectMode]
  )
  const toggleSelectMode = useCallback(() => {
    if (!readOnly) rawToggleSelectMode()
  }, [readOnly, rawToggleSelectMode])
  const applyKindToSelection = useCallback(
    (...args: any[]) => {
      if (!readOnly) (rawApplyKindToSelection as (...a: unknown[]) => void)(...args)
    },
    [readOnly, rawApplyKindToSelection]
  )
  const openBatchOps = useCallback(
    (...args: any[]) => {
      if (!readOnly) (rawOpenBatchOps as (...a: unknown[]) => void)(...args)
    },
    [readOnly, rawOpenBatchOps]
  )
  const selectAll = useCallback(() => {
    if (!readOnly) rawSelectAll()
  }, [readOnly, rawSelectAll])

  useEffect(() => {
    setSelectMode(false)
    setSelectedIds(new Set<string>())
    setBatchOps(null)
  }, [scopeSourceId, browsingDir, mobileFormat, setBatchOps, setSelectMode, setSelectedIds])

  // 运行期切到只读时立即收起选择 / 批量弹层。
  useEffect(() => {
    if (readOnly) {
      rawSetSelectMode(false)
      setSelectedIds(new Set<string>())
      setBatchOps(null)
    }
  }, [readOnly, rawSetSelectMode, setSelectedIds, setBatchOps])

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
      <TouchListRow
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
      <TouchSpineStrip key={book.id} book={book} onPreview={handleSpinePreview} onMenu={handleMenu} />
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
  return {
    readOnly,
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
    selectAll,
    mobileFormat,
    setMobileFormat,
    pageSize,
    setPageSize,
    shelfPage,
    setShelfPage,
    browsingDir,
    setBrowsingDir,
    collapsedGroupKeys,
    setCollapsedGroupKeys,
    spinePreview,
    setSpinePreview,
    filterOpen,
    setFilterOpen,
    globalSearchOpen,
    setGlobalSearchOpen,
    bulkTagOpen,
    setBulkTagOpen,
    menu,
    setMenu,
    infoBook,
    setInfoBook,
    fileOps,
    setFileOps,
    tr,
    locale,
    sources,
    books,
    currentSourceId,
    booted,
    loading,
    mountLocal,
    openBook,
    markKind,
    pushToast,
    tags,
    collections,
    sortKey,
    setSortKey,
    sortDir,
    setSortDir,
    route,
    setLibraryScope,
    shelfQuery,
    setShelfQuery,
    kind,
    setKind,
    activeTag,
    setActiveTag,
    activeCollection,
    setActiveCollection,
    onlyFavorites,
    showArchived,
    formatFilter,
    setFormatFilter,
    setFavorites,
    setArchivedMany,
    deferredQuery,
    booksScope,
    scopeSourceId,
    activeCategory,
    categoryArchived,
    categoryFavorites,
    scope,
    directory,
    counts,
    shelfTags,
    groupKeyOf,
    sortCache,
    sortSignature,
    freshBookById,
    sortedBooks,
    visible,
    derived,
    view,
    paginationResetKey,
    paged,
    baselineKeyRef,
    changePage,
    changePageSize,
    handleOpen,
    selection,
    toggleGroupCollapsed,
    hasSubdirectories,
    showFolderLayer,
    folderSections,
    chooseCategory,
    chooseSource,
    handleMount,
    handleMenu,
    clearAllFilters,
    activeFilterCount,
    emptyTitle,
    headerActionNodes,
    renderCard,
    handleSpinePreview,
    renderListRow,
    renderSpineItem,
    kindOptions,
    tagOptions,
    collectionOptions,
    formatOptions,
    sortOptions,
    sheetSection,
    pager,
    isEmpty,
  }
}

export type TouchLibraryModel = ReturnType<typeof useTouchLibraryModel>
