import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { useLayoutTier } from '@/lib/useLayoutTier'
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
  /**
   * 触控档：底部组的第一条。视口在触控档是上下两段的弹性容器，
   * 这条用 margin-top:auto 把所有非 info 提示压到安全区之上。
   */
  anchor?: boolean
}

/** 单条 Toast：状态语义，不抢焦点；动作按钮可 Tab 到。 */
export function Toast({ toast, onDismiss, anchor = false }: ToastProps): JSX.Element {
  const tier = useLayoutTier()
  const touch = tier !== 'expanded'
  // info（store 里映射成 neutral）在触控档贴顶部；成功 / 警告 / 错误贴底部。
  const placement: 'top' | 'bottom' = (toast.tone ?? 'neutral') === 'neutral' ? 'top' : 'bottom'

  const [expanded, setExpanded] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const messageRef = useRef<HTMLSpanElement | null>(null)
  const dragRef = useRef<{ startY: number; delta: number; active: boolean } | null>(null)
  const wasDragRef = useRef(false)

  // 收起态最多 3 行；只有真的溢出时才显示「展开」。展开后不再测量，避免循环。
  useLayoutEffect(() => {
    if (!touch || expanded) {
      setOverflowing(false)
      return
    }
    const el = messageRef.current
    if (el === null) return
    const measure = (): void => {
      setOverflowing(el.scrollHeight > el.clientHeight + 1)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [touch, expanded, toast.message])

  // 同一条 toast 文案被替换时回到收起态。
  useEffect(() => {
    setExpanded(false)
  }, [toast.message])

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!touch) return
    // 点动作按钮 / 链接时不启动下滑手势，避免误关。
    if ((event.target as HTMLElement).closest('button, a, input, select, textarea')) return
    wasDragRef.current = false
    dragRef.current = { startY: event.clientY, delta: 0, active: true }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const state = dragRef.current
    if (state === null || !state.active) return
    state.delta = Math.max(0, event.clientY - state.startY)
    if (state.delta > 8) wasDragRef.current = true
    if (rootRef.current) {
      rootRef.current.style.transform = `translate3d(0, ${state.delta}px, 0)`
    }
  }

  const finishDrag = (): void => {
    const state = dragRef.current
    if (state === null) return
    dragRef.current = null
    if (rootRef.current) rootRef.current.style.transform = ''
    if (state.delta > 80) onDismiss(toast.id)
  }

  const onMessageClick = (): void => {
    if (!touch || !overflowing) return
    // 下滑手势结束后的那次 click 不触发展开。
    if (wasDragRef.current) {
      wasDragRef.current = false
      return
    }
    setExpanded((value) => !value)
  }

  return (
    <div
      ref={rootRef}
      role={toast.tone === 'danger' ? 'alert' : 'status'}
      aria-live={toast.tone === 'danger' ? 'assertive' : 'polite'}
      data-lp-toast-placement={touch ? placement : undefined}
      data-lp-toast-anchor={touch && anchor ? 'true' : undefined}
      className={cn(
        'lp-toast-enter lp-toast pointer-events-auto flex w-80 items-center gap-3 rounded-panel border-2 border-ink-900',
        'bg-surface px-3 py-2.5 shadow-l2'
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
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
      <span
        ref={messageRef}
        onClick={onMessageClick}
        className={cn(
          'lp-toast-message min-w-0 flex-1 text-callout text-ink-700',
          touch && !expanded && 'lp-toast-message--clamped',
          touch && overflowing && 'lp-toast-message--toggleable'
        )}
      >
        {toast.message}
      </span>
      {touch && overflowing ? (
        <button
          type="button"
          className="lp-toast-expand shrink-0 self-center rounded-control px-1.5 text-footnote font-semibold text-accent"
          data-testid="toast-expand"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? t('common.collapse') : t('common.expand')}
        </button>
      ) : null}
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

  // 触控档：第一条非 info（成功/警告/错误）作为底部组锚点，CSS 把它压到安全区之上。
  const firstBottomId = toasts.find((toast) => (toast.tone ?? 'neutral') !== 'neutral')?.id

  return (
    <div
      aria-label={label}
      className="lp-toast-viewport pointer-events-none fixed bottom-4 right-4 z-50 flex flex-col items-end gap-2"
    >
      {toasts.map((toast) => (
        <Toast
          key={toast.id}
          toast={toast}
          onDismiss={onDismiss}
          anchor={toast.id === firstBottomId}
        />
      ))}
    </div>
  )
}
