import { forwardRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from '@/ui'
import type { IconName } from '@/ui'

/**
 * 触控按钮四级（DESIGN-TOUCH §4）：
 * - primary：强调色填充胶囊，每屏最多 1 个；
 * - secondary：浅色填充胶囊，不描边；
 * - tool：中性色文字 + 可选图标，高 44；
 * - icon：仅图标，必须提供 aria-label（tooltip 由 title 承担）。
 *
 * 命中区 ≥44px；视觉高度 40（icon 44×44 命中盒）。颜色全部走主题令牌，
 * 不写裸色值 / 裸字号（字号由 v20-ui.css 的 --lp-t-fs-* 给出）。
 */
export type TouchButtonVariant = 'primary' | 'secondary' | 'tool' | 'icon'
export type TouchButtonSize = 'sm' | 'md'

export interface TouchButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: TouchButtonVariant
  size?: TouchButtonSize
  icon?: IconName
  /** 图标在文字右侧（默认左侧）。 */
  iconRight?: boolean
  /** 整宽（正文行内主操作）。 */
  block?: boolean
  /** 破坏性操作（错误色 + 确认由调用方负责）。 */
  danger?: boolean
  loading?: boolean
  children?: ReactNode
}

export const TouchButton = forwardRef<HTMLButtonElement, TouchButtonProps>(function TouchButton(
  {
    variant = 'secondary',
    size = 'md',
    icon,
    iconRight = false,
    block = false,
    danger = false,
    loading = false,
    disabled,
    className,
    children,
    type = 'button',
    ...rest
  },
  ref
) {
  const iconOnly = variant === 'icon'
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      data-lp-touch-button={variant}
      data-lp-btn={variant}
      aria-busy={loading || undefined}
      className={cn(
        'lp-t-btn',
        `lp-t-btn--${variant}`,
        size === 'sm' && 'lp-t-btn--sm',
        block && 'lp-t-btn--block',
        danger && 'lp-t-btn--danger',
        iconOnly && 'lp-t-btn--icon',
        className
      )}
      {...rest}
    >
      {loading ? (
        <span className="lp-t-btn-spinner" aria-hidden="true" />
      ) : icon !== undefined && !iconRight ? (
        <Icon name={icon} size={size === 'sm' ? 16 : 20} className="lp-t-btn-icon" />
      ) : null}
      {iconOnly ? null : children !== undefined ? (
        <span className="lp-t-btn-label">{children}</span>
      ) : null}
      {icon !== undefined && iconRight && !loading ? (
        <Icon name={icon} size={size === 'sm' ? 16 : 20} className="lp-t-btn-icon" />
      ) : null}
    </button>
  )
})
