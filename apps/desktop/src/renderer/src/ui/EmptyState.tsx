import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from './icons'
import type { IconName } from './icons'

export interface EmptyStateProps {
  icon?: IconName
  title: string
  description?: string
  action?: ReactNode
  className?: string
}

/** 空状态：标题 + 一句可执行说明 + 一个主行动；不堆插画。 */
export function EmptyState({ icon = 'book', title, description, action, className }: EmptyStateProps): JSX.Element {
  return (
    <div className={cn('flex flex-col items-center justify-center px-page py-12 text-center', className)}>
      <span className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-ink-900 bg-cream text-ink-700 shadow-hard-sm">
        <Icon name={icon} size={24} />
      </span>
      <h3 className="mt-4 text-title-3 text-ink-900">{title}</h3>
      {description ? <p className="mt-1 max-w-72 text-callout text-ink-500">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}
