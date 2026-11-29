/**
 * 主题（纯函数与常量）。
 *
 * 放在内核而不是渲染层：主题色的推导（深色模式怎么变亮、柔和底色怎么调）、
 * 明暗解析、漫画滤镜的取值范围，都需要被 `verify-theme` 直接断言 ——
 * 「纯黑模式其实不是纯黑」「琥珀色当文字看不清」这类问题肉眼很难稳定复现。
 *
 * 颜色全部用 `#rrggbb` 十六进制；渲染层把它转成 `r g b` 三元组写进 CSS 变量，
 * 供 Tailwind 的 `<alpha-value>` 拼透明度。
 */

/** 应用外观：浅色 / 深色 / 纯黑（OLED 护眼）/ 跟随系统。 */
export const APP_THEMES = ['light', 'dark', 'black', 'system'] as const
export type AppTheme = (typeof APP_THEMES)[number]

/** 实际落地的明暗：`system` 解析之后只会是这三种之一。 */
export type ResolvedTheme = 'light' | 'dark' | 'black'

/** 纯黑模式与普通深色的区别只在「纸面」三档，文字色一致。 */
export type ThemeMode = 'light' | 'dark'

/**
 * 十套主题色（对标 HomuraReader 的 10 套）。
 *
 * `light` 是浅色模式下的主色：既要当链接 / 选中态的文字色（在白底上至少 ~3:1），
 * 又要当实心按钮的底色（白字压在上面也要读得清）。Apple 系统色里的橙 / 绿 / 黄
 * 直接拿来当文字对比度不足，所以这三档取的是**压暗过**的变体。
 * `dark` 是深色模式下的主色：整体提亮，在深色纸面上才不发闷。
 */
export const ACCENTS = [
  { id: 'blue', label: '蓝', en: 'Blue', light: '#007aff', dark: '#0a84ff' },
  { id: 'indigo', label: '靛蓝', en: 'Indigo', light: '#5856d6', dark: '#7d7bff' },
  { id: 'purple', label: '紫', en: 'Purple', light: '#af52de', dark: '#c77dff' },
  { id: 'pink', label: '粉', en: 'Pink', light: '#ff2d55', dark: '#ff5c7a' },
  { id: 'red', label: '红', en: 'Red', light: '#e02e2e', dark: '#ff5a52' },
  { id: 'orange', label: '橙', en: 'Orange', light: '#d9710a', dark: '#ff9f0a' },
  { id: 'amber', label: '琥珀', en: 'Amber', light: '#a87600', dark: '#ffc02e' },
  { id: 'green', label: '绿', en: 'Green', light: '#1f9d4d', dark: '#30d158' },
  { id: 'teal', label: '青', en: 'Teal', light: '#0c8a9c', dark: '#40c8d8' },
  { id: 'slate', label: '石墨', en: 'Slate', light: '#4b5563', dark: '#a3adbd' }
] as const

export type AccentId = (typeof ACCENTS)[number]['id']
export const DEFAULT_ACCENT_ID: AccentId = 'blue'
export const ACCENT_COUNT = ACCENTS.length

/** 漫画暖色滤镜强度（0–100）：0 = 不滤镜。夜间看漫画降低蓝光、纸面偏暖。 */
export const COMIC_WARMTH_MIN = 0
export const COMIC_WARMTH_MAX = 100
export const COMIC_WARMTH_DEFAULT = 0

/** 漫画亮度（百分比 60–100）：OLED 纯黑夜里整页白底太刺眼，压暗一档。 */
export const COMIC_BRIGHTNESS_MIN = 60
export const COMIC_BRIGHTNESS_MAX = 100
export const COMIC_BRIGHTNESS_DEFAULT = 100

/* ───────────────────────── 颜色小工具 ───────────────────────── */

const HEX_PATTERN = /^#([0-9a-f]{6})$/i

