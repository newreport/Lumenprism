import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from './icons'
import { t } from '@/lib/i18n'

export interface TokenProps {
  children?: ReactNode
  onRemove?: () => void
  removeLabel?: string
  className?: string
}

/** 已选条件 token：紫底胶囊 + 白底圆形删除键。 */
export function Token({ children, onRemove, removeLabel = t('filter.remove'), className }: TokenProps): JSX.Element {
  return (
    <span
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-pill border-2 border-ink-900 bg-c5 pl-3 pr-1 text-footnote font-semibold text-ink-900',
        className
      )}
    >
      {children}
      {onRemove ? (
        <button
          type="button"
          aria-label={removeLabel}
          onClick={onRemove}
          className="grid h-5 w-5 place-items-center rounded-full border-2 border-ink-900 bg-surface text-ink-900"
        >
          <Icon name="close" size={16} />
        </button>
      ) : null}
    </span>
  )
}


