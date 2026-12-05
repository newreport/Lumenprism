import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { BookItem, CoverSizeMode, ShelfFormat, ShelfSortKey } from '@reader/core'
import {
  isDegradedCardWidth
} from '@reader/core'
import { BookCard } from '@/components/BookCard'
import { FocusRing } from '@/ui'
import { ShelfListRow, ShelfListHeader } from '@/features/library/ShelfList'
import { ShelfVirtualGrid, VIRTUAL_THRESHOLD } from './ShelfVirtualGrid'
import { CoverFlowShelf } from './ShelfCoverFlow'
import { SpineShelf } from './ShelfSpine'
import { ChevronRightIcon, GripIcon, MinusIcon, PlusIcon, SearchIcon } from '@/components/icons'
import { cn } from '@/lib/cn'
import { coverGradient, formatBytes } from '@/lib/format'
import { coverSrcWithDisplay } from '@/lib/coverDisplay'
import { ensureBookCover } from '@/lib/coverQueue'
import {
  planSections,
  type GroupViewState,
  type SectionPlan
} from '@/lib/groupCollapse'
import { useMediaQuery } from '@/lib/useViewport'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { EMPTY_KEY_SET, GRID_GAP_X, GRID_GAP_Y, LIST_COMPACT_QUERY, LIST_STYLE, PAGE_SIZE, libraryCardWidthPx, sectionize, findScrollParent } from './shelfGridLayout'
import { SkeletonCard } from './ShelfSkeleton'
import { ShelfPager } from './ShelfPager'
import { FALLBACK_PLAN, SectionBlock } from './ShelfSectionBlock'

/**
 * 列表行的收起断点（REQ-02.5）。
 *
 * 560px 是五列刚好放不下的位置：缩略图 28 + 间距 + 标题（最少要留 ~90 才能认出书名）
 * + 页数 58 + 大小 68 + 作者 96 ≈ 370，加上左右 padding 与侧栏，560 以下就开始挤压标题。
 * **不复用** `useNarrowViewport` 的 720px —— 那个管侧栏收折，语义不同。
 */
