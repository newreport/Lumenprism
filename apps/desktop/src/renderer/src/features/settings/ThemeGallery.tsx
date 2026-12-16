/**
 * 主题卡片网格（设置 → 外观 → 主题）。
 *
 * 主题来源（2026-12 起）：
 *  - 宿主内置：孟菲斯（空引用）+ 8 套原插件主题（`builtin:<themeId>`），
 *    按 family 分成「基础 / 赛博 / 黏土 / Y2K / 粗野」五组，不依赖插件启用状态；
 *  - 第三方插件：IPC 列表里除 4 个已内置来源插件的重复主题外，照旧按插件分组。
 *
 * 与旧下拉的区别：
 *  - 每张卡用主题自己的 tokens / 圆角档 / 阴影档 / 图标集画一个纯 CSS 迷你预览，
 *    不使用任何截图文件；
 *  - 悬停 / 键盘聚焦只更新本组件的局部 state（预览舞台 + 卡片预览盒内联样式），
 *    **不调用 setThemeStyleFromPlugin、不写 store、不碰 <html> 的 data-lp-***，
 *    所以整页不会跟着悬停预览重渲或换肤；
 *  - 点击 / Enter / Space 才走原有落盘路径 updateSettings({ themePlugin })，
 *    空串 = 内置孟菲斯；
 *  - 视觉隐藏但真实可用的 <select data-testid="theme-plugin-select"> 保留：
 *    既有 QA（tools/qa-theme-plugin.cjs）直接读 select.value / options，
 *    并通过「写 value + 派发 change」切主题，所以它必须是原生 select 且可派发事件。
 *
 * 文案全部走 shared/i18n（settings.appearance.theme-gallery.*）；
 * 内置主题名 / 说明与 family 标题来自 shared/themePacks 的四语内联对象，
 * 第三方插件的本地化字段来自插件清单。
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import { t, type Locale } from '@/lib/i18n'
import { useAppTree } from '@/lib/useLayoutTier'
import {
  BUILTIN_THEME_LAYOUT,
  BUILTIN_THEME_STYLE,
  encodeThemeRef,
  type PluginThemeEntry,
  type ThemeBorder,
  type ThemeIconSet,
  type ThemeRadius,
  type ThemeReaderMenu,
  type ThemeShadow,
  type ThemeStatsLayout,
  type ThemeTypeScale
} from '../../../../shared/pluginApi/theme'
import {
  BUILTIN_THEMES,
  THEME_FAMILY_LABELS,
  THEME_FAMILY_ORDER,
  encodeBuiltinThemeRef,
  isDuplicateBuiltinPluginTheme,
  legacyRefToBuiltin,
  toPluginThemeEntry,
  type ThemeFamily
} from '../../../../shared/themePacks'
import { useSettings } from './model'
// 卡片网格样式（styles/theme-gallery.css）由 main.tsx 统一按顺序引入。

/* ── 内置孟菲斯的兜底令牌（styles.css :root / [data-theme='dark']）──────────────
 * 内置主题没有 tokens，预览只能用宿主默认色；深色 / 纯黑用同一套暗底。
 * 只用于画预览盒，不写回任何 CSS 变量。 */
const BUILTIN_PALETTE = {
  light: {
    paper: '251 245 233', // --paper-50
    surface: '255 255 255', // --surface
    ink: '20 20 20', // --ink-900
    accent: '0 122 255', // --accent
    accentDeep: '0 98 204' // --accent-deep
  },
  dark: {
    paper: '27 26 31', // [data-theme='dark'] --paper-50（black 为 0 0 0，预览取 dark 即可）
    surface: '38 36 43', // --surface
    ink: '243 238 228', // --ink-900
    accent: '0 122 255',
    accentDeep: '0 98 204'
  }
} as const

/* ── 圆角档 → 迷你预览 px ─────────────────────────────────────────────────────
 * 来源：docs/THEME-PACKS.md §1 语义表 + styles.css 各 [data-lp-radius] 块的
 * --lp-radius-card / --lp-radius-item：
 *   round 卡片 18px；sharp 卡片 4px（预览取 2px 表达「近直角」，与 sub/source 档一致）；
 *   clay 卡片 28px、item 26px（预览取 26px）；bubble 卡片 34px；square 卡片 2px。
 * 这里是卡片内小预览的示意值，不是宿主令牌本身（令牌仍由 useThemeApplier 写根属性）。 */
