/**
 * 宿主内置主题注册表（8 套，原 4 个 theme-* 插件的完整定义）。
 *
 * 为什么从插件搬进宿主：
 * - 内置主题不依赖插件启用状态：插件被禁用 / 目录被删，这 8 套照样可选；
 * - 设置页主题墙、一次性迁移、主题色覆盖都以本表为唯一真值；
 * - 原插件目录（resources/plugins/theme-*）保留，作为第三方主题插件契约样例，
 *   但运行时不再是这 8 套主题的来源（列表去重见 index.ts）。
 *
 * 字段与 `shared/pluginApi/theme.ts` 的 `PluginTheme` 完全一致（tokens / style /
 * layout 均为白名单内取值），额外带 family 与来源插件 id，供分组、迁移与去重。
 * 颜色 / 字体 / 造型值逐字复制自 resources/plugins/theme-&lt;id&gt;/plugin.json，不要手改；
 * verify-theme 会比对注册表与插件清单，改一处必须同步另一处。
 */
import type { PluginTheme } from '../pluginApi/theme'
import type { LocalizedText } from '../pluginApi/ui'

/** 主题家族：设置页主题墙按此顺序分组。 */
export type ThemeFamily = 'base' | 'cyber' | 'clay' | 'y2k' | 'brutal'

/** 内置主题引用前缀：`builtin:<原 themeId>`（与插件的 `pluginId::themeId` 区分）。 */
export const BUILTIN_THEME_PREFIX = 'builtin:'

/** 内置主题在 PluginThemeEntry 里的虚拟 pluginId（不会出现在插件列表中）。 */
export const BUILTIN_PLUGIN_ID = 'builtin'

/** 原 4 个主题插件的目录名 / plugin id；迁移与去重只认这 4 个来源。 */
export const BUILTIN_SOURCE_PLUGIN_IDS = [
  'theme-cyberpunk',
  'theme-clay',
  'theme-y2k',
  'theme-neo-brutalist',
] as const

export interface BuiltinThemePack extends PluginTheme {
  /** 主题墙分组 */
  family: Exclude<ThemeFamily, 'base'>
  /** 迁移前的来源插件 id（如 theme-cyberpunk） */
  sourcePluginId: string
}

/** 家族分组标题（四语内联；shared 目录不被渲染层硬编码中文扫描覆盖）。 */
export const THEME_FAMILY_LABELS: Record<ThemeFamily, LocalizedText> = {
  base: {
    'zh-Hans': '基础',
    'zh-Hant': '基礎',
    en: 'Basic',
    ja: 'ベーシック',
  },
  cyber: {
    'zh-Hans': '赛博',
    'zh-Hant': '賽博',
    en: 'Cyber',
    ja: 'サイバー',
  },
  clay: {
    'zh-Hans': '黏土',
    'zh-Hant': '黏土',
    en: 'Clay',
    ja: 'クレイ',
  },
  y2k: {
    'zh-Hans': 'Y2K',
    'zh-Hant': 'Y2K',
    en: 'Y2K',
    ja: 'Y2K',
  },
  brutal: {
    'zh-Hans': '粗野',
    'zh-Hant': '粗野',
    en: 'Brutal',
    ja: 'ブルータル',
  },
}

/** 主题墙分组顺序：基础（孟菲斯）→ 四套家族。 */
export const THEME_FAMILY_ORDER: ThemeFamily[] = ['base', 'cyber', 'clay', 'y2k', 'brutal']

