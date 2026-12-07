/**
 * PDF 导航的验收 —— node 直跑，不开 Electron。
 *
 * 覆盖：
 *   A  页书签的纯数据规则（规范形 / 去重 / 排序 / 切换 / 上限）
 *   B  目录树扁平化（层级缩进 / 深度上限 / 行数上限）与「当前阅读位置」那一行
 *   C  SQLite 持久层：按书存、重开读回、不被主库整体重写冲掉、删书才清
 *   D  IPC 五处同步（通道常量 / 主进程 handler / preload / 类型 / 表结构）
 *   E  静态接线：PdfReader / 侧栏 / ReaderView 真的走了上面这些
 *
 * 运行：npm run verify:pdf
 */

import {
  BOOKMARKS_PER_BOOK_MAX,
  BOOKMARK_TITLE_MAX,
  OUTLINE_MAX_ROWS,
  activeOutlineRow,
  flattenOutline,
  normalizeBookmarks,
  pageLabelOf,
  toggleBookmark,
  type BookItem,
  type OutlineNode
} from '@reader/core'
import { IPC } from '../apps/desktop/src/shared/ipc'
import { LibraryStore } from '../apps/desktop/src/main/store/libraryStore'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const REPO = path.resolve(import.meta.dirname, '..')
const read = (rel: string): string => fs.readFileSync(path.join(REPO, rel), 'utf8')

let failures = 0
let passes = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  }
}
function section(title: string): void {
  console.log(`\n── ${title} ──`)
}

// ───────────────────────────── A. 书签规则 ─────────────────────────────

section('A 页书签：规范形与切换')

const normalized = normalizeBookmarks([
  { pageIndex: 7, title: '  第七章 ', createdAt: 300 },
  { page_index: 2, created_at: 100 },
  { pageIndex: 2, title: '重复但更晚', createdAt: 500 },
  { pageIndex: -1, title: '负页', createdAt: 1 },
  { pageIndex: 1.5, title: '小数页', createdAt: 1 },
  { pageIndex: 'x', title: '字符串页', createdAt: 1 },
  null,
  'junk',
  { pageIndex: 4, title: 'x'.repeat(200), createdAt: 10 }
])
check('A1 非法条目丢弃', normalized.length === 3, JSON.stringify(normalized.map((m) => m.pageIndex)))
check('A2 两种列名都认（page_index / pageIndex）', normalized.some((m) => m.pageIndex === 2 && m.createdAt === 100))
check('A3 同页只留最早一条', normalized.find((m) => m.pageIndex === 2)?.title === '')
check('A4 按页升序', normalized.map((m) => m.pageIndex).join(',') === '2,4,7')
check('A5 标题裁到上限', (normalized.find((m) => m.pageIndex === 4)?.title.length ?? 0) === BOOKMARK_TITLE_MAX)
check('A6 标题两端空白去掉', normalized.find((m) => m.pageIndex === 7)?.title === '第七章')
check('A7 非数组输入给空表', normalizeBookmarks(null).length === 0 && normalizeBookmarks('x').length === 0)

const first = toggleBookmark([], 5, 1000, ' 第五页 ')
check('A8 空表加书签', first.added === true && first.list.length === 1 && first.list[0]?.title === '第五页')
const second = toggleBookmark(first.list, 1, 1001)
check('A9 新加的自动排进升序位置', second.added === true && second.list.map((m) => m.pageIndex).join(',') === '1,5')
const removed = toggleBookmark(second.list, 5, 1002)
check('A10 再切一次 = 移除', removed.added === false && removed.list.length === 1 && removed.list[0]?.pageIndex === 1)
check('A11 纯函数：不改入参', second.list.length === 2 && first.list.length === 1)
check('A12 负页不动作', toggleBookmark([], -3, 1).added === null)
const full = Array.from({ length: BOOKMARKS_PER_BOOK_MAX }, (_, i) => ({ pageIndex: i, title: '', createdAt: i }))
const overflow = toggleBookmark(full, 9999, 1)
check('A13 到单本上限加不上', overflow.added === null && overflow.list.length === BOOKMARKS_PER_BOOK_MAX)
check('A14 到上限仍能移除', toggleBookmark(full, 10, 1).added === false)

// ───────────────────────────── B. 目录扁平化 ─────────────────────────────

section('B 目录：扁平化与当前位置')

