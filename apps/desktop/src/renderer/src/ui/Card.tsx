import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode
  /** 纸白卡是默认；凹槽卡用于卡内分组，不叠第二层描边。 */
  tone?: 'paper' | 'cream'
  padded?: boolean
}

/**
 * 孟菲斯纸白卡：2px 墨黑描边 + 18 圆角 + 4px 硬投影。
 * 卡片内部不再套描边卡，用虚线分隔即可。
 */
export function Card({ children, tone = 'paper', padded = false, className, ...rest }: CardProps): JSX.Element {
  return (
    <div
      className={cn(
        'rounded-card border-2 border-ink-900 bg-surface shadow-hard',
        tone === 'cream' && 'bg-cream shadow-none',
        padded && 'p-card',
        className
      )}
      {...rest}
    >
      {children}
    </div>
  )
}
