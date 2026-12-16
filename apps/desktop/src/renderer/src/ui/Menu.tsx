import { useEffect, useRef } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from './icons'
import { restoreFocus, useDismissable } from './focus'
import type { AnchorPoint, MenuItem } from './types'

export interface MenuProps {
  open: boolean
  anchor: AnchorPoint
  items: MenuItem[]
  onClose: () => void
  label: string
  /** 端到端钩子：同一时刻 DOM 里只允许出现一个 [data-lp-menu]。 */
  menuId?: string
  returnFocus?: HTMLElement | null
  /** 栈下层保持挂载但不可交互；只有栈顶为 true。 */
  interactive?: boolean
  className?: string
}

/**
 * 菜单：WAI-ARIA menu 语义。
 * 打开后焦点落在第一项；↑↓ / Home / End 移动；Enter / Space 触发；Esc 关闭并归还焦点。
 */
export function Menu({
  open,
  anchor,
  items,
  onClose,
  label,
  menuId,
  returnFocus = null,
  interactive = true,
  className
}: MenuProps): JSX.Element | null {
  const ref = useRef<HTMLDivElement>(null)

  useDismissable({ active: open && interactive, containerRef: ref, onDismiss: onClose })

  useEffect(() => {
    if (!ref.current) return
    if (interactive) ref.current.removeAttribute('inert')
    else ref.current.setAttribute('inert', '')
  }, [interactive])

  useEffect(() => {
    if (!open || !interactive) return
    const first = ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')
    first?.focus({ preventScroll: true })
    return () => restoreFocus(returnFocus)
  }, [open, interactive, returnFocus])

  if (!open) return null

  const enabled = items.filter((item) => !item.disabled)
  const move = (current: number, delta: number): void => {
    if (enabled.length === 0) return
    const next = (current + delta + enabled.length) % enabled.length
    const item = enabled[next]
    if (!item) return
    ref.current?.querySelector<HTMLElement>(`[data-menu-id="${CSS.escape(item.id)}"]`)?.focus()
  }

  const top = Math.max(8, Math.min(anchor.y, window.innerHeight - 320))
  const left = Math.max(8, Math.min(anchor.x, window.innerWidth - 240))

  return (
    <div
      ref={ref}
      role="menu"
      data-testid="book-menu"
      data-lp-menu={menuId}
      aria-label={label}
      aria-hidden={!interactive || undefined}
      tabIndex={-1}
      style={{ top, left }}
      data-lp-scroll
      className={cn(
        'lp-menu-enter lp-menu-panel fixed z-50 min-w-56 overflow-hidden rounded-panel border-2 border-ink-900 bg-surface p-1 shadow-l2',
        className
      )}
      onKeyDown={(event) => {
        const current = enabled.findIndex(
          (item) => ref.current?.querySelector<HTMLElement>(`[data-menu-id="${CSS.escape(item.id)}"]`) === document.activeElement
        )
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          move(current, 1)
        } else if (event.key === 'ArrowUp') {
          event.preventDefault()
          move(current, -1)
        } else if (event.key === 'Home') {
          event.preventDefault()
          move(-1, 1)
        } else if (event.key === 'End') {
          event.preventDefault()
          move(enabled.length, -1)
        }
      }}
    >
      {items.map((item) => (
        <div key={item.id}>
          {item.separatorBefore ? <div role="separator" className="mx-2 my-1 h-px bg-separator" /> : null}
          <button
            type="button"
            role="menuitem"
            data-menu-action={item.id}
            data-menu-id={item.id}
            data-lp-btn="secondary"
            disabled={item.disabled}
            aria-checked={item.checked}
            onClick={() => {
              if (item.disabled) return
              item.onSelect?.()
              onClose()
            }}
            className={cn(
              'lp-menu-item lp-btn--secondary flex h-8 w-full items-center gap-2 rounded-control px-2 text-left text-callout transition-colors duration-hover',
              'disabled:pointer-events-none disabled:opacity-40',
              item.danger ? 'text-rose hover:bg-rose-soft' : 'text-ink-700 hover:bg-fill focus:bg-fill'
            )}
          >
            <span className="flex w-4 shrink-0 justify-center text-ink-400">
              {item.checked ? <Icon name="check" size={16} /> : item.icon ? <Icon name={item.icon} size={16} /> : null}
            </span>
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.shortcut ? <span className="lp-mono text-caption text-ink-400">{item.shortcut}</span> : null}
          </button>
        </div>
      ))}
    </div>
  )
}
