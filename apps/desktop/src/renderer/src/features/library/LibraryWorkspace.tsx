import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import type { BookItem, DirectoryLayout, ShelfViewMode } from '@reader/core'
import { toggleCollapse, toggleFull, type GroupViewState } from '@/lib/groupCollapse'
import { cn } from '@/lib/cn'
import { useNarrowViewport } from '@/lib/useViewport'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import type { KindFilter } from '@/components/Toolbar'
import type { FileOpsMode } from '@/components/FileOpsDialog'
import { BulkTagDialog } from '@/components/BulkTagDialog'
import { LibraryHeader } from './LibraryHeader'
import { LibraryBulkBar } from './LibraryBulkBar'
import { LibraryFilterBar } from './LibraryFilterBar'
import { LibraryNoSources, shelfEmptyTitle } from './LibraryEmptyState'
import { buildLibraryView } from './libraryView'
import { useLibrarySelection } from './useLibrarySelection'
import { useShelfScroller } from './useShelfScroller'
import { LibraryOverlays, type MenuState } from './LibraryOverlays'
import { LibraryShelfScene } from './LibraryShelfScene'

export function LibraryWorkspace(): JSX.Element {
  const sources = useAppStore((state) => state.sources)
  const books = useAppStore((state) => state.books)
  const currentSourceId = useAppStore((state) => state.currentSourceId)
  const booted = useAppStore((state) => state.booted)
  const loading = useAppStore((state) => state.loading)
  const scanning = useAppStore((state) => state.scanning)
  const setView = useAppStore((state) => state.setView)
  const mountLocal = useAppStore((state) => state.mountLocal)
  const scanSource = useAppStore((state) => state.scanSource)
  const openBook = useAppStore((state) => state.openBook)
  const markKind = useAppStore((state) => state.setKind)
  const pushToast = useAppStore((state) => state.pushToast)
  const tags = useAppStore((state) => state.tags)
  const collections = useAppStore((state) => state.collections)
  const shelfView = useAppStore((state) => state.shelfView)
  const setShelfView = useAppStore((state) => state.setShelfView)
  const sortKey = useAppStore((state) => state.sortKey)
  const setSortKey = useAppStore((state) => state.setSortKey)
  const sortDir = useAppStore((state) => state.sortDir)
  const setSortDir = useAppStore((state) => state.setSortDir)
  const panel = useAppStore((state) => state.panel)
  const setPanel = useAppStore((state) => state.setPanel)
  const directoryLayout = useAppStore((state) => state.directoryLayout)
  const shelfCardScale = useAppStore((state) => state.shelfCardScale)
  const coverSizeMode = useAppStore((state) => state.coverSizeMode)
  const folderCardCover = useAppStore((state) => state.folderCardCover)
  const coverRerollEpoch = useAppStore((state) => state.coverRerollEpoch)
  const groupCollapse = useAppStore((state) => state.groupCollapse)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const setShelfCardScale = useAppStore((state) => state.setBookCardScale)
  const setReadingContext = useAppStore((state) => state.setReadingContext)
  const activeTag = useAppStore((state) => state.activeTag)
  const setActiveTag = useAppStore((state) => state.setActiveTag)
  const onlyFavorites = useAppStore((state) => state.onlyFavorites)
  const showArchived = useAppStore((state) => state.showArchived)
  const setShowArchived = useAppStore((state) => state.setShowArchived)
  const setOnlyFavorites = useAppStore((state) => state.setOnlyFavorites)
  const formatFilter = useAppStore((state) => state.formatFilter)
  const setFormatFilter = useAppStore((state) => state.setFormatFilter)
  const setFavorites = useAppStore((state) => state.setFavorites)
  const setArchivedMany = useAppStore((state) => state.setArchivedMany)
  const reorderBooks = useAppStore((state) => state.reorderBooks)
  const narrow = useNarrowViewport()
  const { scrollerRef, scrollActive, headerScrollTop, handleShelfWheel, handleShelfScroll } = useShelfScroller()
  const query = useAppStore((state) => state.shelfQuery)
  const setQuery = useAppStore((state) => state.setShelfQuery)
  const kind = useAppStore((state) => state.shelfKind) as KindFilter
  const setKind = useAppStore((state) => state.setShelfKind)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [infoBook, setInfoBook] = useState<BookItem | null>(null)
  const [mounting, setMounting] = useState(false)
  const [fileOps, setFileOps] = useState<{ book: BookItem; mode: FileOpsMode } | null>(null)
  const [annotationsOpen, setAnnotationsOpen] = useState(false)
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false)
  const [browsingDir, setBrowsingDir] = useState<string | null>(null)
  const [bulkTagOpen, setBulkTagOpen] = useState(false)
  const [groupFull, setGroupFull] = useState<ReadonlySet<string>>(() => new Set<string>())
  const deferredQuery = useDeferredValue(query)

  const view = useMemo(
    () =>
      buildLibraryView({
        books,
        sources,
        currentSourceId,
        showArchived,
        browsingDir,
        tags,
        collections,
        shelfView,
        deferredQuery,
        kind,
        onlyFavorites,
        formatFilter,
        activeTag,
        sortKey,
        sortDir
      }),
    [activeTag, books, browsingDir, collections, currentSourceId, deferredQuery, formatFilter, kind, onlyFavorites, shelfView, showArchived, sortDir, sortKey, sources, tags]
  )

  const handleOpen = useCallback(
    (book: BookItem) => {
      if (book.kind === 'unsupported') {
        const reason = book.evidence[0] ?? t('book.unreadable-hint')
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
    () => ({ groupCollapse, groupFull, viewMode: shelfView }),
    [groupCollapse, groupFull, shelfView]
  )

  useEffect(() => {
    const onFilter = (event: Event): void => {
      const detail = (event as CustomEvent<{ kind?: KindFilter; favorites?: boolean }>).detail
      if (detail?.kind) setKind(detail.kind)
      if (typeof detail?.favorites === 'boolean') setOnlyFavorites(detail.favorites)
      setActiveTag(null)
      setShelfView('flat')
    }
    const onSearch = (event: Event): void => {
      setQuery((event as CustomEvent<string>).detail ?? '')
    }
    window.addEventListener('lp:shelf-filter', onFilter)
    window.addEventListener('lp:shelf-search', onSearch)
    return () => {
      window.removeEventListener('lp:shelf-filter', onFilter)
      window.removeEventListener('lp:shelf-search', onSearch)
    }
  }, [setActiveTag, setOnlyFavorites, setQuery, setShelfView, setKind])

  useEffect(() => {
    const warm = (): void => {
      void import('@/SettingsView').catch(() => undefined)
    }
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(warm, { timeout: 1200 })
      return () => window.cancelIdleCallback(handle)
    }
    const timer = window.setTimeout(warm, 1500)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    setSelectMode(false)
    setSelectedIds(new Set<string>())
    setBatchOps(null)
  }, [currentSourceId, browsingDir, shelfView, setBatchOps, setSelectMode, setSelectedIds])

  useEffect(() => {
    if (!selectMode) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      setSelectMode(false)
      setSelectedIds(new Set<string>())
      setBatchOps(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectMode, setBatchOps, setSelectMode, setSelectedIds])

  useEffect(() => {
    setGroupFull(new Set<string>())
  }, [currentSourceId, shelfView])

  useEffect(() => {
    if (shelfView !== 'directory') setBrowsingDir(null)
  }, [shelfView])

  useEffect(() => {
    setBrowsingDir(null)
  }, [currentSourceId])

  useEffect(() => {
    if (browsingDir === null || browsingDir === '') return
    if (!view.directoryStats.has(browsingDir)) setBrowsingDir(null)
  }, [browsingDir, view.directoryStats])

  useEffect(() => {
    if (activeTag !== null && !view.tagChips.some((tag) => tag.id === activeTag)) setActiveTag(null)
  }, [activeTag, setActiveTag, view.tagChips])

  useEffect(() => {
    setReadingContext(view.visibleBooks, view.groupKeyOf)
  }, [setReadingContext, view.groupKeyOf, view.visibleBooks])

  const handleMount = useCallback(() => {
    setMounting(true)
    void mountLocal().finally(() => setMounting(false))
  }, [mountLocal])

  const handleMenu = useCallback((book: BookItem, x: number, y: number) => {
    setMenu({ book, x, y })
  }, [])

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

  const handleDirectoryLayoutChange = useCallback(
    (value: DirectoryLayout) => updateSettings({ directoryLayout: value }),
    [updateSettings]
  )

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

  const browsingStat =
    browsingDir === null
      ? null
      : browsingDir === ''
        ? view.statsByGroupKey?.get('') ?? { count: 0, bytes: 0 }
        : (view.directoryStats.get(browsingDir) ?? { count: 0, bytes: 0 })
  const hasSubdirectories = view.folderCards.some((entry) => entry.path !== '')
  const showFolderLayer =
    shelfView === 'directory' &&
    browsingDir === null &&
    hasSubdirectories &&
    !loading &&
    deferredQuery.trim() === '' &&
    activeTag === null &&
    !onlyFavorites &&
    formatFilter === null

  if (!booted) return <div className="h-full bg-paper-50" />

  return (
    <div className="flex h-full min-h-0">
      <main className="flex min-w-0 flex-1 flex-col">
        {sources.length === 0 ? (
          <div className="min-h-0 flex-1">
            <LibraryNoSources onMount={handleMount} mounting={mounting} />
          </div>
        ) : (
          <>
            <LibraryHeader
              title={view.sourceLabel ?? t('shelf.title')}
              readableCount={view.readableCount}
              pendingCount={view.pendingCount}
              narrow={narrow}
              scrollTop={headerScrollTop}
              query={query}
              onQueryChange={setQuery}
              viewMode={shelfView}
              onViewModeChange={(mode: ShelfViewMode) => setShelfView(mode)}
              selectMode={selectMode}
              onToggleSelectMode={toggleSelectMode}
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

            <LibraryFilterBar
              narrow={narrow}
              query={query}
              onQueryChange={setQuery}
              sort={sortKey}
              onSortChange={setSortKey}
              sortDir={sortDir}
              onSortDirChange={setSortDir}
              viewMode={shelfView}
              onViewModeChange={setShelfView}
              kind={kind}
              onKindChange={setKind}
              kindCounts={view.kindCounts}
              tags={view.tagChips}
              showTagFilters={shelfView !== 'collections'}
              activeTag={activeTag}
              onTagChange={setActiveTag}
              onlyFavorites={onlyFavorites}
              onOnlyFavoritesChange={setOnlyFavorites}
              favoriteCount={view.favoriteCount}
              formatFilter={formatFilter}
              onFormatFilterChange={setFormatFilter}
              formatCounts={view.formatCounts}
              onRescan={handleRescan}
              scanning={scanning}
              total={view.scopeCount}
              shown={view.visibleBooks.length}
              directoryLayout={directoryLayout}
              onDirectoryLayoutChange={handleDirectoryLayoutChange}
              shelfCardScale={shelfCardScale}
              onShelfCardScaleChange={setShelfCardScale}
              onOpenStats={() => setView('stats')}
              onOpenHealth={() => setView('health')}
              onOpenAnnotations={() => setAnnotationsOpen(true)}
              onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
              showArchived={showArchived}
              onShowArchivedChange={(enabled) => {
                setShowArchived(enabled)
                setBrowsingDir(null)
              }}
              archivedCount={view.archivedCount}
            />

            <LibraryShelfScene
              scrollerRef={scrollerRef}
              scrollActive={scrollActive}
              onWheel={handleShelfWheel}
              onScroll={handleShelfScroll}
              narrow={narrow}
              view={view}
              browsingDir={browsingDir}
              onBrowsingDirChange={setBrowsingDir}
              browsingStat={browsingStat}
              shelfView={shelfView}
              deferredQuery={deferredQuery}
              query={query}
              onQueryChange={setQuery}
              activeTag={activeTag}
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
              directoryLayout={directoryLayout}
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


