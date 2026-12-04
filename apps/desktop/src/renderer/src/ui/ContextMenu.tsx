import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Menu } from './Menu'
import type { AnchorPoint, MenuItem } from './types'

export interface ContextMenuProps {
  items: MenuItem[]
  label: string
  children: ReactNode
  className?: string
  disabled?: boolean
}

/**
 * 右键菜单。除了鼠标右键，还接受键盘 ContextMenu / Shift+F10 —— 无鼠标用户
 * 也必须能打开；打开后键盘行为交给 Menu。
 */
export function ContextMenu({ items, label, children, className, disabled = false }: ContextMenuProps): JSX.Element {
  const [anchor, setAnchor] = useState<AnchorPoint | null>(null)
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null)
  const wrapper = useRef<HTMLDivElement>(null)

  const openAt = (point: AnchorPoint): void => {
    if (disabled) return
    setReturnFocus(document.activeElement instanceof HTMLElement ? document.activeElement : wrapper.current)
    setAnchor(point)
  }

  return (
    <div
      ref={wrapper}
      className={className}
      onContextMenu={(event) => {
        if (disabled) return
        event.preventDefault()
        openAt({ x: event.clientX, y: event.clientY })
      }}
      onKeyDown={(event) => {
        if (disabled) return
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault()
          const rect = wrapper.current?.getBoundingClientRect()
          openAt({ x: rect?.left ?? 24, y: rect?.top ?? 24 })
        }
      }}
    >
      {children}
      <Menu
        open={anchor !== null}
        anchor={anchor ?? { x: 0, y: 0 }}
        items={items}
        label={label}
        returnFocus={returnFocus}
        onClose={() => setAnchor(null)}
      />
    </div>
  )
}
