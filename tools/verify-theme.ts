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
check('根元素写 data-theme + 主题色变量', applier.includes('root.dataset.theme = resolved') && applier.includes("setProperty(`--${name}`"))
check('明暗同步给 Electron nativeTheme', applier.includes('setThemeSource('))
const mainEntry = read('src/renderer/src/main.tsx')
check('首帧前先上系统明暗（不闪白）', mainEntry.includes('applyBootTheme()'))
const appText = read('src/renderer/src/App.tsx')
check('App 挂 useThemeApplier', appText.includes('useThemeApplier()'))
const styles = read('src/renderer/src/styles.css')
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
