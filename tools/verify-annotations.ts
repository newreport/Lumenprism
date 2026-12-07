/**
 * 标注（v8）独立复核：锚点、切片、导出、同步合并、SQLite 落库。
 * 不依赖 UI，不碰真实书库；SQLite 部分只写系统临时目录。
 */

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  annotationLocalRanges,
  exportAnnotations,
  locateNovelOffset,
  mergeOverlappingAnnotations,
  mergeSyncPayloads,
  novelBlockSpans,
  parseSyncPayload,
  sliceTextByAnnotations,
  sortAnnotations,
  type Annotation,
  type NovelBlock,
  type SyncPayload
} from '@reader/core'
import { AppSqlite } from '../apps/desktop/src/main/store/sqliteStore'
import { LibraryStore } from '../apps/desktop/src/main/store/libraryStore'

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
  if (!ok) process.exitCode = 1
}

const blocks: NovelBlock[] = [
  { type: 'paragraph', text: 'abc' },
  { type: 'paragraph', text: 'defg' }
]
const spans = novelBlockSpans(blocks)
check('block spans', JSON.stringify(spans) === JSON.stringify([{ index: 0, start: 0, end: 3 }, { index: 1, start: 4, end: 8 }]), JSON.stringify(spans))
check('chapter text newline', blocks.map((b) => b.text).join('\n') === 'abc\ndefg')
check('locate offset 0', JSON.stringify(locateNovelOffset(blocks, 0)) === JSON.stringify({ blockIndex: 0, localOffset: 0 }))
check('locate separator to next block', JSON.stringify(locateNovelOffset(blocks, 3)) === JSON.stringify({ blockIndex: 1, localOffset: 0 }))
check('locate end', JSON.stringify(locateNovelOffset(blocks, 8)) === JSON.stringify({ blockIndex: 1, localOffset: 4 }))

const ranges = annotationLocalRanges(blocks, 1, 6)
check(
  'cross-block ranges',
  JSON.stringify(ranges) === JSON.stringify([{ blockIndex: 0, start: 1, end: 3 }, { blockIndex: 1, start: 0, end: 2 }]),
  JSON.stringify(ranges)
)

const base: Annotation = {
  id: 'a1',
  bookId: 'b1',
  bookSyncKey: 'k1',
  kind: 'highlight',
  color: 'yellow',
  pageIndex: null,
  chapterId: 'c1',
  chapterIndex: 0,
  chapterTitle: '第一章',
  startOffset: 1,
  endOffset: 6,
  quote: 'bc\nde',
  note: '',
  rects: [],
  createdAt: 100,
  updatedAt: 100,
  deletedAt: null,
  deviceId: 'd1'
}
const slices = sliceTextByAnnotations('abc', 0, [base])
check(
  'slice single block',
  JSON.stringify(slices) === JSON.stringify([{ text: 'a', annotationIds: [] }, { text: 'bc', annotationIds: ['a1'] }]),
  JSON.stringify(slices)
)
const second = { ...base, id: 'a2', startOffset: 1, endOffset: 2, updatedAt: 200 }
const merged = mergeOverlappingAnnotations([base, second])
check('overlap keeps newest only', merged.length === 1 && merged[0]?.id === 'a2', merged.map((x) => x.id).join(','))
check('sort by chapter/offset', sortAnnotations([{ ...base, id: 'late', startOffset: 7 }, base]).map((x) => x.id).join(',') === 'a1,late')
// ★ 不同书 / 不同页的同区间标注不该被当成「重叠」互相吞掉
const otherBook = { ...base, id: 'a3', bookId: 'book-2', updatedAt: 300 }
const otherPage = { ...base, id: 'a4', pageIndex: 5, updatedAt: 400 }
const crossBook = mergeOverlappingAnnotations([base, otherBook, otherPage])
check(
  '★ 判重带上 bookId / pageIndex：跨书跨页的标注都保留',
  crossBook.length === 3 && crossBook.some((x) => x.id === 'a3') && crossBook.some((x) => x.id === 'a4'),
  crossBook.map((x) => x.id).join(',')
)

const markdown = exportAnnotations([{ annotation: base, bookTitle: '测试书' }], 'markdown', { title: '标注导出' })
check('markdown title', markdown.includes('# 标注导出') && markdown.includes('## 测试书'))
check('markdown quote/note', markdown.includes('> bc') && markdown.includes('第一章'))
const csv = exportAnnotations(
  [{ annotation: { ...base, note: 'a,b\nc' }, bookTitle: '书,一' }],
  'csv'
)
check('csv escaping', csv.includes('"书,一"') && csv.includes('"a,b\nc"'), csv.split('\n')[0])
const json = JSON.parse(exportAnnotations([{ annotation: base, bookTitle: '测试书' }], 'json')) as { count: number }
check('json export count', json.count === 1, String(json.count))

