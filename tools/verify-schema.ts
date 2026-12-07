/**
 * 独立复核脚本：`docs/schema.sql`（DDL 镜像）与真值
 * `apps/desktop/src/main/store/sqliteStore.ts` 是否一致。
 *
 * 为什么需要它：schema.sql 是手工维护的镜像，靠人肉同步一定会漂。
 * sqliteStore.ts 是真值，所以在这里卡住：每改一次 DDL，这条就必须红一次，
 * 提醒把 docs/schema.sql 一起更新。
 *
 * 运行：npm run verify:schema（见 package.json）
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = [path.join(here, '..'), path.join(here, '../..')].find((p) =>
  fs.existsSync(path.join(p, 'docs/schema.sql'))
)
if (!ROOT) throw new Error('找不到仓库根（docs/schema.sql）')
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8')

const schemaSql = read('docs/schema.sql')
const tsSource = read('apps/desktop/src/main/store/sqliteStore.ts')

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`)
  if (!ok) process.exitCode = 1
}

/** 去掉 -- 注释、压平空白：只比较语义上相同的语句文本。 */
function normalize(sql: string): string {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .replace(/\s+/g, ' ')
    .replace(/\s+([(),])/g, '$1')
    .trim()
}

/** 按分号切语句；丢掉空语句与 PRAGMA。 */
function statementsOf(sql: string): string[] {
  return normalize(sql)
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/^PRAGMA/i.test(s))
}

const schemaStatements = statementsOf(schemaSql)
const tableOf = (stmt: string): string => stmt.replace(/^CREATE TABLE IF NOT EXISTS (\w+).*/i, '$1')

// sqliteStore.ts 的 DDL 只住在 ensureSchema() 的那一个 exec 模板串里；文件其余部分是 TS 代码，不参与切分。
const execBlock = tsSource.match(/this\.db\.exec\(`([\s\S]*?)`\)/)
if (!execBlock) throw new Error('sqliteStore.ts 里找不到 this.db.exec(`…`) 的 DDL 块')
const tsSourceDdl: string = execBlock[1] ?? ''

// sqliteStore.ts 里的 CREATE 是真值，但「老库补列」的三列是通过 ensureColumn 追加的，
// 不在 CREATE 文本里。把它们并回对应表的列尾，才是新建数据库的真实结构。
const ensureRe = /ensureColumn\(this\.db, '(\w+)', '(\w+)', '([^']+)'\)/g
const ensureColumns = new Map<string, string[]>()
let m: RegExpExecArray | null
while ((m = ensureRe.exec(tsSource)) !== null) {
  const table = m[1] ?? ''
  const list = ensureColumns.get(table) ?? []
  list.push(`${m[2] ?? ''} ${m[3] ?? ''}`)
  ensureColumns.set(table, list)
}
const tsStatements = statementsOf(tsSourceDdl).map((stmt) => {
  if (!/^CREATE TABLE/i.test(stmt)) return stmt
  const extra = ensureColumns.get(tableOf(stmt))
  if (!extra) return stmt
  return `${stmt.replace(/\)$/, '')}, ${extra.join(', ')})`
})
const ensureTotal = [...ensureColumns.values()].reduce((n, v) => n + v.length, 0)
check('ensureColumn 条数', ensureTotal === 11, `${ensureTotal} 条（预期 11）`)

// 1. 两边语句集合必须完全相同（多一条少一条都红）
const schemaSet = new Set(schemaStatements)
const tsSet = new Set(tsStatements)
for (const stmt of tsStatements) {
  check(`sqliteStore.ts → schema.sql：${stmt.slice(0, 56)}…`, schemaSet.has(stmt), schemaSet.has(stmt) ? '' : stmt)
}
for (const stmt of schemaStatements) {
  check(`schema.sql → sqliteStore.ts：${stmt.slice(0, 56)}…`, tsSet.has(stmt))
}

// 2. 表清单固定为 18 张（v8 annotations / v9 reading_goal + reading_achievements）
const tables = schemaStatements.filter((s) => /^CREATE TABLE/i.test(s)).map(tableOf)
check(
  '表清单（18 张）',
  tables.join(',') ===
    'app_meta,sources,books,progress,overrides,book_meta,tags,collections,collection_books,settings,page_bookmarks,comic_page_sizes,annotations,sync_state,sync_tombstones,reading_sessions,reading_goal,reading_achievements',
  tables.join(',')
)

