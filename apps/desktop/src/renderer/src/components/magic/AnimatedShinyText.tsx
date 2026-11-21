import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface AnimatedShinyTextProps {
  children: ReactNode
  className?: string
}

/** 缓慢扫过光带的文字，只用于标题/强调，不用于正文。 */
export function AnimatedShinyText({ children, className }: AnimatedShinyTextProps): JSX.Element {
  return <span className={cn('lp-shiny-text inline-block font-semibold', className)}>{children}</span>
}
