/**
 * verify:ui-kit
 *
 * 基础组件库的静态契约：16 个组件必须在、必须导出、交互组件必须有
 * 键盘语义与焦点行为。这里不做视觉快照（截图在验收时看），只保证
 * 「能被读屏和键盘正确使用」这件事不会被后续改动悄悄拿掉。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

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
must('FocusRing.tsx', ['aria-hidden="true"', 'ring-2 ring-ink-900', 'lp-focus-ring'])

console.log('ui-kit: 图标规范')
const icons = read('icons.tsx')
if (icons.includes('viewBox="0 0 24 24"')) ok('24 网格')
else fail('图标不是 24 网格')
if (icons.includes('strokeWidth = 1.5')) ok('默认线宽 1.5')
else fail('默认线宽不是 1.5')
if (icons.includes('strokeLinecap="round"') && icons.includes('strokeLinejoin="round"')) ok('圆角端点')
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

