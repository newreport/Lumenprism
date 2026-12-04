import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { BookItem, CoverSizeMode, DirectoryLayout, ShelfViewMode } from '@reader/core'
import {
  isDegradedCardWidth,
  shelfCardWidthPx,
  shelfGridGapPx,
  shelfGridStyle
} from '@reader/core'
import { BookCard } from './BookCard'
import { ShelfListRow } from './ShelfList'
import { ChevronRightIcon, GripIcon, MinusIcon, PlusIcon, SearchIcon } from './icons'
import { cn } from '@/lib/cn'
import { coverGradient, formatBytes } from '@/lib/format'
import { coverSrcWithDisplay } from '@/lib/coverDisplay'
import { ensureBookCover } from '@/lib/coverQueue'
import {
  planSections,
  type GroupViewState,
  type SectionPlan
} from '@/lib/groupCollapse'
import { useMediaQuery, useNarrowViewport } from '@/lib/useViewport'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'

/**
 * 列表行的收起断点（REQ-02.5）。
 *
 * 560px 是五列刚好放不下的位置：缩略图 28 + 间距 + 标题（最少要留 ~90 才能认出书名）
 * + 页数 58 + 大小 68 + 作者 96 ≈ 370，加上左右 padding 与侧栏，560 以下就开始挤压标题。
 * **不复用** `useNarrowViewport` 的 720px —— 那个管侧栏收折，语义不同。
 */
const LIST_COMPACT_QUERY = '(max-width: 559px)'

const EMPTY_KEY_SET: ReadonlySet<string> = new Set<string>()

/**
 * 组内条目的标记容器样式。
 *
 * `display: contents` 让容器自身不生成盒子：卡片依旧是网格项 / flex 项，
 * 排布与不包容器时逐像素一致，但选择器可以按组定位（见 `data-section`）。
 */
const SECTION_STYLE: React.CSSProperties = { display: 'contents' }

/**
 * 书架网格卡片的固定外框高度。
 *
 * `content-visibility: auto` 要跳过屏外绘制，就必须让**外层**先知道卡片有多高：
 * 如果高度靠封面 + 标题/标签等内容撑开，屏外卡片只拿到 `contain-intrinsic-size`
 * 的估算值，估算和实际一差，滚动条长度就会跳。
 *
 * 算式拆成两段：
 *  - 封面高 = (卡宽 - 左右 padding) / 封面宽高比；
 *  - 信息区按 BookCard 实际会渲染的行数累加（字号 / margin 与 Tailwind 类一致）。
 *
 * 这里只服务网格视图；封面流（coverOnly）和列表仍走各自的内容自适应。
 */
function shelfCardBoxSize(
  book: BookItem,
  cardWidth: number,
  coverSizeMode: CoverSizeMode,
  tagNames: string[],
  degraded: boolean
): { width: number; coverHeight: number; height: number } {
  const width = Math.max(1, cardWidth)
  const innerWidth = Math.max(1, width - 16) // BookCard 根节点 p-2
  const aspect =
    coverSizeMode === 'firstPage' && book.coverAspect != null && book.coverAspect > 0
      ? book.coverAspect
      : 2 / 3
  const coverHeight = Math.ceil(innerWidth / aspect)

  if (degraded) {
    // 只剩一行书名首字：root 上下 padding 16 + 信息区 pt-2/pb-0.5 + 一行 leading-tight
    return { width, coverHeight, height: Math.ceil(coverHeight + 16 + 8 + 14 + 2 + 2) }
  }

  /*
   * 信息区基线：root 上下 padding 16 + pt-2 8 + 标题两行 36 + 类型/页数行 mt-1 + 11
   * + pb-0.5 2 + 2px 字体行高缓冲。
   */
  let info = 16 + 8 + 36 + 4 + 11 + 2 + 2
  if (book.author !== null || (book.progress?.permille ?? 0) > 0) info += 4 + 10.5
  if (book.rating != null || book.readingStatus !== undefined) info += 4 + 10
  if (tagNames.length > 0) info += 6 + 16

  return { width, coverHeight, height: Math.ceil(coverHeight + info) }
}


interface ShelfGridProps {
  books: BookItem[]
  loading: boolean
  totalCount: number
  query: string
  /** 类型筛选生效时的空态文案；不传走默认「这个源还没有内容」 */
  emptyTitle?: string
  /** 源 / 搜索 / 筛选 / 排序任一变化时重置分批游标 */
  resetKey: string
  /**
   * 分组键：由上层按当前视图模式决定（原始目录 / 标签 / 合集 / 不分组）。
   * 同一个键的书会聚成一段，段标题用 labelOf 解析。
   */
  groupKeyOf(book: BookItem): string
  /** 分组键 → 展示标题 */
  labelOf(key: string): string
  /**
   * 是否显示组标题。
   * 「全部平铺」模式下整架书是一个段，标题「全部」纯属噪音 —— 隐藏它。
   * 同时它也决定**折叠是否生效**：没有组标题就没有折叠按钮，若还让折叠生效，
   * 用户会看到一片空白且无处可点。
   */
  showSectionHeaders?: boolean
  /** 标签的可读名，用于卡片上的标签角标 */
  tagNamesOf(book: BookItem): string[]
  /**
   * ★目录口径统计（来自 `sourceBooks`，**不受类型/标签/关键词筛选影响**）。
   * 只有目录视图会传；不传时回退到基于 `books` 的 `groupTotals`
   * —— 标签/合集视图的「分组标题随筛选变化」（REQ-03.8）行为完全不变。
   *
   * 键是完整目录路径（第二层分组键），值是含整棵子树的统计。
   */
  statsByGroupKey?: Map<string, { count: number; bytes: number }>
  /** 呈现方式：网格 / 列表（REQ-02.6 要求两种布局共用同一套分批游标） */
  layout?: DirectoryLayout
  /**
   * 书架卡片大小（REQ-17，百分比 50–200）。
   *
   * 网格的卡宽与间距都按它换算 —— 基准宽度在 core（`SHELF_CARD_BASE_PX` /
   * `SHELF_CARD_NARROW_BASE_PX`），换算也在 core（`shelfGridStyle`），
   * 这里只负责挑「宽屏还是窄屏」那套基准。
   */
  shelfCardScale?: number
  /** 封面尺寸模式（REQ-18）：uniform / firstPage */
  coverSizeMode?: CoverSizeMode
  /** 折叠三层状态（缺省 = 全展开、无记忆） */
  groupState?: GroupViewState
  /** 点组标题：折叠 / 展开 */
  onToggleCollapse?(groupKey: string): void
  /** 点 ⊞ / ⊟：强制全开 / 取消强制全开 */
  onToggleFull?(groupKey: string): void
  /**
   * 可以「再往下钻一层」的分组键集合（REQ-02.4 的第 3 级）。
   *
   * 由上层算：只有**真的还有子目录**、且不等于当前所在目录的键才在里面。
   * 不传 = 不渲染 `›` 按钮（标签 / 合集视图没有"目录"可进）。
   */
  drillableKeys?: ReadonlySet<string>
  /** 点 `›`：进入该组对应的目录 */
  onDrill?(groupKey: string): void
  onOpen(book: BookItem): void
  onMenu(book: BookItem, x: number, y: number): void
  onClearQuery(): void
  /** 批量选择模式：卡片 / 列表行单击只切换选中 */
  selectMode?: boolean
  selectedIds?: ReadonlySet<string>
  /** B9：手动排序模式下开启拖拽手柄 */
  reorderable?: boolean
  /** B9：把 draggedId 放到 targetId 之前 */
  onReorder?(draggedId: string, targetId: string): void
}

