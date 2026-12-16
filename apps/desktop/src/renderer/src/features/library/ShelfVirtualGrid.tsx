import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { BookItem, CoverSizeMode } from '@reader/core'
import { isDegradedCardWidth, shelfColumnCount } from '@reader/core'
import { LONG_PRESS_MS } from '../../../../shared/responsive'
import { BookCard } from '@/components/BookCard'
import { FocusRing } from '@/ui'
import { GripIcon } from '@/components/icons'
import { t } from '@/lib/i18n'
import { shelfCardBoxSize } from './shelfGridLayout'

/**
 * 旧的「整页超过 300 本才虚拟化」阈值。
 *
 * 书库是分页（每页 20/50/100）+ 全局分批预算双重限制，单页几乎不会超过 300，
 * 这个常量实际上从未触发。**保留导出与字面量**：tools/verify-shelf-views.ts
 * 钉死了 `VIRTUAL_THRESHOLD = 300`，且可能有外部引用。新的触发口径见
 * {@link shouldVirtualizeGrid}（按列数 × 两行）。
 */
export const VIRTUAL_THRESHOLD = 300

/**
 * 网格虚拟化的「两行」系数：本页本数超过 `列数 × 2` 才挂虚拟网格。
 *
 * 一页 100 本、常见 6 列时阈值是 12，100 本必然触发；而每组只有几本的
 * 目录小分组（如 6 本 × 3 组）仍走原直出分支，DOM 与交互逐像素不变。
 */
export const SHELF_GRID_VIRTUAL_ROWS = 2

/** 虚拟网格的 overscan（行数，上下各预渲染这么多行）。 */
export const SHELF_GRID_OVERSCAN = 1

const ROW_GAP = 24
const COLUMN_GAP = 20

/**
 * 判定某一组是否走虚拟网格。
 *
 * @param bookCount 该组本次实际渲染的本数（`shown.length`）
 * @param columns   按滚动容器宽度算出的列数；0 / 未知时退回旧的 300 硬阈值
 */
export function shouldVirtualizeGrid(bookCount: number, columns: number): boolean {
  if (!Number.isFinite(bookCount) || bookCount <= 0) return false
  if (!Number.isFinite(columns) || columns <= 0) return bookCount > VIRTUAL_THRESHOLD
  return bookCount > Math.floor(columns) * SHELF_GRID_VIRTUAL_ROWS
}

interface ShelfVirtualGridProps {
  books: BookItem[]
  cardWidthPx: number
  cardBoxWidthPx: number
  /**
   * 外部（ShelfGrid）按档位 + 实测宽度算好的列数。
   * 传入时优先使用，保证触控档固定 2–3 / 4–5 列与 CSS 容器查询一致；
   * 缺省退回旧的 shelfColumnCount 自动估算（桌面行为不变）。
   */
  columns?: number
  /** 列间距（px），缺省 COLUMN_GAP=20 */
  columnGap?: number
  /** 行间距（px），缺省 ROW_GAP=24 */
  rowGap?: number
  coverSizeMode: CoverSizeMode
  tagNamesOf(book: BookItem): string[]
  selectMode: boolean
  selectedIds?: ReadonlySet<string>
  onOpen(book: BookItem): void
  onMenu(book: BookItem, x: number, y: number): void
  /** 长按 500ms 进入多选（与直出分支同一个入口） */
  onLongPress?: (book: BookItem) => void
  /** 手动排序模式下开启拖拽重排 */
  reorderable?: boolean
  onReorder?: (draggedId: string, targetId: string) => void
}

/**
 * 找最近的滚动祖先。
 *
 * **不能再用 `scrollHeight > clientHeight` 当条件**：桌面 1024×768 把「类型」筛成
 * 「漫画（7 本）」后，容器内容比视口矮，这个条件立刻为假 → 返回 null →
 * `getScrollElement()` 恒 null → 虚拟器一行都不挂 → 摘要写着 7 本、
 * `[data-book-card]` 却是 0（第十一批遗留的真 bug，第十二批修掉）。
 * 判据只该问「这个祖先是不是在滚」，不该问「它现在有没有超出一屏」。
 */
function findScrollParent(start: HTMLElement | null): HTMLElement | null {
  let node = start?.parentElement ?? null
  while (node) {
    const style = window.getComputedStyle(node)
    if (/(auto|scroll)/.test(style.overflowY)) return node
    node = node.parentElement
  }
  return null
}

/**
 * 虚拟网格里的单张卡片外壳。
 *
 * 必须与 ShelfSectionBlock 直出分支里的卡片外壳**逐属性一致**：
 * 长按计时、点击捕获、拖拽放置、拖拽手柄、FocusRing、data-lp-card-* 钩子。
 * 虚拟网格只改变「挂哪些行」，不改变卡片自身的任何交互与样式。
 */
