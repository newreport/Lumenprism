import { useEffect, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import {
  PrismMark,
  WindowCloseIcon,
  WindowMaximizeIcon,
  WindowMinimizeIcon,
  WindowRestoreIcon
} from './icons'
import { t } from '@/lib/i18n'

const CHROME_BTN =
  'lp-no-drag flex w-[46px] items-center justify-center text-ink-500 transition-colors duration-150 hover:bg-ink-100/70 hover:text-ink-900'

export function TitleBar(): JSX.Element {
  const view = useAppStore((state) => state.view)
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    try {
      // 主进程的加法能力，不在 ReaderApi 契约内：缺失时平静降级，图标固定为「最大化」
      const api = window.reader.window as unknown as {
        onMaximizedChange?: (listener: (maximized: boolean) => void) => () => void
      }
      if (typeof api.onMaximizedChange !== 'function') return undefined
      return api.onMaximizedChange(setMaximized)
    } catch {
      // 纯浏览器预览环境没有 preload
      return undefined
    }
  }, [])

  function invoke(action: 'minimize' | 'toggleMaximize' | 'close'): void {
    try {
      window.reader.window[action]()
    } catch {
      // 非 Electron 环境（纯浏览器预览）下静默忽略
    }
  }

  return (
    <header
      className={cn(
        'lp-drag relative z-40 flex h-11 shrink-0 items-center justify-between border-b transition-colors duration-300',
        view === 'reader'
          ? 'border-accent-contrast/10 bg-ink-900 text-accent-contrast'
          : 'border-ink-100/70 bg-paper-50/85 '
      )}
    >
      <div className="flex min-w-0 items-center gap-2 pl-4">
        <PrismMark size={18} />
        <span
          className={cn(
            'truncate text-[13px] font-semibold tracking-tight',
            view === 'reader' ? 'text-accent-contrast/90' : 'text-ink-900'
          )}
        >
          {t('app.title')}</span>
        <span
          className={cn(
            'ml-1 hidden rounded-full px-2 py-[2px] text-[10px] font-medium sm:inline',
            view === 'reader' ? 'bg-accent-contrast/10 text-accent-contrast/60' : 'bg-paper-100 text-ink-500'
          )}
        >
          {t('app.preview-badge')}</span>
      </div>

      <div className="flex h-full items-stretch">
        <button
          type="button"
          aria-label={t('window.minimize')}
          className={CHROME_BTN}
          onClick={() => invoke('minimize')}
        >
          <WindowMinimizeIcon />
        </button>
        <button
          type="button"
          aria-label={maximized ? t('window.restore') : t('window.maximize')}
          className={CHROME_BTN}
          onClick={() => invoke('toggleMaximize')}
        >
          {maximized ? <WindowRestoreIcon /> : <WindowMaximizeIcon />}
        </button>
        <button
          type="button"
          aria-label={t('common.close')}
          className={cn(
            'lp-no-drag flex w-[46px] items-center justify-center text-ink-500 transition-colors duration-150',
            'hover:bg-c1 hover:text-accent-contrast'
          )}
          onClick={() => invoke('close')}
        >
          <WindowCloseIcon />
        </button>
      </div>
    </header>
  )
}
