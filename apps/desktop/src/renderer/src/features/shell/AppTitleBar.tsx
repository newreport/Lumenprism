import { useEffect, useState } from 'react'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { isWebMode } from '@/lib/webMode'
import { Icon } from '@/ui'

/**
 * 应用标题栏：48px，只负责品牌、拖拽和窗口按钮。
 * 搜索 / 前进后退 / 统计 / 体检等入口已经下沉到一级栏、二级栏与页头，这里不再重复。
 * 阅读器不渲染它（阅读器自带悬浮工具栏）。
 *
 * Web 模式（浏览器里）没有窗口可管：最小化 / 最大化 / 关闭由浏览器自带控件负责，
 * 这里整组隐藏，也不订阅最大化事件。
 */
export function AppTitleBar(): JSX.Element {
  const [maximized, setMaximized] = useState(false)
  const web = isWebMode()

  useEffect(() => {
    if (web) return undefined
    const api = window.reader.window as unknown as {
      onMaximizedChange?: (listener: (maximized: boolean) => void) => () => void
    }
    return api.onMaximizedChange?.(setMaximized)
  }, [web])

  return (
    <header
      data-lp-safe-top
      className="lp-titlebar lp-drag flex h-toolbar-h shrink-0 items-center border-b-2 border-ink-900 bg-surface pl-3"
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden
          className="grid h-7 w-7 place-items-center rounded-item border-2 border-ink-900 bg-c2 text-callout font-semibold text-ink-900 shadow-hard-sm"
        >
          棱
        </span>
        <span className="text-callout font-semibold tracking-wide text-ink-900">{t('app.name')}</span>
        <span className="hidden text-caption font-semibold tracking-caption text-ink-400 sm:block">LUMENPRISM</span>
      </div>

      <div className="h-full min-w-0 flex-1" />

      {web ? null : (
        <div className="lp-no-drag flex h-full items-center">
          <WindowButton icon="minus" label={t('window.minimize')} onClick={() => window.reader.window.minimize()} />
          <WindowButton
            icon={maximized ? 'restore' : 'maximize'}
            label={maximized ? t('window.restore') : t('window.maximize')}
            onClick={() => window.reader.window.toggleMaximize()}
          />
          <WindowButton icon="close" label={t('common.close')} danger onClick={() => window.reader.window.close()} />
        </div>
      )}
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
        'flex h-full w-11 items-center justify-center text-ink-700 transition-colors duration-hover',
        danger ? 'hover:bg-c1 hover:text-paper-100' : 'hover:bg-cream hover:text-ink-900'
      )}
    >
      <Icon name={icon} size={16} />
    </button>
  )
}