/**
 * 按「宽屏 / 窄屏 × 书架卡片大小」算出网格样式（REQ-17）。
 *
 * 基准宽度与间距全部住在 core（`SHELF_CARD_BASE_PX` 等四个常量），
 * 换算也在 core（`shelfGridStyle`），这里只挑基准、不写算式。
 *
 * 为什么要动态：滑轮拖的是**百分比**，而「百分比 × 基准宽度」才是像素。
 * 把算式写死在这里的话，窄屏那一档迟早会漏掉（两处各写一遍 = 迟早改岔）。
 *
 * @param narrow 是否窄屏
 * @param scale  书架卡片大小（百分比）
 */
function gridStyleFor(narrow: boolean, scale: number): React.CSSProperties {
  return {
    display: 'grid',
    ...shelfGridStyle(scale, narrow, 'book')
  }
}

/**
 * 列表布局：纵向排列。
 *
 * 用 flex 而不是 grid 单列：行高由内容决定（标题一行、无封面），
 * grid 的隐式行轨道会把空行也撑出等高间距。
 */
const LIST_STYLE: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px'
}

const PAGE_SIZE = 48

interface ShelfSection {
  key: string
  title: string
  books: BookItem[]
}

/**
 * visible（已排好序的书）按分组键切段。
 *
 * 分组键的顺序由上游排好序决定（比较函数里先比 groupKey），
 * 这里只负责识别边界 —— 不再自己排序，避免两处排序规则打架。
 */
function sectionize(visible: BookItem[], groupKeyOf: (book: BookItem) => string, labelOf: (key: string) => string): ShelfSection[] {
  const sections: ShelfSection[] = []
  const indexBySection = new Map<string, number>()
  for (const book of visible) {
    const key = groupKeyOf(book)
    let index = indexBySection.get(key)
    if (index === undefined) {
      index = sections.length
      indexBySection.set(key, index)
      sections.push({ key, title: labelOf(key), books: [] })
    }
    sections[index]?.books.push(book)
  }
  return sections
}

/** 找到最近的可滚动祖先：书架的滚动容器在 App 里，卡片组件拿不到它的 ref */
function findScrollParent(start: HTMLElement | null): HTMLElement | null {
  let node = start?.parentElement ?? null
  while (node) {
    const style = window.getComputedStyle(node)
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) {
      return node
    }
    node = node.parentElement
  }
  return null
}

function SkeletonCard({ index }: { index: number }): JSX.Element {
  return (
    <div
      className="rounded-xl2 border border-ink-900/[0.03] bg-surface p-2 shadow-card"
      style={{ animationDelay: `${index * 90}ms` }}
    >
      <div className="aspect-[2/3] animate-pulse rounded-[14px] bg-paper-200/80" />
      <div className="px-0.5 pb-0.5 pt-2.5">
        <div className="h-3 w-4/5 animate-pulse rounded-full bg-paper-200" />
        <div className="mt-2 h-2 w-2/5 animate-pulse rounded-full bg-paper-200/70" />
      </div>
    </div>
  )
}

/** 分页条：大库不再靠无限滚动“看不见底”，页码直接可点、可前后跳。 */
function ShelfPager({
  page,
  pageCount,
  onChange
}: {
  page: number
  pageCount: number
  onChange(next: number): void
}): JSX.Element | null {
  if (pageCount <= 1) return null
  const pages: Array<number | 'gap'> = []
  for (let index = 0; index < pageCount; index += 1) {
    const near = Math.abs(index - page) <= 1
    if (index === 0 || index === pageCount - 1 || near) pages.push(index)
    else if (pages[pages.length - 1] !== 'gap') pages.push('gap')
  }
  return (
    <nav
      data-testid="shelf-pager"
      data-page={page}
      data-pages={pageCount}
      aria-label={t('shelf.pager.aria')}
      className="col-span-full mt-6 flex w-full flex-wrap items-center justify-center gap-1.5 border-t border-ink-100/70 pt-4"
    >
      <button
        type="button"
        data-testid="shelf-page-prev"
        disabled={page <= 0}
        onClick={() => onChange(page - 1)}
        aria-label={t('shelf.pager.prev')}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-30"
      >
        <ChevronRightIcon size={13} className="rotate-180" />
      </button>
      {pages.map((item, index) =>
        item === 'gap' ? (
          <span key={`gap-${index}`} className="px-1 text-[11px] text-ink-300">
            …
          </span>
        ) : (
          <button
            key={item}
            type="button"
            data-testid={`shelf-page-${item + 1}`}
            aria-current={item === page ? 'page' : undefined}
            onClick={() => onChange(item)}
            className={cn(
              'h-8 min-w-8 rounded-lg px-2 text-[11.5px] font-medium tabular-nums transition-colors',
              item === page
                ? 'bg-ink-900 text-paper-100'
                : 'text-ink-500 hover:bg-paper-100 hover:text-ink-900'
            )}
          >
            {item + 1}
          </button>
        )
      )}
      <button
        type="button"
        data-testid="shelf-page-next"
        disabled={page >= pageCount - 1}
        onClick={() => onChange(page + 1)}
        aria-label={t('shelf.pager.next')}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-30"
      >
        <ChevronRightIcon size={13} />
      </button>
      <span className="ml-1 text-[10.5px] tabular-nums text-ink-300">
        {t('shelf.pager.summary', { page: page + 1, pages: pageCount })}
      </span>
    </nav>
  )
}