// 3. DDL 真能在 SQLite 里执行（better-sqlite3 若与当前 Node ABI 不符则 SKIP，不算失败）
interface NativeStatement {
  run(...params: unknown[]): unknown
  get(...params: unknown[]): unknown
  all(...params: unknown[]): unknown[]
}
interface NativeDatabase {
  exec(sql: string): void
  prepare(sql: string): NativeStatement
  close(): void
}
interface NativeDatabaseCtor {
  new (file: string): NativeDatabase
}

let NativeDatabase: NativeDatabaseCtor | null = null
try {
  // 只声明本脚本用到的最小表面，避免 better-sqlite3 的 CJS 默认导出类型与 ESM 互操作打架
  const mod = (await import('better-sqlite3')) as unknown as { default: NativeDatabaseCtor }
  NativeDatabase = mod.default
  // import 成功不代表 ABI 对得上：Electron 构建过的 .node 在 Node 下会在这里抛
  // NODE_MODULE_VERSION 不匹配。这种情况属于环境问题，必须 SKIP 而不是 FAIL。
  const probe = new NativeDatabase(':memory:')
  probe.close()
} catch (error) {
  NativeDatabase = null
  const firstLine = ((error as Error)?.message ?? '').split('\n')[0] ?? ''
  console.log(`SKIP DDL 执行 / 迁移演练（better-sqlite3 不可用：${firstLine.slice(0, 100)}）`)
  /*
   * DDL 与迁移演练是本脚本价值最高的部分，却最容易被 ABI 环境静默跳过。
   * 默认把「本次未验迁移」按失败处理（非零退出），确需跳过时必须显式
   * 传 --allow-skip，避免环境问题被当成「脚本全绿」。
   */
  if (!process.argv.includes('--allow-skip')) {
    console.log('FAIL 迁移演练本次未验证（先跑 npm run sqlite:node；确需跳过请显式加 --allow-skip）')
    process.exitCode = 1
  }
}