function VirtualGridCard({
  book,
  box,
  cardWidthPx,
  coverSizeMode,
  tagNames,
  selectMode,
  selected,
  tabIndex,
  reorderable,
  onOpen,
  onMenu,
  onReorder,
  onLongPress
}: {
  book: BookItem
  box: { width: number; coverHeight: number; height: number }
  cardWidthPx: number
  coverSizeMode: CoverSizeMode
  tagNames: string[]
  selectMode: boolean
  selected: boolean
  tabIndex: number
  reorderable: boolean
  onOpen(book: BookItem): void
  onMenu(book: BookItem, x: number, y: number): void
  onReorder?: (draggedId: string, targetId: string) => void
  onLongPress?: (book: BookItem) => void
}): JSX.Element {
  const pressTimer = useRef<number | null>(null)
  const longPressed = useRef(false)

  const cancelPress = (): void => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current)
      pressTimer.current = null
    }
  }

  const startPress = (): void => {
    cancelPress()
    longPressed.current = false
    pressTimer.current = window.setTimeout(() => {
      longPressed.current = true
      onLongPress?.(book)
    }, LONG_PRESS_MS)
  }

  return (
    <div
      data-lp-card-box="true"
      data-lp-card-cv="true"
      data-lp-card-height={String(box.height)}
      className="relative min-w-0"
      style={{
        width: '100%',
        height: box.height,
        minHeight: box.height,
        contentVisibility: 'auto',
        containIntrinsicSize: `auto ${box.width.toFixed(2)}px ${box.height}px`
      }}
      onPointerDown={startPress}
      onPointerUp={cancelPress}
      onPointerLeave={cancelPress}
      onPointerCancel={cancelPress}
      onClickCapture={(event) => {
        if (longPressed.current) {
          event.preventDefault()
          event.stopPropagation()
          longPressed.current = false
        }
      }}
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
      <BookCard
        book={book}
        tagNames={tagNames}
        coverSizeMode={coverSizeMode}
        cardWidthPx={cardWidthPx}
        cardHeightPx={box.height}
        coverHeightPx={box.coverHeight}
        selectMode={selectMode}
        selected={selected}
        tabIndex={tabIndex}
        onOpen={onOpen}
        onMenu={onMenu}
      />
      <FocusRing visible={false} className="group-focus-within:opacity-100" />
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
          className="lp-tap absolute right-2 top-2 z-20 flex h-8 w-8 cursor-grab items-center justify-center rounded-full border-2 border-ink-900 bg-surface text-ink-700 shadow-hard-sm active:cursor-grabbing"
        >
          <GripIcon size={13} />
        </button>
      ) : null}
    </div>
  )
}

/**
 * 超过阈值的网格走虚拟化：只挂当前视口附近的行。
 * 行容器只用 transform 定位；卡片自身的 content-visibility 外框保留。
 *
 * 行间距处理：每行（除最后一行）用 `paddingBottom: ROW_GAP` 留出与直出网格
 * 完全相同的 24px 行间距。这样 `measureElement` 量到的 offsetHeight 已含间距，
 * 虚拟器的累计偏移不会把下一行顶上来；最后一行不加 padding，避免在分页器前
 * 多出一个直出分支没有的 24px 尾间距。
 */
