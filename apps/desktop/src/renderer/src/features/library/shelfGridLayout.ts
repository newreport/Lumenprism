import type { BookItem, CoverSizeMode, DirectoryLayout, ShelfSortKey } from '@reader/core'
import type { GroupViewState } from '@/lib/groupCollapse'
import type { LayoutTier } from '../../../../shared/responsive'
export const LIST_COMPACT_QUERY = '(max-width: 559px)'

export const EMPTY_KEY_SET: ReadonlySet<string> = new Set<string>()

/**
 * 组内条目的标记容器样式。
 *
 * `display: contents` 让容器自身不生成盒子：卡片依旧是网格项 / flex 项，
 * 排布与不包容器时逐像素一致，但选择器可以按组定位（见 `data-section`）。
 */
export const SECTION_STYLE: React.CSSProperties = { display: 'contents' }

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
export function shelfCardBoxSize(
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
  /** 列表列头排序 */
  sortKey?: ShelfSortKey
  sortDir?: 'asc' | 'desc'
  onSort?(key: ShelfSortKey): void
}

/**
 * 网格卡宽：规格书 96–256，步进 8，默认 152。
 * 旧 store 仍以百分比存卡宽（50–200），这里换算并吸附到 8px 网格。
 */
export function libraryCardWidthPx(scale: number): number {
  const raw = 152 * (scale / 100)
  return Math.min(256, Math.max(96, Math.round(raw / 8) * 8))
}

export const GRID_GAP_X = 20
export const GRID_GAP_Y = 24

/**
 * 列表布局：纵向排列。
 *
 * 用 flex 而不是 grid 单列：行高由内容决定（标题一行、无封面），
 * grid 的隐式行轨道会把空行也撑出等高间距。
 */
export const LIST_STYLE: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px'
}

export interface ShelfSection {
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
export function sectionize(visible: BookItem[], groupKeyOf: (book: BookItem) => string, labelOf: (key: string) => string): ShelfSection[] {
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
export function findScrollParent(start: HTMLElement | null): HTMLElement | null {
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

/* ── 触控档位的列数 / 间距（compact 2–3、medium 4–5）─────────────────────
 *
 * 列数按「书库滚动容器的内容宽」（即 `@container lp-shelf` 的宽度）划分，
 * 与 `styles/responsive-shelf.css` 里的容器查询断点**必须一致**：
 *   compact：内容宽 < 320 → 2 列；≥ 320 → 3 列
 *   medium ：内容宽 < 600 → 4 列；≥ 600 → 5 列
 * expanded 不在这里收口，继续走 `repeat(auto-fill, minmax(cardWidthPx, 1fr))`
 * 的既有算法（见 ShelfGrid），桌面像素基线不变。
 *
 * 为什么阈值写在 JS 里：虚拟网格（ShelfVirtualGrid）要按列数算行高与
 * transform 定位，CSS 容器查询只能改视觉轨道，给不了 JS 列数。
 */
export const SHELF_TIER_GRID = {
  compact: { narrowColumns: 2, wideColumns: 3, wideAtWidth: 320, gapX: 10, gapY: 16 },
  medium: { narrowColumns: 4, wideColumns: 5, wideAtWidth: 600, gapX: 12, gapY: 20 }
} as const

/**
 * 触控档位下按可用宽度取列数。
 *
 * @returns 列数；`expanded` 返回 `null`，由调用方走旧的 auto-fill 公式。
 *   宽度未测量（首帧 0）时给该档的窄列数，避免虚拟器首帧按 1 列算高。
 */
export function shelfTierColumns(tier: LayoutTier, availableWidth: number): number | null {
  if (tier === 'expanded') return null
  const spec = SHELF_TIER_GRID[tier]
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) return spec.narrowColumns
  return availableWidth >= spec.wideAtWidth ? spec.wideColumns : spec.narrowColumns
}

/** 触控档位的列间距（px）；expanded 用既有 GRID_GAP_X / GRID_GAP_Y。 */
export function shelfTierGapX(tier: LayoutTier): number {
  return tier === 'compact' ? SHELF_TIER_GRID.compact.gapX : tier === 'medium' ? SHELF_TIER_GRID.medium.gapX : GRID_GAP_X
}

export function shelfTierGapY(tier: LayoutTier): number {
  return tier === 'compact' ? SHELF_TIER_GRID.compact.gapY : tier === 'medium' ? SHELF_TIER_GRID.medium.gapY : GRID_GAP_Y
}

/**
 * 固定列数网格的实际列宽（与 CSS `repeat(N, minmax(0, 1fr))` 同口径）。
 * 宽度未测量时回退到缩放基准卡宽，避免首帧算出负数。
 */
export function shelfTierCardBoxWidth(
  availableWidth: number,
  columns: number,
  gapX: number,
  fallbackCardWidth: number
): number {
  if (!Number.isFinite(availableWidth) || availableWidth <= 0 || columns <= 0) return fallbackCardWidth
  return Math.max(1, (availableWidth - gapX * (columns - 1)) / columns)
}