function parseHex(hex: string): [number, number, number] {
  const match = HEX_PATTERN.exec(hex)
  if (match === null || match[1] === undefined) return [0, 0, 0]
  const value = Number.parseInt(match[1], 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function toHex(rgb: readonly [number, number, number]): string {
  const channel = (n: number): string => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0')
  return `#${channel(rgb[0])}${channel(rgb[1])}${channel(rgb[2])}`
}

/** 线性混合：`t = 0` 全是 `a`，`t = 1` 全是 `b`。 */
function mix(a: string, b: string, t: number): string {
  const left = parseHex(a)
  const right = parseHex(b)
  return toHex([
    left[0] + (right[0] - left[0]) * t,
    left[1] + (right[1] - left[1]) * t,
    left[2] + (right[2] - left[2]) * t
  ])
}

/** YIQ 感知亮度（0–255）：> 150 视为「浅底」，上面该压深色字。 */
function lumaOf(hex: string): number {
  const [r, g, b] = parseHex(hex)
  return (r * 299 + g * 587 + b * 114) / 1000
}

/* ───────────────────────── 解析与夹紧 ───────────────────────── */

/** `system` 跟随系统明暗；其余原样返回。非法值退回浅色。 */
export function resolveAppTheme(theme: unknown, systemPrefersDark: boolean): ResolvedTheme {
  if (theme === 'dark' || theme === 'black' || theme === 'light') return theme
  return systemPrefersDark ? 'dark' : 'light'
}

export function isAppTheme(value: unknown): value is AppTheme {
  return (APP_THEMES as readonly unknown[]).includes(value)
}

export function isAccentId(value: unknown): value is AccentId {
  return ACCENTS.some((accent) => accent.id === value)
}

/** 主题色预设；未知 id 退回默认（不猜）。 */
export function accentOf(id: unknown): (typeof ACCENTS)[number] {
  for (const accent of ACCENTS) {
    if (accent.id === id) return accent
  }
  for (const accent of ACCENTS) {
    if (accent.id === DEFAULT_ACCENT_ID) return accent
  }
  // ACCENTS 非空且 DEFAULT_ACCENT_ID 必在其中（verify-theme 断言），到不了这里
  return { id: 'blue', label: '蓝', en: 'Blue', light: '#007aff', dark: '#0a84ff' }
}

/** 明暗模式：纯黑与普通深色共用一套「深色」文字层级，只是纸面不同。 */
export function themeModeOf(resolved: ResolvedTheme): ThemeMode {
  return resolved === 'light' ? 'light' : 'dark'
}

function clampPercent(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

export function clampComicWarmth(value: unknown): number {
  return clampPercent(value, COMIC_WARMTH_MIN, COMIC_WARMTH_MAX, COMIC_WARMTH_DEFAULT)
}

export function clampComicBrightness(value: unknown): number {
  return clampPercent(value, COMIC_BRIGHTNESS_MIN, COMIC_BRIGHTNESS_MAX, COMIC_BRIGHTNESS_DEFAULT)
}

/* ───────────────────────── 主题色推导 ───────────────────────── */

export interface AccentPalette {
  /** 主色：链接、选中态图标、实心按钮底 */
  base: string
  /** 压深 / 提亮一档：柔和底色上的文字（`text-accent-deep`） */
  deep: string
  /** 柔和底色（`bg-accent-soft`）：胶囊选中态、提示条 */
  soft: string
  /** 更淡的一档（`bg-accent-tint`） */
  tint: string
  /** 压在主色实心底上的文字：白或近黑，按主色亮度自动选 */
  contrast: string
}

/**
 * 由预设推导整套用色。
 *
 * 浅色：柔和底 = 主色掺 10% 进白，文字用压深 18% 的主色（白底上更清楚）。
 * 深色：主色提亮，柔和底 = 主色掺 18% 进深色纸面 —— 不能沿用浅色的淡色，
 * 否则深色界面里会突兀地出现一块亮色。
 */
export function accentPalette(id: unknown, mode: ThemeMode): AccentPalette {
  const preset = accentOf(id)
  const base = mode === 'light' ? preset.light : preset.dark
  const paper = mode === 'light' ? '#ffffff' : '#1c1c1e'
  const deep = mode === 'light' ? mix(base, '#000000', 0.18) : mix(base, '#ffffff', 0.22)
  return {
    base,
    deep,
    soft: mix(paper, base, mode === 'light' ? 0.1 : 0.18),
    tint: mix(paper, base, mode === 'light' ? 0.04 : 0.09),
    contrast: lumaOf(base) > 150 ? '#101012' : '#ffffff'
  }
}

/**
 * 把调色板转成 CSS 变量表（值为 `r g b` 三元组字符串）。
 * 键名不带 `--` 前缀，调用方按自己的命名空间挂上去。
 */
export function accentCssVars(id: unknown, mode: ThemeMode): Record<string, string> {
  const palette = accentPalette(id, mode)
  const triplet = (hex: string): string => parseHex(hex).join(' ')
  return {
    accent: triplet(palette.base),
    'accent-deep': triplet(palette.deep),
    'accent-soft': triplet(palette.soft),
    'accent-tint': triplet(palette.tint),
    'accent-contrast': triplet(palette.contrast)
  }
}

/* ───────────────────────── 漫画滤镜 ───────────────────────── */

/**
 * 漫画 / PDF 页面图的 CSS `filter`。
 *
 * 暖色 = 轻度褐色化 + 加饱和 + 色相往红偏，三者随强度线性，满档也不至于把
 * 彩色漫画染成黄纸；亮度单独一档（只往下压），两者可叠加。
 * 全部为默认值时返回 `none` —— 不给每页图都挂一个空滤镜（合成层多一层）。
 */
export function comicFilterCss(warmth: unknown, brightness: unknown): string {
  const warm = clampComicWarmth(warmth)
  const bright = clampComicBrightness(brightness)
  const parts: string[] = []
  if (warm > 0) {
    parts.push(`sepia(${Math.round(warm * 0.45)}%)`)
    parts.push(`saturate(${Math.round(100 + warm * 0.25)}%)`)
    parts.push(`hue-rotate(-${(warm * 0.09).toFixed(1)}deg)`)
  }
  if (bright < COMIC_BRIGHTNESS_MAX) parts.push(`brightness(${bright}%)`)
  return parts.length === 0 ? 'none' : parts.join(' ')
}
