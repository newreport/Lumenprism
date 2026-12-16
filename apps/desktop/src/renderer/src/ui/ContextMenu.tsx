import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Menu } from './Menu'
import type { AnchorPoint, MenuItem } from './types'

export interface ContextMenuProps {
  items: MenuItem[]
  label: string
  /** 端到端钩子：同一时刻 DOM 里只允许出现一个 [data-lp-menu]。 */
  menuId?: string
  children?: ReactNode
  className?: string
  disabled?: boolean
  /** 受控打开（浮层栈里有自己的开合状态时用） */
  open?: boolean
  anchor?: AnchorPoint
  onClose?: () => void
  returnFocus?: HTMLElement | null
}

/**
 * 右键菜单。除了鼠标右键，还接受键盘 ContextMenu / Shift+F10 —— 无鼠标用户
 * 也必须能打开；打开后键盘行为交给 Menu。
 * 传 `open` 即受控：不再自己维护坐标与开合，交给浮层栈。
 */
export function ContextMenu({
  items,
  label,
  menuId,
  children,
  className,
  disabled = false,
  open,
  anchor,
  onClose,
  returnFocus
}: ContextMenuProps): JSX.Element {
  const controlled = open !== undefined
  const [localAnchor, setLocalAnchor] = useState<AnchorPoint | null>(null)
  const [localReturnFocus, setLocalReturnFocus] = useState<HTMLElement | null>(null)
  const wrapper = useRef<HTMLDivElement>(null)

  const openAt = (point: AnchorPoint): void => {
    if (disabled) return
    setLocalReturnFocus(document.activeElement instanceof HTMLElement ? document.activeElement : wrapper.current)
    setLocalAnchor(point)
  }

  const shownAnchor = controlled ? (anchor ?? null) : localAnchor
  const close = (): void => {
    if (controlled) onClose?.()
    else setLocalAnchor(null)
  }

  return (
    <div
      ref={wrapper}
      className={className}
      onContextMenu={(event) => {
        if (disabled || controlled) return
        event.preventDefault()
        openAt({ x: event.clientX, y: event.clientY })
      }}
      // 触控档由调用方长按（LONG_PRESS_MS）触发：本组件不依赖 hover。
      // 长按的 pointerdown 在菜单挂载前就已派发完毕，Menu 的点外关闭监听
      // （useDismissable，effect 内注册）不会把同一次触摸误判成「点外」而立刻关闭。
      onKeyDown={(event) => {
        if (disabled || controlled) return
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault()
          const rect = wrapper.current?.getBoundingClientRect()
          openAt({ x: rect?.left ?? 24, y: rect?.top ?? 24 })
        }
      }}
    >
      {children}
      <Menu
        open={disabled ? false : shownAnchor !== null}
        anchor={shownAnchor ?? { x: 0, y: 0 }}
        items={items}
        label={label}
        menuId={menuId}
        returnFocus={controlled ? (returnFocus ?? null) : localReturnFocus}
        onClose={close}
      />
    </div>
  )
}
