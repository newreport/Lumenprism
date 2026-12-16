/**
 * 主题插件的对外契约（PRD REQ-11 的 theme 扩展）。
 *
 * ## 为什么主题是「一串令牌」而不是「一段 CSS」
 *
 * 插件是 IIFE 沙箱里的第三方代码，宿主不允许它碰 DOM。主题能做的只有一件事：
 * 覆盖根元素上那一组**已经存在**的 CSS 变量。于是：
 *
 *  - 宿主不需要为每个主题写一套样式，也不用担心插件把布局改坏；
 *  - 深浅色（light / dark / black）仍由宿主决定，插件只声明自己适配哪一档；
 *  - 变量名是白名单（`THEME_TOKEN_NAMES`），插件写错名字会被丢弃而不是静默生效；
 *  - 页面底纹（点阵 / 彩纸屑）默认保留，主题可以用 `decor: 'none'` 关掉它，
 *    但关掉之后只有纯色底 —— 主题不能替换成自己的图案。
 *
 * ## 值格式
 *
 * 全部是 **RGB 三元组字符串**（`"20 20 20"`），与 styles.css 的定义方式一致 ——
 * Tailwind 用 `<alpha-value>` 拼透明度，写成 `#141414` 会让 `bg-paper-50/60`
 * 这类半透明用法直接失效。`normalizeThemeToken` 负责校验，不合格的一律丢弃。
 *
 * ## 选中与生效
 *
 * 设置里存的是 `pluginId::themeId` 字符串（见 `encodeThemeRef`）。插件被禁用/卸载后
 * 这个字符串会失效，宿主**回落内置主题**而不是白屏 —— 主题是显示层的东西，
 * 不能因为插件状态把人挡在门外。
 */

import type { LocalizedText } from './ui'

/** 允许被主题覆盖的 CSS 变量（去掉前缀 `--`）。 */
export const THEME_TOKEN_NAMES = [
  'ink-900',
  'ink-700',
  'ink-500',
  'ink-400',
  'ink-300',
  'ink-100',
  'paper-50',
  'paper-100',
  'paper-200',
  'surface',
  'accent',
  'accent-deep',
  'accent-soft',
  'accent-tint',
  'accent-contrast',
  /*
   * 页面底纹的底色（孟菲斯基座）。默认值在 styles.css 里，内置风格一切都靠它们；
   * 主题若想换掉「奶油纸面 + 彩纸屑」的底子（例如赛博朋克要冷黑 / 冷白），
   * 覆盖这两个就够了 —— 不覆盖就还是原来的孟菲斯底色。
   */
  'lp-memphis-bg',
  'lp-memphis-cream',
  'lp-memphis-dash',
  /*
   * 孟菲斯的六色装饰板（左侧图标栏、书架角标等）。同样只提供覆盖入口：
   * 不写就沿用内置的多彩配色，写了就能把整套装饰收进同一色系。
   */
  'lp-c1',
  'lp-c2',
  'lp-c3',
  'lp-c4',
  'lp-c5',
  'lp-c6'
] as const

export type ThemeTokenName = (typeof THEME_TOKEN_NAMES)[number]

/** 一个主题：适配哪一档明暗 + 要覆盖哪些令牌 + 整套风格。 */
export interface PluginTheme {
  /** 插件内唯一；与 pluginId 一起构成全局引用。 */
  id: string
  name: LocalizedText
  description?: LocalizedText
  /** 声明适配的明暗档；宿主会把 data-theme 设成它，未覆盖的令牌沿用该档默认值。 */
  base: 'light' | 'dark' | 'black'
  /**
   * 页面底纹：`memphis`（默认）= 保留点阵 / 彩纸屑；`none` = 只留纯色底。
   *
   * 底纹是内置风格的一部分，所以默认不关；科技感 / 极简类的主题可以用它
   * 把彩纸屑关掉，但**只能关，不能换**（主题不能塞自己的图案，避免变成
   * 一扇「往宿主页面贴任意图片」的后门）。
   */
  decor?: 'memphis' | 'none'
  /** 令牌覆盖；缺省项沿用 base 档的默认值。 */
  tokens: Partial<Record<ThemeTokenName, string>>
  /** 整套风格：图标集 / 字体 / 圆角 / 描边 / 阴影。缺省项沿用内置孟菲斯。 */
  style?: PluginThemeStyle
  /** 结构：阅读器菜单与统计页用哪一套宿主实现。缺省项沿用内置结构。 */
  layout?: PluginThemeLayout
}

