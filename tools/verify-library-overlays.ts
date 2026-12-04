/**
 * verify:library-overlays —— 第 6 项静态接线。
 *
 * 只看「结构是否真的接上」，不跑 DOM：
 *  - 详情面板是右侧 360px 抽屉，不再是全屏遮罩；
 *  - 右键菜单走 `ui/ContextMenu`，并经 `registerOverlayContent` + `pushOverlay` 挂进浮层栈；
 *  - 批量条、长按 500ms、空态文案都在该在的位置；
 *  - 迁走过的组件里不再有 `fixed inset-0`。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const REPO = process.cwd()
const RENDERER = 'apps/desktop/src/renderer/src'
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
const info = read('components/BookInfoDialog.tsx')
const bulk = read('features/library/LibraryBulkBar.tsx')
const section = read('features/library/ShelfSectionBlock.tsx')
const selection = read('features/library/useLibrarySelection.ts')
const empty = read('features/library/LibraryEmptyState.tsx')
const drop = read('components/DropImportZone.tsx')

check('详情面板从右侧滑出 360px', info.includes('w-[360px]') && info.includes('right-0'))
check('详情面板不再全屏遮罩', !info.includes('fixed inset-0'))
check('右键菜单走 ui/ContextMenu', bookMenu.includes("from '@/ui/ContextMenu'") && bookMenu.includes('<ContextMenu'))
check('右键菜单不再自带全屏层', !bookMenu.includes('fixed inset-0'))
check('浮层栈注册表有内容渲染入口', host.includes('registerOverlayContent'))
check('书库把菜单注册进浮层栈', overlays.includes('registerOverlayContent(BOOK_MENU_CONTENT') && overlays.includes('pushOverlay({'))
check('菜单内容 id 固定可断言', overlays.includes("BOOK_MENU_CONTENT = 'book-menu'"))
check('批量条是底部浮出的厚材质条', bulk.includes('rounded-panel') && bulk.includes('bottom-6'))
check('批量条有收藏 / 取消收藏', bulk.includes('data-testid="bulk-favorite"') && bulk.includes('data-testid="bulk-unfavorite"'))
check('长按 500ms 进入多选', section.includes('}, 500)') && selection.includes('enterSelectMode'))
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

check('OverlayHost 存在', existsSync(join(REPO, RENDERER, 'ui/OverlayHost.tsx')))

if (failures > 0) {
  console.error(`\nlibrary-overlays: ${failures} 项失败`)
  process.exit(1)
}
console.log('\nlibrary-overlays: 全部通过')


