import { useRef, useState } from 'react'
import { t } from '@/lib/i18n'
import { ZOOM_MAX_PERCENT, ZOOM_MIN_PERCENT } from '../readerShellConstants'

export interface TouchReaderZoomSliderProps {
  zoomPercent: number
  applyZoomPercent: (next: number) => void
  persistZoomNow: () => void
  bumpChrome: () => void
  zoomControlRef?: { current: HTMLDivElement | null }
  setZoomControlMounted?: (mounted: boolean) => void
}

/**
 * 触控缩放滑块（WP-D）：纯滑块，删除 −/+ 按钮。
 * 拖动中只显示草稿百分比（气泡），松手才提交缩放并持久化。
 * 保留 data-testid="zoom-slider" / data-zoom / role=slider 契约。
 */
export function TouchReaderZoomSlider({
  zoomPercent,
  applyZoomPercent,
  persistZoomNow,
  bumpChrome,
  zoomControlRef,
  setZoomControlMounted
}: TouchReaderZoomSliderProps): JSX.Element {
  const [draft, setDraft] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const shown = draft ?? zoomPercent

  const commit = (): void => {
    if (draft !== null) {
      applyZoomPercent(draft)
      persistZoomNow()
      bumpChrome()
    }
    setDraft(null)
    setDragging(false)
  }

  return (
    <div
      ref={(node) => {
        rootRef.current = node
        if (zoomControlRef) zoomControlRef.current = node
        setZoomControlMounted?.(node !== null)
      }}
      role="slider"
      data-testid="zoom-slider"
      data-zoom={zoomPercent}
      data-lp-reader-zoom="touch"
      aria-label={t('reader.zoom')}
      aria-valuemin={ZOOM_MIN_PERCENT}
      aria-valuemax={ZOOM_MAX_PERCENT}
      aria-valuenow={shown}
      aria-valuetext={`${shown}%`}
      className="lp-t-reader-zoom"
    >
      <input
        type="range"
        className="lp-t-reader-range"
        min={ZOOM_MIN_PERCENT}
        max={ZOOM_MAX_PERCENT}
        step={1}
        value={shown}
        aria-label={t('reader.zoom')}
        data-testid="reader-zoom-range"
        onChange={(event) => {
          setDraft(Number(event.target.value))
          setDragging(true)
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span className="lp-t-reader-zoom-value" data-testid="zoom-value">
        {shown}%
      </span>
      {dragging ? (
        <span className="lp-t-reader-zoom-bubble" aria-hidden="true">
          {shown}%
        </span>
      ) : null}
    </div>
  )
}
