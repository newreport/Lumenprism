import { forwardRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from './icons'
import type { IconName } from './icons'

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger' | 'y' | 'm' | 'b' | 'r'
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
  'inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-pill border-2 border-ink-900 ' +
  'font-bold transition-[transform,background-color,color,box-shadow] duration-hover ease-ios lp-pressable ' +
  'hover:-translate-x-px hover:-translate-y-px hover:shadow-hard-sm active:translate-x-0 active:translate-y-0 active:shadow-none ' +
  'focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40'

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-ink-900 text-paper-100',
  secondary: 'bg-surface text-ink-900',
  quiet: 'border-transparent bg-transparent text-ink-700 hover:bg-cream',
  danger: 'bg-c1 text-paper-100',
  y: 'bg-c2 text-ink-900',
  m: 'bg-c3 text-ink-900',
  b: 'bg-c4 text-paper-100',
  r: 'bg-c1 text-paper-100'
}

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-7 px-3 text-footnote',
  md: 'h-9 px-4 text-callout',
  lg: 'h-11 px-5 text-body'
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