/*
 * 字体配方（v14 换肤性能批）：8 套内置主题的正文 sans / mono 收敛为同一组共享
 * 配方。换主题时 --lp-font-sans / --lp-font-mono 的值不变，浏览器不会因为字体族
 * 列表变化而对整页 CJK 重新塑形；主题之间只保留字重 / 字距 / 行高 / 数字变体等
 * 变量差异（见各主题 style 里的 fontWeight* / letterSpacing* / lineHeightBody /
 * numericVariant）。
 *
 * display 只作用于标题工具类（styles.css 中 --lp-font-display 的选择器），
 * 不进入正文，因此按家族保留 3 档标题字形：
 *   - condensed：赛博 / Y2K（Bahnschrift 工业窄体）
 *   - soft：黏土（Segoe UI Variable Display 圆柔）
 *   - heavy：粗野（Arial Black 厚重标题；其「等宽感」由 numericVariant: tabular
 *     与共享 mono 承担，正文不再单独换族）
 * 改这里必须同步 apps/desktop/resources/plugins/theme-<id>/plugin.json 的
 * style.fontSans / fontMono / fontDisplay（verify-theme 逐字段比对），
 * 并把 data/plugins 播种副本同步成逐字一致。
 */
const FONT_SANS_BODY =
  "'Segoe UI Variable Text', 'Bahnschrift', 'Microsoft YaHei UI', 'PingFang SC', sans-serif"
const FONT_MONO_BODY =
  "'Cascadia Mono', 'Cascadia Code', Consolas, ui-monospace, monospace"
const FONT_DISPLAY_CONDENSED =
  "'Bahnschrift', 'Segoe UI Variable Display', 'Microsoft YaHei UI', 'PingFang SC', sans-serif"
const FONT_DISPLAY_SOFT =
  "'Segoe UI Variable Display', 'Bahnschrift', 'Microsoft YaHei UI', 'PingFang SC', sans-serif"
const FONT_DISPLAY_HEAVY =
  "'Arial Black', 'Segoe UI Variable Display', 'Microsoft YaHei UI', 'PingFang SC', sans-serif"

