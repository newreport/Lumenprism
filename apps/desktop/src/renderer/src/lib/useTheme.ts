/**
 * 主题落地：把 store 里的外观偏好写进根元素的 data-theme 与 CSS 变量。
 *
 * 为什么不做成 Context + Provider：主题是「全局单点、整页生效」的东西，
 * Context 只会让每个用色组件多订阅一次、再逐层重渲染。CSS 变量是浏览器原生的
 * 「全局响应式」—— 变量一变，所有引用它的声明同一帧重算，不需要任何 React 重渲染。
 * 所以这里只在偏好变化时碰一次 DOM，组件照常写 text-ink-700 / bg-paper-100。
 *
 * 性能（docs/PERF.md §7）：
 *  1. 所有 CSS 变量 / data 属性先与上一次写入值 diff，只 set/remove 真正变化的项，
 *     不再「先全撤再全写」—— 后者会让全页文字与颜色在同一帧反复重塑；
 *  2. 同一帧内的多次偏好变化合并到一次 rAF 批写；
 *  3. **不做**「换肤瞬间全局冻结 corner-shape」：实测过一版 `html[data-lp-reshaping] *`
 *     的临时冻结，反而把设置页换肤从 32ms 拖到 556ms —— 一条 `*` 规则会让整棵树
 *     做两次全量样式重算，比逐元素重算超椭圆更贵（qa-perf 1440×900，n=3）。
 */

import { useEffect, useState } from 'react'
import {
  comicFilterCss,
  resolveAppTheme,
  themeModeOf,
  type ResolvedTheme
} from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { isWebMode } from '@/lib/webMode'
import {
  decodeThemeRef,
  type PluginThemeEntry
} from '../../../shared/pluginApi/theme'
import {
  ACCENT_TOKEN_KEYS,
  resolveAccentCssVars,
  resolveBuiltinThemeEntry
} from '../../../shared/themePacks'
// 主题字体配方（字重 / 字距 / 行高 / 数字变体）的落点在 styles/type.css；
// 该 CSS 由 main.tsx 统一按顺序引入（保证晚于 styles.css），这里不再 import。
import {
  getCurrentPluginTheme,
  getPluginThemeList,
  invalidateThemeList,
  setCurrentPluginTheme,
  setThemeStyleFromPlugin,
  subscribePluginTheme
} from '@/lib/themeStyle'

const DARK_QUERY = '(prefers-color-scheme: dark)'

/** 换肤完成时间戳钩子：每次实际写 DOM 后更新，供 QA 测量「点击 → 样式落地」。 */
const THEME_SWAPPED_AT_ATTR = 'data-lp-theme-swapped-at'

/**
 * 换肤过渡开关：批量写根变量 / data 属性前置为 "1"，双 rAF（首帧在
 * transition:none 下完成重算与绘制，次帧）后移除。CSS 只在这个短暂窗口内
 * 关掉过渡，不做常驻的 html[data-*] * 全局冻结。
 */
const THEME_TRANSITION_SWITCH_ATTR = 'data-lp-theming'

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
 * 把设置里的主题引用解析成真正的主题条目，落到模块级 store。
 *
 * 解析顺序：
 *  1. `builtin:<themeId>` 宿主内置注册表同步命中 —— 不依赖插件启用状态 / 目录存在；
 *  2. 旧的 `theme-*::themeId` 引用（迁移写回前的乐观值）也能同步命中内置表；
 *  3. 其余 `pluginId::themeId` 走 IPC 插件列表（带一次失效重试）。
 *
 * 为什么不放进 React state：useThemeApplier 挂在根屏 App，解析完成后 setState
 * 会让整棵树重渲一次。这里只写模块数据，DOM 副作用由 subscribePluginTheme
 * 驱动；组件渲染不订阅主题对象本身。
 *
 * 找不到（插件被禁用 / 卸载 / 主题改名）就回落内置主题 —— 主题只管显示，
 * 不能因为一个插件不在就让人看到半套颜色。
 */
