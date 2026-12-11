/**
 * verify:design-tokens
 *
 * 设计令牌 v2 的硬门槛：
 * 1. styles.css 里必须存在完整字号 / 4pt 间距 / 圆角 / 三档阴影 / 语义填充 / 材质 / 动效；
 * 2. tailwind.config.js 必须把这些令牌映射成同名工具类；
 * 3. 渲染层基础组件（ui / features/shell / features/library / features/reader-shell / lib/motion）
 *    与旧组件层（components / features/settings）统一规则：不允许令牌以外的颜色、字号、
 *    圆角字面量，也不允许大写小标题、旧圆角 / 旧阴影别名与粗体类。
 *
 * 扫描范围写死在下面，扩大范围必须同时清干净。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = process.cwd()
const CSS = join(ROOT, 'apps/desktop/src/renderer/src/styles.css')
const TAILWIND = join(ROOT, 'apps/desktop/tailwind.config.js')
const SCAN_ROOTS = [
  join(ROOT, 'apps/desktop/src/renderer/src/ui'),
  join(ROOT, 'apps/desktop/src/renderer/src/features/shell'),
  join(ROOT, 'apps/desktop/src/renderer/src/features/library'),
  join(ROOT, 'apps/desktop/src/renderer/src/features/reader-shell'),
  join(ROOT, 'apps/desktop/src/renderer/src/features/settings'),
  join(ROOT, 'apps/desktop/src/renderer/src/components'),
  join(ROOT, 'apps/desktop/src/renderer/src/lib/motion')
]

let failures = 0
function fail(message: string): void {
  failures += 1
  console.error(`  ✗ ${message}`)
}
function ok(message: string): void {
  console.log(`  ✓ ${message}`)
}

function normalize(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function assertCss(css: string, token: string, value: string): void {
  const pattern = new RegExp(`${token}\\s*:\\s*${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
  if (pattern.test(normalize(css))) ok(`${token} = ${value}`)
  else fail(`${token} 缺失或值不是 ${value}`)
}

console.log('design-tokens: styles.css')
const css = normalize(readFileSync(CSS, 'utf8'))

const cssTokens: Array<[string, string]> = [
  ['--lp-text-large-title', '28px'],
  ['--lp-leading-large-title', '34px'],
  ['--lp-weight-large-title', '800'],
  ['--lp-text-title-1', '22px'],
  ['--lp-leading-title-1', '28px'],
  ['--lp-weight-title-1', '700'],
  ['--lp-text-title-2', '18px'],
  ['--lp-leading-title-2', '24px'],
  ['--lp-weight-title-2', '700'],
  ['--lp-text-title-3', '15px'],
  ['--lp-leading-title-3', '21px'],
  ['--lp-weight-title-3', '700'],
  ['--lp-text-headline', '15px'],
  ['--lp-leading-headline', '21px'],
  ['--lp-weight-headline', '600'],
  ['--lp-text-body', '14px'],
  ['--lp-leading-body', '21px'],
  ['--lp-weight-body', '400'],
  ['--lp-text-callout', '13px'],
  ['--lp-leading-callout', '19px'],
  ['--lp-weight-callout', '400'],
  ['--lp-text-footnote', '13px'],
  ['--lp-leading-footnote', '18px'],
  ['--lp-weight-footnote', '500'],
  ['--lp-text-caption', '12px'],
  ['--lp-leading-caption', '16px'],
  ['--lp-weight-caption', '600'],
  ['--lp-tracking-caption', '0'],
  ['--lp-space-0-5', '2px'],
  ['--lp-space-1', '4px'],
  ['--lp-space-2', '8px'],
  ['--lp-space-3', '12px'],
  ['--lp-space-4', '16px'],
  ['--lp-space-5', '20px'],
  ['--lp-space-6', '24px'],
  ['--lp-space-8', '32px'],
  ['--lp-space-10', '40px'],
  ['--lp-space-12', '48px'],
  ['--lp-page-gutter', '24px'],
  ['--lp-card-padding', '20px'],
  ['--lp-radius-control', '10px'],
  ['--lp-radius-card', '18px'],
  ['--lp-radius-panel', '18px'],
  ['--lp-radius-dialog', '18px'],
  ['--lp-radius-sheet', '18px'],
  ['--lp-radius-item', '18px'],
  ['--lp-radius-sub', '12px'],
  ['--lp-radius-pill', '999px'],
  ['--lp-shadow-color', '0 0 0'],
  ['--lp-dur-fast', '120ms'],
  ['--lp-dur', '200ms'],
  ['--lp-dur-sheet', '280ms'],
  ['--lp-dur-nav', '320ms'],
  ['--lp-dur-page', '320ms'],
  ['--lp-ease', 'cubic-bezier(0.2, 0.8, 0.2, 1)']
]
for (const [token, value] of cssTokens) assertCss(css, token, value)

const semanticTokens: Array<[string, string]> = [
  ['--lp-separator', 'rgb(var(--ink-900) / 0.08)'],
  ['--lp-fill', 'rgb(118 118 128 / 0.12)'],
  ['--lp-fill-strong', 'rgb(118 118 128 / 0.2)'],
  ['--lp-font-sans', '-apple-system'],
  ['--lp-c5', '255 126 176'],
  ['--lp-reader-scrim', 'rgb(0 0 0 / 0.55)'],
  ['--lp-reader-scrim-blur', 'blur(24px)'],
  ['--lp-reader-canvas-bg', '#0e0e12'],
  ['--lp-reader-chrome-bg', '#1b1b22']
]
for (const [token, value] of semanticTokens) assertCss(css, token, value)

function assertAbsent(haystack: string, snippet: string, label: string): void {
  if (!haystack.includes(normalize(snippet))) ok(label)
  else fail(`${label}：仍存在 ${snippet}`)
}

for (const [label, snippet] of [
  ['L2 浮层阴影', '--lp-shadow-l2:'],
  ['L3 浮层阴影', '--lp-shadow-l3:'],
  ['数字等宽', 'font-variant-numeric: tabular-nums;'],
  ['连续圆角', 'corner-shape: squircle;'],
  ['焦点环 2px 主题色', 'outline: 2px solid rgb(var(--accent));'],
  ['减弱动效', '@media (prefers-reduced-motion: reduce)'],
  ['标题平衡换行', 'text-wrap: balance;'],
  ['正文美化换行', 'text-wrap: pretty;']
] as Array<[string, string]>) {
  if (css.includes(normalize(snippet))) ok(label)
  else fail(`${label} 缺失`)
}
assertAbsent(css, '--lp-shadow-l1:', 'L1 卡片阴影已停用')
assertAbsent(css, '--lp-shadow-l1-hover:', 'L1 hover 阴影已停用')
assertAbsent(css, '--lp-spring-', 'linear() 弹簧缓动已删除')
assertAbsent(css, '.lp-toolbar-scrolling {', '滚动中工具栏玻璃类已删除')
assertAbsent(css, '.lp-material-scrim {', '材质遮罩类已删除')
assertAbsent(css, '--lp-material-thick', '厚材质令牌已删除')
assertAbsent(css, '.lp-frosted', '毛玻璃类已删除')
assertAbsent(css, '.lp-hairline-', '0.5px hairline 类已删除')
assertAbsent(css, '.lp-shiny-text', '渐变文字类已删除')
assertAbsent(css, '.lp-reader-canvas {', '空壳阅读画布类已删除')
assertAbsent(css, '.lp-reader-surface {', '空壳阅读表面类已删除')
assertAbsent(css, '.lp-coverflow-card', '旧封面流卡片类已删除')
assertAbsent(css, '.lp-type-large-title', '死排版类 large-title 已删除')
assertAbsent(css, '.lp-type-title-', '旧排版工具类已迁移到字号阶梯')
assertAbsent(css, '.lp-shimmer-ring', '流光描边类已删除')
assertAbsent(css, '@keyframes lp-shimmer', '流光关键帧已删除')
console.log('design-tokens: tailwind.config.js')
const tailwind = normalize(readFileSync(TAILWIND, 'utf8'))
const tailwindChecks: Array<[string, string]> = [
  ['fontSize.large-title', "large-title"],
  ['fontSize.title-1', "'title-1'"],
  ['fontSize.title-2', "'title-2'"],
  ['fontSize.title-3', "'title-3'"],
  ['fontSize.headline', 'headline:'],
  ['fontSize.body', 'body:'],
  ['fontSize.callout', 'callout:'],
  ['fontSize.footnote', 'footnote:'],
  ['fontSize.caption', 'caption:'],
  ['spacing.page', "page: 'var(--lp-page-gutter)'"],
  ['spacing.row', "row: 'var(--lp-row-height)'"],
  ['radius.control', "control: 'var(--lp-radius-control)'"],
  ['radius.card', "card: 'var(--lp-radius-card)'"],
  ['radius.panel', "panel: 'var(--lp-radius-panel)'"],
  ['radius.dialog', "dialog: 'var(--lp-radius-dialog)'"],
  ['radius.sheet', "sheet: 'var(--lp-radius-sheet)'"],
  ['shadow.l2', "l2: 'var(--lp-shadow-l2)'"],
  ['shadow.l3', "l3: 'var(--lp-shadow-l3)'"],
  ['shadow.hard', "hard: '4px 4px 0"],
  ['color.separator', "separator: 'var(--lp-separator)'"],
  ['color.fill', "DEFAULT: 'var(--lp-fill)'"],
  ['color.fillStrong', "strong: 'var(--lp-fill-strong)'"],
  ['color.reader-canvas', "'reader-canvas': 'var(--lp-reader-canvas-bg)'"],
  ['color.reader-chrome', "'reader-chrome': 'var(--lp-reader-chrome-bg)'"],
  ['font.sans', "sans: ['var(--lp-font-sans)']"],
  ['duration.menu', "menu: 'var(--lp-dur)'"],
  ['easing.menu', "menu: 'var(--lp-ease)'"],
  ['easing.sheet', "sheet: 'var(--lp-ease)'"],
  ['easing.nav', "nav: 'var(--lp-ease)'"]
]
for (const [label, snippet] of tailwindChecks) {
  if (tailwind.includes(normalize(snippet))) ok(label)
  else fail(`tailwind 缺少 ${label}`)
}
for (const [label, snippet] of [
  ['旧圆角别名已删除', 'xl2:'],
  ['旧阴影 L1 已删除', 'l1:'],
  ['旧阴影别名已删除', 'lift:'],
  ['弹簧缓动已删除', '--lp-spring']
] as Array<[string, string]>) {
  if (!tailwind.includes(snippet)) ok(label)
  else fail(`${label}：tailwind 仍存在 ${snippet}`)
}

console.log('design-tokens: 渲染层基础组件与旧组件层无字面量')
const COLOR_AND_LEGACY: Array<[RegExp, string]> = [
  [/#[0-9a-fA-F]{3,8}\b/g, '十六进制颜色'],
  [/\b(?:rgb|rgba|hsl|hsla)\s*\(/g, '颜色函数'],
  [/shadow-\[[^\]]*\]/g, '任意阴影'],
  [/\b(?:bg|text|border|ring|from|to|via)-(?:white|black)\b/g, '非令牌黑白'],
  [/\bbackdrop-blur(?:-\S+)?\b/g, '旧模糊别名'],
  [/\bshadow-(?:l1|l1-hover|lift|card|popover|hairline)\b/g, '旧阴影别名'],
  [/\brounded-(?:xl2|xl3|xl4|sm2|sm3|md|lg)\b/g, '旧圆角别名'],
  [/\buppercase\b/g, '大写小标题'],
  [/\bfont-(?:bold|extrabold)\b/g, '粗体类'],
  [/\bstyle=\{\{[^}]*?(?:color|fontSize|borderRadius|boxShadow)\s*:/g, '内联颜色 / 字号 / 圆角 / 阴影']
]
const BASE_ONLY: Array<[RegExp, string]> = [
  [/text-\[[^\]]*(?:px|rem)[^\]]*\]/g, '任意字号'],
  [/rounded-\[[^\]]*\]/g, '任意圆角']
]

// 插画、Canvas 2D 与 Three.js 材质无法读 CSS 变量；这些文件只豁免颜色字面量，
// 旧视觉别名仍按迁移规则检查。
const COLOR_LITERAL_EXEMPT = [
  join('components', 'EmptyState.tsx'),
  join('components', 'icons.tsx'),
  join('components', 'ImageEnhanceSettings.tsx'),
  join('features', 'settings', 'AppearanceLeaves.tsx'),
  join('features', 'library', 'shelf-scene', 'CoverFlowCanvas.tsx'),
  join('features', 'library', 'shelf-scene', 'coverTextures.ts'),
  join('features', 'library', 'shelf-scene', 'ExplodedCanvas.tsx')
]

function rulesFor(root: string, file: string): Array<[RegExp, string]> {
  let rules = [...COLOR_AND_LEGACY, ...BASE_ONLY]
  if (COLOR_LITERAL_EXEMPT.some((suffix) => file.endsWith(suffix))) {
    rules = rules.filter(([, label]) => !['十六进制颜色', '颜色函数', '内联颜色 / 字号 / 圆角 / 阴影'].includes(label))
  }
  return rules
}

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const info = statSync(full)
    if (info.isDirectory()) out.push(...walk(full))
    else if (/\.(tsx?|jsx?)$/.test(entry)) out.push(full)
  }
  return out
}

let scanned = 0
for (const root of SCAN_ROOTS) {
  for (const file of walk(root)) {
    const rules = rulesFor(root, file)
    scanned += 1
    const text = readFileSync(file, 'utf8')
    const lines = text.split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
      // 注释里可以写说明；只扫实际代码行
      const line = (lines[index] ?? '').replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '')
      for (const [pattern, label] of rules) {
        pattern.lastIndex = 0
        if (pattern.test(line)) {
          fail(`${relative(ROOT, file)}:${index + 1} 出现${label}：${line.trim().slice(0, 90)}`)
        }
      }
    }
  }
}
if (scanned === 0) fail('渲染层基础组件与旧组件层下没有可扫描的 tsx')
else ok(`扫描 ${scanned} 个渲染层基础组件 / 旧组件层文件`)

const pageKit = readFileSync(join(ROOT, 'apps/desktop/src/renderer/src/features/pages/PageKit.tsx'), 'utf8')
const libraryHeader = readFileSync(
  join(ROOT, 'apps/desktop/src/renderer/src/features/library/LibraryHeader.tsx'),
  'utf8'
)
for (const [label, snippet, source] of [
  ['PageScaffold 用统一页边距 px-page', 'px-page pb-10 pt-6', pageKit],
  ['PageScaffold 页头 h1 用 large-title', 'text-large-title', pageKit],
  ['KpiTile 标签用 footnote', 'text-footnote text-ink-500">{label}', pageKit],
  ['书库页头标题两档字号', 'text-title-1 text-ink-900', libraryHeader],
  ['书库页头大字号档', 'text-large-title text-ink-900', libraryHeader]
] as Array<[string, string, string]>) {
  if (source.includes(normalize(snippet))) ok(label)
  else fail(`${label}：缺少 ${snippet}`)
}
for (const [label, snippet, source] of [
  ['书库页头不再连续插值字号', 'progress * 8', libraryHeader],
  ['书库页头不再动态内联字号', 'fontSize:', libraryHeader]
] as Array<[string, string, string]>) {
  if (!source.includes(snippet)) ok(label)
  else fail(`${label}：仍有 ${snippet}`)
}
const subheadHits = walk(join(ROOT, 'apps/desktop/src/renderer/src')).filter((file) =>
  readFileSync(file, 'utf8').includes('text-subhead')
)
if (subheadHits.length === 0) ok('已失效的 text-subhead 类清零')
else fail(`text-subhead 仍残留：${relative(ROOT, subheadHits[0] ?? '')}`)

const d4Sources: Array<[string, string[]]> = [
  ['阅读器硬编码深色清零', ['#0e0e12', '#1b1b22']],
  ['毛玻璃类清零', ['backdrop-blur']],
  ['厚材质类清零', ['lp-material-thick']]
]
for (const [label, needles] of d4Sources) {
  const hits = walk(join(ROOT, 'apps/desktop/src/renderer/src')).flatMap((file) => {
    const text = readFileSync(file, 'utf8')
    return needles.some((needle) => text.includes(needle)) ? [relative(ROOT, file)] : []
  })
  if (hits.length === 0) ok(label)
  else fail(`${label}：仍残留 ${hits[0] ?? ''}`)
}
const settingsView = readFileSync(
  join(ROOT, 'apps/desktop/src/renderer/src/SettingsView.tsx'),
  'utf8'
)
if (settingsView.includes('text-large-title')) ok('设置页 h1 用 large-title')
else fail('设置页 h1 缺少 text-large-title')
const rawMaterial = css.match(/--lp-material-thick-blur|--lp-material-thick(?![\w-])/g) ?? []
if (rawMaterial.length === 0) ok('厚材质令牌与模糊变量清零')
else fail('厚材质令牌仍残留')

for (const dead of ['MagicCard', 'ShimmerButton', 'BlurFade']) {
  const hits = walk(join(ROOT, 'apps/desktop/src/renderer/src')).filter((file) => readFileSync(file, 'utf8').includes(dead))
  if (hits.length === 0) ok(`装饰组件 ${dead} 已删除`)
  else fail(`装饰组件 ${dead} 仍被子引用：${relative(ROOT, hits[0] ?? '')}`)
}

/*
 * 不存在的令牌类。
 *
 * Tailwind 对不认识的类**静默忽略**：`text-ink-800` / `text-amber-DEFAULT` 写上去
 * 不报错、不生效，元素直接继承父级颜色 —— 视觉上就是「次级文字变成主文字」
 * 「收藏星不是琥珀色」这类查不出原因的错。tailwind.config.js 里 ink 只有
 * 900/700/500/400/300/100、paper 只有 50/100/200，语义色是 DEFAULT/deep/soft。
 */
