import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { getFocusable, restoreFocus, useDismissable } from './focus'
import type { AnchorPoint } from './types'

export interface PopoverProps {
  open: boolean
  anchor: AnchorPoint
  label: string
  onClose: () => void
  children: ReactNode
  returnFocus?: HTMLElement | null
  interactive?: boolean
  className?: string
}

/**
 * 非模态气泡：不锁背景滚动、不循环 Tab，但 Esc / 点外关闭，焦点进入并归还。
 * 适合筛选面板、阅读设置小块；需要模态时用 Dialog / Sheet。
 */
export function Popover({
  open,
  anchor,
  label,
  onClose,
  children,
  returnFocus = null,
  interactive = true,
  className
}: PopoverProps): JSX.Element | null {
  const ref = useRef<HTMLDivElement>(null)
  useDismissable({ active: open && interactive, containerRef: ref, onDismiss: onClose })

  useEffect(() => {
    if (!ref.current) return
    if (interactive) ref.current.removeAttribute('inert')
    else ref.current.setAttribute('inert', '')
  }, [interactive])

  useEffect(() => {
    if (!open || !interactive) return
    const node = ref.current
    if (!node) return
    const first = node.querySelector<HTMLElement>('[data-autofocus]') ?? getFocusable(node)[0] ?? node
    first.focus({ preventScroll: true })
    return () => restoreFocus(returnFocus)
  }, [open, interactive, returnFocus])

  if (!open) return null

  const top = Math.max(8, Math.min(anchor.y + (anchor.height ?? 0) + 6, window.innerHeight - 280))
  const left = Math.max(8, Math.min(anchor.x, window.innerWidth - 320))

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      aria-hidden={!interactive || undefined}
      tabIndex={-1}
      style={{ top, left }}
      className={cn(
        'lp-menu-enter fixed z-50 w-72 rounded-panel border border-separator bg-surface p-3 shadow-l2 focus-visible:outline-none',
        className
      )}
    >
      {children}
    </div>
  )
}