async function resolvePluginTheme(themePlugin: string): Promise<void> {
  const generation = ++themeResolveGeneration

  // 内置主题（含旧插件 ref 的乐观映射）：同步可用，不走 IPC。
  const builtin = resolveBuiltinThemeEntry(themePlugin)
  if (builtin !== null) {
    setCurrentPluginTheme(builtin)
    return
  }

  const ref = decodeThemeRef(themePlugin)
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
    /** 已写入根元素的 CSS 变量值（含字体 / accent / 主题令牌 / 滤镜），用于 diff。 */
    const appliedCss = new Map<string, string>()
    /** 已写入的 data-* 属性值（不含时间戳钩子），用于 diff。 */
    const appliedAttrs = new Map<string, string>()
    /** 上一次写入的主题令牌名集合；换主题时只撤这一套里不再出现的键。 */
    let appliedTokenNames = new Set<string>()
    let systemDark = window.matchMedia(DARK_QUERY).matches
    let disposed = false
    let frameScheduled = false
    // 换肤过渡开关的代际令牌与外层 rAF 句柄：连续换肤时只保留最后一次解除。
    let themingToken = 0
    let themingReleaseFrame = 0

    /** 武装 data-lp-theming；双 rAF 后解除，保证新值首帧不带补间。 */
    const armThemingSwitch = (): void => {
      if (disposed) return
      const token = ++themingToken
      root.setAttribute(THEME_TRANSITION_SWITCH_ATTR, '1')
      if (themingReleaseFrame) cancelAnimationFrame(themingReleaseFrame)
      themingReleaseFrame = requestAnimationFrame(() => {
        // 外层帧已消费，先清句柄；内层（绘制后）再解除开关。
        themingReleaseFrame = 0
        requestAnimationFrame(() => {
          if (disposed || token !== themingToken) return
          root.removeAttribute(THEME_TRANSITION_SWITCH_ATTR)
        })
      })
    }

    const writeCss = (name: string, value: string | null | undefined): void => {
      if (value === null || value === undefined || value === '') {
        if (appliedCss.has(name)) {
          root.style.removeProperty(name)
          appliedCss.delete(name)
        }
        return
      }
      if (appliedCss.get(name) === value) return
      root.style.setProperty(name, value)
      appliedCss.set(name, value)
    }

    const writeAttr = (name: string, value: string | null): void => {
      if (value === null) {
        if (appliedAttrs.has(name)) {
          root.removeAttribute(`data-${name}`)
          appliedAttrs.delete(name)
        }
        return
      }
      if (appliedAttrs.get(name) === value) return
      root.setAttribute(`data-${name}`, value)
      appliedAttrs.set(name, value)
    }

    const applyThemeDom = (): void => {
      if (disposed) return
      // 先关过渡再批量 diff 写入：变量 / data 属性变化期间所有控件都不补间。
      armThemingSwitch()
      const state = useAppStore.getState()
      const pluginTheme = getCurrentPluginTheme()
      // 插件主题声明的 base 决定整档明暗；没有插件主题时仍按用户偏好解析
      const resolved = resolveAppTheme(state.appTheme, systemDark)
      const mode = themeModeOf(pluginTheme?.base ?? resolved)
      const pageFilter = comicFilterCss(state.comicWarmth, state.comicBrightness)

      const style = pluginTheme?.style

      // 1) data 属性批写（值不变的不碰 DOM）。
      writeAttr('theme', pluginTheme?.base ?? resolved)
      /*
       * 底纹开关：`decor: 'none'` 时给根元素挂标记，styles.css 据此只留纯色底。
       * 用属性而不是内联样式，是因为「关掉点阵 / 彩纸屑」是两条选择器的事，
       * 内联样式只能改颜色、改不掉 background-image。
       */
      writeAttr('lp-decor', pluginTheme?.decor === 'none' ? 'none' : null)
      /*
       * 造型三档（圆角 / 描边 / 阴影）与字体走 CSS：styles.css 按 data 属性改写
       * 令牌，组件里写死的 rounded-card / border-2 / shadow-hard 不用动就跟着换。
       * 图标集 / 阅读器菜单 / 统计页结构要换 React 结构，走 themeStyle store。
       */
      writeAttr('lp-icons', style?.iconSet ?? 'memphis')
      writeAttr('lp-radius', style?.radius ?? 'round')
      writeAttr('lp-border', style?.border ?? 'thick')
      writeAttr('lp-shadow', style?.shadow ?? 'hard')
      /*
       * 字形档只影响 CSS（字距 / 字重），不进 themeStyle store —— 没有 React 结构要换。
       * 默认 `default` 不写任何规则，内置孟菲斯一个选择器都匹配不到。
       */
      writeAttr('lp-type', style?.typeScale ?? 'default')
      // 数字变体走独立 data 属性，不塞进 data-lp-type（后者取值域仍是 default/wide/heavy）。
      writeAttr('lp-numeric', style?.numericVariant ?? 'tabular')
      writeAttr('lp-reader-menu', pluginTheme?.layout?.readerMenu ?? 'classic')
      writeAttr('lp-stats', pluginTheme?.layout?.stats ?? 'cards')
      setThemeStyleFromPlugin(pluginTheme)

      // 2) 字体栈与显式排版变量：字体名只认字符串（manifest 已清洗），字重 / 行高是数字。
      // 内置主题不写这些字段（null / 缺省）就撤掉上一套的值，回落 CSS 里的现状默认。
      const fontVars: ReadonlyArray<readonly [string, string | number | null | undefined]> = [
        ['--lp-font-sans', style?.fontSans],
        ['--lp-font-mono', style?.fontMono],
        ['--lp-font-display', style?.fontDisplay],
        ['--lp-font-weight-display', style?.fontWeightDisplay],
        ['--lp-letter-spacing-display', style?.letterSpacingDisplay],
        ['--lp-line-height-body', style?.lineHeightBody]
      ]
      for (const [name, value] of fontVars) {
        if (typeof value === 'string' && value.length > 0) {
          writeCss(name, value)
        } else if (typeof value === 'number' && Number.isFinite(value)) {
          writeCss(name, String(value))
        } else {
          writeCss(name, null)
        }
      }

      // 3) 强调色家族：'theme' 时从主题默认 accent 推导（含显式 deep/soft/tint/contrast），
      //    显式预设时用 core 公式。主题 tokens 里的 accent-* 随后跳过，不能反向覆盖。
      const accentVars = resolveAccentCssVars(state.accentColor, mode, pluginTheme)
      for (const [name, value] of Object.entries(accentVars)) {
        writeCss(`--${name}`, value)
      }
      writeCss('--comic-filter', pageFilter)

      // 4) 其余主题令牌：diff 写入；上一套有、这一套没有的才 remove，
      //    不再「先全撤再全写」。accent 五件套由第 3 步统一管理。
      const nextTokenNames = new Set<string>()
      for (const [name, value] of Object.entries(pluginTheme?.tokens ?? {})) {
        if ((ACCENT_TOKEN_KEYS as readonly string[]).includes(name)) continue
        nextTokenNames.add(`--${name}`)
        writeCss(`--${name}`, value)
      }
      for (const name of appliedTokenNames) {
        if (!nextTokenNames.has(name)) writeCss(name, null)
      }
      appliedTokenNames = nextTokenNames

      // 5) 换肤完成时间戳（无 CSS 选择器引用，写属性本身不触发样式重算）。
      root.setAttribute(THEME_SWAPPED_AT_ATTR, String(performance.now()))

      // Web 模式没有 Electron 窗口，nativeTheme 同步没有意义（桥里也没有这个方法）。
      if (!isWebMode()) {
        const windowMode = themeModeOf(pluginTheme?.base ?? resolved)
        window.reader.window.setThemeSource(
          state.appTheme === 'system' && pluginTheme === null ? 'system' : windowMode
        )
      }
    }

    /** 同一帧内多次偏好变化合并成一次写 DOM。 */
    const scheduleApply = (): void => {
      if (disposed || frameScheduled) return
      frameScheduled = true
      requestAnimationFrame(() => {
        frameScheduled = false
        applyThemeDom()
      })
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
      if (prefsChanged) scheduleApply()
    })

    const query = window.matchMedia(DARK_QUERY)
    const onSystemDarkChange = (): void => {
      systemDark = query.matches
      scheduleApply()
    }
    query.addEventListener('change', onSystemDarkChange)

    // 插件主题异步解析完成（或回落内置）后重写一次根属性与变量。
    const unsubscribePluginTheme = subscribePluginTheme(() => scheduleApply())

    return () => {
      disposed = true
      themingToken++
      if (themingReleaseFrame) cancelAnimationFrame(themingReleaseFrame)
      root.removeAttribute(THEME_TRANSITION_SWITCH_ATTR)
      unsubscribeStore()
      query.removeEventListener('change', onSystemDarkChange)
      unsubscribePluginTheme()
    }
  }, [])
}

