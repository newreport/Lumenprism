/**
 * verify:library-overlays —— 第 6 项静态接线。
 *
 * 只看「结构是否真的接上」，不跑 DOM：
 *  - 详情面板是右侧 360px 抽屉，不再是全屏遮罩；
 *  - 右键菜单走 `ui/ContextMenu`（受控开合），**浮层栈的契约**仍然成立：
 *    同一时刻只有一个菜单、Esc 关栈顶、关闭后焦点归还；
 *  - 批量条、长按 500ms、空态文案都在该在的位置；
 *  - 迁走过的组件里不再有 `fixed inset-0`。
 *
 * ── 为什么断言从「注册进浮层栈」改成了「受控 ContextMenu」──────────────
 * 旧实现把 `BOOK_MENU_CONTENT` 注册进 `registerOverlayContent`，菜单条目和
 * React 节点一起塞进全局 store。现在的实现（`components/BookMenu.tsx` +
 * `ui/ContextMenu`）反过来：**store 只存可序列化的数据**（kind/anchor/items），
 * 菜单组件由 `LibraryOverlays` 按单一 `menu` 状态挂载，开合与坐标从外面传进来。
 *
 * 契约本身没有丢，只是分散到了三处，所以断言必须逐条钉住这三处：
 *   ① 唯一性：书库用**一个** `menu` 状态渲染 `<BookMenu>`（不是每张卡各挂一个），
 *      且 Menu 把 `menuId` 写成 `data-lp-menu`，端到端据此断言「DOM 里只有一个」；
 *   ② Esc：Menu 用 `useDismissable` 收 Esc（点外关闭同一套），不做全局 keydown；
 *   ③ 焦点归还：Menu 卸载时 `restoreFocus(returnFocus)`，`returnFocus` 由浮层栈
 *      或 ContextMenu 在打开那一刻记下。
 * 这三条任何一条断掉，断言都会红 —— 不是恒真式。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const REPO = process.cwd()
const RENDERER = 'apps/desktop/src/renderer/src'
const RENDERER_ROOT = join(REPO, RENDERER)
const read = (rel: string): string => readFileSync(join(REPO, RENDERER, rel), 'utf8')

let failures = 0
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) console.log(`PASS ${name}`)
  else {
    failures += 1
    console.error(`FAIL ${name}${detail ? ` :: ${detail}` : ''}`)
  }
}

const bookMenu = read('components/BookMenu.tsx')
const overlays = read('features/library/LibraryOverlays.tsx')
const host = read('ui/OverlayHost.tsx')
const menu = read('ui/Menu.tsx')
const contextMenu = read('ui/ContextMenu.tsx')
const focus = read('ui/focus.ts')
const info = read('components/BookInfoDialog.tsx')
const bulk = read('features/library/LibraryBulkBar.tsx')
const section = read('features/library/ShelfSectionBlock.tsx')
const selection = read('features/library/useLibrarySelection.ts')
const empty = read('features/library/LibraryEmptyState.tsx')
const drop = read('components/DropImportZone.tsx')
const responsive = read('../../shared/responsive.ts')

check('详情面板从右侧滑出 360px', info.includes('w-[360px]') && info.includes('right-0'))
check('详情面板不再全屏遮罩', !info.includes('fixed inset-0'))
check('右键菜单走 ui/ContextMenu', bookMenu.includes("from '@/ui/ContextMenu'") && bookMenu.includes('<ContextMenu'))
check('右键菜单不再自带全屏层', !bookMenu.includes('fixed inset-0'))
check('浮层栈注册表有内容渲染入口', host.includes('registerOverlayContent'))

/*
 * ── 契约 ①：同一时刻只有一个书菜单 ─────────────────────────────────────
 * 书库用一个 `menu` 状态决定挂不挂菜单（`{menu ? (<BookMenu`），
 * 而不是每张卡各自持有开合 —— 后者能同时弹出多个。
 */
check(
  '书库用单一 menu 状态挂 BookMenu（不会同时弹多个菜单）',
  overlays.includes('{menu ? (') && overlays.includes('<BookMenu'),
  'LibraryOverlays 里应看到 `{menu ? ( <BookMenu ...` 这一段'
)
check(
  'BookMenu 受控：open / anchor / onClose 由外部传入',
  /<ContextMenu[\s\S]*?\bopen\b[\s\S]*?anchor=\{anchor\}[\s\S]*?onClose=\{onClose\}/.test(bookMenu),
  'ContextMenu 的三个受控 prop 必须一起出现，缺一个就退回自管开合'
)
/*
 * ── 契约 ②：可直接断言的 DOM 钩子 ──────────────────────────────────────
 * `menuId="book"` 必须真的落到 DOM 属性 `data-lp-menu` 上，
 * 否则「DOM 里只有一个 [data-lp-menu]」这条端到端断言无从写起。
 */
check(
  '菜单内容 id 固定可断言（menuId="book" → data-lp-menu）',
  bookMenu.includes('menuId="book"') && menu.includes('data-lp-menu={menuId}')
)
/*
 * ── 契约 ③：Esc 关栈顶 + 关闭后焦点归还 ────────────────────────────────
 * 菜单是非模态浮层：Esc / 点外都由 `useDismissable` 接管（只关自己这一层）；
 * 焦点在打开时记下、卸载时还回去 —— 两条都在 `ui/Menu.tsx` 里接线。
 */
