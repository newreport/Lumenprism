import { useState } from 'react'
import type { BookItem, CoverSizeMode, ShelfFormat, ShelfSortKey } from '@reader/core'
import type { GroupViewState } from '@/lib/groupCollapse'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { ShelfGrid } from './ShelfGrid'
import { SceneHost } from './shelf-scene/SceneHost'
import { ShelfExplodedView } from './shelf-scene/ShelfExplodedView'
import { ContinueReadingRow } from '@/components/ContinueReadingRow'
import { ShelfBreadcrumb, ShelfFolderCards } from '@/components/ShelfFolderCards'
import type { KindFilter } from './shelfControls'
import type { LibraryView } from './libraryView'
import type { MenuState } from './LibraryOverlays'

interface LibraryShelfSceneProps {
  scrollerRef: React.RefObject<HTMLDivElement>
  scrollActive: boolean
  onWheel: (event: React.WheelEvent<HTMLDivElement>) => void
  onScroll: (event: React.UIEvent<HTMLDivElement>) => void
  narrow: boolean
  view: LibraryView
  browsingDir: string | null
  onBrowsingDirChange: (dir: string | null) => void
  browsingStat: { count: number; bytes: number } | null
  shelfFormat: ShelfFormat
  deferredQuery: string
  query: string
  onQueryChange: (value: string) => void
  activeTag: string | null
  activeCollection: string | null
  kind: KindFilter
  formatFilter: unknown
  selectMode: boolean
  showFolderLayer: boolean
  loading: boolean
  currentSourceId: string | null
  sortKey: ShelfSortKey | undefined
  sortDir: 'asc' | 'desc'
  onSortChange: (key: ShelfSortKey) => void
  onSortDirChange: (dir: 'asc' | 'desc') => void
  showArchived: boolean
  onlyFavorites: boolean
  shelfCardScale: number
  coverSizeMode: CoverSizeMode
  folderCardCover: boolean
  coverRerollEpoch: number
  coverCandidatesOf: (dir: string) => BookItem[]
  groupState: GroupViewState
  onToggleCollapse: (groupKey: string) => void
  onToggleFull: (groupKey: string) => void
  selectedIds: ReadonlySet<string>
  emptyTitle: string | undefined
  onOpen: (book: BookItem, modifiers?: { ctrlKey: boolean; shiftKey: boolean }) => void
  onMenu: (book: BookItem, x: number, y: number) => void
  onReorder: (draggedId: string, targetId: string) => void
  onLongPress: (book: BookItem) => void
}