/**
 * 组标题（REQ-04.2 / 04.3）。
 *
 * 两套文案是**验收按模板精确比对**的，不要"顺手统一"：
 *
 *   展开态： `标题` `N 本 · X GB` + （分批未铺完时）`已显示 120 / 共 248`
 *   折叠态： `标题` `N 本 · X GB` + `已折叠 · 点击展开`
 *
 * 折叠态**不显示**「已显示 N」：组里一条都没渲染，写 0 只会让人以为数据丢了。
 *
 * 交互元素是 `<button aria-expanded>`（REQ-04.1 的断言读这个属性），
 * 另外挂 `data-collapsed` —— 读 data 属性比读 ARIA 更抗重构。
 */
function SectionHeader({
  title,
  count,
  bytes,
  rendered,
  collapsed,
  full,
  groupKey,
  canDrill,
  onToggle,
  onToggleFull,
  onDrill
}: {
  title: string
  count: number
  /**
   * 本组总字节（REQ-03.2：**每个**分组标题旁都要显示，无视图条件）。
   *
   * 两个来源、同一个口径含义「这一组一共多大」：
   *  - 目录视图 → `statsByGroupKey`（来源口径：含子树、含未识别、不受筛选影响）；
   *  - 标签 / 合集视图 → `groupTotals`（当前 `visibleBooks` 口径，随筛选变化，
   *    这就是 REQ-03.8 要的行为）。
   * 永远不是 null —— 没有"没有字节口径"这回事。
   */
  bytes: number
  /** 本组本次已经铺出来的条数（分批裁剪后），不能读 section.books.length */
  rendered: number
  collapsed: boolean
  /** 是否被 ⊞ 强制全开 */
  full: boolean
  groupKey: string
  /** 该组还能继续往下钻（目录视图、且不是当前目录自己） */
  canDrill: boolean
  onToggle(): void
  onToggleFull(): void
  onDrill(): void
}): JSX.Element {
  return (
    <div
      data-testid="group-header"
      data-group={groupKey}
      data-collapsed={collapsed ? 'true' : 'false'}
      /*
       * 原始数值直接挂在属性上，**不解析中文文案**。
       * `N 本 · X GB` 里的数字会随 i18n 与格式化（REQ-03.7 走 Intl）变样，
       * 断言读文案等于让「翻译改动」和「聚合口径坏了」在日志里长得一样。
       * `data-bytes` **恒存在**（REQ-03.2 没有视图条件）：属性缺省会逼着断言
       * 回去解析文案，那正是这条规矩要禁掉的事。
       */
      data-count={count}
      data-bytes={bytes}
      /*
       * `data-count` / `data-bytes` / `data-rendered` 三个数不是重复的，别合并：
       *   - `data-count`    = 这一组**一共**多少本（目录视图走聚合口径，含子树、
       *                       不受筛选影响；其它视图 = 当前筛选后的本组书数）；
       *   - `data-bytes`    = 同一口径的总字节（原始字节，恒存在）；
       *   - `data-rendered` = 这一次**真的铺出来**多少条（分批裁剪 + 折叠之后）。
       *
       * 「N 本必须用聚合值，不能用 section.books.length」这条验收，判据正是
       * `data-count !== data-rendered`（2500 vs 120）而书卡数 === data-rendered。
       * 三个数如果只留一个，这条就没有可断言的落点了。
       */
      data-rendered={rendered}
      className="col-span-full mb-1.5 mt-4 flex items-center gap-2 first:mt-0"
    >
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={onToggle}
        title={collapsed ? t('shelf.group.expand') : t('shelf.group.collapse')}
        className="lp-pressable flex items-baseline gap-2 rounded px-1 py-0.5 text-left transition-colors hover:bg-ink-900/[0.03]"
      >
        <ChevronRightIcon
          size={11}
          className={cn(
            'shrink-0 self-center text-ink-300 transition-transform duration-200',
            collapsed ? null : 'rotate-90'
          )}
        />
        <h2 className="text-[15px] font-semibold tracking-tight text-ink-700">{title}</h2>
        {/* REQ-03.2：数量与大小一起显示，四态（展开/折叠 × 各视图）都一样 */}
        <span className="text-[11px] tabular-nums text-ink-400">
          {t('shelf.folder.stat', { count: count, bytes: formatBytes(bytes) })}</span>
        {collapsed ? (
          <span className="text-[10.5px] text-ink-300">{t('shelf.group.collapsed-hint')}</span>
        ) : rendered < count ? (
          <span data-testid="group-rendered" className="text-[10.5px] tabular-nums text-ink-300">
            {t('shelf.group.rendered', { rendered: rendered, count: count })}</span>
        ) : null}
      </button>

      <span className="h-px flex-1 bg-ink-100/70" />

      <button
        type="button"
        data-testid="group-toggle"
        data-full={full ? 'true' : 'false'}
        aria-pressed={full}
        onClick={onToggleFull}
        title={full ? t('shelf.group.collapse-default') : t('shelf.group.expand-all')}
        aria-label={full ? t('shelf.group.collapse-title', { title: title }) : t('shelf.group.expand-title', { title: title })}
        className="lp-pressable flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-300 transition-colors hover:bg-ink-900/[0.04] hover:text-ink-700"
      >
        {full ? <MinusIcon size={11} /> : <PlusIcon size={11} />}
      </button>

      {/*
       * 「进入此目录」= 钻取，与折叠**职责分离**：
       * 点标题是折叠 / 展开，点这里是下一层。合成一个按钮的话，
       * 用户想折叠时会莫名钻进一个空目录（或反之），而且第三级永远进不去
       * （REQ-02.4 要求 `a/b/c` 的书在展开到第 3 级时可见）。
       * 只在目录视图、且该组真的有子目录时渲染。
       */}
      {canDrill ? (
        <button
          type="button"
          data-testid="group-drill"
          data-dir={groupKey}
          onClick={onDrill}
          title={t('shelf.group.enter', { title: title })}
          aria-label={t('shelf.group.enter-dir', { title: title })}
          className="lp-pressable flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-300 transition-colors hover:bg-ink-900/[0.04] hover:text-ink-700"
        >
          <ChevronRightIcon size={12} />
        </button>
      ) : null}
    </div>
  )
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
  layout = 'grid',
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
  onReorder
}: ShelfGridProps): JSX.Element {
  const [page, setPage] = useState(0)
  const gridRef = useRef<HTMLDivElement | null>(null)
  const scrollerRef = useRef<HTMLElement | null>(null)
  const narrow = useNarrowViewport()
  /** 列表五列在 560px 以下放不下：收起后三列，信息移进 title */
  const compactList = useMediaQuery(LIST_COMPACT_QUERY)
  const pageCount = Math.max(1, Math.ceil(books.length / PAGE_SIZE))
  const pageStart = page * PAGE_SIZE
  const pageBooks = useMemo(
    () => books.slice(pageStart, pageStart + PAGE_SIZE),
    [books, pageStart]
  )
  // REQ-17：网格随书架卡片大小动态重算（卡宽 + 间距一起缩）
  const containerStyle = useMemo(
    () =>
      layout === 'list'
        ? LIST_STYLE
        : layout === 'coverflow' || layout === 'spine'
          ? ({ display: 'flex', flexDirection: 'column', gap: '22px' } as React.CSSProperties)
          : gridStyleFor(narrow, shelfCardScale),
    [shelfCardScale, layout, narrow]
  )

  /**
   * 当前卡宽（px）。
   *
   * 网格已经用 `shelfGridStyle` 排好了，这里再算一次是为了给每张卡挂
   * `data-lp-bookcard-width`（验收读它判断缩放是否生效）并驱动
   * 「极小卡宽降级渲染」（REQ-17.2.8）。算式只有 core 那一份，
   * 组件里不重复 `base * scale / 100`。
   */
  const cardWidthPx = useMemo(
    () => shelfCardWidthPx(shelfCardScale, narrow, 'book'),
    [shelfCardScale, narrow]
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
    if (layout !== 'grid') {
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
    if (layout !== 'grid' || gridContentWidth <= 0) return cardWidthPx
    const gap = shelfGridGapPx(shelfCardScale, narrow, 'book')
    const columns = Math.max(
      1,
      Math.floor((gridContentWidth + gap) / (cardWidthPx + gap))
    )
    return Math.max(1, (gridContentWidth - gap * (columns - 1)) / columns)
  }, [cardWidthPx, gridContentWidth, layout, narrow, shelfCardScale])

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
          'text-[12px] font-medium tabular-nums',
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
          className="min-w-0 flex-1 truncate text-[11px] text-ink-300"
          title={hereScan.currentPath}
        >
          {hereScan.currentPath}
        </span>
      ) : null}
      <button
        type="button"
        onClick={() => void (pausedHere ? resumeScan(currentSourceId!) : pauseScan(currentSourceId!))}
        className={cn(
          'ml-auto shrink-0 rounded-full px-2.5 py-1 text-[11.5px] transition-colors',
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
          <p className="mt-3 text-[14px] font-semibold text-ink-700">{t('shelf.empty.search', { query: query })}</p>
          <button
            type="button"
            onClick={onClearQuery}
            className="mt-1.5 text-[12px] text-accent transition-opacity hover:opacity-70"
          >
            {t('shelf.search.clear-filters')}</button>
        </div>
      )
    }
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        {scanStrip ? <div className="mb-4 w-full max-w-xl text-left">{scanStrip}</div> : null}
        <p className="text-[14px] font-semibold text-ink-700">
          {emptyTitle ??
            (scanningHere
              ? pausedHere
                ? t('scan.phase.paused')
                : t('shelf.scan.scanning-source')
              : totalCount > 0
                ? t('shelf.scan.no-books-yet')
                : t('shelf.scan.empty-source'))}
        </p>
        <p className="mt-1 text-[12px] text-ink-400">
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

  return (
    <div ref={gridRef} style={containerStyle}>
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
          />
        )
      })}
      <ShelfPager page={page} pageCount={pageCount} onChange={goToPage} />
    </div>
  )
}

