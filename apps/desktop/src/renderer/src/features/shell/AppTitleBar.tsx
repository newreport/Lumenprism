import { useEffect, useState } from 'react'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { Icon, IconButton } from '@/ui'
import type { MenuItem } from '@/ui'

/**
 * 应用标题栏：40px，拖拽区 + 后退 / 前进 + 当前页 + 搜索 + 主菜单 + 窗口按钮。
 * 阅读器不渲染它（阅读器自带悬浮工具栏）。
 */
export function AppTitleBar(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const canBack = useAppStore((state) => state.routeBack.length > 0)
  const canForward = useAppStore((state) => state.routeForward.length > 0)
  const goBack = useAppStore((state) => state.goBack)
  const goForward = useAppStore((state) => state.goForward)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const pushOverlay = useAppStore((state) => state.pushOverlay)
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    const api = window.reader.window as unknown as {
      onMaximizedChange?: (listener: (maximized: boolean) => void) => () => void
    }
    return api.onMaximizedChange?.(setMaximized)
  }, [])

  const title =
    route.name === 'library'
      ? t('shell.library')
      : route.name === 'settings'
        ? t('shell.settings-title')
        : t('shell.reader')

  const menuItems: MenuItem[] = [
    {
      id: 'settings',
      label: t('shell.menu.settings'),
      icon: 'settings',
      onSelect: () => pushRoute({ name: 'settings', section: 'reading' })
    },
    {
      id: 'stats',
      label: t('shell.menu.stats'),
      icon: 'clock',
      onSelect: () => pushRoute({ name: 'settings', section: 'stats' })
    },
    {
      id: 'health',
      label: t('shell.menu.health'),
      icon: 'warning',
      onSelect: () => pushRoute({ name: 'settings', section: 'health' })
    }
  ]

  const focusSearch = (): void => {
    window.dispatchEvent(new CustomEvent('lp:focus-search'))
  }

  return (
    <header className="lp-drag flex h-toolbar-h shrink-0 items-center gap-1 border-b border-separator bg-paper-50 px-2">
      <div className="lp-no-drag flex items-center gap-0.5">
        <IconButton
          icon="chevron-left"
          label={t('shell.back')}
          size="sm"
          disabled={!canBack}
          onClick={() => goBack()}
        />
        <IconButton
          icon="chevron-right"
          label={t('shell.forward')}
          size="sm"
          disabled={!canForward}
          onClick={() => goForward()}
        />
      </div>

      <div className="ml-1 flex min-w-0 flex-1 items-center justify-center gap-2">
        <span className="lp-type-caption hidden shrink-0 text-ink-400 sm:block">LUMENPRISM</span>
        <span className="truncate text-callout font-medium text-ink-700">{title}</span>
      </div>

      <div className="lp-no-drag flex items-center gap-0.5">
        <IconButton icon="search" label={t('shell.search-label')} size="sm" onClick={focusSearch} />
        <IconButton
          icon="more"
          label={t('shell.more')}
          size="sm"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            pushOverlay({
              kind: 'menu',
              content: 'main-menu',
              label: t('shell.more'),
              anchor: { x: rect.right - 224, y: rect.bottom + 4, width: 224, height: rect.height },
              items: menuItems
            })
          }}
        />
      </div>

      <div className="lp-no-drag ml-1 flex h-full items-center">
        <WindowButton icon="minus" label={t('window.minimize')} onClick={() => window.reader.window.minimize()} />
        <WindowButton
          icon={maximized ? 'restore' : 'maximize'}
          label={maximized ? t('window.restore') : t('window.maximize')}
          onClick={() => window.reader.window.toggleMaximize()}
        />
        <WindowButton icon="close" label={t('common.close')} danger onClick={() => window.reader.window.close()} />
      </div>
    </header>
  )
}

function WindowButton({
  icon,
  label,
  danger = false,
  onClick
}: {
  icon: 'minus' | 'maximize' | 'restore' | 'close'
  label: string
  danger?: boolean
  onClick: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        'flex h-full w-10 items-center justify-center text-ink-500 transition-colors duration-hover',
        danger ? 'hover:bg-rose hover:text-accent-contrast' : 'hover:bg-fill hover:text-ink-900'
      )}
    >
      <Icon name={icon} size={16} />
    </button>
  )
}
