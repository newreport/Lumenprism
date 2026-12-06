/**
 * verify:shelf —— 书架新能力的内核断言（对标 HomuraReader 的差距项）。
 *
 * 覆盖：
 *   1. 收藏：单本 / 批量 / 幂等 / **重扫后保住** / 落盘再读回
 *   2. 嵌套合集：建子合集 / 父不存在拒绝 / 成环拒绝 / 深度上限 / 删父提升子 / 落盘再读回
 *   3. 自定义封面标记：设置 / 恢复 / 重扫后保住
 *   4. 格式筛选：matchesFormatFilter 的分类口径（mobi 含 azw3）
 *   5. IPC 白名单：settings 与 library 的新通道都注册了
 *
 * 纯 node（esbuild 打包后运行），不启动 Electron，只用系统临时目录。
 */

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { BookItem } from '@reader/core'
import { LibraryStore } from '../apps/desktop/src/main/store/libraryStore'
import { AppSqlite, openSqliteDatabase } from '../apps/desktop/src/main/store/sqliteStore'
import { sanitizeSettings } from '../apps/desktop/src/main/store/settingsStore'
import {
  matchesFormatFilter,
  SHELF_FORMAT_FILTERS
} from '../apps/desktop/src/renderer/src/store/slices/organization'
import { readIpcSource } from './lib/sourceText'

const REPO = process.cwd()
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-shelf-'))

let passes = 0
let failures = 0
function check(name: string, ok: boolean, detail?: unknown): void {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}` + (detail !== undefined ? ` :: ${JSON.stringify(detail)}` : ''))
    return
  }
  failures += 1
  console.log(`FAIL ${name}` + (detail !== undefined ? ` :: ${JSON.stringify(detail)}` : ''))
}

const SRC = 'src-shelf'
const store = new LibraryStore(path.join(TEMP, 'data'))

/* ───────────────────────── P3：shelfFormat 迁移口径（D1） ───────────────────────── */
//
// 从 P3 起 coverflow 是**新格式**，显式值必须原样留下；旧 directoryLayout 的
// coverflow 是另一个键，仍按老口径迁 spine。这两条不能混。

check(
  'P3 显式 coverflow 不再迁 spine',
  sanitizeSettings({ shelfFormat: 'coverflow' }).shelfFormat === 'coverflow'
)
check(
  'P3 显式 exploded 原样保留',
  sanitizeSettings({ shelfFormat: 'exploded' }).shelfFormat === 'exploded'
)
check(
  'P3 旧 directoryLayout=coverflow 仍迁 spine',
  sanitizeSettings({ directoryLayout: 'coverflow' }).shelfFormat === 'spine'
)
check(
  'P3 显式 coverflow 优先于旧键',
  sanitizeSettings({ shelfFormat: 'coverflow', directoryLayout: 'coverflow' }).shelfFormat === 'coverflow'
)
check(
  'P3 非法 shelfFormat 回退旧键 / 默认',
  sanitizeSettings({ shelfFormat: 'diagonal', directoryLayout: 'list' }).shelfFormat === 'list'
)

function makeBook(id: string, partial: Partial<BookItem> = {}): BookItem {
  return {
    id,
    sourceId: SRC,
    uri: `lp://local/${id}`,
    relPath: id,
    title: id,
    format: 'cbz',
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
    pageCount: null,
    coverPath: null,
    addedAt: 0,
    progress: null,
    ...partial
  }
}

store.addSource({ id: SRC, kind: 'local', label: '源', uri: '/tmp/lp/shelf', createdAt: Date.now() })
store.upsertBooks([
  makeBook('c1'),
  makeBook('c2'),
  makeBook('c3'),
  makeBook('m1', { format: 'mobi', kind: 'novel' }),
  makeBook('a1', { format: 'azw3', kind: 'novel' }),
  makeBook('t1', { format: 'txt', kind: 'novel' })
])

// ═══════════════════════════════════════════════════════════════════════
// 1. 收藏
// ═══════════════════════════════════════════════════════════════════════

const fav1 = store.setFavorite('c1', true)
check('收藏后 favorite=true', fav1?.favorite === true)
check('未收藏的书 favorite 不是 true', store.getBook('c2')?.favorite !== true)
const again = store.setFavorite('c1', true)
check('重复收藏幂等（返回仍是 true）', again?.favorite === true)

