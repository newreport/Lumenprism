import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { Icon } from '@/ui'
import type { IconName } from '@/ui'
import { initialBooksScope } from '@/store/slices/scope'
import type { Route } from '@/store/slices/route'

interface RailItem {
  key: Route['name']
  label: string
  icon: IconName
  tint: string
  go: () => Route
}

/**
 * 一级栏：78px 图标条，固定五项，任何页面都不隐藏。
 * 每一项都是单入口：具体子页由 AppSubSidebar 与路由决定，这里不展开二级。
 */
export function AppRail(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const sources = useAppStore((state) => state.sources)
  const pushRoute = useAppStore((state) => state.pushRoute)

  const items: RailItem[] = [
    {
      key: 'library',
      label: t('shell.rail.library'),
      icon: 'book',
      tint: 'bg-c2',
      go: () => ({
        name: 'library',
        scope: route.name === 'library' && route.scope.kind === 'books' ? route.scope : initialBooksScope(sources)
      })
    },
    { key: 'continue', label: t('shell.rail.continue'), icon: 'play', tint: 'bg-c3', go: () => ({ name: 'continue', view: 'reading' }) },
    { key: 'notes', label: t('shell.rail.notes'), icon: 'note', tint: 'bg-c5', go: () => ({ name: 'notes', view: 'all' }) },
    { key: 'organize', label: t('shell.rail.organize'), icon: 'tag', tint: 'bg-c6', go: () => ({ name: 'organize', view: 'tags' }) },
    { key: 'stats', label: t('shell.rail.stats'), icon: 'chart', tint: 'bg-c4', go: () => ({ name: 'stats', view: 'overview' }) },
    { key: 'settings', label: t('shell.rail.settings'), icon: 'sliders', tint: 'bg-cream', go: () => ({ name: 'settings', section: 'reading' }) }
  ]

  return (
    <nav
      aria-label={t('shell.rail.label')}
      className="bg-dots lp-rail flex w-rail shrink-0 flex-col items-center gap-2 border-r-2 border-ink-900 py-3"
    >
      {items.map((item) => {
        const active = route.name === item.key || (item.key === 'library' && route.name === 'library')
        return (
          <button
            key={item.key}
            type="button"
            data-rail={item.key}
            aria-current={active ? 'page' : undefined}
            aria-label={item.label}
            title={item.label}
            onClick={() => {
              if (active) return
              pushRoute(item.go())
            }}
            className={cn(
              'lp-pressable lp-rail-item flex h-[62px] w-[60px] flex-col items-center justify-center gap-1 rounded-item border-2 text-caption font-bold transition-[transform,box-shadow,background-color] duration-hover',
              active
                ? 'border-ink-900 bg-accent text-accent-contrast shadow-hard'
                : 'border-transparent text-ink-700 hover:border-ink-900 hover:bg-surface'
            )}
          >
            <span
              className={cn(
                'grid h-8 w-8 place-items-center rounded-full border-2 border-ink-900',
                active ? 'bg-surface' : item.tint
              )}
            >
              <Icon name={item.icon} size={20} />
            </span>
            <span className="max-w-full truncate px-1">{item.label}</span>
          </button>
        )
      })}
    </nav>
  )
}