const tree: OutlineNode[] = [
  { title: '封面', pageIndex: 0, children: [] },
  {
    title: '第一部分',
    pageIndex: 2,
    children: [
      { title: '第一章', pageIndex: 3, children: [{ title: '1.1', pageIndex: 3 }, { title: '1.2', pageIndex: 5 }] },
      { title: '外链', pageIndex: null }
    ]
  },
  { title: '附录', pageIndex: 9 }
]
const rows = flattenOutline(tree)
check('B1 行数 = 树里全部节点', rows.length === 7, String(rows.length))
check('B2 深度按层级递增', rows.map((r) => r.depth).join(',') === '0,0,1,2,2,1,0')
check('B3 id 连续稳定', rows.every((r, i) => r.id === i))
check('B4 只有带子项的行 hasChildren', rows.filter((r) => r.hasChildren).map((r) => r.title).join('|') === '第一部分|第一章')
check('B5 没落页的项 pageIndex 为 null', rows.find((r) => r.title === '外链')?.pageIndex === null)
check('B6 children 不是数组也不崩', flattenOutline([{ title: 'x', pageIndex: 0, children: 'bad' as unknown as OutlineNode[] }]).length === 1)

let deep: OutlineNode = { title: 'leaf', pageIndex: 1 }
for (let i = 0; i < 40; i += 1) deep = { title: `l${i}`, pageIndex: i, children: [deep] }
const deepRows = flattenOutline([deep])
check('B7 超过深度上限的子项不再展开', deepRows.length === 13, String(deepRows.length))

const wide: OutlineNode[] = Array.from({ length: OUTLINE_MAX_ROWS + 50 }, (_, i) => ({ title: `r${i}`, pageIndex: i }))
check('B8 行数封顶', flattenOutline(wide).length === OUTLINE_MAX_ROWS)
check('B9 超长标题裁短', flattenOutline([{ title: 'y'.repeat(300), pageIndex: 0 }])[0]?.title.length === 240)
check('B10 缺标题不崩', flattenOutline([{ title: undefined as unknown as string, pageIndex: 0 }])[0]?.title === '')

check('B11 当前页在第一条之前 → 无高亮', activeOutlineRow(rows, -1) === -1 && activeOutlineRow([{ id: 0, depth: 0, title: 'a', pageIndex: 4, hasChildren: false }], 3) === -1)
check('B11b 当前页落在封面之后 → 封面那一行', activeOutlineRow(rows, 1) === 0)
check('B12 同一页有多行时取最后一行（最深的那条）', activeOutlineRow(rows, 3) === rows[3]?.id)
check('B13 当前页落在两章之间 → 前一章', activeOutlineRow(rows, 6) === rows[4]?.id)
check('B14 跳过没落页的行', activeOutlineRow([{ id: 0, depth: 0, title: 'a', pageIndex: null, hasChildren: false }, { id: 1, depth: 0, title: 'b', pageIndex: 4, hasChildren: false }], 2) === -1)
check('B15 全部在当前页之后 → 无高亮', activeOutlineRow(rows, -1) === -1)

const labels = ['封面', 'i', 'ii', '1', '2', '3', '4', '5', '6', '7', '8', '9']
check('B16 有页标签用页标签', pageLabelOf(labels, 4) === '2')
check('B17 没有页标签回落到索引 + 1', pageLabelOf(null, 4) === '5')
check('B18 页标签里有空串也回落', pageLabelOf(['', ''], 0) === '1')

// ───────────────────────────── C. SQLite 持久层 ─────────────────────────────

section('C 持久层：按书存、重开读回、不被整体重写冲掉')

const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-pdf-'))
const SRC = 'src-pdf'

function makeBook(id: string): BookItem {
  return {
    id,
    sourceId: SRC,
    uri: `lp://local/${id}`,
    relPath: `${id}.pdf`,
    title: id,
    format: 'pdf',
    kind: 'comic',
    confidence: 1,
    needsConfirm: false,
    evidence: [],
    overridden: false,
    sizeBytes: 0,
    mtime: 0,
    groupPath: '',
    tags: [],
    tagIds: [],
    author: null,
    series: null,
    seriesIndex: null,
    pageCount: 12,
    coverPath: null,
    addedAt: 0,
    progress: null
  }
}

const store = new LibraryStore(path.join(TEMP, 'data'))
store.addSource({ id: SRC, kind: 'local', label: '源', uri: '/tmp/lp/pdf', createdAt: Date.now() })
store.upsertBooks([makeBook('doc-a'), makeBook('doc-b')])

