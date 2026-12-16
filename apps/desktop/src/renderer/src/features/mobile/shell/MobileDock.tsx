import { useAppStore } from '@/store/appStore'
import { useT } from '@/lib/i18n'
import { Icon } from '@/ui'
import { MOBILE_DOCK_ITEMS, dockKeyForRoute, dockRouteFor } from './mobileRoutes'

/**
 * 手机底部 dock：**固定 4 项**（书库 / 续读 / 工作台 / 设置）。
 *
 * 与上一轮的区别（用户复测点名的第一条）：设置页**不再隐藏** dock。
 * dock 是常驻布局的一部分，只在阅读器里让位（阅读器是全屏阅读，不需要导航）。
 * 再点当前项 = 回到该页顶部（设置页则是回到组列表根屏），与手机原生应用一致。
 *
 * 放在正常流里而不是 `position: fixed`：这样主区不用写任何「让位 margin / padding」，
 * 也就没有「绝对定位的书库层盖住标签栏」这类历史问题（第十批为此折腾了三轮）。
 */
export function MobileDock(): JSX.Element {
  const t = useT()
  const route = useAppStore((state) => state.route)
  const sources = useAppStore((state) => state.sources)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const replaceRoute = useAppStore((state) => state.replaceRoute)
  const tripleView = useAppStore((state) => state.mobileTripleView)
  const setSettingsGroup = useAppStore((state) => state.setMobileSettingsGroup)

  const active = dockKeyForRoute(route)

  const onPress = (key: (typeof MOBILE_DOCK_ITEMS)[number]['key']): void => {
    if (active === key) {
      // 再点一次当前项：设置回组列表根屏，其他页回顶部。
      if (key === 'settings') {
        setSettingsGroup(null)
        window.dispatchEvent(new CustomEvent('lp-scroll-top', { detail: 'settings' }))
      } else {
        window.dispatchEvent(new CustomEvent('lp-scroll-top', { detail: key }))
      }
      return
    }
    if (key === 'settings') setSettingsGroup(null)
    const next = dockRouteFor(key, route, sources, tripleView)
    // 进 / 出设置页走 push（设置是「二级」性质，返回能回去）；四个 dock 位之间平级切换走
    // replace，否则一路点 dock 会把返回栈堆成一串谁也不看的旧页面。
    if (key === 'settings' || route.name === 'settings') pushRoute(next)
    else replaceRoute(next)
  }

  return (
    <nav data-testid="mobile-dock" data-lp-dock aria-label={t('shell.rail.label')} className="lp-v17-dock">
      {MOBILE_DOCK_ITEMS.map((item) => {
        const selected = active === item.key
        return (
          <button
            key={item.key}
            type="button"
            data-lp-dock-item
            data-dock-key={item.key}
            data-lp-dock-icon={item.icon}
            data-active={selected ? 'true' : undefined}
            aria-current={selected ? 'page' : undefined}
            onClick={() => onPress(item.key)}
            className="lp-v17-dock-item"
          >
            <Icon name={item.icon} size={20} />
            <span className="lp-v17-dock-label">{t(item.labelKey)}</span>
          </button>
        )
      })}
    </nav>
  )
}
