/**
 * verify:ui-kit
 *
 * 基础组件库的静态契约：16 个组件必须在、必须导出、交互组件必须有
 * 键盘语义与焦点行为。这里不做视觉快照（截图在验收时看），只保证
 * 「能被读屏和键盘正确使用」这件事不会被后续改动悄悄拿掉。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cn } from '../apps/desktop/src/renderer/src/lib/cn'

const ROOT = process.cwd()
const UI = join(ROOT, 'apps/desktop/src/renderer/src/ui')

let failures = 0
function fail(message: string): void {
  failures += 1
  console.error(`  ✗ ${message}`)
}
function ok(message: string): void {
  console.log(`  ✓ ${message}`)
}

const COMPONENTS = [
  'Button',
  'IconButton',
  'SegmentedControl',
  'Menu',
  'ContextMenu',
  'Popover',
  'Sheet',
  'Dialog',
  'Toast',
  'Tooltip',
  'Slider',
  'Toggle',
  'ProgressRing',
  'SearchField',
  'EmptyState',
  'FocusRing'
] as const

console.log('ui-kit: 文件与导出')
for (const name of COMPONENTS) {
  const file = join(UI, `${name}.tsx`)
  if (existsSync(file)) ok(`${name}.tsx`)
  else fail(`缺少 ${name}.tsx`)
}
const index = existsSync(join(UI, 'index.ts')) ? readFileSync(join(UI, 'index.ts'), 'utf8') : ''
for (const name of COMPONENTS) {
  if (name === 'Toast') {
    if (index.includes('Toast') && index.includes('ToastViewport')) ok('index 导出 Toast / ToastViewport')
    else fail('index 未导出 Toast / ToastViewport')
  } else if (new RegExp(`export \\{[^}]*\\b${name}\\b`).test(index)) {
    ok(`index 导出 ${name}`)
  } else {
    fail(`index 未导出 ${name}`)
  }
}

function read(name: string): string {
  const file = join(UI, name)
  if (!existsSync(file)) return ''
  return readFileSync(file, 'utf8')
}

function must(file: string, snippets: string[]): void {
  const text = read(file)
  for (const snippet of snippets) {
    if (text.includes(snippet)) ok(`${file} 包含 ${snippet}`)
    else fail(`${file} 缺少 ${snippet}`)
  }
}

console.log('ui-kit: 键盘与焦点契约')
must('Button.tsx', ['type={type}', 'disabled={disabled || loading}', 'aria-busy={loading'])
must('IconButton.tsx', ['aria-label={label}', 'title={label}'])
must('SegmentedControl.tsx', ['role="radiogroup"', 'role="radio"', 'aria-checked={selected}', 'ArrowRight', 'tabIndex={selected ? 0 : -1}'])
must('Menu.tsx', ['role="menu"', 'role="menuitem"', 'ArrowDown', 'ArrowUp', 'useDismissable'])
must('ContextMenu.tsx', ['onContextMenu', "event.key === 'ContextMenu'", 'event.shiftKey', 'F10'])
must('Popover.tsx', ['role="dialog"', 'useDismissable', 'restoreFocus'])
must('Sheet.tsx', ['role="dialog"', 'aria-modal="true"', 'useFocusTrap', 'onEscape: onClose'])
must('Dialog.tsx', ['aria-modal="true"', 'useFocusTrap', 'onEscape: onClose', "role={tone === 'danger' ? 'alertdialog' : 'dialog'}"])
must('Toast.tsx', ['aria-live=', 'role={toast.tone === \'danger\' ? \'alert\' : \'status\'}', 'ToastViewport'])
must('Tooltip.tsx', ['role="tooltip"', 'aria-describedby={open ? id : undefined}', "event.key === 'Escape'", 'onFocusCapture'])
must('Slider.tsx', ['type="range"', 'aria-valuetext', 'aria-label={label}'])
must('Toggle.tsx', ['role="switch"', 'aria-checked={checked}', 'aria-label={label}'])
must('ProgressRing.tsx', ['role="progressbar"', 'aria-valuenow', 'aria-valuemin', 'aria-valuemax'])
must('SearchField.tsx', ['type="search"', "event.key === 'Escape'", 'aria-label={label}'])
must('EmptyState.tsx', ['title', 'description', 'action'])
must('FocusRing.tsx', ['aria-hidden="true"', 'ring-2 ring-accent', 'lp-focus-ring'])

console.log('ui-kit: Button 字号与颜色不互相吞掉')
const SIZE_TOKENS = ['text-large-title', 'text-headline', 'text-body', 'text-callout', 'text-footnote', 'text-caption']
for (const size of SIZE_TOKENS) {
  const merged = cn(size, 'text-ink-900')
  if (merged.includes(size) && merged.includes('text-ink-900')) ok(`cn 保留 ${size} 与文字颜色`)
  else fail(`cn 把 ${size} 和文字颜色合并没了：${merged}`)
}
const buttonSource = read('Button.tsx')
const variantBlock = buttonSource.slice(buttonSource.indexOf('const VARIANTS'), buttonSource.indexOf('const SIZES'))
const variants = [...variantBlock.matchAll(/(\w+):\s*'([^']+)'/g)].map((match) => ({
  name: match[1] ?? '',
  classes: (match[2] ?? '').split(/\s+/).filter(Boolean)
}))
const sizes = ['text-footnote', 'text-callout', 'text-body']
let buttonCombos = 0
for (const variant of variants) {
  const bg = variant.classes.find((token) => token.startsWith('bg-'))
  const text = variant.classes.find((token) => token.startsWith('text-'))
  if (bg === undefined || text === undefined) {
    fail(`Button 变体 ${variant.name} 缺少背景色或文字色`)
    continue
  }
  const bgColor = bg.replace(/^bg-/, '')
  const textColor = text.replace(/^text-/, '')
  if (bgColor === textColor) fail(`Button 变体 ${variant.name} 的文字色与背景色相同（${textColor}）`)
  for (const size of sizes) {
    const merged = cn('inline-flex', bg, text, size)
    buttonCombos += 1
    if (!merged.includes(size) || !merged.includes(text) || !merged.includes(bg)) {
      fail(`Button 组合 ${variant.name} / ${size} 丢类：${merged}`)
    }
  }
}
if (buttonCombos > 0) ok(`Button 变体 × size 共 ${buttonCombos} 组都同时保留字号、文字色、背景色`)
else fail('没有从 Button.tsx 里解析出任何变体组合')

console.log('ui-kit: D2 组件规格')
for (const [label, okValue] of [
  ['Button sm 32', buttonSource.includes("sm: 'h-8")],
  ['Button md 36', buttonSource.includes("md: 'h-9")],
  ['Button lg 44', buttonSource.includes("lg: 'h-11")],
  ['Button 只有四种变体', /ButtonVariant = 'primary' \| 'secondary' \| 'quiet' \| 'danger'/.test(buttonSource)]
] as Array<[string, boolean]>) {
  if (okValue) ok(label)
  else fail(label)
}
const chipSource = read('Chip.tsx')
if (chipSource.includes('bg-accent') && !chipSource.includes('bg-c3')) ok('Chip 选中用主题色')
else fail('Chip 选中态没有改成主题色')
const iconSource = readFileSync(join(ROOT, 'apps/desktop/src/renderer/src/components/icons.tsx'), 'utf8')
if (!iconSource.includes('<path')) ok('旧图标出口不再内联图形')
else fail('components/icons.tsx 仍有内联 path')

console.log('ui-kit: 图标规范')
const icons = read('icons.tsx')
if (icons.includes('viewBox="0 0 24 24"')) ok('24 网格')
else fail('图标不是 24 网格')
// 主题 v2 起 Icon 按图标集切线宽 / 端点：内置孟菲斯必须仍是 1.5 + 圆角端点。
// 第四批加 clay（2），第五批加 y2k（2.2）与 brutal（2.6），五档都在 ICON_SETS 表里，
// 缺一档或把 memphis 的 1.5 改掉都算坏了 —— 这里逐档核表，不只看某个三元表达式。
const widths = ['memphis: 1.5', 'cyber: 1.25', 'clay: 2', 'y2k: 2.2', 'brutal: 2.6'].every((entry) =>
  icons.includes(`strokeWidth: ${entry.slice(entry.indexOf(': ') + 2)}`)
)
if (widths && icons.includes('strokeWidth: 1.5, squareEnds: false'))
  ok('默认线宽 1.5（cyber 1.25 / clay 2 / y2k 2.2 / brutal 2.6）')
else fail('默认线宽不是 1.5，或某套图标集的线宽没接上')
if (
  icons.includes("set.squareEnds ? 'square' : 'round'") &&
  icons.includes("set.squareEnds ? 'miter' : 'round'") &&
  icons.includes('cyber: { glyphs: CYBER_PATHS, strokeWidth: 1.25, squareEnds: true }')
)
  ok('圆角端点（cyber 图标集直角端点）')
else fail('端点不是圆角')
if (icons.includes('size?: 16 | 20 | 24')) ok('尺寸 16 / 20 / 24')
else fail('图标尺寸未限制 16 / 20 / 24')

console.log('ui-kit: 焦点与关闭工具')
const focus = read('focus.ts')
for (const snippet of ['FOCUSABLE', 'export function getFocusable', 'export function restoreFocus', "event.key !== 'Tab'", "event.key === 'Escape'", 'restoreFocus(previous)']) {
  if (focus.includes(snippet)) ok(`focus.ts 包含 ${snippet}`)
  else fail(`focus.ts 缺少 ${snippet}`)
}

if (failures > 0) {
  console.error(`\nui-kit: ${failures} 项失败`)
  process.exit(1)
}
console.log('\nui-kit: 全部通过')

