import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { Icon } from '@/ui'
import type { IconName } from '@/ui'
import { initialBooksScope } from '@/store/slices/scope'
import type { Route } from '@/store/slices/route'

export type TabletRailKey =
  | 'library'
  | 'continue'
  | 'notes'
  | 'organize'
  | 'stats'
  | 'settings'

const RAIL_ITEMS: readonly { key: TabletRailKey; labelKey: string; icon: IconName }[] = [
  { key: 'library', labelKey: 'shell.rail.library', icon: 'book' },
  { key: 'continue', labelKey: 'shell.rail.continue', icon: 'clock' },
  { key: 'notes', labelKey: 'shell.rail.notes', icon: 'note' },
  { key: 'organize', labelKey: 'shell.rail.organize', icon: 'tag' },
  { key: 'stats', labelKey: 'shell.rail.stats', icon: 'chart' },
  { key: 'settings', labelKey: 'shell.rail.settings', icon: 'sliders' }
]

function tabletRailRoute(
  key: TabletRailKey,
  route: Route,
  sources: ReadonlyArray<{ id: string }>
): Route {
  switch (key) {
    case 'library':
      return {
        name: 'library',
        scope:
          route.name === 'library' && route.scope.kind === 'books'
            ? route.scope
            : initialBooksScope(sources)
      }
    case 'continue':
      return { name: 'continue', view: 'reading' }
    case 'notes':
      return { name: 'notes', view: 'all' }
    case 'organize':
      return { name: 'organize', view: 'tags' }
    case 'stats':
      return { name: 'stats', view: 'overview' }
    case 'settings':
      return { name: 'settings', section: 'reading' }
  }
}

/**
 * 平板左侧常驻导轨：六项，图标 + 文字。
 * 不使用手机底部 dock；阅读器期间也保留导轨，由 v18-reader.css 处理触控 HUD 避让。
 */
export function TabletRail(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const sources = useAppStore((state) => state.sources)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const replaceRoute = useAppStore((state) => state.replaceRoute)
  const setSettingsGroup = useAppStore((state) => state.setMobileSettingsGroup)

  const active = RAIL_ITEMS.some((item) => item.key === route.name) ? route.name : null

  const onPress = (key: TabletRailKey): void => {
    const next = tabletRailRoute(key, route, sources)

    if (active === key) {
      // 再点当前导轨：回到该一级屏的根视图（例如整理子页 → 整理首页），并回顶。
      if (key === 'settings') setSettingsGroup(null)
      replaceRoute(next)
      window.dispatchEvent(new CustomEvent('lp-scroll-top', { detail: key }))
      return
    }

    if (key === 'settings') setSettingsGroup(null)
    if (key === 'settings' || route.name === 'settings') pushRoute(next)
    else replaceRoute(next)
  }

  return (
    <nav
      className="lp-t-rail"
      data-testid="tablet-rail"
      data-lp-tablet-rail
      aria-label={t('shell.rail.label')}
    >
      {RAIL_ITEMS.map((item) => {
        const selected = active === item.key
        return (
          <button
            key={item.key}
            type="button"
            className="lp-t-rail-button"
            data-testid={`tablet-rail-${item.key}`}
            data-active={selected ? 'true' : undefined}
            aria-current={selected ? 'page' : undefined}
            aria-label={t(item.labelKey)}
            title={t(item.labelKey)}
            onClick={() => onPress(item.key)}
          >
            <span className="lp-t-rail-icon" aria-hidden="true">
              <Icon name={item.icon} size={24} />
            </span>
            <span className="lp-t-rail-label">{t(item.labelKey)}</span>
          </button>
        )
      })}
    </nav>
  )
}
