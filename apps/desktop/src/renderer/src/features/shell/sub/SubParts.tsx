import { useEffect, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from '@/ui'
import type { IconName } from '@/ui'

/**
 * 触控档二级栏横向滚动位置记忆。
 *
 * 二级栏在 compact/medium 由 responsive-shell.css 从左侧竖栏改成顶部横向页签条；
 * 切走一级路由时组件卸载，模块级 Map 保留 scrollLeft，回来时恢复。
 * 只在触控档有横向滚动；expanded 是纵向列表，记忆值不影响布局。
 */
const subScrollMemory = new Map<string, number>()

export function useSubScrollMemory(key: string): RefObject<HTMLDivElement> {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (el === null) return
    const saved = subScrollMemory.get(key)
    if (saved !== undefined) el.scrollLeft = saved
    const onScroll = (): void => {
      subScrollMemory.set(key, el.scrollLeft)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      subScrollMemory.set(key, el.scrollLeft)
    }
  }, [key])

  return ref
}

/** 二级栏的组标题与条目：三套子导航共用，避免各写一套间距。 */
export function SubGroup({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <section className="lp-sub-group mt-3 first:mt-2">
      <h2 className="lp-sub-group-title px-2 pb-1 text-caption font-semibold tracking-caption text-ink-400">{title}</h2>
      <div className="lp-sub-rows flex flex-col gap-0.5">{children}</div>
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
        'lp-sub-row flex h-9 w-full items-center gap-2 rounded-sub border-2 px-2 text-left text-callout transition-[background-color,border-color] duration-hover',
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