const batch = store.setFavorites(['c2', 'c3', 'c1', 'c2'], true)
check('批量收藏：已是目标状态的 c1 被跳过，c2 去重', batch.map((b) => b.id).sort().join(',') === 'c2,c3', batch.map((b) => b.id))

// ★ 关键：重扫（扫描器给出的 BookItem 不带 favorite）不得把收藏冲掉
store.upsertBooks([makeBook('c1', { mtime: 123 }), makeBook('c2', { mtime: 123 })])
check('重扫后收藏保住（c1）', store.getBook('c1')?.favorite === true)
check('重扫后收藏保住（c2）', store.getBook('c2')?.favorite === true)
check('重扫后 mtime 已更新（证明真的写进去了）', store.getBook('c1')?.mtime === 123)

const unfav = store.setFavorite('c1', false)
check('取消收藏', unfav?.favorite === false && store.getBook('c1')?.favorite === false)

// ═══════════════════════════════════════════════════════════════════════
// 2. 嵌套合集
// ═══════════════════════════════════════════════════════════════════════

const top = store.createCollection('顶层', ['c1'])
check('建顶级合集', top !== null && top.parentId === null)
const child = top === null ? null : store.createCollection('子合集', ['c2'], null, null, top.id)
check('建子合集挂到父级', child !== null && child.parentId === top?.id)
const grand = child === null ? null : store.createCollection('孙合集', [], null, null, child.id)
check('建孙合集', grand !== null && grand.parentId === child?.id)
const great = grand === null ? null : store.createCollection('曾孙', [], null, null, grand.id)
check('第 4 层（上限）可建', great !== null)
const fifth = great === null ? null : store.createCollection('第 5 层', [], null, null, great.id)
check('第 5 层被拒（深度上限 4）', fifth === null)
check('父合集不存在 → 拒绝', store.createCollection('孤儿', [], null, null, 'no-such-parent') === null)

if (top !== null && child !== null) {
  check('把父挂到自己的子下 → 成环拒绝', store.updateCollection(top.id, { parentId: child.id }) === null)
  check('挂到自己 → 拒绝', store.updateCollection(top.id, { parentId: top.id }) === null)
  const moved = store.updateCollection(child.id, { parentId: null })
  check('子合集提升到顶级', moved !== null && moved.parentId === null)
  const back = store.updateCollection(child.id, { parentId: top.id })
  check('再挂回去', back !== null && back.parentId === top.id)
  // 删父：子提升到父的父级（这里是顶级）
  check('删父合集成功', store.deleteCollection(top.id) === true)
  const after = store.listCollections()
  const childAfter = after.find((c) => c.id === child.id)
  check('删父后子合集被提升到顶级（没跟着消失）', childAfter !== undefined && childAfter.parentId === null, after.map((c) => `${c.name}:${c.parentId}`))
}

// ═══════════════════════════════════════════════════════════════════════
// 3. 自定义封面标记
// ═══════════════════════════════════════════════════════════════════════

const NOW = 1_700_000_000_000
store.setCoverCustom('c3', NOW)
check('设置自定义封面标记', store.getBook('c3')?.coverCustom === NOW)
store.upsertBooks([makeBook('c3', { mtime: 456 })])
check('重扫后自定义封面标记保住', store.getBook('c3')?.coverCustom === NOW)
store.setCoverCustom('c3', null)
check('恢复原封面清掉标记', (store.getBook('c3')?.coverCustom ?? null) === null)

// ═══════════════════════════════════════════════════════════════════════
// 4. 格式筛选
// ═══════════════════════════════════════════════════════════════════════

check('format=null 命中全部', SHELF_FORMAT_FILTERS.every((f) => matchesFormatFilter({ format: f.key }, null)))
check('mobi 筛选命中 mobi', matchesFormatFilter({ format: 'mobi' }, 'mobi'))
check('mobi 筛选命中 azw3', matchesFormatFilter({ format: 'azw3' }, 'mobi'))
check('mobi 筛选不命中 txt', !matchesFormatFilter({ format: 'txt' }, 'mobi'))
check('txt 筛选不命中 mobi', !matchesFormatFilter({ format: 'mobi' }, 'txt'))

// ═══════════════════════════════════════════════════════════════════════
// 5. 落盘再读回（SQLite 列迁移 + 映射）
// ═══════════════════════════════════════════════════════════════════════

store.setFavorite('c2', true)
store.setCoverCustom('c2', NOW + 1)
store.flush()
store.close()

