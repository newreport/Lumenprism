import { startTransition, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { BookItem } from '@reader/core'
import { toggleCollapse, toggleFull, type GroupViewState } from '@/lib/groupCollapse'
import { cn } from '@/lib/cn'
import { useMediaQuery, useNarrowViewport } from '@/lib/useViewport'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import type { KindFilter } from './shelfControls'
import type { FileOpsMode } from '@/components/FileOpsDialog'
import { BulkTagDialog } from '@/components/BulkTagDialog'
import { LibraryHeader } from './LibraryHeader'
import { LibraryBulkBar } from './LibraryBulkBar'
import { LibraryFilterBar } from './LibraryFilterBar'
import { LibraryNoSources, shelfEmptyTitle } from './LibraryEmptyState'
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
} from './libraryView'
import { useLibrarySelection } from './useLibrarySelection'
import { useShelfScroller } from './useShelfScroller'
import { LibraryOverlays, type MenuState } from './LibraryOverlays'
import { LibraryMoreMenu } from './LibraryMoreMenu'
import { LibraryShelfScene } from './LibraryShelfScene'
import { paginateShelfBooks } from './shelfPaging'
import { SkeletonCard } from './ShelfSkeleton'
import { IconButton } from '@/ui'
import type { AnchorPoint } from '@/ui'

