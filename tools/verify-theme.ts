/**
 * verify:theme —— 主题系统的断言（对标 HomuraReader：10 套主题色 / 纯黑 / 跟随系统 / 漫画暖色）。
 *
 * 覆盖：
 *   1. 预设恰好 10 套、id 唯一、颜色都是合法十六进制
 *   2. resolveAppTheme：system 跟随系统，非法值退浅色
 *   3. accentPalette：浅色 / 深色各推导出一套；柔和底浅深不同；对比色与主色亮度相反
 *   4. comicFilterCss：默认 none、暖色 / 压暗各自生效、越界夹紧
 *   5. 设置五处同步：core 类型 → settingsStore 清洗 → IPC 白名单 → renderer slice 初值
 *   6. 落盘再读回（SQLite 真写）
 *   7. 渲染层接线：根元素 data-theme、页面图挂滤镜类、白底 / 黑底类名已换成主题变量
 *
 * 纯 node，不启动 Electron。
 */

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  ACCENTS,
  COMIC_BRIGHTNESS_DEFAULT,
  COMIC_BRIGHTNESS_MAX,
  COMIC_BRIGHTNESS_MIN,
  COMIC_WARMTH_DEFAULT,
  COMIC_WARMTH_MAX,
  COMIC_WARMTH_MIN,
  accentCssVars,
  accentPalette,
  comicFilterCss,
  isAccentId,
  isAppTheme,
  resolveAppTheme,
  themeModeOf
} from '@reader/core'
import {
  SettingsStore,
  defaultSettings,
  sanitizeSettings
} from '../apps/desktop/src/main/store/settingsStore'
import { SETTINGS_PATCH_KEYS, pickSettingsPatch } from '../apps/desktop/src/main/store/settingsPatch'
import {
  BUILTIN_THEME_LAYOUT,
  BUILTIN_THEME_STYLE,
  normalizeThemeFont,
  normalizeThemeLayout,
  normalizeThemeStyle
} from '../apps/desktop/src/shared/pluginApi/theme'
import { PREFERENCE_DEFAULTS, PREFERENCE_KEYS, settingsIntoStore } from '../apps/desktop/src/renderer/src/store/slices/preferences'

const REPO = process.cwd()
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-theme-'))