/*
 * 主题卡片悬停预览：把一套主题的令牌 / 字体 / 档位写到**指定元素**上。
 *
 * 与 useThemeApplier 的区别：
 *  - 只改传入的 el（卡片自身及其后代通过 CSS 变量继承），不碰 documentElement；
 *  - 不写模块级 themeStyle store、不 emit、不触发任何订阅者，纯 DOM 副作用；
 *  - entry 为 null 时撤掉本函数上一次写过的全部属性 / 变量，卡片回到宿主默认观感。
 *
 * 注意：data-theme 与 data-lp-* 选择器都是后代选择器，挂在卡片根节点上即可让
 * 卡片内部的 mock 控件整体换肤；卡片外的真实页面不受影响。
 */
const PREVIEW_DATA_KEYS = [
  'theme',
  'lpDecor',
  'lpIcons',
  'lpRadius',
  'lpBorder',
  'lpShadow',
  'lpType',
  'lpNumeric',
  'lpReaderMenu',
  'lpStats'
] as const

const PREVIEW_FONT_VARS = [
  '--lp-font-sans',
  '--lp-font-mono',
  '--lp-font-display',
  '--lp-font-weight-display',
  '--lp-letter-spacing-display',
  '--lp-line-height-body'
] as const

/** 每个预览元素上一次写入的 CSS 变量名（WeakMap：元素卸载后自动回收）。 */
const previewWrittenVars = new WeakMap<HTMLElement, string[]>()

