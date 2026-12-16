/**
 * 内置主题注册表的对外入口：
 *
 * - 8 套内置主题（builtinThemes.ts）与 family 分组；
 * - `builtin:<themeId>` 引用的编解码、旧 `pluginId::themeId` 一次性迁移；
 * - 第三方插件主题与内置主题的去重；
 * - 主题色 `'theme'`（跟随主题默认）与显式预设的整套 accent 变量解析。
 *
 * 本模块是纯 TS（无 DOM / Electron），主进程 settingsStore 与渲染层 useTheme
 * 都可以直接 import；verify-theme 也在 node 下断言这里的纯函数。
 */
import {
  accentCssVars,
  DEFAULT_ACCENT_ID,
  type AccentId,
  type ThemeMode,
} from '@reader/core'
import type { PluginTheme, PluginThemeEntry } from '../pluginApi/theme'
import type { LocalizedText } from '../pluginApi/ui'
import {
  BUILTIN_PLUGIN_ID,
  BUILTIN_SOURCE_PLUGIN_IDS,
  BUILTIN_THEME_PREFIX,
  BUILTIN_THEMES,
  THEME_FAMILY_LABELS,
  THEME_FAMILY_ORDER,
  type BuiltinThemePack,
  type ThemeFamily,
} from './builtinThemes'

export {
  BUILTIN_PLUGIN_ID,
  BUILTIN_SOURCE_PLUGIN_IDS,
  BUILTIN_THEME_PREFIX,
  BUILTIN_THEMES,
  THEME_FAMILY_LABELS,
  THEME_FAMILY_ORDER,
}
export type { BuiltinThemePack, ThemeFamily }

/* ───────────────────────── 引用编解码 ───────────────────────── */

/** `builtin:<themeId>` → themeId；格式不对返回 null。 */
export function decodeBuiltinThemeRef(ref: unknown): string | null {
  if (typeof ref !== 'string') return null
  const value = ref.trim()
  if (!value.startsWith(BUILTIN_THEME_PREFIX)) return null
  const themeId = value.slice(BUILTIN_THEME_PREFIX.length)
  return themeId.length > 0 ? themeId : null
}

export function encodeBuiltinThemeRef(themeId: string): string {
  return `${BUILTIN_THEME_PREFIX}${themeId}`
}

export function isBuiltinThemeRef(ref: unknown): boolean {
  return decodeBuiltinThemeRef(ref) !== null
}

const BUILTIN_BY_ID = new Map<string, BuiltinThemePack>(
  BUILTIN_THEMES.map((pack) => [pack.id, pack])
)

/** 旧插件引用 `theme-xxx::themeId` → 内置 themeId（只认 4 个来源插件）。 */
const LEGACY_REF_TO_THEME_ID = new Map<string, string>()
for (const pack of BUILTIN_THEMES) {
  LEGACY_REF_TO_THEME_ID.set(`${pack.sourcePluginId}::${pack.id}`, pack.id)
}

/** 旧引用（4 个内置来源插件）映射成新引用；不认识的插件引用返回 null。 */
export function legacyRefToBuiltin(ref: string): string | null {
  return LEGACY_REF_TO_THEME_ID.get(ref) ?? null
}

/** 把注册表条目转成渲染层使用的 PluginThemeEntry（虚拟 pluginId = builtin）。 */
export function toPluginThemeEntry(pack: BuiltinThemePack): PluginThemeEntry {
  const pluginName: LocalizedText = {
    'zh-Hans': '内置主题',
    'zh-Hant': '內置主題',
    en: 'Built-in',
    ja: '内蔵テーマ',
  }
  return {
    id: pack.id,
    name: pack.name,
    description: pack.description,
    base: pack.base,
    decor: pack.decor,
    tokens: pack.tokens,
    style: pack.style,
    layout: pack.layout,
    pluginId: BUILTIN_PLUGIN_ID,
    pluginName,
  }
}

/**
 * 按设置里的 themePlugin 引用同步解析内置主题：
 *  - `builtin:<id>`：直接命中注册表；
 *  - 旧 `theme-*::<id>`（迁移尚未写回 / 渲染层乐观值）：按来源映射命中；
 *  - 空串、第三方插件引用、未知 id：返回 null（调用方走 IPC / 回落孟菲斯）。
 */
export function resolveBuiltinThemeEntry(ref: unknown): PluginThemeEntry | null {
  const themeId = decodeBuiltinThemeRef(ref) ?? (typeof ref === 'string' ? legacyRefToBuiltin(ref) : null)
  if (themeId === null) return null
  const pack = BUILTIN_BY_ID.get(themeId)
  return pack ? toPluginThemeEntry(pack) : null
}