check('C1 没加过书签 = 空表', store.listBookmarks('doc-a').length === 0)
check('C2 不存在的书：读给空、写给 null', store.listBookmarks('ghost').length === 0 && store.toggleBookmark('ghost', 1) === null)
const added = store.toggleBookmark('doc-a', 9, '结语')
check('C3 加书签返回 added=true', added?.added === true && added.list.length === 1 && added.list[0]?.title === '结语')
store.toggleBookmark('doc-a', 2)
store.toggleBookmark('doc-a', 5)
check('C4 列表按页升序', store.listBookmarks('doc-a').map((m) => m.pageIndex).join(',') === '2,5,9')
check('C5 另一本书互不影响', store.listBookmarks('doc-b').length === 0)
check('C6 再切 = 移除', store.toggleBookmark('doc-a', 5)?.added === false && store.listBookmarks('doc-a').length === 2)

// 整体重写主库（收藏是一次普通写库）之后，书签必须还在
store.setFavorite('doc-a', true)
store.flush()
store.close()

const reopened = new LibraryStore(path.join(TEMP, 'data'))
check('C7 重开：书签读回', reopened.listBookmarks('doc-a').map((m) => m.pageIndex).join(',') === '2,9')
check('C8 重开：整体重写主库没把书签冲掉', reopened.getBook('doc-a')?.favorite === true && reopened.listBookmarks('doc-a').length === 2)

// 改源（地址变了、扫完书会回来）不能清书签
reopened.updateSource(SRC, { uri: '/tmp/lp/pdf-moved', label: '源' })
check('C9 改源期间书暂不在库：列表为空（不是报错）', reopened.listBookmarks('doc-a').length === 0)
reopened.upsertBooks([makeBook('doc-a'), makeBook('doc-b')])
check('C9b 重扫后书回来：书签原样还在', reopened.listBookmarks('doc-a').map((m) => m.pageIndex).join(',') === '2,9')
reopened.removeBooks(['doc-b'])
check('C10 删书清掉它的书签', reopened.listBookmarks('doc-b').length === 0)
check('C11 删别的书不影响留下的', reopened.listBookmarks('doc-a').length === 2)
reopened.removeSource(SRC)
check('C12 移除源：书没了，书签也清', reopened.listBookmarks('doc-a').length === 0)
reopened.close()

// ───────────────────────────── D. IPC 五处同步 ─────────────────────────────

section('D IPC：通道 / handler / preload / 类型 / 表')

const ipcSrc = read('apps/desktop/src/shared/ipc.ts')
const readingSrc = read('apps/desktop/src/main/ipc/reading.ts')
const preloadSrc = read('apps/desktop/src/preload/index.ts')
const sqliteSrc = read('apps/desktop/src/main/store/sqliteStore.ts')

