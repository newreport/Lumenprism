import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { BookItem, CoverSizeMode, ShelfFormat, ShelfSortKey } from '@reader/core'
import {
  isDegradedCardWidth
} from '@reader/core'
import { BookCard } from '@/components/BookCard'
import { FocusRing } from '@/ui'
import { ShelfListRow, ShelfListHeader } from '@/features/library/ShelfList'
import { ShelfVirtualGrid, VIRTUAL_THRESHOLD } from './ShelfVirtualGrid'
import { SpineShelf } from './ShelfSpine'
import { ChevronRightIcon, GripIcon, MinusIcon, PlusIcon, SearchIcon } from '@/components/icons'
import { cn } from '@/lib/cn'
import { coverGradient, formatBytes } from '@/lib/format'
import { coverSrcWithDisplay } from '@/lib/coverDisplay'
import {
  planSections,
  type GroupViewState,
  type SectionPlan
} from '@/lib/groupCollapse'
import { useMediaQuery } from '@/lib/useViewport'
import { useLayoutTier } from '@/lib/useLayoutTier'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import {
  EMPTY_KEY_SET,
  GRID_GAP_X,
  GRID_GAP_Y,
  LIST_COMPACT_QUERY,
  LIST_STYLE,
  libraryCardWidthPx,
  sectionize,
  shelfTierCardBoxWidth,
  shelfTierColumns,
  shelfTierGapX,
  shelfTierGapY
} from './shelfGridLayout'
import { SkeletonCard } from './ShelfSkeleton'
import { ShelfPager } from './ShelfPager'
import { FALLBACK_PLAN, SectionBlock } from './ShelfSectionBlock'
import type { ShelfPageGroup } from './shelfPaging'

/**
 * 列表行的收起断点（REQ-02.5）。
 *
 * 560px 是五列刚好放不下的位置：缩略图 28 + 间距 + 标题（最少要留 ~90 才能认出书名）
 * + 页数 58 + 大小 68 + 作者 96 ≈ 370，加上左右 padding 与侧栏，560 以下就开始挤压标题。
 * **不复用** `useNarrowViewport` 的 720px —— 那个管侧栏收折，语义不同。
 */
interface ShelfGridProps {
  books: BookItem[]
  /** 目录分页时当前页的分组切片（平铺 / 列表 / 书脊为空） */
  pageGroups: ShelfPageGroup[]
  loading: boolean
  totalCount: number
  query: string
  /** 类型筛选生效时的空态文案；不传走默认「这个源还没有内容」 */
  emptyTitle?: string
  page: number
  pageCount: number
  pageBookCount: number
  total: number
  pageSize: 20 | 50 | 100
  paged: boolean
  onPageChange(next: number): void
  onPageSizeChange(next: number): void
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
  pageGroups,
  loading,
  totalCount,
  query,
  emptyTitle,
  page,
  pageCount,
  pageBookCount,
  total,
  pageSize,
  paged,
  onPageChange,
  onPageSizeChange,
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
  const gridRef = useRef<HTMLDivElement | null>(null)
  const compactList = useMediaQuery(LIST_COMPACT_QUERY)
  // 结构级档位：compact/medium 走固定列数 + 容器查询；expanded 保持旧 auto-fill。
  const tier = useLayoutTier()
  const tierGapX = shelfTierGapX(tier)
  const tierGapY = shelfTierGapY(tier)
  /** 上层已经切好页；这里不再二次 slice，避免「全量数组进了网格」。 */
  const pageBooks = books
  const cardWidthPx = useMemo(() => libraryCardWidthPx(shelfCardScale), [shelfCardScale])

  /**
   * 网格实际可用宽度。
   *
   * `shelfGridStyle` 用的是 `minmax(卡宽, 1fr)`：窗口比整列宽时，每列会被拉宽，
   * 实际卡宽并不等于 `cardWidthPx`。固定卡片高度必须按**实际列宽**算，否则
   * 宽屏下封面框会变成「更宽但没更高」的变形比例。触控档也用它定列数
   * （列数真值在 JS 里，CSS 不再用 !important 覆盖 inline 轨道）。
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

  /**
   * 当前网格列数。
   *
   * expanded：与 CSS `repeat(auto-fill, minmax(cardWidthPx, 1fr))` 同口径；
   * compact/medium：按可用宽度落在 2–3 / 4–5（阈值见 shelfGridLayout.ts 的
   * SHELF_TIER_GRID，未测量时给该档窄列数）。
   */
  const tierColumns = tier === 'expanded' ? 0 : (shelfTierColumns(tier, gridContentWidth) ?? 2)