/** 按 family 取内置主题（顺序与 THEME_FAMILY_ORDER 一致）。 */
export function builtinThemesByFamily(): Array<{
  family: ThemeFamily
  label: LocalizedText
  themes: BuiltinThemePack[]
}> {
  return THEME_FAMILY_ORDER.map((family) => ({
    family,
    label: THEME_FAMILY_LABELS[family],
    themes:
      family === 'base'
        ? []
        : BUILTIN_THEMES.filter((pack) => pack.family === family),
  })).filter((group) => group.themes.length > 0)
}

/* ───────────────────────── 插件去重 ───────────────────────── */

/**
 * 第三方插件列表里，与内置 8 套重复的条目要过滤掉，避免主题墙出现两份。
 *
 * 判定范围严格限定在原 4 个主题插件（pluginId 命中 BUILTIN_SOURCE_PLUGIN_IDS）
 * 且 themeId 与内置一致；其他插件即使碰巧同名也保留（它们是用户安装的第三方主题，
 * 引用里的 pluginId 不同，本就可以共存）。
 */
export function isDuplicateBuiltinPluginTheme(pluginId: string, themeId: string): boolean {
  if (!(BUILTIN_SOURCE_PLUGIN_IDS as readonly string[]).includes(pluginId)) return false
  return BUILTIN_BY_ID.has(themeId)
}

/* ───────────────────────── 一次性迁移 ───────────────────────── */

/** 迁移版本：写进 settings.themeMigrationVersion，便于以后再迁移 / 回滚判断。 */
export const THEME_MIGRATION_VERSION = 1

export interface ThemeRefMigration {
  /** 迁移后的 themePlugin（已是新 id / 空串 / 第三方引用时原样）。 */
  value: string
  /** 旧引用备份：仅在本次真的发生迁移时写入；已有备份则保留不覆盖。 */
  legacy: string
  /** themePlugin 是否被改写。 */
  changed: boolean
  /** 应写入的迁移版本号。 */
  version: number
}

/**
 * 纯函数：把旧的 `theme-xxx::themeId` 引用迁移成 `builtin:<themeId>`。
 *
 * 幂等规则：
 *  - 空串、`builtin:` 开头、无法识别的第三方 `pluginId::themeId` → 不动；
 *  - 已是迁移后的状态（version >= 1）也不会重复改写（本函数不看 version，
 *    因为映射本身幂等；version 只用于主进程决定是否写回与展示）；
 *  - 旧值通过 `rawLegacy` 保留为只读备份；已有备份时不覆盖（回滚要的是最初值）。
 *
 * @param rawRef 设置里读到的 themePlugin（未知类型，可能是 null / 数字）
 * @param rawLegacy 设置里已有的 themePluginLegacy（可选）
 */
export function migrateThemePluginRef(rawRef: unknown, rawLegacy: unknown = ''): ThemeRefMigration {
  const legacy = typeof rawLegacy === 'string' ? rawLegacy : ''
  if (typeof rawRef !== 'string') {
    return { value: '', legacy, changed: false, version: THEME_MIGRATION_VERSION }
  }
  const ref = rawRef.trim()
  if (ref === '') {
    return { value: '', legacy, changed: false, version: THEME_MIGRATION_VERSION }
  }
  if (ref.startsWith(BUILTIN_THEME_PREFIX)) {
    return { value: ref, legacy, changed: false, version: THEME_MIGRATION_VERSION }
  }
  const mapped = legacyRefToBuiltin(ref)
  if (mapped !== null) {
    return {
      value: encodeBuiltinThemeRef(mapped),
      // 已有备份（例如重复迁移 / 同步合并）时保留最初的旧值。
      legacy: legacy || ref,
      changed: true,
      version: THEME_MIGRATION_VERSION,
    }
  }
  // 第三方插件引用或脏值：原样保留，不做猜测性迁移。
  return { value: ref, legacy, changed: false, version: THEME_MIGRATION_VERSION }
}

/* ───────────────────────── 主题色：跟随主题 / 预设覆盖 ───────────────────────── */

/**
 * 「跟随主题默认」的 accentColor 取值。
 * 它不是 core 的 10 个预设之一：主题只提供默认主色，整套派生色由宿主计算。
 */
export const THEME_ACCENT_ID = 'theme'

export type AccentColorId = AccentId | typeof THEME_ACCENT_ID

export function isThemeAccent(value: unknown): value is typeof THEME_ACCENT_ID {
  return value === THEME_ACCENT_ID
}