export function applyThemeVarsToElement(el: HTMLElement, entry: PluginThemeEntry | null): void {
  // 先撤上一次预览写过的东西，避免换主题时旧令牌 / 旧字体残留。
  const previousVars = previewWrittenVars.get(el) ?? []
  for (const name of previousVars) el.style.removeProperty(name)
  for (const key of PREVIEW_DATA_KEYS) el.removeAttribute(`data-${key}`)
  previewWrittenVars.set(el, [])
  if (entry === null) return

  const written: string[] = []
  const setVar = (name: string, value: string): void => {
    el.style.setProperty(name, value)
    written.push(name)
  }

  const style = entry.style
  el.dataset.theme = entry.base
  if (entry.decor === 'none') el.dataset.lpDecor = 'none'
  el.dataset.lpIcons = style?.iconSet ?? 'memphis'
  el.dataset.lpRadius = style?.radius ?? 'round'
  el.dataset.lpBorder = style?.border ?? 'thick'
  el.dataset.lpShadow = style?.shadow ?? 'hard'
  el.dataset.lpType = style?.typeScale ?? 'default'
  el.dataset.lpNumeric = style?.numericVariant ?? 'tabular'
  el.dataset.lpReaderMenu = entry.layout?.readerMenu ?? 'classic'
  el.dataset.lpStats = entry.layout?.stats ?? 'cards'

  // 强调色派生变量先写（与根应用顺序一致）：'theme' 跟随该卡片主题默认，
  // 显式预设覆盖；主题 tokens 里的 accent-* 随后跳过，不能反向覆盖。
  // 只读当前外观偏好，不写 store。
  const state = useAppStore.getState()
  const resolved = resolveAppTheme(state.appTheme, window.matchMedia(DARK_QUERY).matches)
  const previewMode = themeModeOf(entry.base ?? resolved)
  for (const [name, value] of Object.entries(
    resolveAccentCssVars(state.accentColor, previewMode, entry)
  )) {
    setVar(`--${name}`, value)
  }
  for (const [name, value] of Object.entries(entry.tokens)) {
    if ((ACCENT_TOKEN_KEYS as readonly string[]).includes(name)) continue
    setVar(`--${name}`, value)
  }

  const fontVars: ReadonlyArray<readonly [string, string | number | null | undefined]> = [
    ['--lp-font-sans', style?.fontSans],
    ['--lp-font-mono', style?.fontMono],
    ['--lp-font-display', style?.fontDisplay],
    ['--lp-font-weight-display', style?.fontWeightDisplay],
    ['--lp-letter-spacing-display', style?.letterSpacingDisplay],
    ['--lp-line-height-body', style?.lineHeightBody]
  ]
  for (const [name, value] of fontVars) {
    if (typeof value === 'string' && value.length > 0) {
      setVar(name, value)
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      setVar(name, String(value))
    }
  }
  previewWrittenVars.set(el, written)
}
