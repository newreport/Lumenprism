import { IconButton } from '@/ui'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { useTouchLayout } from '@/lib/useLayoutTier'
import { TouchReaderZoomSlider } from './touch/TouchReaderZoomSlider'
import {
  ZOOM_BUTTON_STEP,
  ZOOM_MAX_PERCENT,
  ZOOM_MIN_PERCENT,
  ZOOM_PERCENT_STEP
} from './readerShellConstants'

interface ReaderZoomControlProps {
  zoomPercent: number
  zoomEditing: boolean
  zoomDraft: string
  zoomDragging: boolean
  zoomControlRef: { current: HTMLDivElement | null }
  zoomInputRef: { current: HTMLInputElement | null }
  zoomPercentRef: { current: number }
  setZoomControlMounted: React.Dispatch<React.SetStateAction<boolean>>
  setZoomDraft: React.Dispatch<React.SetStateAction<string>>
  setZoomEditing: React.Dispatch<React.SetStateAction<boolean>>
  commitZoomDraft: () => void
  handleZoomPointerDown: (event: React.PointerEvent<HTMLSpanElement>) => void
  handleZoomPointerMove: (event: React.PointerEvent<HTMLSpanElement>) => void
  endZoomDrag: (event: React.PointerEvent<HTMLSpanElement>) => void
  applyZoomPercent: (next: number) => void
  persistZoomNow: () => void
  bumpChrome: () => void
}

/**
 * 缩放胶囊（桌面底栏 / 触控抽屉共用）。从 ReaderShell.tsx 机械抽取；
 * 状态、滚轮 / 拖动 / 输入逻辑与 effect 仍在主组件，事件顺序不变。
 */
export function ReaderZoomControl({
  zoomPercent,
  zoomEditing,
  zoomDraft,
  zoomDragging,
  zoomControlRef,
  zoomInputRef,
  zoomPercentRef,
  setZoomControlMounted,
  setZoomDraft,
  setZoomEditing,
  commitZoomDraft,
  handleZoomPointerDown,
  handleZoomPointerMove,
  endZoomDrag,
  applyZoomPercent,
  persistZoomNow,
  bumpChrome
}: ReaderZoomControlProps): JSX.Element {
  // WP-D：触控档使用纯滑块（删除 −/+），桌面档保持原胶囊与拖动/输入逻辑。
  const touchLayout = useTouchLayout()
  if (touchLayout) {
    return (
      <TouchReaderZoomSlider
        zoomPercent={zoomPercent}
        applyZoomPercent={applyZoomPercent}
        persistZoomNow={persistZoomNow}
        bumpChrome={bumpChrome}
        zoomControlRef={zoomControlRef}
        setZoomControlMounted={setZoomControlMounted}
      />
    )
  }

  return (

    <div
      ref={(node) => {
        zoomControlRef.current = node
        setZoomControlMounted((previous) =>
          previous === (node !== null) ? previous : node !== null
        )
      }}
      role="slider"
      data-testid="zoom-slider"
      data-zoom={zoomPercent}
      aria-label={t('reader.zoom')}
      aria-valuemin={ZOOM_MIN_PERCENT}
      aria-valuemax={ZOOM_MAX_PERCENT}
      aria-valuenow={zoomPercent}
      aria-valuetext={`${zoomPercent}%`}
      tabIndex={0}
      title={t('reader.zoom.hint')}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
          event.preventDefault()
          // 阻止冒泡：ReaderShell 的 window 监听器会把 ← / → 当成翻页
          event.stopPropagation()
          applyZoomPercent(zoomPercentRef.current - ZOOM_PERCENT_STEP)
          persistZoomNow()
          return
        }
        if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
          event.preventDefault()
          event.stopPropagation()
          applyZoomPercent(zoomPercentRef.current + ZOOM_PERCENT_STEP)
          persistZoomNow()
          return
        }
        if (event.key === 'Home') {
          event.preventDefault()
          event.stopPropagation()
          applyZoomPercent(ZOOM_MIN_PERCENT)
          persistZoomNow()
          return
        }
        if (event.key === 'End') {
          event.preventDefault()
          event.stopPropagation()
          applyZoomPercent(ZOOM_MAX_PERCENT)
          persistZoomNow()
        }
      }}
      className="relative flex h-9 shrink-0 items-center gap-1 rounded-pill border-2 border-ink-900 bg-surface px-1 text-ink-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <IconButton
        icon="minus"
        label={t('reader.zoom.out')}
        size="md"
        variant="solid"
        className="border-transparent"
        data-testid="reader-zoom-decrease"
        disabled={zoomPercent <= ZOOM_MIN_PERCENT}
        onClick={() => {
          applyZoomPercent(zoomPercentRef.current - ZOOM_BUTTON_STEP)
          persistZoomNow()
          bumpChrome()
        }}
      />

      {zoomEditing ? (
        <input
          ref={zoomInputRef}
          data-testid="zoom-input"
          type="text"
          inputMode="numeric"
          aria-label={t('reader.zoom.percent')}
          value={zoomDraft}
          onChange={(event) => setZoomDraft(event.target.value)}
          onBlur={commitZoomDraft}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              commitZoomDraft()
              return
            }
            if (event.key === 'Escape') {
              // Esc = 取消，还原到编辑前的值（REQ-10.3）
              event.preventDefault()
              event.stopPropagation()
              setZoomEditing(false)
            }
          }}
          className="w-[44px] rounded-pill border-2 border-ink-900 bg-cream px-1 text-center text-caption font-semibold tabular-nums text-ink-900 outline-none"
        />
      ) : (
        <span
          data-testid="zoom-value"
          onPointerDown={handleZoomPointerDown}
          onPointerMove={handleZoomPointerMove}
          onPointerUp={endZoomDrag}
          onPointerCancel={endZoomDrag}
          onDoubleClick={() => {
            applyZoomPercent(100)
            persistZoomNow()
          }}
          className={cn(
            'min-w-[44px] cursor-ew-resize touch-none select-none text-center text-caption font-semibold tabular-nums text-ink-700 transition-colors hover:text-ink-900',
            zoomDragging && 'text-ink-900'
          )}
        >
          {zoomPercent}%
        </span>
      )}

      {zoomDragging ? (
        <span className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 rounded-pill border-2 border-ink-900 bg-surface px-2 py-0.5 text-caption font-semibold tabular-nums text-ink-900 shadow-hard-sm">
          {zoomPercent}%
        </span>
      ) : null}

      <IconButton
        icon="plus"
        label={t('reader.zoom.in')}
        size="md"
        variant="solid"
        className="border-transparent"
        data-testid="reader-zoom-increase"
        disabled={zoomPercent >= ZOOM_MAX_PERCENT}
        onClick={() => {
          applyZoomPercent(zoomPercentRef.current + ZOOM_BUTTON_STEP)
          persistZoomNow()
          bumpChrome()
        }}
      />
    </div>
  )
}