const reopened = new LibraryStore(path.join(TEMP, 'data'))
check('重开：收藏读回', reopened.getBook('c2')?.favorite === true)
check('重开：自定义封面标记读回', reopened.getBook('c2')?.coverCustom === NOW + 1)
check('重开：未收藏仍是 false', reopened.getBook('c1')?.favorite === false)
const reopenedCols = reopened.listCollections()
const childReopened = child === null ? undefined : reopenedCols.find((c) => c.id === child.id)
check('重开：子合集 parentId 读回（删父后应为 null）', childReopened !== undefined && childReopened.parentId === null, reopenedCols.map((c) => `${c.name}:${c.parentId}`))
reopened.close()

// 老库补列：先建一个没有新列的库，再用 AppSqlite 打开触发 ensureColumn
const legacyDir = path.join(TEMP, 'legacy')
fs.mkdirSync(legacyDir, { recursive: true })
const legacyPath = path.join(legacyDir, 'lumenprism.db')
{
  const raw = openSqliteDatabase(legacyPath)
  raw.exec(`CREATE TABLE books (id TEXT PRIMARY KEY, source_id TEXT NOT NULL, uri TEXT NOT NULL, rel_path TEXT NOT NULL,
    title TEXT NOT NULL, format TEXT NOT NULL, kind TEXT NOT NULL, confidence REAL NOT NULL, needs_confirm INTEGER NOT NULL,
    evidence_json TEXT NOT NULL, overridden INTEGER NOT NULL, auto_kind TEXT, size_bytes INTEGER NOT NULL, mtime INTEGER NOT NULL,
    group_path TEXT NOT NULL, tags_json TEXT NOT NULL, tag_ids_json TEXT NOT NULL, author TEXT, series TEXT, status TEXT,
    folder_name_parsed INTEGER NOT NULL, series_index INTEGER, page_count INTEGER, cover_path TEXT, cover_aspect REAL, added_at INTEGER NOT NULL);
    CREATE TABLE collections (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, rule_json TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);`)
  raw.close()
}
{
  const app = new AppSqlite(legacyDir)
  const cols = (app.db.prepare('PRAGMA table_info(books)').all() as Array<{ name: string }>).map((c) => c.name)
  const ccols = (app.db.prepare('PRAGMA table_info(collections)').all() as Array<{ name: string }>).map((c) => c.name)
  check('老库补列：books.favorite', cols.includes('favorite'), cols)
  check('老库补列：books.cover_custom', cols.includes('cover_custom'))
  check('老库补列：collections.parent_id', ccols.includes('parent_id'))
  // 再开一次必须幂等（不抛 "duplicate column"）
  app.close()
  const again2 = new AppSqlite(legacyDir)
  const cols2 = (again2.db.prepare('PRAGMA table_info(books)').all() as Array<{ name: string }>).filter((c) => c.name === 'favorite')
  check('补列幂等（二次打开不重复加列）', cols2.length === 1, cols2.length)
  again2.close()
}

// ═══════════════════════════════════════════════════════════════════════
// 6. IPC 静态接线
// ═══════════════════════════════════════════════════════════════════════

const ipcText = readIpcSource(REPO)
check('IPC 注册收藏', ipcText.includes('IPC.librarySetFavorite') && ipcText.includes('store.setFavorite('))
check('IPC 注册批量收藏', ipcText.includes('IPC.librarySetFavorites') && ipcText.includes('store.setFavorites('))
check('IPC 注册自定义封面', ipcText.includes('IPC.coverPickCustom') && ipcText.includes('covers.setCustom('))
check('IPC 注册恢复封面', ipcText.includes('IPC.coverResetCustom') && ipcText.includes('covers.clearCustom('))
check('合集 create 透传 parentId', ipcText.includes('store.createCollection(name, bookIds, rule, description, parentId)'))
const preloadText = fs.readFileSync(path.join(REPO, 'apps/desktop/src/preload/index.ts'), 'utf8')
check('preload 暴露 setFavorite / pickCustom', preloadText.includes('IPC.librarySetFavorite') && preloadText.includes('IPC.coverPickCustom'))

// ── 渲染层接线（静态）：收藏 / 格式筛选进筛选链，封面换图走缓存穿透 ──────────
const renderer = (relPath: string): string =>
  fs.readFileSync(path.join(REPO, 'apps/desktop/src/renderer/src', relPath), 'utf8')