const RADIUS_PX: Record<ThemeRadius, number> = {
  sharp: 2,
  round: 18,
  clay: 26,
  bubble: 34,
  square: 2
}

/* 描边档 → 预览盒边框宽度（来源：styles.css [data-lp-border] 各块）。 */
const BORDER_WIDTH_PX: Record<ThemeBorder, number> = {
  thick: 2, // 内置 2px 硬描边
  thin: 1, // 1px 细线
  none: 0, // 黏土靠阴影分界
  gloss: 1, // Y2K 亮暗边（预览用 1px 实边近似，真实亮暗边是双色阴影）
  bold: 2.5 // 粗野 2.5px 硬边
}

/* 图标集小样：线宽 / 端点 / 拐角写在 theme-gallery.css（`[data-tg-icons=…]`），
 * 这里只负责把 iconSet 落到 `data-tg-icons`。理由见 ThemeMiniPreview 里的注释：
 * 预览 SVG 不能带 stroke-linecap 属性，否则会污染宿主的图标集统计。 */

/* ── 造型档位 → 本地化短语 ──────────────────────────────────────────────────
 * 键：settings.appearance.theme-gallery.{tag-*,icon,radius,border,shadow,
 * type-scale,reader-menu,stats}.<档位>，四份语言包齐备。
 * 文案是「这个主题会改什么」的标签值，不是主题名本身。
 *
 * 为什么全部写成**字面量键映射**、而不是 `t(`${前缀}${组}.${档}`)`：
 * 静态闸门（tools/verify-i18n-keys.cjs 与 verify:i18n M4-10）只认字面量实参，
 * 模板拼出来的 key 会整组漏网 —— 第十二批就是因为这套模板，界面上直接显示
 * `settings.appearance.theme-gallery.tag-icon-set` 与 `...icon.clay` 共 36 条。
 * 以后再加档位：在这几张表里加一行字面量，别回到模板写法。
 * 表里存 **key 本身**、在渲染时再 `t()`，避免模块级求值把界面语言钉死在首帧。 */
const TAG_CATEGORY_KEY = {
  icon: 'settings.appearance.theme-gallery.tag-icon-set',
  radius: 'settings.appearance.theme-gallery.tag-radius',
  border: 'settings.appearance.theme-gallery.tag-border',
  shadow: 'settings.appearance.theme-gallery.tag-shadow',
  type: 'settings.appearance.theme-gallery.tag-type',
  'reader-menu': 'settings.appearance.theme-gallery.tag-reader-menu',
  stats: 'settings.appearance.theme-gallery.tag-stats'
} as const

const ICON_SET_KEY: Record<ThemeIconSet, string> = {
  memphis: 'settings.appearance.theme-gallery.icon.memphis',
  cyber: 'settings.appearance.theme-gallery.icon.cyber',
  clay: 'settings.appearance.theme-gallery.icon.clay',
  y2k: 'settings.appearance.theme-gallery.icon.y2k',
  brutal: 'settings.appearance.theme-gallery.icon.brutal'
}

const RADIUS_KEY: Record<ThemeRadius, string> = {
  round: 'settings.appearance.theme-gallery.radius.round',
  sharp: 'settings.appearance.theme-gallery.radius.sharp',
  clay: 'settings.appearance.theme-gallery.radius.clay',
  bubble: 'settings.appearance.theme-gallery.radius.bubble',
  square: 'settings.appearance.theme-gallery.radius.square'
}

const BORDER_KEY: Record<ThemeBorder, string> = {
  thick: 'settings.appearance.theme-gallery.border.thick',
  thin: 'settings.appearance.theme-gallery.border.thin',
  none: 'settings.appearance.theme-gallery.border.none',
  gloss: 'settings.appearance.theme-gallery.border.gloss',
  bold: 'settings.appearance.theme-gallery.border.bold'
}