interface ShelfGridProps {
  books: BookItem[]
  loading: boolean
  totalCount: number
  query: string
  /** 类型筛选生效时的空态文案；不传走默认「这个源还没有内容」 */
  emptyTitle?: string
  /** 源 / 搜索 / 筛选 / 排序任一变化时重置分批游标 */
  resetKey: string
  groupKeyOf(book: BookItem): string
  labelOf(key: string): string
  showSectionHeaders?: boolean
  tagNamesOf(book: BookItem): string[]
  statsByGroupKey?: Map<string, { count: number; bytes: number }>
  layout?: ShelfFormat
  shelfCardScale?: number
  coverSizeMode?: CoverSizeMode
  groupState?: GroupViewState
  onToggleCollapse?(groupKey: string): void
  onToggleFull?(groupKey: string): void
  drillableKeys?: ReadonlySet<string>
  onDrill?(groupKey: string): void
  onOpen(book: BookItem): void
  onMenu(book: BookItem, x: number, y: number): void
  onClearQuery(): void
  selectMode?: boolean
  selectedIds?: ReadonlySet<string>
  reorderable?: boolean
  onReorder?(draggedId: string, targetId: string): void
  sortKey?: ShelfSortKey
  sortDir?: 'asc' | 'desc'
  onSort?(key: ShelfSortKey): void
  /** 长按 500ms 进入多选 */
  onLongPress?(book: BookItem): void
}
export function ShelfGrid({
  books,
  loading,
  totalCount,
  query,
  emptyTitle,
  resetKey,
  groupKeyOf,
  labelOf,
  showSectionHeaders = true,
  tagNamesOf,
  statsByGroupKey,
  layout = 'folder',
  shelfCardScale = 100,
  coverSizeMode = 'uniform',
  groupState,
  onToggleCollapse,
  onToggleFull,
  drillableKeys,
  onDrill,
  onOpen,
  onMenu,
  onClearQuery,
  selectMode = false,
  selectedIds,
  reorderable = false,
  onReorder,
  sortKey = 'added',
  sortDir = 'asc',
  onSort,
  onLongPress = () => undefined
}: ShelfGridProps): JSX.Element {
  const [page, setPage] = useState(0)
  const gridRef = useRef<HTMLDivElement | null>(null)
  const scrollerRef = useRef<HTMLElement | null>(null)
  const compactList = useMediaQuery(LIST_COMPACT_QUERY)
  const pageCount = Math.max(1, Math.ceil(books.length / PAGE_SIZE))
  const pageStart = page * PAGE_SIZE
  const pageBooks = useMemo(
    () => books.slice(pageStart, pageStart + PAGE_SIZE),
    [books, pageStart]
  )
  const cardWidthPx = useMemo(() => libraryCardWidthPx(shelfCardScale), [shelfCardScale])
  const containerStyle = useMemo(
    () =>
      layout === 'list'
        ? LIST_STYLE
        : layout === 'coverflow' || layout === 'spine'
          ? ({ display: 'flex', flexDirection: 'column', gap: '22px' } as React.CSSProperties)
          : ({
              display: 'grid',
              gridTemplateColumns: `repeat(auto-fill, minmax(${cardWidthPx}px, 1fr))`,
              columnGap: `${GRID_GAP_X}px`,
              rowGap: `${GRID_GAP_Y}px`
            } as React.CSSProperties),
    [cardWidthPx, layout]
  )

  /**
   * 网格实际列宽。
   *
   * `shelfGridStyle` 用的是 `minmax(卡宽, 1fr)`：窗口比整列宽时，每列会被拉宽，
   * 实际卡宽并不等于 `cardWidthPx`。固定卡片高度必须按**实际列宽**算，否则
   * 宽屏下封面框会变成「更宽但没更高」的变形比例。
   */
  const [gridContentWidth, setGridContentWidth] = useState(0)
  useLayoutEffect(() => {
    if (layout !== 'flat' && layout !== 'folder') {
      setGridContentWidth(0)
      return
    }
    const node = gridRef.current
    if (node === null) return
    const measure = (width: number): void => {
      setGridContentWidth((previous) => (Math.abs(previous - width) < 0.5 ? previous : width))
    }
    measure(node.getBoundingClientRect().width)
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry !== undefined) measure(entry.contentRect.width)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [layout])

  const cardBoxWidthPx = useMemo(() => {
    if ((layout !== 'flat' && layout !== 'folder') || gridContentWidth <= 0) return cardWidthPx
    const gap = GRID_GAP_X
    const columns = Math.max(
      1,
      Math.floor((gridContentWidth + gap) / (cardWidthPx + gap))
    )
    return Math.max(1, (gridContentWidth - gap * (columns - 1)) / columns)
  }, [cardWidthPx, gridContentWidth, layout])

  /**
   * 当前挂载源的扫描进度（第二轮需求）。
   *
   * 扫描跑在主进程后台：书房这边只读 store 的 `scanBySource`，
   * 用来在「目录还看不到书」的空态里写清楚「正在扫描 · 第 N 本」，
   * 并提供暂停 —— 暂停后已落库的书可以直接看，不必等 100GB 扫完。
   */
  const currentSourceId = useAppStore((state) => state.currentSourceId)
  const scanBySource = useAppStore((state) => state.scanBySource)
  const pausedSources = useAppStore((state) => state.pausedSources)
  const pauseScan = useAppStore((state) => state.pauseScan)
  const resumeScan = useAppStore((state) => state.resumeScan)
  const hereScan = currentSourceId ? scanBySource[currentSourceId] : undefined
  const scanningHere =
    hereScan !== undefined && hereScan.phase !== 'done' && hereScan.phase !== 'failed'
  const pausedHere = currentSourceId ? pausedSources.includes(currentSourceId) : false
  const scanScanned = hereScan?.scanned ?? 0
  const scanTotal = hereScan?.total ?? 0
  const scanStrip = scanningHere ? (
    <div
      data-testid="shelf-scan-strip"
      data-paused={pausedHere ? 'true' : 'false'}
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-ink-100 bg-paper-50/80 px-3 py-2"
      style={layout === 'list' ? { width: '100%' } : { gridColumn: '1 / -1' }}
    >
      <span
        className={cn(
          'text-footnote font-medium tabular-nums',
          pausedHere ? 'text-amber-600' : 'text-accent'
        )}
      >
        {pausedHere
          ? t('shelf.scan.paused-hint')
          : scanTotal > 0
            ? t('shelf.scan.progress', { scanScanned: scanScanned, scanTotal: scanTotal, scanScanned2: scanScanned })
            : t('shelf.scan.reading')}
      </span>
      {hereScan?.currentPath ? (
        <span
          className="min-w-0 flex-1 truncate text-caption text-ink-300"
          title={hereScan.currentPath}
        >
          {hereScan.currentPath}
        </span>
      ) : null}
      <button
        type="button"
        onClick={() => void (pausedHere ? resumeScan(currentSourceId!) : pauseScan(currentSourceId!))}
        className={cn(
          'ml-auto shrink-0 rounded-full px-2.5 py-1 text-caption transition-colors',
          pausedHere
            ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
            : 'text-ink-500 hover:bg-paper-100 hover:text-ink-900'
        )}
      >
        {pausedHere ? t('scan.resume') : t('scan.pause')}
      </button>
    </div>
  ) : null

  // 筛选 / 搜索 / 排序 / 切换源：回到第一页。
  // 折叠状态（groupCollapse / groupFull）**刻意不在 resetKey 里**
  // —— REQ-04.8 要求折叠前后搜索词、筛选、排序都不变，也不该把滚动位置弹回顶部。
  useEffect(() => {
    setPage(0)
  }, [resetKey])

  useEffect(() => {
    setPage((value) => Math.min(value, pageCount - 1))
  }, [pageCount])

  /**
   * 平铺大库的「首屏后补封面」。
   *
   * 首屏只渲染 48 本（PAGE_SIZE）。以前这里把剩下几千本全部串行预热，
   * 4200 本的库会持续解压 zip / 解码图片，用户感知就是「一直卡卡的」。
   * 现在只预热紧跟首屏的两打（24 本），再往后的封面交给 BookCard 自己的
   * IntersectionObserver，滚到附近才抽，避免后台无意义地跑几个小时。
   */
  useEffect(() => {
    if (showSectionHeaders) return
    const remaining = books.slice(pageStart + PAGE_SIZE, pageStart + PAGE_SIZE + 24)
    if (remaining.length === 0) return
    let cancelled = false
    let cursor = 0
    const schedule =
      typeof window.requestIdleCallback === 'function'
        ? (callback: () => void): number =>
            window.requestIdleCallback(callback, { timeout: 1800 })
        : (callback: () => void): number => window.setTimeout(callback, 80)
    const cancel =
      typeof window.cancelIdleCallback === 'function'
        ? (handle: number): void => window.cancelIdleCallback(handle)
        : (handle: number): void => window.clearTimeout(handle)
    let handle = 0
    const pump = (): void => {
      if (cancelled || cursor >= remaining.length) return
      const book = remaining[cursor]
      cursor += 1
      if (book === undefined) return
      void window.reader.covers
        .ensure(book.id)
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) handle = schedule(pump)
        })
    }
    handle = schedule(pump)
    return () => {
      cancelled = true
      cancel(handle)
    }
  }, [books, showSectionHeaders, resetKey])

  /** 分页跳转时把书架滚回顶部，避免从第 1 页切到第 8 页还停在旧滚动位置。 */
  const goToPage = (next: number): void => {
    const target = Math.min(Math.max(0, next), pageCount - 1)
    if (target === page) return
    setPage(target)
    window.requestAnimationFrame(() => {
      const node = gridRef.current
      let scroller = scrollerRef.current
      if (!scroller || !scroller.isConnected) {
        scroller = findScrollParent(node)
        scrollerRef.current = scroller
      }
      scroller?.scrollTo({ top: 0, behavior: 'auto' })
    })
  }

  /**
   * 每个分组的真实总数与总字节（REQ-03.2 / REQ-03.8）。
   *
   * 必须按全量 `books` 统计：分批渲染只铺了前 N 本，
   * 用 `section.books.length` 会把「584 本的组」写成「120 本」。
   *
   * 而 `books` 就是上层传进来的 `visibleBooks`，所以这里的数量与字节
   * **天然随类型/标签/关键词筛选一起变** —— 这正是 REQ-03.8 对标签 / 合集
   * 视图的要求（「切只看漫画后组标题的数量与大小同步变化」）。
   * 目录视图不走这里：它传 `statsByGroupKey`（来源口径，刻意不随筛选变）。
   */
  const groupTotals = useMemo(() => {
    const totals = new Map<string, { count: number; bytes: number }>()
    for (const book of books) {
      const key = groupKeyOf(book)
      const size = Number.isFinite(book.sizeBytes) ? book.sizeBytes : 0
      const entry = totals.get(key)
      if (entry === undefined) {
        totals.set(key, { count: 1, bytes: size })
      } else {
        entry.count += 1
        entry.bytes += size
      }
    }
    return totals
  }, [books, groupKeyOf])

  /**
   * 全量分组（不做任何裁剪）。
   *
   * 必须先按全量切段、再分配预算：若沿用「先 slice(0, limit) 再切段」，
   * 「折叠的组不占预算」（REQ-04.6）就没法实现了 —— 预算在切片那一刻已经花掉了。
   */
  const allSections = useMemo(
    () => sectionize(pageBooks, groupKeyOf, labelOf),
    [pageBooks, groupKeyOf, labelOf]
  )

  /**
   * 折叠状态：没有组标题（平铺视图）时强制「全展开」。
   *
   * 否则单组折叠记忆会把唯一那一段折叠起来：屏幕上只剩空白，
   * 而且没有任何可点的组标题，用户只能靠再切一次视图自救。
   */
  const effectiveGroupState = useMemo<GroupViewState>(() => {
    if (groupState !== undefined && showSectionHeaders) return groupState
    return {
      groupCollapse: {},
      groupFull: EMPTY_KEY_SET,
      viewMode: groupState?.viewMode ?? 'flat'
    }
  }, [groupState, showSectionHeaders])

  /** 每组本次渲染条数（折叠组 0 条，且不消费预算） */
  const plans = useMemo(
    () =>
      planSections(
        effectiveGroupState,
        allSections.map((section) => ({ key: section.key, size: section.books.length })),
        pageBooks.length
      ),
    [allSections, effectiveGroupState, pageBooks.length]
  )

  if (loading) {
    return (
      <div style={containerStyle}>
        {Array.from({ length: 6 }, (_, index) => (
          <SkeletonCard key={index} index={index} />
        ))}
      </div>
    )
  }

  if (books.length === 0) {
    if (query) {
      return (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-paper-200/70 text-ink-400">
            <SearchIcon size={18} />
          </span>
          <p className="mt-3 text-body font-semibold text-ink-700">{t('shelf.empty.search', { query: query })}</p>
          <button
            type="button"
            onClick={onClearQuery}
            className="mt-1.5 text-footnote text-accent transition-opacity hover:opacity-70"
          >
            {t('shelf.search.clear-filters')}</button>
        </div>
      )
    }
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        {scanStrip ? <div className="mb-4 w-full max-w-xl text-left">{scanStrip}</div> : null}
        <p className="text-body font-semibold text-ink-700">
          {emptyTitle ??
            (scanningHere
              ? pausedHere
                ? t('scan.phase.paused')
                : t('shelf.scan.scanning-source')
              : totalCount > 0
                ? t('shelf.scan.no-books-yet')
                : t('shelf.scan.empty-source'))}
        </p>
        <p className="mt-1 text-footnote text-ink-400">
          {scanningHere
            ? scanTotal > 0
              ? t('shelf.scan.progress-desc', { scanScanned: scanScanned, scanTotal: scanTotal, scanScanned2: scanScanned })
              : t('shelf.scan.slow-hint')
            : emptyTitle
              ? t('shelf.scan.try-other-kind')
              : t('shelf.scan.try-rescan')}
        </p>
      </div>
    )
  }

  const handleShelfKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    const card = target.closest<HTMLElement>('[data-book-id]')
    if (!card) return
    const cards = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[data-book-id]')
    )
    const index = cards.indexOf(card)
    if (index < 0) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      cards[Math.max(0, Math.min(cards.length - 1, index + (event.key === 'ArrowRight' ? 1 : -1)))]?.focus()
      return
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const sameRow = (item: HTMLElement): boolean => Math.abs(item.offsetTop - card.offsetTop) < 4
      const rows = cards.filter((item) => !sameRow(item))
      const targetTop =
        event.key === 'ArrowDown'
          ? Math.min(...rows.filter((item) => item.offsetTop > card.offsetTop).map((item) => item.offsetTop))
          : Math.max(...rows.filter((item) => item.offsetTop < card.offsetTop).map((item) => item.offsetTop))
      if (!Number.isFinite(targetTop)) return
      const candidates = rows.filter((item) => Math.abs(item.offsetTop - targetTop) < 4)
      const nearest = candidates.reduce<HTMLElement | null>((best, item) => {
        if (best === null) return item
        return Math.abs(item.offsetLeft - card.offsetLeft) < Math.abs(best.offsetLeft - card.offsetLeft)
          ? item
          : best
      }, null)
      nearest?.focus()
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      card.click()
    }
  }

  return (
    <div ref={gridRef} style={containerStyle} onKeyDown={handleShelfKeyDown} data-shelf-keyboard="true" data-testid="shelf-grid">
      {layout === 'list' && onSort ? (
        <ShelfListHeader sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
      ) : null}
      {scanStrip}
      {allSections.map((section, index) => {
        // 目录视图：用「来源口径」的统计（含未识别、含子树，不受筛选影响）。
        // 其它视图没有这个 map，退回 groupTotals（= 当前筛选后的本组书数）。
        const stat = statsByGroupKey?.get(section.key)
        const totals = groupTotals.get(section.key)
        return (
          <SectionBlock
            key={section.key === '' ? '__root__' : section.key}
            section={section}
            plan={plans[index] ?? FALLBACK_PLAN(section.key)}
            total={stat?.count ?? totals?.count ?? section.books.length}
            bytes={stat?.bytes ?? totals?.bytes ?? 0}
            showHeader={showSectionHeaders}
            layout={layout}
            coverSizeMode={coverSizeMode}
            cardWidthPx={cardWidthPx}
            cardBoxWidthPx={cardBoxWidthPx}
            compactList={compactList}
            canDrill={onDrill !== undefined && drillableKeys?.has(section.key) === true}
            onDrill={onDrill}
            onToggleCollapse={onToggleCollapse}
            onToggleFull={onToggleFull}
            tagNamesOf={tagNamesOf}
            onOpen={onOpen}
            onMenu={onMenu}
            selectMode={selectMode}
            selectedIds={selectedIds}
            reorderable={reorderable}
            onReorder={onReorder}
            onLongPress={onLongPress}
          />
        )
      })}
      <ShelfPager page={page} pageCount={pageCount} onChange={goToPage} />
    </div>
  )
}
