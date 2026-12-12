/**
 * 增量写（dirty-set + 单事务只写脏行）一致性验证。
 *
 * 运行方式（先确保 Node ABI 的 better-sqlite3 已下载）：
 *   npm run sqlite:node
 *   npx esbuild tools/verify-incremental-write.ts --bundle --platform=node \
 *     --format=esm --outfile=.tmp/verify-incremental-write.mjs \
 *     --external:electron --external:better-sqlite3
 *   node .tmp/verify-incremental-write.mjs
 *
 * 只写系统临时目录，不碰真实书库 / data/。逐条打印 PASS/FAIL，
 * 最后汇总；有任一 FAIL 时 exit 1。
 *
 * 覆盖：
 *  1. 单本收藏 / 归档 / 标签：只有目标书行（标签还含 book_meta）变化；
 *  2. 删书：books/progress/overrides/book_meta/collection_books/
 *     page_bookmarks/comic_page_sizes/annotations 全部清理，无孤儿；
 *  3. 扫描新增 10 + 删除 2：增量库与同一份内存状态走全量 writeLibrary
 *     的参考库逐表行集合一致；
 *  4. 标签合并 / 合集成员重排 / 手动排序 / rekeyBook 后表内容正确；
 *  5. 事务中途抛错（触发器注入）整体回滚，不留下半写，且脏集合保留可重试；
 *  6. 不 flush 直接关闭（模拟异常退出）后重开，仍是上一次已提交状态；
 *  7. 脏集合为空时 flushDirty 零 SQL 变更（totalChanges 不变）；
 *  8. 连续 3 批扫描 upsert 后总量正确、无重复 id。
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { BookItem } from '@reader/core'
import { LibraryStore } from '../apps/desktop/src/main/store/libraryStore'
import { AppSqlite, type LibraryState } from '../apps/desktop/src/main/store/sqliteStore'

/* ── 最小断言框架 ─────────────────────────────────────────────────────── */

let passed = 0
let failed = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passed += 1
    console.log(`PASS ${name}`)
  } else {
    failed += 1
    console.log(`FAIL ${name}${detail ? ` :: ${detail}` : ''}`)
  }
}

/* ── 测试夹具 ────────────────────────────────────────────────────────── */

const TABLES = [
  'sources',
  'books',
  'progress',
  'overrides',
  'book_meta',
  'tags',
  'collections',
  'collection_books',
] as const

type Row = Record<string, unknown>

function makeBook(index: number, patch: Partial<BookItem> = {}): BookItem {
  return {
    id: `b${index}`,
    sourceId: 'src1',
    uri: `file:///D:/library/b${index}.cbz`,
    relPath: `b${index}.cbz`,
    title: `书 ${index}`,
    format: 'cbz',
    kind: 'comic',
    confidence: 0.9,
    needsConfirm: false,
    evidence: [],
    overridden: false,
    sizeBytes: 1024 + index,
    mtime: 1_700_000_000_000 + index,
    groupPath: '',
    tags: [],
    tagIds: [],
    author: null,
    series: null,
    status: null,
    folderNameParsed: false,
    seriesIndex: null,
    pageCount: 10,
    coverPath: null,
    addedAt: 1_700_000_000_000 + index,
    progress: null,
    ...patch,
  }
}

interface Env {
  dir: string
  store: LibraryStore
  db: AppSqlite
}

function makeEnv(): Env {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-incr-'))
  const store = new LibraryStore(dir)
  const db = (store as unknown as { db: AppSqlite }).db
  return { dir, store, db }
}

function seed(store: LibraryStore, count: number): void {
  store.addSource({
    id: 'src1',
    kind: 'local',
    label: 'books',
    uri: 'file:///D:/library',
    createdAt: 1,
  })
  store.upsertBooks(Array.from({ length: count }, (_, i) => makeBook(i)))
  store.flush()
}

/** 直接调增量落盘，并清掉防抖定时器，避免测试结束后定时器再写。 */
function flushDirtyNow(env: Env): void {
  const internals = env.store as unknown as { saveTimer: NodeJS.Timeout | null }
  if (internals.saveTimer !== null) {
    clearTimeout(internals.saveTimer)
    internals.saveTimer = null
  }
  env.store.flushDirty()
}

function allRows(db: AppSqlite, table: string): Row[] {
  return (db.db.prepare(`SELECT * FROM ${table}`).all() as Row[]).map((row) => ({ ...row }))
}