/** `plans` 与 `allSections` 本该等长；万一不同步也不炸，退回「全部展开」。 */
function FALLBACK_PLAN(key: string): SectionPlan {
  return { key, take: Number.POSITIVE_INFINITY, collapsed: false, full: false }
}

/**
 * Cover Flow 的地面倒影：只给有真实封面的书渲染。
 * 不用 canvas，避免为几张卡再起一个绘制管线；镜像 + 渐隐遮罩已经足够把“立起来”的感觉做出来。
 */
function CoverFlowReflection({ book, width }: { book: BookItem; width: number }): JSX.Element | null {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  if (book.coverPath == null && book.coverCustom == null) return null
  const src = coverSrcWithDisplay(window.reader.coverUrl(book.id), book.coverCustom ?? undefined)
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute left-0 top-full mt-1 overflow-hidden rounded-xl2 opacity-35"
      style={{
        width,
        height: Math.round(width * 0.48),
        transform: 'scaleY(-1)',
        WebkitMaskImage: 'linear-gradient(to top, transparent 4%, rgba(0,0,0,0.72) 86%)',
        maskImage: 'linear-gradient(to top, transparent 4%, rgba(0,0,0,0.72) 86%)'
      }}
    >
      <img
        src={src}
        alt=""
        draggable={false}
        loading="lazy"
        decoding="async"
        className="h-full w-full object-cover"
        onError={() => setFailed(true)}
      />
    </div>
  )
}