export const BUILTIN_THEMES: BuiltinThemePack[] = [
  // ── 赛博 ────────────────────────────────────────────────────────────────
  {
    id: 'cyberpunk-neon',
    family: 'cyber',
    sourcePluginId: 'theme-cyberpunk',
    name: {
      'zh-Hans': '赛博 · 霓虹夜',
      'zh-Hant': '賽博 · 霓虹夜',
      en: 'Cyberpunk Neon Night',
      ja: 'サイバー・ネオン夜',
    },
    description: {
      'zh-Hans': '近黑靛底 + 电光青强调，夜里像一块亮着的终端屏。',
      'zh-Hant': '近黑靛底 + 電光青強調，夜裡像一塊亮著的終端螢幕。',
      en: 'Near-black indigo with an electric cyan accent — a terminal glowing in the dark.',
      ja: 'ほぼ黒のインディゴにエレクトリックシアン。暗闇に光る端末のようです。',
    },
    base: 'dark',
    decor: 'none',
    style: {
      iconSet: 'cyber',
      radius: 'sharp',
      border: 'thin',
      shadow: 'glow',
      fontSans: FONT_SANS_BODY,
      fontMono: FONT_MONO_BODY,
      fontDisplay: FONT_DISPLAY_CONDENSED,
      fontWeightDisplay: 600,
      letterSpacingDisplay: '-0.02em',
      lineHeightBody: 1.5,
      numericVariant: 'tabular',
    },
    layout: { readerMenu: 'hud', stats: 'terminal' },
    tokens: {
      'paper-50': '9 10 18',
      'paper-100': '15 17 27',
      'paper-200': '23 26 40',
      surface: '19 22 34',
      'ink-900': '234 244 255',
      'ink-700': '204 222 244',
      'ink-500': '158 180 208',
      'ink-400': '126 146 178',
      'ink-300': '92 108 138',
      'ink-100': '44 50 74',
      accent: '0 229 255',
      'accent-deep': '0 176 208',
      'accent-soft': '18 46 60',
      'accent-tint': '13 32 44',
      'accent-contrast': '6 10 18',
      'lp-memphis-bg': '9 10 18',
      'lp-memphis-cream': '15 17 27',
      'lp-memphis-dash': '40 46 66',
      'lp-c1': '255 61 129',
      'lp-c2': '255 214 10',
      'lp-c3': '0 229 255',
      'lp-c4': '157 107 255',
      'lp-c5': '255 126 220',
      'lp-c6': '0 184 212',
    },
  },
  {
    id: 'cyberpunk-day',
    family: 'cyber',
    sourcePluginId: 'theme-cyberpunk',
    name: {
      'zh-Hans': '赛博 · 霓虹昼',
      'zh-Hant': '賽博 · 霓虹晝',
      en: 'Cyberpunk Neon Day',
      ja: 'サイバー・ネオン昼',
    },
    description: {
      'zh-Hans': '冷白面板 + 深青强调，白天看白底漫画也不刺眼。',
      'zh-Hant': '冷白面板 + 深青強調，白天看白底漫畫也不刺眼。',
      en: 'Cool white panels with a deep teal accent — readable on bright paper comics.',
      ja: '冷たい白のパネルに深いティール。白背景の漫画でもまぶしくありません。',
    },
    base: 'light',
    decor: 'none',
    style: {
      iconSet: 'cyber',
      radius: 'sharp',
      border: 'thin',
      shadow: 'glow',
      fontSans: FONT_SANS_BODY,
      fontMono: FONT_MONO_BODY,
      fontDisplay: FONT_DISPLAY_CONDENSED,
      fontWeightDisplay: 600,
      letterSpacingDisplay: '-0.02em',
      lineHeightBody: 1.5,
      numericVariant: 'tabular',
    },
    layout: { readerMenu: 'hud', stats: 'terminal' },
    tokens: {
      'paper-50': '238 243 250',
      'paper-100': '255 255 255',
      'paper-200': '226 234 245',
      surface: '255 255 255',
      'ink-900': '16 20 34',
      'ink-700': '40 48 72',
      'ink-500': '76 88 114',
      'ink-400': '118 130 156',
      'ink-300': '174 186 208',
      'ink-100': '222 230 242',
      accent: '0 122 168',
      'accent-deep': '0 94 132',
      'accent-soft': '222 242 250',
      'accent-tint': '236 249 254',
      'accent-contrast': '255 255 255',
      'lp-memphis-bg': '238 243 250',
      'lp-memphis-cream': '226 234 245',
      'lp-memphis-dash': '208 220 236',
      'lp-c1': '214 0 88',
      'lp-c2': '224 164 0',
      'lp-c3': '0 150 199',
      'lp-c4': '110 62 214',
      'lp-c5': '198 40 156',
      'lp-c6': '0 140 164',
    },
  },

  // ── 黏土 ────────────────────────────────────────────────────────────────
  {
    id: 'clay-light',
    family: 'clay',
    sourcePluginId: 'theme-clay',
    name: {
      'zh-Hans': '黏土 · 浅',
      'zh-Hant': '黏土 · 淺',
      en: 'Clay Light',
      ja: 'クレイ・昼',
    },
    description: {
      'zh-Hans': '丁香紫粉彩底 + 淡紫强调，白天的软陶工作台。',
      'zh-Hant': '丁香紫粉彩底 + 淡紫強調，白天的軟陶工作台。',
      en: 'Lilac pastels with a soft violet accent — a clay workbench in daylight.',
      ja: 'ライラックのパステルに淡い紫のアクセント。昼間の粘土作業台。',
    },
    base: 'light',
    decor: 'none',
    style: {
      iconSet: 'clay',
      radius: 'clay',
      border: 'none',
      shadow: 'clay',
      fontSans: FONT_SANS_BODY,
      fontMono: FONT_MONO_BODY,
      fontDisplay: FONT_DISPLAY_SOFT,
      fontWeightDisplay: 600,
      letterSpacingDisplay: '0em',
      lineHeightBody: 1.7,
      numericVariant: 'proportional',
    },
    tokens: {
      'paper-50': '243 238 250',
      'paper-100': '251 248 255',
      'paper-200': '233 226 245',
      surface: '253 251 255',
      'ink-900': '62 55 84',
      'ink-700': '92 84 116',
      'ink-500': '124 116 148',
      'ink-400': '158 150 180',
      'ink-300': '196 190 214',
      'ink-100': '230 225 242',
      accent: '165 130 250',
      'accent-deep': '106 74 190',
      'accent-soft': '235 228 255',
      'accent-tint': '243 239 255',
      'accent-contrast': '40 30 72',
      'lp-memphis-bg': '243 238 250',
      'lp-memphis-cream': '233 226 245',
      'lp-memphis-dash': '216 208 236',
      'lp-c1': '255 178 178',
      'lp-c2': '255 226 158',
      'lp-c3': '162 228 200',
      'lp-c4': '176 200 255',
      'lp-c5': '255 190 220',
      'lp-c6': '255 206 160',
    },
  },
  {
    id: 'clay-night',
    family: 'clay',
    sourcePluginId: 'theme-clay',
    name: {
      'zh-Hans': '黏土 · 夜',
      'zh-Hant': '黏土 · 夜',
      en: 'Clay Night',
      ja: 'クレイ・夜',
    },
    description: {
      'zh-Hans': '紫灰软陶底 + 亮紫强调，夜里也能看清的粉彩。',
      'zh-Hant': '紫灰軟陶底 + 亮紫強調，夜裡也能看清的粉彩。',
      en: 'Plum-grey clay with a bright violet accent — pastels that still read at night.',
      ja: '紫がかったグレーの粘土に明るい紫のアクセント。夜でも読めるパステル。',
    },
    base: 'dark',
    decor: 'none',
    style: {
      iconSet: 'clay',
      radius: 'clay',
      border: 'none',
      shadow: 'clay',
      fontSans: FONT_SANS_BODY,
      fontMono: FONT_MONO_BODY,
      fontDisplay: FONT_DISPLAY_SOFT,
      fontWeightDisplay: 600,
      letterSpacingDisplay: '0em',
      lineHeightBody: 1.7,
      numericVariant: 'proportional',
    },
    tokens: {
      'paper-50': '44 40 58',
      'paper-100': '53 48 68',
      'paper-200': '37 33 50',
      surface: '50 45 64',
      'ink-900': '240 235 250',
      'ink-700': '212 206 228',
      'ink-500': '178 172 200',
      'ink-400': '142 136 164',
      'ink-300': '108 102 130',
      'ink-100': '68 62 86',
      accent: '186 156 255',
      'accent-deep': '214 192 255',
      'accent-soft': '66 56 92',
      'accent-tint': '58 50 82',
      'accent-contrast': '38 28 66',
      'lp-memphis-bg': '44 40 58',
      'lp-memphis-cream': '37 33 50',
      'lp-memphis-dash': '70 62 92',
      'lp-c1': '236 150 150',
      'lp-c2': '240 208 130',
      'lp-c3': '130 210 180',
      'lp-c4': '150 178 240',
      'lp-c5': '240 160 200',
      'lp-c6': '240 186 130',
    },
  },

  // ── Y2K ────────────────────────────────────────────────────────────────
  {
    id: 'y2k-light',
    family: 'y2k',
    sourcePluginId: 'theme-y2k',
    name: {
      'zh-Hans': 'Y2K · 电镀白昼',
      'zh-Hant': 'Y2K · 電鍍白晝',
      en: 'Y2K Chrome Day',
      ja: 'Y2K・クローム昼',
    },
    description: {
      'zh-Hans': '冰蓝纸面 + 糖玻璃面板，元素像吹起来的水晶。',
      'zh-Hant': '冰藍紙面＋糖玻璃面板，元素像吹起來的水晶。',
      en: 'Ice-blue paper with sugar-glass panels — every element puffed up like blown crystal.',
      ja: 'アイスブルーの紙面にシュガーグラスのパネル。要素は吹きガラスのように膨らみます。',
    },
    base: 'light',
    decor: 'none',
    style: {
      iconSet: 'y2k',
      radius: 'bubble',
      border: 'gloss',
      shadow: 'gloss',
      typeScale: 'wide',
      fontSans: FONT_SANS_BODY,
      fontMono: FONT_MONO_BODY,
      fontDisplay: FONT_DISPLAY_CONDENSED,
      fontWeightDisplay: 600,
      letterSpacingDisplay: '0.02em',
      lineHeightBody: 1.5,
      numericVariant: 'tabular',
    },
    tokens: {
      'ink-900': '28 36 60',
      'ink-700': '56 66 96',
      'ink-500': '86 98 130',
      'ink-400': '122 134 166',
      'ink-300': '170 182 210',
      'ink-100': '214 226 246',
      'paper-50': '232 238 252',
      'paper-100': '248 251 255',
      'paper-200': '218 228 248',
      surface: '245 250 255',
      accent: '0 168 204',
      'accent-deep': '0 128 160',
      'accent-soft': '208 242 252',
      'accent-tint': '232 250 255',
      'accent-contrast': '6 30 42',
      'lp-memphis-bg': '232 238 252',
      'lp-memphis-cream': '222 232 250',
      'lp-memphis-dash': '198 212 240',
      'lp-c1': '255 176 214',
      'lp-c2': '174 226 255',
      'lp-c3': '172 240 222',
      'lp-c4': '198 200 255',
      'lp-c5': '255 214 150',
      'lp-c6': '226 190 255',
    },
  },
  {
    id: 'y2k-night',
    family: 'y2k',
    sourcePluginId: 'theme-y2k',
    name: {
      'zh-Hans': 'Y2K · 电镀夜',
      'zh-Hant': 'Y2K · 電鍍夜',
      en: 'Y2K Chrome Night',
      ja: 'Y2K・クローム夜',
    },
    description: {
      'zh-Hans': '深蓝铬底 + 霓虹冰青强调，灯下的电镀件。',
      'zh-Hant': '深藍鉻底＋霓虹冰青強調，燈下的電鍍件。',
      en: 'Deep chrome blue with a neon ice accent — plated metal under club lighting.',
      ja: '濃紺クロームにネオンアイスのアクセント。照明下のメッキパーツ。',
    },
    base: 'dark',
    decor: 'none',
    style: {
      iconSet: 'y2k',
      radius: 'bubble',
      border: 'gloss',
      shadow: 'gloss',
      typeScale: 'wide',
      fontSans: FONT_SANS_BODY,
      fontMono: FONT_MONO_BODY,
      fontDisplay: FONT_DISPLAY_CONDENSED,
      fontWeightDisplay: 600,
      letterSpacingDisplay: '0.02em',
      lineHeightBody: 1.5,
      numericVariant: 'tabular',
    },
    tokens: {
      'ink-900': '232 240 255',
      'ink-700': '196 210 238',
      'ink-500': '158 174 208',
      'ink-400': '126 142 178',
      'ink-300': '92 106 142',
      'ink-100': '48 58 88',
      'paper-50': '12 16 30',
      'paper-100': '20 26 44',
      'paper-200': '10 13 24',
      surface: '24 30 52',
      accent: '96 236 255',
      'accent-deep': '168 250 255',
      'accent-soft': '22 68 88',
      'accent-tint': '18 50 66',
      'accent-contrast': '4 22 32',
      'lp-memphis-bg': '12 16 30',
      'lp-memphis-cream': '20 26 44',
      'lp-memphis-dash': '40 50 78',
      'lp-c1': '255 158 206',
      'lp-c2': '140 214 255',
      'lp-c3': '138 240 214',
      'lp-c4': '170 176 255',
      'lp-c5': '255 200 140',
      'lp-c6': '206 168 255',
    },
  },

  // ── 粗野 ────────────────────────────────────────────────────────────────
  {
    id: 'brutal-light',
    family: 'brutal',
    sourcePluginId: 'theme-neo-brutalist',
    name: {
      'zh-Hans': '粗野 · 纸白',
      'zh-Hant': '粗野 · 紙白',
      en: 'Brutalist Paper',
      ja: 'ブルータル・ペーパー',
    },
    description: {
      'zh-Hans': '纸白底、纯黑硬边、亮黄强调，像一叠刚贴上去的贴纸。',
      'zh-Hant': '紙白底、純黑硬邊、亮黃強調，像一疊剛貼上去的貼紙。',
      en: 'Paper white, solid black edges and a yellow accent — a stack of freshly pasted stickers.',
      ja: '紙の白、黒い実線、イエローのアクセント。貼ったばかりのシールの束。',
    },
    base: 'light',
    decor: 'none',
    style: {
      iconSet: 'brutal',
      radius: 'square',
      border: 'bold',
      shadow: 'sticker',
      typeScale: 'heavy',
      fontSans: FONT_SANS_BODY,
      fontMono: FONT_MONO_BODY,
      fontDisplay: FONT_DISPLAY_HEAVY,
      fontWeightDisplay: 900,
      letterSpacingDisplay: '-0.02em',
      lineHeightBody: 1.5,
      numericVariant: 'tabular',
    },
    tokens: {
      'ink-900': '17 17 17',
      'ink-700': '38 38 38',
      'ink-500': '74 74 74',
      'ink-400': '112 112 112',
      'ink-300': '158 158 158',
      'ink-100': '214 214 214',
      'paper-50': '246 243 235',
      'paper-100': '255 255 255',
      'paper-200': '236 232 222',
      surface: '255 255 255',
      accent: '255 214 0',
      'accent-deep': '214 176 0',
      'accent-soft': '255 246 194',
      'accent-tint': '255 252 224',
      'accent-contrast': '17 17 17',
      'lp-memphis-bg': '246 243 235',
      'lp-memphis-cream': '236 232 222',
      'lp-memphis-dash': '214 210 200',
      'lp-c1': '255 92 92',
      'lp-c2': '255 214 0',
      'lp-c3': '0 200 255',
      'lp-c4': '168 120 255',
      'lp-c5': '255 92 168',
      'lp-c6': '120 220 130',
    },
  },
  {
    id: 'brutal-night',
    family: 'brutal',
    sourcePluginId: 'theme-neo-brutalist',
    name: {
      'zh-Hans': '粗野 · 夜',
      'zh-Hant': '粗野 · 夜',
      en: 'Brutalist Night',
      ja: 'ブルータル・ナイト',
    },
    description: {
      'zh-Hans': '炭黑底、纸白硬边、同一块亮黄，夜里的印刷品。',
      'zh-Hant': '炭黑底、紙白硬邊、同一塊亮黃，夜裡的印刷品。',
      en: 'Charcoal paper, off-white edges and the same yellow block — print after dark.',
      ja: '炭の黒、紙白の実線、同じイエローの塊。夜の印刷物。',
    },
    base: 'dark',
    decor: 'none',
    style: {
      iconSet: 'brutal',
      radius: 'square',
      border: 'bold',
      shadow: 'sticker',
      typeScale: 'heavy',
      fontSans: FONT_SANS_BODY,
      fontMono: FONT_MONO_BODY,
      fontDisplay: FONT_DISPLAY_HEAVY,
      fontWeightDisplay: 900,
      letterSpacingDisplay: '-0.02em',
      lineHeightBody: 1.5,
      numericVariant: 'tabular',
    },
    tokens: {
      'ink-900': '244 240 232',
      'ink-700': '212 208 200',
      'ink-500': '172 168 162',
      'ink-400': '136 132 126',
      'ink-300': '98 96 92',
      'ink-100': '58 56 54',
      'paper-50': '18 18 18',
      'paper-100': '28 28 28',
      'paper-200': '12 12 12',
      surface: '30 30 30',
      accent: '255 214 0',
      'accent-deep': '255 236 120',
      'accent-soft': '62 54 12',
      'accent-tint': '44 40 14',
      'accent-contrast': '17 17 17',
      'lp-memphis-bg': '18 18 18',
      'lp-memphis-cream': '28 28 28',
      'lp-memphis-dash': '48 46 44',
      'lp-c1': '255 110 110',
      'lp-c2': '255 214 0',
      'lp-c3': '60 214 255',
      'lp-c4': '186 150 255',
      'lp-c5': '255 120 186',
      'lp-c6': '140 232 150',
    },
  },
]