check('D1 通道常量', ipcSrc.includes("bookmarksList: 'bookmarks:list'") && ipcSrc.includes("bookmarksToggle: 'bookmarks:toggle'"))
check('D2 主进程 handler 都注册', readingSrc.includes('handle(IPC.bookmarksList') && readingSrc.includes('handle(IPC.bookmarksToggle'))
check('D3 handler 校验书存在与页码非负', /handle\(IPC\.bookmarksToggle[\s\S]{0,400}pageIndex < 0[\s\S]{0,120}页码无效/.test(readingSrc))
check('D4 preload 走同一组常量', preloadSrc.includes('ipcRenderer.invoke(IPC.bookmarksList') && preloadSrc.includes('ipcRenderer.invoke(IPC.bookmarksToggle'))
check('D5 ReaderApi 类型声明', /bookmarks: \{[\s\S]{0,300}?list\(bookId: string\): Promise<PageBookmark\[\]>[\s\S]{0,300}?toggle\(bookId: string, pageIndex: number, title\?: string\): Promise<BookmarkToggle>\s*\}/.test(ipcSrc))
check('D6 表结构', sqliteSrc.includes('CREATE TABLE IF NOT EXISTS page_bookmarks') && sqliteSrc.includes('PRIMARY KEY (book_id, page_index)'))
const writeLibraryBody = sqliteSrc.slice(sqliteSrc.indexOf('writeLibrary('), sqliteSrc.indexOf('writeProgress('))
check('D7 整体重写主库不碰 page_bookmarks', !writeLibraryBody.includes('DELETE FROM page_bookmarks'))

// ───────────────────────────── E. 静态接线 ─────────────────────────────

section('E 静态接线：ReaderView / PdfReader / 侧栏')

const readerView = [
  read('apps/desktop/src/renderer/src/reader/ReaderView.tsx'),
  read('apps/desktop/src/renderer/src/features/reader-shell/ReaderShell.tsx')
].join('\n')
const pdfReader = read('apps/desktop/src/renderer/src/reader/PdfReader.tsx')
const pdfPageView = read('apps/desktop/src/renderer/src/reader/pdf/PdfPageView.tsx')
const panel = read('apps/desktop/src/renderer/src/reader/pdf/PdfSidePanel.tsx')
const thumb = read('apps/desktop/src/renderer/src/reader/pdf/PdfThumbnail.tsx')
const outlineResolver = read('apps/desktop/src/renderer/src/reader/pdf/pdfOutline.ts')
const hookSrc = read('apps/desktop/src/renderer/src/reader/pdf/usePageBookmarks.ts')

check('E1 PdfReader 解析目录与页标签', pdfReader.includes('resolvePdfOutline(') && pdfReader.includes('resolvePdfLabels('))
check('E2 侧栏浮在正文之上，不进滚动容器', pdfReader.includes('<ReaderPanelHost') && pdfReader.includes('data-lp-pdf-panel'))
check('E3 目录解析：命名目标 + 显式目标 + 悬空引用兜底', outlineResolver.includes('doc.getDestination(') && outlineResolver.includes('doc.getPageIndex('))
check('E4 缩略图全局限并发（3）', thumb.includes('MAX_CONCURRENT_RENDERS = 3') && thumb.includes('acquireRenderSlot()'))
check('E5 缩略图网格虚拟化 + 多列', panel.includes('lanes: columns') && panel.includes('useVirtualizer<HTMLDivElement, HTMLDivElement>('))
check('E6 侧栏三个页签', panel.includes("'outline'") && panel.includes("'grid'") && panel.includes("'bookmarks'"))
check('E7 侧栏用 core 的扁平化与页标签', panel.includes('flattenOutline(') && panel.includes('pageLabelOf('))
check('E8 钩子：乐观更新 + 失败回滚', hookSrc.includes('setList(previous)') && hookSrc.includes('window.reader.bookmarks.toggle('))
check('E9 顶栏三个页签按钮', ['outline', 'grid', 'bookmarks'].every((k) => readerView.includes(`'pdf-panel-toggle-${k}'`)))
check('E10 书签页签提供「当前页书签」按钮', panel.includes('data-testid="pdf-bookmark-current"'))
check('E11 B 键加 / 移书签', readerView.includes("event.key === 'b' || event.key === 'B'"))
const escapeBranch = readerView.slice(readerView.indexOf("if (event.key === 'Escape')"), readerView.indexOf("if (event.target instanceof HTMLInputElement) return"))
check('E12 Esc 先收 PDF 侧栏，再退全屏，最后才退阅读器', escapeBranch.indexOf('pdfPanelRef.current !== null') > -1 && escapeBranch.indexOf('pdfPanelRef.current !== null') < escapeBranch.indexOf('fullScreenRef.current') && escapeBranch.indexOf('fullScreenRef.current') < escapeBranch.indexOf('exit()'))
check('E13 点正文中间只收面板不顺手翻页', readerView.includes('pdfPanelRef.current !== null') && readerView.includes('setPdfPanel(null)'))
check('E14 书签状态只有一份（顶栏与侧栏共用）', readerView.includes('usePageBookmarks(book.id, isPdf)') && readerView.includes('bookmarks={pageBookmarks.list}'))
check('E15 复合 verify 纳入 verify:pdf', read('package.json').includes('npm run verify:pdf'))
check(
  'E16 宽高比按帧合并 + 页面 memo + 标注按页分组',
  pdfReader.includes('requestAnimationFrame(flushAspects)') &&
    pdfPageView.includes('export const PdfPageView = memo(') &&
    pdfReader.includes('annotationsByPage') &&
    pdfReader.includes('marksByPage')
)

// ═══════════════════════════════════════════════════════════════════════

fs.rmSync(TEMP, { recursive: true, force: true })
console.log(`\n═══ 结果：${passes} 通过 / ${failures} 失败 ═══`)
if (failures > 0) process.exit(1)
console.log('全部通过')
