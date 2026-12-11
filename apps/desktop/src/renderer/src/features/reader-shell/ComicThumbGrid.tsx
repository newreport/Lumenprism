import { useRef } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { cn } from '@/lib/cn'

/**
 * 漫画缩略图：4 列虚拟网格。
 *
 * 不能再用「只画前 120 页」的硬上限：缩略图格子高度固定，虚拟化只挂视口附近的行，
 * 1000 页也只解码可见的十几张，滚到最后一页仍然是同一个组件。
 */
const CELL_W = 68
const CELL_H = 92
const CAPTION = 16
const GAP = 8

export function ComicThumbGrid({
  pageCount,
  current,
  pageUrl,
  goTo
}: {
  pageCount: number
  current: number
  pageUrl(index: number): string
  goTo(index: number): void
}): JSX.Element {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const columns = 4
  const rowSize = CELL_H + CAPTION + GAP
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: pageCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowSize,
    overscan: 4,
    lanes: columns
  })

  return (
    <div ref={scrollRef} data-testid="comic-thumb-grid" data-columns={columns} className="h-full overflow-y-auto">
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((item) => {
          const index = item.index
          if (index >= pageCount) return null
          const active = index === current
          return (
            <div
              key={item.key}
              data-index={item.index}
              className="absolute left-0 top-0"
              style={{
                width: CELL_W,
                height: rowSize,
                transform: `translateY(${item.start}px) translateX(${item.lane * (CELL_W + GAP)}px)`
              }}
            >
              <button
                type="button"
                data-testid="comic-thumb"
                data-page={index}
                data-active={active ? 'true' : 'false'}
                aria-current={active ? 'page' : undefined}
                onClick={() => goTo(index)}
                className={cn(
                  'flex h-[92px] w-full items-center justify-center overflow-hidden rounded-sub border-2 bg-cream',
                  active ? 'border-accent' : 'border-ink-900/20 hover:border-ink-900'
                )}
              >
                <img src={pageUrl(index)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
              </button>
              <span className={cn('mt-1 block text-center text-caption tabular-nums', active ? 'font-semibold text-ink-900' : 'text-ink-400')}>
                {index + 1}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
