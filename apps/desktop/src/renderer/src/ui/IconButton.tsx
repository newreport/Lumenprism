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
  quiet: 'border-2 border-transparent bg-transparent text-ink-700 hover:bg-cream',
  solid: 'border-2 border-ink-900 bg-surface text-ink-900 hover:shadow-hard-sm',
  accent: 'border-2 border-ink-900 bg-c2 text-ink-900 hover:shadow-hard-sm',
  danger: 'border-2 border-transparent bg-transparent text-c1 hover:bg-cream'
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
        'lp-pressable inline-flex shrink-0 items-center justify-center rounded-full transition-[background-color,color,box-shadow] duration-hover ease-ios',
        'focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40',
        SIZES[size],
        active ? 'border-2 border-ink-900 bg-c2 text-ink-900' : VARIANTS[variant],
        className
      )}
      {...rest}
    >
      <Icon name={icon} size={size === 'lg' ? 24 : size === 'md' ? 20 : 16} />
    </button>
  )
})
