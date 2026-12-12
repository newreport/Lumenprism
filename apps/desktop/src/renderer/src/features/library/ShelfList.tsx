/**
 * 列表视图的单行（REQ-02.5）。
 *
 * 字段顺序是**硬约束**，验收按模板逐项比对：
 *
 *   [缩略图 28×38] [标题] [页数] [大小] [作者]
 *
 * 这一行刻意与 `BookCard` 保持同样的交互（单击/回车打开、右键菜单、长按菜单），
 * 只是把信息密度换成"一屏看几十本"。两种布局共用同一个 `ShelfGrid` 容器与
 * 同一套分批游标（REQ-02.6 明文要求复用，不允许复制一份滚动逻辑）。
 *
 * 缩略图走 `lpcover://` 真封面，但**绝不**调用 `covers.ensure()`：
 * 列表一屏几十行、滚动上百行，逐行在主进程解 zip/epub 会把扫描/阅读一起拖慢。
 * 这里只读已经抽好的封面 URL，`loading="lazy"` + `decoding="async"` 让浏览器
 * 自己控制请求时机；没有封面或加载失败时回退到同一个 `coverGradient` + 首字。
 */

import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { BookItem, ShelfSortKey } from '@reader/core'
import { cn } from '@/lib/cn'
import { coverGradient, coverInitial, formatBytes } from '@/lib/format'
import { t } from '@/lib/i18n'
import { FocusRing } from '@/ui'
import { GripIcon } from '@/components/icons'
import { findScrollParent } from './shelfGridLayout'

/** 列表行固定高（ShelfListRow 根节点 h-14 = 56px）。 */
export const LIST_ROW_HEIGHT = 56
/** 列表 flex 间距（LIST_STYLE gap: 6px）。 */
export const LIST_ROW_GAP = 6
/**
 * 列表虚拟化触发阈值（本数）。
 *
 * 列表一行 56px，900p 视口约放 12–13 行；24 本约为两屏。SectionBlock 拿不到
 * 滚动视口高度，先用这个固定阈值：20 本的常见页仍走原直出分支（零差异），
 * 100 本的页才挂虚拟行。虚拟器自身只渲染可视区 + overscan。
 */
export const LIST_VIRTUAL_THRESHOLD = 24
export const LIST_VIRTUAL_OVERSCAN = 1

/** 列表是否走虚拟行。 */
export function shouldVirtualizeList(bookCount: number): boolean {
  return Number.isFinite(bookCount) && bookCount > LIST_VIRTUAL_THRESHOLD
}

export interface ShelfListHeaderProps {
  sortKey: ShelfSortKey
  sortDir: 'asc' | 'desc'
  onSort(key: ShelfSortKey): void
}