// App.tsx 已拆成壳层，书架主体在 features/library/LibraryWorkspace.tsx；两处一起读，断言不变。
const appText = [
  renderer('App.tsx'),
  renderer('features/library/LibraryWorkspace.tsx'),
  renderer('features/library/libraryView.ts'),
  renderer('features/library/LibraryFilterBar.tsx'),
  renderer('features/library/LibraryBulkBar.tsx')
].join('\n')
check('书架筛选链接入 onlyFavorites', appText.includes('book.favorite === true') && appText.includes('state.onlyFavorites'))
check('书架筛选链接入格式筛选', appText.includes('matchesFormatFilter(book, formatFilter)') && appText.includes('state.formatFilter'))
check('收藏 / 格式筛选时目录卡让位给书卡', /!onlyFavorites\s*&&\s*\n\s*formatFilter === null/.test(appText))
check('批量栏有收藏 / 取消收藏', appText.includes('data-testid="bulk-favorite"') && appText.includes('data-testid="bulk-unfavorite"'))
const filterText = renderer('features/library/LibraryFilterBar.tsx')
check('筛选栏格式胶囊与 SHELF_FORMAT_FILTERS 同源', filterText.includes('SHELF_FORMAT_FILTERS'))
const moreText = renderer('features/library/LibraryMoreMenu.tsx')
check('⋯ 菜单承载选择 / 重扫 / 卡片大小', moreText.includes('data-testid="more-card-size"') && moreText.includes('shelf.more.select') && moreText.includes('shelf.more.rescan'))
const subText = renderer('features/shell/sub/LibrarySub.tsx')
check(
  '二级栏收藏入口写入 books scope（v2.2 书源 › 分类）',
  subText.includes('data-sub-item={`${source.id}:${category.key}`}') &&
    subText.includes("kind: 'books'") &&
    subText.includes("{ key: 'favorites'")
)
const menuText = renderer('components/BookMenu.tsx')
check('右键菜单有收藏 / 设封面 / 恢复原封面', menuText.includes("id: favorite ? 'unfavorite' : 'favorite'") && menuText.includes("id: 'cover-pick'") && menuText.includes("id: 'cover-reset'"))
const cardText = renderer('components/BookCard.tsx')
check('卡片封面 URL 带 coverCustom 穿透参数', cardText.includes('coverSrcWithDisplay(window.reader.coverUrl(book.id), coverCustom)'))
check('卡片有收藏角标', cardText.includes('data-testid="book-favorite-mark"'))
check('自定义封面可替代抽不出的原封面', /book\.coverPath != null \|\| book\.coverCustom != null/.test(cardText))
const shelfGridText = [
  renderer('features/library/ShelfGrid.tsx'),
  renderer('features/library/shelf-scene/CoverFlowCanvas.tsx'),
  renderer('features/library/ShelfSpine.tsx')
].join('\n')
check('书架网格卡片外框启用 content-visibility', shelfGridText.includes("contentVisibility: 'auto'"))
check('书架网格卡片外框写 contain-intrinsic-size', shelfGridText.includes('containIntrinsicSize:') && shelfGridText.includes('data-lp-card-box'))
check('封面卡接收外层固定高（不再靠文字撑高）', cardText.includes('cardHeightPx') && cardText.includes('coverHeightPx') && cardText.includes("fixedBox && 'flex h-full flex-col overflow-hidden'"))
check('书脊卡保留 content-visibility + intrinsic size', shelfGridText.includes("contentVisibility: 'auto'") && shelfGridText.includes("containIntrinsicSize: `${width}px ${height}px`"))
check(
  '漫画顶栏有收藏星标',
  [renderer('features/reader-shell/ReaderTopBar.tsx'), renderer('reader/ReaderView.tsx'), renderer('features/reader-shell/ReaderShell.tsx')]
    .join('\n')
    .includes('<FavoriteButton')
)
check('小说顶栏有收藏星标', renderer('reader/novel/NovelReaderChrome.tsx').includes('<FavoriteButton'))
const collectionText = renderer('components/CollectionPanel.tsx')
check('合集面板支持挂靠上级 / 移动', collectionText.includes('createParentId') && collectionText.includes('updateCollection(collection.id, { parentId })'))

// ═══════════════════════════════════════════════════════════════════════

fs.rmSync(TEMP, { recursive: true, force: true })
console.log(`\n═══ 结果：${passes} 通过 / ${failures} 失败 ═══`)
if (failures > 0) process.exit(1)
console.log('全部通过')

