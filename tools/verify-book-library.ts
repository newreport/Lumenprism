/**
 * B9 书库与检索的独立复核。
 *
 * 覆盖四块最容易「看起来对、实际不一致」的行为：
 *  1. core 的评分 / 书评 / 阅读状态 / 检索片段归一化；
 *  2. SQLite 书库的归档、评分书评、阅读状态、标签批量与合并、手动排序；
 *  3. 自动合集的 author / reading / rating 规则；
 *  4. 全库检索的命中、单本上限、归档跳过、索引复用与取消。
 *
 * 全部在系统临时目录里跑，不碰真实书库。
 */

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  inferredReadingStatus,
  normalizeRating,
  normalizeReadingStatus,
  normalizeReview,
  searchSnippet,
  type BookItem
} from '@reader/core'
import { LibraryStore } from '../apps/desktop/src/main/store/libraryStore'
import { GlobalSearchService } from '../apps/desktop/src/main/library/globalSearch'
import type { NovelService } from '../apps/desktop/src/main/library/novelService'

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-b9-'))

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
  if (!ok) process.exitCode = 1
}

function makeBook(partial: Partial<BookItem> & { id: string; title: string }): BookItem {
  return {
    sourceId: 'src-b9',
    uri: `lp://local/${partial.id}`,
    relPath: `${partial.id}.epub`,
    format: 'epub',
    kind: 'novel',
    confidence: 1,
    needsConfirm: false,
    evidence: [],
    overridden: false,
    autoKind: 'novel',
    sizeBytes: 100,
    mtime: 1,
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
  } satisfies BookItem
}

// ── 1. core 归一化 ────────────────────────────────────────────────────────
check('rating 1–5 取整', normalizeRating(3.4) === 3 && normalizeRating(5) === 5)
check('rating 越界 / 非数字为 null', normalizeRating(0) === null && normalizeRating(6) === null && normalizeRating('x') === null)
check('review 去空白并压成 null', normalizeReview('  \n\t ') === null)
check('review 合并空白', normalizeReview('第一行\r\n第二   行') === '第一行\n第二 行')
check('review 截断 2000 字', (normalizeReview('字'.repeat(2500)) ?? '').length === 2000)
check(
  'readingStatus 只接受四个值',
  normalizeReadingStatus('paused') === 'paused' && normalizeReadingStatus('done') === null
)
check(
  'inferredReadingStatus 不猜 finished',
  inferredReadingStatus({ progress: { permille: 1000, pageIndex: 999 } }) === 'reading'
)
check(
  'inferredReadingStatus 尊重手填状态',
  inferredReadingStatus({ readingStatus: 'finished', progress: { permille: 1000, pageIndex: 999 } }) === 'finished'
)
const snippet = searchSnippet('0123456789 目标词 abcdefghij', 11, 3, 4)
check(
  'searchSnippet 高亮落在命中词上',
  snippet.snippet.slice(snippet.highlightStart, snippet.highlightEnd) === '目标词',
  `${snippet.snippet} @${snippet.highlightStart}-${snippet.highlightEnd}`
)

// ── 2. LibraryStore ──────────────────────────────────────────────────────
const store = new LibraryStore(path.join(ROOT, 'data'))
store.upsertBooks([
  makeBook({
    id: 'a',
    title: '甲',
    author: '作者一',
    sizeBytes: 300,
    progress: { permille: 500, pageIndex: 10, charOffset: 0, updatedAt: 1000 }
  }),
  makeBook({ id: 'b', title: '乙', author: '作者一', sizeBytes: 100 }),
  makeBook({
    id: 'c',
    title: '丙',
    author: '作者二',
    sizeBytes: 200,
    progress: { permille: 1000, pageIndex: 20, charOffset: 0, updatedAt: 2000 }
  })
])

const rated = store.updateMeta('a', { rating: 5, review: '  很好  ', readingStatus: 'finished' })
check(
  'updateMeta 写入评分 / 书评 / 阅读状态',
  rated?.rating === 5 && rated.review === '很好' && rated.readingStatus === 'finished',
  JSON.stringify({ rating: rated?.rating, review: rated?.review, status: rated?.readingStatus })
)
const cleared = store.updateMeta('a', { readingStatus: null })
check('updateMeta null 恢复按进度推断', cleared?.readingStatus === undefined)