/** 列表列头：可点排序，当前列显示方向。 */
export function ShelfListHeader({ sortKey, sortDir, onSort }: ShelfListHeaderProps): JSX.Element {
  const columns: Array<{ key: ShelfSortKey; label: string; className: string }> = [
    { key: 'title', label: t('shelf.list.book'), className: 'min-w-0 flex-1 text-left' },
    { key: 'pages', label: t('shelf.list.pages'), className: 'w-[58px] text-right' },
    { key: 'size', label: t('common.size'), className: 'w-[68px] text-right' },
    { key: 'author', label: t('common.author'), className: 'w-[96px] text-right' }
  ]
  return (
    <div
      data-testid="shelf-list-header"
      className="col-span-full flex h-8 items-center gap-3 border-b border-separator px-3 text-caption text-ink-400"
    >
      <span className="w-8 shrink-0" aria-hidden />
      {columns.map((column) => (
        <button
          key={column.key}
          type="button"
          data-sort-key={column.key}
          onClick={() => onSort(column.key)}
          className={cn('shrink-0 transition-colors hover:text-ink-700', column.className)}
        >
          {column.label}
          {sortKey === column.key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
        </button>
      ))}
    </div>
  )
}

interface ShelfListRowProps {
  book: BookItem
  /** 窄屏（< 560px）：隐藏页数/大小/作者三列，但信息仍挂在 title 上 */
  compact: boolean
  /** 批量选择模式：单击只切换选中 */
  selectMode?: boolean
  selected?: boolean
  /** 与网格共用的卡宽，列表缩略图跟着书库滑块一起缩放 */
  cardWidthPx?: number
  /** roving tabindex：同一列表只有一行进 Tab 序列 */
  tabIndex?: number
  onOpen(book: BookItem, modifiers?: { ctrlKey: boolean; shiftKey: boolean }): void
  onMenu(book: BookItem, x: number, y: number): void
}

/** 空值占位：U+2014 EM DASH（不是连字符，PRD 指定） */
const EMPTY = '—'

/**
 * 一行的完整元信息，窄屏时挂到 `title` 上，保证「隐藏不等于丢信息」。
 *
 * @param book 书
 * @returns 形如 `128 页 · 4.7 GB · 某某 著`
 */
function metaLineOf(book: BookItem): string {
  const pages = book.pageCount === null ? EMPTY : t('common.pages', { count: book.pageCount })
  const size = formatBytes(book.sizeBytes)
  const author = book.author ?? EMPTY
  return `${pages} · ${size} · ${author}`
}

/**
 * 列表行。
 *
 * 包 `memo`：一页最多 100 行，而 `LibraryWorkspace` 里任何 state 变化
 * （搜索框每敲一字、切 selectMode、groupState 变化）都会重渲整片列表，
 * 每行连同各自的 `coverGradient` / `formatBytes` / `useState` 一起重跑。
 * props 全是原语 + `book` 引用 + 两个回调，浅比较足够，不会漏更新。
 *
 * @param props 见 `ShelfListRowProps`
 */
export const ShelfListRow = memo(function ShelfListRow({
  book,
  compact,
  selectMode = false,
  selected = false,
  tabIndex = 0,
  onOpen,
  onMenu
}: ShelfListRowProps): JSX.Element {
  const gradient = coverGradient(book.title)
  const pages = book.pageCount === null ? EMPTY : t('common.pages', { count: book.pageCount })
  const size = formatBytes(book.sizeBytes)
  const author = book.author ?? EMPTY
  const thumbWidth = 28
  const thumbHeight = 38
  const [coverFailed, setCoverFailed] = useState(false)
  const [coverLoaded, setCoverLoaded] = useState(false)
  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      onOpen(book, { ctrlKey: event.ctrlKey || event.metaKey, shiftKey: event.shiftKey })
    },
    [book, onOpen]
  )
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        onOpen(book, { ctrlKey: event.ctrlKey || event.metaKey, shiftKey: event.shiftKey })
      }
    },
    [book, onOpen]
  )
  const handleContextMenu = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault()
      onMenu(book, event.clientX, event.clientY)
    },
    [book, onMenu]
  )
  // 只读已抽好的封面；coverPath 为空时不发请求，避免给 3,500 行制造 404 风暴。
  const coverSrc =
    !coverFailed && (book.coverPath !== null || book.coverCustom != null)
      ? window.reader.coverUrl(book.id)
      : null

  return (
    <div
      data-testid="shelf-list-row"
      data-book-id={book.id}
      data-compact={compact ? 'true' : 'false'}
      /* 窄屏下三列不渲染，信息只在 title 里。原始值也挂在行上，
         断言才能在窄屏态比对「值没丢」而不是比对文案。 */
      data-meta-pages={book.pageCount === null ? 'null' : String(book.pageCount)}
      data-meta-bytes={book.sizeBytes}
      data-meta-author={book.author ?? ''}
      data-meta-author-empty={book.author === null || book.author === undefined ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      role="option"
      aria-selected={selected}
      tabIndex={tabIndex}
      // 窄屏隐藏三列后，整行 hover 仍能看到原值（PRD：隐藏 ≠ 丢信息）
      title={compact ? `${book.title} · ${metaLineOf(book)}` : undefined}
      /* 一屏最多 400 行：让浏览器跳过屏外行的布局与绘制，封面 img 也会随之推迟到滚近再解码。
         行高固定 56px，contain-intrinsic-size 保证滚动条长度不抖动。 */
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 56px' }}
      aria-label={
        selectMode
          ? `${selected ? t('shelf.select.deselect') : t('shelf.select.select')} ${book.title}`
          : book.kind === 'unsupported'
            ? t('shelf.card.unrecognized-title', { title: book.title })
            : t('shelf.card.open-title', { title: book.title })
      }
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onContextMenu={handleContextMenu}
      className={cn(
        'lp-pressable flex h-14 w-full cursor-pointer items-center gap-3 rounded-control border-2 border-ink-900 bg-surface shadow-hard-sm',
        'px-3 py-0 text-left transition-[transform,box-shadow,background-color] duration-hover ease-ios hover:-translate-x-px hover:-translate-y-px hover:shadow-hard',
        book.kind === 'unsupported' && 'bg-cream',
        selected && 'border-accent bg-accent-soft'
      )}
    >
      {selectMode ? (
        <span
          data-testid="book-select-mark"
          className={cn(
            'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2',
            // 勾只在选中时画，颜色也只在选中时上 —— 未选中那格是空圈，
            // 别让它顶着 `text-paper-50` 配 `bg-surface` 这种同色系的组合。
            selected ? 'border-accent bg-accent text-accent-contrast' : 'border-ink-900 bg-surface'
          )}
        >
          {selected ? (
            <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
              <path
                d="m2 6.2 2.5 2.6L10 3.4"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            </svg>
          ) : null}
        </span>
      ) : null}
      {/* 缩略图：固定 28×38，永不参与 flex 收缩（否则长标题会把它压成一条线） */}
      <span
        data-testid="list-cell-thumb"
        data-w={String(thumbWidth)}
        data-h={String(thumbHeight)}
        className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-control text-caption font-semibold text-paper-50/85"
        style={{
          width: `${thumbWidth}px`,
          height: `${thumbHeight}px`,
          backgroundImage: `linear-gradient(150deg, ${gradient.from}, ${gradient.to})`
        }}
        aria-hidden="true"
      >
        <span className={cn('z-0', coverLoaded && 'opacity-0')}>{coverInitial(book.title)}</span>
        {coverSrc !== null ? (
          <img
            data-testid="list-cell-thumb-img"
            src={coverSrc}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            onLoad={() => setCoverLoaded(true)}
            onError={() => setCoverFailed(true)}
            className="absolute inset-0 z-10 h-full w-full object-cover"
          />
        ) : null}
      </span>

      {/* 标题：min-w-0 是关键 —— flex 子项默认 min-width:auto，漏了它 truncate 不生效，
          长标题会把整行撑破（REQ-02.8 的横向溢出就是这么来的） */}
      <span
        data-testid="list-cell-title"
        data-title={book.title}
        className="min-w-0 flex-1 truncate text-callout font-medium text-ink-700"
      >
        {book.title}
      </span>

      {compact ? null : (
        <>
          {/* 三列元信息同时挂 `data-*` 原始值：断言只读原始值，不解析文案。
              文案在 M4 会全量换语种，靠 `2 页` / `5.7 KB` 这类字面量做断言必然假红。 */}
          <span
            data-testid="list-cell-pages"
            data-pages={book.pageCount === null ? 'null' : String(book.pageCount)}
            title={pages}
            className="w-[58px] shrink-0 text-right text-caption tabular-nums text-ink-400"
          >
            {pages}
          </span>
          <span
            data-testid="list-cell-size"
            data-bytes={book.sizeBytes}
            title={size}
            className="w-[68px] shrink-0 text-right text-caption tabular-nums text-ink-400"
          >
            {size}
          </span>
          <span
            data-testid="list-cell-author"
            data-author={book.author ?? ''}
            data-empty={book.author === null || book.author === undefined ? 'true' : 'false'}
            title={author}
            className="w-[96px] shrink-0 truncate text-caption text-ink-400"
          >
            {author}
          </span>
        </>
      )}
    </div>
  )
})