  const containerStyle = useMemo<React.CSSProperties>(() => {
    if (layout === 'list') return LIST_STYLE
    if (layout === 'spine') {
      return { display: 'flex', flexDirection: 'column', gap: '22px' }
    }
    if (tier === 'expanded') {
      // 桌面像素基线：列数、间距、minmax 全部维持原样。
      return {
        display: 'grid',
        gridTemplateColumns: `repeat(auto-fill, minmax(${cardWidthPx}px, 1fr))`,
        columnGap: `${GRID_GAP_X}px`,
        rowGap: `${GRID_GAP_Y}px`
      }
    }
    return {
      display: 'grid',
      gridTemplateColumns: `repeat(${tierColumns}, minmax(0, 1fr))`,
      columnGap: `${tierGapX}px`,
      rowGap: `${tierGapY}px`
    }
  }, [cardWidthPx, layout, tier, tierColumns, tierGapX, tierGapY])

  const gridColumns = useMemo(() => {
    if (layout !== 'flat' && layout !== 'folder') return 0
    if (tier !== 'expanded') return tierColumns
    if (gridContentWidth <= 0) return 0
    const gap = GRID_GAP_X
    return Math.max(1, Math.floor((gridContentWidth + gap) / (cardWidthPx + gap)))
  }, [cardWidthPx, gridContentWidth, layout, tier, tierColumns])