store.setArchived('b', true)
check('setArchived 隐藏单本', store.listBooks().find((book) => book.id === 'b')?.archived === true)
store.setArchivedMany(['b', 'c'], false)
check(
  'setArchivedMany 批量恢复',
  store.listBooks().every((book) => book.archived !== true)
)

const top = store.createTag('题材', null)
const sub = store.createTag('子类', top?.id ?? null)
const other = store.createTag('其他', null)
if (top === null || sub === null || other === null) throw new Error('标签创建失败')
store.setTagOnBooks(['a', 'b'], top.id, true)
store.setTagOnBooks(['a'], sub.id, true)
check(
  'setTagOnBooks 批量加标签',
  (store.listBooks().find((book) => book.id === 'a')?.tagIds ?? []).includes(top.id) &&
    (store.listBooks().find((book) => book.id === 'b')?.tagIds ?? []).includes(top.id)
)
store.setTagOnBooks(['b'], top.id, false)
check(
  'setTagOnBooks 批量减标签',
  !(store.listBooks().find((book) => book.id === 'b')?.tagIds ?? []).includes(top.id)
)
const merged = store.mergeTags(top.id, other.id)
check(
  'mergeTags 书与子标签都改挂目标',
  merged.books >= 1 &&
    store.listTags().every((tag) => tag.id !== top.id) &&
    (store.listBooks().find((book) => book.id === 'a')?.tagIds ?? []).includes(other.id), 
  JSON.stringify(merged)
)

const reordered = store.reorderBooks(['c', 'a', 'b'])
check(
  'reorderBooks 写 0..n-1',
  reordered.map((book) => `${book.id}:${book.manualOrder}`).join(',') === 'c:0,a:1,b:2',
  reordered.map((book) => `${book.id}:${book.manualOrder}`).join(',')
)

const byAuthor = store.createCollection('作者合集', [], { kind: 'author', value: '作者一' })
const byReading = store.createCollection('在读合集', [], { kind: 'reading', value: 'reading' })
const byRating = store.createCollection('五星合集', [], { kind: 'rating', value: 5 })
check('自动合集 author', byAuthor?.bookIds.join(',') === 'a,b', byAuthor?.bookIds.join(','))
check(
  '自动合集 reading 用进度推断',
  byReading?.bookIds.join(',') === 'a,c',
  byReading?.bookIds.join(',')
)
check('自动合集 rating >=', byRating?.bookIds.join(',') === 'a', byRating?.bookIds.join(','))

// 同步载荷：B9 五个字段必须跟着书状态一起走，且旧载荷缺字段时不炸。
const exported = store.exportBookStates('device-a')
const exportedA = exported.find((state) => state.title === '甲')
check(
  'exportBookStates 带上评分 / 书评 / 手动顺序',
  exportedA?.rating === 5 && exportedA.review === '很好' && exportedA.manualOrder === 1,
  JSON.stringify(exportedA && { rating: exportedA.rating, review: exportedA.review, manualOrder: exportedA.manualOrder })
)
const syncBooks = [
  makeBook({ id: 'a', title: '甲', author: '作者一' }),
  makeBook({ id: 'b', title: '乙', author: '作者一' }),
  makeBook({ id: 'c', title: '丙', author: '作者二' })
]
const syncStore = new LibraryStore(path.join(ROOT, 'data-sync'))
syncStore.upsertBooks(syncBooks)
syncStore.applySyncPayload({
  format: 'lumenprism-sync',
  version: 2,
  schema: 9,
  generatedAt: Date.now(),
  device: { id: 'device-a', name: 'qa', platform: 'windows' },
  books: exported,
  progress: [],
  bookmarks: [],
  annotations: [],
  tombstones: [],
  sessions: [],
  settings: []
})
const syncedA = syncStore.listBooks().find((book) => book.title === '甲')
check(
  'applySyncPayload 恢复评分 / 书评 / 手动顺序',
  syncedA?.rating === 5 && syncedA.review === '很好' && syncedA.manualOrder === 1,
  JSON.stringify(syncedA && { rating: syncedA.rating, review: syncedA.review, manualOrder: syncedA.manualOrder })
)
const legacy = syncStore.applySyncPayload({
  format: 'lumenprism-sync',
  version: 2,
  schema: 9,
  generatedAt: Date.now(),
  device: { id: 'device-old', name: 'old', platform: 'ios' },
  books: [{ key: exportedA?.key ?? '', title: '旧载荷', updatedAt: Date.now(), deviceId: 'device-old' }],
  progress: [],
  bookmarks: [],
  annotations: [],
  tombstones: [],
  sessions: [],
  settings: []
})
check('旧版载荷缺 B9 字段不报错', legacy.booksChanged === 1, JSON.stringify(legacy))
syncStore.close()

