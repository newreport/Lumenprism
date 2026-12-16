import { lazy, memo, Suspense, useEffect, useState } from 'react'
import type { BookItem, CoverSizeMode, ShelfFormat, ShelfSortKey } from '@reader/core'
import type { GroupViewState } from '@/lib/groupCollapse'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { useLayoutTier } from '@/lib/useLayoutTier'
import { ShelfGrid } from './ShelfGrid'
import type { ShelfPageGroup } from './shelfPaging'
import { SceneHost, supportsWebgl2, type ShelfSceneHealth } from './shelf-scene/SceneHost'
import { recordShelfSceneChunk } from './shelf-scene/shelfSceneTiming'
import { ShelfExplodedView } from './shelf-scene/ShelfExplodedView'
import { ContinueReadingRow } from '@/components/ContinueReadingRow'
import { ShelfBreadcrumb, ShelfFolderCards } from '@/components/ShelfFolderCards'
import type { KindFilter } from './shelfControls'
import type { LibraryView } from './libraryView'
import type { MenuState } from './LibraryOverlays'

const CoverFlowCanvas = lazy(() => {
  const startedAt = performance.now()
  return import('./shelf-scene/CoverFlowCanvas').then((module) => {
    recordShelfSceneChunk('coverflow', performance.now() - startedAt)
    return { default: module.CoverFlowCanvas }
  })
})
const ExplodedCanvas = lazy(() => {
  const startedAt = performance.now()
  return import('./shelf-scene/ExplodedCanvas').then((module) => {
    recordShelfSceneChunk('exploded', performance.now() - startedAt)
    return { default: module.ExplodedCanvas }
  })
})

function SceneWarmup(): JSX.Element {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex h-[min(62vh,560px)] min-h-[380px] w-full items-center justify-center rounded-card border-2 border-ink-900 bg-cream px-6 text-center shadow-hard"
    >
      <div>
        <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-ink-900 border-t-transparent" />
        <p className="text-body font-semibold text-ink-700">{t('shelf.scene.loading')}</p>
        <p className="mt-1 text-caption font-semibold text-ink-500">{t('shelf.scene.loading-hint')}</p>
      </div>
    </div>
  )
}