let passes = 0
let failures = 0
function check(name: string, ok: boolean, detail?: unknown): void {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}` + (detail !== undefined ? ` :: ${JSON.stringify(detail)}` : ''))
    return
  }
  failures += 1
  console.log(`FAIL ${name}` + (detail !== undefined ? ` :: ${JSON.stringify(detail)}` : ''))
}

const HEX = /^#[0-9a-f]{6}$/

// ═════════════════ 1. 预设 ═════════════════
check('主题色恰好 10 套', ACCENTS.length === 10, ACCENTS.length)
check('主题色 id 唯一', new Set(ACCENTS.map((a) => a.id)).size === ACCENTS.length)
check('主题色浅 / 深两个值都是 #rrggbb', ACCENTS.every((a) => HEX.test(a.light) && HEX.test(a.dark)))
check('深色主色比浅色主色亮（深色纸面上才不发闷）', ACCENTS.every((a) => luma(a.dark) >= luma(a.light)))

// ═════════════════ 2. 明暗解析 ═════════════════
check('system + 系统深色 → dark', resolveAppTheme('system', true) === 'dark')
check('system + 系统浅色 → light', resolveAppTheme('system', false) === 'light')
check('black 原样保留', resolveAppTheme('black', false) === 'black')
check('非法外观退回跟随系统（深 → dark、浅 → light）', resolveAppTheme('neon', true) === 'dark' && resolveAppTheme('neon', false) === 'light')
check('isAppTheme / isAccentId 守卫', isAppTheme('system') && !isAppTheme('neon') && isAccentId('amber') && !isAccentId('gold'))

// ═════════════════ 3. 调色板推导 ═════════════════
for (const accent of ACCENTS) {
  const light = accentPalette(accent.id, 'light')
  const dark = accentPalette(accent.id, 'dark')
  check(`[${accent.id}] 浅色主色 = 预设`, light.base === accent.light)
  check(`[${accent.id}] 四个色值都是合法十六进制`, [light.deep, light.soft, light.tint, dark.soft].every((c) => HEX.test(c)))
  check(`[${accent.id}] 柔和底浅深不同`, light.soft !== dark.soft)
  check(
    `[${accent.id}] 柔和底在浅色下接近白、在深色下接近深`,
    luma(light.soft) > 220 && luma(dark.soft) < 70,
    { lightSoft: light.soft, darkSoft: dark.soft }
  )
  check(`[${accent.id}] 对比色与主色亮度相反`, luma(light.base) > 150 ? light.contrast === '#101012' : light.contrast === '#ffffff')
  check(`[${accent.id}] 深色文字色比主色更亮`, luma(dark.deep) > luma(dark.base))
}
check('未知预设退默认蓝', accentPalette('nope', 'light').base === accentPalette('blue', 'light').base)
const cssVars = accentCssVars('blue', 'light')
check('CSS 变量是 r g b 三元组', /^(\d+ \d+ \d+)$/.test(cssVars['accent'] ?? '') && Object.keys(cssVars).length === 5, cssVars)

// ═════════════════ 4. 漫画滤镜 ═════════════════
check('默认不滤镜', comicFilterCss(COMIC_WARMTH_DEFAULT, COMIC_BRIGHTNESS_DEFAULT) === 'none')
check('暖色生效', comicFilterCss(50, 100).startsWith('sepia(') && comicFilterCss(50, 100).includes('hue-rotate(-'))
check('压暗生效', comicFilterCss(0, 80) === 'brightness(80%)')
check('两者叠加', comicFilterCss(30, 90).includes('brightness(90%)') && comicFilterCss(30, 90).includes('sepia('))
check('越界夹紧', comicFilterCss(999, 1) === comicFilterCss(COMIC_WARMTH_MAX, COMIC_BRIGHTNESS_MIN))
check('非数退默认', comicFilterCss('x' as unknown, null as unknown) === 'none')
check('满档暖色不把画面染成黄纸（sepia ≤ 45%）', comicFilterCss(100, 100).startsWith('sepia(45%)'))

// ═════════════════ 5. 五处同步 ═════════════════
const THEME_KEYS = ['appTheme', 'accentColor', 'comicWarmth', 'comicBrightness'] as const
const defaults = defaultSettings()
check('默认外观跟随系统', defaults.appTheme === 'system')
check('默认主题色 = 预设蓝', defaults.accentColor === 'blue')
check('默认滤镜全关', defaults.comicWarmth === 0 && defaults.comicBrightness === 100)
check('IPC 白名单含四个主题键', THEME_KEYS.every((key) => (SETTINGS_PATCH_KEYS as readonly string[]).includes(key)))
const picked = pickSettingsPatch({ appTheme: 'black', accentColor: 'amber', comicWarmth: 20, comicBrightness: 70, hacker: true })
check('pickSettingsPatch 只挑主题键', THEME_KEYS.every((key) => key in picked) && !('hacker' in picked))
check('渲染层偏好键含四个主题键', THEME_KEYS.every((key) => (PREFERENCE_KEYS as readonly string[]).includes(key)))
check('渲染层初值与主进程默认一致', THEME_KEYS.every((key) => PREFERENCE_DEFAULTS[key] === defaults[key]))
check('settingsIntoStore 透传四个主题键', THEME_KEYS.every((key) => settingsIntoStore(defaults)[key] === defaults[key]))

const dirty = sanitizeSettings({ appTheme: 'neon', accentColor: 'gold', comicWarmth: 999, comicBrightness: 1 })
check('非法外观退默认（不是黑屏）', dirty.appTheme === 'system')
check('非法主题色退默认', dirty.accentColor === 'blue')
check('滤镜越界夹紧', dirty.comicWarmth === 100 && dirty.comicBrightness === 60)
const good = sanitizeSettings({ appTheme: 'black', accentColor: 'amber', comicWarmth: 33, comicBrightness: 77 })
check('合法值原样保留', good.appTheme === 'black' && good.accentColor === 'amber' && good.comicWarmth === 33 && good.comicBrightness === 77)

// ═════════════════ 6. 落盘再读回 ═════════════════
const settings = new SettingsStore(path.join(TEMP, 'data'))
settings.patch({ appTheme: 'black', accentColor: 'teal', comicWarmth: 40, comicBrightness: 65 })
settings.flush()
settings.close()
const reopened = new SettingsStore(path.join(TEMP, 'data'))
const after = reopened.get()
check('主题设置落盘再读回', after.appTheme === 'black' && after.accentColor === 'teal' && after.comicWarmth === 40 && after.comicBrightness === 65)
reopened.close()

// ═════════════════ 7. 渲染层接线（静态） ═════════════════
const read = (relPath: string): string => fs.readFileSync(path.join(REPO, 'apps/desktop', relPath), 'utf8')
const applier = read('src/renderer/src/lib/useTheme.ts')
check(
  '根元素写 data-theme（插件主题的 base 优先）+ 主题色变量',
  applier.includes('root.dataset.theme = pluginTheme?.base ?? resolved') && applier.includes('setProperty(`--${name}`')
)
check('明暗同步给 Electron nativeTheme', applier.includes('setThemeSource('))
const mainEntry = read('src/renderer/src/main.tsx')
check('首帧前先上系统明暗（不闪白）', mainEntry.includes('applyBootTheme()'))
const appText = read('src/renderer/src/App.tsx')
check('App 挂 useThemeApplier', appText.includes('useThemeApplier()'))
const styles = read('src/renderer/src/styles.css')
const iconsHost = read('src/renderer/src/ui/icons.tsx')
check('纯黑纸面三档真的是 0', /\[data-theme='black'\][\s\S]*?--paper-50: 0 0 0;/.test(styles) && /--surface: 10 10 10;/.test(styles))
check('深色文字阶梯反转', /\[data-theme='dark'\][\s\S]*?--ink-900: 243 238 228;/.test(styles))
check('浅色米黄纸面映射', /--paper-50: 251 245 233;/.test(styles) && /--lp-memphis-bg: 251 245 233;/.test(styles))
check('深色纸面与孟菲斯基座同步', /\[data-theme='dark'\] \{[\s\S]*?--paper-50: 27 26 31;/.test(styles) && /--lp-memphis-bg: 27 26 31;/.test(styles))
check('页面图滤镜走 --comic-filter', styles.includes('.lp-page-image') && styles.includes('filter: var(--comic-filter)'))
const tailwind = read('tailwind.config.js')
check('Tailwind ink / paper / accent 全部走 CSS 变量', ['--ink-900', '--paper-50', '--accent', '--surface'].every((v) => tailwind.includes(`var(${v})`)))
for (const pageFile of ['comic/ComicPagerReader.tsx', 'comic/ComicScrollReader.tsx', 'pdf/PdfPageView.tsx']) {
  check(`页面图挂滤镜类：${pageFile}`, read(`src/renderer/src/reader/${pageFile}`).includes('lp-page-image'))
}
// 书架 / 设置类名里不该再写死 bg-white（深色下会是白块）；阅读器与冻结的远程弹窗除外
const shelfDir = path.join(REPO, 'apps/desktop/src/renderer/src')
const offenders: string[] = []
const walk = (dir: string): void => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'reader' && entry.name !== 'magic') walk(full)
      continue
    }
    // FavoriteButton 的 light 色调压在漫画阅读器永远的深色渐变顶栏上，故意用真白
    if (!entry.name.endsWith('.tsx') || entry.name === 'TitleBar.tsx' || entry.name === 'FavoriteButton.tsx') continue
    if (/\b(bg|border|ring)-white(\/\d+)?\b/.test(fs.readFileSync(full, 'utf8'))) offenders.push(path.relative(shelfDir, full))
  }
}
walk(shelfDir)
check('书架 / 设置已无写死的 bg-white', offenders.length === 0, offenders)
// 主题控件在 P1 已从 SettingsView 搬到 features/settings 的叶子里，
// 断言跟着搬：仍然只认这 4 个 testid，数量与名字都不减。
const settingsDir = path.join(REPO, 'apps/desktop/src/renderer/src/features/settings')
const settingsLeaves = fs
  .readdirSync(settingsDir)
  .filter((name) => name.endsWith('.tsx'))
  .map((name) => fs.readFileSync(path.join(settingsDir, name), 'utf8'))
  .join('\n')
const THEME_CONTROL_IDS = ['app-theme', 'accent-swatches', 'comic-warmth', 'comic-brightness']
check(
  '设置页有明暗 / 主题色 / 暖色 / 亮度控件',
  THEME_CONTROL_IDS.every(
    (id) => settingsLeaves.includes(`data-testid="${id}"`) || settingsLeaves.includes(`testId="${id}"`)
  ),
  THEME_CONTROL_IDS.filter(
    (id) => !settingsLeaves.includes(`data-testid="${id}"`) && !settingsLeaves.includes(`testId="${id}"`)
  )
)

// ═════════════════ 8. 主题 v2：主题是整套风格，不是换颜色 ═════════════════
// 颜色归主题色（上面的 1–7）；插件主题负责图标集 / 字体 / 造型 / 阅读器菜单 / 统计页结构。
const styleOk = normalizeThemeStyle({
  iconSet: 'cyber',
  radius: 'sharp',
  border: 'thin',
  shadow: 'glow',
  fontSans: "'Bahnschrift', sans-serif"
})
check(
  'style 段合法档位原样落地',
  styleOk?.iconSet === 'cyber' &&
    styleOk?.radius === 'sharp' &&
    styleOk?.border === 'thin' &&
    styleOk?.shadow === 'glow' &&
    styleOk?.fontSans === "'Bahnschrift', sans-serif",
  styleOk
)
check('写错的档位当没写（不炸、不半套生效）', normalizeThemeStyle({ iconSet: 'pixel', radius: 'pill' }) === undefined)
check(
  '字体栈夹带声明一律丢',
  normalizeThemeFont('url(http://x/y.woff)') === null &&
    normalizeThemeFont('a; color: red') === null &&
    normalizeThemeFont('a}') === null &&
    normalizeThemeFont("'Cascadia Mono', monospace") === "'Cascadia Mono', monospace"
)
const layoutOk = normalizeThemeLayout({ readerMenu: 'hud', stats: 'terminal' })
check('layout 段合法档位原样落地', layoutOk?.readerMenu === 'hud' && layoutOk?.stats === 'terminal', layoutOk)
check('layout 写错的档位当没写', normalizeThemeLayout({ readerMenu: 'dock' }) === undefined)
check(
  '内置默认仍是孟菲斯六件套',
  BUILTIN_THEME_STYLE.iconSet === 'memphis' &&
    BUILTIN_THEME_STYLE.radius === 'round' &&
    BUILTIN_THEME_STYLE.border === 'thick' &&
    BUILTIN_THEME_STYLE.shadow === 'hard' &&
    BUILTIN_THEME_LAYOUT.readerMenu === 'classic' &&
    BUILTIN_THEME_LAYOUT.stats === 'cards'
)
check(
  'useTheme 写六个 data-lp 属性 + 三个字体变量 + 刷新 style store',
  ['lpIcons', 'lpRadius', 'lpBorder', 'lpShadow', 'lpReaderMenu', 'lpStats'].every((key) => applier.includes(`root.dataset.${key}`)) &&
    ['--lp-font-sans', '--lp-font-mono', '--lp-font-display'].every((name) => applier.includes(name)) &&
    applier.includes('setThemeStyleFromPlugin(pluginTheme)')
)
const themeStyleLib = read('src/renderer/src/lib/themeStyle.ts')
check('themeStyle store 导出 useThemeStyleValue', themeStyleLib.includes('export function useThemeStyleValue'))
// 赛博主题插件：两套配色都必须声明整套风格，否则就是「只换颜色」。
const cyberManifest = JSON.parse(
  fs.readFileSync(path.join(REPO, 'apps/desktop/resources/plugins/theme-cyberpunk/plugin.json'), 'utf8')
) as { contributes?: { themes?: Array<Record<string, unknown>> } }
const cyberThemes = cyberManifest.contributes?.themes ?? []
check('赛博主题插件声明两套配色', cyberThemes.length === 2, cyberThemes.map((t) => t['id']))
for (const theme of cyberThemes) {
  const style = normalizeThemeStyle(theme['style'])
  const layout = normalizeThemeLayout(theme['layout'])
  check(
    `[${String(theme['id'])}] 声明整套风格（图标 / 造型 / 字体）`,
    style?.iconSet === 'cyber' &&
      style?.radius === 'sharp' &&
      style?.border === 'thin' &&
      style?.shadow === 'glow' &&
      typeof style?.fontSans === 'string' &&
      typeof style?.fontMono === 'string' &&
      typeof style?.fontDisplay === 'string',
    style
  )
  check(
    `[${String(theme['id'])}] 声明结构变体（HUD 菜单 / 终端统计）`,
    layout?.readerMenu === 'hud' && layout?.stats === 'terminal',
    layout
  )
}
// 赛博图标集必须覆盖全部 IconName，少一个就回落内置 —— 那是「半套风格」。
const iconTypes = read('src/renderer/src/ui/types.ts')
const iconStart = iconTypes.indexOf('export type IconName')
const iconRest = iconTypes.slice(iconStart)
const iconEnd = iconRest.indexOf('export ', 10)
const iconBlock = iconEnd > 0 ? iconRest.slice(0, iconEnd) : iconRest
const iconNames = [...iconBlock.matchAll(/\|\s*'([^']+)'/g)].flatMap((m) => (m[1] === undefined ? [] : [m[1]]))
const cyberIcons = read('src/renderer/src/ui/icons.cyber.tsx')
const missingIcons = iconNames.filter((name) => !new RegExp(`['"]?${name.replace(/-/g, '\\-')}['"]?\\s*:`).test(cyberIcons))
check(`赛博图标集覆盖全部 ${iconNames.length} 个 IconName`, iconNames.length > 0 && missingIcons.length === 0, missingIcons)
// 造型三档必须真的存在于 styles.css，且只挂在 data 属性下（默认观感不动）。
check(
  'styles.css 有造型三档与展示字体',
  styles.includes("[data-lp-radius='sharp']") &&
    styles.includes("[data-lp-border='thin']") &&
    styles.includes("[data-lp-shadow='glow']") &&
    styles.includes("[data-lp-shadow='flat']") &&
    styles.includes('--lp-font-display')
)
const readerShellDir = path.join(REPO, 'apps/desktop/src/renderer/src/features/reader-shell')
const readerShellText = fs
  .readdirSync(readerShellDir)
  .filter((name) => name.endsWith('.tsx') || name.endsWith('.ts'))
  .map((name) => fs.readFileSync(path.join(readerShellDir, name), 'utf8'))
  .join('\n')
check(
  '阅读器按 readerMenu 切 HUD',
  readerShellText.includes("useThemeStyleValue('readerMenu')") && readerShellText.includes("'hud'")
)
// 小说阅读器有自己的外壳（reader/novel），主题说 HUD 就三处都得是 HUD。
const novelDir = path.join(REPO, 'apps/desktop/src/renderer/src/reader/novel')
const novelText = fs
  .readdirSync(novelDir)
  .filter((name) => name.endsWith('.tsx'))
  .map((name) => fs.readFileSync(path.join(novelDir, name), 'utf8'))
  .join('\n')
check('小说阅读器也按 readerMenu 切 HUD', novelText.includes("useThemeStyleValue('readerMenu')") && novelText.includes("'hud'"))
const pagesDir = path.join(REPO, 'apps/desktop/src/renderer/src/features/pages')
const statsText = fs
  .readdirSync(pagesDir)
  .filter((name) => name.startsWith('Stats') && name.endsWith('.tsx'))
  .map((name) => fs.readFileSync(path.join(pagesDir, name), 'utf8'))
  .join('\n')
check('统计页按 stats 切终端结构', statsText.includes("useThemeStyleValue('stats')") && statsText.includes("'terminal'"))
// 樱色主题必须彻底不存在（resources / data / .tmp 里都不许有目录）。
const sakuraLeft = ['apps/desktop/resources/plugins', 'data/plugins', '.tmp']
  .flatMap((rel) => {
    const dir = path.join(REPO, rel)
    if (!fs.existsSync(dir)) return []
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.name.includes('sakura'))
      .map((entry) => path.join(rel, entry.name))
  })
