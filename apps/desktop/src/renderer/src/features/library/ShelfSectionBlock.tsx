import { memo, useMemo, useRef } from 'react'
import type { BookItem, CoverSizeMode, ShelfFormat } from '@reader/core'
import { isDegradedCardWidth } from '@reader/core'
import { LONG_PRESS_MS } from '../../../../shared/responsive'
import { BookCard } from '@/components/BookCard'
import { FocusRing } from '@/ui'
import { GripIcon } from '@/components/icons'
import { t } from '@/lib/i18n'
import type { SectionPlan } from '@/lib/groupCollapse'
import { ShelfListRow, ShelfVirtualList, shouldVirtualizeList } from './ShelfList'
import { ShelfVirtualGrid, shouldVirtualizeGrid } from './ShelfVirtualGrid'
import { SpineShelf } from './ShelfSpine'
import { SectionHeader } from './ShelfSectionHeader'
import { SECTION_STYLE, shelfCardBoxSize, type ShelfSection } from './shelfGridLayout'
/** `plans` 与 `allSections` 本该等长；万一不同步也不炸，退回「全部展开」。 */
export function FALLBACK_PLAN(key: string): SectionPlan {
  return { key, take: Number.POSITIVE_INFINITY, collapsed: false, full: false }
}

/**
 * Cover Flow 的地面倒影：只给有真实封面的书渲染。
 * 不用 canvas，避免为几张卡再起一个绘制管线；镜像 + 渐隐遮罩已经足够把“立起来”的感觉做出来。
 */
/**
 * 分组区块。组标题跨满一行；几千本书的场景下组内不再做 stagger，避免动画堆积。
 *
 * 包 `memo`：一页可能有几十个分组，任何上层 state 变化（搜索词每敲一字、
 * 切 selectMode、groupState 变化）都不该让整片分组连同组内 100 行一起重渲。
 * props 全是原语 + 稳定引用（`section` 来自 `sectionize` 的 useMemo，
 * `plan` 由 ShelfGrid 走稳定数组），浅比较足够。
 */
export const SectionBlock = memo(function SectionBlock({
  section,
  plan,
  total,
  part,
  parts,
  bytes,
  showHeader,
  layout,
  coverSizeMode,
  cardWidthPx,
  cardBoxWidthPx,
  gridColumns,
  gridGapX,
  gridGapY,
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
  onReorder,
  onLongPress
}: {
  section: ShelfSection
  plan: SectionPlan
  total: number
  /** 目录分页：当前是这一组的第几片（1 基），非目录 / 未切分时为 undefined */
  part?: number
  /** 目录分页：这一组一共几片 */
  parts?: number
  /** 本组总字节（REQ-03.2：恒有值，见 SectionHeader 的注释） */
  bytes: number
  showHeader: boolean
  layout: ShelfFormat
  /** 封面尺寸模式（REQ-18） */
  coverSizeMode: CoverSizeMode
  /** 当前卡宽（px，REQ-17）：挂到卡上做 data 钩子 + 驱动极小卡宽降级 */
  cardWidthPx: number
  /** 网格实际列宽（px）：固定卡片外框高度按它算，而不是按 minmax 的下限 */
  cardBoxWidthPx: number
  /** 网格当前列数（ShelfGrid 实测）；用于按「本数 > 列数×2」决定是否虚拟化。0=未测量 */
  gridColumns?: number
  /** 网格列/行间距（触控档与桌面不同），透传给虚拟网格；缺省走桌面常量 */
  gridGapX?: number
  gridGapY?: number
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
  onLongPress(book: BookItem): void
}): JSX.Element | null {
  const pressTimer = useRef<number | null>(null)
  const longPressed = useRef(false)
  // take 可能是 Infinity（没有预算限制的兜底），slice 会自己截到数组长度
  const shown = useMemo(() => section.books.slice(0, plan.take), [plan.take, section.books])

  /**
   * 网格（平铺 / 目录）按「本数 > 列数 × 2」触发：一页 100 本、6 列时必然
   * 虚拟化；每组只有几本的目录小分组仍走直出，DOM 与交互不变。
   * gridColumns 未测量（首帧）时 shouldVirtualizeGrid 内部退回旧的 300 阈值。
   */
  const gridVirtual =
    (layout === 'flat' || layout === 'folder') &&
    shouldVirtualizeGrid(shown.length, gridColumns ?? 0)
  /** 列表按固定行数阈值触发（见 ShelfList.LIST_VIRTUAL_THRESHOLD）。 */
  const listVirtual = layout === 'list' && shouldVirtualizeList(shown.length)

  const cancelPress = (): void => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current)
      pressTimer.current = null
    }
  }

  const startPress = (book: BookItem): void => {
    cancelPress()
    longPressed.current = false
    pressTimer.current = window.setTimeout(() => {
      longPressed.current = true
      onLongPress(book)
    }, LONG_PRESS_MS)
  }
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
        part={part}
        parts={parts}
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
        part={part}
        parts={parts}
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
          part={part}
          parts={parts}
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
      {layout === 'spine' ? (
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
      ) : gridVirtual ? (
        <div
          data-section={section.key}
          data-rendered={shown.length}
          data-virtualized="true"
          style={{ gridColumn: '1 / -1' }}
        >
          <ShelfVirtualGrid
            books={shown}
            cardWidthPx={cardWidthPx}
            cardBoxWidthPx={cardBoxWidthPx}
            columns={gridColumns}
            columnGap={gridGapX}
            rowGap={gridGapY}
            coverSizeMode={coverSizeMode}
            tagNamesOf={tagNamesOf}
            selectMode={selectMode}
            selectedIds={selectedIds}
            onOpen={onOpen}
            onMenu={onMenu}
            onLongPress={onLongPress}
            reorderable={reorderable}
            onReorder={onReorder}
          />
        </div>
      ) : listVirtual ? (
        <div
          data-section={section.key}
          data-rendered={shown.length}
          data-virtualized="true"
          style={{ width: '100%' }}
        >
          <ShelfVirtualList
            books={shown}
            compact={compactList}
            selectMode={selectMode}
            selectedIds={selectedIds}
            cardWidthPx={cardWidthPx}
            onOpen={onOpen}
            onMenu={onMenu}
            reorderable={reorderable}
            onReorder={onReorder}
            onLongPress={onLongPress}
          />
        </div>
      ) : (
        <div data-section={section.key} data-rendered={shown.length} style={SECTION_STYLE}>
          {shown.map((book, bookIndex) => {
            const tagNames = tagNamesOf(book)
            const box =
              layout === 'flat' || layout === 'folder'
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
              onPointerDown={() => startPress(book)}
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
                {layout === 'list' ? (
                  <ShelfListRow
                    book={book}
                    compact={compactList}
                    tabIndex={bookIndex === 0 ? 0 : -1}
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
                    tabIndex={bookIndex === 0 ? 0 : -1}
                    onOpen={onOpen}
                    onMenu={onMenu}
                  />
                )}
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
          })}
        </div>
      )}
    </>
  )
})