const ACCENT_FAMILY_KEYS = [
  'accent',
  'accent-deep',
  'accent-soft',
  'accent-tint',
  'accent-contrast',
] as const

/** `r g b` 三元组 → `#rrggbb`（非法输入回退黑）。 */
function tripletToHex(triplet: string): string {
  const parts = triplet.trim().split(/\s+/)
  if (parts.length !== 3) return '#000000'
  const channels = parts.map((part) => {
    const n = Number(part)
    if (!Number.isFinite(n)) return 0
    return Math.round(Math.min(255, Math.max(0, n)))
  })
  return `#${channels.map((n) => n.toString(16).padStart(2, '0')).join('')}`
}

function hexToTriplet(hex: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex)
  if (match === null || match[1] === undefined) return '0 0 0'
  const value = Number.parseInt(match[1], 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].join(' ')
}

function mixHex(a: string, b: string, t: number): string {
  const left = hexToTriplet(a).split(' ').map(Number)
  const right = hexToTriplet(b).split(' ').map(Number)
  const mixed = left.map((channel, i) => {
    const target = right[i] ?? channel
    return Math.round(channel + (target - channel) * t)
  })
  return `#${mixed.map((n) => n.toString(16).padStart(2, '0')).join('')}`
}

/* ───────────────────────── WCAG 前景派生 ───────────────────────── */

/**
 * accent 实心底上的两个候选前景（`r g b` 三元组）。
 *
 * 深色端取 ink 系近黑 `#101012`：孟菲斯浅色 `--ink-900` 是 `20 20 20`，
 * on-accent 派生再压深一档，给蓝 / 青这类临界主色留出 4.5:1 余量；
 * 浅色端取纸白 `#ffffff`。不用随明暗翻转的 `--ink-900` 当唯一深色端：
 * 深色主题里 ink-900 是浅色，亮 accent 上反而需要近黑字（8 套内置主题的
 * 显式 `accent-contrast` 也都是近黑 / 深紫 / 深青）。
 */
export const ACCENT_FOREGROUND_DARK = '16 16 18'
export const ACCENT_FOREGROUND_LIGHT = '255 255 255'

/** 按钮 / 页签等正文文字的 WCAG AA 下限；图标等非文本图形用 3.0（同一变量取 4.5 即同时满足）。 */
export const ACCENT_TEXT_CONTRAST_MIN = 4.5
export const ACCENT_GRAPHIC_CONTRAST_MIN = 3.0

function srgbLinear(channel: number): number {
  const value = channel / 255
  return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)
}

/** `r g b` 三元组的 WCAG 相对亮度（0–1）。非法输入按黑处理。 */
export function relativeLuminance(triplet: string): number {
  const parts = triplet.trim().split(/\s+/).map(Number)
  const r = parts[0] ?? 0
  const g = parts[1] ?? 0
  const b = parts[2] ?? 0
  return (
    0.2126 * srgbLinear(r) +
    0.7152 * srgbLinear(g) +
    0.0722 * srgbLinear(b)
  )
}

/** 两个 `r g b` 三元组之间的 WCAG 对比度（1–21）。 */
export function contrastRatioTriplet(foreground: string, background: string): number {
  const a = relativeLuminance(foreground)
  const b = relativeLuminance(background)
  const lighter = Math.max(a, b)
  const darker = Math.min(a, b)
  return (lighter + 0.05) / (darker + 0.05)
}

/**
 * 由 accent 主色选择压在它上面的前景：
 * 分别算对近黑 / 纸白的 WCAG 对比度，取更高的一方；**平手优先深色**
 * （ink-900 优先）——亮 accent 上深字更稳，也符合孟菲斯硬描边的视觉语言，
 * 避免白字压在橙 / 琥珀 / 绿这类中亮主色上发飘。
 *
 * 返回 `r g b` 三元组。注意：这是「换了 accent 之后」的派生规则；
 * 孟菲斯默认（跟随主题 + 无插件）走 `resolveAccentCssVars` 的冻结分支，
 * 不经过这里，保证默认按钮颜色与像素基线不变。
 */
export function pickAccentForeground(baseTriplet: string): string {
  const darkRatio = contrastRatioTriplet(baseTriplet, ACCENT_FOREGROUND_DARK)
  const lightRatio = contrastRatioTriplet(baseTriplet, ACCENT_FOREGROUND_LIGHT)
  return darkRatio >= lightRatio ? ACCENT_FOREGROUND_DARK : ACCENT_FOREGROUND_LIGHT
}

