/**
 * verify:motion
 *
 * 动效系统（规格书 12.2 / 12.3）的硬门槛：
 * - 业务层没有令牌以外的时长 / 曲线字面量；
 * - 减弱动效有生效路径（<= 120ms 淡入淡出）；
 * - 离开书库前把滚动位置、搜索词、类型写进 store；
 * - AppShell 不再用 hidden 保留书库 DOM。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { MOTION_DURATION, prefersReducedMotion } from '../apps/desktop/src/renderer/src/lib/motion'

const ROOT = process.cwd()
const src = join(ROOT, 'apps/desktop/src/renderer/src')

let failures = 0
function check(name: string, condition: boolean): void {
  if (condition) console.log(`  ✓ ${name}`)
  else {
    failures += 1
    console.error(`  ✗ ${name}`)
  }
}

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (full.endsWith('.tsx') || full.endsWith('.ts')) out.push(full)
  }
  return out
}

console.log('motion: 令牌与连续性')

const durations = Object.values(MOTION_DURATION)
check('所有时长令牌在 0–0.5s', durations.every((value) => value > 0 && value <= 0.5))
check('减弱动效查询走 prefers-reduced-motion', String(prefersReducedMotion).includes('matchMedia'))
const motionModule = readFileSync(join(src, 'lib/motion/index.ts'), 'utf8')
check('减弱动效退成 100ms 淡入淡出', /duration:\s*0\.1/.test(motionModule) && /prefersReducedMotion\(\)/.test(motionModule))

const owned = ['features/library', 'features/reader-shell', 'features/shell'].flatMap((dir) => walk(join(src, dir)))
const offenders: string[] = []
for (const file of owned) {
  const text = readFileSync(file, 'utf8')
  if (/cubic-bezier\(/.test(text)) offenders.push(`${file}: cubic-bezier`)
  if (/transition=\{\{[^}]*duration:\s*0?\.\d/.test(text)) offenders.push(`${file}: 内联时长`)
  if (/transition-duration:\s*\d+ms/.test(text)) offenders.push(`${file}: 内联毫秒`)
}
check('业务组件没有曲线 / 时长字面量', offenders.length === 0)
for (const item of offenders) console.error(`    ${item}`)

const workspace = readFileSync(join(src, 'features/library/LibraryWorkspace.tsx'), 'utf8')
const scene = readFileSync(join(src, 'features/library/LibraryShelfScene.tsx'), 'utf8')
const scroller = readFileSync(join(src, 'features/library/useShelfScroller.ts'), 'utf8')
check('滚动位置在离开前写入 store', /setShelfScrollTop/.test(scroller) && /onScroll=\{onScroll\}/.test(scene))
check('搜索词存 store 并恢复', /state\.shelfQuery/.test(workspace) && /setShelfQuery/.test(workspace))
check('类型筛选存 store 并恢复', /state\.shelfKind/.test(workspace) && /setShelfKind/.test(workspace))

const appShell = readFileSync(join(src, 'features/shell/AppShell.tsx'), 'utf8')
check('AppShell 不再 hidden 保留书库', !/route\.name === 'library' \? 'h-full' : 'hidden'/.test(appShell) && !/className="hidden"[^>]*>\s*<LibraryScreen/.test(appShell))
check('设置页从右推入且书架左让压暗', /x: '100%'/.test(appShell) && /x: '-30%'/.test(appShell) && /opacity: route\.name === 'settings' \? 0\.28 : 0/.test(appShell) && !/brightness\(/.test(appShell))
check('AppShell 动效统一取 lib/motion', /motionTransition\('nav'\)/.test(appShell))

if (failures > 0) {
  console.error(`\nmotion: ${failures} 项失败`)
  process.exit(1)
}
console.log('\nmotion: 全部通过')

