import { useEffect, useRef, useState } from 'react'
import type { BookItem, CoverSizeMode } from '@reader/core'
import { BookCard } from '@/components/BookCard'
import { coverSrcWithDisplay } from '@/lib/coverDisplay'
import { t } from '@/lib/i18n'
function CoverFlowReflection({ book, width }: { book: BookItem; width: number }): JSX.Element | null {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  if (book.coverPath == null && book.coverCustom == null) return null
  const src = coverSrcWithDisplay(window.reader.coverUrl(book.id), book.coverCustom ?? undefined)
  return (
    <div
      aria-hidden
      className="lp-coverflow-reflection pointer-events-none absolute left-0 top-full mt-1 overflow-hidden rounded-xl2 opacity-35"
      style={{
        width,
        height: Math.round(width * 0.48),
        transform: 'scaleY(-1)'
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
export function CoverFlowShelf({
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
  const dragRef = useRef<{ x: number; pointerId: number } | null>(null)
  const [, setBoxWidth] = useState(0)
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
  /**
   * 卡片宽度跟着箱体走，但有上限；高度必须一起算。
   * 原来舞台固定 340px，宽屏卡宽 280 时 2:3 封面自己就 420px 高，
   * 卡片下半截被 overflow-hidden 裁掉 —— 看起来就像「外面空、里面窄」。
   */
  const activeHeightTarget =
    typeof window === 'undefined' ? 0 : Math.round(window.innerHeight * 0.6)
  const cardWidth = Math.round(
    Math.max(
      180,
      Math.min(
        460,
        cardWidthPx * 1.9,
        activeHeightTarget > 0 ? activeHeightTarget / 1.5 : Number.POSITIVE_INFINITY
      )
    )
  )
  const gap = Math.round(cardWidth * 0.58)
  const stageHeight = Math.round(cardWidth * 1.5 + 148)
  /**
   * 固定窗口按卡宽收缩：卡越大，同时铺开的书越少；否则 200% 时会挤出箱体。
   */
  const windowSize = 11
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
      tabIndex={0}
      role="listbox"
      aria-label={t('coverflow.label')}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          const step = event.key === 'ArrowRight' ? 1 : -1
          setActive((value) => Math.max(0, Math.min(books.length - 1, value + step)))
        }
        if (event.key === 'Enter' && current) onOpen(current)
      }}
      onPointerDown={(event) => {
        dragRef.current = { x: event.clientX, pointerId: event.pointerId }
        event.currentTarget.setPointerCapture?.(event.pointerId)
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        const dx = event.clientX - drag.x
        if (Math.abs(dx) < 48) return
        setActive((value) =>
          Math.max(0, Math.min(books.length - 1, value + (dx < 0 ? 1 : -1)))
        )
        dragRef.current = { x: event.clientX, pointerId: event.pointerId }
      }}
      onPointerUp={() => {
        dragRef.current = null
      }}
      onPointerCancel={() => {
        dragRef.current = null
      }}
      data-testid="coverflow-shelf"
      data-coverflow-3d="true"
      data-coverflow-card-width={cardWidth}
      className="lp-coverflow-stage relative w-full overflow-hidden rounded-xl border border-ink-900/[0.05] pb-2.5"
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
              role="option"
              aria-selected={delta === 0}
              aria-label={book.title}
              data-coverflow-delta={delta}
              className="lp-coverflow-card absolute left-1/2 top-[42%]"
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
                className={delta === 0 ? 'lp-coverflow-shadow-active relative' : 'lp-coverflow-shadow-side relative'}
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
                  tabIndex={delta === 0 ? 0 : -1}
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
          <div className="flex items-center justify-center gap-2 text-caption text-ink-400">
            <span className="max-w-[52%] truncate">{current.title}</span>
            <span className="shrink-0 tabular-nums">
              {active + 1} / {books.length}
            </span>
          </div>
        ) : null}
        {books.length > 1 ? (
          <div className="mt-1 flex items-center gap-2" data-testid="coverflow-slider">
            <span className="w-8 shrink-0 text-right text-caption tabular-nums text-ink-300">{active + 1}</span>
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
            <span className="w-8 shrink-0 text-caption tabular-nums text-ink-300">{books.length}</span>
          </div>
        ) : null}
        <p className="mt-1 text-center text-caption text-ink-300">{t('coverflow.wheel-hint')}</p>
      </div>
    </div>
  )
}



