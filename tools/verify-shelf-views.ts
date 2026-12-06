/**
 * verify:shelf-views
 *
 * 书库四视图的硬门槛（规格书 5.2 / 5.3 / 5.4）：
 * - 网格键盘导航存在，方向键 + Enter 可打开；
 * - 超过 300 张进入虚拟化，且只靠 transform 定位；
 * - Cover Flow 固定只渲染 11 张；
 * - 书脊最多渲染 80 本。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { paginateShelfBooks } from '../apps/desktop/src/renderer/src/features/library/shelfPaging'

const ROOT = process.cwd()
const base = join(ROOT, 'apps/desktop/src/renderer/src/features/library')
const read = (file: string): string => readFileSync(join(base, file), 'utf8')

let failures = 0
function check(name: string, condition: boolean): void {
  if (condition) console.log(`  ✓ ${name}`)
  else {
    failures += 1
    console.error(`  ✗ ${name}`)
  }
}

const grid = read('ShelfGrid.tsx')
const virtual = read('ShelfVirtualGrid.tsx')
const coverflow = read('shelf-scene/CoverFlowCanvas.tsx')
const spine = read('ShelfSpine.tsx')
const sectionHeader = read('ShelfSectionHeader.tsx')
const list = read('ShelfList.tsx')
const workspace = read('LibraryWorkspace.tsx')
const scene = read('LibraryShelfScene.tsx')
const sectionBlock = read('ShelfSectionBlock.tsx')
const scroller = read('useShelfScroller.ts')
const views = [grid, sectionBlock, scene].join('\\n')

console.log('shelf-views: 四视图')

check('网格根节点声明键盘导航', /data-shelf-keyboard="true"/.test(grid))
check('方向键在卡片间移动', /ArrowLeft/.test(grid) && /ArrowRight/.test(grid) && /ArrowUp/.test(grid) && /ArrowDown/.test(grid))
check('回车 / 空格打开当前卡片', /event\.key === 'Enter' \|\| event\.key === ' '/.test(grid))
check('焦点样式走 FocusRing', /FocusRing/.test(grid))

check('虚拟化用 @tanstack/react-virtual', /@tanstack\/react-virtual/.test(virtual) && /useVirtualizer/.test(virtual))
check('虚拟化阈值 300', /VIRTUAL_THRESHOLD\s*=\s*300/.test(virtual) || /VIRTUAL_THRESHOLD\s*=\s*300/.test(grid))
check('虚拟行只用 transform 定位', /translateY/.test(virtual))
check('保留 content-visibility', /content-visibility|contentVisibility/.test(virtual))
check('保留固定尺寸外框', /containIntrinsicSize|contain-intrinsic-size/.test(virtual))

check('Cover Flow 几何读 core 的 layoutCoverFlow', /layoutCoverFlow\(books\.length, focusIndex, viewport\)/.test(coverflow))
check('Cover Flow 逐平面渲染可见窗口', /layout\.planes\.map/.test(coverflow))
check('Cover Flow 有键盘与滚轮入口', /ArrowLeft/.test(coverflow) && /addEventListener\('wheel'/.test(coverflow))
check('Cover Flow 按需渲染', /frameloop="demand"/.test(coverflow))

check(
  '书脊不再二次截断 80 本（页宽由分页保证，否则 100 本的页会静默少 20 本）',
  /books\.map\(/.test(spine) && !/books\.slice\(0, 80\)/.test(spine)
)
check('书脊使用 CSS 3D', /preserve-3d|rotateY|rotateX/.test(spine))

check('列表行高 56', /h-14/.test(list))
check('列头可点排序', /data-sort-key/.test(list) && /onSort/.test(list))

check('六种视图由同一工作区切换', /layout === 'list'/.test(grid) && /layout === 'spine'/.test(grid) && /shelfFormat === 'coverflow'/.test(views) && /shelfFormat === 'exploded'/.test(views) && /ShelfListHeader/.test(views))
check('Ctrl+滚轮调卡片大小', /ctrlKey \|\| event\.metaKey/.test(scroller))
check('滚动条停 800ms 后淡出', /800/.test(scroller))

const makeBooks = (sizes: number[]): Array<{ id: string; groupPath: string }> =>
  sizes.flatMap((size, group) =>
    Array.from({ length: size }, (_, index) => ({ id: `${group}-${index}`, groupPath: `g${group}` }))
  )
const pagingOptions = { groupKeyOf: (book: { groupPath: string }) => book.groupPath }

const flatFirst = paginateShelfBooks({
  books: makeBooks([45]) as never,
  page: 0,
  pageSize: 20,
  format: 'flat',
  ...pagingOptions
})
const flatLast = paginateShelfBooks({
  books: makeBooks([45]) as never,
  page: 2,
  pageSize: 20,
  format: 'flat',
  ...pagingOptions
})
check(
  '分页：平铺 45 本 / 20 一页 = 3 页，首末页本数正确',
  flatFirst.paginated &&
    flatFirst.pageCount === 3 &&
    flatFirst.books.length === 20 &&
    flatLast.books.length === 5 &&
    flatLast.pageBookCount === 5
)
const folderSmall = paginateShelfBooks({
  books: makeBooks([6, 6, 6]) as never,
  page: 0,
  pageSize: 20,
  format: 'folder',
  ...pagingOptions
})
const folderBig = paginateShelfBooks({
  books: makeBooks([45]) as never,
  page: 1,
  pageSize: 20,
  format: 'folder',
  ...pagingOptions
})
const folderBigFirst = paginateShelfBooks({
  books: makeBooks([45]) as never,
  page: 0,
  pageSize: 20,
  format: 'folder',
  ...pagingOptions
})
const folderBigLast = paginateShelfBooks({
  books: makeBooks([45]) as never,
  page: 2,
  pageSize: 20,
  format: 'folder',
  ...pagingOptions
})
check(
  '分页：目录小分组整组装页；超页大分组按页宽切开仍可翻页',
  folderSmall.pageCount === 1 &&
    folderSmall.books.length === 18 &&
    folderBig.pageCount === 3 &&
    folderBig.books.length === 20 &&
    folderBig.books[0]?.id === '0-20'
)
check(
  '分页：目录分组切片带 part / parts / count，小分组全是 1/1',
  folderSmall.groups.length === 3 &&
    folderSmall.groups.every((group) => group.part === 1 && group.parts === 1 && group.count === 6) &&
    folderBig.groups.length === 1 &&
    folderBig.groups[0]?.key === 'g0' &&
    folderBig.groups[0]?.part === 2 &&
    folderBig.groups[0]?.parts === 3 &&
    folderBig.groups[0]?.count === 45
)
check(
  '分页：超页大组首片是 1/3、末片是 3/3，切片顺序不重排',
  folderBigFirst.groups[0]?.part === 1 &&
    folderBigFirst.groups[0]?.parts === 3 &&
    folderBigFirst.books[0]?.id === '0-0' &&
    folderBigLast.groups[0]?.part === 3 &&
    folderBigLast.groups[0]?.parts === 3 &&
    folderBigLast.books[0]?.id === '0-40'
)
check(
  '分页：目录组头在 parts > 1 时渲染 n/N（首片 1/N，续片带「续」）',
  /data-part=\{part\}/.test(sectionHeader) &&
    /data-parts=\{parts\}/.test(sectionHeader) &&
    /parts > 1/.test(sectionHeader) &&
    /shelf\.group\.part-continued/.test(sectionHeader) &&
    /shelf\.group\.part/.test(sectionHeader)
)
const coverflowPaging = paginateShelfBooks({
  books: makeBooks([45]) as never,
  page: 0,
  pageSize: 20,
  format: 'coverflow',
  ...pagingOptions
})
check(
  '分页：封面流 / 爆炸不分页（仍给全量）',
  !coverflowPaging.paginated && coverflowPaging.books.length === 45 && coverflowPaging.pageCount === 1
)

if (failures > 0) {
  console.error(`\nshelf-views: ${failures} 项失败`)
  process.exit(1)
}
console.log('\nshelf-views: 全部通过')

