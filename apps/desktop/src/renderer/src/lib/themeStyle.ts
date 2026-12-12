/**
 * 主题风格与结构的当前取值（图标集 / 圆角 / 描边 / 阴影 / 阅读器菜单 / 统计页）。
 *
 * 为什么单独一个极小的外部 store，而不是塞进 appStore：
 * 基础层组件（Icon）需要读它，而 appStore 是「重对象、会被深度遍历」的应用状态；
 * 一个只装六个字符串的订阅点更合适 —— 主题切换时只有真正用到的组件重渲染。
 *
 * 圆角 / 描边 / 阴影 / 字体走 CSS（`useThemeApplier` 写 data 属性与变量），
 * 图标集 / 阅读器菜单 / 统计页结构要换 React 结构，走这里。
 */

import { useSyncExternalStore } from 'react'
import {
  BUILTIN_THEME_LAYOUT,
  BUILTIN_THEME_STYLE,
  type PluginThemeEntry,
  type ThemeBorder,
  type ThemeIconSet,
  type ThemeRadius,
  type ThemeReaderMenu,
  type ThemeShadow,
  type ThemeStatsLayout
} from '../../../shared/pluginApi/theme'

export interface ThemeStyleState {
  iconSet: ThemeIconSet
  radius: ThemeRadius
  border: ThemeBorder
  shadow: ThemeShadow
  readerMenu: ThemeReaderMenu
  stats: ThemeStatsLayout
}

const BUILTIN: ThemeStyleState = {
  iconSet: BUILTIN_THEME_STYLE.iconSet,
  radius: BUILTIN_THEME_STYLE.radius,
  border: BUILTIN_THEME_STYLE.border,
  shadow: BUILTIN_THEME_STYLE.shadow,
  readerMenu: BUILTIN_THEME_LAYOUT.readerMenu,
  stats: BUILTIN_THEME_LAYOUT.stats
}

let current: ThemeStyleState = BUILTIN
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function getThemeStyle(): ThemeStyleState {
  return current
}

/** 按当前插件主题刷新；传 null（内置主题 / 插件不在）就整份回落内置孟菲斯。 */
export function setThemeStyleFromPlugin(theme: PluginThemeEntry | null): void {
  const next: ThemeStyleState = {
    iconSet: theme?.style?.iconSet ?? BUILTIN.iconSet,
    radius: theme?.style?.radius ?? BUILTIN.radius,
    border: theme?.style?.border ?? BUILTIN.border,
    shadow: theme?.style?.shadow ?? BUILTIN.shadow,
    readerMenu: theme?.layout?.readerMenu ?? BUILTIN.readerMenu,
    stats: theme?.layout?.stats ?? BUILTIN.stats
  }
  if (
    next.iconSet === current.iconSet &&
    next.radius === current.radius &&
    next.border === current.border &&
    next.shadow === current.shadow &&
    next.readerMenu === current.readerMenu &&
    next.stats === current.stats
  ) {
    return
  }
  current = next
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/*
 * 插件主题对象（令牌表 + style / layout）的模块级存放点。
 *
 * 为什么不放在 useThemeApplier 的 React state 里：useThemeApplier 挂在根屏 App，
 * 主题解析完成后 setState 会让整棵树重渲一次。这里只存数据 + 提供订阅，
 * 由 useThemeApplier 的 DOM 副作用在解析完成时读取并写根属性 / CSS 变量；
 * 组件渲染不订阅它（图标 / 菜单 / 统计结构走上面的 ThemeStyleState）。
 */
let currentPluginTheme: PluginThemeEntry | null = null
const pluginThemeListeners = new Set<() => void>()

export function getCurrentPluginTheme(): PluginThemeEntry | null {
  return currentPluginTheme
}

/** 解析出的插件主题落模块；引用相同（同一缓存对象 / 同为 null）就不广播。 */
export function setCurrentPluginTheme(theme: PluginThemeEntry | null): void {
  if (currentPluginTheme === theme) return
  currentPluginTheme = theme
  for (const listener of pluginThemeListeners) listener()
}

/** 主题解析完成（或回落内置）时通知 DOM 副作用重写一次根属性与变量。 */
export function subscribePluginTheme(listener: () => void): () => void {
  pluginThemeListeners.add(listener)
  return () => {
    pluginThemeListeners.delete(listener)
  }
}

/*
 * 主题列表 IPC 缓存。
 *
 * 首次解析主题时取一次 `plugins.themes()`；之后同一会话内切换主题直接复用，
 * 不再每次切换都等一次 IPC 往返。插件启停 / 主题改名后由插件管理侧调用
 * invalidateThemeList() 失效（渲染层当前没有插件变更推送事件，见交付说明）。
 *
 * 失败不写缓存、清掉 in-flight Promise，下次切换 / 启动可以重试。
 */
let themeListCache: PluginThemeEntry[] | null = null
let themeListPromise: Promise<PluginThemeEntry[]> | null = null

export function getPluginThemeList(): Promise<PluginThemeEntry[]> {
  if (themeListCache !== null) return Promise.resolve(themeListCache)
  if (themeListPromise === null) {
    themeListPromise = window.reader.plugins
      .themes()
      .then((list) => {
        themeListCache = list
        return list
      })
      .catch((error: unknown) => {
        themeListPromise = null
        throw error
      })
  }
  return themeListPromise
}

/** 插件启停 / 主题改名 / 重新加载后调用：丢弃缓存与进行中的请求。 */
export function invalidateThemeList(): void {
  themeListCache = null
  themeListPromise = null
}

/** 组件里读当前风格；只需要其中一个字段时用 `useThemeStyleValue('stats')`。 */
export function useThemeStyle(): ThemeStyleState {
  return useSyncExternalStore(subscribe, getThemeStyle, getThemeStyle)
}

export function useThemeStyleValue<K extends keyof ThemeStyleState>(key: K): ThemeStyleState[K] {
  return useSyncExternalStore(
    subscribe,
    () => current[key],
    () => BUILTIN[key]
  )
}
