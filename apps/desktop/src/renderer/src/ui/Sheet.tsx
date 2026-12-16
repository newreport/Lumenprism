import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { useFocusTrap } from './focus'

export interface SheetProps {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  side?: 'bottom' | 'right'
  children: ReactNode
  footer?: ReactNode
  /** 允许点遮罩关闭；默认 true。有未保存内容时由调用方传 false。 */
  dismissOnBackdrop?: boolean
  /** 右抽屉宽度；详情面板按规格书用 360。 */
  width?: number
  /** 栈下层保持挂载但不可交互；只有栈顶为 true。 */
  interactive?: boolean
}

/**
 * 抽屉：模态语义，打开即锁焦点，Esc 关闭，关闭归还焦点。
 * 只动 transform / opacity；底角 16，右抽屉右侧不留圆角。
 */
export function Sheet({
  open,
  onClose,
  title,
  description,
  side = 'bottom',
  children,
  footer,
  dismissOnBackdrop = true,
  width,
  interactive = true
}: SheetProps): JSX.Element | null {
  const panel = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  useFocusTrap({ active: open && interactive, containerRef: panel, onEscape: onClose })

  useEffect(() => {
    if (!root.current) return
    if (interactive) root.current.removeAttribute('inert')
    else root.current.setAttribute('inert', '')
  }, [interactive])

  if (!open) return null

  return (
    <div ref={root} aria-hidden={!interactive || undefined} className="fixed inset-0 z-40">
      <button
        type="button"
        aria-label={title}
        tabIndex={-1}
        onClick={() => {
          if (dismissOnBackdrop) onClose()
        }}
        className="absolute inset-0 bg-scrim/40"
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        aria-describedby={description ? `${title}-sheet-desc` : undefined}
        tabIndex={-1}
        style={side === 'right' && width ? { width } : undefined}
        className={cn(
          'lp-sheet-enter lp-sheet-panel absolute flex flex-col border-2 border-ink-900 bg-surface shadow-l3',
          side === 'bottom'
            ? 'lp-sheet-bottom inset-x-0 bottom-0 max-h-[calc(var(--lp-vh)*0.85)] rounded-t-sheet border-t-2 px-page pb-4 pt-3'
            : 'lp-sheet-right inset-y-0 right-0 w-80 rounded-l-sheet border-l-2 px-4 py-5'
        )}
      >
        <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-fill-strong" data-side={side} hidden={side === 'right'} />
        <div className="lp-sheet-header flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-title-2 text-ink-900">{title}</h2>
            {description ? (
              <p id={`${title}-sheet-desc`} className="mt-1 text-callout text-ink-500">
                {description}
              </p>
            ) : null}
          </div>
        </div>
        <div
          data-lp-scroll
          className="lp-sheet-body mt-3 min-h-0 flex-1 overflow-y-auto lp-scroll"
        >
          {children}
        </div>
        {footer ? (
          <div className="lp-sheet-footer mt-4 flex items-center justify-end gap-2">{footer}</div>
        ) : null}
      </div>
    </div>
  )
}