/**
 * Cover Flow：中间一本正面，两侧斜插。
 *
 * 2026-12 用户口径：
 *  - 宽度要铺满整个书架箱体，不再用 `max-w-[760px]` 把内容缩在中间；
 *  - 支持鼠标滚轮翻书；
 *  - 底部给一个可拖动的滑块，不只是左右箭头。
 *
 * 只挂载当前 ±2/±3 本，几千本也不卡；卡片/位移随容器宽度重算。
 */
function CoverFlowShelf({
  books,
  cardWidthPx,
  coverSizeMode,
  tagNamesOf,
  onOpen,
  onMenu,
  selectMode,
  selectedIds
}: {
  books: BookItem[]
  cardWidthPx: number
  coverSizeMode: CoverSizeMode
  tagNamesOf(book: BookItem): string[]
  onOpen(book: BookItem): void
  onMenu(book: BookItem, x: number, y: number): void
  selectMode: boolean
  selectedIds?: ReadonlySet<string>
}): JSX.Element {
  const [active, setActive] = useState(0)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [boxWidth, setBoxWidth] = useState(0)
  const step = (direction: 1 | -1): void => {
    setActive((value) => Math.max(0, Math.min(books.length - 1, value + direction)))
  }

  useEffect(() => {
    setActive((value) => Math.max(0, Math.min(books.length - 1, value)))
  }, [books.length])

  useEffect(() => {
    const node = boxRef.current
    if (node === null) return undefined
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0
      if (width > 0) setBoxWidth(Math.round(width))
    })
    observer.observe(node)
    setBoxWidth(Math.round(node.getBoundingClientRect().width))
    return () => observer.disconnect()
  }, [])

  /**
   * 滚轮翻书。
   *
   * React 的 onWheel 在部分 Chromium 里是 passive 的，`preventDefault` 会被忽略；
   * 直接挂原生非 passive 监听。锁 160ms，避免一块触控板一次滑动连翻十几本。
   */
  useEffect(() => {
    const node = boxRef.current
    if (node === null || books.length < 2) return undefined
    let locked = false
    let unlock = 0
    const onWheel = (event: WheelEvent): void => {
      const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
      if (Math.abs(delta) < 4) return
      event.preventDefault()
      if (locked) return
      locked = true
      window.clearTimeout(unlock)
      unlock = window.setTimeout(() => {
        locked = false
      }, 160)
      setActive((value) => Math.max(0, Math.min(books.length - 1, value + (delta > 0 ? 1 : -1))))
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      node.removeEventListener('wheel', onWheel)
      window.clearTimeout(unlock)
    }
  }, [books.length])

  const current = books[active]
  const width = boxWidth > 0 ? boxWidth : 900
  /**
   * 卡片宽度跟着箱体走，但有上限；高度必须一起算。
   * 原来舞台固定 340px，宽屏卡宽 280 时 2:3 封面自己就 420px 高，
   * 卡片下半截被 overflow-hidden 裁掉 —— 看起来就像「外面空、里面窄」。
   */
  const cardWidth = Math.round(Math.max(180, Math.min(460, cardWidthPx * 1.9)))
  const gap = Math.round(cardWidth * 0.58)
  const stageHeight = Math.round(cardWidth * 1.5 + 148)
  /**
   * 固定窗口按卡宽收缩：卡越大，同时铺开的书越少；否则 200% 时会挤出箱体。
   */
  const windowSize = cardWidth >= 390 ? 3 : cardWidth >= 300 ? 4 : width >= 1500 ? 6 : 5
  /**
   * 固定窗口 5 本（超宽 6 本），并把「整组」居中而不是只把当前本居中。
   *
   * 只把 active 居中时，第一本的左侧没有任何卡，画面会明显偏右、外面空一大片；
   * 固定窗口后，第一本会自动落在窗口最左格、后面几本填满右半屏，最后一本反之。
   * 5 本 + 当前卡宽刚好填满 1152px 的书架箱体，不会裁掉两侧。
   */
  const half = Math.floor(windowSize / 2)
  const start = Math.max(0, Math.min(active - half, books.length - windowSize))
  const end = Math.min(books.length, start + windowSize)

  return (
    <div
      ref={boxRef}
      data-testid="coverflow-shelf"
      data-coverflow-3d="true"
      data-coverflow-card-width={cardWidth}
      className="relative w-full overflow-hidden rounded-xl border border-ink-900/[0.05] bg-[radial-gradient(ellipse_at_50%_42%,rgba(255,255,255,0.9),rgba(244,244,247,0.54)_58%,rgba(232,232,238,0.22))] pb-2.5"
      style={{ perspective: '1800px', perspectiveOrigin: '50% 42%' }}
    >
      <div className="relative w-full" style={{ height: stageHeight, transformStyle: 'preserve-3d' }}>
        {books.slice(start, end).map((book, offset) => {
          const index = start + offset
          const delta = index - active
          const depth = Math.abs(delta)
          /**
           * 真正的封面流不是「把卡旋到 90° 以上」：超过 ±90° 会翻到背面，
           * 侧卡会缩成一条竖线。这里把旋转夹在 ±56°，靠位移和 Z 深度做纵深。
           */
          const rotateY = Math.max(-56, Math.min(56, delta * -40))
          const sideScale = Math.max(0.72, 0.9 - depth * 0.045)
          return (
            <div
              key={book.id}
              data-coverflow-delta={delta}
              className="absolute left-1/2 top-[42%] transition-all duration-500 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)]"
              style={{
                width: cardWidth,
                transform: `translate(-50%, -50%) translateX(${delta * gap * (1 + depth * 0.04)}px) translateZ(${delta === 0 ? 120 : -60 - depth * 110}px) rotateY(${rotateY}deg) rotateX(${delta === 0 ? 0 : 1.8}deg) scale(${delta === 0 ? 1.03 : sideScale})`,
                zIndex: 40 - depth,
                opacity: depth >= 3 ? 0.26 : depth === 2 ? 0.6 : 1,
                transformStyle: 'preserve-3d',
                filter: delta === 0 ? undefined : `brightness(${Math.max(0.62, 0.92 - depth * 0.07)}) saturate(${Math.max(0.76, 0.96 - depth * 0.05)})`
              }}
            >
              <div
                className="relative"
                style={{
                  transition: 'box-shadow 500ms cubic-bezier(0.22,1,0.36,1)',
                  boxShadow: delta === 0
                    ? '0 30px 60px -18px rgba(12,14,20,0.52), 0 10px 24px -12px rgba(12,14,20,0.4)'
                    : '0 18px 34px -20px rgba(12,14,20,0.42)'
                }}
              >
                <BookCard
                  book={book}
                  tagNames={tagNamesOf(book)}
                  coverSizeMode={coverSizeMode}
                  cardWidthPx={cardWidth}
                  coverOnly
                  selectMode={selectMode}
                  selected={selectedIds?.has(book.id) === true}
                  onOpen={onOpen}
                  onMenu={onMenu}
                />
                <CoverFlowReflection book={book} width={cardWidth} />
              </div>
              {delta !== 0 ? (
                <button
                  type="button"
                  aria-label={book.title}
                  onClick={() => setActive(index)}
                  className="absolute inset-0 z-20 rounded-xl2"
                />
              ) : null}
            </div>
          )
        })}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-[10%] bottom-0 h-16 bg-gradient-to-t from-paper-50/90 to-transparent"
        />
        {books.length > 1 ? (
          <>
            <button
              type="button"
              aria-label={t('coverflow.prev')}
              disabled={active === 0}
              onClick={() => step(-1)}
              className="absolute left-2 top-1/2 z-40 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-ink-900/10 bg-surface/90 text-ink-500 shadow-card transition hover:text-ink-900 disabled:opacity-30"
            >
              ‹
            </button>
            <button
              type="button"
              aria-label={t('coverflow.next')}
              disabled={active >= books.length - 1}
              onClick={() => step(1)}
              className="absolute right-2 top-1/2 z-40 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-ink-900/10 bg-surface/90 text-ink-500 shadow-card transition hover:text-ink-900 disabled:opacity-30"
            >
              ›
            </button>
          </>
        ) : null}
      </div>
      <div className="px-4">
        {current !== undefined ? (
          <div className="flex items-center justify-center gap-2 text-[11px] text-ink-400">
            <span className="max-w-[52%] truncate">{current.title}</span>
            <span className="shrink-0 tabular-nums">
              {active + 1} / {books.length}
            </span>
          </div>
        ) : null}
        {books.length > 1 ? (
          <div className="mt-1 flex items-center gap-2" data-testid="coverflow-slider">
            <span className="w-8 shrink-0 text-right text-[10px] tabular-nums text-ink-300">{active + 1}</span>
            <input
              type="range"
              aria-label={t('coverflow.slider')}
              min={1}
              max={books.length}
              step={1}
              value={active + 1}
              onChange={(event) => setActive(Math.max(0, Math.min(books.length - 1, Number(event.target.value) - 1)))}
              className="h-1.5 min-w-0 flex-1 cursor-pointer accent-accent"
            />
            <span className="w-8 shrink-0 text-[10px] tabular-nums text-ink-300">{books.length}</span>
          </div>
        ) : null}
        <p className="mt-1 text-center text-[10px] text-ink-300">{t('coverflow.wheel-hint')}</p>
      </div>
    </div>
  )
}