interface VirtualListRowProps {
  book: BookItem
  compact: boolean
  selectMode: boolean
  selected: boolean
  tabIndex: number
  cardWidthPx?: number
  reorderable: boolean
  onOpen: (book: BookItem, modifiers?: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }) => void
  onMenu: (book: BookItem, x: number, y: number) => void
  onReorder?: (draggedId: string, targetId: string) => void
  onLongPress?: (book: BookItem) => void
  /** 虚拟器定位 / 测量用的外层样式 */
  itemStyle: React.CSSProperties
  measureRef: (node: HTMLDivElement | null) => void
  dataIndex: number
}

/**
 * 虚拟列表的单行外壳。
 *
 * 与 ShelfSectionBlock 直出分支里的列表卡片外壳保持一致：长按进入多选、
 * 点击捕获、拖拽放置、拖拽手柄、FocusRing。虚拟列表只改变挂载哪些行，
 * 不改变行内结构、间距与交互。
 */
function VirtualListRow({
  book,
  compact,
  selectMode,
  selected,
  tabIndex,
  cardWidthPx,
  reorderable,
  onOpen,
  onMenu,
  onReorder,
  onLongPress,
  itemStyle,
  measureRef,
  dataIndex
}: VirtualListRowProps): JSX.Element {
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
    }, 500)
  }

  return (
    // 外层只负责虚拟定位与 6px 行间距（paddingBottom 计入测量高度）；
    // 内层外壳与直出分支的 `relative min-w-0` 完全一致，FocusRing / 拖拽手柄
    // 都相对内层定位，不会把行间距算进焦点环。
    <div ref={measureRef} data-index={dataIndex} data-virtual-row={dataIndex} style={itemStyle}>
      <div
        className="relative min-w-0"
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
        <ShelfListRow
          book={book}
          compact={compact}
          selectMode={selectMode}
          selected={selected}
          tabIndex={tabIndex}
          cardWidthPx={cardWidthPx}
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
            className="absolute right-2 top-2 z-20 flex h-8 w-8 cursor-grab items-center justify-center rounded-full border-2 border-ink-900 bg-surface text-ink-700 shadow-hard-sm active:cursor-grabbing"
          >
            <GripIcon size={13} />
          </button>
        ) : null}
      </div>
    </div>
  )
}

