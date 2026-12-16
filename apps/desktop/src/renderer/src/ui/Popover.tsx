import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { getFocusable, restoreFocus, useDismissable } from './focus'
import type { AnchorPoint } from './types'

export interface PopoverProps {
  open: boolean
  anchor: AnchorPoint
  label: string
  /** 端到端钩子：同一时刻 DOM 里只允许出现一个 [data-lp-menu]。 */
  menuId?: string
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
  menuId,
  onClose,
  children,
  returnFocus = null,
  interactive = true,
  className
}: PopoverProps): JSX.Element | null {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({
    top: Math.max(8, Math.min(anchor.y + (anchor.height ?? 0) + 6, window.innerHeight - 280)),
    left: Math.max(8, Math.min(anchor.x, window.innerWidth - 320))
  })
  useDismissable({ active: open && interactive, containerRef: ref, onDismiss: onClose })

  // 先渲染再按真实高度夹取：紧凑「⋯」比普通气泡高，不能按固定 280 估。
  useLayoutEffect(() => {
    if (!open) return
    const node = ref.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    let top = anchor.y + (anchor.height ?? 0) + 6
    if (top + rect.height > window.innerHeight - 8) top = anchor.y - rect.height - 6
    top = Math.max(8, Math.min(top, window.innerHeight - rect.height - 8))
    const left = Math.max(8, Math.min(anchor.x, window.innerWidth - rect.width - 8))
    setPos((current) => (current.top === top && current.left === left ? current : { top, left }))
  }, [open, anchor.x, anchor.y, anchor.height])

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

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      data-lp-menu={menuId}
      aria-hidden={!interactive || undefined}
      tabIndex={-1}
      style={{ top: pos.top, left: pos.left }}
      data-lp-scroll
      className={cn(
        'lp-menu-enter lp-popover-panel fixed z-50 w-72 rounded-panel border-2 border-ink-900 bg-surface p-3 shadow-l2',
        className
      )}
    >
      {children}
    </div>
  )
}