/** 一根书脊。封面按需加载：300+ 根书脊同时铺背景图会把图床和解码线程打满。 */
function SpineBook({
  book,
  coverSrc,
  hasCover,
  scale,
  selected,
  selectMode,
  onOpen,
  onMenu
}: {
  book: BookItem
  coverSrc: string | null
  hasCover: boolean
  scale: number
  selected: boolean
  selectMode: boolean
  onOpen(book: BookItem): void
  onMenu(book: BookItem, x: number, y: number): void
}): JSX.Element {
  const ref = useRef<HTMLButtonElement | null>(null)
  let hash = 0
  for (let index = 0; index < book.title.length; index += 1) {
    hash = (hash * 31 + book.title.charCodeAt(index)) >>> 0
  }
  const gradient = coverGradient(book.title)
  const height = Math.round((176 + (hash % 54)) * scale)
  const width = Math.round((34 + (hash % 12)) * Math.min(1.7, Math.max(0.8, scale)))
  const permille = book.progress?.permille ?? 0

  return (
    <button
      ref={ref}
      type="button"
      title={`${book.title}${book.author !== null ? ` · ${book.author}` : ''}`}
      data-book-id={book.id}
      data-spine-scale={scale}
      data-lp-card-box="true"
      data-lp-card-cv="true"
      aria-pressed={selectMode ? selected : undefined}
      onClick={() => onOpen(book)}
      onContextMenu={(event) => {
        event.preventDefault()
        onMenu(book, event.clientX, event.clientY)
      }}
      className={cn(
        'group relative shrink-0 overflow-hidden rounded-t-md border border-black/10 text-left shadow-[1px_2px_6px_rgba(16,18,24,0.16)] transition-transform duration-200 hover:-translate-y-1',
        selected && 'ring-2 ring-accent'
      )}
      style={{
        height,
        width,
        background: `linear-gradient(180deg, ${gradient.from}, ${gradient.to})`,
        contentVisibility: 'auto',
        containIntrinsicSize: `${width}px ${height}px`
      }}
    >
      {coverSrc !== null ? (
        <img
          src={coverSrc}
          alt=""
          aria-hidden
          draggable={false}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover"
          style={{
            // 书脊是窄长条：按原始比例裁切（cover），不拉伸变形
            filter: 'saturate(0.92) brightness(0.86)'
          }}
          onError={(event) => {
            event.currentTarget.style.display = 'none'
          }}
        />
      ) : null}
      {/* 统一压一层竖向暗角：封面很亮时竖排书名仍然可读 */}
      <span className="absolute inset-0 bg-gradient-to-r from-black/35 via-black/5 to-black/45" />
      {hasCover ? <span className="absolute inset-0 bg-black/10" /> : null}
      <span
        className="absolute left-1/2 top-2 max-h-[calc(100%-22px)] -translate-x-1/2 overflow-hidden text-[11px] font-medium leading-tight text-white/95 [text-shadow:0_1px_3px_rgba(0,0,0,0.75)]"
        style={{ writingMode: 'vertical-rl', textOrientation: 'mixed' }}
      >
        {book.title}
      </span>
      {book.favorite === true ? (
        <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 text-[10px] text-amber-200">
          ★
        </span>
      ) : null}
      {permille > 0 ? (
        <span className="absolute inset-x-0 bottom-0 h-1 bg-black/20">
          <span
            className="block h-full bg-accent/90"
            style={{ width: `${Math.min(100, Math.max(2, permille / 10))}%` }}
          />
        </span>
      ) : null}
    </button>
  )
}