/**
 * 由主题默认主色（`r g b` 三元组）按当前明暗档推导整套 accent 变量。
 * deep / soft / tint 的混色公式与 packages/core/src/theme.ts 的 accentPalette
 * 完全一致；唯独 `accent-contrast` 改用 WCAG 相对亮度在近黑 / 纸白间取最优
 * （旧实现是 YIQ > 150 的硬阈值，橙 / 琥珀 / 绿等中亮主色会选到对比度不足的白字）。
 * 8 套内置主题都显式声明了 accent-contrast，会在 resolveAccentCssVars 里覆盖推导值。
 */
export function accentFamilyFromTriplet(
  baseTriplet: string,
  mode: ThemeMode
): Record<(typeof ACCENT_FAMILY_KEYS)[number], string> {
  const base = tripletToHex(baseTriplet)
  const paper = mode === 'light' ? '#ffffff' : '#1c1c1e'
  const deep =
    mode === 'light' ? mixHex(base, '#000000', 0.18) : mixHex(base, '#ffffff', 0.22)
  const soft = mixHex(paper, base, mode === 'light' ? 0.1 : 0.18)
  const tint = mixHex(paper, base, mode === 'light' ? 0.04 : 0.09)
  const contrast = pickAccentForeground(hexToTriplet(base))
  return {
    accent: hexToTriplet(base),
    'accent-deep': hexToTriplet(deep),
    'accent-soft': hexToTriplet(soft),
    'accent-tint': hexToTriplet(tint),
    'accent-contrast': contrast,
  }
}

/**
 * 计算当前应写入根元素的整套 accent CSS 变量（键名不带 `--`）。
 *
 * - 用户显式选了预设（blue / indigo / …）：accent/deep/soft/tint 仍由 core
 *   按当前明暗重算，主题自带的 accent-* 令牌不得覆盖（调用方跳过 accent 前缀令牌）；
 *   唯独 `accent-contrast` 改用 WCAG 前景选择，保证亮橙 / 琥珀 / 绿等预设上的
 *   按钮文字达到 4.5:1（旧 YIQ 阈值会给这些主色选白字）。
 * - `'theme'`（默认，跟随主题）：
 *   - 主题给了 `accent` 主色：先按明暗推导，再用主题显式声明的
 *     deep/soft/tint/contrast 覆盖（8 套内置都给了完整家族，保持设计观感）；
 *     若主题显式 contrast 与 accent 的比值不足 4.5，用 WCAG 前景兜底
 *     （8 套内置均达标，兜底只影响第三方主题）；
 *   - 没有主题（孟菲斯）或主题缺主色：回落 blue 预设，**逐值保持旧逻辑**
 *     （含浅色白字 4.02:1 的历史基线），不接入 WCAG 重选 —— 默认状态的实际
 *     颜色不许变，qa-theme-plugin 的孟菲斯像素 diff=0 靠这条分支守住。
 */
export function resolveAccentCssVars(
  accentColor: AccentColorId,
  mode: ThemeMode,
  entry: PluginTheme | null
): Record<string, string> {
  if (!isThemeAccent(accentColor)) {
    const vars = accentCssVars(accentColor, mode)
    vars['accent-contrast'] = pickAccentForeground(vars['accent'] ?? '')
    return vars
  }
  const baseTriplet = entry?.tokens?.accent
  if (entry === null || typeof baseTriplet !== 'string' || baseTriplet.trim() === '') {
    return accentCssVars(DEFAULT_ACCENT_ID, mode)
  }
  const derived = accentFamilyFromTriplet(baseTriplet, mode)
  const out: Record<string, string> = { ...derived }
  for (const key of ACCENT_FAMILY_KEYS) {
    if (key === 'accent') continue
    const value = entry.tokens[key]
    if (typeof value === 'string' && value.trim() !== '') {
      out[key] = value
    }
  }
  // 主题显式声明的 contrast 也可能不达标（第三方主题）：低于按钮文字阈值时
  // 用 WCAG 最优前景兜底；达标则原样保留主题设计。
  if (
    typeof out['accent'] === 'string' &&
    typeof out['accent-contrast'] === 'string' &&
    contrastRatioTriplet(out['accent'], out['accent-contrast']) < ACCENT_TEXT_CONTRAST_MIN
  ) {
    out['accent-contrast'] = pickAccentForeground(out['accent'])
  }
  return out
}

/** 主题令牌里属于 accent 家族的键：这些由 resolveAccentCssVars 统一管理。 */
export const ACCENT_TOKEN_KEYS: readonly string[] = ACCENT_FAMILY_KEYS