/*
 * ── 主题 v2：主题不是「换颜色」，是「换一整套风格」 ──────────────────────────
 *
 * 颜色归「主题色」（外观里的 accent 预设），插件里的主题负责其余全部：
 * 图标集、字体、圆角 / 描边 / 阴影的造型，以及阅读器菜单、统计页的**结构**。
 *
 * 插件仍然不能碰 DOM、不能塞脚本、不能改布局代码 —— 它只能在宿主**已经实现好**
 * 的若干套变体里点名：「图标用 cyber 这套」「统计页用 terminal 这套」。
 * 这样主题能真正换掉整体观感，而宿主对「页面不会被改坏」仍然有完全把握。
 * 新增一套变体 = 宿主加一个实现 + 在下面这份白名单里加一个名字。
 */

/** 图标集：宿主每套都要覆盖全部 IconName，缺一个就回落内置那套。 */
export const THEME_ICON_SETS = ['memphis', 'cyber', 'clay', 'y2k', 'brutal'] as const
export type ThemeIconSet = (typeof THEME_ICON_SETS)[number]

/**
 * 圆角档：`round` = 内置的圆润卡片；`sharp` = 近直角；`clay` = 黏土拟态的**大**圆角
 * （比 round 更圆，并把标题字形放大一档 —— 黏土造型是「圆角 + 字形」一起变的）；
 * `bubble` = Y2K 的超大圆角 / 气泡（比 clay 再大一档，元素像吹起来的水晶）；
 * `square` = 新粗野主义的近直角（2px，贴纸要压得住）。
 */
export const THEME_RADII = ['round', 'sharp', 'clay', 'bubble', 'square'] as const
export type ThemeRadius = (typeof THEME_RADII)[number]

/**
 * 描边档：`thick` = 内置的 2px 硬描边；`thin` = 1px 细线；`none` = 不要描边（黏土）；
 * `gloss` = Y2K 的「亮边 + 暗边」（左上高光、右下暗部，不用纯黑实描边）；
 * `bold` = 新粗野主义的 2–3px 硬边（浅色纸面纯黑、深色纸面纸白）。
 */
export const THEME_BORDERS = ['thick', 'thin', 'none', 'gloss', 'bold'] as const
export type ThemeBorder = (typeof THEME_BORDERS)[number]

/**
 * 阴影档：`hard` = 内置纸白硬投影；`glow` = 霓虹辉光；`flat` = 不要投影；
 * `clay` = 黏土：外投影 + 左上高光内阴影 + 右下暗部内阴影，元素像鼓起来的气泡；
 * `gloss` = Y2K：冷色柔和外投影 + 内高光 + 内暗部，并且给面加一层斜向亮面渐层（电镀 / 糖玻璃）；
 * `sticker` = 新粗野主义：右下实心偏移块（无模糊），hover 位移而不是发光。
 */
export const THEME_SHADOWS = ['hard', 'glow', 'flat', 'clay', 'gloss', 'sticker'] as const
export type ThemeShadow = (typeof THEME_SHADOWS)[number]

/**
 * 字形档：唯一一个不属于「几何 / 结构」的窄字段 —— 有些主题的识别度全在字的排法上。
 * `default` = 内置（不额外加字距字重）；`wide` = Y2K 的宽体技术感（标题加字距、半粗）；
 * `heavy` = 新粗野主义的粗重 grotesque（标题更黑更紧、正文抬一档字重）。
 *
 * 只允许这三档：这是枚举白名单，宿主对每一档都已经写好实现，写别的一律当没写。
 */
export const THEME_TYPE_SCALES = ['default', 'wide', 'heavy'] as const
export type ThemeTypeScale = (typeof THEME_TYPE_SCALES)[number]

/**
 * 展示标题字重白名单（CSS font-weight）。只收整百档：插件写 `bold` / `701`
 * 这类值一律丢弃，避免把标题压成不可控的字重。缺省（null）= 沿用宿主标题阶梯。
 */
export const THEME_FONT_WEIGHTS = [400, 500, 600, 700, 800, 900] as const
export type ThemeFontWeight = (typeof THEME_FONT_WEIGHTS)[number]

/**
 * 展示标题字距白名单（em 单位）。只允许小范围：负太多会让中文 / 拉丁挤成一团，
 * 正太多会散架。缺省（null）= 沿用宿主标题字距。
 */
export const THEME_LETTER_SPACING_DISPLAY = [
  '-0.03em',
  '-0.02em',
  '-0.01em',
  '0em',
  '0.01em',
  '0.02em',
  '0.03em',
  '0.04em',
  '0.06em',
  '0.08em'
] as const
export type ThemeLetterSpacingDisplay = (typeof THEME_LETTER_SPACING_DISPLAY)[number]

/**
 * 正文行高白名单（无单位倍数）。下限 1.5：`body` 裸文本基线是 1.4，
 * 而 `.text-body` 工具类走 `--lp-leading-body: 21px`（14px × 1.5），
 * 取 1.5 才能保证两种正文都不被压低。缺省（null）= 沿用现状，孟菲斯零变化。
 */