/** 书脊视图：一排竖着的书，优先用真实封面（漫画第一页 / 小说封面）裁切填充。 */
function SpineShelf({
  books,
  cardWidthPx,
  onOpen,
  onMenu,
  selectedIds,
  selectMode
}: {
  books: BookItem[]
  cardWidthPx: number
  onOpen(book: BookItem): void
  onMenu(book: BookItem, x: number, y: number): void
  selectedIds?: ReadonlySet<string>
  selectMode: boolean
}): JSX.Element {
  const scale = Math.max(0.72, Math.min(1.9, cardWidthPx / 158))
  /**
   * ZIP/CBZ 的封面是懒抽的：扫库时不生成，只有网格卡进入视口才解包。
   * 书脊如果只看 `book.coverPath`，大库里的压缩包会全是渐变色块 —— 用户要的是
   * 「书脊里放漫画第一页 / 小说封面」。这里对当前页的书主动排队抽（队列限 3 并发），
   * 抽出后把 id 记进 state，书脊背景立即换成真实封面。
   */
  const [ensuredCovers, setEnsuredCovers] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => {
    let cancelled = false
    const missing = books
      .filter((book) => book.coverPath == null && book.coverCustom == null)
      .slice(0, 64)
    for (const book of missing) {
      void ensureBookCover(book.id)
        .then((ok) => {
          if (!ok || cancelled) return
          setEnsuredCovers((previous) => {
            if (previous.has(book.id)) return previous
            const next = new Set(previous)
            next.add(book.id)
            return next
          })
        })
        .catch(() => undefined)
    }
    return () => {
      cancelled = true
    }
  }, [books])

  return (
    <div
      data-testid="spine-shelf"
      className="flex flex-wrap items-end gap-1.5 rounded-xl border border-ink-900/[0.05] bg-paper-50/60 px-3 pb-3 pt-4"
    >
      {books.map((book) => {
        const hasCover =
          book.coverPath != null || book.coverCustom != null || ensuredCovers.has(book.id)
        const coverSrc = hasCover
          ? coverSrcWithDisplay(
              window.reader.coverUrl(book.id),
              book.coverCustom ?? (ensuredCovers.has(book.id) ? 1 : undefined)
            )
          : null
        return (
          <SpineBook
            key={book.id}
            book={book}
            coverSrc={coverSrc}
            hasCover={hasCover}
            scale={scale}
            selected={selectedIds?.has(book.id) === true}
            selectMode={selectMode}
            onOpen={onOpen}
            onMenu={onMenu}
          />
        )
      })}
    </div>
  )
}

