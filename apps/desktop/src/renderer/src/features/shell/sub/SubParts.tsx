import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from '@/ui'
import type { IconName } from '@/ui'

/** 二级栏的组标题与条目：三套子导航共用，避免各写一套间距。 */
export function SubGroup({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <section className="mt-3 first:mt-2">
      <h2 className="px-2 pb-1 text-caption font-semibold tracking-caption text-ink-400">{title}</h2>
      <div className="flex flex-col gap-0.5">{children}</div>
    </section>
  )
}

export function SubRow({
  icon,
  label,
  meta,
  active = false,
  onClick
}: {
  icon: IconName
  label: string
  meta?: string
  active?: boolean
  onClick: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      data-sub-item={label}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'flex h-9 w-full items-center gap-2 rounded-sub border-2 px-2 text-left text-callout transition-[background-color,border-color] duration-hover',
        active
          ? 'border-accent bg-accent-soft font-semibold text-accent-deep'
          : 'border-transparent text-ink-700 hover:border-ink-900 hover:bg-cream'
      )}
    >
      <Icon name={icon} size={16} className={active ? 'text-accent-deep' : 'text-ink-400'} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {meta ? <span className="lp-tnum text-caption text-ink-400">{meta}</span> : null}
    </button>
  )
}