interface LibraryShelfSceneProps {
  scrollerRef: React.RefObject<HTMLDivElement>
  onWheel: (event: React.WheelEvent<HTMLDivElement>) => void
  onScroll: (event: React.UIEvent<HTMLDivElement>) => void
  narrow: boolean
  view: LibraryView
  /** 当前页只包含这些书（封面流 / 爆炸时是全量） */
  pageBooks: BookItem[]
  /** 目录分页后当前页的分组切片（第几片 / 共几片） */
  pageGroups: ShelfPageGroup[]
  page: number
  pageCount: number
  pageBookCount: number
  pageSize: 20 | 50 | 100
  paged: boolean
  onPageChange: (next: number) => void
  onPageSizeChange: (next: number) => void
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
export const LibraryShelfScene = memo(function LibraryShelfScene(
  props: LibraryShelfSceneProps
): JSX.Element {
  const {
    scrollerRef,
    onWheel,
    onScroll,
    narrow,
    view,
    pageBooks,
    pageGroups,
    page,
    pageCount,
    pageBookCount,
    pageSize,
    paged,
    onPageChange,
    onPageSizeChange,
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
  const route = useAppStore((state) => state.route)
  const shelfSceneQuality = useAppStore((state) => state.shelfSceneQuality)
  const setShelfFormat = useAppStore((state) => state.setShelfFormat)
  // 结构级档位：compact/medium 不加载 3D 封面流/爆炸画布，直接走 DOM 降级。
  const tier = useLayoutTier()
  const tierSceneReason =
    tier === 'compact' ? 'compact-viewport' : tier === 'medium' ? 'medium-viewport' : null
  const [coverFocus, setCoverFocus] = useState(0)
  const [explodedFocus, setExplodedFocus] = useState<string | null>(null)
  const [readyToken, setReadyToken] = useState('')
  const sceneVisible =
    route.name === 'library' &&
    route.scope.kind !== 'health' &&
    route.scope.kind !== 'sources' &&
    route.scope.kind !== 'network'
  const sceneActive = sceneVisible && (shelfFormat === 'coverflow' || shelfFormat === 'exploded')
  const sceneToken = `${shelfFormat}:${sceneVisible ? '1' : '0'}:${currentSourceId ?? ''}`
  const coverReady = readyToken === `coverflow:${sceneToken}`
  const explodedReady = readyToken === `exploded:${sceneToken}`
  const webgl = supportsWebgl2()

  useEffect(() => {
    setCoverFocus(0)
    setExplodedFocus(null)
  }, [
    currentSourceId,
    deferredQuery,
    activeTag,
    activeCollection,
    kind,
    formatFilter,
    onlyFavorites,
    showArchived,
    browsingDir
  ])

  useEffect(() => {
    setCoverFocus((current) =>
      Math.min(Math.max(0, current), Math.max(0, view.visibleBooks.length - 1))
    )
  }, [view.visibleBooks.length])

  const grid = (
    <ShelfGrid
      books={pageBooks}
      pageGroups={pageGroups}
      loading={loading}
      totalCount={view.scopeCount}
      query={query}
      page={page}
      pageCount={pageCount}
      pageBookCount={pageBookCount}
      total={view.visibleBooks.length}
      pageSize={pageSize}
      paged={paged}
      onPageChange={onPageChange}
      onPageSizeChange={onPageSizeChange}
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

  const explodedFallback = (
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
  )

  // compact/medium：3D 画布在小屏 / 触屏上开销与交互性价比都不成立，
  // 直接给 DOM 降级（封面流→网格；爆炸→ShelfExplodedView 树图），不显示预热 spinner，
  // 也不挂载 lazy 画布 chunk。SceneHost 会把 data-lp-shelf-scene 写成 fallback
  // 并带 compact-viewport / medium-viewport 原因。
  const sceneFallback = tierSceneReason
    ? shelfFormat === 'exploded'
      ? explodedFallback
      : grid
    : shelfFormat === 'exploded'
      ? webgl && !explodedReady
        ? <SceneWarmup />
        : explodedFallback
      : webgl && !coverReady
        ? <SceneWarmup />
        : grid

  const sceneRenderer = (health: ShelfSceneHealth): JSX.Element | null =>
    shelfFormat === 'coverflow' ? (
      <Suspense fallback={<SceneWarmup />}>
        <CoverFlowCanvas
          books={view.visibleBooks}
          focusIndex={coverFocus}
          quality={shelfSceneQuality}
          onFocusChange={setCoverFocus}
          onOpen={(book) => onOpen(book)}
          onMenu={onMenu}
          onExit={() => setShelfFormat('folder')}
          onReady={() => setReadyToken(`coverflow:${sceneToken}`)}
          onContextLost={health.onContextLost}
          onFrame={health.onFrame}
        />
      </Suspense>
    ) : shelfFormat === 'exploded' ? (
      <Suspense fallback={<SceneWarmup />}>
        <ExplodedCanvas
          books={view.sceneBooks}
          query={deferredQuery}
          activeTag={activeTag}
          activeCollection={activeCollection}
          collections={view.collections}
          tagNamesOf={view.tagNamesOf}
          onOpen={(book) => onOpen(book)}
          onMenu={onMenu}
          onFocusChange={setExplodedFocus}
          quality={shelfSceneQuality}
          onReady={() => setReadyToken(`exploded:${sceneToken}`)}
          onContextLost={health.onContextLost}
          onFrame={health.onFrame}
        />
      </Suspense>
    ) : null

  return (
    <div
      ref={scrollerRef}
      data-testid="shelf-scroller"
      data-lp-scroll="true"
      data-lp-shelf="true"
      data-lp-shelf-tier={tier}
      onWheel={onWheel}
      onScroll={onScroll}
      className={cn('lp-shelf-scroller min-h-0 flex-1 overflow-y-auto pt-4', narrow ? 'px-page pb-10' : 'px-page pb-12')}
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
          focus={shelfFormat === 'exploded' ? explodedFocus : shelfFormat === 'coverflow' ? coverFocus : null}
          ready={shelfFormat === 'exploded' ? explodedReady : coverReady}
          renderer={tierSceneReason ? null : sceneRenderer}
          fallback={sceneFallback}
          forcedReason={tierSceneReason}
        >
          {grid}
        </SceneHost>
      )}
    </div>
  )
})