function payload(
  annotations: Annotation[],
  tombstones: Array<{ entity: 'annotation'; key: string; deletedAt: number; deviceId: string }> = []
): SyncPayload {
  return {
    format: 'lumenprism-sync',
    version: 2,
    schema: 8,
    generatedAt: 1,
    device: { id: 'd1', name: 'dev', platform: 'win32' },
    books: [],
    progress: [],
    bookmarks: [],
    annotations: annotations.map((item) => ({
      id: item.id,
      key: item.bookSyncKey,
      kind: item.kind,
      color: item.color,
      pageIndex: item.pageIndex,
      chapterId: item.chapterId,
      chapterIndex: item.chapterIndex,
      chapterTitle: item.chapterTitle,
      startOffset: item.startOffset,
      endOffset: item.endOffset,
      quote: item.quote,
      note: item.note,
      rects: item.rects,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      deviceId: item.deviceId
    })),
    tombstones,
    sessions: [],
    settings: []
  }
}

const localPayload = payload([base])
const remoteNewer = payload([{ ...base, note: 'remote', updatedAt: 300, deviceId: 'd2' }])
const sync = mergeSyncPayloads(localPayload, remoteNewer)
check('sync annotation newer wins', sync.payload.annotations[0]?.note === 'remote', JSON.stringify(sync.stats))
const remoteOlder = payload([{ ...base, note: 'old', updatedAt: 50, deviceId: 'd2' }])
const sync2 = mergeSyncPayloads(localPayload, remoteOlder)
check('sync annotation older loses', sync2.payload.annotations[0]?.note === '', JSON.stringify(sync2.stats))

const tomb = payload([], [{ entity: 'annotation', key: 'a1', deletedAt: 250, deviceId: 'd2' }])
const sync3 = mergeSyncPayloads(localPayload, tomb)
check('annotation tombstone removes', sync3.payload.annotations.length === 0 && sync3.stats.annotationsRemovedByTombstone === 1, JSON.stringify(sync3.stats))

const v1 = parseSyncPayload({
  format: 'lumenprism-sync',
  version: 1,
  schema: 7,
  generatedAt: 1,
  device: { id: 'old', name: 'old', platform: 'android' },
  books: [],
  progress: [],
  bookmarks: [],
  tombstones: [],
  sessions: [],
  settings: []
})
check('v1 payload accepted without annotations', v1.version === 1 && v1.annotations.length === 0, String(v1.version))

try {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-ann-'))
  const db = new AppSqlite(root)
  db.insertAnnotation(base)
  const read = db.readAnnotations('b1')
  check('sqlite annotation roundtrip', read.length === 1 && read[0]?.quote === 'bc\nde', JSON.stringify(read[0]))
  const older = { ...base, note: 'older', updatedAt: 50, deviceId: 'd2' }
  check('sqlite ignores older', db.applyAnnotationRows([older]) === 0 && db.readAnnotation('a1')?.note === '')
  const newer = { ...base, note: 'newer', updatedAt: 400, deviceId: 'd2' }
  check('sqlite applies newer', db.applyAnnotationRows([newer]) === 1 && db.readAnnotation('a1')?.note === 'newer')
  db.purgeAnnotation('a1')
  check('sqlite purge', db.readAnnotation('a1') === null)
  db.db.close()
  fs.rmSync(root, { recursive: true, force: true })
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  console.log(`SKIP SQLite 标注（better-sqlite3 不可用：${message.slice(0, 100)}）`)
}

/* LibraryStore 是真实入口：createAnnotation 要查书、取 source.syncKey、补 deviceId，
   这些都不能只靠 AppSqlite 的裸 row roundtrip 覆盖。 */