export function ShelfVirtualGrid({
  books,
  cardWidthPx,
  cardBoxWidthPx,
  columns: columnsProp,
  columnGap: columnGapProp,
  rowGap: rowGapProp,
  coverSizeMode,
  tagNamesOf,
  selectMode,
  selectedIds,
  onOpen,
  onMenu,
  onLongPress,
  reorderable,
  onReorder
}: ShelfVirtualGridProps): JSX.Element {
  const columnGap = columnGapProp ?? COLUMN_GAP
  const rowGap = rowGapProp ?? ROW_GAP
  const ref = useRef<HTMLDivElement | null>(null)
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState(900)

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const scroll = findScrollParent(node)
    // 同一棵树上换了滚动祖先要跟着换；`===` 比较避免每次筛选都触发重渲染。
    setScrollElement((current) => (current === scroll ? current : scroll))

    /*
     * 列数按**滚动容器的可用宽度**算，不按自身宽度。
     * 虚拟列表的外层在网格里跨满整行，但自身宽度可能被父级 padding 或
     * 滚动条挤掉一截；用容器 clientWidth 减左右 padding 才是真正能摆卡的宽。
     */
    const measure = (): void => {
      if (scroll !== null) {
        const style = window.getComputedStyle(scroll)
        const inner = scroll.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        if (inner > 0) {
          setWidth(Math.round(inner))
          return
        }
      }
      const own = node.getBoundingClientRect().width
      if (own > 0) setWidth(Math.round(own))
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    if (scroll !== null) observer.observe(scroll)
    return () => observer.disconnect()
    /*
     * 依赖 `books.length`：筛选把 85 本砍成 7 本时，这一段（以及它所在的
     * `ShelfSectionBlock`）可能**重新挂载成新的实例**，旧实例上量到的滚动祖先
     * 已经不适用。只在挂载时算一次，过滤后的第一帧就会拿到 null 滚动元素。
     */
  }, [books.length])

  // 触控档由 ShelfGrid 按容器宽度给固定列数；桌面未传时沿用旧估算。
  const columns =
    columnsProp !== undefined && columnsProp > 0
      ? columnsProp
      : shelfColumnCount(width, cardBoxWidthPx, columnGap)
  const rows = Math.ceil(books.length / columns)
  const degraded = isDegradedCardWidth(cardWidthPx)

  /**
   * 每本书的外框尺寸只算一次。
   *
   * 行高估算与实际渲染都要用到它；分开算等于把整库的书各算两遍
   * （4k 本就是 8k 次 `shelfCardBoxSize`）。这里一次性算好，渲染时直接查。
   * 结果按「书对象 → 尺寸」缓存，书被替换（收藏 / 进度变化）时自然失效。
   */
  const boxCache = useRef(new WeakMap<BookItem, { width: number; coverHeight: number; height: number }>())
  const boxes = useMemo(() => {
    const cache = boxCache.current
    const list: Array<{ width: number; coverHeight: number; height: number }> = new Array(books.length)
    for (let index = 0; index < books.length; index += 1) {
      const book = books[index]
      if (book === undefined) continue
      let box = cache.get(book)
      if (box === undefined) {
        box = shelfCardBoxSize(book, cardBoxWidthPx, coverSizeMode, tagNamesOf(book), degraded)
        cache.set(book, box)
      }
      list[index] = box
    }
    return list
  }, [books, cardBoxWidthPx, coverSizeMode, degraded, tagNamesOf])

  /** 每行卡片的真实最大高度（不含行间距；间距由 paddingBottom / estimate 补）。 */
  const rowHeights = useMemo(() => {
    const sizes: number[] = []
    for (let rowIndex = 0; rowIndex < rows; rowIndex += 1) {
      const start = rowIndex * columns
      const end = Math.min(start + columns, books.length)
      let maxHeight = 0
      for (let index = start; index < end; index += 1) {
        const box = boxes[index]
        if (box !== undefined && box.height > maxHeight) maxHeight = box.height
      }
      sizes.push(maxHeight > 0 ? maxHeight : 320)
    }
    return sizes
  }, [books.length, boxes, columns, rows])

  const virtualizer = useVirtualizer({
    count: rows,
    getScrollElement: () => scrollElement,
    estimateSize: (index) => {
      const height = rowHeights[index] ?? 320
      // 最后一行没有尾随间距（与直出网格一致），其余行补 rowGap。
      return height + (index < rows - 1 ? rowGap : 0)
    },
    overscan: SHELF_GRID_OVERSCAN
  })

  /*
   * 行高估算变了就必须让虚拟列表丢掉旧缓存。
   *
   * `rowHeights` 是精确行高（按该行所有卡片的真实最大高度算），切「按第一页大小」
   * (`coverSizeMode`) 或窗口缩放改 `cardBoxWidthPx` 时它会整体重算；依赖里以前
   * 只有 `columns`，于是滚动条长度与实际不符。`measureElement` 刻意保留：
   * 卡片实际高度万一偏离 `shelfCardBoxSize` 的估算，摘掉它会导致行重叠。
   */
  useEffect(() => {
    virtualizer.measure()
  }, [columns, rowHeights, virtualizer])

  const virtualItems = virtualizer.getVirtualItems()
  // roving tabindex：整个虚拟网格只留一个 Tab 入口（首个已挂载行首列），
  // 否则 100 张卡全在 Tab 序里，键盘用户要按 100 次 Tab。
  const firstRow = virtualItems[0]?.index ?? 0

  return (
    <div ref={ref} style={{ position: 'relative', height: virtualizer.getTotalSize() }}>
      {virtualItems.map((row) => {
        const start = row.index * columns
        const slice = books.slice(start, start + columns)
        const isLastRow = row.index === rows - 1
        return (
          <div
            key={row.key}
            ref={virtualizer.measureElement}
            data-index={row.index}
            data-virtual-row={row.index}
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: 0,
              transform: `translateY(${row.start}px)`,
              display: 'grid',
              gridTemplateColumns: `repeat(${columns}, minmax(0, ${cardBoxWidthPx}px))`,
              columnGap,
              rowGap,
              // 行间距放在 padding 上：measureElement 量到的高度含间距，
              // 最后一行不留尾间距，避免分页器前多出尾间距。
              paddingBottom: isLastRow ? 0 : rowGap
            }}
          >
            {slice.map((book, column) => {
              const tagNames = tagNamesOf(book)
              const box = boxes[start + column]
              if (box === undefined) return null
              return (
                <VirtualGridCard
                  key={book.id}
                  book={book}
                  box={box}
                  cardWidthPx={cardWidthPx}
                  coverSizeMode={coverSizeMode}
                  tagNames={tagNames}
                  selectMode={selectMode}
                  selected={selectedIds?.has(book.id) === true}
                  tabIndex={row.index === firstRow && column === 0 ? 0 : -1}
                  reorderable={reorderable === true}
                  onOpen={onOpen}
                  onMenu={onMenu}
                  onReorder={onReorder}
                  onLongPress={onLongPress}
                />
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
