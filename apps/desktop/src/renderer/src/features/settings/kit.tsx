import type { ReactNode } from 'react'
import { PageCard } from '@/features/pages/PageKit'
import { cn } from '@/lib/cn'

/**
 * 设置叶子页的卡片：与统计 / 续读 / 笔记同一套「纸白底 + 2px 墨线 + 硬投影」。
 * 叶子内部不再画第二层描边卡；分组靠标题与虚线分割。
 */
export function SettingsCard({
  children,
  className,
  testId
}: {
  children: ReactNode
  className?: string
  testId?: string
}): JSX.Element {
  return (
    <PageCard testid={testId} className={cn('w-full p-card', className)}>
      {children}
    </PageCard>
  )
}

export function SettingsCardTitle({
  title,
  description,
  aside
}: {
  title: string
  description?: string
  aside?: ReactNode
}): JSX.Element {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-headline font-extrabold tracking-tight text-ink-900">{title}</h2>
        {description !== undefined ? (
          <p className="mt-1 text-callout leading-relaxed text-ink-500">{description}</p>
        ) : null}
      </div>
      {aside}
    </div>
  )
}

/** 叶子内的分节：标题 + 右侧说明，卡片之间用统一间距。 */
export function SettingsSection({
  title,
  aside,
  children
}: {
  title: string
  aside?: ReactNode
  children: ReactNode
}): JSX.Element {
  return (
    <section className="flex w-full flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3 px-1">
        <h3 className="text-caption font-extrabold uppercase tracking-caption text-ink-400">
          {title}
        </h3>
        {aside !== undefined ? <span className="text-footnote text-ink-400">{aside}</span> : null}
      </div>
      {children}
    </section>
  )
}

export function SettingsDivider(): JSX.Element {
  return <div className="my-4 border-t-2 border-dashed border-dash" aria-hidden="true" />
}
