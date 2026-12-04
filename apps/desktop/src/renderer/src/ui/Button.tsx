import { forwardRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from './icons'
import type { IconName } from './icons'

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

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
  'inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-control font-medium ' +
  'transition-[transform,background-color,color,box-shadow] duration-hover ease-ios lp-pressable ' +
  'focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40'

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-contrast shadow-l1 hover:bg-accent-deep',
  secondary: 'bg-fill text-ink-900 hover:bg-fill-strong',
  quiet: 'bg-transparent text-ink-700 hover:bg-fill',
  danger: 'bg-rose text-accent-contrast shadow-l1 hover:bg-rose-deep'
}

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-7 px-2.5 text-footnote',
  md: 'h-8 px-3 text-callout',
  lg: 'h-10 px-4 text-body'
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
      className={cn(BASE, VARIANTS[variant], SIZES[size], fullWidth && 'w-full', className)}
      {...rest}
    >
      {loading ? (
        <Icon name="refresh" size={size === 'lg' ? 20 : 16} className="animate-spin" />
      ) : icon ? (
        <Icon name={icon} size={size === 'lg' ? 20 : 16} />
      ) : null}
      {children}
      {trailingIcon && !loading ? <Icon name={trailingIcon} size={size === 'lg' ? 20 : 16} /> : null}
    </button>
  )
})
