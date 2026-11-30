import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'

interface ConfirmDialogProps {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  testId?: string
  onConfirm(): void
  onCancel(): void
}

/**
 * 应用内的确认弹窗。
 *
 * 不要再退回 `window.confirm`：那是 Chromium 的系统模态框，标题会显示
 * `@lumenprism/desktop`，按钮是系统字体和系统配色，跟阅读器完全两套视觉。
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel = t('common.ok'),
  cancelLabel = t('common.cancel'),
  danger = false,
  testId = 'confirm-dialog',
  onConfirm,
  onCancel
}: ConfirmDialogProps): JSX.Element {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
        return
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        onConfirm()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onCancel, onConfirm])

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-scrim/25 px-6 backdrop-blur-[2px]"
      data-testid={`${testId}-mask`}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${testId}-title`}
        data-testid={testId}
        className="w-full max-w-[360px] overflow-hidden rounded-2xl border border-surface/80 bg-surface/95 shadow-lift backdrop-blur-xl"
      >
        <div className="px-5 pb-4 pt-5">
          <h3
            id={`${testId}-title`}
            className="text-[15px] font-semibold tracking-tight text-ink-900"
          >
            {title}
          </h3>
          <p className="mt-2 whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-500">
            {message}
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-ink-900/[0.06] bg-ink-900/[0.015] px-4 py-3">
          <button
            type="button"
            data-testid={`${testId}-cancel`}
            onClick={onCancel}
            className="lp-pressable h-8 rounded-lg px-3.5 text-[12.5px] font-medium text-ink-500 transition-colors hover:bg-ink-900/[0.05] hover:text-ink-700"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            data-testid={`${testId}-confirm`}
            onClick={onConfirm}
            className={cn(
              'lp-pressable h-8 rounded-lg px-3.5 text-[12.5px] font-semibold text-white shadow-card transition-opacity hover:opacity-90',
              danger ? 'bg-rose' : 'bg-accent'
            )}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