export interface ShelfVirtualListProps {
  books: BookItem[]
  compact: boolean
  selectMode: boolean
  selectedIds?: ReadonlySet<string>
  cardWidthPx?: number
  onOpen: (book: BookItem, modifiers?: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }) => void
  onMenu: (book: BookItem, x: number, y: number) => void
  reorderable?: boolean
  onReorder?: (draggedId: string, targetId: string) => void
  onLongPress?: (book: BookItem) => void
}

/**
 * 列表档虚拟化：固定 56px 行高 + 6px 行间距，只挂可视区 + overscan。
 *
 * 行间距放在非末行的 `paddingBottom` 上（与直出 flex `gap: 6px` 视觉一致），
 * 虚拟器测量到的行高含间距；末行不留尾间距，避免分页器前多出 6px。
 */
export function ShelfVirtualList({
  books,
  compact,
  selectMode,
  selectedIds,
  cardWidthPx,
  onOpen,
  onMenu,
  reorderable = false,
  onReorder,
  onLongPress
}: ShelfVirtualListProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null)

  const virtualizer = useVirtualizer({
    count: books.length,
    getScrollElement: () => scrollElement,
    estimateSize: (index) =>
      LIST_ROW_HEIGHT + (index < books.length - 1 ? LIST_ROW_GAP : 0),
    overscan: LIST_VIRTUAL_OVERSCAN
  })

  useLayoutEffect(() => {
    const node = containerRef.current
    if (!node) return
    const scroll = findScrollParent(node)
    setScrollElement(scroll)
    if (scroll === null) return
    const observer = new ResizeObserver(() => {
      // 滚动容器尺寸变化（窗口缩放 / 侧栏折叠）后让虚拟器重算范围。
      virtualizer.measure()
    })
    observer.observe(scroll)
    return () => observer.disconnect()
  }, [virtualizer])

  const virtualItems = virtualizer.getVirtualItems()
  const firstIndex = virtualItems[0]?.index ?? 0

  return (
    <div ref={containerRef} style={{ position: 'relative', height: virtualizer.getTotalSize() }}>
      {virtualItems.map((virtualItem) => {
        const book = books[virtualItem.index]
        if (book === undefined) return null
        const isLast = virtualItem.index === books.length - 1
        return (
          <VirtualListRow
            key={book.id}
            book={book}
            compact={compact}
            selectMode={selectMode}
            selected={selectedIds?.has(book.id) === true}
            tabIndex={virtualItem.index === firstIndex ? 0 : -1}
            cardWidthPx={cardWidthPx}
            reorderable={reorderable}
            onOpen={onOpen}
            onMenu={onMenu}
            onReorder={onReorder}
            onLongPress={onLongPress}
            dataIndex={virtualItem.index}
            measureRef={virtualizer.measureElement}
            itemStyle={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: 0,
              transform: `translateY(${virtualItem.start}px)`,
              paddingBottom: isLast ? 0 : LIST_ROW_GAP
            }}
          />
        )
      })}
    </div>
  )
}


