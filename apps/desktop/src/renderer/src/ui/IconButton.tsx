import { forwardRef } from 'react'
import type { ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'
import { useTouchLayout } from '@/lib/useLayoutTier'
import { Icon } from './icons'
import type { IconName } from './icons'

/**
 * sm/md/lg 为桌面既有档位；`icon` 是手机树三级档（44×44 方形、20 图标），
 * 尺寸由 button-scale.css 的 --lp-btn-h-icon 令牌在手机树给值。
 */
export type IconButtonSize = 'sm' | 'md' | 'lg' | 'icon'
export type IconButtonVariant = 'quiet' | 'solid' | 'accent' | 'danger'

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  icon: IconName
  /** 必填：图标按钮没有可见文字，读屏只能靠它。 */
  label: string
  size?: IconButtonSize
  variant?: IconButtonVariant
  active?: boolean
}

const SIZES: Record<IconButtonSize, string> = {
  sm: 'h-8 w-8',
  md: 'h-9 w-9',
  lg: 'h-10 w-10',
  // 手机三级档的桌面兜底（手机树由 button-scale.css 覆盖为 44×44）。
  icon: 'h-11 w-11'
}

const ICON_SIZES: Record<IconButtonSize, 16 | 20 | 24> = {
  sm: 16,
  md: 20,
  lg: 24,
  icon: 20
}

const VARIANTS: Record<IconButtonVariant, string> = {
  quiet: 'border-2 border-transparent bg-transparent text-ink-700 hover:bg-cream',
  solid: 'border-2 border-ink-900 bg-surface text-ink-900 hover:shadow-hard-sm',
  accent: 'border-2 border-ink-900 bg-accent text-accent-contrast hover:shadow-hard-sm',
  danger: 'border-2 border-transparent bg-transparent text-c1 hover:bg-cream'
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, size = 'md', variant = 'quiet', active = false, className, type = 'button', ...rest },
  ref
) {
  // 触控档（compact/medium）用伪元素把热区撑到 44px，视觉尺寸与桌面布局不变；
  // expanded 不挂 lp-tap，桌面像素基线保持原样。
  const touch = useTouchLayout()
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      aria-pressed={active || undefined}
      data-lp-btn={size}
      className={cn(
        'lp-icon-button lp-pressable inline-flex shrink-0 items-center justify-center rounded-full transition-[background-color,color,box-shadow] duration-hover ease-ios',
        'disabled:pointer-events-none disabled:opacity-40',
        `lp-icon-button--${size}`,
        SIZES[size],
        touch && 'lp-tap',
        active ? 'border-2 border-ink-900 bg-accent text-accent-contrast' : VARIANTS[variant],
        className
      )}
      {...rest}
    >
      <Icon name={icon} size={ICON_SIZES[size]} />
    </button>
  )
})
