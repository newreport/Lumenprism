import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface ShimmerButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode
  tone?: 'accent' | 'dark' | 'ghost'
  size?: 'sm' | 'md'
}

const toneClass: Record<NonNullable<ShimmerButtonProps['tone']>, string> = {
  accent: 'bg-accent text-accent-contrast shadow-[0_10px_24px_-12px_rgb(var(--accent)_/_0.45)] hover:bg-accent-deep',
  dark: 'bg-ink-900 text-paper-100 shadow-card hover:bg-ink-700',
  ghost: 'bg-surface/80 text-ink-700 border border-ink-100 hover:bg-surface'
}

const sizeClass: Record<NonNullable<ShimmerButtonProps['size']>, string> = {
  sm: 'h-9 px-4 text-[13px]',
  md: 'h-11 px-5 text-sm'
}

/** 主行动按钮：渐变描边流光 + 内部高光，静置不晃眼。 */
export function ShimmerButton({
  children,
  className,
  tone = 'accent',
  size = 'md',
  type = 'button',
  ...rest
}: ShimmerButtonProps): JSX.Element {
  return (
    <button
      type={type}
      className={cn(
        'lp-shimmer-ring relative inline-flex select-none items-center justify-center gap-2 overflow-hidden rounded-full font-medium transition-all duration-300',
        'active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-60',
        toneClass[tone],
        sizeClass[size],
        className
      )}
      {...rest}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent"
      />
      <span className="relative z-10 inline-flex items-center gap-2">{children}</span>
    </button>
  )
}