console.log('design-tokens: 无效令牌类')
const INVALID_TOKEN_CLASSES: Array<[RegExp, string]> = [
  [/\b(?:text|bg|border|ring|from|to|via|divide|fill|stroke)-ink-(?:0|200|600|800|950)\b/g, '不存在的 ink 档位'],
  [/\b(?:text|bg|border|ring|from|to|via|divide|fill|stroke)-paper-(?:0|300|400|500|600|700|800|900)\b/g, '不存在的 paper 档位'],
  [/\b(?:text|bg|border|ring|fill|stroke)-(?:amber|rose|green|accent|ink|paper|surface)-DEFAULT\b/g, '多余的 -DEFAULT 后缀'],
  [/\b(?:text|bg|border|ring|divide)-(?:ink|paper|surface|accent|cream|dash|bg|c[1-6]|amber|rose|green)\/(?:12|72|8|14|18|22|28|32|38|42|48|52|58|62|68|78|82|88|92|96|98)\b/g, 'Tailwind 默认刻度之外的透明度']
]
let invalidHits = 0
for (const file of walk(join(ROOT, 'apps/desktop/src/renderer/src'))) {
  if (!/\.(tsx|ts)$/.test(file)) continue
  const text = readFileSync(file, 'utf8')
  const lines = text.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = (lines[index] ?? '').replace(/\/\/.*$/, '')
    for (const [pattern, label] of INVALID_TOKEN_CLASSES) {
      pattern.lastIndex = 0
      if (pattern.test(line)) {
        invalidHits += 1
        fail(`${relative(ROOT, file)}:${index + 1} 出现${label}：${line.trim().slice(0, 90)}`)
      }
    }
  }
}
if (invalidHits === 0) ok('渲染层没有不存在的令牌类与刻度外透明度')

if (failures > 0) {
  console.error(`\ndesign-tokens: ${failures} 项失败`)
  process.exit(1)
}
console.log('\ndesign-tokens: 全部通过')



