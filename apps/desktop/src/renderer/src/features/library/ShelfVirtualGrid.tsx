import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { BookItem, CoverSizeMode } from '@reader/core'
import { isDegradedCardWidth, shelfColumnCount } from '@reader/core'
import { BookCard } from '@/components/BookCard'
import { shelfCardBoxSize } from './shelfGridLayout'

export const VIRTUAL_THRESHOLD = 300
const ROW_GAP = 24
const COLUMN_GAP = 20

interface ShelfVirtualGridProps {
  books: BookItem[]
  cardWidthPx: number
  cardBoxWidthPx: number
  coverSizeMode: CoverSizeMode
  tagNamesOf(book: BookItem): string[]
  selectMode: boolean
  selectedIds?: ReadonlySet<string>
  onOpen(book: BookItem): void
  onMenu(book: BookItem, x: number, y: number): void
}

function findScrollParent(start: HTMLElement | null): HTMLElement | null {
  let node = start?.parentElement ?? null
  while (node) {
    const style = window.getComputedStyle(node)
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) return node
    node = node.parentElement
  }
  return null
}

/**
 * 超过 300 张的网格走虚拟化：只挂当前视口附近的行。
 * 行容器只用 transform 定位；卡片自身的 content-visibility 外框保留。
 */
export function ShelfVirtualGrid({
  books,
  cardWidthPx,
  cardBoxWidthPx,
  coverSizeMode,
  tagNamesOf,
  selectMode,
  selectedIds,
  onOpen,
  onMenu
}: ShelfVirtualGridProps): JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null)
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState(900)

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const scroll = findScrollParent(node)
    setScrollElement(scroll)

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
  }, [])

  const columns = shelfColumnCount(width, cardBoxWidthPx, COLUMN_GAP)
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

  /** 每行高度取该行所有卡片的真实最大高度，不再拿第一本代表整行。 */
  const rowSizes = useMemo(() => {
    const sizes: number[] = []
    for (let rowIndex = 0; rowIndex < rows; rowIndex += 1) {
      const start = rowIndex * columns
      const end = Math.min(start + columns, books.length)
      let maxHeight = 0
      for (let index = start; index < end; index += 1) {
        const box = boxes[index]
        if (box !== undefined && box.height > maxHeight) maxHeight = box.height
      }
      sizes.push((maxHeight > 0 ? maxHeight : 320) + ROW_GAP)
    }
    return sizes
  }, [books.length, boxes, columns, rows])

  const virtualizer = useVirtualizer({
    count: rows,
    getScrollElement: () => scrollElement,
    estimateSize: (index) => rowSizes[index] ?? 320 + ROW_GAP,
    overscan: 3
  })

  /*
   * 行高估算变了就必须让虚拟列表丢掉旧缓存。
   *
   * `rowSizes` 是精确行高（按该行所有卡片的真实最大高度算），切「按第一页大小」
   * (`coverSizeMode`) 或窗口缩放改 `cardBoxWidthPx` 时它会整体重算；依赖里以前
   * 只有 `columns`，于是滚动条长度与实际不符。`measureElement` 刻意保留：
   * 卡片实际高度万一偏离 `shelfCardBoxSize` 的估算，摘掉它会导致行重叠。
   */
  useEffect(() => {
    virtualizer.measure()
  }, [columns, rowSizes, virtualizer])

  return (
    <div ref={ref} style={{ position: 'relative', height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map((row) => {
        const start = row.index * columns
        const slice = books.slice(start, start + columns)
        // roving tabindex：整个虚拟网格只留一个 Tab 入口（首个已挂载行首列），
        // 否则 100 张卡全在 Tab 序里，键盘用户要按 100 次 Tab。
        const firstRow = virtualizer.getVirtualItems()[0]?.index ?? 0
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
              columnGap: COLUMN_GAP,
              rowGap: ROW_GAP
            }}
          >
            {slice.map((book, column) => {
              const tagNames = tagNamesOf(book)
              const box = boxes[start + column]
              if (box === undefined) return null
              return (
                <div
                  key={book.id}
                  data-lp-card-box="true"
                  data-lp-card-cv="true"
                  className="relative min-w-0"
                  style={{
                    height: box.height,
                    contentVisibility: 'auto',
                    containIntrinsicSize: `auto ${box.width.toFixed(2)}px ${box.height}px`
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
                    selected={selectedIds?.has(book.id) === true}
                    tabIndex={row.index === firstRow && column === 0 ? 0 : -1}
                    onOpen={onOpen}
                    onMenu={onMenu}
                  />
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}



