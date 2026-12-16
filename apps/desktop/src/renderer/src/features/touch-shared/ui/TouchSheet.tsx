import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/cn'
import { useReducedMotion, TOUCH_MOTION } from './motion'

export interface TouchSheetProps {
  open: boolean
  onClose: () => void
  title?: ReactNode
  /** 标题右侧操作（如「完成」）。 */
  headerAction?: ReactNode
  children: ReactNode
  footer?: ReactNode
  /** 强制宽窗居中面板；默认由 CSS 按树 / 视口决定（手机底部、平板宽窗居中）。 */
  wide?: boolean
  /** 显示顶部拖拽条（默认 true；宽窗居中面板可关）。 */
  dragHandle?: boolean
  testId?: string
  ariaLabel?: string
  /** 内容区是否内部滚动（默认 true；长列表 / 表单需要）。 */
  scrollable?: boolean
}

/**
 * 触控弹层（DESIGN-TOUCH §6）：
 * - 紧凑窗：底部 sheet（拖拽条、按内容收紧、长内容内部滚动）；
 * - 宽窗：居中面板（CSS 媒体查询在平板宽窗自动切换，不换树不重挂）；
 * - overlay 不重排页面（fixed 定位）；Esc 关闭；打开时焦点进入面板。
 *
 * 不使用 @/ui 的 Sheet：那个是桌面对话框语义；这里要拖拽条 + 内容收紧 +
 * 宽窗居中，且样式全部走触控令牌。
 */
export function TouchSheet({
  open,
  onClose,
  title,
  headerAction,
  children,
  footer,
  wide = false,
  dragHandle = true,
  testId,
  ariaLabel,
  scrollable = true
}: TouchSheetProps): JSX.Element | null {
  const reduced = useReducedMotion()
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [dragOffset, setDragOffset] = useState(0)
  const dragStartY = useRef<number | null>(null)

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    const focusTimer = window.setTimeout(() => {
      panelRef.current?.querySelector<HTMLElement>('[data-autofocus], button, input, select, textarea')?.focus()
    }, reduced ? 0 : TOUCH_MOTION.base)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.clearTimeout(focusTimer)
    }
  }, [open, onClose, reduced])

  if (!open) return null

  const onHandlePointerDown = (event: React.PointerEvent<HTMLButtonElement>): void => {
    dragStartY.current = event.clientY
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onHandlePointerMove = (event: React.PointerEvent<HTMLButtonElement>): void => {
    if (dragStartY.current === null) return
    setDragOffset(Math.max(0, event.clientY - dragStartY.current))
  }
  const onHandlePointerUp = (event: React.PointerEvent<HTMLButtonElement>): void => {
    const shouldClose = dragOffset > 72
    dragStartY.current = null
    setDragOffset(0)
    if (shouldClose) onClose()
    event.currentTarget.releasePointerCapture(event.pointerId)
  }

  return createPortal(
    <div
      className="lp-t-sheet-overlay"
      data-testid={testId ? `${testId}-overlay` : undefined}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel ?? (typeof title === 'string' ? title : undefined)}
        data-testid={testId}
        data-lp-touch-sheet="true"
        data-lp-sheet-wide={wide ? 'true' : undefined}
        className={cn('lp-t-sheet', wide && 'lp-t-sheet--wide')}
        style={
          dragOffset > 0
            ? { transform: `translateY(${dragOffset}px)`, transition: 'none' }
            : undefined
        }
      >
        {dragHandle ? (
          <button
            type="button"
            className="lp-t-sheet-handle"
            aria-label={ariaLabel ?? 'close'}
            onPointerDown={onHandlePointerDown}
            onPointerMove={onHandlePointerMove}
            onPointerUp={onHandlePointerUp}
            onPointerCancel={() => {
              dragStartY.current = null
              setDragOffset(0)
            }}
          >
            <span className="lp-t-sheet-handle-bar" aria-hidden="true" />
          </button>
        ) : null}

        {title !== undefined || headerAction !== undefined ? (
          <div className="lp-t-sheet-header">
            <h2 className="lp-t-sheet-title">{title}</h2>
            {headerAction !== undefined ? (
              <div className="lp-t-sheet-header-action">{headerAction}</div>
            ) : null}
          </div>
        ) : null}

        <div className={cn('lp-t-sheet-body', !scrollable && 'lp-t-sheet-body--tight')}>
          {children}
        </div>

        {footer !== undefined ? <div className="lp-t-sheet-footer">{footer}</div> : null}
      </div>
    </div>,
    document.body
  )
}
