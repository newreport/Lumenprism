/**
 * 手机树的导航表（第十一批）。
 *
 * 手机树只有 **4 个 dock 位**：书库 / 续读 / 三合一（笔记·整理·统计）/ 设置。
 * 路由本身没有变（还是 `Route` 的 7 种 name），只是把「笔记 / 整理 / 统计」三个
 * 一级位并进一个 dock 位、用页内分段控件切换。这样做的好处是：
 *
 * - 切档断言「当前路由相同」不必为手机再发明一套路由名；
 * - 桌面 6 项、手机 4 项共用同一份 `Route`，两棵树看到的页面真值完全一致。
 */
import { initialBooksScope } from '@/store/slices/scope'
import type { Route } from '@/store/slices/route'
import type { MobileTripleView } from '@/store/slices/mobile'
import type { IconName } from '@/ui'

export type DockKey = 'library' | 'continue' | 'triple' | 'settings'

export const MOBILE_DOCK_ORDER: readonly DockKey[] = ['library', 'continue', 'triple', 'settings']

export interface MobileDockItem {
  key: DockKey
  labelKey: string
  icon: IconName
}

export const MOBILE_DOCK_ITEMS: readonly MobileDockItem[] = [
  { key: 'library', labelKey: 'shell.rail.library', icon: 'book' },
  { key: 'continue', labelKey: 'shell.rail.continue', icon: 'clock' },
  { key: 'triple', labelKey: 'shell.dock.workbench', icon: 'note' },
  { key: 'settings', labelKey: 'shell.rail.settings', icon: 'settings' }
]

/** 三合一三个子页的路由 name 与分段控件标签共用的 key。 */
export const TRIPLE_SEGMENTS: ReadonlyArray<{ view: MobileTripleView; labelKey: string }> = [
  { view: 'notes', labelKey: 'shell.rail.notes' },
  { view: 'organize', labelKey: 'shell.rail.organize' },
  { view: 'stats', labelKey: 'shell.rail.stats' }
]

export function isTripleRoute(route: Route): route is Extract<Route, { name: 'notes' | 'organize' | 'stats' }> {
  return route.name === 'notes' || route.name === 'organize' || route.name === 'stats'
}

/** 当前路由落在哪个 dock 位。阅读器不属于任何 dock 位（返回 null，dock 隐藏）。 */
export function dockKeyForRoute(route: Route): DockKey | null {
  if (route.name === 'library') return 'library'
  if (route.name === 'continue') return 'continue'
  if (isTripleRoute(route)) return 'triple'
  if (route.name === 'settings') return 'settings'
  return null
}

/** 三合一里当前停在哪一页（route 与 store 镜像同源，route 优先）。 */
export function tripleViewForRoute(route: Route, fallback: MobileTripleView): MobileTripleView {
  if (route.name === 'notes') return 'notes'
  if (route.name === 'organize') return 'organize'
  if (route.name === 'stats') return 'stats'
  return fallback
}

export const TRIPLE_DEFAULT_VIEWS: Record<MobileTripleView, Route> = {
  notes: { name: 'notes', view: 'all' },
  organize: { name: 'organize', view: 'tags' },
  stats: { name: 'stats', view: 'overview' }
}

/**
 * 点 dock 位 → 落哪条路由。
 *
 * - 书库：保留当前「书源 › 分类」，不在书库时回到默认书源；
 * - 续读：恒回「在读」首屏（与桌面 `railRouteFor` 同口径）；
 * - 三合一：**停在用户上次看的那一页**，而不是每次都跳回笔记；
 * - 设置：恒回设置组 **根屏**（`mobileSettingsGroup = null` 由调用方重置）。
 */
export function dockRouteFor(
  key: DockKey,
  route: Route,
  sources: ReadonlyArray<{ id: string }>,
  tripleView: MobileTripleView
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
    case 'triple':
      return TRIPLE_DEFAULT_VIEWS[tripleView]
    case 'settings':
      return { name: 'settings', section: 'reading' }
  }
}
