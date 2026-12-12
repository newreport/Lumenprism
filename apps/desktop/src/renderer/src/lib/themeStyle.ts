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