const SHADOW_KEY: Record<ThemeShadow, string> = {
  hard: 'settings.appearance.theme-gallery.shadow.hard',
  glow: 'settings.appearance.theme-gallery.shadow.glow',
  flat: 'settings.appearance.theme-gallery.shadow.flat',
  clay: 'settings.appearance.theme-gallery.shadow.clay',
  gloss: 'settings.appearance.theme-gallery.shadow.gloss',
  sticker: 'settings.appearance.theme-gallery.shadow.sticker'
}

const TYPE_SCALE_KEY: Record<ThemeTypeScale, string> = {
  default: 'settings.appearance.theme-gallery.type-scale.default',
  wide: 'settings.appearance.theme-gallery.type-scale.wide',
  heavy: 'settings.appearance.theme-gallery.type-scale.heavy'
}

const READER_MENU_KEY: Record<ThemeReaderMenu, string> = {
  classic: 'settings.appearance.theme-gallery.reader-menu.classic',
  hud: 'settings.appearance.theme-gallery.reader-menu.hud'
}

const STATS_LAYOUT_KEY: Record<ThemeStatsLayout, string> = {
  cards: 'settings.appearance.theme-gallery.stats.cards',
  terminal: 'settings.appearance.theme-gallery.stats.terminal'
}

interface GalleryItem {
  value: string
  pluginId: string
  pluginName: string
  name: string
  description: string
  /** 分组：内置 family，或第三方插件（'plugin'）。 */
  family: ThemeFamily | 'plugin'
  /** null = 内置孟菲斯（没有插件主题对象）。 */
  entry: PluginThemeEntry | null
}

interface GalleryGroup {
  key: string
  title: string
  family: ThemeFamily | 'plugin'
  pluginId?: string
  items: GalleryItem[]
}

interface PreviewTag {
  category: string
  value: string
}

interface PreviewModel {
  value: string
  name: string
  description: string
  /** 以下颜色都是 "r g b" 三元组，渲染时包 rgb()。 */
  paper: string
  surface: string
  ink: string
  accent: string
  accentDeep: string
  radius: ThemeRadius
  border: ThemeBorder
  shadow: ThemeShadow
  iconSet: ThemeIconSet
  tags: PreviewTag[]
}

function pickLocalized(text: Record<string, string> | undefined, locale: Locale): string {
  if (!text) return ''
  return text[locale] ?? text['zh-Hans'] ?? text.en ?? ''
}

function toTriplet(value: string | undefined, fallback: string): string {
  if (typeof value === 'string' && /^\d{1,3}\s+\d{1,3}\s+\d{1,3}$/.test(value.trim())) {
    return value.trim()
  }
  return fallback
}

/**
 * 预览盒的造型全部交给 CSS：
 *  TSX 只把主题的五个 RGB 三元组 + 圆角 / 描边尺寸写成局部 CSS 变量，
 *  再用 data-tg-shadow 选阴影档 —— 颜色函数一律留在 theme-gallery.css 里，
 *  这样既守住 verify:design-tokens「渲染层不写颜色字面量」的闸门，
 *  也让悬停样式变化只是一次属性更新。
 */
function previewVars(model: PreviewModel): React.CSSProperties {
  return {
    '--lp-tg-paper': model.paper,
    '--lp-tg-surface': model.surface,
    '--lp-tg-ink': model.ink,
    '--lp-tg-accent': model.accent,
    '--lp-tg-accent-deep': model.accentDeep,
    '--lp-tg-radius': `${RADIUS_PX[model.radius]}px`,
    '--lp-tg-border': `${BORDER_WIDTH_PX[model.border]}px`
  } as React.CSSProperties
}

