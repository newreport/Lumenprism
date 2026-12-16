import { useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon, type IconName } from '@/ui'

/**
 * 阅读器底栏（规格 4.11.4）。
 *
 * 只做 48px 的预留带与水平排布，具体控件由调用方给：
 * 漫画 / PDF 放页码、进度与缩放；小说滚动模式放章节进度与朗读。
 * 之所以不做成「万能底栏」，是因为各格式的进度口径不同
 * （页 / 章节 / 百分比），统一抽象只会逼调用方塞进条件分支。
 *
 * 第十四批：`stacked` 让触控档把「工具行 + 进度行」叠成两行 —— 顶栏「⋯」删除后，
 * 原来塞在弹出菜单里的目录 / 显示 / 标注 / 自动阅读 / 缩放需要落到一个常驻行里。
 */
export function ReaderBottomBar({
  children,
  className,
  stacked = false
}: {
  children: ReactNode
  className?: string
  stacked?: boolean
}): JSX.Element {
  return (
    <footer
      data-lp-reader-bottombar
      data-lp-reader-bottombar-stacked={stacked ? 'true' : undefined}
      className={cn(
        'relative z-30 flex shrink-0 border-t-2 border-ink-900 bg-surface px-3 text-ink-900',
        stacked ? 'flex-col justify-center gap-1 py-1' : 'h-12 items-center gap-3',
        className
      )}
    >
      {children}
    </footer>
  )
}

/**
 * 触控档的阅读器工具行（第十四批）。
 *
 * 顶栏不再有「⋯」，原来菜单里的条目改成一行横向排列的操作（44 高、横向可滚）。
 * 这里的节点仍然由 `ReaderShell` 生成（`CompactMenuItem` 等），本组件只负责
 * 「一行、不换行、可横向滚动」的容器语义 —— 不做弹层、不做抽屉。
 */
export function ReaderTouchToolRow({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div
      data-lp-reader-toolrow
      className="lp-scroll flex w-full min-w-0 items-center gap-1 overflow-x-auto overflow-y-hidden"
    >
      {children}
    </div>
  )
}

export interface ReaderMobileBottomActionsProps {
  children: ReactNode
}

/** 手机树底栏第一行：目录 / 显示 / 标注 / 更多，固定四项，不横向滚动。 */
export function ReaderMobileBottomActions({
  children
}: ReaderMobileBottomActionsProps): JSX.Element {
  return (
    <div
      data-lp-reader-toolrow
      data-lp-reader-bottom-actions="true"
      className="lp-reader-bottom-actions"
    >
      {children}
    </div>
  )
}

export interface ReaderMobileBottomActionProps {
  testId: string
  label: string
  icon: IconName
  active?: boolean
  ariaExpanded?: boolean
  onClick: () => void
}

/** 64px 宽、图标 20px、文字 12px 的竖排底栏动作。 */
export function ReaderMobileBottomAction({
  testId,
  label,
  icon,
  active = false,
  ariaExpanded,
  onClick
}: ReaderMobileBottomActionProps): JSX.Element {
  return (
    <button
      type="button"
      data-testid={testId}
      data-lp-reader-bottom-action="true"
      data-lp-reader-menu-item="true"
      aria-pressed={active}
      aria-expanded={ariaExpanded}
      onClick={onClick}
      className={cn(
        'lp-reader-bottom-action',
        active && 'bg-accent text-accent-contrast'
      )}
    >
      <Icon name={icon} size={20} />
      <span className="lp-reader-bottom-action-label">{label}</span>
    </button>
  )
}

export interface ReaderMobileSwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  testId?: string
  buttonData?: Record<string, string>
}

/** 抽屉内 44×44 真实命中盒；视觉轨道保持 36×20。 */
export function ReaderMobileSwitch({
  checked,
  onChange,
  label,
  testId,
  buttonData
}: ReaderMobileSwitchProps): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      data-lp-switch="true"
      {...buttonData}
      onClick={() => onChange(!checked)}
      className="lp-drawer-switch"
    >
      <span className={cn('lp-drawer-switch-track', checked && 'is-checked')}>
        <span className="lp-drawer-switch-thumb" />
      </span>
    </button>
  )
}

export interface ReaderMobileDrawerProps {
  open: boolean
  label: string
  onClose: () => void
  children: ReactNode
}

/** 手机树「⋯」底部抽屉：顶部拖拽条、圆角、内部独立滚动。 */
export function ReaderMobileDrawer({
  open,
  label,
  onClose,
  children
}: ReaderMobileDrawerProps): JSX.Element | null {
  const [dragOffset, setDragOffset] = useState(0)
  const dragStartY = useRef<number | null>(null)

  if (!open) return null

  return (
    <div
      id="reader-mobile-drawer"
      data-lp-reader-drawer="true"
      data-lp-drawer="true"
      role="dialog"
      aria-modal="false"
      aria-label={label}
      // 仅在拖拽中写位移；静止时交给 CSS（宽窗居中 panel 的 translate 不能被内联覆盖）。
      style={dragOffset > 0 ? { transform: `translateY(${dragOffset}px)` } : undefined}
    >
      <button
        type="button"
        data-lp-drawer-handle="true"
        aria-label={label}
        onClick={onClose}
        onPointerDown={(event) => {
          dragStartY.current = event.clientY
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          if (dragStartY.current === null) return
          setDragOffset(Math.max(0, event.clientY - dragStartY.current))
        }}
        onPointerUp={(event) => {
          const shouldClose = dragOffset > 72
          dragStartY.current = null
          setDragOffset(0)
          if (shouldClose) onClose()
          event.currentTarget.releasePointerCapture(event.pointerId)
        }}
        onPointerCancel={() => {
          dragStartY.current = null
          setDragOffset(0)
        }}
      >
        <span aria-hidden="true" className="lp-drawer-handle-bar" />
      </button>
      <div data-lp-drawer-body="true" className="lp-drawer-body">
        {children}
      </div>
    </div>
  )
}