  const cardBoxWidthPx = useMemo(() => {
    if ((layout !== 'flat' && layout !== 'folder') || gridColumns <= 0) {
      return cardWidthPx
    }
    if (gridContentWidth <= 0) return cardWidthPx
    if (tier === 'expanded') {
      const gap = GRID_GAP_X
      return Math.max(1, (gridContentWidth - gap * (gridColumns - 1)) / gridColumns)
    }
    return shelfTierCardBoxWidth(gridContentWidth, gridColumns, tierGapX, cardWidthPx)
  }, [cardWidthPx, gridContentWidth, layout, gridColumns, tier, tierGapX])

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
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-card border-2 border-ink-900 bg-surface px-3 py-2 shadow-hard-sm"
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
          'lp-pressable ml-auto shrink-0 rounded-pill border-2 border-ink-900 bg-surface px-3 py-1 text-caption font-semibold transition-[transform,box-shadow] duration-hover hover:-translate-x-px hover:-translate-y-px hover:shadow-hard-sm',
          pausedHere
            ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
            : 'text-ink-500 hover:bg-paper-100 hover:text-ink-900'
        )}
      >
        {pausedHere ? t('scan.resume') : t('scan.pause')}
      </button>
    </div>
  ) : null

  /**
   * 平铺大库的「首屏后补封面」已随分页上移删除：
   * 一页最多 100 本，BookCard 自己的 IntersectionObserver 足够；
   * 再预读「下一页」会把尚未渲染的页也拉进解码队列。
   */

  /** 分页跳转时把书架滚回顶部，避免从第 1 页切到第 8 页还停在旧滚动位置。 */
  const goToPage = (next: number): void => {
    onPageChange(next)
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
   * 当前页每个分组切片的位置。目录分页器与 sectionize 都按上游顺序走，
   * 所以组键在同一页内唯一；这里只做键映射，不改任何分组顺序。
   */
  const sectionGroups = useMemo(() => {
    const byKey = new Map<string, ShelfPageGroup>()
    for (const group of pageGroups) byKey.set(group.key, group)
    return byKey
  }, [pageGroups])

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

  /** 每组本次渲染条数（折叠组 0 条，且不消费预算）。
   *  预算上限 = 每页设置：目录一页若含超大组，也只先铺一页的量，
   *  其余由组头的「显示全部」按需展开，不能把整组一次塞进 DOM。 */
  const plans = useMemo(
    () =>
      planSections(
        effectiveGroupState,
        allSections.map((section) => ({ key: section.key, size: section.books.length })),
        Math.min(pageBooks.length, pageSize)
      ),
    [allSections, effectiveGroupState, pageBooks.length, pageSize]
  )

  /**
   * 与 `allSections` 一一对齐的 plan 列表（引用稳定）。
   *
   * `SectionBlock` 现在是 `memo`：以前 `plans[index] ?? FALLBACK_PLAN(key)` 在
   * 不同步时会**每次渲染新建一个对象**，浅比较必然失败，memo 直接失效。
   * 这里把兜底也放进同一个 useMemo，`plans` 不变时整份数组引用不变。
   */
  const planList = useMemo(
    () => allSections.map((section, index) => plans[index] ?? FALLBACK_PLAN(section.key)),
    [allSections, plans]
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
    const cards = event.currentTarget.querySelectorAll<HTMLElement>('[data-book-id]')
    let index = -1
    for (let cursor = 0; cursor < cards.length; cursor += 1) {
      if (cards[cursor] === card) {
        index = cursor
        break
      }
    }
    if (index < 0) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      cards[Math.max(0, Math.min(cards.length - 1, index + (event.key === 'ArrowRight' ? 1 : -1)))]?.focus()
      return
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const down = event.key === 'ArrowDown'
      /*
       * 必须用 getBoundingClientRect 而不是 offsetTop：虚拟网格的行是
       * `position: absolute` + `transform` 定位的，卡片的 offsetParent 是所在行，
       * 于是每一行的 offsetTop 都一样，上下键在 >300 本的库里直接失效。
       *
       * 但也**只量目标行**，不量全表：卡片在 DOM 里的顺序就是视觉顺序（行自上而下），
       * 从当前卡往前 / 往后扫到第一张 top 越过当前行的卡，就到了相邻行的边界；
       * 再顺着这个边界把同一行的卡收齐，取离当前列最近的那张。
       * 量测次数从「整页 N 张」降到「当前行剩余 + 目标行」，按住方向键连滚时
       * 不再每键 N 次强制布局。
       */
      const box = card.getBoundingClientRect()
      let edge = -1
      let targetTop = 0
      if (down) {
        for (let cursor = index + 1; cursor < cards.length; cursor += 1) {
          const item = cards[cursor]
          if (item === undefined) break
          const top = item.getBoundingClientRect().top
          if (top - box.top >= 4) {
            edge = cursor
            targetTop = top
            break
          }
        }
      } else {
        for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
          const item = cards[cursor]
          if (item === undefined) break
          const top = item.getBoundingClientRect().top
          if (box.top - top >= 4) {
            edge = cursor
            targetTop = top
            break
          }
        }
      }
      // 已经是第一行 / 最后一行：保持原焦点，不越界。
      if (edge < 0) return
      let nearest: HTMLElement | null = null
      let nearestLeft = 0
      const step = down ? 1 : -1
      for (let cursor = edge; cursor >= 0 && cursor < cards.length; cursor += step) {
        const item = cards[cursor]
        if (item === undefined) break
        const rect = item.getBoundingClientRect()
        if (Math.abs(rect.top - targetTop) >= 4) break
        if (nearest === null || Math.abs(rect.left - box.left) < Math.abs(nearestLeft - box.left)) {
          nearest = item
          nearestLeft = rect.left
        }
      }
      nearest?.focus()
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      card.click()
    }
  }

  const isBookGrid = layout === 'flat' || layout === 'folder'

  return (
    <div
      ref={gridRef}
      style={containerStyle}
      onKeyDown={handleShelfKeyDown}
      data-shelf-keyboard="true"
      data-testid="shelf-grid"
      data-lp-shelf-tier={tier}
      data-lp-shelf-columns={isBookGrid && gridColumns > 0 ? String(gridColumns) : undefined}
      className={isBookGrid ? 'lp-shelf-grid' : layout === 'list' ? 'lp-shelf-list' : undefined}
    >
      {layout === 'list' && onSort ? (
        <ShelfListHeader sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
      ) : null}
      {scanStrip}
      {allSections.map((section, index) => {
        // 目录视图：用「来源口径」的统计（含未识别、含子树，不受筛选影响）。
        // 其它视图没有这个 map，退回 groupTotals（= 当前筛选后的本组书数）。
        const stat = statsByGroupKey?.get(section.key)
        const totals = groupTotals.get(section.key)
        const group = sectionGroups.get(section.key)
        return (
          <SectionBlock
            key={section.key === '' ? '__root__' : section.key}
            section={section}
            plan={planList[index] ?? FALLBACK_PLAN(section.key)}
            total={stat?.count ?? totals?.count ?? section.books.length}
            part={group?.part}
            parts={group?.parts}
            bytes={stat?.bytes ?? totals?.bytes ?? 0}
            showHeader={showSectionHeaders}
            layout={layout}
            coverSizeMode={coverSizeMode}
            cardWidthPx={cardWidthPx}
            cardBoxWidthPx={cardBoxWidthPx}
            gridColumns={gridColumns}
            gridGapX={tier === 'expanded' ? GRID_GAP_X : tierGapX}
            gridGapY={tier === 'expanded' ? GRID_GAP_Y : tierGapY}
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
      {paged && total > 0 ? (
        <ShelfPager
          page={page}
          pageCount={pageCount}
          pageBookCount={pageBookCount}
          total={total}
          pageSize={pageSize}
          onChange={goToPage}
          onPageSizeChange={onPageSizeChange}
        />
      ) : null}
    </div>
  )
}
