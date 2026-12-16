import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from '@/ui'
import type { IconName } from '@/ui'

export interface TouchEmptyStateProps {
  icon?: IconName
  title: string
  description?: string
  action?: ReactNode
  testId?: string
  className?: string
}

/** 空态：居中插画位（图标）+ 标题 + 说明 + 一个主操作。 */
export function TouchEmptyState({
  icon = 'book',
  title,
  description,
  action,
  testId,
  className
}: TouchEmptyStateProps): JSX.Element {
  return (
    <div className={cn('lp-t-empty', className)} data-testid={testId} role="status">
      <span className="lp-t-empty-icon" aria-hidden="true">
        <Icon name={icon} size={24} />
      </span>
      <p className="lp-t-empty-title">{title}</p>
      {description !== undefined ? <p className="lp-t-empty-desc">{description}</p> : null}
      {action !== undefined ? <div className="lp-t-empty-action">{action}</div> : null}
    </div>
  )
}

export interface TouchSkeletonProps {
  /** cover：封面网格占位；row：列表行；lines：文本块。 */
  variant?: 'cover' | 'row' | 'lines'
  count?: number
  className?: string
}

/** 骨架屏：只做 opacity 脉冲，不做位移 / 大面积 filter 动画。 */
export function TouchSkeleton({
  variant = 'lines',
  count = 1,
  className
}: TouchSkeletonProps): JSX.Element {
  if (variant === 'cover') {
    return (
      <div className={cn('lp-t-skel-grid', className)} aria-hidden="true">
        {Array.from({ length: count }, (_, index) => (
          <div key={index} className="lp-t-skel-cover">
            <span className="lp-t-skel-block lp-t-skel-cover-art" />
            <span className="lp-t-skel-block lp-t-skel-line lp-t-skel-line--title" />
            <span className="lp-t-skel-block lp-t-skel-line lp-t-skel-line--meta" />
          </div>
        ))}
      </div>
    )
  }
  if (variant === 'row') {
    return (
      <div className={cn('lp-t-skel-rows', className)} aria-hidden="true">
        {Array.from({ length: count }, (_, index) => (
          <div key={index} className="lp-t-skel-row">
            <span className="lp-t-skel-block lp-t-skel-thumb" />
            <span className="lp-t-skel-row-text">
              <span className="lp-t-skel-block lp-t-skel-line lp-t-skel-line--title" />
              <span className="lp-t-skel-block lp-t-skel-line lp-t-skel-line--meta" />
            </span>
          </div>
        ))}
      </div>
    )
  }
  return (
    <div className={cn('lp-t-skel-lines', className)} aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          className="lp-t-skel-block lp-t-skel-line"
          style={{ width: `${92 - (index % 3) * 18}%` }}
        />
      ))}
    </div>
  )
}
