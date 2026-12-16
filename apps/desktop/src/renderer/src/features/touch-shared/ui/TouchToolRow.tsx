import { useRef } from 'react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from '@/ui'
import type { IconName } from '@/ui'

export interface TouchToolRowProps {
  children: ReactNode
  /** 无障碍名称（如「分类筛选」）。 */
  label?: string
  testId?: string
  className?: string
  /** 行尾固定的主操作（不随横向滚动），如搜索按钮。 */
  trailing?: ReactNode
}

/**
 * 横向滑动工具行（DESIGN-TOUCH §4）：分类 / 筛选 chips 与工具按钮同组。
 * 只在一行内横滑，不换行；滚动条隐藏，边缘渐隐由 CSS 处理。
 */
export function TouchToolRow({
  children,
  label,
  testId,
  className,
  trailing
}: TouchToolRowProps): JSX.Element {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  return (
    <div className={cn('lp-t-toolrow-wrap', className)} data-testid={testId}>
      <div
        ref={scrollRef}
        className="lp-t-toolrow"
        role="group"
        aria-label={label}
        data-lp-tool-row="true"
        onWheel={(event) => {
          if (scrollRef.current === null) return
          if (Math.abs(event.deltaY) < Math.abs(event.deltaX)) return
          scrollRef.current.scrollLeft += event.deltaY
        }}
      >
        {children}
      </div>
      {trailing !== undefined ? <div className="lp-t-toolrow-trailing">{trailing}</div> : null}
    </div>
  )
}

export interface TouchChipProps {
  active?: boolean
  disabled?: boolean
  icon?: IconName
  children: ReactNode
  onClick?: () => void
  testId?: string
  className?: string
  /** 透传 data-*（如 data-category / data-filter）。 */
  [key: string]: unknown
}

/**
 * 筛选胶囊：选中 = 强调色填充 + 加粗 + 强调色对比文字；
 * 未选 = 浅色填充、无描边。高度 36–40，命中区由外层 padding 补足。
 */
export function TouchChip({
  active = false,
  disabled = false,
  icon,
  children,
  onClick,
  testId,
  className,
  ...rest
}: TouchChipProps): JSX.Element {
  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      aria-pressed={active}
      disabled={disabled}
      data-testid={testId}
      data-active={active ? 'true' : undefined}
      data-lp-chip="true"
      onClick={onClick}
      className={cn('lp-t-chip', active && 'lp-t-chip--active', className)}
      {...rest}
    >
      {icon !== undefined ? <Icon name={icon} size={16} className="lp-t-chip-icon" /> : null}
      <span className="lp-t-chip-label">{children}</span>
    </button>
  )
}

export interface TouchToolButtonProps {
  icon: IconName
  label: string
  active?: boolean
  onClick?: () => void
  testId?: string
  disabled?: boolean
  className?: string
}

/** 工具行内的「图标 + 文字」按钮（多选 / 排序 / 视图切换）。 */
export function TouchToolButton({
  icon,
  label,
  active = false,
  onClick,
  testId,
  disabled,
  className
}: TouchToolButtonProps): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      data-testid={testId}
      data-active={active ? 'true' : undefined}
      onClick={onClick}
      className={cn('lp-t-toolbtn', active && 'lp-t-toolbtn--active', className)}
    >
      <Icon name={icon} size={16} className="lp-t-toolbtn-icon" />
      <span>{label}</span>
    </button>
  )
}
