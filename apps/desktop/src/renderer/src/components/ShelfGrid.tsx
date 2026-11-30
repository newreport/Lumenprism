import { useEffect, useMemo, useRef, useState } from 'react'
import type { BookItem, CoverSizeMode, DirectoryLayout, ShelfViewMode } from '@reader/core'
import {
  shelfCardWidthPx,
  shelfGridStyle
} from '@reader/core'
import { BookCard } from './BookCard'
import { ShelfListRow } from './ShelfList'
import { BlurFade } from './magic/BlurFade'
import { ChevronRightIcon, MinusIcon, PlusIcon, SearchIcon } from './icons'
import { cn } from '@/lib/cn'
import { formatBytes } from '@/lib/format'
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

const PAGE_SIZE = 100
const NEAR_BOTTOM_PX = 600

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
  selectedIds
}: ShelfGridProps): JSX.Element {
  const [limit, setLimit] = useState(PAGE_SIZE)
  const gridRef = useRef<HTMLDivElement | null>(null)
  const scrollerRef = useRef<HTMLElement | null>(null)
  const narrow = useNarrowViewport()
  /** 列表五列在 560px 以下放不下：收起后三列，信息移进 title */
  const compactList = useMediaQuery(LIST_COMPACT_QUERY)
  // REQ-17：网格随书架卡片大小动态重算（卡宽 + 间距一起缩）
  const containerStyle = useMemo(
    () => (layout === 'list' ? LIST_STYLE : gridStyleFor(narrow, shelfCardScale)),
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

  // 筛选 / 搜索 / 排序 / 切换源：回到第一屏。
  // 折叠状态（groupCollapse / groupFull）**刻意不在 resetKey 里**
  // —— REQ-04.8 要求折叠前后搜索词、筛选、排序都不变，也不该把滚动位置弹回顶部。
  useEffect(() => {
    setLimit(PAGE_SIZE)
  }, [resetKey])

  /**
   * 平铺大库的「后台补封面」。
   *
   * 首屏只渲染 100 本（PAGE_SIZE），但用户往下滚时如果第 101 本的封面还没抽过，
   * 卡片会先白一下再出图。这里在 `requestIdleCallback` 里**串行**预热后面的封面：
   * 不增加 DOM、不并发解码，主线程一忙就让出；切源 / 搜索 / 卸载立刻取消。
   */
  useEffect(() => {
    if (showSectionHeaders) return
    const remaining = books.slice(PAGE_SIZE)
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

  useEffect(() => {
    function onScroll(): void {
      const node = gridRef.current
      if (!node) return
      // 书架在阅读器打开时是 hidden 的：这时不分批加载，
      // 否则会在后台把几千张卡片全渲染出来，白吃内存与 CPU。
      if (node.offsetParent === null) return
      let scroller = scrollerRef.current
      if (!scroller || !scroller.isConnected) {
        scroller = findScrollParent(node)
        scrollerRef.current = scroller
      }
      if (!scroller) return
      const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
      if (distance > NEAR_BOTTOM_PX) return
      setLimit((value) => Math.min(books.length, value + PAGE_SIZE))
    }
    // scroll 不冒泡，但能在 window 的捕获阶段收到
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => window.removeEventListener('scroll', onScroll, { capture: true })
  }, [books.length])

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
    () => sectionize(books, groupKeyOf, labelOf),
    [books, groupKeyOf, labelOf]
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
        limit
      ),
    [allSections, effectiveGroupState, limit]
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
          />
        )
      })}
    </div>
  )
}

/** `plans` 与 `allSections` 本该等长；万一不同步也不炸，退回「全部展开」。 */
function FALLBACK_PLAN(key: string): SectionPlan {
  return { key, take: Number.POSITIVE_INFINITY, collapsed: false, full: false }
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
  compactList,
  canDrill,
  onDrill,
  onToggleCollapse,
  onToggleFull,
  tagNamesOf,
  onOpen,
  onMenu,
  selectMode,
  selectedIds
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
      <div data-section={section.key} data-rendered={shown.length} style={SECTION_STYLE}>
        {shown.map((book) => (
          <BlurFade key={book.id} delay={0} y={10}>
            {layout === 'list' ? (
              <ShelfListRow
                book={book}
                compact={compactList}
                selectMode={selectMode}
                selected={selectedIds?.has(book.id) === true}
                onOpen={onOpen}
                onMenu={onMenu}
              />
            ) : (
              <BookCard
                book={book}
                tagNames={tagNamesOf(book)}
                coverSizeMode={coverSizeMode}
                cardWidthPx={cardWidthPx}
                selectMode={selectMode}
                selected={selectedIds?.has(book.id) === true}
                onOpen={onOpen}
                onMenu={onMenu}
              />
            )}
          </BlurFade>
        ))}
      </div>
    </>
  )
}