export function LibraryWorkspace(): JSX.Element {
  const sources = useAppStore((state) => state.sources)
  const books = useAppStore((state) => state.books)
  const currentSourceId = useAppStore((state) => state.currentSourceId)
  const booted = useAppStore((state) => state.booted)
  const loading = useAppStore((state) => state.loading)
  const mountLocal = useAppStore((state) => state.mountLocal)
  const scanSource = useAppStore((state) => state.scanSource)
  const openBook = useAppStore((state) => state.openBook)
  const markKind = useAppStore((state) => state.setKind)
  const pushToast = useAppStore((state) => state.pushToast)
  const tags = useAppStore((state) => state.tags)
  const collections = useAppStore((state) => state.collections)
  const shelfFormat = useAppStore((state) => state.shelfFormat)
  const setShelfFormat = useAppStore((state) => state.setShelfFormat)
  const shelfPageSize = useAppStore((state) => state.shelfPageSize)
  const setShelfPageSize = useAppStore((state) => state.setShelfPageSize)
  const sortKey = useAppStore((state) => state.sortKey)
  const setSortKey = useAppStore((state) => state.setSortKey)
  const sortDir = useAppStore((state) => state.sortDir)
  const setSortDir = useAppStore((state) => state.setSortDir)
  const panel = useAppStore((state) => state.panel)
  const setPanel = useAppStore((state) => state.setPanel)
  const shelfCardScale = useAppStore((state) => state.shelfCardScale)
  const coverSizeMode = useAppStore((state) => state.coverSizeMode)
  const folderCardCover = useAppStore((state) => state.folderCardCover)
  const coverRerollEpoch = useAppStore((state) => state.coverRerollEpoch)
  const groupCollapse = useAppStore((state) => state.groupCollapse)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const setReadingContext = useAppStore((state) => state.setReadingContext)
  const activeTag = useAppStore((state) => state.activeTag)
  const setActiveTag = useAppStore((state) => state.setActiveTag)
  const activeCollection = useAppStore((state) => state.activeCollection)
  // 只订阅本组件真正用到的路由原语：切到续读 / 笔记 / 统计 / 设置、或 reader 内
  // 换书（bookId 变化）都不会让常驻隐藏的书库重渲。scope 仅在 library 路由存在。
  const routeName = useAppStore((state) => state.route.name)
  const routeScopeKind = useAppStore((state) =>
    state.route.name === 'library' ? state.route.scope.kind : null
  )
  const routeScopeCategory = useAppStore((state) =>
    state.route.name === 'library' && state.route.scope.kind === 'books'
      ? state.route.scope.category
      : null
  )
  const onlyFavorites = useAppStore((state) => state.onlyFavorites)
  const showArchived = useAppStore((state) => state.showArchived)
  const formatFilter = useAppStore((state) => state.formatFilter)
  const setFavorites = useAppStore((state) => state.setFavorites)
  const setArchivedMany = useAppStore((state) => state.setArchivedMany)
  const reorderBooks = useAppStore((state) => state.reorderBooks)
  const narrow = useNarrowViewport()
  const compactHeader = useMediaQuery('(max-width: 1119px)')
  const { scrollerRef, collapsed, backToTopRef, scrollToTop, handleShelfWheel, handleShelfScroll } =
    useShelfScroller()
  const query = useAppStore((state) => state.shelfQuery)
  const setQuery = useAppStore((state) => state.setShelfQuery)
  const kind = useAppStore((state) => state.shelfKind) as KindFilter
  const setKind = useAppStore((state) => state.setShelfKind)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [more, setMore] = useState<{ anchor: AnchorPoint; returnFocus: HTMLElement } | null>(null)
  const [infoBook, setInfoBook] = useState<BookItem | null>(null)
  const [mounting, setMounting] = useState(false)
  const [fileOps, setFileOps] = useState<{ book: BookItem; mode: FileOpsMode } | null>(null)
  const [annotationsOpen, setAnnotationsOpen] = useState(false)
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false)
  const [browsingDir, setBrowsingDir] = useState<string | null>(null)
  const [bulkTagOpen, setBulkTagOpen] = useState(false)
  const [groupFull, setGroupFull] = useState<ReadonlySet<string>>(() => new Set<string>())
  const deferredQuery = useDeferredValue(query)
  const scopeCategory =
    routeName === 'library' && routeScopeKind === 'books' ? routeScopeCategory : null

  const scope = useMemo(
    () => buildLibraryScope({ books, currentSourceId, showArchived }),
    [books, currentSourceId, showArchived]
  )
  const directory = useMemo(
    () =>
      buildLibraryDirectory({
        libraryBooks: scope.libraryBooks,
        browsingDir,
        shelfFormat
      }),
    [browsingDir, scope.libraryBooks, shelfFormat]
  )
  const counts = useMemo(() => buildLibraryCounts(scope.libraryBooks), [scope.libraryBooks])
  const shelfTags = useMemo(() => buildLibraryTags(scope.libraryBooks, tags), [scope.libraryBooks, tags])
  const groupKeyOf = useMemo(
    () => buildLibraryGroupKeyOf(shelfFormat, browsingDir),
    [browsingDir, shelfFormat]
  )
  /** 排序全集缓存：同一份书库上，切回用过的排序口径不再重排。 */
  const sortCache = useRef(new Map<string, { books: BookItem[]; signature: number; sorted: BookItem[] }>())
  /**
   * 参与排序的字段指纹（**整数哈希，零字符串分配**）。
   *
   * 点一次收藏/评级只换对象引用，排序键没变；以前缓存命中条件带 `books` 引用，
   * 于是每次收藏都要对整库重排（几千本 + 中文 collator，主线程明显卡一下）。
   * 指纹相同就沿用旧顺序，只把变化的那几行换成新对象。
   *
   * 指纹本身以前是「4 千本 × 12 字段的数组构造 + join」——几百 KB 的临时字符串，
   * 而它唯一的用途只是判断「顺序没变」。现在改成逐字符 / 逐字段折进 32 位整数，
   * 一路 `| 0`，不再分配任何中间对象。字段级变化仍交给紧随其后的
   * `freshBookById` 增量替换路径；万一撞哈希，最坏也只是退回「沿用旧顺序」。
   */
  const sortSignature = useMemo(() => {
    let hash = 7
    const foldText = (value: string): void => {
      for (let index = 0; index < value.length; index += 1) {
        hash = (Math.imul(hash, 31) + value.charCodeAt(index)) | 0
      }
      // 字段分隔：避免 "ab"+"c" 与 "a"+"bc" 折出同一个值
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
  /** 排序全集只随书库 / 排序口径 / 分组口径变化；筛选不再触发全量排序。 */
  const sortedBooks = useMemo(() => {
    const key = `${books.length}|${currentSourceId ?? ''}|${showArchived ? 1 : 0}|${browsingDir ?? ''}|${shelfFormat}|${sortKey}|${sortDir}`
    const hit = sortCache.current.get(key)
    if (hit !== undefined && hit.books === books) return hit.sorted
    if (hit !== undefined && hit.signature === sortSignature) {
      // 顺序没变：只替换那些换了对象引用的行（如收藏标记），不重排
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
    browsingDir,
    currentSourceId,
    directory.browsedBooks,
    freshBookById,
    groupKeyOf,
    shelfFormat,
    showArchived,
    sortDir,
    sortKey,
    sortSignature
  ])
  const visible = useMemo(
    () =>
      buildLibraryVisible(
        {
          kind,
          onlyFavorites,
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
      buildLibraryDerived(visible.visibleBooks, shelfFormat, browsingDir, groupKeyOf),
    [browsingDir, groupKeyOf, shelfFormat, visible.visibleBooks]
  )
  const view = useMemo(
    () =>
      assembleLibraryView(
        { sources, currentSourceId, collections },
        scope,
        directory,
        counts,
        shelfTags,
        visible,
        derived,
        groupKeyOf
      ),
    [
      collections,
      counts,
      currentSourceId,
      derived,
      directory,
      groupKeyOf,
      scope,
      shelfTags,
      sources,
      visible
    ]
  )

  /**
   * 分页只在这里发生：下面传进网格的是「当前页的书」，不是 4,132 本全量。
   * 重置键不含折叠状态 —— 折叠 / 展开不该把用户弹回第 1 页。
   */
  const paginationResetKey = `${currentSourceId ?? 'all'}|${deferredQuery.trim().toLowerCase()}|${kind}|${sortKey}|${sortDir}|${shelfFormat}|${activeTag ?? ''}|${activeCollection ?? ''}|${formatFilter ?? ''}|${onlyFavorites ? '★' : ''}|${showArchived ? '▣' : ''}|${browsingDir ?? '∅'}`
  const [shelfPage, setShelfPage] = useState(0)
  const paged = useMemo(
    () =>
      paginateShelfBooks({
        books: view.visibleBooks,
        page: shelfPage,
        pageSize: shelfPageSize,
        format: shelfFormat,
        groupKeyOf: view.groupKeyOf
      }),
    [shelfFormat, shelfPage, shelfPageSize, view.groupKeyOf, view.visibleBooks]
  )

  useEffect(() => {
    setShelfPage(0)
  }, [paginationResetKey])

  useEffect(() => {
    if (paged.page !== shelfPage) setShelfPage(paged.page)
  }, [paged.page, shelfPage])

  const resetShelfScroll = useCallback((): void => {
    scrollerRef.current?.scrollTo({ top: 0, behavior: 'auto' })
  }, [scrollerRef])

  const changeShelfPage = useCallback(
    (next: number): void => {
      setShelfPage(Math.min(Math.max(0, next), paged.pageCount - 1))
      resetShelfScroll()
    },
    [paged.pageCount, resetShelfScroll]
  )

  const changeShelfPageSize = useCallback(
    (next: number): void => {
      if (next !== 20 && next !== 50 && next !== 100) return
      setShelfPageSize(next)
      setShelfPage(0)
      resetShelfScroll()
    },
    [resetShelfScroll, setShelfPageSize]
  )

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
    enterSelectMode,
    selectAll
  } = selection

  const groupState = useMemo<GroupViewState>(
    () => ({ groupCollapse, groupFull, viewMode: shelfFormat }),
    [groupCollapse, groupFull, shelfFormat]
  )

  useEffect(() => {
    setSelectMode(false)
    setSelectedIds(new Set<string>())
    setBatchOps(null)
  }, [currentSourceId, browsingDir, shelfFormat, setBatchOps, setSelectMode, setSelectedIds])

  useEffect(() => {
    if (!selectMode) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setSelectMode(false)
        setSelectedIds(new Set<string>())
        setBatchOps(null)
        return
      }
      // Ctrl+A 全选当前可见范围；不拦的话浏览器会选中整页文字
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'a') {
        const target = event.target
        if (
          target instanceof HTMLElement &&
          target.closest('input, textarea, select, [contenteditable="true"]') !== null
        ) {
          return
        }
        event.preventDefault()
        selectAll()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectAll, selectMode, setBatchOps, setSelectMode, setSelectedIds])

  // Ctrl+F：书库内直接打开全文搜索（浏览器默认的页内查找在这里没有意义）
  useEffect(() => {
    if (routeName !== 'library') return
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      if (event.key.toLowerCase() !== 'f') return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        target.closest('input, textarea, select, [contenteditable="true"]') !== null
      ) {
        return
      }
      event.preventDefault()
      setGlobalSearchOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [routeName])

  useEffect(() => {
    setGroupFull(new Set<string>())
  }, [currentSourceId, shelfFormat])

  useEffect(() => {
    if (shelfFormat !== 'folder') setBrowsingDir(null)
  }, [shelfFormat])

  useEffect(() => {
    setBrowsingDir(null)
  }, [currentSourceId, scopeCategory])

  useEffect(() => {
    if (browsingDir === null || browsingDir === '') return
    if (!view.directoryStats.has(browsingDir)) setBrowsingDir(null)
  }, [browsingDir, view.directoryStats])

  useEffect(() => {
    // 书架常驻挂载（invisible）时也会跑：整理页选中的标签可能暂时没有书，
    // 不能因为 `view.tagChips` 不含它就清空，否则「点标签 → 立刻被取消」。
    if (routeName !== 'library') return
    if (activeTag !== null && !view.tagChips.some((tag) => tag.id === activeTag)) setActiveTag(null)
  }, [activeTag, routeName, setActiveTag, view.tagChips])

  useEffect(() => {
    // 队列顺序随后台更新，不挡住当前筛选 / 搜索的首帧。
    startTransition(() => setReadingContext(view.visibleBooks, view.groupKeyOf))
  }, [setReadingContext, view.groupKeyOf, view.visibleBooks])

  const handleMount = useCallback(() => {
    setMounting(true)
    void mountLocal().finally(() => setMounting(false))
  }, [mountLocal])

  const handleMenu = useCallback((book: BookItem, x: number, y: number) => {
    setMenu({ book, x, y })
  }, [])

  // 稳定引用：LibraryHeader 已 memo，内联箭头会在每次父组件渲染时击穿浅比较。
  const handleHeaderMore = useCallback(
    (anchor: AnchorPoint, returnFocus: HTMLElement) => setMore({ anchor, returnFocus }),
    []
  )

  const openBookFromAnnotations = useCallback(
    (bookId: string) => {
      void window.reader.library
        .get(bookId)
        .then((book) => {
          if (book === null) {
            pushToast(t('annotations.book-missing'), 'error')
            return
          }
          setAnnotationsOpen(false)
          void openBook(book)
        })
        .catch((reason: unknown) => {
          pushToast(reason instanceof Error ? reason.message : String(reason), 'error')
        })
    },
    [openBook, pushToast]
  )

  const handleRescan = useCallback(() => {
    if (currentSourceId) void scanSource(currentSourceId)
  }, [currentSourceId, scanSource])

  const handleToggleCollapse = useCallback(
    (groupKey: string) => {
      const next = toggleCollapse(groupState, groupKey)
      setGroupFull(next.groupFull)
      updateSettings({ groupCollapse: next.groupCollapse })
    },
    [groupState, updateSettings]
  )

  const handleToggleFull = useCallback(
    (groupKey: string) => setGroupFull(toggleFull(groupState, groupKey)),
    [groupState]
  )

  const handleShelfReorder = useCallback(
    (draggedId: string, targetId: string): void => {
      const ids = view.libraryBooks
        .slice()
        .sort((left, right) => (left.manualOrder ?? 0) - (right.manualOrder ?? 0))
        .map((book) => book.id)
      const from = ids.indexOf(draggedId)
      const to = ids.indexOf(targetId)
      if (from < 0 || to < 0 || from === to) return
      const next = [...ids]
      next.splice(from, 1)
      next.splice(to, 0, draggedId)
      void reorderBooks(next)
    },
    [reorderBooks, view.libraryBooks]
  )

  // 兜底 {count,bytes} 是字面量：不 memo 的话每次父组件渲染都换引用，
  // 会让已 memo 的 LibraryShelfScene 白渲。Map 命中时返回的是 Map 内同一对象。
  const browsingStat = useMemo(() => {
    if (browsingDir === null) return null
    if (browsingDir === '') {
      return view.statsByGroupKey?.get('') ?? { count: 0, bytes: 0 }
    }
    return view.directoryStats.get(browsingDir) ?? { count: 0, bytes: 0 }
  }, [browsingDir, view.directoryStats, view.statsByGroupKey])
  const libraryTitle = `${view.sourceLabel ?? t('shelf.title')}${
    scopeCategory === null ? '' : ` › ${t(`shelf.category.${scopeCategory}`)}`
  }`
  const hasSubdirectories = view.folderCards.some((entry) => entry.path !== '')
  const showFolderLayer =
    shelfFormat === 'folder' &&
    browsingDir === null &&
    hasSubdirectories &&
    !loading &&
    deferredQuery.trim() === '' &&
    activeTag === null &&
    activeCollection === null &&
    !onlyFavorites &&
    formatFilter === null

  // 书库还在首轮加载：给一份与真实书架同形状的骨架，而不是一块空白奶油底。
  // 首帧到书真正出现之间不再有「白屏 → 内容顶上来」的跳变。
  if (!booted) {
    return (
      <div className="flex h-full min-h-0 flex-col" aria-busy="true" data-testid="shelf-booting">
        <div className="h-24 shrink-0 border-b-2 border-ink-900 bg-surface px-page pt-3">
          <div className="h-7 w-44 animate-pulse rounded-pill bg-cream" />
          <div className="mt-2 h-4 w-72 animate-pulse rounded-pill bg-cream/70" />
        </div>
        <div className="lp-scroll min-h-0 flex-1 overflow-y-auto px-page pb-12 pt-4">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(152px,1fr))] gap-x-5 gap-y-6">
            {Array.from({ length: 12 }, (_, index) => (
              <SkeletonCard key={index} index={index} />
            ))}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0">
      <main
        data-shelf-view={shelfFormat}
        data-lp-shelf-format={shelfFormat}
        className="relative flex min-w-0 flex-1 flex-col"
      >
        {sources.length === 0 ? (
          <div className="min-h-0 flex-1">
            <LibraryNoSources onMount={handleMount} mounting={mounting} />
          </div>
        ) : (
          <>
            <LibraryHeader
              title={libraryTitle}
              readableCount={view.libraryBooks.length}
              pendingCount={view.pendingCount}
              narrow={narrow}
              compact={compactHeader}
              collapsed={collapsed}
              query={query}
              onQueryChange={setQuery}
              onMore={handleHeaderMore}
              selectMode={selectMode}
              onSelectMode={toggleSelectMode}
            />

            <LibraryFilterBar
              kindCounts={view.kindCounts}
              tags={view.tagChips}
              formatCounts={view.formatCounts}
              favoriteCount={view.favoriteCount}
              archivedCount={view.archivedCount}
              total={view.scopeCount}
              shown={view.visibleBooks.length}
              page={paged.page}
              pageCount={paged.pageCount}
              pageBookCount={paged.pageBookCount}
              paged={paged.paginated}
            />

            <LibraryMoreMenu
              open={more !== null}
              compact={compactHeader}
              anchor={more?.anchor ?? { x: 0, y: 0 }}
              returnFocus={more?.returnFocus ?? null}
              onClose={() => setMore(null)}
              onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
              onOpenAnnotations={() => setAnnotationsOpen(true)}
              onRescan={handleRescan}
              onSelect={toggleSelectMode}
            />

            {selectMode ? (
              <LibraryBulkBar
                selectedCount={selectedIds.size}
                visibleCount={view.visibleBooks.length}
                showArchived={showArchived}
                selectAll={selectAll}
                setKind={(value) => void applyKindToSelection(value)}
                setFavorite={(favorite) => {
                  void setFavorites([...selectedIds], favorite)
                  setSelectMode(false)
                  clearSelection()
                }}
                setArchived={() => {
                  void setArchivedMany([...selectedIds], !showArchived)
                  setSelectMode(false)
                  clearSelection()
                }}
                openTag={() => setBulkTagOpen(true)}
                openMove={() => openBatchOps('move')}
                openDelete={() => openBatchOps('delete')}
                clear={clearSelection}
              />
            ) : null}

            {bulkTagOpen ? <BulkTagDialog bookIds={[...selectedIds]} onClose={() => setBulkTagOpen(false)} /> : null}

            <LibraryShelfScene
              scrollerRef={scrollerRef}
              onWheel={handleShelfWheel}
              onScroll={handleShelfScroll}
              narrow={narrow}
              view={view}
              pageBooks={paged.books}
              pageGroups={paged.groups}
              page={paged.page}
              pageCount={paged.pageCount}
              pageBookCount={paged.pageBookCount}
              pageSize={shelfPageSize}
              paged={paged.paginated}
              onPageChange={changeShelfPage}
              onPageSizeChange={changeShelfPageSize}
              browsingDir={browsingDir}
              onBrowsingDirChange={setBrowsingDir}
              browsingStat={browsingStat}
              shelfFormat={shelfFormat}
              deferredQuery={deferredQuery}
              query={query}
              onQueryChange={setQuery}
              activeTag={activeTag}
              activeCollection={activeCollection}
              kind={kind}
              formatFilter={formatFilter}
              selectMode={selectMode}
              showFolderLayer={showFolderLayer}
              loading={loading}
              currentSourceId={currentSourceId}
              sortKey={sortKey}
              sortDir={sortDir}
              onSortChange={setSortKey}
              onSortDirChange={setSortDir}
              showArchived={showArchived}
              onlyFavorites={onlyFavorites}
              shelfCardScale={shelfCardScale}
              coverSizeMode={coverSizeMode}
              folderCardCover={folderCardCover}
              coverRerollEpoch={coverRerollEpoch}
              coverCandidatesOf={view.coverCandidatesOf}
              groupState={groupState}
              onToggleCollapse={handleToggleCollapse}
              onToggleFull={handleToggleFull}
              selectedIds={selectedIds}
              emptyTitle={shelfEmptyTitle({
                showArchived,
                onlyFavorites,
                favoriteCount: view.favoriteCount,
                kind,
                activeTag,
                formatFilter
              })}
              onOpen={handleShelfOpen}
              onMenu={handleMenu}
              onReorder={handleShelfReorder}
              onLongPress={enterSelectMode}
            />

            {/*
              回到顶部：显隐由滚动回调直接写 data-hidden，滚动途中零 React 提交。
              选择模式下让位给底部的批量操作条。
            */}
            <IconButton
              ref={backToTopRef}
              icon="arrow-up"
              label={t('shelf.back-to-top')}
              variant="solid"
              size="lg"
              data-hidden="true"
              data-testid="shelf-back-to-top"
              onClick={scrollToTop}
              className="absolute bottom-6 right-6 z-20 shadow-hard-sm transition-opacity duration-menu ease-ios data-[hidden=true]:pointer-events-none data-[hidden=true]:opacity-0"
            />
          </>
        )}
      </main>

      <LibraryOverlays
        panel={panel}
        onClosePanel={() => setPanel('none')}
        menu={menu}
        onCloseMenu={() => setMenu(null)}
        onEditInfo={(book) => {
          setMenu(null)
          setInfoBook(book)
        }}
        onFileOps={(book, mode) => {
          setMenu(null)
          setFileOps({ book, mode })
        }}
        infoBook={infoBook}
        onCloseInfo={() => setInfoBook(null)}
        fileOps={fileOps}
        onCloseFileOps={() => setFileOps(null)}
        batchOps={batchOps}
        selectedBooks={selectedBooks}
        onCloseBatchOps={() => setBatchOps(null)}
        onBatchSettled={(failedIds) => {
          setSelectedIds(new Set(failedIds))
          if (failedIds.length === 0) {
            setSelectMode(false)
            setBatchOps(null)
          }
        }}
        annotationsOpen={annotationsOpen}
        onCloseAnnotations={() => setAnnotationsOpen(false)}
        onOpenBookFromAnnotations={openBookFromAnnotations}
        globalSearchOpen={globalSearchOpen}
        onCloseGlobalSearch={() => setGlobalSearchOpen(false)}
        onOpenBookFromSearch={(bookId) => {
          const book = books.find((item) => item.id === bookId)
          if (book === undefined) return
          setGlobalSearchOpen(false)
          void openBook(book)
        }}
      />
    </div>
  )
}




