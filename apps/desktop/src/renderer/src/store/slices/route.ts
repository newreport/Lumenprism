/**
 * Slice：路由状态机。
 *
 * 目标：导航只有一个真值源。旧的 `view` 保留为兼容镜像（阅读器 / 设置页里仍有
 * 代码直接读它），但所有**写**操作都走这里，由 `route` 推导 `view`，不再让
 * 两个字段各写各的。
 *
 * 历史语义与浏览器一致：push 清空 forward；back / forward 在两条栈之间搬当前项。
 */
import type { StateCreator } from 'zustand'
import type { AppState } from '../appStore'
import type { ViewMode } from '../types'
import type { LibraryScope } from './scope'
import { LIBRARY_ALL, scopeKey } from './scope'

/** P0 的设置页仍是旧的 5 栏；P1 换成 5 组 28 叶子后再扩。 */
export type SettingsSection = 'appearance' | 'reading' | 'plugins' | 'sources' | 'data'

export type ContinueView = 'reading' | 'queue' | 'finished'
export type NotesView = 'all' | 'card' | 'export'
export type StatsView = 'overview' | 'goals' | 'achievements' | 'records'
export type OrganizeView = 'tags' | 'collections'

export type Route =
  | { name: 'library'; scope: LibraryScope }
  | { name: 'continue'; view: ContinueView }
  | { name: 'notes'; view: NotesView }
  | { name: 'organize'; view: OrganizeView }
  | { name: 'stats'; view: StatsView }
  | { name: 'network' }
  | { name: 'reader'; bookId: string }
  | { name: 'settings'; section: SettingsSection }

export interface RouteHistory {
  current: Route
  back: Route[]
  forward: Route[]
}

export const INITIAL_ROUTE: Route = { name: 'library', scope: LIBRARY_ALL }
export const INITIAL_ROUTE_HISTORY: RouteHistory = { current: INITIAL_ROUTE, back: [], forward: [] }
const MAX_HISTORY = 50

export function routeKey(route: Route): string {
  if (route.name === 'library') return `library:${scopeKey(route.scope)}`
  if (route.name === 'settings') return `settings:${route.section}`
  if (route.name === 'network') return 'network'
  if (route.name === 'reader') return `reader:${route.bookId}`
  if (route.name === 'continue') return `continue:${route.view}`
  if (route.name === 'notes') return `notes:${route.view}`
  if (route.name === 'organize') return `organize:${route.view}`
  return `stats:${route.view}`
}

export function viewForRoute(route: Route): ViewMode {
  if (route.name === 'library') return route.scope.kind === 'health' ? 'health' : 'shelf'
  if (route.name === 'reader') return 'reader'
  if (route.name === 'settings') return 'settings'
  if (route.name === 'stats') return 'stats'
  if (route.name === 'organize') return 'organize'
  if (route.name === 'network') return 'shelf'
  // P0 续读 / 笔记是占位页，底层仍是书库的兼容镜像。
  return 'shelf'
}

export function routeForView(view: ViewMode, bookId?: string | null): Route {
  if (view === 'reader' && bookId) return { name: 'reader', bookId }
  if (view === 'stats') return { name: 'stats', view: 'overview' }
  if (view === 'health') return { name: 'library', scope: { kind: 'health' } }
  if (view === 'settings') return { name: 'settings', section: 'reading' }
  if (view === 'organize') return { name: 'organize', view: 'tags' }
  return { name: 'library', scope: LIBRARY_ALL }
}

function sameRoute(a: Route, b: Route): boolean {
  return routeKey(a) === routeKey(b)
}

/** 纯函数：push 一条路由，清空 forward，最多保留 50 条 back。 */
export function pushRoute(history: RouteHistory, route: Route): RouteHistory {
  if (sameRoute(history.current, route)) return { ...history, forward: [] }
  const back = [...history.back, history.current].slice(-MAX_HISTORY)
  return { current: route, back, forward: [] }
}

/** 纯函数：替换当前路由，不动历史。 */
export function replaceRoute(history: RouteHistory, route: Route): RouteHistory {
  if (sameRoute(history.current, route)) return history
  return { ...history, current: route }
}

/** 纯函数：-1 = 后退，+1 = 前进；越界返回原对象，调用方据此不写 store。 */
export function moveRoute(history: RouteHistory, delta: -1 | 1): RouteHistory {
  if (delta === -1) {
    const previous = history.back[history.back.length - 1]
    if (!previous) return history
    return {
      current: previous,
      back: history.back.slice(0, -1),
      forward: [history.current, ...history.forward].slice(0, MAX_HISTORY)
    }
  }
  const next = history.forward[0]
  if (!next) return history
  return {
    current: next,
    back: [...history.back, history.current].slice(-MAX_HISTORY),
    forward: history.forward.slice(1)
  }
}

export interface RouteSlice {
  route: Route
  routeBack: Route[]
  routeForward: Route[]
  /** 兼容镜像：由 route 推导，所有写操作一起更新。 */
  view: ViewMode
  pushRoute(route: Route): void
  replaceRoute(route: Route): void
  goBack(): boolean
  goForward(): boolean
  /** 兼容旧调用点：按 ViewMode 导航，内部映射到 route。 */
  setView(view: ViewMode): void
}

function historyOf(state: Pick<RouteSlice, 'route' | 'routeBack' | 'routeForward'>): RouteHistory {
  return { current: state.route, back: state.routeBack, forward: state.routeForward }
}

export const createRouteSlice: StateCreator<AppState, [], [], RouteSlice> = (set, get) => ({
  route: INITIAL_ROUTE_HISTORY.current,
  routeBack: INITIAL_ROUTE_HISTORY.back,
  routeForward: INITIAL_ROUTE_HISTORY.forward,
  view: 'shelf',

  pushRoute(route) {
    const next = pushRoute(historyOf(get()), route)
    set({ route: next.current, routeBack: next.back, routeForward: next.forward, view: viewForRoute(next.current) })
  },

  replaceRoute(route) {
    const next = replaceRoute(historyOf(get()), route)
    set({ route: next.current, routeBack: next.back, routeForward: next.forward, view: viewForRoute(next.current) })
  },

  goBack() {
    const before = historyOf(get())
    const next = moveRoute(before, -1)
    if (next === before) return false
    set({ route: next.current, routeBack: next.back, routeForward: next.forward, view: viewForRoute(next.current) })
    return true
  },

  goForward() {
    const before = historyOf(get())
    const next = moveRoute(before, 1)
    if (next === before) return false
    set({ route: next.current, routeBack: next.back, routeForward: next.forward, view: viewForRoute(next.current) })
    return true
  },

  setView(view) {
    const current = get().route
    if (view === 'shelf') {
      // 从设置 / 统计返回：优先后退，保留用户从书库进入时的那条历史。
      if (current.name === 'settings' && get().goBack()) return
      get().replaceRoute({ name: 'library', scope: LIBRARY_ALL })
      return
    }
    if (view === 'settings') {
      const target: Route = { name: 'settings', section: 'reading' }
      if (current.name === 'settings') get().replaceRoute(target)
      else get().pushRoute(target)
      return
    }
    if (view === 'reader') {
      const bookId = get().session?.book.id
      if (bookId && current.name !== 'reader') get().pushRoute({ name: 'reader', bookId })
      return
    }
    get().pushRoute(routeForView(view))
  }
})
