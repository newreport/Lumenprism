import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from './icons'
import type { IconName } from './icons'

export interface ChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  children?: ReactNode
  active?: boolean
  icon?: IconName
  trailingIcon?: IconName
}

/** 筛选胶囊：36 高、2px 描边、可带前后图标；选中用主题色填充。 */
export function Chip({
  children,
  active = false,
  icon,
  trailingIcon,
  className,
  type = 'button',
  ...rest
}: ChipProps): JSX.Element {
  return (
    <button
      type={type}
      aria-pressed={active}
      className={cn(
        'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-pill border-2 border-ink-900 px-3 text-callout font-semibold transition-[background-color,box-shadow,transform] duration-hover',
        active ? 'bg-accent text-accent-contrast' : 'bg-surface text-ink-900 hover:bg-cream',
        className
      )}
      {...rest}
    >
      {icon ? <Icon name={icon} size={16} /> : null}
      {children}
      {trailingIcon ? <Icon name={trailingIcon} size={16} /> : null}
    </button>
  )
}