try {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-ann-store-'))
  const store = new LibraryStore(root)
  store.addSource({
    id: 'local',
    kind: 'local',
    label: '本地',
    uri: root,
    createdAt: 1
  })
  store.upsertBooks([
    {
      id: 'book-store',
      title: '标注入口测试',
      sourceId: 'local',
      uri: `file:///${root}/book.epub`,
      relPath: 'book.epub',
      format: 'epub',
      kind: 'novel',
      confidence: 0.9,
      needsConfirm: false,
      evidence: [],
      overridden: false,
      sizeBytes: 1000,
      mtime: 0,
      groupPath: '',
      tags: [],
      tagIds: [],
      author: null,
      series: null,
      seriesIndex: null,
      pageCount: 10,
      coverPath: null,
      addedAt: 0,
      progress: null
    }
  ])
  const created = store.createAnnotation({
    bookId: 'book-store',
    kind: 'highlight',
    color: 'yellow',
    chapterId: 'c1',
    chapterIndex: 0,
    chapterTitle: '第一章',
    startOffset: 2,
    endOffset: 6,
    quote: '测试原文'
  })
  check(
    'LibraryStore createAnnotation 补齐书键与 deviceId',
    created.bookSyncKey.length === 24 && created.deviceId.startsWith('dev-') && created.id.startsWith('ann-'),
    JSON.stringify(created)
  )
  check('LibraryStore listAnnotations 读到刚写入的标注', store.listAnnotations('book-store').length === 1)
  const updated = store.updateAnnotation(created.id, { note: '入口笔记' })
  check('LibraryStore updateAnnotation 刷新时间与笔记', updated.note === '入口笔记' && updated.updatedAt > created.updatedAt)
  store.deleteAnnotation(created.id)
  check('LibraryStore deleteAnnotation 逻辑删除且写墓碑', store.listAnnotations('book-store').length === 0)
  const exported = store.exportAnnotations()
  check('LibraryStore exportAnnotations 不导已删除项', exported.length === 0)

  // 同步落库的真实入口：远端只带「书键」，本地必须换回自己的 bookId。
  const bookSyncKey = store.getBook('book-store')?.syncKey
  check('LibraryStore 扫描后书带同步键', typeof bookSyncKey === 'string' && bookSyncKey.length === 24, String(bookSyncKey))
  const makePayload = (
    annotationUpdatedAt: number,
    note: string,
    tombstones: unknown[] = [],
    includeAnnotation = true
  ): SyncPayload | null =>
    parseSyncPayload({
      format: 'lumenprism-sync',
      version: 2,
      schema: 8,
      generatedAt: 2000,
      device: { id: 'remote-device', name: 'Remote', platform: 'linux' },
      books: [],
      progress: [],
      bookmarks: [],
      annotations: includeAnnotation
        ? [
            {
              id: 'ann-remote-1',
              key: bookSyncKey,
              kind: 'highlight',
              color: 'blue',
              pageIndex: null,
              chapterId: 'c1',
              chapterIndex: 0,
              chapterTitle: '第一章',
              startOffset: 1,
              endOffset: 3,
              quote: '远端',
              note,
              rects: [],
              createdAt: 1000,
              updatedAt: annotationUpdatedAt,
              deviceId: 'remote-device'
            }
          ]
        : [],
      tombstones,
      sessions: [],
      settings: []
    })
  const firstPayload = makePayload(1000, '远端笔记')
  if (firstPayload === null) throw new Error('远端 payload 解析失败')
  const firstApply = store.applySyncPayload(firstPayload)
  const afterFirst = store.listAnnotations('book-store')
  check(
    'LibraryStore applySyncPayload 按书键映射到本地书 id',
    firstApply.annotationsChanged === 1 &&
      afterFirst.length === 1 &&
      afterFirst[0]?.id === 'ann-remote-1' &&
      afterFirst[0]?.bookId === 'book-store',
    JSON.stringify({ changed: firstApply.annotationsChanged, rows: afterFirst })
  )
  const newerPayload = makePayload(1200, '更新的远端笔记')
  if (newerPayload === null) throw new Error('远端 payload 解析失败')
  store.applySyncPayload(newerPayload)
  check('LibraryStore 同步标注按 LWW 接受新版本', store.listAnnotations('book-store')[0]?.note === '更新的远端笔记')
  const olderPayload = makePayload(900, '过期笔记')
  if (olderPayload === null) throw new Error('远端 payload 解析失败')
  const olderApply = store.applySyncPayload(olderPayload)
  check(
    'LibraryStore 同步标注拒绝旧版本',
    olderApply.annotationsChanged === 0 && store.listAnnotations('book-store')[0]?.note === '更新的远端笔记'
  )
  const tombstonePayload = makePayload(
    1200,
    '更新的远端笔记',
    [{ entity: 'annotation', key: 'ann-remote-1', deletedAt: 1300, deviceId: 'remote-device' }],
    false
  )
  if (tombstonePayload === null) throw new Error('远端 payload 解析失败')
  const tombstoneApply = store.applySyncPayload(tombstonePayload)
  check(
    'LibraryStore 同步墓碑删除本地标注',
    tombstoneApply.annotationsChanged === 1 && store.listAnnotations('book-store').length === 0
  )

  store.close()
  fs.rmSync(root, { recursive: true, force: true })
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  console.log(`FAIL LibraryStore 标注入口 :: ${message.slice(0, 200)}`)
  process.exitCode = 1
}