export const THEME_BODY_LINE_HEIGHTS = [1.5, 1.6, 1.7, 1.8] as const
export type ThemeBodyLineHeight = (typeof THEME_BODY_LINE_HEIGHTS)[number]

/**
 * 数字字形变体：
 * - `tabular`：等宽数字（页码 / 统计 / 进度 / 表格），与现状 body 默认一致；
 * - `proportional`：比例数字（黏土这类圆润正文更自然）。
 * 写别的值当没写。
 */
export const THEME_NUMERIC_VARIANTS = ['tabular', 'proportional'] as const
export type ThemeNumericVariant = (typeof THEME_NUMERIC_VARIANTS)[number]

/** 阅读器菜单结构：`classic` = 顶栏 + 底部工具条；`hud` = 单条 HUD 指令条。 */
export const THEME_READER_MENUS = ['classic', 'hud'] as const
export type ThemeReaderMenu = (typeof THEME_READER_MENUS)[number]

/** 统计页结构：`cards` = 指标卡片；`terminal` = 等宽字符 / 文本条形。 */
export const THEME_STATS_LAYOUTS = ['cards', 'terminal'] as const
export type ThemeStatsLayout = (typeof THEME_STATS_LAYOUTS)[number]

export interface PluginThemeStyle {
  iconSet?: ThemeIconSet
  /** CSS font-family 值（只收字体名与通用族，不收 url / 分号 / 花括号）。 */
  fontSans?: string
  fontMono?: string
  fontDisplay?: string
  radius?: ThemeRadius
  border?: ThemeBorder
  shadow?: ThemeShadow
  /** 字形档（字距 / 字重），见 THEME_TYPE_SCALES。 */
  typeScale?: ThemeTypeScale
  /**
   * 展示标题字重（整百白名单）。`null` / 缺省 = 不覆盖宿主标题阶梯。
   * 与 typeScale 的关系：typeScale 是宿主预置的整套字形档，本字段是插件显式
   * 点名的单值；两者同时存在时，显式变量在 CSS 层优先（见 styles/type.css）。
   */
  fontWeightDisplay?: ThemeFontWeight | null
  /** 展示标题字距（em 白名单）。`null` / 缺省 = 不覆盖。 */
  letterSpacingDisplay?: ThemeLetterSpacingDisplay | null
  /** 正文行高倍数（白名单，下限 1.5）。`null` / 缺省 = 不覆盖。 */
  lineHeightBody?: ThemeBodyLineHeight | null
  /** 数字变体：等宽 / 比例。缺省按 tabular 处理（与现状 body 一致）。 */
  numericVariant?: ThemeNumericVariant
}

export interface PluginThemeLayout {
  readerMenu?: ThemeReaderMenu
  stats?: ThemeStatsLayout
}

/**
 * 清洗字体栈。
 *
 * 只放行「字体名 + 通用族」这一档字符：一旦出现分号 / 花括号 / url( / 注释，
 * 就是在往 CSS 里夹带别的声明，直接丢弃。超长同样丢（没人需要 200 字符的字体栈）。
 */