check('樱色主题已彻底删除', sakuraLeft.length === 0, sakuraLeft)

// ═════════════════ 9. 主题 v3：黏土拟态 + 白底白图标防线 ═════════════════
// 黏土是第三套造型：三档白名单都要真的收下 clay / none，且内置孟菲斯仍是 round/thick/hard。
const clayStyle = normalizeThemeStyle({
  iconSet: 'clay',
  radius: 'clay',
  border: 'none',
  shadow: 'clay',
  fontSans: "'Segoe UI Variable Text', sans-serif"
})
check(
  'clay / none 三档被白名单收下',
  clayStyle?.iconSet === 'clay' &&
    clayStyle?.radius === 'clay' &&
    clayStyle?.border === 'none' &&
    clayStyle?.shadow === 'clay',
  clayStyle
)
check(
  '白名单第 4 档不会连坐（写错仍是当没写）',
  normalizeThemeStyle({ radius: 'clayy' }) === undefined &&
    normalizeThemeStyle({ border: 'hairline' }) === undefined &&
    normalizeThemeStyle({ shadow: 'clay-soft' }) === undefined
)
check(
  'styles.css 有黏土造型三档',
  styles.includes("[data-lp-radius='clay']") &&
    styles.includes("[data-lp-border='none']") &&
    styles.includes("[data-lp-shadow='clay']")
)

