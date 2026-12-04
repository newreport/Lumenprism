/**
 * verify:design-tokens
 *
 * 设计令牌 v2 的硬门槛：
 * 1. styles.css 里必须存在完整字号 / 4pt 间距 / 圆角 / 三档阴影 / 语义填充 / 材质 / 动效；
 * 2. tailwind.config.js 必须把这些令牌映射成同名工具类；
 * 3. 新基础层（ui / features/shell）不允许出现令牌以外的颜色、字号、圆角字面量。
 *
 * 旧组件不在本次扫描范围：它们会在后续批次逐屏迁移，避免「一次全量迁移」把
 * 基础层验收变成全渲染层返工。扫描范围写死在下面，扩大范围必须同时清干净。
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
  ['--lp-text-large-title', '34px'],
  ['--lp-leading-large-title', '41px'],
  ['--lp-text-title-1', '28px'],
  ['--lp-text-title-2', '17px'],
  ['--lp-text-title-3', '15px'],
  ['--lp-text-headline', '15px'],
  ['--lp-text-body', '14px'],
  ['--lp-text-callout', '13px'],
  ['--lp-text-footnote', '12px'],
  ['--lp-text-caption', '11px'],
  ['--lp-tracking-caption', '0.06em'],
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
  ['--lp-radius-control', '10px'],
  ['--lp-radius-card', '18px'],
  ['--lp-radius-panel', '18px'],
  ['--lp-radius-dialog', '18px'],
  ['--lp-radius-sheet', '18px'],
  ['--lp-radius-item', '18px'],
  ['--lp-radius-sub', '12px'],
  ['--lp-radius-pill', '999px'],
  ['--lp-shadow-color', '0 0 0'],
  ['--lp-dur-fast', '150ms'],
  ['--lp-dur', '200ms'],
  ['--lp-dur-sheet', '280ms'],
  ['--lp-dur-nav', '420ms'],
  ['--lp-dur-page', '460ms']
]
for (const [token, value] of cssTokens) assertCss(css, token, value)

const semanticTokens: Array<[string, string]> = [
  ['--lp-separator', 'rgb(var(--ink-900) / 0.08)'],
  ['--lp-fill', 'rgb(118 118 128 / 0.12)'],
  ['--lp-fill-strong', 'rgb(118 118 128 / 0.2)'],
  ['--lp-material-thick', 'rgb(var(--paper-100) / 0.72)'],
  ['--lp-material-thick-blur', 'blur(40px) saturate(1.6)'],
  ['--lp-reader-scrim', 'rgb(0 0 0 / 0.55)'],
  ['--lp-reader-scrim-blur', 'blur(24px)']
]
for (const [token, value] of semanticTokens) assertCss(css, token, value)

for (const [label, snippet] of [
  ['三档阴影 L1/L2/L3', '--lp-shadow-l1:'],
  ['三档阴影 hover', '--lp-shadow-l1-hover:'],
  ['三档阴影 L3', '--lp-shadow-l3:'],
  ['menu 弹簧 200ms', '--lp-spring-menu:'],
  ['sheet 弹簧 280ms', '--lp-spring-sheet:'],
  ['导航弹簧 420ms', '--lp-spring-nav:'],
  ['厚材质工具类', '.lp-material-thick {'],
  ['阅读蒙层工具类', '.lp-material-scrim {'],
  ['滚动中工具栏 92% 底', '.lp-toolbar-scrolling {'],
  ['数字等宽', 'font-variant-numeric: tabular-nums;'],
  ['连续圆角', 'corner-shape: squircle;'],
  ['焦点环 3px / 0.35', 'box-shadow: 0 0 0 3px rgb(var(--lp-accent) / 0.35);'],
  ['减弱动效', '@media (prefers-reduced-motion: reduce)']
] as Array<[string, string]>) {
  if (css.includes(normalize(snippet))) ok(label)
  else fail(`${label} 缺失`)
}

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
  ['shadow.l1', "l1: 'var(--lp-shadow-l1)'"],
  ['shadow.l2', "l2: 'var(--lp-shadow-l2)'"],
  ['shadow.l3', "l3: 'var(--lp-shadow-l3)'"],
  ['color.separator', "separator: 'var(--lp-separator)'"],
  ['color.fill', "DEFAULT: 'var(--lp-fill)'"],
  ['color.fillStrong', "strong: 'var(--lp-fill-strong)'"],
  ['duration.menu', "menu: 'var(--lp-dur)'"],
  ['easing.menu', "menu: 'var(--lp-spring-menu)'"],
  ['easing.sheet', "sheet: 'var(--lp-spring-sheet)'"],
  ['easing.nav', "nav: 'var(--lp-spring-nav)'"]
]
for (const [label, snippet] of tailwindChecks) {
  if (tailwind.includes(normalize(snippet))) ok(label)
  else fail(`tailwind 缺少 ${label}`)
}

console.log('design-tokens: 新基础层无字面量')
const BANNED: Array<[RegExp, string]> = [
  [/#[0-9a-fA-F]{3,8}\b/g, '十六进制颜色'],
  [/\b(?:rgb|rgba|hsl|hsla)\s*\(/g, '颜色函数'],
  [/text-\[[^\]]*(?:px|rem)[^\]]*\]/g, '任意字号'],
  [/rounded-\[[^\]]*\]/g, '任意圆角'],
  [/shadow-\[[^\]]*\]/g, '任意阴影'],
  [/\b(?:bg|text|border|ring|from|to|via)-(?:white|black)\b/g, '非令牌黑白'],
  [/\bstyle=\{\{[^}]*?(?:color|fontSize|borderRadius|boxShadow)\s*:/g, '内联颜色 / 字号 / 圆角 / 阴影']
]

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
    scanned += 1
    const text = readFileSync(file, 'utf8')
    const lines = text.split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
      // 注释里可以写说明；只扫实际代码行
      const line = (lines[index] ?? '').replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '')
      for (const [pattern, label] of BANNED) {
        // 书库页头标题字号随 scrollTop 连续插值，是唯一的动态内联字形例外。
        if (label === '内联颜色 / 字号 / 圆角 / 阴影' && file.endsWith('LibraryHeader.tsx')) continue
        pattern.lastIndex = 0
        if (pattern.test(line)) {
          fail(`${relative(ROOT, file)}:${index + 1} 出现${label}：${line.trim().slice(0, 90)}`)
        }
      }
    }
  }
}
if (scanned === 0) fail('ui / features/shell 下没有可扫描的 tsx')
else ok(`扫描 ${scanned} 个基础层文件`)

if (failures > 0) {
  console.error(`\ndesign-tokens: ${failures} 项失败`)
  process.exit(1)
}
console.log('\ndesign-tokens: 全部通过')

