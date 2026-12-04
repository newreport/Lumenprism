import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { IconButton } from './IconButton'
import { useFocusTrap } from './focus'

export interface DialogProps {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  children?: ReactNode
  actions?: ReactNode
  /** alertdialog 用于删除 / 覆盖这类不可逆确认。 */
  tone?: 'default' | 'danger'
  closeLabel: string
  dismissOnBackdrop?: boolean
  /** 栈下层保持挂载但不可交互；只有栈顶为 true。 */
  interactive?: boolean
  testId?: string
}

/**
 * 对话框：模态焦点陷阱 + Esc + 归还焦点。
 * 关闭按钮永远存在；危险操作不默认聚焦「确认」，避免回车误触。
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  actions,
  tone = 'default',
  closeLabel = 'Close',
  dismissOnBackdrop = true,
  interactive = true,
  testId
}: DialogProps): JSX.Element | null {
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
    <div ref={root} aria-hidden={!interactive || undefined} className="fixed inset-0 z-40 grid place-items-center p-page">
      <button
        type="button"
        aria-label={closeLabel}
        tabIndex={-1}
        onClick={() => {
          if (dismissOnBackdrop) onClose()
        }}
        className="absolute inset-0 bg-scrim/40"
      />
      <div
        ref={panel}
        data-testid={testId}
        role={tone === 'danger' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={`${title}-dialog-title`}
        aria-describedby={description ? `${title}-dialog-desc` : undefined}
        tabIndex={-1}
        className={cn(
          'lp-dialog-enter relative w-[26rem] max-w-full rounded-dialog border border-separator bg-surface p-5 shadow-l3',
          'focus-visible:outline-none'
        )}
      >
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 id={`${title}-dialog-title`} className="lp-type-title-2 text-ink-900">
              {title}
            </h2>
            {description ? (
              <p id={`${title}-dialog-desc`} className="mt-1.5 text-callout text-ink-500">
                {description}
              </p>
            ) : null}
          </div>
          <IconButton icon="close" label={closeLabel} size="sm" onClick={onClose} />
        </div>
        {children ? <div className="mt-4 text-body text-ink-700">{children}</div> : null}
        {actions ? <div className="mt-5 flex items-center justify-end gap-2">{actions}</div> : null}
      </div>
    </div>
  )
}
