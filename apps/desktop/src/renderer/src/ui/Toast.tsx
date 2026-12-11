import { useEffect } from 'react'
import { cn } from '@/lib/cn'
import { runToastAction } from '@/lib/toastActions'
import { Button } from './Button'
import { Icon } from './icons'
import type { IconName } from './icons'
import type { ToastMessage } from './types'

const TONE_ICON: Record<NonNullable<ToastMessage['tone']>, IconName> = {
  neutral: 'info',
  success: 'check',
  warning: 'warning',
  danger: 'warning'
}

export interface ToastProps {
  toast: ToastMessage
  onDismiss: (id: string) => void
}

/** 单条 Toast：状态语义，不抢焦点；动作按钮可 Tab 到。 */
export function Toast({ toast, onDismiss }: ToastProps): JSX.Element {
  return (
    <div
      role={toast.tone === 'danger' ? 'alert' : 'status'}
      aria-live={toast.tone === 'danger' ? 'assertive' : 'polite'}
      className={cn(
        'lp-toast-enter pointer-events-auto flex w-80 items-center gap-3 rounded-panel border-2 border-ink-900',
        'bg-surface px-3 py-2.5 shadow-l2'
      )}
    >
      <span
        className={cn(
          'flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
          toast.tone === 'danger'
            ? 'bg-rose-soft text-rose'
            : toast.tone === 'warning'
              ? 'bg-amber-soft text-amber-deep'
              : toast.tone === 'success'
                ? 'bg-green-soft text-green-deep'
                : 'bg-fill text-ink-500'
        )}
      >
        <Icon name={TONE_ICON[toast.tone ?? 'neutral']} size={16} />
      </span>
      <span className="min-w-0 flex-1 text-callout text-ink-700">{toast.message}</span>
      {toast.actions?.length ? (
        <span className="flex shrink-0 items-center gap-1">
          {toast.actions.map((action) => (
            <Button
              key={action.actionId}
              size="sm"
              variant="quiet"
              onClick={() => {
                runToastAction(action.actionId)
                onDismiss(toast.id)
              }}
            >
              {action.label}
            </Button>
          ))}
        </span>
      ) : toast.action ? (
        <Button
          size="sm"
          variant="quiet"
          onClick={() => {
            if (toast.action !== undefined) runToastAction(toast.action.actionId)
            onDismiss(toast.id)
          }}
        >
          {toast.action.label}
        </Button>
      ) : null}
    </div>
  )
}

export interface ToastViewportProps {
  toasts: ToastMessage[]
  onDismiss: (id: string) => void
  label: string
}

/** 右下角堆叠；最多 3 条由 store 控制，这里只负责计时。 */
export function ToastViewport({ toasts, onDismiss, label }: ToastViewportProps): JSX.Element {
  useEffect(() => {
    const timers = toasts
      .filter((toast) => (toast.duration ?? 4000) > 0)
      .map((toast) =>
        window.setTimeout(() => onDismiss(toast.id), toast.duration ?? 4000)
      )
    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [toasts, onDismiss])

  return (
    <div
      aria-label={label}
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex flex-col items-end gap-2"
    >
      {toasts.map((toast) => (
        <Toast key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  )
}