check(
  'Esc 关闭当前菜单层（useDismissable 接管，不做全局 keydown）',
  menu.includes('useDismissable({') && focus.includes("if (event.key !== 'Escape') return")
)
check(
  '关闭后焦点归还（restoreFocus(returnFocus)）',
  menu.includes('returnFocus') && menu.includes('restoreFocus(returnFocus)') && focus.includes('export function restoreFocus')
)
// 浮层栈里的菜单同样只让栈顶可交互：Esc 只会关最上面一层。
check(
  '栈内菜单只有栈顶可交互（Esc 逐层退出）',
  host.includes('index === overlays.length - 1') && host.includes('interactive={interactive}')
)
check('批量条是底部浮出的厚材质条', bulk.includes('rounded-panel') && bulk.includes('bottom-6'))
check('批量条有收藏 / 取消收藏', bulk.includes('data-testid="bulk-favorite"') && bulk.includes('data-testid="bulk-unfavorite"'))
check(
  '长按 500ms 进入多选',
  section.includes('LONG_PRESS_MS') && selection.includes('enterSelectMode') && responsive.includes('LONG_PRESS_MS = 500')
)
check('空态走 5.9 词条', empty.includes("t('shelf.empty."))
check('拖入蒙版不再用 fixed inset-0', !drop.includes('fixed inset-0'))
check('浮层栈渲染整栈', host.includes('overlays.map'))

// 迁移过的组件清单：这些文件不应再有全屏遮罩
const migrated = [
  'components/BookMenu.tsx',
  'components/BookInfoDialog.tsx',
  'components/DropImportZone.tsx',
  'features/library/LibraryBulkBar.tsx'
]
for (const file of migrated) {
  check(`已迁组件无 fixed inset-0：${file}`, !read(file).includes('fixed inset-0'))
}

const moreMenu = read('features/library/LibraryMoreMenu.tsx')
const librarySub = read('features/shell/sub/LibrarySub.tsx')
// 第十三批之前「书库体检」已从侧栏与 ⋯ 菜单一起搬到「整理」页的整宽卡片
// （`data-testid="mobile-organize-card-health"`），对话框仍是同一份 LibraryHealthDialog。
const organizeEntry = read('features/mobile/pages/MobileWorkbenchPage.tsx')
check(
  '⋯ 菜单不再重复「书库体检」，体检入口改在整理页且对话框仍在',
  !moreMenu.includes("t('health.title')") &&
    organizeEntry.includes('mobile-organize-card-health') &&
    existsSync(join(RENDERER_ROOT, 'components/LibraryHealthDialog.tsx'))
)

check('OverlayHost 存在', existsSync(join(REPO, RENDERER, 'ui/OverlayHost.tsx')))

/*
 * ── 契约 ④：store 不存 DOM、不存函数 ──────────────────────────────────
 * 文件头写着「纯数据、可快照」，之前却把 HTMLElement 与 toast 回调塞进状态：
 *  - 未 pop 的 entry 会拽住已卸载 DOM；
 *  - undo 闭包随提示条一直挂在 store 里；
 *  - 快照 / 序列化会直接抛错。
 */
{
  const overlaySlice = read('store/slices/overlay.ts')
  const toastSlice = read('store/slices/toast.ts')
  const toastUi = read('ui/Toast.tsx')
  const registry = read('lib/toastActions.ts')

  check(
    '★ overlay store 不再持有 DOM（无 HTMLElement / document.activeElement）',
    !overlaySlice.includes('HTMLElement') && !overlaySlice.includes('document.activeElement'),
    'store/slices/overlay.ts 里仍出现 DOM 引用'
  )
  check(
    '★ 焦点回归改由 OverlayHost 在渲染层捕获（OverlayFocusReturn）',
    host.includes('OverlayFocusReturn') && host.includes('preventScroll: true'),
    'OverlayHost 缺少焦点回归包装'
  )
  check(
    '★ toast 动作在 store 里只存 actionId（不存 onAction 函数）',
    overlaySlice.includes('actionId: registerToastAction') && !/onAction\s*:/.test(overlaySlice),
    'overlay store 仍把回调写进状态'
  )
  check(
    '★ toast 动作注册表独立于 store，执行后释放',
    registry.includes('export function registerToastAction') &&
      registry.includes('export function runToastAction') &&
      registry.includes('ACTIONS.delete(id)'),
    'lib/toastActions.ts 缺少注册 / 释放实现'
  )
  check(
    '★ 渲染层点按走注册表（runToastAction），不直接调 onAction',
    toastUi.includes('runToastAction(') && !toastUi.includes('action.onAction()'),
    'ui/Toast.tsx 仍在直接执行回调'
  )
  check(
    '★ 旧 pushToast 入口仍兼容（菜单项 onSelect 转注册）',
    toastSlice.includes('pushOverlayToast') && toastSlice.includes('onSelect'),
    'store/slices/toast.ts 兼容层被删'
  )
}

if (failures > 0) {
  console.error(`\nlibrary-overlays: ${failures} 项失败`)
  process.exit(1)
}
console.log('\nlibrary-overlays: 全部通过')