function buildPreviewModel(item: GalleryItem, dark: boolean): PreviewModel {
  const entry = item.entry
  const style = entry?.style ?? BUILTIN_THEME_STYLE
  const layout = entry?.layout ?? BUILTIN_THEME_LAYOUT
  const tokens = entry?.tokens ?? {}
  const fallback = dark ? BUILTIN_PALETTE.dark : BUILTIN_PALETTE.light

  const tags: PreviewTag[] = [
    {
      category: t(TAG_CATEGORY_KEY.icon),
      value: t(ICON_SET_KEY[style.iconSet ?? BUILTIN_THEME_STYLE.iconSet])
    },
    {
      category: t(TAG_CATEGORY_KEY.radius),
      value: t(RADIUS_KEY[style.radius ?? BUILTIN_THEME_STYLE.radius])
    },
    {
      category: t(TAG_CATEGORY_KEY.border),
      value: t(BORDER_KEY[style.border ?? BUILTIN_THEME_STYLE.border])
    },
    {
      category: t(TAG_CATEGORY_KEY.shadow),
      value: t(SHADOW_KEY[style.shadow ?? BUILTIN_THEME_STYLE.shadow])
    },
    {
      category: t(TAG_CATEGORY_KEY.type),
      value: t(TYPE_SCALE_KEY[style.typeScale ?? BUILTIN_THEME_STYLE.typeScale])
    },
    {
      category: t(TAG_CATEGORY_KEY['reader-menu']),
      value: t(READER_MENU_KEY[layout.readerMenu ?? BUILTIN_THEME_LAYOUT.readerMenu])
    },
    {
      category: t(TAG_CATEGORY_KEY.stats),
      value: t(STATS_LAYOUT_KEY[layout.stats ?? BUILTIN_THEME_LAYOUT.stats])
    }
  ]

  return {
    value: item.value,
    name: item.name,
    description: item.description,
    paper: toTriplet(tokens['paper-50'], fallback.paper),
    surface: toTriplet(tokens.surface, fallback.surface),
    ink: toTriplet(tokens['ink-900'], fallback.ink),
    accent: toTriplet(tokens.accent, fallback.accent),
    accentDeep: toTriplet(tokens['accent-deep'], fallback.accentDeep),
    radius: style.radius ?? BUILTIN_THEME_STYLE.radius,
    border: style.border ?? BUILTIN_THEME_STYLE.border,
    shadow: style.shadow ?? BUILTIN_THEME_STYLE.shadow,
    iconSet: style.iconSet ?? BUILTIN_THEME_STYLE.iconSet,
    tags
  }
}

/**
 * 手机树卡片第二行：主题适配的明暗档（浅色 / 深色 / 纯黑）。
 * 内置孟菲斯（entry=null）不绑定固定明暗，跟随上方「外观」分段控件，
 * 用压缩后的一行说明承接桌面卡名里的长括号注释。
 */
function mobileModeLabel(item: GalleryItem): string {
  const base = item.entry?.base
  if (base === 'light') return t('theme.light')
  if (base === 'dark') return t('theme.dark')
  if (base === 'black') return t('theme.black')
  return t('settings.appearance.theme-gallery.builtin-follow')
}

/**
 * 手机树卡片名：孟菲斯的长名「内置主题（跟随上面的明暗）」压成短名，
 * 跟随说明移到第二行；其余主题名保持原样（超长由 CSS 省略号收口）。
 */
function mobileCardName(item: GalleryItem): string {
  return item.entry === null
    ? t('settings.appearance.theme-gallery.builtin-name')
    : item.name
}

/** 卡片里的纯 CSS 迷你预览：纸色底 + 主色/强调色/纸色三块 + 圆角 + 阴影 + 图标小样。 */
function ThemeMiniPreview({ model, emphasized }: { model: PreviewModel; emphasized: boolean }): JSX.Element {
  return (
    <div
      className="lp-tg-preview"
      data-preview-box="true"
      data-tg-shadow={model.shadow}
      data-tg-icons={model.iconSet}
      data-tg-emphasized={emphasized ? 'true' : 'false'}
      style={previewVars(model)}
    >
      <div className="lp-tg-preview-row">
        <span className="lp-tg-swatch lp-tg-swatch-accent" />
        <span className="lp-tg-swatch lp-tg-swatch-accent-deep" />
        <span className="lp-tg-swatch lp-tg-swatch-paper" />
        {/*
          图标小样：线宽 / 端点 / 拐角全部由 CSS 按 data-tg-icons 决定。
          这里刻意不写 stroke-linecap 属性 —— 宿主的图标集断言按
          `svg[stroke-linecap="square"]` 数「当前主题里有多少方头图标」，
          卡片预览不该被算进那个统计（粗野 / 赛博的预览小样是方头）。
        */}
        <svg className="lp-tg-preview-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
          <path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20" />
        </svg>
      </div>
      <div className="lp-tg-preview-bar" />
      <div className="lp-tg-preview-line" />
      <div className="lp-tg-preview-line lp-tg-preview-line-short" />
    </div>
  )
}

