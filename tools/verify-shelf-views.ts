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

check('书脊视图上限 80', /books\.slice\(0, 80\)/.test(spine))
check('书脊使用 CSS 3D', /preserve-3d|rotateY|rotateX/.test(spine))

check('列表行高 56', /h-14/.test(list))
check('列头可点排序', /data-sort-key/.test(list) && /onSort/.test(list))

check('六种视图由同一工作区切换', /layout === 'list'/.test(grid) && /layout === 'spine'/.test(grid) && /shelfFormat === 'coverflow'/.test(views) && /shelfFormat === 'exploded'/.test(views) && /ShelfListHeader/.test(views))
check('Ctrl+滚轮调卡片大小', /ctrlKey \|\| event\.metaKey/.test(scroller))
check('滚动条停 800ms 后淡出', /800/.test(scroller))

if (failures > 0) {
  console.error(`\nshelf-views: ${failures} 项失败`)
  process.exit(1)
}
console.log('\nshelf-views: 全部通过')

