import { useCallback, useRef, useState } from 'react'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import type { ReaderHandle } from '@/reader/shared/types'

/** HUD / 桌面底栏共用的页码 + 百分比指示。 */
export function ReaderPageIndicator({
  pageIndex,
  pageCount,
  percent
}: {
  pageIndex: number
  pageCount: number
  percent: number
}): JSX.Element {
  return (
    <>
      <div
        data-lp-reader-slot="page"
        className="lp-reader-page-indicator lp-hud-page-label flex shrink-0 flex-col items-center justify-center leading-none"
        title={t('reader.page-progress', { pageIndex: pageIndex + 1, pageCount: pageCount })}
      >
        <span className="text-callout font-semibold tabular-nums text-ink-900">
          {pageIndex + 1}
        </span>
        <span className="mt-0.5 text-caption tabular-nums text-ink-400">/ {pageCount}</span>
      </div>
      <span className="lp-reader-page-percent w-9 shrink-0 text-caption font-semibold tabular-nums text-ink-500">
        {percent}%
      </span>
    </>
  )
}

/**
 * 底部进度条：拖拽跳页 + 键盘左右翻页。
 * barRef / scrubbing / seek 只服务本控件，随组件一起内聚。
 */
export function ReaderProgressSlider({
  pageCount,
  pageIndex,
  percent,
  readerRef
}: {
  pageCount: number
  pageIndex: number
  percent: number
  readerRef: React.RefObject<ReaderHandle | null>
}): JSX.Element {
  const barRef = useRef<HTMLDivElement | null>(null)
  const [scrubbing, setScrubbing] = useState(false)
  const scrubbingRef = useRef(false)

  const seek = useCallback(
    (clientX: number) => {
      const node = barRef.current
      if (!node || pageCount <= 1) return
      const rect = node.getBoundingClientRect()
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
      readerRef.current?.goTo(Math.round(ratio * (pageCount - 1)))
    },
    // readerRef 是稳定 ref，依赖与原实现保持一致：仅 pageCount 变化时重建。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pageCount]
  )

  return (
    <div
      ref={barRef}
      role="slider"
      aria-label={t('reader.progress')}
      aria-valuemin={1}
      aria-valuemax={pageCount}
      aria-valuenow={pageIndex + 1}
      tabIndex={0}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        scrubbingRef.current = true
        setScrubbing(true)
        seek(event.clientX)
      }}
      onPointerMove={(event) => {
        if (scrubbingRef.current) seek(event.clientX)
      }}
      onPointerUp={() => {
        scrubbingRef.current = false
        setScrubbing(false)
      }}
      onPointerCancel={() => {
        scrubbingRef.current = false
        setScrubbing(false)
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight') readerRef.current?.next()
        if (event.key === 'ArrowLeft') readerRef.current?.prev()
      }}
      className="group relative h-9 flex-1 cursor-pointer touch-none select-none"
    >
      <span
        data-lp-reader-progress-track
        className="absolute inset-x-0 top-1/2 h-[5px] -translate-y-1/2 rounded-pill bg-cream"
      />
      <span
        data-lp-reader-progress-fill
        className="absolute left-0 top-1/2 h-[5px] -translate-y-1/2 rounded-pill bg-accent transition-[width] duration-150"
        style={{ width: `${pageCount > 1 ? Math.max(1.5, percent) : 100}%` }}
      />
      <span
        className={cn(
          'lp-hover-reveal absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-pill border-2 border-ink-900 bg-surface transition-[opacity,transform] duration-150',
          scrubbing ? 'scale-110 opacity-100' : 'opacity-0 group-hover:opacity-100'
        )}
        style={{ left: `${pageCount > 1 ? percent : 100}%` }}
      />
    </div>
  )
}