/** 卡片上方的独立预览舞台：只呈现悬停 / 聚焦中的主题，120px 高，颜色全部走局部变量。 */
const PreviewStage = memo(function PreviewStage({
  model,
  active
}: {
  model: PreviewModel
  active: boolean
}): JSX.Element {
  return (
    <div
      className="lp-tg-stage"
      data-testid="theme-preview-stage"
      data-preview-active={active ? 'true' : 'false'}
      data-tg-shadow={model.shadow}
      style={previewVars(model)}
    >
      <div className="lp-tg-stage-mock">
        <div className="lp-tg-stage-row">
          <span className="lp-tg-stage-dot lp-tg-stage-dot-accent" />
          <span className="lp-tg-stage-dot lp-tg-stage-dot-accent-deep" />
          <span className="lp-tg-stage-dot lp-tg-stage-dot-paper" />
          <span className="lp-tg-stage-title" />
        </div>
        <div className="lp-tg-stage-line" />
        <div className="lp-tg-stage-line lp-tg-stage-line-short" />
      </div>
      <div className="lp-tg-stage-caption">
        <span className="lp-tg-stage-name">{model.name}</span>
        <span className="lp-tg-stage-tags">
          {model.tags
            .slice(0, 3)
            .map((tag) => tag.value)
            .join(' · ')}
        </span>
      </div>
    </div>
  )
})

interface ThemeCardProps {
  item: GalleryItem
  model: PreviewModel
  index: number
  selected: boolean
  focused: boolean
  hovering: boolean
  isMobileTree: boolean
  onSelect: (value: string) => void
  onPreview: (value: string) => void
  onPreviewLeave: (value: string) => void
  onFocus: (value: string) => void
  onBlur: (value: string, event: React.FocusEvent<HTMLDivElement>) => void
  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>, index: number, value: string) => void
  registerRef: (value: string, node: HTMLDivElement | null) => void
}

/**
 * 单张主题卡（React.memo）。
 *
 * 父组件在悬停 / 聚焦 / 选中时会更新 previewValue / focusValue / activeValue，
 * 若卡片是内联闭包，整组卡片（桌面每张含迷你预览 + 7 个标签）都会重渲。
 * 抽成 memo 后只有 selected / focused / hovering 布尔翻转的那几张卡重渲染；
 * item / model 来自 useMemo，所有事件回调由父级 useCallback 稳定化。
 * DOM 结构、data-* 与 aria 合同保持不变。
 */