/** 分组区块。组标题跨满一行；几千本书的场景下组内不再做 stagger，避免动画堆积。 */
function SectionBlock({
  section,
  plan,
  total,
  bytes,
  showHeader,
  layout,
  coverSizeMode,
  cardWidthPx,
  cardBoxWidthPx,
  compactList,
  canDrill,
  onDrill,
  onToggleCollapse,
  onToggleFull,
  tagNamesOf,
  onOpen,
  onMenu,
  selectMode,
  selectedIds,
  reorderable,
  onReorder
}: {
  section: ShelfSection
  plan: SectionPlan
  total: number
  /** 本组总字节（REQ-03.2：恒有值，见 SectionHeader 的注释） */
  bytes: number
  showHeader: boolean
  layout: DirectoryLayout
  /** 封面尺寸模式（REQ-18） */
  coverSizeMode: CoverSizeMode
  /** 当前卡宽（px，REQ-17）：挂到卡上做 data 钩子 + 驱动极小卡宽降级 */
  cardWidthPx: number
  /** 网格实际列宽（px）：固定卡片外框高度按它算，而不是按 minmax 的下限 */
  cardBoxWidthPx: number
  /** 列表模式窄屏：隐藏后三列（值仍挂在 title 上） */
  compactList: boolean
  /** 该组还能再往下钻一层（目录视图、且不是当前目录自己） */
  canDrill: boolean
  onDrill?(groupKey: string): void
  onToggleCollapse?(groupKey: string): void
  onToggleFull?(groupKey: string): void
  tagNamesOf(book: BookItem): string[]
  onOpen(book: BookItem): void
  onMenu(book: BookItem, x: number, y: number): void
  selectMode: boolean
  selectedIds?: ReadonlySet<string>
  reorderable: boolean
  onReorder?(draggedId: string, targetId: string): void
}): JSX.Element | null {
  /**
   * 折叠是**卸载**（REQ-04.1）：这里返回 null 而不是 `display:none`。
   * 几千本的组用 CSS 隐藏，DOM 与内存一点都省不下来，滚动容器的高度也还是错的。
   */
  if (plan.collapsed) {
    /*
     * ⚠️ 折叠态**不渲染** `data-section` 容器，这是有意的，不是漏渲染：
     * 折叠 = 卸载（REQ-04.1），组内条目在 DOM 里一条都不该存在。
     * 因此「该组书卡数 === 0」的正确断言是「`[data-section="key"]` 不存在」，
     * 而不是「容器里 0 张卡」—— 后者会把「卸载了」和「渲染了 0 条」混为一谈。
     */
    return showHeader ? (
      <SectionHeader
        title={section.title}
        count={total}
        bytes={bytes}
        rendered={0}
        collapsed
        full={plan.full}
        groupKey={section.key}
        canDrill={canDrill}
        onToggle={() => onToggleCollapse?.(section.key)}
        onToggleFull={() => onToggleFull?.(section.key)}
        onDrill={() => onDrill?.(section.key)}
      />
    ) : null
  }

  // take 可能是 Infinity（没有预算限制的兜底），slice 会自己截到数组长度
  const shown = section.books.slice(0, plan.take)

  /*
   * 全局分批预算用尽时，后面的展开组 take=0。以前这里仍然会渲染一个空的
   * rounded 书架框，远看像「这本书分组坏了」；现在只保留组标题，等滚动加载
   * 把预算补上再挂卡片。
   */
  if (shown.length === 0) {
    return showHeader ? (
      <SectionHeader
        title={section.title}
        count={total}
        bytes={bytes}
        rendered={0}
        collapsed={false}
        full={plan.full}
        groupKey={section.key}
        canDrill={canDrill}
        onToggle={() => onToggleCollapse?.(section.key)}
        onToggleFull={() => onToggleFull?.(section.key)}
        onDrill={() => onDrill?.(section.key)}
      />
    ) : null
  }

  return (
    <>
      {showHeader ? (
        <SectionHeader
          title={section.title}
          count={total}
          bytes={bytes}
          rendered={shown.length}
          collapsed={false}
          full={plan.full}
          groupKey={section.key}
          canDrill={canDrill}
          onToggle={() => onToggleCollapse?.(section.key)}
          onToggleFull={() => onToggleFull?.(section.key)}
          onDrill={() => onDrill?.(section.key)}
        />
      ) : null}
      {/*
       * 组内条目包一层 `display:contents` 的标记容器。
       *
       * 为什么要包：组标题与书卡在 DOM 里是同一层的兄弟节点，
       * 光看 DOM 分不出「这张卡属于哪一组」—— 折叠断言（该组书卡数 === 0）
       * 只能靠解析文案或数总数，而数总数在「多组合计恰好相等」时会假绿。
       * `display:contents` 让这层容器不生成盒子，网格 / flex 的排布完全不变
       * （卡片仍然是网格项、`col-span-full` 仍然有效），但选择器能定位到组。
       *
       * `data-rendered` 是**原始数字**，与 `group-header` 的 `data-count`
       * 配套：一个说"这组铺出来几条"，一个说"这组一共几条"。
       */}
      {layout === 'coverflow' ? (
        <div data-section={section.key} data-rendered={section.books.length}>
          <CoverFlowShelf
            books={section.books}
            cardWidthPx={cardWidthPx}
            coverSizeMode={coverSizeMode}
            tagNamesOf={tagNamesOf}
            onOpen={onOpen}
            onMenu={onMenu}
            selectMode={selectMode}
            selectedIds={selectedIds}
          />
        </div>
      ) : layout === 'spine' ? (
        <div data-section={section.key} data-rendered={shown.length}>
          <SpineShelf
            books={shown}
            cardWidthPx={cardWidthPx}
            onOpen={onOpen}
            onMenu={onMenu}
            selectMode={selectMode}
            selectedIds={selectedIds}
          />
        </div>
      ) : (
        <div data-section={section.key} data-rendered={shown.length} style={SECTION_STYLE}>
          {shown.map((book) => {
            const tagNames = tagNamesOf(book)
            const box =
              layout === 'grid'
                ? shelfCardBoxSize(
                    book,
                    cardBoxWidthPx,
                    coverSizeMode,
                    tagNames,
                    cardWidthPx !== undefined && isDegradedCardWidth(cardWidthPx)
                  )
                : null
            return (
            <div
              key={book.id}
              data-lp-card-box={box !== null ? 'true' : undefined}
              data-lp-card-cv={box !== null ? 'true' : undefined}
              data-lp-card-height={box !== null ? String(box.height) : undefined}
              className="relative min-w-0"
              style={
                box !== null
                  ? {
                    width: '100%',
                    height: box.height,
                    minHeight: box.height,
                    contentVisibility: 'auto',
                    containIntrinsicSize: `auto ${box.width.toFixed(2)}px ${box.height}px`
                  }
                  : undefined
              }
              onDragOver={(event) => {
                  if (!reorderable) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                }}
                onDrop={(event) => {
                  if (!reorderable) return
                  event.preventDefault()
                  event.stopPropagation()
                  const dragged = event.dataTransfer.getData('text/plain')
                  if (dragged.length > 0 && dragged !== book.id) onReorder?.(dragged, book.id)
                }}
              >
                {layout === 'list' ? (
                  <ShelfListRow
                    book={book}
                    compact={compactList}
                    selectMode={selectMode}
                    selected={selectedIds?.has(book.id) === true}
                    cardWidthPx={cardWidthPx}
                    onOpen={onOpen}
                    onMenu={onMenu}
                  />
                ) : (
                  <BookCard
                    book={book}
                    tagNames={tagNames}
                    coverSizeMode={coverSizeMode}
                    cardWidthPx={cardWidthPx}
                    cardHeightPx={box?.height}
                    coverHeightPx={box?.coverHeight}
                    selectMode={selectMode}
                    selected={selectedIds?.has(book.id) === true}
                    onOpen={onOpen}
                    onMenu={onMenu}
                  />
                )}
                {reorderable ? (
                  <button
                    type="button"
                    draggable
                    aria-label={t('shelf.reorder.drag')}
                    title={t('shelf.reorder.drag')}
                    data-testid="shelf-drag-handle"
                    onClick={(event) => event.stopPropagation()}
                    onDragStart={(event) => {
                      event.stopPropagation()
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('text/plain', book.id)
                    }}
                    className="absolute right-2 top-2 z-20 flex h-7 w-7 cursor-grab items-center justify-center rounded-full border border-ink-900/10 bg-surface/90 text-ink-400 shadow-sm active:cursor-grabbing"
                  >
                    <GripIcon size={13} />
                  </button>
                ) : null}
            </div>
            )
          })}
        </div>
      )}
    </>
  )
}
