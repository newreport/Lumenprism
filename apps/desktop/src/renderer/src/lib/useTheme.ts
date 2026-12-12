/**
 * 主题落地：把 store 里的外观偏好写进根元素的 data-theme 与 CSS 变量。
 *
 * 为什么不做成 Context + Provider：主题是「全局单点、整页生效」的东西，
 * Context 只会让每个用色组件多订阅一次、再逐层重渲染。CSS 变量是浏览器原生的
 * 「全局响应式」—— 变量一变，所有引用它的声明同一帧重算，不需要任何 React 重渲染。
 * 所以这里只在偏好变化时碰一次 DOM，组件照常写 text-ink-700 / bg-paper-100。
 */

import { useEffect, useState } from 'react'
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
import {
  getCurrentPluginTheme,
  getPluginThemeList,
  invalidateThemeList,
  setCurrentPluginTheme,
  setThemeStyleFromPlugin,
  subscribePluginTheme
} from '@/lib/themeStyle'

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

/**
 * 主题解析代际：themePlugin 每次变化（或首次挂载）都 +1，
 * 过期的异步结果直接丢弃，避免快速连切时旧主题晚到覆盖新主题。
 */
let themeResolveGeneration = 0

/**
 * 把设置里的 `pluginId::themeId` 解析成真正的主题条目，落到模块级 store。
 *
 * 为什么不放进 React state：useThemeApplier 挂在根屏 App，解析完成后 setState
 * 会让整棵树重渲一次。这里只写模块数据，DOM 副作用由 subscribePluginTheme
 * 驱动；组件渲染不订阅主题对象本身。
 *
 * 找不到（插件被禁用 / 卸载 / 主题改名）就回落内置主题 —— 主题只管显示，
 * 不能因为一个插件不在就让人看到半套颜色。
 */
async function resolvePluginTheme(themePlugin: string): Promise<void> {
  const ref = decodeThemeRef(themePlugin)
  const generation = ++themeResolveGeneration
  if (ref === null) {
    setCurrentPluginTheme(null)
    return
  }

  const findEntry = (list: PluginThemeEntry[]): PluginThemeEntry | null =>
    list.find((item) => item.pluginId === ref.pluginId && item.id === ref.themeId) ?? null

  let entry: PluginThemeEntry | null = null
  try {
    entry = findEntry(await getPluginThemeList())
    // 缓存可能是插件启停 / 改名前取的：第一次没找到时失效重取一次再下结论，
    // 让「插件被卸载 / 主题改名后回落内置」在不重启应用的情况下也成立。
    if (entry === null) {
      invalidateThemeList()
      entry = findEntry(await getPluginThemeList())
    }
  } catch {
    entry = null
  }
  if (generation !== themeResolveGeneration) return
  setCurrentPluginTheme(entry)
}

/** 把外观偏好写进 DOM。纯副作用，不参与渲染。 */
export function useThemeApplier(): void {
  useEffect(() => {
    const root = document.documentElement
    /** 上一次由插件主题写进去的变量名；换主题 / 换回内置时要逐个撤掉。 */
    const appliedTokens: string[] = []
    /** 上一次由插件主题写进去的字体栈变量名。 */
    const appliedFonts: string[] = []
    let systemDark = window.matchMedia(DARK_QUERY).matches
    let disposed = false

    const applyThemeDom = (): void => {
      if (disposed) return
      const state = useAppStore.getState()
      const pluginTheme = getCurrentPluginTheme()
      // 插件主题声明的 base 决定整档明暗；没有插件主题时仍按用户偏好解析
      const resolved = resolveAppTheme(state.appTheme, systemDark)
      const cssVars = accentCssVars(state.accentColor, themeModeOf(resolved))
      const pageFilter = comicFilterCss(state.comicWarmth, state.comicBrightness)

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
      for (const name of appliedFonts) root.style.removeProperty(name)
      appliedFonts.length = 0
      for (const [name, value] of [
        ['--lp-font-sans', style?.fontSans],
        ['--lp-font-mono', style?.fontMono],
        ['--lp-font-display', style?.fontDisplay]
      ] as const) {
        if (typeof value === 'string' && value.length > 0) {
          root.style.setProperty(name, value)
          appliedFonts.push(name)
        }
      }
      for (const [name, value] of Object.entries(cssVars)) {
        root.style.setProperty(`--${name}`, value)
      }
      root.style.setProperty('--comic-filter', pageFilter)
      // 先撤上一套，再写这一套：顺序反了会把上一个主题的残留颜色留在没被覆盖的令牌上
      for (const name of appliedTokens) root.style.removeProperty(`--${name}`)
      appliedTokens.length = 0
      for (const [name, value] of Object.entries(pluginTheme?.tokens ?? {})) {
        root.style.setProperty(`--${name}`, value)
        appliedTokens.push(name)
      }
      // Web 模式没有 Electron 窗口，nativeTheme 同步没有意义（桥里也没有这个方法）。
      if (!isWebMode()) {
        const mode = themeModeOf(pluginTheme?.base ?? resolved)
        window.reader.window.setThemeSource(
          state.appTheme === 'system' && pluginTheme === null ? 'system' : mode
        )
      }
    }

    // 首次挂载先按当前模块状态写一帧（设置可能在挂载前已读回），再异步解析插件主题。
    applyThemeDom()
    void resolvePluginTheme(useAppStore.getState().themePlugin)

    // 只在相关切片变化时重写 DOM；书库 / 扫描进度等高频更新不触发主题副作用。
    const unsubscribeStore = useAppStore.subscribe((next, prev) => {
      const themeRefChanged = next.themePlugin !== prev.themePlugin
      const prefsChanged =
        next.appTheme !== prev.appTheme ||
        next.accentColor !== prev.accentColor ||
        next.comicWarmth !== prev.comicWarmth ||
        next.comicBrightness !== prev.comicBrightness
      // 主题引用变化时只启动异步解析，不在此用旧插件主题重写 DOM：
      // 旧实现也是等 IPC 回来、pluginTheme state 更新后才写，避免先旧后新闪一下。
      if (themeRefChanged) void resolvePluginTheme(next.themePlugin)
      if (prefsChanged) applyThemeDom()
    })

    const query = window.matchMedia(DARK_QUERY)
    const onSystemDarkChange = (): void => {
      systemDark = query.matches
      applyThemeDom()
    }
    query.addEventListener('change', onSystemDarkChange)

    // 插件主题异步解析完成（或回落内置）后重写一次根属性与变量。
    const unsubscribePluginTheme = subscribePluginTheme(() => applyThemeDom())

    return () => {
      disposed = true
      unsubscribeStore()
      query.removeEventListener('change', onSystemDarkChange)
      unsubscribePluginTheme()
    }
  }, [])
}
