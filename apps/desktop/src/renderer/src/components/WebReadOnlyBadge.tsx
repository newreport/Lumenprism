import { useEffect } from 'react'
import { t } from '@/lib/i18n'
import { isWebMode } from '@/lib/webMode'
import { refreshWebReadOnly, startWebReadOnlySync, useWebReadOnly } from '@/lib/webAccess'
import { LockIcon } from './icons'

/**
 * 局域网只读模式徽标（桌面树）。
 *
 * 仅在浏览器 Web 模式且服务端 `webAccessMode=readonly` 时出现：固定在视口右上、
 * 不拦截指针（pointer-events-none），阅读器沉浸态也能看到。触控两棵树由各自
 * 壳层消费 `useWebReadOnly()` 渲染同款徽标（另一子代理负责）。
 *
 * 挂载时启动状态同步（status 拉取 + 聚焦/可见刷新），覆盖运行期切换权限。
 */
export function WebReadOnlyBadge(): JSX.Element | null {
  const readOnly = useWebReadOnly()

  useEffect(() => {
    startWebReadOnlySync()
    if (isWebMode()) void refreshWebReadOnly()
  }, [])

  if (!isWebMode() || !readOnly) return null

  return (
    <div
      data-testid="web-readonly-badge"
      data-lp-web-readonly="true"
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed right-4 top-14 z-[70] flex items-center gap-1.5 rounded-pill border-2 border-ink-900 bg-amber-soft px-3 py-1.5 text-footnote font-semibold text-ink-900 shadow-hard-sm"
    >
      <LockIcon size={13} />
      <span>{t('settings.web.readonly-badge')}</span>
    </div>
  )
}
