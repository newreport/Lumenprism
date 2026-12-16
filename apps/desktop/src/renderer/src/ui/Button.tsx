import { forwardRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from './icons'
import type { IconName } from './icons'

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger'
/**
 * 尺寸档：
 * - sm/md/lg：桌面树既有像素基线（手机树不使用，保留给桌面与兜底）；
 * - primary/secondary/icon/chip：手机树四档（第十五批），尺寸由
 *   styles/button-scale.css 的 --lp-btn-* 令牌在 html[data-lp-tree='mobile'] 下给值，
 *   组件只挂 lp-btn--<档> 与 data-lp-btn="<档>" 钩子。
 */
export type ButtonSize = 'sm' | 'md' | 'lg' | 'primary' | 'secondary' | 'icon' | 'chip'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  icon?: IconName
  trailingIcon?: IconName
  loading?: boolean
  fullWidth?: boolean
  children?: ReactNode
}

const BASE =
  'inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-pill border-2 border-ink-900 ' +
  'font-semibold transition-[transform,background-color,color,box-shadow] duration-hover ease-ios lp-pressable ' +
  'hover:-translate-x-px hover:-translate-y-px hover:shadow-hard-sm active:translate-x-0 active:translate-y-0 active:shadow-none ' +
  'disabled:pointer-events-none disabled:opacity-40'

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-contrast',
  secondary: 'bg-surface text-ink-900',
  quiet: 'border-transparent bg-transparent text-ink-700 hover:bg-cream',
  danger: 'bg-c1 text-paper-100'
}

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-footnote',
  md: 'h-9 px-4 text-callout',
  lg: 'h-11 px-5 text-body',
  // 手机四档的桌面兜底尺寸（桌面树不会传这些 size；手机树由
  // button-scale.css 的 --lp-btn-* 令牌覆盖，这里的 h-/px- 仅为非手机环境兜底）。
  primary: 'h-12 px-5 text-body',
  secondary: 'h-11 px-4 text-body',
  icon: 'h-11 w-11 px-0',
  chip: 'h-9 px-3 text-callout'
}

// Icon 原语只接受 16/20/24（verify-ui-kit 守）。secondary 档的 18px 视觉尺寸
// 由 button-scale.css 在手机树用 CSS 覆盖 svg width/height 实现，这里给合法回退值。
const ICON_SIZES: Record<ButtonSize, 16 | 20 | 24> = {
  sm: 16,
  md: 16,
  lg: 20,
  primary: 20,
  secondary: 20,
  icon: 20,
  chip: 16
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    icon,
    trailingIcon,
    loading = false,
    fullWidth = false,
    className,
    children,
    disabled,
    type = 'button',
    ...rest
  },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-lp-btn={size}
      className={cn(
        'lp-button',
        `lp-btn--${size}`,
        BASE,
        VARIANTS[variant],
        SIZES[size],
        fullWidth && 'w-full',
        className
      )}
      {...rest}
    >
      {loading ? (
        <Icon name="refresh" size={ICON_SIZES[size]} className="animate-spin" />
      ) : icon ? (
        <Icon name={icon} size={ICON_SIZES[size]} />
      ) : null}
      {children}
      {trailingIcon && !loading ? (
        <Icon name={trailingIcon} size={ICON_SIZES[size]} />
      ) : null}
    </button>
  )
})