if (NativeDatabase !== null) {
  try {
    const db = new NativeDatabase(':memory:')
  db.exec(schemaSql)
  const count = (db
    .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .get() as { n: number }).n
  check('DDL 在内存 SQLite 中执行', count === 18, `${count} 张表`)

  const columnsOf = (database: NativeDatabase, table: string): string[] =>
    (database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
      (row) => row.name
    )

  /**
   * 迁移演练（B7-T52）：
   * 用 docs/schema.sql 建一个「v8 之前」的库（删掉 11 个 ensureColumn 追加列），
   * 让生产 AppSqlite 自己跑 ensureSchema，再验证三件事：
   *   1. 11 列都补回来了；
   *   2. 全部 18 张表的列集合与新建库完全一致；
   *   3. 旧数据还在（书名 / 进度），新列使用默认值。
   * 再开一次验证幂等 —— 迁移逻辑每次启动都会跑，重复执行不能报错或改坏数据。
   */
  const tempDir = path.join(ROOT, '.tmp', 'verify-schema-migrate')
  fs.rmSync(tempDir, { recursive: true, force: true })
  fs.mkdirSync(tempDir, { recursive: true })
  const legacy = new NativeDatabase(path.join(tempDir, 'lumenprism.db'))
  legacy.exec(schemaSql)
  legacy
    .prepare('INSERT INTO app_meta (key, value) VALUES (?, ?), (?, ?)')
    .run('library_initialized', '1', 'library_version', '1')
  legacy
    .prepare(
      'INSERT INTO sources (id, kind, label, uri, created_at, last_scan_at, classifier_version, sync_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run('src-1', 'local', 'books', 'D:/library', 1, 2, 3, 'src-sync')
  legacy
    .prepare(
      `INSERT INTO books (
        id, source_id, uri, rel_path, title, format, kind, confidence, needs_confirm,
        evidence_json, overridden, size_bytes, mtime, group_path, tags_json, tag_ids_json,
        folder_name_parsed, added_at, favorite, cover_custom, sync_key, user_updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      'book-1', 'src-1', 'D:/library/a.epub', 'a.epub', '迁移样本', 'epub', 'novel',
      0.9, 0, '[]', 0, 1024, 5, 'books', '[]', '[]', 0, 6, 1, 1, 'book-sync', 7
    )
  legacy
    .prepare(
      'INSERT INTO progress (book_id, permille, page_index, char_offset, updated_at) VALUES (?, ?, ?, ?, ?)'
    )
    .run('book-1', 420, 3, 0, 8)

  for (const column of [
    'favorite',
    'cover_custom',
    'sync_key',
    'user_updated_at',
    'archived',
    'rating',
    'review',
    'reading_status',
    'manual_order'
  ]) {
    legacy.exec(`ALTER TABLE books DROP COLUMN ${column}`)
  }
  legacy.exec('ALTER TABLE sources DROP COLUMN sync_key')
  legacy.exec('ALTER TABLE collections DROP COLUMN parent_id')
  legacy.close()

  const preMigrationDb = new NativeDatabase(path.join(tempDir, 'lumenprism.db'))
  const preMigrationColumns = columnsOf(preMigrationDb, 'books')
  preMigrationDb.close()
  const droppedBookColumns = [
    'favorite',
    'cover_custom',
    'sync_key',
    'user_updated_at',
    'archived',
    'rating',
    'review',
    'reading_status',
    'manual_order'
  ]
  check(
    '演练库确实缺少 9 个 books 追加列',
    droppedBookColumns.every((column) => !preMigrationColumns.includes(column)),
    preMigrationColumns.join(',')
  )

  const { AppSqlite } = (await import('../apps/desktop/src/main/store/sqliteStore')) as typeof import('../apps/desktop/src/main/store/sqliteStore')
  const migrated = new AppSqlite(tempDir)
  const library = migrated.readLibrary()
  const book = library?.books[0]
  check('迁移后旧书仍在', library?.books.length === 1 && book?.title === '迁移样本')
  check('迁移后进度仍在', book?.progress?.permille === 420 && book?.progress?.pageIndex === 3)
  check('迁移后 favorite 使用默认值', book?.favorite === false)
  check('迁移后 coverCustom 为 null', book?.coverCustom === null)
  check('迁移后 syncKey 自动补全', typeof book?.syncKey === 'string' && book.syncKey.length > 0)
  check('迁移后 userUpdatedAt 归零', book?.userUpdatedAt === 0)
  check('迁移后 archived 默认 false', book?.archived === false)
  check('迁移后 rating 为 null', (book as unknown as { rating?: unknown })?.rating === null)
  check('迁移后 review 为 null', (book as unknown as { review?: unknown })?.review === null)
  check(
    '迁移后 readingStatus 未设置',
    (book as unknown as { readingStatus?: unknown })?.readingStatus === undefined
  )
  check(
    '迁移后 manualOrder 为 null',
    (book as unknown as { manualOrder?: unknown })?.manualOrder === null
  )

  const expectedColumns = new Map(tables.map((table) => [table, columnsOf(db, table)]))
  const actualColumns = new Map(tables.map((table) => [table, columnsOf(migrated.db, table)]))
  for (const table of tables) {
    const expected = expectedColumns.get(table) ?? []
    const actual = actualColumns.get(table) ?? []
    check(`迁移后 ${table} 列集合与新建库一致`, expected.join(',') === actual.join(','), actual.join(','))
  }
  migrated.close()

  const reopened = new AppSqlite(tempDir)
  check(
    '迁移幂等：第二次打开列集合不变',
    tables.every((table) => {
      const expected = expectedColumns.get(table) ?? []
      const actual = columnsOf(reopened.db, table)
      return expected.join(',') === actual.join(',')
    })
  )
  check('迁移幂等：第二次打开数据仍在', reopened.readLibrary()?.books[0]?.title === '迁移样本')
  reopened.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
  db.close()
  } catch (error) {
    /*
     * 只有「better-sqlite3 导入失败」才是 ABI / 环境问题，走上面的 SKIP。
     * 一旦 import 成功，后面的 SQL 或迁移断言再抛错就是真故障 —— 必须红。
     */
    const firstLine = ((error as Error)?.message ?? '').split('\n')[0] ?? ''
    check('DDL 执行 / 迁移演练', false, firstLine.slice(0, 160))
  }
}