function dumpTable(db: AppSqlite, table: string): string {
  const rows = allRows(db, table)
  rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  return JSON.stringify(rows)
}

function dumpAll(db: AppSqlite): Record<string, string> {
  const out: Record<string, string> = {}
  for (const table of TABLES) out[table] = dumpTable(db, table)
  return out
}

function bookMap(db: AppSqlite): Map<string, Row> {
  const map = new Map<string, Row>()
  for (const row of allRows(db, 'books')) map.set(String(row.id), row)
  return map
}

function changedBookIds(before: Map<string, Row>, after: Map<string, Row>): string[] {
  const ids = new Set([...before.keys(), ...after.keys()])
  const changed: string[] = []
  for (const id of ids) {
    if (JSON.stringify(before.get(id)) !== JSON.stringify(after.get(id))) changed.push(id)
  }
  return changed.sort()
}

/** better-sqlite3 累计变更行数（类型声明里可能未暴露，运行时存在）。 */
function totalChanges(db: AppSqlite): number {
  return (db.db as unknown as { totalChanges: number }).totalChanges
}

function countWhere(db: AppSqlite, table: string, column: string, value: string): number {
  const row = db.db
    .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`)
    .get(value) as { n: number }
  return row.n
}

/* ── 1. 单本改动只写目标行 ───────────────────────────────────────────── */

function scenarioSingleRowChange(): void {
  // 收藏
  {
    const env = makeEnv()
    seed(env.store, 5)
    const before = bookMap(env.db)
    const otherBefore = dumpAll(env.db)
    env.store.setFavorite('b1', true)
    flushDirtyNow(env)
    const after = bookMap(env.db)
    const changed = changedBookIds(before, after)
    check('收藏：只有目标书行变化', changed.length === 1 && changed[0] === 'b1', changed.join(','))
    const b1 = after.get('b1')
    check(
      '收藏：favorite=1 且 user_updated_at 单调增加',
      b1?.favorite === 1 &&
        Number(b1.user_updated_at) > Number(before.get('b1')?.user_updated_at),
      JSON.stringify(b1)
    )
    let othersUnchanged = true
    for (const table of TABLES) {
      if (table === 'books') continue
      if (dumpTable(env.db, table) !== otherBefore[table]) othersUnchanged = false
    }
    check('收藏：其余表（进度/meta/标签/合集/源）零变化', othersUnchanged)
    env.store.close()
  }

  // 归档
  {
    const env = makeEnv()
    seed(env.store, 5)
    const before = bookMap(env.db)
    env.store.setArchived('b2', true)
    flushDirtyNow(env)
    const after = bookMap(env.db)
    const changed = changedBookIds(before, after)
    check('归档：只有目标书行变化', changed.length === 1 && changed[0] === 'b2', changed.join(','))
    check('归档：archived=1', after.get('b2')?.archived === 1)
    env.store.close()
  }

  // 标签：books 目标行 + book_meta 目标行
  {
    const env = makeEnv()
    seed(env.store, 5)
    const tag = env.store.createTag('热血', null)
    if (tag === null) throw new Error('建标签失败')
    env.store.flush()
    const booksBefore = bookMap(env.db)
    const metaBefore = dumpTable(env.db, 'book_meta')
    const tagsBefore = dumpTable(env.db, 'tags')
    env.store.setTagOnBooks(['b1'], tag.id, true)
    flushDirtyNow(env)
    const booksAfter = bookMap(env.db)
    const changed = changedBookIds(booksBefore, booksAfter)
    check('加标签：books 只有目标行变化', changed.length === 1 && changed[0] === 'b1', changed.join(','))
    check(
      '加标签：book_meta 只有 b1 一行变化',
      dumpTable(env.db, 'book_meta') !== metaBefore &&
        countWhere(env.db, 'book_meta', 'book_id', 'b1') === 1 &&
        allRows(env.db, 'book_meta').every((r) => r.book_id === 'b1')
    )
    check('加标签：tags 表本身不变（只引用已有标签）', dumpTable(env.db, 'tags') === tagsBefore)
    env.store.close()
  }
}

/* ── 2. 删书级联清理，无孤儿 ──────────────────────────────────────────── */

function scenarioDeleteCascade(): void {
  const env = makeEnv()
  seed(env.store, 3)
  const { store, db } = env

  // 进度走 store（更新内存），否则随后的全量 flush 会按 book.progress=null 删掉它
  store.saveProgress('b1', { permille: 500, pageIndex: 2, charOffset: 0 })
  // 书签 / 页尺寸（writeLibrary 不碰这两张表，可直接写）
  db.writeBookmarks('b1', [{ pageIndex: 0, title: 'p', createdAt: 1 }])
  db.writePageSizes('b1', 'rev1', [{ pageIndex: 0, width: 100, height: 200 }])
  // 标注（走 store，内部立即写 annotations）
  store.createAnnotation({ bookId: 'b1', kind: 'page-note', pageIndex: 0, note: 'n', color: 'yellow' })
  // 合集成员 + 改判 + 标签
  const collection = store.createCollection('C1', ['b1', 'b2'])
  store.setKind('b1', 'novel')
  const tag = store.createTag('T', null)
  if (tag === null) throw new Error('建标签失败')
  store.setTagOnBooks(['b1'], tag.id, true)
  store.flush()

  check('删前：b1 各 sidecar 都有行',
    countWhere(db, 'progress', 'book_id', 'b1') === 1 &&
    countWhere(db, 'page_bookmarks', 'book_id', 'b1') === 1 &&
    countWhere(db, 'comic_page_sizes', 'book_id', 'b1') === 1 &&
    countWhere(db, 'annotations', 'book_id', 'b1') === 1 &&
    countWhere(db, 'overrides', 'book_id', 'b1') === 1 &&
    countWhere(db, 'book_meta', 'book_id', 'b1') === 1 &&
    countWhere(db, 'collection_books', 'book_id', 'b1') === 1
  )

  store.removeBooks(['b1'])
  flushDirtyNow(env)

  check('删书：books 行消失', countWhere(db, 'books', 'id', 'b1') === 0)
  check('删书：progress 清理', countWhere(db, 'progress', 'book_id', 'b1') === 0)
  check('删书：overrides 清理', countWhere(db, 'overrides', 'book_id', 'b1') === 0)
  check('删书：book_meta 清理', countWhere(db, 'book_meta', 'book_id', 'b1') === 0)
  check('删书：page_bookmarks 清理', countWhere(db, 'page_bookmarks', 'book_id', 'b1') === 0)
  check('删书：comic_page_sizes 清理', countWhere(db, 'comic_page_sizes', 'book_id', 'b1') === 0)
  check('删书：annotations 硬删（与既有 removeBooks 语义一致）',
    countWhere(db, 'annotations', 'book_id', 'b1') === 0)
  check('删书：collection_books 成员清理',
    countWhere(db, 'collection_books', 'book_id', 'b1') === 0)

  // 合集 C1 仍在，且只剩 b2（成员整组重写）
  const c1Members = allRows(db, 'collection_books')
    .filter((r) => r.collection_id === collection?.id)
    .map((r) => r.book_id)
  check('删书：合集其余成员保留且顺序正确',
    c1Members.length === 1 && c1Members[0] === 'b2', JSON.stringify(c1Members))

  // 其它书不受影响（seed 3 本为 b0/b1/b2）
  check('删书：b0/b2 仍在',
    countWhere(db, 'books', 'id', 'b0') === 1 && countWhere(db, 'books', 'id', 'b2') === 1)

  // 全局无孤儿 collection_books
  const bookIds = new Set(allRows(db, 'books').map((r) => String(r.id)))
  const orphanMembers = allRows(db, 'collection_books').filter((r) => !bookIds.has(String(r.book_id)))
  check('删书：collection_books 无指向已删书的孤儿行', orphanMembers.length === 0)

  env.store.close()
}

/* ── 3. 扫描新增 + 删除：增量 vs 全量参考库逐表一致 ───────────────────── */

function scenarioScanAddDeleteEquivalence(): void {
  const env = makeEnv()
  seed(env.store, 12)
  const { store, db } = env

  // 给 b0 一点进度 / 标签 / 合集，让删除路径覆盖更多表
  store.saveProgress('b0', { permille: 100, pageIndex: 0, charOffset: 0 })
  const tag = store.createTag('T', null)
  if (tag === null) throw new Error('建标签失败')
  store.setTagOnBooks(['b0', 'b2'], tag.id, true)
  store.createCollection('C', ['b0', 'b2', 'b3'])
  store.flush()

  // 模拟扫描：新增 10 本；同时删掉 2 本（扫描批次 + 消失清理的最终状态）
  store.upsertBooks(Array.from({ length: 10 }, (_, k) => makeBook(100 + k)))
  store.removeBooks(['b0', 'b1'])
  flushDirtyNow(env)

  const finalState = (store as unknown as { state: LibraryState }).state

  // 参考库：同一份内存状态走全量 writeLibrary
  const refDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-incr-ref-'))
  const ref = new AppSqlite(refDir)
  ref.writeLibrary(finalState, 9)

  let allEqual = true
  const diffs: string[] = []
  for (const table of TABLES) {
    const a = dumpTable(db, table)
    const b = dumpTable(ref, table)
    if (a !== b) {
      allEqual = false
      diffs.push(table)
    }
  }
  check('扫描增删：增量库与全量 writeLibrary 逐表行集合一致', allEqual, `差异表：${diffs.join(',')}`)

  // 行数硬断言
  check('扫描增删：最终 20 本（12 - 2 + 10）',
    countWhere(db, 'books', 'source_id', 'src1') === 20)
  check('扫描增删：被删 b0/b1 无进度残留',
    countWhere(db, 'progress', 'book_id', 'b0') === 0 &&
    countWhere(db, 'progress', 'book_id', 'b1') === 0)

  ref.close()
  env.store.close()
}

/* ── 4. 标签合并 / 合集重排 / 手动排序 / rekey ────────────────────────── */

function scenarioMergeReorderRekey(): void {
  // 标签合并
  {
    const env = makeEnv()
    seed(env.store, 3)
    const a = env.store.createTag('A', null)
    const b = env.store.createTag('B', null)
    const child = env.store.createTag('A-child', a?.id ?? null)
    if (!a || !b || !child) throw new Error('建标签失败')
    env.store.setTagOnBooks(['b1'], a.id, true)
    env.store.flush()

    const result = env.store.mergeTags(a.id, b.id)
    flushDirtyNow(env)

    const tags = allRows(env.db, 'tags')
    check('标签合并：源标签删除', tags.every((t) => t.id !== a.id))
    check('标签合并：目标标签保留', tags.some((t) => t.id === b.id))
    const childRow = tags.find((t) => t.id === child.id)
    check('标签合并：子标签改挂目标', childRow?.parent_id === b.id)
    const b1 = allRows(env.db, 'books').find((r) => r.id === 'b1')
    const tagIds = JSON.parse(String(b1?.tag_ids_json ?? '[]')) as string[]
    check('标签合并：书的 tagIds 改挂目标且去重',
      tagIds.includes(b.id) && !tagIds.includes(a.id), JSON.stringify(tagIds))
    const metaRow = allRows(env.db, 'book_meta').find((r) => r.book_id === 'b1')
    const metaPatch = JSON.parse(String(metaRow?.patch_json ?? '{}')) as { tagIds?: string[] }
    check('标签合并：book_meta 同步改挂',
      (metaPatch.tagIds ?? []).includes(b.id) && !(metaPatch.tagIds ?? []).includes(a.id))
    check('标签合并：返回影响书数=1', result.books === 1, String(result.books))
    env.store.close()
  }

  // 合集成员重排 + 手动排序
  {
    const env = makeEnv()
    seed(env.store, 4)
    const collection = env.store.createCollection('C', ['b1', 'b2', 'b3'])
    if (!collection) throw new Error('建合集失败')
    env.store.flush()

    env.store.updateCollection(collection.id, { bookIds: ['b3', 'b1', 'b2'] })
    flushDirtyNow(env)
    const members = allRows(env.db, 'collection_books')
      .filter((r) => r.collection_id === collection.id)
      .sort((x, y) => Number(x.ord) - Number(y.ord))
      .map((r) => r.book_id)
    check('合集重排：collection_books.ord 按新顺序写入',
      JSON.stringify(members) === JSON.stringify(['b3', 'b1', 'b2']), JSON.stringify(members))

    env.store.reorderBooks(['b2', 'b1', 'b3'])
    flushDirtyNow(env)
    const orders = new Map(
      allRows(env.db, 'books').map((r) => [String(r.id), Number(r.manual_order)])
    )
    check('手动排序：manual_order 按传入顺序',
      orders.get('b2') === 0 && orders.get('b1') === 1 && orders.get('b3') === 2,
      JSON.stringify([...orders.entries()]))
    env.store.close()
  }

  // rekeyBook（改名/移动）
  {
    const env = makeEnv()
    seed(env.store, 2)
    const { store, db } = env
    store.saveProgress('b1', { permille: 400, pageIndex: 1, charOffset: 0 })
    db.writeBookmarks('b1', [{ pageIndex: 0, title: 'm', createdAt: 1 }])
    db.writePageSizes('b1', 'rev', [{ pageIndex: 0, width: 1, height: 2 }])
    store.createAnnotation({ bookId: 'b1', kind: 'page-note', pageIndex: 0, note: 'a', color: 'yellow' })
    store.createCollection('C', ['b1'])
    store.setKind('b1', 'novel')
    const tag = store.createTag('T', null)
    if (tag) store.setTagOnBooks(['b1'], tag.id, true)
    store.flush()

    const old = store.getBook('b1')
    if (old === null) throw new Error('b1 缺失')
    const newId = 'b1-renamed'
    store.rekeyBook('b1', {
      ...old,
      id: newId,
      relPath: 'renamed.cbz',
      uri: 'file:///D:/library/renamed.cbz',
      title: '改名后',
    })
    flushDirtyNow(env)

    check('rekey：旧 books 行删除、新行存在',
      countWhere(db, 'books', 'id', 'b1') === 0 && countWhere(db, 'books', 'id', newId) === 1)
    check('rekey：progress 迁移到新 id',
      countWhere(db, 'progress', 'book_id', newId) === 1 &&
      countWhere(db, 'progress', 'book_id', 'b1') === 0)
    check('rekey：书签/页尺寸/标注迁移',
      countWhere(db, 'page_bookmarks', 'book_id', newId) === 1 &&
      countWhere(db, 'comic_page_sizes', 'book_id', newId) === 1 &&
      countWhere(db, 'annotations', 'book_id', newId) === 1 &&
      countWhere(db, 'page_bookmarks', 'book_id', 'b1') === 0)
    check('rekey：合集成员迁移',
      countWhere(db, 'collection_books', 'book_id', newId) === 1 &&
      countWhere(db, 'collection_books', 'book_id', 'b1') === 0)
    check('rekey：overrides/meta 迁移',
      countWhere(db, 'overrides', 'book_id', newId) === 1 &&
      countWhere(db, 'book_meta', 'book_id', newId) === 1 &&
      countWhere(db, 'overrides', 'book_id', 'b1') === 0 &&
      countWhere(db, 'book_meta', 'book_id', 'b1') === 0)
    env.store.close()
  }
}

/* ── 5. 事务失败回滚 + 脏集合保留可重试 ───────────────────────────────── */

function scenarioTransactionRollback(): void {
  const env = makeEnv()
  seed(env.store, 3)
  const { store, db } = env

  // 5a. 更新中途失败
  db.db.exec(
    `CREATE TRIGGER fail_book_update BEFORE UPDATE ON books
     BEGIN SELECT RAISE(ABORT, 'injected update failure'); END;`
  )
  store.setFavorite('b1', true)
  flushDirtyNow(env) // 内部 catch，不抛出
  check('事务失败：books 更新整体回滚（favorite 仍为 0）',
    countWhere(db, 'books', 'id', 'b1') === 1 &&
      (allRows(db, 'books').find((r) => r.id === 'b1')?.favorite === 0))
  check('事务失败：脏集合保留（可重试）',
    (store as unknown as { dirtyBookIds: Set<string> }).dirtyBookIds.has('b1'))

  db.db.exec('DROP TRIGGER fail_book_update')
  flushDirtyNow(env)
  check('事务恢复：重试后 favorite=1',
    allRows(db, 'books').find((r) => r.id === 'b1')?.favorite === 1)

  // 5b. 删除中途失败：书签等 sidecar 不能被提前删掉
  db.writeBookmarks('b2', [{ pageIndex: 0, title: 'x', createdAt: 1 }])
  db.db.exec(
    `CREATE TRIGGER fail_book_delete BEFORE DELETE ON books
     BEGIN SELECT RAISE(ABORT, 'injected delete failure'); END;`
  )
  store.removeBooks(['b2'])
  flushDirtyNow(env)
  check('删书事务失败：书行与书签都还在（无半写）',
    countWhere(db, 'books', 'id', 'b2') === 1 &&
      countWhere(db, 'page_bookmarks', 'book_id', 'b2') === 1)
  db.db.exec('DROP TRIGGER fail_book_delete')
  env.store.close()
}

/* ── 6. 未 flush 直接关闭：重开仍是上次提交状态 ───────────────────────── */

function scenarioCrashWithoutFlush(): void {
  const env = makeEnv()
  seed(env.store, 3)
  const { store, db, dir } = env

  store.setFavorite('b1', true)
  store.removeBooks(['b2'])
  // 清掉防抖定时器，模拟「进程在 150ms 防抖窗口内被杀」
  const internals = store as unknown as { saveTimer: NodeJS.Timeout | null }
  if (internals.saveTimer !== null) clearTimeout(internals.saveTimer)
  // 不调 flush/close（close 会先 flush），直接关底层连接
  db.close()

  const reopened = new AppSqlite(dir)
  const state = reopened.readLibrary()
  check('异常退出：未提交的收藏改动不生效',
    state?.books.find((b) => b.id === 'b1')?.favorite === false)
  check('异常退出：未提交的删除不生效（b2 仍在）',
    state?.books.some((b) => b.id === 'b2') === true)
  reopened.close()
}

/* ── 6b. 全新库首次保存就走增量：version 必须落库，否则重启判空 ────────── */

function scenarioFirstIncrementalWriteRecovers(): void {
  const env = makeEnv()
  const { store, db, dir } = env
  store.addSource({
    id: 'src1', kind: 'local', label: 'books', uri: 'file:///D:/library', createdAt: 1,
  })
  store.upsertBooks([makeBook(0)])
  // 只走增量，不调用全量 flush()
  flushDirtyNow(env)
  db.close()

  const reopened = new AppSqlite(dir)
  const state = reopened.readLibrary()
  check('首次增量写后重开：书可恢复（version 已写）',
    state !== null && state.books.length === 1 && state.books[0]?.id === 'b0',
    state === null ? 'readLibrary 返回 null' : `books=${state.books.length}`)
  check('首次增量写后重开：library_version=9', state?.version === 9, String(state?.version))
  reopened.close()
}

/* ── 7. 空脏集合零写入 ───────────────────────────────────────────────── */

function scenarioEmptyDirtyNoWrite(): void {
  const env = makeEnv()
  seed(env.store, 5)
  const before = totalChanges(env.db)
  flushDirtyNow(env)
  const after = totalChanges(env.db)
  check('脏集合为空：flushDirty 不产生任何 SQLite 变更', before === after, `${before} -> ${after}`)
  const dirty = (env.store as unknown as { dirtyBookIds: Set<string> }).dirtyBookIds
  check('脏集合为空：落盘后 dirtyBookIds 已清空', dirty.size === 0)
  env.store.close()
}

/* ── 8. 连续扫描批次 ─────────────────────────────────────────────────── */

function scenarioScanBatches(): void {
  const env = makeEnv()
  const { store, db } = env
  store.addSource({
    id: 'src1', kind: 'local', label: 'books', uri: 'file:///D:/library', createdAt: 1,
  })

  const batches = [
    Array.from({ length: 5 }, (_, i) => makeBook(i)),
    Array.from({ length: 5 }, (_, k) => makeBook(3 + k)), // 3,4 重叠，新增 5..7
    Array.from({ length: 5 }, (_, k) => makeBook(6 + k)), // 6,7 重叠，新增 8..10
  ]
  const expectedCounts = [5, 8, 11]
  let ok = true
  const details: string[] = []
  batches.forEach((batch, i) => {
    store.upsertBooks(batch)
    flushDirtyNow(env)
    const n = countWhere(db, 'books', 'source_id', 'src1')
    if (n !== expectedCounts[i]) {
      ok = false
      details.push(`batch${i + 1}: ${n}!=${expectedCounts[i]}`)
    }
  })
  const ids = allRows(db, 'books').map((r) => String(r.id))
  const unique = new Set(ids)
  check('连续 3 批扫描：总量 5/8/11 且无重复 id',
    ok && ids.length === 11 && unique.size === 11, details.join('; '))
  env.store.close()
}

/* ── 运行 ───────────────────────────────────────────────────────────── */

function main(): void {
  if (!fs.existsSync(path.join(process.cwd(), '.tmp', 'native', 'better_sqlite3-node.node'))) {
    console.error('未找到 Node ABI 的 better-sqlite3，请先运行：npm run sqlite:node')
    process.exit(2)
  }
  scenarioSingleRowChange()
  scenarioDeleteCascade()
  scenarioScanAddDeleteEquivalence()
  scenarioMergeReorderRekey()
  scenarioTransactionRollback()
  scenarioCrashWithoutFlush()
  scenarioFirstIncrementalWriteRecovers()
  scenarioEmptyDirtyNoWrite()
  scenarioScanBatches()

  console.log('')
  console.log(`汇总：${passed} PASS / ${failed} FAIL`)
  if (failed > 0) process.exit(1)
}

main()
