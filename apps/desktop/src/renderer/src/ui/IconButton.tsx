import { forwardRef } from 'react'
import type { ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from './icons'
import type { IconName } from './icons'

export type IconButtonSize = 'sm' | 'md' | 'lg'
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
  sm: 'h-7 w-7',
  md: 'h-8 w-8',
  lg: 'h-10 w-10'
}

const VARIANTS: Record<IconButtonVariant, string> = {
  quiet: 'bg-transparent text-ink-500 hover:bg-fill hover:text-ink-900',
  solid: 'bg-fill text-ink-700 hover:bg-fill-strong',
  accent: 'bg-accent text-accent-contrast hover:bg-accent-deep',
  danger: 'bg-transparent text-rose hover:bg-rose-soft'
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, size = 'md', variant = 'quiet', active = false, className, type = 'button', ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      aria-pressed={active || undefined}
      className={cn(
        'lp-pressable inline-flex shrink-0 items-center justify-center rounded-control transition-colors duration-hover ease-ios',
        'focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40',
        SIZES[size],
        active ? 'bg-accent-soft text-accent-deep' : VARIANTS[variant],
        className
      )}
      {...rest}
    >
      <Icon name={icon} size={size === 'lg' ? 24 : size === 'md' ? 20 : 16} />
    </button>
  )
})