const ThemeCard = memo(function ThemeCard({
  item,
  model,
  index,
  selected,
  focused,
  hovering,
  isMobileTree,
  onSelect,
  onPreview,
  onPreviewLeave,
  onFocus,
  onBlur,
  onKeyDown,
  registerRef
}: ThemeCardProps): JSX.Element {
  return (
    <div
      ref={(node) => registerRef(item.value, node)}
      className={isMobileTree ? 'lp-tg-card lp-tg-card-mobile' : 'lp-tg-card'}
      data-testid="theme-card"
      data-theme-value={item.value}
      data-family={item.family}
      data-selected={selected ? 'true' : 'false'}
      data-preview={hovering ? 'true' : 'false'}
      role="radio"
      aria-checked={selected}
      aria-label={`${item.name}。${item.description}`}
      tabIndex={selected || focused ? 0 : -1}
      onClick={() => onSelect(item.value)}
      onMouseEnter={() => onPreview(item.value)}
      onMouseLeave={() => onPreviewLeave(item.value)}
      onFocus={() => onFocus(item.value)}
      onBlur={(event) => onBlur(item.value, event)}
      onKeyDown={(event) => onKeyDown(event, index, item.value)}
    >
      {isMobileTree ? (
        /*
         * 手机树：只渲染「主题名 + 明暗档」两行；迷你预览、说明段、主题色徽章与
         * 七个造型标签在手机树物理不挂载（不是 CSS 隐藏），卡高由 CSS 封顶 96px。
         * 桌面树仍走下面的完整结构，DOM 与文案保持原样。
         */
        <div className="lp-tg-card-body lp-tg-card-body-mobile">
          <div className="lp-tg-card-name lp-tg-card-name-mobile">
            {mobileCardName(item)}
          </div>
          <div className="lp-tg-card-mode">{mobileModeLabel(item)}</div>
        </div>
      ) : (
        <>
          <ThemeMiniPreview model={model} emphasized={hovering || selected} />
          <div className="lp-tg-card-body">
            <div className="lp-tg-card-head">
              <div className="lp-tg-card-name">{item.name}</div>
              <span
                className="lp-tg-card-accent-badge"
                data-testid="theme-accent-adjustable"
              >
                {t('settings.appearance.theme-gallery.badge-accent-adjustable')}
              </span>
            </div>
            <p className="lp-tg-card-desc">{item.description}</p>
            <ul className="lp-tg-tags">
              {model.tags.map((tag) => (
                <li key={tag.category} className="lp-tg-tag">
                  <span className="lp-tg-tag-k">{tag.category}</span>
                  <span className="lp-tg-tag-v">{tag.value}</span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  )
})

export function ThemeGallery(): JSX.Element | null {
  const { themePlugin, updateSettings, resolvedTheme } = useSettings()
  const locale = useAppStore((state) => state.locale)
  // 手机树（compact / medium）走精简两行文卡片；桌面树保持完整预览 + 说明 + 七标签。
  const isMobileTree = useAppTree() === 'mobile'

  const [themes, setThemes] = useState<PluginThemeEntry[]>([])
  // 悬停 / 键盘聚焦中的主题引用；null = 预览舞台跟随当前已选主题。
  // 这是本组件唯一的预览态，绝不写回全局。
  const [previewValue, setPreviewValue] = useState<string | null>(null)
  const [focusValue, setFocusValue] = useState<string | null>(null)
  // 卡片 DOM 按主题 value 存（memo 卡片的 ref 回调稳定，避免每次 hover 重建数组）。
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  // 焦点值的 ref 镜像：让 mouseLeave 回调无需把 focusValue 放进依赖即可稳定。
  const focusValueRef = useRef<string | null>(null)

  useEffect(() => {
    let alive = true
    void window.reader.plugins
      .themes()
      .then((list) => {
        if (alive) setThemes(list)
      })
      .catch(() => {
        if (alive) setThemes([])
      })
    return () => {
      alive = false
    }
  }, [])

  // 旧插件 ref（迁移写回前的乐观值）在选中态 / select 上归一到 builtin。
  const activeValue = legacyRefToBuiltin(themePlugin) ?? themePlugin

  const items = useMemo<GalleryItem[]>(() => {
    const memphis: GalleryItem = {
      value: '',
      pluginId: '',
      pluginName: '',
      name: t('settings.appearance.theme-plugin-builtin'),
      description: t('settings.appearance.theme-gallery.builtin-desc'),
      family: 'base',
      entry: null
    }
    const builtinItems: GalleryItem[] = BUILTIN_THEMES.map((pack) => ({
      value: encodeBuiltinThemeRef(pack.id),
      pluginId: 'builtin',
      // 内置家族分组标题来自 THEME_FAMILY_LABELS；pluginName 不参与渲染，留空。
      pluginName: '',
      name: pickLocalized(pack.name, locale),
      description: pickLocalized(pack.description, locale),
      family: pack.family,
      entry: toPluginThemeEntry(pack)
    }))
    // 4 个原主题插件的重复条目直接过滤（内置注册表是唯一真值），避免同一主题出现两份。
    const pluginItems: GalleryItem[] = themes
      .filter((theme) => !isDuplicateBuiltinPluginTheme(theme.pluginId, theme.id))
      .map((theme) => {
        const value = encodeThemeRef(theme.pluginId, theme.id)
        return {
          value,
          pluginId: theme.pluginId,
          pluginName: pickLocalized(theme.pluginName, locale),
          name: pickLocalized(theme.name, locale),
          description: pickLocalized(theme.description, locale),
          family: 'plugin',
          entry: theme
        }
      })
    return [memphis, ...builtinItems, ...pluginItems]
  }, [themes, locale])

  // 分组：内置按 family 固定五组（基础 / 赛博 / 黏土 / Y2K / 粗野），
  // 第三方插件保持 IPC 返回顺序、按 pluginId 分组。
  const groups = useMemo<GalleryGroup[]>(() => {
    const result: GalleryGroup[] = []
    for (const family of THEME_FAMILY_ORDER) {
      const familyItems = items.filter((item) => item.family === family)
      if (familyItems.length === 0) continue
      result.push({
        key: `family:${family}`,
        title: pickLocalized(THEME_FAMILY_LABELS[family], locale),
        family,
        items: familyItems
      })
    }

    const order: string[] = []
    const byPlugin = new Map<string, { pluginName: string; items: GalleryItem[] }>()
    for (const item of items) {
      if (item.family !== 'plugin') continue
      let group = byPlugin.get(item.pluginId)
      if (!group) {
        group = { pluginName: item.pluginName, items: [] }
        byPlugin.set(item.pluginId, group)
        order.push(item.pluginId)
      }
      group.items.push(item)
    }
    for (const pluginId of order) {
      const group = byPlugin.get(pluginId)
      if (!group) continue
      result.push({
        key: `plugin:${pluginId}`,
        title: group.pluginName,
        family: 'plugin',
        pluginId,
        items: group.items
      })
    }
    return result
  }, [items, locale])

  const thirdPartyCount = useMemo(
    () => items.filter((item) => item.family === 'plugin').length,
    [items]
  )

  const dark = resolvedTheme === 'dark' || resolvedTheme === 'black'
  const modelByValue = useMemo(() => {
    const map = new Map<string, PreviewModel>()
    for (const item of items) map.set(item.value, buildPreviewModel(item, dark))
    return map
    // locale 也要进依赖：预览标签是 t() 出来的，语言一变就得重算（现在切语言走 reload，
    // 但依赖写全了才不会在将来做「热切换」时退回旧译文）。
  }, [items, dark, locale])

  const indexByValue = useMemo(() => {
    const map = new Map<string, number>()
    items.forEach((item, index) => map.set(item.value, index))
    return map
  }, [items])

  const selectedModel = modelByValue.get(activeValue) ?? modelByValue.get('')
  const shownModel =
    (previewValue !== null ? modelByValue.get(previewValue) : undefined) ?? selectedModel
  const previewActive = previewValue !== null && previewValue !== activeValue
  const builtinItem = items[0]

  // 内置卡由 useMemo 同步生成，正常一定存在；守卫只为满足严格索引类型。
  if (!selectedModel || !shownModel || !builtinItem) return null

  // 唯一的落盘入口：与旧下拉 onChange 完全同一条路径（themePlugin 字符串，空串=内置）。
  const commit = useCallback(
    (value: string) => {
      void updateSettings({ themePlugin: value })
    },
    [updateSettings]
  )

  const focusCardAt = useCallback(
    (index: number) => {
      if (items.length === 0) return
      const wrapped = (index + items.length) % items.length
      const value = items[wrapped]?.value
      if (value) cardRefs.current.get(value)?.focus()
    },
    [items]
  )

  const onCardKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>, index: number, value: string) => {
      switch (event.key) {
        case 'ArrowRight':
        case 'ArrowDown':
          event.preventDefault()
          focusCardAt(index + 1)
          break
        case 'ArrowLeft':
        case 'ArrowUp':
          event.preventDefault()
          focusCardAt(index - 1)
          break
        case 'Enter':
        case ' ':
          // 空格 / 回车选中；不依赖原生 click（div role=radio 不会自动触发）。
          event.preventDefault()
          commit(value)
          break
        case 'Escape':
          // Esc 只撤预览，绝不提交。
          setPreviewValue(null)
          break
        default:
          break
      }
    },
    [commit, focusCardAt]
  )

  // 以下回调全部 useCallback 稳定化，配合 ThemeCard 的 React.memo：
  // 悬停 / 聚焦 / 选中只让状态翻转的卡片重渲染。
  const handleSelect = useCallback(
    (value: string) => {
      commit(value)
    },
    [commit]
  )

  const handlePreview = useCallback((value: string) => {
    setPreviewValue(value)
  }, [])

  const handlePreviewLeave = useCallback((value: string) => {
    // 键盘焦点还在卡上时，鼠标移开不撤预览（聚焦预览仍有效）。
    if (focusValueRef.current !== value) setPreviewValue(null)
  }, [])

  const handleFocus = useCallback((value: string) => {
    focusValueRef.current = value
    setFocusValue(value)
    setPreviewValue(value)
  }, [])

  const handleBlur = useCallback(
    (value: string, event: React.FocusEvent<HTMLDivElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
        focusValueRef.current = null
        setFocusValue((current) => (current === value ? null : current))
        setPreviewValue((current) => (current === value ? null : current))
      }
    },
    []
  )

  const registerCardRef = useCallback((value: string, node: HTMLDivElement | null) => {
    if (node) cardRefs.current.set(value, node)
    else cardRefs.current.delete(value)
  }, [])

  return (
    <div className="lp-tg" data-testid="theme-gallery" role="radiogroup" aria-label={t('settings.appearance.theme-plugin')}>
      <PreviewStage model={shownModel} active={previewActive} />

      {groups.map((group) => (
        <section
          key={group.key}
          className="lp-tg-group"
          data-testid="theme-group"
          data-family={group.family === 'plugin' ? undefined : group.family}
          data-plugin-id={group.pluginId}
        >
          <h4 className="lp-tg-group-title">{group.title}</h4>
          <div
            className={
              group.family === 'base' ? 'lp-tg-grid lp-tg-grid-builtin' : 'lp-tg-grid'
            }
          >
            {group.items.map((item) => {
              const index = indexByValue.get(item.value) ?? 0
              const model = modelByValue.get(item.value)
              if (!model) return null
              return (
                <ThemeCard
                  key={item.value || '__builtin__'}
                  item={item}
                  model={model}
                  index={index}
                  selected={activeValue === item.value}
                  focused={focusValue === item.value}
                  hovering={previewValue === item.value}
                  isMobileTree={isMobileTree}
                  onSelect={handleSelect}
                  onPreview={handlePreview}
                  onPreviewLeave={handlePreviewLeave}
                  onFocus={handleFocus}
                  onBlur={handleBlur}
                  onKeyDown={onCardKeyDown}
                  registerRef={registerCardRef}
                />
              )
            })}
          </div>
        </section>
      ))}

      {thirdPartyCount === 0 && (
        <p className="lp-tg-empty" data-testid="theme-plugin-empty">
          {t('settings.appearance.theme-plugin-empty')}
        </p>
      )}

      {/*
        视觉隐藏但真实可用的原生 select：
        - 保留 data-testid="theme-plugin-select" 与完整 option 列表，既有 QA 直接读值；
        - 受控 value 与卡片网格同源（activeValue，旧 ref 已归一），外部脚本写 value + change 也能落盘；
        - sr-only 而非 display:none：程序派发 change / 辅助技术仍可访问；
          tabIndex=-1 不占键盘 Tab 位（键盘操作走卡片 roving tabindex）。
      */}
      <select
        data-testid="theme-plugin-select"
        className="lp-tg-sr-only"
        aria-label={t('settings.appearance.theme-plugin')}
        value={activeValue}
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => commit(event.target.value)}
      >
        {items.map((item) => (
          <option key={item.value || '__builtin__'} value={item.value} data-family={item.family}>
            {item.family === 'plugin'
              ? `${item.name} · ${item.pluginName}`
              : item.name}
          </option>
        ))}
      </select>
    </div>
  )
}