/** 从图标集源文件里取「每个名字的路径签名」：所有 d / rect / circle 参数去空白后拼接。 */
function iconSignatures(file: string, startMarker: string): Map<string, string> {
  const body = fs.readFileSync(path.join(REPO, 'apps/desktop/src/renderer/src/ui', file), 'utf8')
  const sliced = body.slice(body.indexOf(startMarker))
  const marks = [...sliced.matchAll(/^\s{2}['"]?([a-z][a-z0-9-]*)['"]?\s*:\s*/gm)]
  const out = new Map<string, string>()
  for (let index = 0; index < marks.length; index += 1) {
    const mark = marks[index]
    if (mark === undefined) continue
    const name = mark[1]
    if (name === undefined) continue
    const from = mark.index ?? 0
    const to = marks[index + 1]?.index ?? sliced.length
    const chunk = sliced.slice(from, to)
    const parts = [...chunk.matchAll(/\s(?:d|rx|x|y|cx|cy|r|width|height|points)="([^"]*)"/g)].map((hit) =>
      (hit[1] ?? '').replace(/\s+/g, '')
    )
    out.set(name, parts.join('|'))
  }
  return out
}

const memphisSig = iconSignatures('icons.tsx', 'export const PATHS')
const cyberSig = iconSignatures('icons.cyber.tsx', 'export const CYBER_PATHS')
const claySig = iconSignatures('icons.clay.tsx', 'export const CLAY_PATHS')
// 只认 types.ts 里真实存在的名字：源文件里还会有 `name:` 这类参数，不能当成图标。
const realNames = iconNames.length > 0 ? iconNames : [...memphisSig.keys()]
const clayMissing = realNames.filter((name) => !claySig.has(name))
check(
  `黏土图标集覆盖全部 ${realNames.length} 个 IconName`,
  realNames.length > 0 && clayMissing.length === 0,
  clayMissing
)
const sameAsMemphis = realNames.filter((name) => claySig.get(name) === memphisSig.get(name))
const sameAsCyber = realNames.filter((name) => claySig.get(name) === cyberSig.get(name))
check(
  '黏土图标集是第三套造型（与孟菲斯、与赛博都不重样）',
  sameAsMemphis.length === 0 && sameAsCyber.length === 0,
  { 与孟菲斯相同: sameAsMemphis, 与赛博相同: sameAsCyber }
)
check(
  'host 接线：五套图标集都在 ICON_SETS 里，线宽随集切换（memphis 1.5 / cyber 1.25 / clay 2 / y2k 2.2 / brutal 2.6）',
  iconsHost.includes('CLAY_PATHS') &&
    iconsHost.includes('Y2K_PATHS') &&
    iconsHost.includes('BRUTAL_PATHS') &&
    iconsHost.includes('memphis: { glyphs: {}, strokeWidth: 1.5') &&
    iconsHost.includes('cyber: { glyphs: CYBER_PATHS, strokeWidth: 1.25') &&
    iconsHost.includes('clay: { glyphs: CLAY_PATHS, strokeWidth: 2,') &&
    iconsHost.includes('y2k: { glyphs: Y2K_PATHS, strokeWidth: 2.2') &&
    iconsHost.includes('brutal: { glyphs: BRUTAL_PATHS, strokeWidth: 2.6') &&
    iconsHost.includes('set.glyphs[name] ?? PATHS[name]')
)
const clayManifest = JSON.parse(
  fs.readFileSync(path.join(REPO, 'apps/desktop/resources/plugins/theme-clay/plugin.json'), 'utf8')
) as { version?: string; contributes?: { themes?: Array<Record<string, unknown>> } }
const clayThemes = clayManifest.contributes?.themes ?? []
check('黏土主题插件声明两套配色（浅 / 夜）', clayThemes.length === 2, clayThemes.map((theme) => theme['id']))
for (const theme of clayThemes) {
  const style = normalizeThemeStyle(theme['style'])
  const tokens = theme['tokens'] as Record<string, string> | undefined
  check(
    `[${String(theme['id'])}] 整套黏土造型（clay 图标 / clay 圆角 / 无描边 / clay 阴影）`,
    style?.iconSet === 'clay' &&
      style?.radius === 'clay' &&
      style?.border === 'none' &&
      style?.shadow === 'clay' &&
      typeof style?.fontDisplay === 'string',
    style
  )
  check(
    `[${String(theme['id'])}] 低对比粉彩：强调色与强调底色的亮度不同档，且关掉孟菲斯底纹`,
    theme['decor'] === 'none' &&
      typeof tokens?.['accent'] === 'string' &&
      typeof tokens?.['accent-contrast'] === 'string' &&
      tokens['accent'] !== tokens['accent-contrast'],
    { decor: theme['decor'], accent: tokens?.['accent'], contrast: tokens?.['accent-contrast'] }
  )
}

// ── 第五批：Y2K 与（新）粗野主义 ────────────────────────────────────────────────
// 两套新风格同样是「整套造型」：图标集 + 圆角 + 描边 + 阴影 + 字形档。
// 这里钉住：白名单真的收下新档位、写错仍当没写、CSS 有对应实现、
// 两套图标集覆盖 58 个名字且与已有一套都不重样、插件清单声明完整、宿主接线在位。
const y2kStyle = normalizeThemeStyle({
  iconSet: 'y2k',
  radius: 'bubble',
  border: 'gloss',
  shadow: 'gloss',
  typeScale: 'wide'
})
check(
  'Y2K 五档被白名单收下（y2k / bubble / gloss / gloss / wide）',
  y2kStyle?.iconSet === 'y2k' &&
    y2kStyle?.radius === 'bubble' &&
    y2kStyle?.border === 'gloss' &&
    y2kStyle?.shadow === 'gloss' &&
    y2kStyle?.typeScale === 'wide',
  y2kStyle
)
const brutalStyle = normalizeThemeStyle({
  iconSet: 'brutal',
  radius: 'square',
  border: 'bold',
  shadow: 'sticker',
  typeScale: 'heavy'
})
check(
  '粗野五档被白名单收下（brutal / square / bold / sticker / heavy）',
  brutalStyle?.iconSet === 'brutal' &&
    brutalStyle?.radius === 'square' &&
    brutalStyle?.border === 'bold' &&
    brutalStyle?.shadow === 'sticker' &&
    brutalStyle?.typeScale === 'heavy',
  brutalStyle
)
check(
  '新档位写错仍当没写（不会把不认识的值塞进根属性）',
  normalizeThemeStyle({ radius: 'bubbly' }) === undefined &&
    normalizeThemeStyle({ border: 'glossy' }) === undefined &&
    normalizeThemeStyle({ shadow: 'sticker-2' }) === undefined &&
    normalizeThemeStyle({ typeScale: 'widee' }) === undefined &&
    normalizeThemeStyle({ iconSet: 'brutalism' }) === undefined
)
check(
  '内置孟菲斯默认字形档是 default（不写 style 时根属性落在 default）',
  BUILTIN_THEME_STYLE.typeScale === 'default' && applier.includes("style?.typeScale ?? 'default'"),
  BUILTIN_THEME_STYLE.typeScale
)
check(
  'styles.css 有 Y2K 与粗野两套造型六档',
  styles.includes("[data-lp-radius='bubble']") &&
    styles.includes("[data-lp-radius='square']") &&
    styles.includes("[data-lp-border='gloss']") &&
    styles.includes("[data-lp-border='bold']") &&
    styles.includes("[data-lp-shadow='gloss']") &&
    styles.includes("[data-lp-shadow='sticker']") &&
    styles.includes("[data-lp-type='wide']") &&
    styles.includes("[data-lp-type='heavy']")
)

const y2kSig = iconSignatures('icons.y2k.tsx', 'export const Y2K_PATHS')
const brutalSig = iconSignatures('icons.brutal.tsx', 'export const BRUTAL_PATHS')
for (const [label, sig] of [
  ['Y2K', y2kSig],
  ['粗野', brutalSig]
] as const) {
  const missing = realNames.filter((name) => !sig.has(name))
  check(`${label}图标集覆盖全部 ${realNames.length} 个 IconName`, realNames.length > 0 && missing.length === 0, missing)
  const dupes = {
    与孟菲斯相同: realNames.filter((name) => sig.get(name) === memphisSig.get(name)),
    与赛博相同: realNames.filter((name) => sig.get(name) === cyberSig.get(name)),
    与黏土相同: realNames.filter((name) => sig.get(name) === claySig.get(name))
  }
  check(
    `${label}图标集是独立造型（与孟菲斯 / 赛博 / 黏土三套都不重样）`,
    Object.values(dupes).every((list) => list.length === 0),
    dupes
  )
}

for (const [dir, expect] of [
  [
    'theme-y2k',
    { iconSet: 'y2k', radius: 'bubble', border: 'gloss', shadow: 'gloss', typeScale: 'wide', idHint: 'y2k' }
  ],
  [
    'theme-neo-brutalist',
    {
      iconSet: 'brutal',
      radius: 'square',
      border: 'bold',
      shadow: 'sticker',
      typeScale: 'heavy',
      idHint: 'brutal'
    }
  ]
] as const) {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(REPO, `apps/desktop/resources/plugins/${dir}/plugin.json`), 'utf8')
  ) as { id?: string; type?: string; contributes?: { themes?: Array<Record<string, unknown>> } }
  const themes = manifest.contributes?.themes ?? []
  check(
    `${dir}：主题插件声明明暗两套，目录名 === id，type=theme`,
    manifest.type === 'theme' &&
      manifest.id === dir &&
      themes.length === 2 &&
      themes.every((theme) => String(theme['id']).includes(expect.idHint)),
    themes.map((theme) => theme['id'])
  )
  for (const theme of themes) {
    const style = normalizeThemeStyle(theme['style'])
    const tokens = theme['tokens'] as Record<string, string> | undefined
    check(
      `[${String(theme['id'])}] 整套造型（${expect.iconSet} / ${expect.radius} / ${expect.border} / ${expect.shadow} / ${expect.typeScale}）+ 关掉孟菲斯底纹`,
      style?.iconSet === expect.iconSet &&
        style?.radius === expect.radius &&
        style?.border === expect.border &&
        style?.shadow === expect.shadow &&
        style?.typeScale === expect.typeScale &&
        theme['decor'] === 'none',
      { style, decor: theme['decor'] }
    )
    check(
      `[${String(theme['id'])}] 色彩全走令牌（24 项 RGB 三元组）且强调色 ≠ 强调前景色`,
      Object.keys(tokens ?? {}).length === 24 &&
        Object.values(tokens ?? {}).every((value) => /^\d{1,3} \d{1,3} \d{1,3}$/.test(value)) &&
        typeof tokens?.['accent'] === 'string' &&
        typeof tokens?.['accent-contrast'] === 'string' &&
        tokens['accent'] !== tokens['accent-contrast'],
      { count: Object.keys(tokens ?? {}).length, accent: tokens?.['accent'], contrast: tokens?.['accent-contrast'] }
    )
  }
}

