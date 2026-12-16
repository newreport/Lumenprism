import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

export interface TooltipProps {
  content: string
  children: ReactNode
  side?: 'top' | 'bottom'
  delay?: number
  className?: string
}

/**
 * Tooltip 只做「补充说明」，不承载唯一信息：
 * 触发器自己必须有 aria-label 或可见文字；这里只补 aria-describedby。
 * hover / focus 都会显示，Esc 立即隐藏。
 */
export function Tooltip({ content, children, side = 'top', delay = 200, className }: TooltipProps): JSX.Element {
  const id = useId()
  const [open, setOpen] = useState(false)
  const timer = useRef<number | null>(null)

  const clear = (): void => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
  }
  const show = (): void => {
    clear()
    timer.current = window.setTimeout(() => setOpen(true), delay)
  }
  const hide = (): void => {
    clear()
    setOpen(false)
  }

  useEffect(() => () => clear(), [])

  return (
    <span
      className={cn('relative inline-flex', className)}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocusCapture={() => {
        show()
      }}
      onBlurCapture={hide}
      onKeyDown={(event) => {
        if (event.key === 'Escape') hide()
      }}
    >
      <span aria-describedby={open ? id : undefined} className="inline-flex">
        {children}
      </span>
      {open ? (
        <span
          role="tooltip"
          id={id}
          data-lp-hover-only
          className={cn(
            'lp-tooltip-enter pointer-events-none absolute left-1/2 z-50 -translate-x-1/2 whitespace-nowrap',
            'rounded-control border-2 border-ink-900 bg-ink-900 px-2 py-1 text-caption text-paper-100 shadow-l2',
            side === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          )}
        >
          {content}
        </span>
      ) : null}
    </span>
  )
}
