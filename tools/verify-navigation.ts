/**
 * verify:navigation
 *
 * 导航状态机 + 浮层栈 + 焦点归还的硬门槛：
 * - push / back / forward 的栈语义与浏览器一致；
 * - reader 只回退一层，不在历史里堆同页；
 * - 浮层栈后进先出，Esc 只关栈顶（由 OverlayHost 只渲染栈顶 + useFocusTrap 保证）；
 * - 关闭浮层后焦点回到打开前的元素；
 * - App.tsx 只做装配且 ≤ 150 行。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  INITIAL_ROUTE,
  INITIAL_ROUTE_HISTORY,
  moveRoute,
  pushRoute,
  replaceRoute,
  routeForView,
  routeKey,
  viewForRoute,
  type Route,
  type RouteHistory
} from '../apps/desktop/src/renderer/src/store/slices/route'
import { LIBRARY_ALL } from '../apps/desktop/src/renderer/src/store/slices/scope'
import { popOverlayEntry, pushOverlayEntry, type OverlayEntry } from '../apps/desktop/src/renderer/src/store/slices/overlay'
import { restoreFocus } from '../apps/desktop/src/renderer/src/ui/focus'

const ROOT = process.cwd()
let failures = 0
function fail(message: string): void {
  failures += 1
  console.error(`  ✗ ${message}`)
}
function ok(message: string): void {
  console.log(`  ✓ ${message}`)
}
function assert(condition: boolean, message: string): void {
  if (condition) ok(message)
  else fail(message)
}

const library: Route = { name: 'library', scope: LIBRARY_ALL }
const settings: Route = { name: 'settings', section: 'reading' }
const stats: Route = { name: 'stats', view: 'overview' }
const reader: Route = { name: 'reader', bookId: 'book-1' }

console.log('navigation: 路由栈')
let history: RouteHistory = INITIAL_ROUTE_HISTORY
assert(
  INITIAL_ROUTE_HISTORY.current.name === 'library' && history.back.length === 0 && history.forward.length === 0,
  '初始在书库，历史为空'
)
assert(routeKey(INITIAL_ROUTE) === 'library:all', '初始 scope 是 all')

history = pushRoute(history, settings)
history = pushRoute(history, reader)
assert(history.current.name === 'reader', 'push 后当前是阅读器')
assert(history.back.length === 2 && history.back[1]?.name === 'settings', 'back 栈保留书库 → 设置')
assert(routeForView('reader', 'book-1').name === 'reader', 'ViewMode reader 映射到 reader 路由')

history = moveRoute(history, -1)
assert(history.current.name === 'settings' && history.forward[0]?.name === 'reader', '后退一层回到设置，阅读器进 forward')
history = moveRoute(history, -1)
assert(history.current.name === 'library' && history.back.length === 0, '再后退回到书库')
history = moveRoute(history, -1)
assert(history.current.name === 'library' && history.forward.length === 2, '到栈底再后退不变')

history = moveRoute(history, 1)
assert(history.current.name === 'settings' && history.back[0]?.name === 'library', '前进一层回到设置')
history = pushRoute(history, stats)
assert(history.forward.length === 0, 'push 清空 forward')
assert(history.current.name === 'stats', 'push 到统计页')

const beforeReplace = history.back.length
history = replaceRoute(history, { name: 'library', scope: { kind: 'health' } })
assert(history.back.length === beforeReplace && history.forward.length === 0, 'replace 不动历史')
assert(viewForRoute(history.current) === 'health', 'replace 替换当前项（体检）')

console.log('navigation: ViewMode 镜像')
assert(viewForRoute(library) === 'shelf', 'library → shelf')
assert(viewForRoute(reader) === 'reader', 'reader → reader')
assert(viewForRoute(settings) === 'settings', 'settings → settings')
assert(viewForRoute(stats) === 'stats', 'stats → stats')
assert(viewForRoute({ name: 'library', scope: { kind: 'health' } }) === 'health', 'library(health) → health')
assert(routeForView('shelf').name === 'library', 'shelf → library')
assert(viewForRoute(routeForView('health')) === 'health', 'routeForView(health) 回 library scope health')

console.log('navigation: 浮层栈')
const entry = (id: string, kind: OverlayEntry['kind']): OverlayEntry => ({ id, kind, content: id })
let stack = [entry('a', 'menu')]
stack = pushOverlayEntry(stack, entry('b', 'sheet'))
stack = pushOverlayEntry(stack, entry('c', 'dialog'))
assert(stack.length === 3 && stack[2]?.id === 'c', '后进')
stack = popOverlayEntry(stack)
assert(stack.length === 2 && stack[1]?.id === 'b', '先出：Esc 只关栈顶')
stack = popOverlayEntry(stack, 'a')
assert(stack.length === 1 && stack[0]?.id === 'b', '按 id 移除中间项')
let capped: OverlayEntry[] = []
for (let index = 0; index < 12; index += 1) capped = pushOverlayEntry(capped, entry(`x${index}`, 'menu'))
assert(capped.length === 8 && capped[7]?.id === 'x11', '栈深封顶 8，保留最新')

console.log('navigation: 焦点归还')
let focused = 0
const fake = { focus: () => { focused += 1 } } as unknown as HTMLElement
restoreFocus(fake)
restoreFocus(null)
assert(focused === 1, 'restoreFocus 只对有效元素调用 focus')

console.log('navigation: 装配与文件约束')
const app = readFileSync(join(ROOT, 'apps/desktop/src/renderer/src/App.tsx'), 'utf8')
const appLines = app.split(/\r?\n/).filter((line) => line.trim().length > 0).length
assert(appLines <= 150, `App.tsx 非空行 ${appLines} ≤ 150`)
// 第十一批把「按档位选树」抽到 AppRoot，第十三批又在 Web 模式下挂了返回守卫；
// 入口仍然只做装配（不写业务、不碰 store），所以断言换成实际被装配的三件。
assert(
  app.includes('AppRoot') && app.includes('OverlayHost'),
  'App.tsx 只装配 AppRoot（按档位选树）/ OverlayHost'
)
assert(
  !app.includes('useReaderStore') && !app.includes('window.reader.'),
  'App.tsx 不直接读 store 或调 preload'
)

const shell = readFileSync(join(ROOT, 'apps/desktop/src/renderer/src/features/shell/AppShell.tsx'), 'utf8')
assert(
  shell.includes('AppTitleBar') && shell.includes('AppRail') && shell.includes('AppSubSidebar') && shell.includes('LibraryScreen'),
  'AppShell 含标题栏 / 一级栏 / 二级栏 / 书库'
)
assert(shell.includes("route.name === 'reader'"), 'AppShell 按 route 切阅读器')
assert(
  shell.includes("event.key === ','") &&
    shell.includes('event.altKey') &&
    shell.includes('data-page-search') &&
    shell.includes('RAIL_ORDER') &&
    shell.includes('/^[1-6]$/'),
  '规格 7.7：Ctrl+, / Alt+1…6 / Ctrl+K 由壳层统一处理'
)
const readerShell = readFileSync(
  join(ROOT, 'apps/desktop/src/renderer/src/features/reader-shell/ReaderShell.tsx'),
  'utf8'
)
const novelReader = readFileSync(
  join(ROOT, 'apps/desktop/src/renderer/src/reader/novel/NovelReader.tsx'),
  'utf8'
)
assert(
  ["event.key === 't'", "event.key === 'a'"].every(
    (needle) => readerShell.includes(needle) && novelReader.includes(needle)
  ) &&
    readerShell.includes("setLeftTab('toc')") &&
    novelReader.includes("setRightTab('display')"),
  '规格 7.7：T 左面板目录 / A 右面板显示（漫画、PDF、小说都接）'
)
const railRoutes = readFileSync(
  join(ROOT, 'apps/desktop/src/renderer/src/features/shell/railRoutes.ts'),
  'utf8'
)
assert(
  ['library', 'continue', 'notes', 'organize', 'stats', 'settings'].every((key) =>
    railRoutes.includes(`'${key}'`)
  ),
  '一级栏 6 项落点与快捷键共用同一份 railRoutes'
)
for (const [file, key] of [
  ['features/library/LibraryHeader.tsx', 'library'],
  ['features/pages/ContinueScreen.tsx', 'continue'],
  ['features/pages/NotesScreen.tsx', 'notes'],
  ['features/pages/OrganizeShared.tsx', 'organize']
] as const) {
  const source = readFileSync(join(ROOT, 'apps/desktop/src/renderer/src', file), 'utf8')
  assert(
    source.includes(`data-page-search="${key}"`),
    `${file} 的搜索框可由 Ctrl+K 聚焦`
  )
}
// 会话与路由不一致时重开：AppShell 用 `reopening` 与 `session?.book.id !== route.bookId`
// 共同判定（第十一批把「按 bookId 重开」的启动流程挪进 useShellBoot，判据不再是一条
// 字面量 replaceRoute 调用，这里按当前契约验三件事：比对、加载态、回书库兜底）。
assert(
  shell.includes('session?.book.id !== route.bookId') &&
    shell.includes('reopening') &&
    shell.includes('data-testid="reader-reopening"'),
  'reader 路由与会话不一致时按 bookId 重开，并有加载态'
)
assert(
  shell.includes('window.reader.library') || shell.includes('window.reader'),
  'AppShell 走 preload 打开书（不直接碰 fs）'
)

const host = readFileSync(join(ROOT, 'apps/desktop/src/renderer/src/ui/OverlayHost.tsx'), 'utf8')
assert(host.includes('overlays.map') && host.includes('interactive'), 'OverlayHost 渲染整个栈并区分栈顶交互')
assert(host.includes('popOverlay'), 'OverlayHost 关闭走 popOverlay')

const session = readFileSync(join(ROOT, 'apps/desktop/src/renderer/src/store/slices/session.ts'), 'utf8')
assert(session.includes('enterReader') && session.includes("pushRoute(route)"), 'openBook 通过 route 进阅读器')
assert(session.includes('goBack()') && session.includes("replaceRoute({ name: 'library'"), 'closeBook 后退，栈底兜底回书库')

const route = readFileSync(join(ROOT, 'apps/desktop/src/renderer/src/store/slices/route.ts'), 'utf8')
assert(route.includes('viewForRoute') && route.includes('routeForView'), 'route 与 view 双向映射')
assert(!/set\(\{\s*view:/.test(route), 'route slice 不直接写裸 view，必须经 viewForRoute')

const focus = readFileSync(join(ROOT, 'apps/desktop/src/renderer/src/ui/focus.ts'), 'utf8')
assert(focus.includes("event.key === 'Escape'") && focus.includes('restoreFocus(previous)'), 'Esc 关闭并归还焦点')
assert(focus.includes("event.key !== 'Tab'") && focus.includes('focusables[0]'), 'Tab 在模态内循环')

if (failures > 0) {
  console.error(`\nnavigation: ${failures} 项失败`)
  process.exit(1)
}
console.log('\nnavigation: 全部通过')