// 白底白图标（用户报的真实 bug）：选中态用过「accent-contrast 压 surface」这种同色组合。
// 静态防线：一级栏图标盘的底色与图标色必须成对写死，不能只写底色、让图标继承按钮的前景色。
const railSource = fs.readFileSync(
  path.join(REPO, 'apps/desktop/src/renderer/src/features/shell/AppRail.tsx'),
  'utf8'
)
check(
  '一级栏图标盘写死 bg-surface + text-ink-900（选中态与外圈彩环都不改前景底色对）',
  /place-items-center rounded-item border-2 border-ink-900 bg-surface text-ink-900/.test(railSource)
)
check(
  '一级栏六色只走外圈彩环（ring-c*），不再拿 bg-c* 当图标盘底色',
  /ring: 'ring-c2'/.test(railSource) && !/tint: 'bg-c/.test(railSource)
)
const contrastOnSurface = [
  'apps/desktop/src/renderer/src/features/shell',
  'apps/desktop/src/renderer/src/features/library',
  'apps/desktop/src/renderer/src/components'
].flatMap((rel) => {
  const hits: string[] = []
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      if (!entry.name.endsWith('.tsx')) continue
      const text = fs.readFileSync(full, 'utf8')
      // 同一个类名字符串里同时出现「浅色底」与「亮前景」= 必然撞色。
      for (const match of text.matchAll(/'([^']*)'/g)) {
        const cls = match[1]
        if (cls === undefined) continue
        const lightBg = /\b(bg-surface|bg-paper-50|bg-paper-100|bg-cream)\b/.test(cls)
        const lightFg = /\btext-(accent-contrast|paper-50|paper-100)\b(?!\/)/.test(cls)
        if (lightBg && lightFg) hits.push(`${path.relative(REPO, full)} :: ${cls.trim().slice(0, 90)}`)
      }
    }
  }
  if (fs.existsSync(path.join(REPO, rel))) walk(path.join(REPO, rel))
  return hits
})
check('侧边栏 / 书库 / 组件里没有「浅底 + 亮前景」的类组合', contrastOnSurface.length === 0, contrastOnSurface)

// ═════════════════

fs.rmSync(TEMP, { recursive: true, force: true })
console.log(`\n═══ 结果：${passes} 通过 / ${failures} 失败 ═══`)
if (failures > 0) process.exit(1)
console.log('全部通过')

function luma(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16)
  const r = (value >> 16) & 255
  const g = (value >> 8) & 255
  const b = value & 255
  return (r * 299 + g * 587 + b * 114) / 1000
}