store.close()

// ── 3. 全库检索 ──────────────────────────────────────────────────────────
const chapters = [
  { index: 0, id: 'ch0', title: '第一章', text: '开头 alpha 中间 alpha 结尾' },
  { index: 1, id: 'ch1', title: '第二章', text: '这里也有 ALPHA' }
]
let builds = 0
const novelStub = {
  chapterTexts: async () => {
    builds += 1
    return { chapters, truncated: false }
  }
} as unknown as NovelService
const searchBooks = [
  makeBook({ id: 's1', title: '可搜索', sizeBytes: 10, mtime: 1 }),
  makeBook({ id: 's2', title: '已归档', sizeBytes: 10, mtime: 1, archived: true })
]
const storeStub = {
  listBooks: () => searchBooks,
  getSource: () => null
} as unknown as LibraryStore
const search = new GlobalSearchService({
  store: storeStub,
  novel: novelStub,
  getProvider: () => {
    throw new Error('novel 不应取 provider')
  },
  cacheDir: path.join(ROOT, 'cache'),
  rulesSignature: () => 'v1'
})
const result = await search.search('alpha')
check(
  '全库检索命中并跳过归档',
  result.hits.length === 3 && result.booksScanned === 1 && result.booksTotal === 1,
  JSON.stringify({ hits: result.hits.length, scanned: result.booksScanned, total: result.booksTotal })
)
check(
  '全库检索保留章节信息与高亮',
  result.hits.every((hit) => hit.chapterTitle.length > 0 && hit.snippet.length > 0)
)
await new Promise<void>((resolve) => setTimeout(resolve, 120))
await search.search('alpha')
check('第二次检索复用索引', builds === 1, `builds=${builds}`)
const upper = await search.search('ALPHA')
check(
  '大小写查询命中同一批偏移',
  upper.hits.length === result.hits.length &&
    upper.hits.every((hit, index) => hit.offset === result.hits[index]?.offset),
  JSON.stringify(upper.hits.map((hit) => hit.offset))
)

const controller = new AbortController()
controller.abort()
const cancelled = await search.search('alpha', { signal: controller.signal })
check('检索可取消', cancelled.cancelled && cancelled.hits.length === 0)

const store2 = { listBooks: () => [searchBooks[0]!], getSource: () => null } as unknown as LibraryStore
const limited = new GlobalSearchService({
  store: store2,
  novel: {
    chapterTexts: async () => ({
      chapters: [{ index: 0, id: 'x', title: '大量命中', text: 'x '.repeat(50) }],
      truncated: false
    })
  } as unknown as NovelService,
  getProvider: () => {
    throw new Error('novel 不应取 provider')
  },
  cacheDir: path.join(ROOT, 'cache2'),
  rulesSignature: () => 'v1'
})
const limitResult = await limited.search('x', { limit: 3 })
check('检索总命中受 limit 限制', limitResult.hits.length === 3 && limitResult.truncated)
const perBookResult = await limited.search('x', { limit: 300 })
check('检索单词上限 12 条', perBookResult.hits.length === 12, `hits=${perBookResult.hits.length}`)

// 索引写入是 fire-and-forget；先等它落完再删临时目录，否则会打一条无害但吓人的 ENOENT。
await new Promise<void>((resolve) => setTimeout(resolve, 150))
fs.rmSync(ROOT, { recursive: true, force: true })
