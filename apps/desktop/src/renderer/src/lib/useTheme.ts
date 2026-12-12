/**
 * 主题落地：把 store 里的外观偏好写进根元素的 data-theme 与 CSS 变量。
 *
 * 为什么不做成 Context + Provider：主题是「全局单点、整页生效」的东西，
 * Context 只会让每个用色组件多订阅一次、再逐层重渲染。CSS 变量是浏览器原生的
 * 「全局响应式」—— 变量一变，所有引用它的声明同一帧重算，不需要任何 React 重渲染。
 * 所以这里只在偏好变化时碰一次 DOM，组件照常写 text-ink-700 / bg-paper-100。
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  accentCssVars,
  comicFilterCss,
  resolveAppTheme,
  themeModeOf,
  type ResolvedTheme
} from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { isWebMode } from '@/lib/webMode'
import { decodeThemeRef, type PluginThemeEntry } from '../../../shared/pluginApi/theme'
import { setThemeStyleFromPlugin } from '@/lib/themeStyle'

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
  const themePlugin = useAppStore((state) => state.themePlugin)
  const systemDark = useSystemDark()

  const resolved = resolveAppTheme(appTheme, systemDark)
  const cssVars = useMemo(() => accentCssVars(accentColor, themeModeOf(resolved)), [accentColor, resolved])
  const pageFilter = useMemo(() => comicFilterCss(comicWarmth, comicBrightness), [comicBrightness, comicWarmth])

  /*
   * 主题插件：设置里存的是 `pluginId::themeId`，这里换成真正的令牌表。
   *
   * 找不到（插件被禁用 / 卸载 / 主题改名）就回落内置主题 —— 主题只管显示，
   * 不能因为一个插件不在就让人看到半套颜色。
   */
  const [pluginTheme, setPluginTheme] = useState<PluginThemeEntry | null>(null)
  useEffect(() => {
    const ref = decodeThemeRef(themePlugin)
    if (ref === null) {
      setPluginTheme(null)
      return undefined
    }
    let alive = true
    void window.reader.plugins
      .themes()
      .then((list) => {
        if (!alive) return
        setPluginTheme(list.find((item) => item.pluginId === ref.pluginId && item.id === ref.themeId) ?? null)
      })
      .catch(() => {
        if (alive) setPluginTheme(null)
      })
    return () => {
      alive = false
    }
  }, [themePlugin])

  /** 上一次由插件主题写进去的变量名；换主题 / 换回内置时要逐个撤掉。 */
  const appliedTokens = useRef<string[]>([])
  /** 上一次由插件主题写进去的字体栈变量名。 */
  const appliedFonts = useRef<string[]>([])

  useEffect(() => {
    const root = document.documentElement
    // 插件主题声明的 base 决定整档明暗；没有插件主题时仍按用户偏好解析
    root.dataset.theme = pluginTheme?.base ?? resolved
    /*
     * 底纹开关：`decor: 'none'` 时给根元素挂标记，styles.css 据此只留纯色底。
     * 用属性而不是内联样式，是因为「关掉点阵 / 彩纸屑」是两条选择器的事，
     * 内联样式只能改颜色、改不掉 background-image。
     */
    if (pluginTheme?.decor === 'none') root.dataset.lpDecor = 'none'
    else delete root.dataset.lpDecor
    /*
     * 造型三档（圆角 / 描边 / 阴影）与字体走 CSS：styles.css 按 data 属性改写
     * 令牌，组件里写死的 rounded-card / border-2 / shadow-hard 不用动就跟着换。
     * 图标集 / 阅读器菜单 / 统计页结构要换 React 结构，走 themeStyle store。
     */
    const style = pluginTheme?.style
    root.dataset.lpIcons = style?.iconSet ?? 'memphis'
    root.dataset.lpRadius = style?.radius ?? 'round'
    root.dataset.lpBorder = style?.border ?? 'thick'
    root.dataset.lpShadow = style?.shadow ?? 'hard'
    /*
     * 字形档只影响 CSS（字距 / 字重），不进 themeStyle store —— 没有 React 结构要换。
     * 默认 `default` 不写任何规则，内置孟菲斯一个选择器都匹配不到。
     */
    root.dataset.lpType = style?.typeScale ?? 'default'
    root.dataset.lpReaderMenu = pluginTheme?.layout?.readerMenu ?? 'classic'
    root.dataset.lpStats = pluginTheme?.layout?.stats ?? 'cards'
    setThemeStyleFromPlugin(pluginTheme)
    // 字体栈：只认字体名与通用族（manifest 已清洗过），内置主题不写就撤掉
    for (const name of appliedFonts.current) root.style.removeProperty(name)
    appliedFonts.current = []
    for (const [name, value] of [
      ['--lp-font-sans', style?.fontSans],
      ['--lp-font-mono', style?.fontMono],
      ['--lp-font-display', style?.fontDisplay]
    ] as const) {
      if (typeof value === 'string' && value.length > 0) {
        root.style.setProperty(name, value)
        appliedFonts.current.push(name)
      }
    }
    for (const [name, value] of Object.entries(cssVars)) {
      root.style.setProperty(`--${name}`, value)
    }
    root.style.setProperty('--comic-filter', pageFilter)
    // 先撤上一套，再写这一套：顺序反了会把上一个主题的残留颜色留在没被覆盖的令牌上
    for (const name of appliedTokens.current) root.style.removeProperty(`--${name}`)
    appliedTokens.current = []
    for (const [name, value] of Object.entries(pluginTheme?.tokens ?? {})) {
      root.style.setProperty(`--${name}`, value)
      appliedTokens.current.push(name)
    }
    // Web 模式没有 Electron 窗口，nativeTheme 同步没有意义（桥里也没有这个方法）。
    if (!isWebMode()) {
      const mode = themeModeOf(pluginTheme?.base ?? resolved)
      window.reader.window.setThemeSource(appTheme === 'system' && pluginTheme === null ? 'system' : mode)
    }
  }, [appTheme, cssVars, pageFilter, resolved, pluginTheme])
}