/** 书架滚动区：面包屑、继续阅读、目录卡与四视图网格。 */
export function LibraryShelfScene(props: LibraryShelfSceneProps): JSX.Element {
  const {
    scrollerRef,
    scrollActive,
    onWheel,
    onScroll,
    narrow,
    view,
    browsingDir,
    onBrowsingDirChange,
    browsingStat,
    shelfFormat,
    deferredQuery,
    query,
    onQueryChange,
    activeTag,
    activeCollection,
    kind,
    formatFilter,
    selectMode,
    showFolderLayer,
    loading,
    currentSourceId,
    sortKey,
    sortDir,
    onSortChange,
    onSortDirChange,
    showArchived,
    onlyFavorites,
    shelfCardScale,
    coverSizeMode,
    folderCardCover,
    coverRerollEpoch,
    coverCandidatesOf,
    groupState,
    onToggleCollapse,
    onToggleFull,
    selectedIds,
    emptyTitle,
    onOpen,
    onMenu,
    onReorder,
    onLongPress
  } = props
  const [explodedFocus, setExplodedFocus] = useState<string | null>(null)
  const sceneActive = shelfFormat === 'coverflow' || shelfFormat === 'exploded'

  const grid = (
    <ShelfGrid
      books={view.visibleBooks}
      loading={loading}
      totalCount={view.scopeCount}
      query={query}
      resetKey={`${currentSourceId ?? 'all'}|${deferredQuery.trim().toLowerCase()}|${kind}|${sortKey}|${sortDir}|${shelfFormat}|${activeTag ?? ''}|${activeCollection ?? ''}|${String(formatFilter ?? '')}|${onlyFavorites ? '★' : ''}|${showArchived ? '▣' : ''}|${browsingDir === null ? '∅' : browsingDir}`}
      groupKeyOf={view.groupKeyOf}
      labelOf={view.labelOf}
      showSectionHeaders={shelfFormat === 'folder'}
      tagNamesOf={view.tagNamesOf}
      statsByGroupKey={view.statsByGroupKey}
      layout={shelfFormat}
      shelfCardScale={shelfCardScale}
      coverSizeMode={coverSizeMode}
      groupState={groupState}
      onToggleCollapse={onToggleCollapse}
      onToggleFull={onToggleFull}
      drillableKeys={view.drillableKeys}
      onDrill={onBrowsingDirChange}
      emptyTitle={emptyTitle}
      onOpen={onOpen}
      onMenu={onMenu}
      onClearQuery={() => onQueryChange('')}
      selectMode={selectMode}
      selectedIds={selectedIds}
      reorderable={sortKey === 'manual' && !selectMode}
      onReorder={onReorder}
      onLongPress={onLongPress}
      sortKey={sortKey}
      sortDir={sortDir}
      onSort={(next) => {
        if (next === sortKey) onSortDirChange(sortDir === 'asc' ? 'desc' : 'asc')
        else onSortChange(next)
      }}
    />
  )

  const sceneFallback =
    shelfFormat === 'exploded' ? (
      <ShelfExplodedView
        books={view.sceneBooks}
        query={deferredQuery}
        activeTag={activeTag}
        activeCollection={activeCollection}
        collections={view.collections}
        tagNamesOf={view.tagNamesOf}
        onOpen={(book) => onOpen(book)}
        onFocusChange={setExplodedFocus}
      />
    ) : (
      grid
    )

  return (
    <div
      ref={scrollerRef}
      data-testid="shelf-scroller"
      data-scrolling={scrollActive ? 'true' : 'false'}
      onWheel={onWheel}
      onScroll={onScroll}
      className={cn('lp-shelf-scroller min-h-0 flex-1 overflow-y-auto pt-4', narrow ? 'px-3 pb-8' : 'px-6 pb-12')}
    >
      {shelfFormat === 'folder' && browsingDir !== null && browsingStat !== null ? (
        <ShelfBreadcrumb
          sourceLabel={view.sourceLabel ?? t('shelf.title')}
          dir={browsingDir}
          stat={browsingStat}
          onNavigate={onBrowsingDirChange}
        />
      ) : null}

      {shelfFormat === 'folder' &&
      browsingDir === null &&
      deferredQuery.trim() === '' &&
      activeTag === null &&
      activeCollection === null &&
      kind === 'all' &&
      formatFilter === null &&
      !selectMode ? (
        <ContinueReadingRow books={view.continueBooks} tagNamesOf={view.tagNamesOf} onOpen={onOpen} onMenu={onMenu} />
      ) : null}

      {showFolderLayer ? (
        <SceneHost active={false} fallback={null}>
          <ShelfFolderCards
            folders={view.folderCards}
            layout={shelfFormat}
            shelfCardScale={shelfCardScale}
            showCover={folderCardCover}
            coverCandidatesOf={coverCandidatesOf}
            coverRerollSeed={coverRerollEpoch}
            onOpenDir={onBrowsingDirChange}
          />
        </SceneHost>
      ) : (
        <SceneHost
          active={sceneActive}
          focus={shelfFormat === 'exploded' ? explodedFocus : shelfFormat === 'coverflow' ? 0 : null}
          fallback={sceneFallback}
        >
          {grid}
        </SceneHost>
      )}
    </div>
  )
}




