/**
 * 主题落地：把 store 里的外观偏好写进根元素的 data-theme 与 CSS 变量。
 *
 * 为什么不做成 Context + Provider：主题是「全局单点、整页生效」的东西，
 * Context 只会让每个用色组件多订阅一次、再逐层重渲染。CSS 变量是浏览器原生的
 * 「全局响应式」—— 变量一变，所有引用它的声明同一帧重算，不需要任何 React 重渲染。
 * 所以这里只在偏好变化时碰一次 DOM，组件照常写 text-ink-700 / bg-paper-100。
 */

import { useEffect, useMemo, useState } from 'react'
import {
  accentCssVars,
  comicFilterCss,
  resolveAppTheme,
  themeModeOf,
  type ResolvedTheme
} from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { isWebMode } from '@/lib/webMode'

const DARK_QUERY = '(prefers-color-scheme: dark)'

/** 系统当前是否深色。跟随系统模式下它是明暗的唯一来源；变化时实时重算。 */
export function useSystemDark(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia(DARK_QUERY).matches)
  useEffect(() => {
    const query = window.matchMedia(DARK_QUERY)
    const onChange = (): void => setDark(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return dark
}

/** 解析之后的外观（light / dark / black），小说阅读器等需要细节的地方用。 */
export function useResolvedTheme(): ResolvedTheme {
  const appTheme = useAppStore((state) => state.appTheme)
  const systemDark = useSystemDark()
  return resolveAppTheme(appTheme, systemDark)
}

/**
 * 首帧之前先按「跟随系统」上一次色，免得深色系统用户每次启动都先闪一帧白。
 * 真正的偏好（可能是用户手动选的）由 `useThemeApplier` 在设置读回后覆盖。
 */
export function applyBootTheme(): void {
  const root = document.documentElement
  const resolved = resolveAppTheme('system', window.matchMedia(DARK_QUERY).matches)
  root.dataset.theme = resolved
}

/** 把外观偏好写进 DOM。纯副作用，不参与渲染。 */
export function useThemeApplier(): void {
  const appTheme = useAppStore((state) => state.appTheme)
  const accentColor = useAppStore((state) => state.accentColor)
  const comicWarmth = useAppStore((state) => state.comicWarmth)
  const comicBrightness = useAppStore((state) => state.comicBrightness)
  const systemDark = useSystemDark()

  const resolved = resolveAppTheme(appTheme, systemDark)
  const cssVars = useMemo(() => accentCssVars(accentColor, themeModeOf(resolved)), [accentColor, resolved])
  const pageFilter = useMemo(() => comicFilterCss(comicWarmth, comicBrightness), [comicBrightness, comicWarmth])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = resolved
    for (const [name, value] of Object.entries(cssVars)) {
      root.style.setProperty(`--${name}`, value)
    }
    root.style.setProperty('--comic-filter', pageFilter)
    // Web 模式没有 Electron 窗口，nativeTheme 同步没有意义（桥里也没有这个方法）。
    if (!isWebMode()) {
      window.reader.window.setThemeSource(appTheme === 'system' ? 'system' : themeModeOf(resolved))
    }
  }, [appTheme, cssVars, pageFilter, resolved])
}