export function normalizeThemeFont(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (text.length === 0 || text.length > 200) return null
  if (!/^[A-Za-z0-9 ,'"_.\-]+$/.test(text)) return null
  return text
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : null
}

/** 数字白名单：只收有限数（拒绝 NaN / Infinity / 字符串数字），写错丢弃。 */
function pickNumber<T extends number>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    (allowed as readonly number[]).includes(value)
    ? (value as T)
    : null
}

/** 清洗 style 段：写错 / 写不认识的档位一律当没写，沿用内置孟菲斯。 */
export function normalizeThemeStyle(input: unknown): PluginThemeStyle | undefined {
  if (input === null || typeof input !== 'object') return undefined
  const raw = input as Record<string, unknown>
  const out: PluginThemeStyle = {}
  const iconSet = pickEnum(raw['iconSet'], THEME_ICON_SETS)
  if (iconSet !== null) out.iconSet = iconSet
  const radius = pickEnum(raw['radius'], THEME_RADII)
  if (radius !== null) out.radius = radius
  const border = pickEnum(raw['border'], THEME_BORDERS)
  if (border !== null) out.border = border
  const shadow = pickEnum(raw['shadow'], THEME_SHADOWS)
  if (shadow !== null) out.shadow = shadow
  const typeScale = pickEnum(raw['typeScale'], THEME_TYPE_SCALES)
  if (typeScale !== null) out.typeScale = typeScale
  const fontSans = normalizeThemeFont(raw['fontSans'])
  if (fontSans !== null) out.fontSans = fontSans
  const fontMono = normalizeThemeFont(raw['fontMono'])
  if (fontMono !== null) out.fontMono = fontMono
  const fontDisplay = normalizeThemeFont(raw['fontDisplay'])
  if (fontDisplay !== null) out.fontDisplay = fontDisplay
  const fontWeightDisplay = pickNumber(raw['fontWeightDisplay'], THEME_FONT_WEIGHTS)
  if (fontWeightDisplay !== null) out.fontWeightDisplay = fontWeightDisplay
  const letterSpacingDisplay = pickEnum(raw['letterSpacingDisplay'], THEME_LETTER_SPACING_DISPLAY)
  if (letterSpacingDisplay !== null) out.letterSpacingDisplay = letterSpacingDisplay
  const lineHeightBody = pickNumber(raw['lineHeightBody'], THEME_BODY_LINE_HEIGHTS)
  if (lineHeightBody !== null) out.lineHeightBody = lineHeightBody
  const numericVariant = pickEnum(raw['numericVariant'], THEME_NUMERIC_VARIANTS)
  if (numericVariant !== null) out.numericVariant = numericVariant
  return Object.keys(out).length > 0 ? out : undefined
}

/** 清洗 layout 段：同上，写不认识的变体名当没写。 */
export function normalizeThemeLayout(input: unknown): PluginThemeLayout | undefined {
  if (input === null || typeof input !== 'object') return undefined
  const raw = input as Record<string, unknown>
  const out: PluginThemeLayout = {}
  const readerMenu = pickEnum(raw['readerMenu'], THEME_READER_MENUS)
  if (readerMenu !== null) out.readerMenu = readerMenu
  const stats = pickEnum(raw['stats'], THEME_STATS_LAYOUTS)
  if (stats !== null) out.stats = stats
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * 内置孟菲斯的风格与结构（主题不写 style / layout 时就是这个）。
 *
 * 三个显式排版覆盖字段默认 `null`（= 不写 CSS 变量、不挂激活选择器），
 * 这样孟菲斯的标题字重 / 字距 / 行高与改动前逐值相同；数字变体默认 tabular，
 * 与 styles.css 里 body 既有的 `font-variant-numeric: tabular-nums` 一致。
 */
export const BUILTIN_THEME_STYLE: Required<PluginThemeStyle> = {
  iconSet: 'memphis',
  fontSans: '',
  fontMono: '',
  fontDisplay: '',
  radius: 'round',
  border: 'thick',
  shadow: 'hard',
  typeScale: 'default',
  fontWeightDisplay: null,
  letterSpacingDisplay: null,
  lineHeightBody: null,
  numericVariant: 'tabular'
}

export const BUILTIN_THEME_LAYOUT: Required<PluginThemeLayout> = {
  readerMenu: 'classic',
  stats: 'cards',
}

/** 渲染层拿到的主题（已带上来源插件信息）。 */
export interface PluginThemeEntry extends PluginTheme {
  pluginId: string
  pluginName: LocalizedText
}

/** 把主题引用编码成设置里存的那个字符串。 */
export function encodeThemeRef(pluginId: string, themeId: string): string {
  return `${pluginId}::${themeId}`
}

/** 解析设置里的字符串；格式不对返回 null（= 用内置主题）。 */
export function decodeThemeRef(ref: string): { pluginId: string; themeId: string } | null {
  if (typeof ref !== 'string') return null
  const index = ref.indexOf('::')
  if (index <= 0 || index === ref.length - 2) return null
  const pluginId = ref.slice(0, index)
  const themeId = ref.slice(index + 2)
  if (pluginId.length === 0 || themeId.length === 0) return null
  return { pluginId, themeId }
}

/**
 * 校验一个令牌值。
 *
 * 只接受 `r g b` 三个 0–255 的整数（允许多余空白）。别的一律返回 null：
 * 主题写错一个字符的代价是「整页某个颜色突然错乱」，比丢弃难查得多。
 */
export function normalizeThemeToken(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const parts = value.trim().split(/\s+/)
  if (parts.length !== 3) return null
  const numbers: number[] = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const parsed = Number(part)
    if (parsed > 255) return null
    numbers.push(parsed)
  }
  return numbers.join(' ')
}

/** 清洗一份令牌表：未知名字与非法值直接丢，不抛错（manifest 校验只警告也不用崩）。 */
export function normalizeThemeTokens(input: unknown): Partial<Record<ThemeTokenName, string>> {
  const out: Partial<Record<ThemeTokenName, string>> = {}
  if (input === null || typeof input !== 'object') return out
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (!(THEME_TOKEN_NAMES as readonly string[]).includes(key)) continue
    const normalized = normalizeThemeToken(value)
    if (normalized === null) continue
    out[key as ThemeTokenName] = normalized
  }
  return out
}
