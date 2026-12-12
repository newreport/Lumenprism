/**
 * SQLite 持久层（生产唯一数据源）。
 *
 * 为什么不再用 JSON 快照：
 *  - `library.json` 每次翻一页/改一个标签都要整文件重写，4 MiB 起步；
 *  - 扫描 3000+ 本时 JSON 解析与全量序列化会卡住主进程；
 *  - 崩溃/掉电时只能整份回滚，没有事务、没有索引、没法按源删改。
 *
 * 这里只做「行 ↔ 内存对象」的映射，业务规则仍留在 LibraryStore / SettingsStore。
 * 封面仍存相对路径，路径基准由调用方传入（缓存根可能不在数据根）。
 */

import Database from 'better-sqlite3'
import * as fs from 'node:fs'
import * as path from 'node:path'
import type {
  Annotation,
  AnnotationColor,
  AnnotationKind,
  AnnotationRect,
  BookItem,
  BookKind,
  BookMetaPatch,
  Collection,
  SourceRecord,
  TagNode
} from '@reader/core'
import { bookSyncKey, defaultSourceSyncKey } from '@reader/core'

export const DATABASE_FILE = 'lumenprism.db'

/**
 * books 行的 UPSERT 语句。全量 writeLibrary 与增量 writeDirtyLibrary 共用同一份
 * SQL 与绑定映射（bookRowValues），避免两条写路径的列顺序 / 转换漂移。
 */
const BOOK_UPSERT_SQL = `
  INSERT INTO books (
    id, source_id, uri, rel_path, title, format, kind, confidence, needs_confirm,
    evidence_json, overridden, auto_kind, size_bytes, mtime, group_path,
    tags_json, tag_ids_json, author, series, status, folder_name_parsed,
    series_index, page_count, cover_path, cover_aspect, added_at, favorite, cover_custom,
    sync_key, user_updated_at, archived, rating, review, reading_status, manual_order
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    source_id = excluded.source_id,
    uri = excluded.uri,
    rel_path = excluded.rel_path,
    title = excluded.title,
    format = excluded.format,
    kind = excluded.kind,
    confidence = excluded.confidence,
    needs_confirm = excluded.needs_confirm,
    evidence_json = excluded.evidence_json,
    overridden = excluded.overridden,
    auto_kind = excluded.auto_kind,
    size_bytes = excluded.size_bytes,
    mtime = excluded.mtime,
    group_path = excluded.group_path,
    tags_json = excluded.tags_json,
    tag_ids_json = excluded.tag_ids_json,
    author = excluded.author,
    series = excluded.series,
    status = excluded.status,
    folder_name_parsed = excluded.folder_name_parsed,
    series_index = excluded.series_index,
    page_count = excluded.page_count,
    cover_path = excluded.cover_path,
    cover_aspect = excluded.cover_aspect,
    added_at = excluded.added_at,
    favorite = excluded.favorite,
    cover_custom = excluded.cover_custom,
    sync_key = excluded.sync_key,
    user_updated_at = excluded.user_updated_at,
    archived = excluded.archived,
    rating = excluded.rating,
    review = excluded.review,
    reading_status = excluded.reading_status,
    manual_order = excluded.manual_order`

/**
 * 测试进程用 Node ABI 的 better-sqlite3，Electron 用 Electron ABI。
 *
 * better-sqlite3 的原生模块**一个文件只能对应一个 ABI**：
 * `npm run verify:*` 跑在 Node 22（NODE_MODULE_VERSION 127），
 * 打包后的应用跑在 Electron 33（130）。两边加载同一个 .node 必然有一边崩。
 * 所以 Electron 用默认 `build/Release/better_sqlite3.node`（打包前由
 * `npm run sqlite:electron` 换成 Electron 预编译），Node 测试进程显式指向
 * `.tmp/native/better_sqlite3-node.node`（`npm run sqlite:node` 下载）。
 */
export function sqliteNativeBinding(): string | undefined {
  if (process.versions.electron !== undefined) return undefined
  const candidate = path.resolve(process.cwd(), '.tmp', 'native', 'better_sqlite3-node.node')
  return fs.existsSync(candidate) ? candidate : undefined
}

export function openSqliteDatabase(
  filePath: string,
  options: { readonly?: boolean; fileMustExist?: boolean } = {}
): Database.Database {
  const binding = sqliteNativeBinding()
  const opts = { ...options } as Record<string, unknown>
  if (binding !== undefined) opts['nativeBinding'] = binding
  return new Database(filePath, opts as Database.Options)
}

/** 与 LibraryStore 的内部快照一一对应；version 单独走 app_meta。 */
export interface LibraryState {
  sources: SourceRecord[]
  books: BookItem[]
  overrides: Record<string, BookKind>
  meta: Record<string, BookMetaPatch>
  tags: TagNode[]
  collections: Collection[]
}

/**
 * 增量落盘载荷：只带本次防抖窗口内发生变化的实体。
 *
 * - `books` / `sources` / `overrides` / `meta` / `tags` / `collections` 是
 *   「仍存在、需要 UPSERT」的行；
 * - `deletedBookIds` 是书被真删（removeBooks / 删源），要级联清掉
 *   progress / overrides / book_meta / collection_books / 书签 / 页尺寸 / 标注；
 * - `rekeyedOldBookIds` 是改名 / 移动后的旧书 id：旧 books 行要删，但书签、
 *   页尺寸、标注、进度已由 rekeyBookSidecars 改挂到新 id，**不能**级联删；
 * - 其余 `deleted*Ids` 是对应实体的显式删除（如 clearKind、删标签、删合集）。
 *
 * 所有写操作在**同一个事务**里完成：任一条语句失败整体回滚，不留半写。
 */
export interface DirtyLibraryWrite {
  sources: SourceRecord[]
  books: BookItem[]
  deletedBookIds: string[]
  rekeyedOldBookIds: string[]
  overrides: Record<string, BookKind>
  deletedOverrideIds: string[]
  meta: Record<string, BookMetaPatch>
  deletedMetaIds: string[]
  tags: TagNode[]
  deletedTagIds: string[]
  collections: Collection[]
  deletedCollectionIds: string[]
}

interface BookRow {
  id: string
  source_id: string
  uri: string
  rel_path: string
  title: string
  format: string
  kind: string
  confidence: number
  needs_confirm: number
  evidence_json: string
  overridden: number
  auto_kind: string | null
  size_bytes: number
  mtime: number
  group_path: string
  tags_json: string
  tag_ids_json: string
  author: string | null
  series: string | null
  status: string | null
  folder_name_parsed: number
  series_index: number | null
  page_count: number | null
  cover_path: string | null
  cover_aspect: number | null
  added_at: number
  /** 后加列（ensureColumn）：老库 ALTER 后才有 */
  favorite: number
  cover_custom: number | null
  /** 跨设备稳定书键（v7）；老库为 NULL，读时按 source.sync_key + rel_path 现算 */
  sync_key: string | null
  /** 用户可编辑字段的最后变更时间（v7） */
  user_updated_at: number
  /** B9：归档 / 评分 / 书评 / 阅读状态 / 手动排序 */
  archived: number
  rating: number | null
  review: string | null
  reading_status: string | null
  manual_order: number | null
}

interface ProgressRow {
  book_id: string
  permille: number
  page_index: number
  char_offset: number
  updated_at: number
}

interface AnnotationRow {
  id: string
  book_id: string
  book_sync_key: string
  kind: string
  color: string
  page_index: number | null
  chapter_id: string | null
  chapter_index: number | null
  chapter_title: string
  start_offset: number | null
  end_offset: number | null
  quote: string
  note: string
  rects_json: string
  created_at: number
  updated_at: number
  deleted_at: number | null
  device_id: string
}

function toStoredCover(coverBaseDir: string, absolute: string): string {
  const resolved = path.resolve(absolute)
  const relative = path.relative(coverBaseDir, resolved)
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) return resolved
  return relative.split(path.sep).join('/')
}

function toRuntimeCover(coverBaseDir: string, stored: string): string {
  if (path.isAbsolute(stored)) return stored
  return path.resolve(coverBaseDir, ...stored.split('/'))
}

function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

function toAnnotation(row: AnnotationRow): Annotation {
  const rects = parseJson<AnnotationRect[]>(row.rects_json, [])
  return {
    id: row.id,
    bookId: row.book_id,
    bookSyncKey: row.book_sync_key,
    kind: row.kind as AnnotationKind,
    color: row.color as AnnotationColor,
    pageIndex: row.page_index,
    chapterId: row.chapter_id,
    chapterIndex: row.chapter_index,
    chapterTitle: row.chapter_title,
    startOffset: row.start_offset,
    endOffset: row.end_offset,
    quote: row.quote,
    note: row.note,
    rects: Array.isArray(rects) ? rects : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    deviceId: row.device_id
  }
}

/**
 * 给已存在的表补列（幂等）。
 *
 * `CREATE TABLE IF NOT EXISTS` 对老库不会加新列，所以新增字段一律走这里：
 * 先查 `PRAGMA table_info`，缺了才 `ALTER TABLE ... ADD COLUMN`。
 * SQLite 的 ADD COLUMN 不能带非恒定默认值，所以新列一律 `NULL` 或常量 DEFAULT，
 * 读出来后在映射层兜底。
 */
function ensureColumn(db: Database.Database, table: string, column: string, ddl: string): void {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  if (rows.some((row) => row.name === column)) return
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`)
}

export class AppSqlite {
  readonly db: Database.Database
  readonly filePath: string
  private readonly coverBaseDir: string

  constructor(dataDir: string, coverBaseDir?: string) {
    const resolved = path.resolve(dataDir)
    fs.mkdirSync(resolved, { recursive: true })
    this.filePath = path.join(resolved, DATABASE_FILE)
    this.coverBaseDir = path.resolve(coverBaseDir ?? resolved)
    this.db = openSqliteDatabase(this.filePath)
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('synchronous = NORMAL')
    this.db.pragma('foreign_keys = OFF')
    // 临时表（排序 / 分组 / 统计聚合）放内存；页缓存 16MB，书库到几千本时
    // 扫描与书架查询不必反复读盘。
    this.db.pragma('temp_store = MEMORY')
    this.db.pragma('cache_size = -16000')
    this.ensureSchema()
  }

  private ensureSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sources (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        label TEXT NOT NULL,
        uri TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_scan_at INTEGER,
        classifier_version INTEGER
      );

      CREATE TABLE IF NOT EXISTS books (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        uri TEXT NOT NULL,
        rel_path TEXT NOT NULL,
        title TEXT NOT NULL,
        format TEXT NOT NULL,
        kind TEXT NOT NULL,
        confidence REAL NOT NULL,
        needs_confirm INTEGER NOT NULL,
        evidence_json TEXT NOT NULL,
        overridden INTEGER NOT NULL,
        auto_kind TEXT,
        size_bytes INTEGER NOT NULL,
        mtime INTEGER NOT NULL,
        group_path TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        tag_ids_json TEXT NOT NULL,
        author TEXT,
        series TEXT,
        status TEXT,
        folder_name_parsed INTEGER NOT NULL,
        series_index INTEGER,
        page_count INTEGER,
        cover_path TEXT,
        cover_aspect REAL,
        added_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_books_source ON books(source_id);
      CREATE INDEX IF NOT EXISTS idx_books_rel ON books(source_id, rel_path);

      CREATE TABLE IF NOT EXISTS progress (
        book_id TEXT PRIMARY KEY,
        permille INTEGER NOT NULL,
        page_index INTEGER NOT NULL,
        char_offset INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS overrides (
        book_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS book_meta (
        book_id TEXT PRIMARY KEY,
        patch_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tags (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        parent_id TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        rule_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS collection_books (
        collection_id TEXT NOT NULL,
        book_id TEXT NOT NULL,
        ord INTEGER NOT NULL,
        PRIMARY KEY (collection_id, book_id)
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      -- 按书的页书签（PDF 等）。独立成表而不是塞进 book_meta：
      -- 一页一条、按页升序读，不需要每次改书签都重写整份 meta 补丁。
      CREATE TABLE IF NOT EXISTS page_bookmarks (
        book_id TEXT NOT NULL,
        page_index INTEGER NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        PRIMARY KEY (book_id, page_index)
      );

      -- 漫画页尺寸（宽高比）缓存：只由后台按图片文件头解析写入。
      -- revision 是写入时的书文件身份（体积 + mtime + 页数）；读取时对不上就整本作废，
      -- 文件被替换后不会继续拿旧宽高比排版。
      CREATE TABLE IF NOT EXISTS comic_page_sizes (
        book_id TEXT NOT NULL,
        page_index INTEGER NOT NULL,
        width INTEGER NOT NULL,
        height INTEGER NOT NULL,
        revision TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (book_id, page_index)
      );

      -- ── 标注（v8）──────────────────────────────────────────────────────
      -- 小说：chapter_id + 章节内扁平字符偏移；PDF/漫画：page_index + rects_json。
      -- 删除写 deleted_at，同步时作为墓碑；正文 quote 只存用户选中的片段，不存全书。
      CREATE TABLE IF NOT EXISTS annotations (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL,
        book_sync_key TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL,
        color TEXT NOT NULL,
        page_index INTEGER,
        chapter_id TEXT,
        chapter_index INTEGER,
        chapter_title TEXT NOT NULL DEFAULT '',
        start_offset INTEGER,
        end_offset INTEGER,
        quote TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        rects_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER,
        device_id TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_annotations_book
        ON annotations(book_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_annotations_chapter
        ON annotations(book_id, chapter_id, start_offset);

      -- ── 跨设备同步（v7）────────────────────────────────────────────────
      -- 同步状态是**追加/覆盖**型的元信息，不进书库整表重写（writeLibrary 不碰它），
      -- 否则每次落盘都会把同步游标和设备身份抹掉。
      CREATE TABLE IF NOT EXISTS sync_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      -- 删除墓碑：删除动作本身要能被同步，不能靠「对方没有这条」推断。
      CREATE TABLE IF NOT EXISTS sync_tombstones (
        entity TEXT NOT NULL,
        entity_key TEXT NOT NULL,
        deleted_at INTEGER NOT NULL,
        device_id TEXT NOT NULL,
        PRIMARY KEY (entity, entity_key)
      );

      -- 阅读会话：统计与热力图的数据源；只追加，同 id 去重。
      CREATE TABLE IF NOT EXISTS reading_sessions (
        id TEXT PRIMARY KEY,
        book_sync_key TEXT NOT NULL,
        book_id TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER NOT NULL,
        seconds INTEGER NOT NULL,
        pages_read INTEGER NOT NULL DEFAULT 0,
        device_id TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_reading_sessions_started
        ON reading_sessions(started_at);

      -- ── 阅读目标与成就（v9）──────────────────────────────────────────
      -- 单行配置表：id 恒为 1，避免 settings 的 JSON 迁移影响按行聚合查询。
      CREATE TABLE IF NOT EXISTS reading_goal (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        daily_minutes INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      -- 成就只记“首次达成”。unlocked_at 一旦写入不再回退：
      -- 连续天数断了、书被移出书库，都不应该把用户已经拿到的成就收回去。
      CREATE TABLE IF NOT EXISTS reading_achievements (
        id TEXT PRIMARY KEY,
        unlocked_at INTEGER NOT NULL,
        progress INTEGER NOT NULL DEFAULT 0
      );
    `)
    // ── 老库补列（新库由上面的 CREATE 建出来时还没有这几列，这里统一补）──
    ensureColumn(this.db, 'books', 'favorite', 'INTEGER NOT NULL DEFAULT 0')
    ensureColumn(this.db, 'books', 'cover_custom', 'INTEGER')
    ensureColumn(this.db, 'collections', 'parent_id', 'TEXT')
    ensureColumn(this.db, 'sources', 'sync_key', 'TEXT')
    ensureColumn(this.db, 'books', 'sync_key', 'TEXT')
    ensureColumn(this.db, 'books', 'user_updated_at', 'INTEGER NOT NULL DEFAULT 0')
    // B9：书库个人元信息。归档与评分/书评/状态都是用户数据，必须跨设备同步；
    // manual_order 只是本机排列偏好，也随状态一起同步（同一账号多设备看到的顺序一致）。
    ensureColumn(this.db, 'books', 'archived', 'INTEGER NOT NULL DEFAULT 0')
    ensureColumn(this.db, 'books', 'rating', 'INTEGER')
    ensureColumn(this.db, 'books', 'review', 'TEXT')
    ensureColumn(this.db, 'books', 'reading_status', 'TEXT')
    ensureColumn(this.db, 'books', 'manual_order', 'REAL')
    // 漫画页尺寸的真实性跟着书文件身份走；老库补列后旧行 revision=''，
    // 第一次读取会被判成过期并重算一次。
    ensureColumn(this.db, 'comic_page_sizes', 'revision', "TEXT NOT NULL DEFAULT ''")
  }

  hasLibrary(): boolean {
    const row = this.db
      .prepare('SELECT value FROM app_meta WHERE key = ?')
      .get('library_initialized') as { value: string } | undefined
    return row?.value === '1'
  }

  readLibrary(): (LibraryState & { version: number }) | null {
    if (!this.hasLibrary()) return null
    const versionRow = this.db
      .prepare('SELECT value FROM app_meta WHERE key = ?')
      .get('library_version') as { value: string } | undefined
    const version = Number(versionRow?.value ?? '1')
    const sources = this.db.prepare('SELECT * FROM sources').all() as Array<{
      id: string
      kind: string
      label: string
      uri: string
      created_at: number
      last_scan_at: number | null
      classifier_version: number | null
      sync_key: string | null
    }>
    const sourceSyncKeys = new Map<string, string>()
    for (const row of sources) {
      const syncKey = row.sync_key ?? defaultSourceSyncKey(row.kind, row.label)
      sourceSyncKeys.set(row.id, syncKey)
    }
    const rows = this.db.prepare('SELECT * FROM books').all() as BookRow[]
    const progressRows = this.db.prepare('SELECT * FROM progress').all() as ProgressRow[]
    const progress = new Map(progressRows.map((row) => [row.book_id, row]))
    const books: BookItem[] = rows.map((row) => {
      const sidecar = progress.get(row.id)
      return {
        id: row.id,
        sourceId: row.source_id,
        uri: row.uri,
        relPath: row.rel_path,
        title: row.title,
        format: row.format as BookItem['format'],
        kind: row.kind as BookKind,
        confidence: row.confidence,
        needsConfirm: row.needs_confirm === 1,
        evidence: parseJson<string[]>(row.evidence_json, []),
        overridden: row.overridden === 1,
        autoKind: (row.auto_kind as BookKind | null) ?? undefined,
        sizeBytes: row.size_bytes,
        mtime: row.mtime,
        groupPath: row.group_path,
        tags: parseJson<string[]>(row.tags_json, []),
        tagIds: parseJson<string[]>(row.tag_ids_json, []),
        author: row.author,
        series: row.series,
        status: row.status,
        folderNameParsed: row.folder_name_parsed === 1,
        seriesIndex: row.series_index,
        pageCount: row.page_count,
        coverPath:
          row.cover_path === null ? null : toRuntimeCover(this.coverBaseDir, row.cover_path),
        coverAspect: row.cover_aspect,
        coverCustom: row.cover_custom ?? null,
        favorite: row.favorite === 1,
        archived: row.archived === 1,
        rating: row.rating ?? null,
        review: row.review ?? null,
        readingStatus:
          row.reading_status === 'unread' ||
          row.reading_status === 'reading' ||
          row.reading_status === 'finished' ||
          row.reading_status === 'paused'
            ? row.reading_status
            : undefined,
        manualOrder: row.manual_order ?? null,
        addedAt: row.added_at,
        syncKey:
          row.sync_key ??
          bookSyncKey(sourceSyncKeys.get(row.source_id) ?? row.source_id, row.rel_path),
        userUpdatedAt: row.user_updated_at ?? 0,
        progress:
          sidecar === undefined
            ? null
            : {
                permille: sidecar.permille,
                pageIndex: sidecar.page_index,
                charOffset: sidecar.char_offset,
                updatedAt: sidecar.updated_at
              }
      }
    })
    const overrides: Record<string, BookKind> = {}
    for (const row of this.db.prepare('SELECT * FROM overrides').all() as Array<{
      book_id: string
      kind: string
    }>) {
      overrides[row.book_id] = row.kind as BookKind
    }
    const meta: Record<string, BookMetaPatch> = {}
    for (const row of this.db.prepare('SELECT * FROM book_meta').all() as Array<{
      book_id: string
      patch_json: string
    }>) {
      meta[row.book_id] = parseJson<BookMetaPatch>(row.patch_json, {})
    }
    const tags: TagNode[] = (
      this.db.prepare('SELECT * FROM tags').all() as Array<{
        id: string
        name: string
        parent_id: string | null
        created_at: number
      }>
    ).map((row) => ({
      id: row.id,
      name: row.name,
      parentId: row.parent_id,
      createdAt: row.created_at
    }))
    const collectionRows = this.db.prepare('SELECT * FROM collections').all() as Array<{
      id: string
      name: string
      description: string | null
      rule_json: string | null
      created_at: number
      updated_at: number
      parent_id: string | null
    }>
    const memberRows = this.db
      .prepare('SELECT * FROM collection_books ORDER BY collection_id, ord')
      .all() as Array<{ collection_id: string; book_id: string }>
    const members = new Map<string, string[]>()
    for (const row of memberRows) {
      const list = members.get(row.collection_id) ?? []
      list.push(row.book_id)
      members.set(row.collection_id, list)
    }
    const collections: Collection[] = collectionRows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      bookIds: members.get(row.id) ?? [],
      rule: row.rule_json === null ? null : parseJson<Collection['rule']>(row.rule_json, null),
      parentId: row.parent_id ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }))
    return {
      version,
      sources: sources.map((row) => ({
        id: row.id,
        kind: row.kind as SourceRecord['kind'],
        label: row.label,
        uri: row.uri,
        createdAt: row.created_at,
        lastScanAt: row.last_scan_at ?? undefined,
        classifierVersion: row.classifier_version ?? undefined,
        syncKey: row.sync_key ?? defaultSourceSyncKey(row.kind, row.label)
      })),
      books,
      overrides,
      meta,
      tags,
      collections
    }
  }

  /**
   * 同步面板只需要「有多少条」，不需要内容。
   *
   * 之前用 exportBookStates / exportAnnotations 等五个导出函数各跑一遍全库
   * 再取 length，每分钟一次的自动同步心跳都会克隆整库。COUNT(*) 走覆盖索引。
   */
  countSyncRows(): {
    books: number
    progress: number
    bookmarks: number
    annotations: number
    sessions: number
  } {
    const count = (table: string): number =>
      (this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
    return {
      books: count('books'),
      progress: count('progress'),
      bookmarks: count('page_bookmarks'),
      annotations: count('annotations'),
      sessions: count('reading_sessions')
    }
  }

  /**
   * 把一本 BookItem 映射成 books UPSERT 的 35 个绑定值。
   * 全量写与增量写共用，保证封面相对路径、syncKey 兜底、布尔转 0/1 等转换一致。
   */
  private bookRowValues(
    book: BookItem,
    sourceSyncKeys: Map<string, string>
  ): Array<string | number | null> {
    return [
      book.id,
      book.sourceId,
      book.uri,
      book.relPath,
      book.title,
      book.format,
      book.kind,
      book.confidence,
      book.needsConfirm ? 1 : 0,
      JSON.stringify(book.evidence),
      book.overridden ? 1 : 0,
      book.autoKind ?? null,
      book.sizeBytes,
      book.mtime,
      book.groupPath,
      JSON.stringify(book.tags),
      JSON.stringify(book.tagIds),
      book.author,
      book.series,
      book.status ?? null,
      book.folderNameParsed ? 1 : 0,
      book.seriesIndex,
      book.pageCount,
      book.coverPath === null ? null : toStoredCover(this.coverBaseDir, book.coverPath),
      book.coverAspect ?? null,
      book.addedAt,
      book.favorite === true ? 1 : 0,
      book.coverCustom ?? null,
      book.syncKey ??
        bookSyncKey(sourceSyncKeys.get(book.sourceId) ?? book.sourceId, book.relPath),
      book.userUpdatedAt ?? 0,
      book.archived === true ? 1 : 0,
      book.rating ?? null,
      book.review ?? null,
      book.readingStatus ?? null,
      book.manualOrder ?? null
    ]
  }

  /**
   * 只写脏行的增量落盘（单事务）。
   *
   * 与 writeLibrary 的区别：不做全表 id 比对、不重写未变化的行；删除只针对
   * 显式传入的 id。删书的级联清理（progress / overrides / book_meta /
   * collection_books / page_bookmarks / comic_page_sizes / annotations）与
   * writeLibrary + LibraryStore.pruneBookmarks 的既有语义保持一致。
   *
   * 事务内任意语句抛错都会整体回滚（better-sqlite3 transaction 语义），
   * 调用方据此保留脏集合，下次重试。
   */
  writeDirtyLibrary(dirty: DirtyLibraryWrite, version: number): void {
    const now = Date.now()
    const tx = this.db.transaction(() => {
      // 增量只带脏源；书的 sync_key 兜底需要源逻辑名，读一次小表即可。
      const sourceSyncKeys = new Map<string, string>()
      const sourceRows = this.db
        .prepare('SELECT id, kind, label, sync_key FROM sources')
        .all() as Array<{ id: string; kind: string; label: string; sync_key: string | null }>
      for (const row of sourceRows) {
        sourceSyncKeys.set(
          row.id,
          row.sync_key?.trim() || defaultSourceSyncKey(row.kind, row.label)
        )
      }

      const upsertSource = this.db.prepare(
        `INSERT INTO sources (id, kind, label, uri, created_at, last_scan_at, classifier_version, sync_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           kind = excluded.kind,
           label = excluded.label,
           uri = excluded.uri,
           created_at = excluded.created_at,
           last_scan_at = excluded.last_scan_at,
           classifier_version = excluded.classifier_version,
           sync_key = excluded.sync_key`
      )
      for (const source of dirty.sources) {
        const syncKey = source.syncKey?.trim() || defaultSourceSyncKey(source.kind, source.label)
        sourceSyncKeys.set(source.id, syncKey)
        upsertSource.run(
          source.id,
          source.kind,
          source.label,
          source.uri,
          source.createdAt,
          source.lastScanAt ?? null,
          source.classifierVersion ?? null,
          syncKey
        )
      }

      const upsertBook = this.db.prepare(BOOK_UPSERT_SQL)
      for (const book of dirty.books) {
        upsertBook.run(...this.bookRowValues(book, sourceSyncKeys))
      }

      // ── 真删书：级联清理所有以 book_id 关联的表（与全量路径同口径）──────
      const deleteBookRow = this.db.prepare('DELETE FROM books WHERE id = ?')
      const deleteProgress = this.db.prepare('DELETE FROM progress WHERE book_id = ?')
      const deleteOverride = this.db.prepare('DELETE FROM overrides WHERE book_id = ?')
      const deleteMeta = this.db.prepare('DELETE FROM book_meta WHERE book_id = ?')
      const deleteCollectionMemberByBook = this.db.prepare(
        'DELETE FROM collection_books WHERE book_id = ?'
      )
      const deleteBookmarks = this.db.prepare('DELETE FROM page_bookmarks WHERE book_id = ?')
      const deletePageSizes = this.db.prepare('DELETE FROM comic_page_sizes WHERE book_id = ?')
      const deleteAnnotations = this.db.prepare('DELETE FROM annotations WHERE book_id = ?')
      for (const bookId of dirty.deletedBookIds) {
        deleteBookRow.run(bookId)
        deleteProgress.run(bookId)
        deleteOverride.run(bookId)
        deleteMeta.run(bookId)
        deleteCollectionMemberByBook.run(bookId)
        deleteBookmarks.run(bookId)
        deletePageSizes.run(bookId)
        deleteAnnotations.run(bookId)
      }

      // ── 改名 / 移动：旧 books 行删除，但 sidecar 已改挂，不能级联 ────────
      // collection_books 的旧成员行也清掉（内存里的成员已换成新 id，且脏合集
      // 会整组重写；这里是兜底，防止有合集没被标脏）。
      for (const oldId of dirty.rekeyedOldBookIds) {
        deleteBookRow.run(oldId)
        deleteCollectionMemberByBook.run(oldId)
      }

      const upsertOverride = this.db.prepare(
        `INSERT INTO overrides (book_id, kind) VALUES (?, ?)
         ON CONFLICT(book_id) DO UPDATE SET kind = excluded.kind`
      )
      for (const [bookId, kind] of Object.entries(dirty.overrides)) {
        upsertOverride.run(bookId, kind)
      }
      for (const bookId of dirty.deletedOverrideIds) {
        deleteOverride.run(bookId)
      }

      const upsertMeta = this.db.prepare(
        `INSERT INTO book_meta (book_id, patch_json) VALUES (?, ?)
         ON CONFLICT(book_id) DO UPDATE SET patch_json = excluded.patch_json`
      )
      for (const [bookId, patch] of Object.entries(dirty.meta)) {
        upsertMeta.run(bookId, JSON.stringify(patch))
      }
      for (const bookId of dirty.deletedMetaIds) {
        deleteMeta.run(bookId)
      }

      const upsertTag = this.db.prepare(
        `INSERT INTO tags (id, name, parent_id, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           parent_id = excluded.parent_id,
           created_at = excluded.created_at`
      )
      for (const tag of dirty.tags) {
        upsertTag.run(tag.id, tag.name, tag.parentId, tag.createdAt)
      }
      const deleteTag = this.db.prepare('DELETE FROM tags WHERE id = ?')
      for (const tagId of dirty.deletedTagIds) {
        deleteTag.run(tagId)
      }

      const upsertCollection = this.db.prepare(
        `INSERT INTO collections (id, name, description, rule_json, created_at, updated_at, parent_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           rule_json = excluded.rule_json,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at,
           parent_id = excluded.parent_id`
      )
      const clearMembers = this.db.prepare('DELETE FROM collection_books WHERE collection_id = ?')
      const insertMember = this.db.prepare(
        'INSERT INTO collection_books (collection_id, book_id, ord) VALUES (?, ?, ?)'
      )
      for (const collection of dirty.collections) {
        upsertCollection.run(
          collection.id,
          collection.name,
          collection.description,
          collection.rule === null ? null : JSON.stringify(collection.rule),
          collection.createdAt,
          collection.updatedAt,
          collection.parentId ?? null
        )
        // 成员表很小，整组换掉比逐条 diff 简单，也不会留下顺序错位。
        clearMembers.run(collection.id)
        collection.bookIds.forEach((bookId, index) => {
          insertMember.run(collection.id, bookId, index)
        })
      }

      const deleteCollection = this.db.prepare('DELETE FROM collections WHERE id = ?')
      for (const collectionId of dirty.deletedCollectionIds) {
        deleteCollection.run(collectionId)
        clearMembers.run(collectionId)
      }

      // library_version 是快照版本（不是 DDL schema 版本），全量写每次都写；
      // 增量写也写，保证「全新库第一次保存就走增量、随后异常退出」时，
      // 下次启动 readLibrary 不会因 version 为 null 而把整库判空。
      this.db
        .prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)')
        .run('library_initialized', '1')
      this.db
        .prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)')
        .run('library_version', String(version))
      this.db
        .prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)')
        .run('library_written_at', String(now))
    })
    tx()
  }

  writeLibrary(state: LibraryState, version: number): void {
    const now = Date.now()
    const tx = this.db.transaction(() => {
      /*
       * 不再「整表 DELETE + 全量 INSERT」。
       *
       * 7,000 本规模下，一次封面宽高比回填或改个标签都要把整张 books 表
       * 删一遍再插一遍（重建索引 + 写满 WAL），主线程同步阻塞几百毫秒。
       * 改成逐行 UPSERT，再按 id 差集删掉本次快照里已经不存在的行。
       */
      const idsOf = (sql: string, column: string): Set<string> =>
        new Set(
          (this.db.prepare(sql).all() as Array<Record<string, string>>).map((row) => row[column] as string)
        )
      const knownSourceIds = idsOf('SELECT id FROM sources', 'id')
      const knownBookIds = idsOf('SELECT id FROM books', 'id')
      const knownProgressIds = idsOf('SELECT book_id FROM progress', 'book_id')
      const knownOverrideIds = idsOf('SELECT book_id FROM overrides', 'book_id')
      const knownMetaIds = idsOf('SELECT book_id FROM book_meta', 'book_id')
      const knownTagIds = idsOf('SELECT id FROM tags', 'id')
      const knownCollectionIds = idsOf('SELECT id FROM collections', 'id')

      const upsertSource = this.db.prepare(
        `INSERT INTO sources (id, kind, label, uri, created_at, last_scan_at, classifier_version, sync_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           kind = excluded.kind,
           label = excluded.label,
           uri = excluded.uri,
           created_at = excluded.created_at,
           last_scan_at = excluded.last_scan_at,
           classifier_version = excluded.classifier_version,
           sync_key = excluded.sync_key`
      )
      const sourceSyncKeys = new Map<string, string>()
      for (const source of state.sources) {
        const syncKey = source.syncKey?.trim() || defaultSourceSyncKey(source.kind, source.label)
        sourceSyncKeys.set(source.id, syncKey)
        upsertSource.run(
          source.id,
          source.kind,
          source.label,
          source.uri,
          source.createdAt,
          source.lastScanAt ?? null,
          source.classifierVersion ?? null,
          syncKey
        )
      }

      const upsertBook = this.db.prepare(BOOK_UPSERT_SQL)
      for (const book of state.books) {
        upsertBook.run(...this.bookRowValues(book, sourceSyncKeys))
      }

      const upsertProgress = this.db.prepare(
        `INSERT INTO progress (book_id, permille, page_index, char_offset, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(book_id) DO UPDATE SET
           permille = excluded.permille,
           page_index = excluded.page_index,
           char_offset = excluded.char_offset,
           updated_at = excluded.updated_at`
      )
      const deleteProgress = this.db.prepare('DELETE FROM progress WHERE book_id = ?')
      for (const book of state.books) {
        if (book.progress === null || book.progress === undefined) {
          if (knownProgressIds.has(book.id)) deleteProgress.run(book.id)
          continue
        }
        upsertProgress.run(
          book.id,
          book.progress.permille,
          book.progress.pageIndex,
          book.progress.charOffset,
          book.progress.updatedAt
        )
      }

      const upsertOverride = this.db.prepare(
        `INSERT INTO overrides (book_id, kind) VALUES (?, ?)
         ON CONFLICT(book_id) DO UPDATE SET kind = excluded.kind`
      )
      for (const [bookId, kind] of Object.entries(state.overrides)) {
        upsertOverride.run(bookId, kind)
      }

      const upsertMeta = this.db.prepare(
        `INSERT INTO book_meta (book_id, patch_json) VALUES (?, ?)
         ON CONFLICT(book_id) DO UPDATE SET patch_json = excluded.patch_json`
      )
      for (const [bookId, patch] of Object.entries(state.meta)) {
        upsertMeta.run(bookId, JSON.stringify(patch))
      }

      const upsertTag = this.db.prepare(
        `INSERT INTO tags (id, name, parent_id, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           parent_id = excluded.parent_id,
           created_at = excluded.created_at`
      )
      for (const tag of state.tags) {
        upsertTag.run(tag.id, tag.name, tag.parentId, tag.createdAt)
      }

      const upsertCollection = this.db.prepare(
        `INSERT INTO collections (id, name, description, rule_json, created_at, updated_at, parent_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           rule_json = excluded.rule_json,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at,
           parent_id = excluded.parent_id`
      )
      const clearMembers = this.db.prepare('DELETE FROM collection_books WHERE collection_id = ?')
      const insertMember = this.db.prepare(
        'INSERT INTO collection_books (collection_id, book_id, ord) VALUES (?, ?, ?)'
      )
      for (const collection of state.collections) {
        upsertCollection.run(
          collection.id,
          collection.name,
          collection.description,
          collection.rule === null ? null : JSON.stringify(collection.rule),
          collection.createdAt,
          collection.updatedAt,
          collection.parentId ?? null
        )
        // 成员表很小，整组换掉比逐条 diff 简单，也不会留下顺序错位
        clearMembers.run(collection.id)
        collection.bookIds.forEach((bookId, index) => {
          insertMember.run(collection.id, bookId, index)
        })
      }

      // ── 删掉本次快照里已不存在的行 ──────────────────────────────────
      const sourceIds = new Set(state.sources.map((source) => source.id))
      const deleteSource = this.db.prepare('DELETE FROM sources WHERE id = ?')
      for (const id of knownSourceIds) if (!sourceIds.has(id)) deleteSource.run(id)

      const bookIds = new Set(state.books.map((book) => book.id))
      const deleteBook = this.db.prepare('DELETE FROM books WHERE id = ?')
      for (const id of knownBookIds) {
        if (!bookIds.has(id)) {
          deleteBook.run(id)
          deleteProgress.run(id)
        }
      }
      for (const id of knownProgressIds) if (!bookIds.has(id)) deleteProgress.run(id)

      const deleteOverride = this.db.prepare('DELETE FROM overrides WHERE book_id = ?')
      for (const id of knownOverrideIds) if (!(id in state.overrides)) deleteOverride.run(id)
      const deleteMeta = this.db.prepare('DELETE FROM book_meta WHERE book_id = ?')
      for (const id of knownMetaIds) if (!(id in state.meta)) deleteMeta.run(id)

      const tagIds = new Set(state.tags.map((tag) => tag.id))
      const deleteTag = this.db.prepare('DELETE FROM tags WHERE id = ?')
      for (const id of knownTagIds) if (!tagIds.has(id)) deleteTag.run(id)

      const collectionIds = new Set(state.collections.map((collection) => collection.id))
      const deleteCollection = this.db.prepare('DELETE FROM collections WHERE id = ?')
      for (const id of knownCollectionIds) {
        if (collectionIds.has(id)) continue
        deleteCollection.run(id)
        clearMembers.run(id)
      }

      this.db
        .prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)')
        .run('library_initialized', '1')
      this.db
        .prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)')
        .run('library_version', String(version))
      this.db
        .prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)')
        .run('library_written_at', String(now))
    })
    tx()
  }

  /**
   * 写进度。
   *
   * @param books 要写的书。心跳 / 翻页只传发生变化的那一本，不再整表重写。
   * @param pruneMissing 全量核对：库里存在、但本次快照里已经没有的书，其进度行要删掉。
   *        传 false（单行写入）时只 UPSERT 传入的行，绝不碰别人的进度。
   */
  writeProgress(books: readonly BookItem[], pruneMissing = false): void {
    const tx = this.db.transaction(() => {
      const upsert = this.db.prepare(
        `INSERT INTO progress (book_id, permille, page_index, char_offset, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(book_id) DO UPDATE SET
           permille = excluded.permille,
           page_index = excluded.page_index,
           char_offset = excluded.char_offset,
           updated_at = excluded.updated_at`
      )
      const remove = this.db.prepare('DELETE FROM progress WHERE book_id = ?')
      const present = new Set<string>()
      for (const book of books) {
        present.add(book.id)
        if (book.progress === null || book.progress === undefined) {
          remove.run(book.id)
          continue
        }
        upsert.run(
          book.id,
          book.progress.permille,
          book.progress.pageIndex,
          book.progress.charOffset,
          book.progress.updatedAt
        )
      }
      if (pruneMissing) {
        const rows = this.db.prepare('SELECT book_id FROM progress').all() as Array<{ book_id: string }>
        for (const row of rows) {
          if (!present.has(row.book_id)) remove.run(row.book_id)
        }
      }
    })
    tx()
  }

  /** 某本书的全部页书签（按页升序）。 */
  readBookmarks(bookId: string): Array<{ pageIndex: number; title: string; createdAt: number }> {
    const rows = this.db
      .prepare('SELECT page_index, title, created_at FROM page_bookmarks WHERE book_id = ? ORDER BY page_index ASC')
      .all(bookId) as Array<{ page_index: number; title: string; created_at: number }>
    return rows.map((row) => ({ pageIndex: row.page_index, title: row.title, createdAt: row.created_at }))
  }

  /** 整份替换某本书的书签（增删都走这里：数据量很小，事务里删插最简单也最不容易错位）。 */
  writeBookmarks(
    bookId: string,
    marks: ReadonlyArray<{ pageIndex: number; title: string; createdAt: number }>
  ): void {
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM page_bookmarks WHERE book_id = ?').run(bookId)
      const insert = this.db.prepare(
        'INSERT OR REPLACE INTO page_bookmarks (book_id, page_index, title, created_at) VALUES (?, ?, ?, ?)'
      )
      for (const mark of marks) insert.run(bookId, mark.pageIndex, mark.title, mark.createdAt)
    })
    tx()
  }

  /** 书被移除后清掉它的书签，不留幽灵行。 */
  deleteBookmarks(bookIds: readonly string[]): void {
    if (bookIds.length === 0) return
    const del = this.db.prepare('DELETE FROM page_bookmarks WHERE book_id = ?')
    const tx = this.db.transaction(() => {
      for (const id of bookIds) del.run(id)
    })
    tx()
  }

  // ── 漫画页尺寸缓存 ───────────────────────────────────────────────────

  readPageSizes(bookId: string): {
    revision: string | null
    sizes: Array<{ pageIndex: number; width: number; height: number }>
  } {
    const rows = this.db
      .prepare(
        'SELECT revision, page_index, width, height FROM comic_page_sizes WHERE book_id = ? ORDER BY page_index ASC'
      )
      .all(bookId) as Array<{
      revision: string
      page_index: number
      width: number
      height: number
    }>
    return {
      revision: rows[0]?.revision ?? null,
      sizes: rows.map((row) => ({ pageIndex: row.page_index, width: row.width, height: row.height })),
    }
  }

  writePageSizes(
    bookId: string,
    revision: string,
    sizes: ReadonlyArray<{ pageIndex: number; width: number; height: number }>
  ): void {
    if (sizes.length === 0) return
    const insert = this.db.prepare(
      'INSERT OR REPLACE INTO comic_page_sizes (book_id, page_index, width, height, revision) VALUES (?, ?, ?, ?, ?)'
    )
    const clearOld = this.db.prepare(
      'DELETE FROM comic_page_sizes WHERE book_id = ? AND revision <> ?'
    )
    const tx = this.db.transaction(() => {
      // 新世代第一次写入时先清旧行：页数变少时不能留下越界页的旧宽高
      clearOld.run(bookId, revision)
      for (const size of sizes) {
        if (size.pageIndex < 0 || size.width <= 0 || size.height <= 0) continue
        insert.run(bookId, size.pageIndex, size.width, size.height, revision)
      }
    })
    tx()
  }

  deletePageSizes(bookIds: readonly string[]): void {
    if (bookIds.length === 0) return
    const del = this.db.prepare('DELETE FROM comic_page_sizes WHERE book_id = ?')
    const tx = this.db.transaction(() => {
      for (const id of bookIds) del.run(id)
    })
    tx()
  }

  // ── 标注（v8）────────────────────────────────────────────────────────

  private annotationOf(row: AnnotationRow): Annotation {
    return toAnnotation(row)
  }

  readAnnotation(id: string): Annotation | null {
    const row = this.db.prepare('SELECT * FROM annotations WHERE id = ?').get(id) as
      | AnnotationRow
      | undefined
    return row === undefined ? null : this.annotationOf(row)
  }

  readAnnotations(bookId: string, includeDeleted = false): Annotation[] {
    const sql = includeDeleted
      ? 'SELECT * FROM annotations WHERE book_id = ? ORDER BY updated_at ASC'
      : 'SELECT * FROM annotations WHERE book_id = ? AND deleted_at IS NULL ORDER BY updated_at ASC'
    return (this.db.prepare(sql).all(bookId) as AnnotationRow[]).map((row) => this.annotationOf(row))
  }

  listAllAnnotations(includeDeleted = false): Annotation[] {
    const sql = includeDeleted
      ? 'SELECT * FROM annotations ORDER BY updated_at ASC'
      : 'SELECT * FROM annotations WHERE deleted_at IS NULL ORDER BY updated_at ASC'
    return (this.db.prepare(sql).all() as AnnotationRow[]).map((row) => this.annotationOf(row))
  }

  insertAnnotation(annotation: Annotation): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO annotations
          (id, book_id, book_sync_key, kind, color, page_index, chapter_id, chapter_index,
           chapter_title, start_offset, end_offset, quote, note, rects_json, created_at,
           updated_at, deleted_at, device_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        annotation.id,
        annotation.bookId,
        annotation.bookSyncKey,
        annotation.kind,
        annotation.color,
        annotation.pageIndex,
        annotation.chapterId,
        annotation.chapterIndex,
        annotation.chapterTitle,
        annotation.startOffset,
        annotation.endOffset,
        annotation.quote,
        annotation.note,
        JSON.stringify(annotation.rects),
        annotation.createdAt,
        annotation.updatedAt,
        annotation.deletedAt,
        annotation.deviceId
      )
  }

  /** 同步落库：同 id 只接受更新的版本（updatedAt 相同按 deviceId 字典序）。 */
  applyAnnotationRows(rows: readonly Annotation[]): number {
    if (rows.length === 0) return 0
    let changed = 0
    const tx = this.db.transaction(() => {
      for (const incoming of rows) {
        const existing = this.readAnnotation(incoming.id)
        if (existing !== null) {
          if (existing.updatedAt > incoming.updatedAt) continue
          if (
            existing.updatedAt === incoming.updatedAt &&
            existing.deviceId >= incoming.deviceId
          ) {
            continue
          }
        }
        this.insertAnnotation(incoming)
        changed += 1
      }
    })
    tx()
    return changed
  }

  deleteAnnotationsForBooks(bookIds: readonly string[]): void {
    if (bookIds.length === 0) return
    const del = this.db.prepare('DELETE FROM annotations WHERE book_id = ?')
    const tx = this.db.transaction(() => {
      for (const id of bookIds) del.run(id)
    })
    tx()
  }

  /**
   * 改名 / 移动后把挂在旧书 id 上的 sidecar 改挂到新 id。
   *
   * 只改 book_id（标注顺带改书键），不动内容。覆盖 / 元信息 / 合集成员由
   * LibraryStore 标脏后走增量写（或退出时的全量 writeLibrary），不在这里处理。
   * progress 行也在这里直接改挂：增量写不重写未变化的进度，若不迁移，
   * 旧 id 的进度行会成为孤儿（新 id 上没有进度）。
   */
  rekeyBookSidecars(oldId: string, newId: string, newSyncKey: string): void {
    if (oldId === newId) return
    const tx = this.db.transaction(() => {
      this.db.prepare('UPDATE progress SET book_id = ? WHERE book_id = ?').run(newId, oldId)
      this.db.prepare('UPDATE page_bookmarks SET book_id = ? WHERE book_id = ?').run(newId, oldId)
      this.db.prepare('UPDATE comic_page_sizes SET book_id = ? WHERE book_id = ?').run(newId, oldId)
      this.db
        .prepare('UPDATE annotations SET book_id = ?, book_sync_key = ? WHERE book_id = ?')
        .run(newId, newSyncKey, oldId)
      this.db.prepare('UPDATE reading_sessions SET book_id = ? WHERE book_id = ?').run(newId, oldId)
    })
    tx()
  }

  purgeAnnotation(id: string): void {
    this.db.prepare('DELETE FROM annotations WHERE id = ?').run(id)
  }

  readSettings(): Record<string, unknown> | null {
    const row = this.db
      .prepare('SELECT value FROM app_meta WHERE key = ?')
      .get('settings_initialized') as { value: string } | undefined
    if (row?.value !== '1') return null
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{
      key: string
      value: string
    }>
    if (rows.length === 0) return {}
    const out: Record<string, unknown> = {}
    for (const item of rows) {
      try {
        out[item.key] = JSON.parse(item.value) as unknown
      } catch {
        // 单个键坏掉就跳过，不让整个设置读不出来
      }
    }
    return out
  }

  writeSettings(state: Record<string, unknown>): void {
    const tx = this.db.transaction(() => {
      // 逐键保留 updated_at：值没变的键不刷新时间，否则每次保存设置都会把
      // 云端更旧的偏好「顶成最新」，跨设备同步永远收敛不了。
      const previous = new Map<string, { value: string; updated_at: number }>()
      for (const row of this.db.prepare('SELECT key, value, updated_at FROM settings').all() as Array<{
        key: string
        value: string
        updated_at: number
      }>) {
        previous.set(row.key, { value: row.value, updated_at: row.updated_at })
      }
      this.db.prepare('DELETE FROM settings').run()
      const insert = this.db.prepare(
        'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)'
      )
      const now = Date.now()
      for (const [key, value] of Object.entries(state)) {
        if (key === 'version') continue
        const text = JSON.stringify(value)
        const before = previous.get(key)
        insert.run(key, text, before !== undefined && before.value === text ? before.updated_at : now)
      }
      this.db
        .prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)')
        .run('settings_initialized', '1')
      this.db
        .prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)')
        .run('settings_written_at', String(now))
    })
    tx()
  }

  /**
   * 按「远端时间戳」写入若干设置键。
   *
   * 同步**不能**走 `patch()`：那会把远端 2 小时前的值盖上「现在」的时间，
   * 下一次导出又比对方新，两台设备就会每轮都把同一个值互相顶来顶去。
   * 这里原样保存 `updatedAt`，值稳定、时间也稳定，几轮之后自然不再上传。
   */
  writeSettingEntries(
    entries: ReadonlyArray<{ key: string; value: unknown; updatedAt: number }>
  ): void {
    if (entries.length === 0) return
    const upsert = this.db.prepare(
      'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)'
    )
    const tx = this.db.transaction(() => {
      for (const entry of entries) {
        if (entry.key === 'version') continue
        upsert.run(entry.key, JSON.stringify(entry.value), entry.updatedAt)
      }
      this.db
        .prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)')
        .run('settings_written_at', String(Date.now()))
    })
    tx()
  }

  /** 设置表带 updated_at 的原始视图（同步用；readSettings 只给值）。 */
  readSettingsWithMeta(): Array<{ key: string; value: unknown; updatedAt: number }> {
    const rows = this.db.prepare('SELECT key, value, updated_at FROM settings').all() as Array<{
      key: string
      value: string
      updated_at: number
    }>
    const out: Array<{ key: string; value: unknown; updatedAt: number }> = []
    for (const row of rows) {
      if (row.key === 'version') continue
      try {
        out.push({ key: row.key, value: JSON.parse(row.value) as unknown, updatedAt: row.updated_at })
      } catch {
        // 坏行跳过
      }
    }
    return out
  }

  // ── 同步状态 / 墓碑（v7，不参与书库整表重写）─────────────────────────

  readSyncState(): Record<string, string> {
    const rows = this.db.prepare('SELECT key, value FROM sync_state').all() as Array<{
      key: string
      value: string
    }>
    const out: Record<string, string> = {}
    for (const row of rows) out[row.key] = row.value
    return out
  }

  writeSyncState(key: string, value: string): void {
    this.db
      .prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)')
      .run(key, value)
  }

  listTombstones(): Array<{ entity: string; key: string; deletedAt: number; deviceId: string }> {
    const rows = this.db
      .prepare('SELECT entity, entity_key, deleted_at, device_id FROM sync_tombstones')
      .all() as Array<{
      entity: string
      entity_key: string
      deleted_at: number
      device_id: string
    }>
    return rows.map((row) => ({
      entity: row.entity,
      key: row.entity_key,
      deletedAt: row.deleted_at,
      deviceId: row.device_id
    }))
  }

  /** 墓碑只增不减；同一实体键保留更晚的删除时间。 */
  addTombstone(entity: string, key: string, deletedAt: number, deviceId: string): void {
    this.db
      .prepare(
        `INSERT INTO sync_tombstones (entity, entity_key, deleted_at, device_id)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(entity, entity_key) DO UPDATE SET
           deleted_at = excluded.deleted_at,
           device_id = excluded.device_id
         WHERE excluded.deleted_at > sync_tombstones.deleted_at`
      )
      .run(entity, key, deletedAt, deviceId)
  }

  pruneTombstones(before: number): void {
    this.db.prepare('DELETE FROM sync_tombstones WHERE deleted_at < ?').run(before)
  }

  /** 全库页书签（同步导出用；按书分页读在这里没有意义）。 */
  listAllBookmarks(): Array<{ bookId: string; pageIndex: number; title: string; createdAt: number }> {
    const rows = this.db
      .prepare('SELECT book_id, page_index, title, created_at FROM page_bookmarks')
      .all() as Array<{ book_id: string; page_index: number; title: string; created_at: number }>
    return rows.map((row) => ({
      bookId: row.book_id,
      pageIndex: row.page_index,
      title: row.title,
      createdAt: row.created_at
    }))
  }

  // ── 阅读会话（v7）────────────────────────────────────────────────────

  insertReadingSessions(
    rows: ReadonlyArray<{
      id: string
      bookSyncKey: string
      bookId: string | null
      startedAt: number
      endedAt: number
      seconds: number
      pagesRead: number
      deviceId: string
    }>
  ): number {
    if (rows.length === 0) return 0
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO reading_sessions
        (id, book_sync_key, book_id, started_at, ended_at, seconds, pages_read, device_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    let added = 0
    const tx = this.db.transaction(() => {
      for (const row of rows) {
        const result = insert.run(
          row.id,
          row.bookSyncKey,
          row.bookId,
          row.startedAt,
          row.endedAt,
          row.seconds,
          row.pagesRead,
          row.deviceId
        )
        added += result.changes
      }
    })
    tx()
    return added
  }

  listReadingSessions(
    since: number,
    limit = 5000
  ): Array<{
    id: string
    bookSyncKey: string
    bookId: string | null
    startedAt: number
    endedAt: number
    seconds: number
    pagesRead: number
    deviceId: string
  }> {
    const rows = this.db
      .prepare(
        `SELECT * FROM reading_sessions WHERE started_at >= ?
         ORDER BY started_at DESC LIMIT ?`
      )
      .all(since, limit) as Array<{
      id: string
      book_sync_key: string
      book_id: string | null
      started_at: number
      ended_at: number
      seconds: number
      pages_read: number
      device_id: string
    }>
    return rows.map((row) => ({
      id: row.id,
      bookSyncKey: row.book_sync_key,
      bookId: row.book_id,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      seconds: row.seconds,
      pagesRead: row.pages_read,
      deviceId: row.device_id
    }))
  }

  /**
   * 全量汇总（不限时间窗）。
   *
   * 统计页的「累计阅读」必须真的是累计：如果只 SUM 最近 365 天，
   * 用满一年后这个数字会突然不再增长，用户会以为统计坏了。
   */
  readingTotals(): { seconds: number; sessions: number } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS sessions, COALESCE(SUM(seconds), 0) AS seconds
         FROM reading_sessions`
      )
      .get() as { sessions: number; seconds: number }
    return { seconds: row.seconds, sessions: row.sessions }
  }

  /**
   * 按书聚合累计阅读时长与最后阅读时间。
   *
   * 续读页每张卡都要显示「读了多久」，不能在渲染层做 N 次全量统计；
   * 这里一次 GROUP BY 拿全库，IPC 只传 `{ bookId, seconds, lastAt }`。
   * `book_id` 为空的跨设备会话无法映射到本机书目，直接排除。
   */
  readingBookTotals(): Array<{ bookId: string; seconds: number; lastAt: number }> {
    const rows = this.db
      .prepare(
        `SELECT book_id, COALESCE(SUM(seconds), 0) AS seconds, MAX(ended_at) AS last_at
         FROM reading_sessions
         WHERE book_id IS NOT NULL
         GROUP BY book_id`
      )
      .all() as Array<{ book_id: string; seconds: number; last_at: number }>
    return rows.map((row) => ({
      bookId: row.book_id,
      seconds: row.seconds,
      lastAt: row.last_at
    }))
  }

  /**
   * 按本机时区分日聚合。
   *
   * 热力图只要 365 个桶，没必要把几万行会话搬进 JS 再 Map 求和；
   * `date(started_at/1000,'unixepoch','localtime')` 在 SQLite 里直接按本地日历切日，
   * 与 `dayKeyOf()`（JS 本地时区）口径一致。
   */
  readingDailyTotals(
    since: number
  ): Array<{ date: string; seconds: number; sessions: number }> {
    const rows = this.db
      .prepare(
        `SELECT date(started_at / 1000, 'unixepoch', 'localtime') AS day,
                COALESCE(SUM(seconds), 0) AS seconds,
                COUNT(*) AS sessions
         FROM reading_sessions
         WHERE started_at >= ?
         GROUP BY day
         ORDER BY day ASC`
      )
      .all(since) as Array<{ day: string; seconds: number; sessions: number }>
    return rows.map((row) => ({ date: row.day, seconds: row.seconds, sessions: row.sessions }))
  }

  /** 只看某时刻之后的阅读秒数（心跳判断今日目标用，别跑整表聚合）。 */
  readingSecondsSince(since: number): number {
    const row = this.db
      .prepare('SELECT COALESCE(SUM(seconds), 0) AS n FROM reading_sessions WHERE started_at >= ?')
      .get(since) as { n: number }
    return row.n
  }

  // ── 阅读目标 / 成就（v9）──────────────────────────────────────────────

  readReadingGoal(): { dailyMinutes: number; updatedAt: number } | null {
    const row = this.db
      .prepare('SELECT daily_minutes, updated_at FROM reading_goal WHERE id = 1')
      .get() as { daily_minutes: number; updated_at: number } | undefined
    if (row === undefined) return null
    return { dailyMinutes: row.daily_minutes, updatedAt: row.updated_at }
  }

  writeReadingGoal(dailyMinutes: number, at = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO reading_goal (id, daily_minutes, updated_at) VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET daily_minutes = excluded.daily_minutes,
           updated_at = excluded.updated_at`
      )
      .run(dailyMinutes, at)
  }

  readAchievements(): Array<{ id: string; unlockedAt: number; progress: number }> {
    const rows = this.db
      .prepare('SELECT id, unlocked_at, progress FROM reading_achievements')
      .all() as Array<{ id: string; unlocked_at: number; progress: number }>
    return rows.map((row) => ({ id: row.id, unlockedAt: row.unlocked_at, progress: row.progress }))
  }

  unlockAchievement(id: string, progress: number, at = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO reading_achievements (id, unlocked_at, progress) VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET progress = MAX(progress, excluded.progress)`
      )
      .run(id, at, progress)
  }

  countAnnotations(): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM annotations WHERE deleted_at IS NULL')
      .get() as { count: number }
    return row.count
  }

  /** `VACUUM INTO` 生成一致性快照；调用前由上层 flush 防抖写。 */
  vacuumInto(filePath: string): void {
    const target = path.resolve(filePath)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    if (fs.existsSync(target)) fs.rmSync(target, { force: true })
    const escaped = target.replace(/'/g, "''")
    this.db.exec(`VACUUM INTO '${escaped}'`)
  }

  close(): void {
    try {
      this.db.close()
    } catch {
      // 窗口关闭时连接已经断掉不算错误
    }
  }
}

/**
 * 测试沙箱兼容：只对临时目录回写旧的 JSON 快照。
 *
 * 生产数据目录（dist/win-unpacked/data、用户自定义目录）永远不会生成 JSON；
 * `.tmp/` 与系统 Temp 下的 QA 数据要靠它继续给老断言读，不能把测试设施和生产
 * 存储混为一谈。
 */
export function shouldMirrorDebugJson(dataDir: string): boolean {
  const normalized = path.resolve(dataDir).toLowerCase().replace(/\\/g, '/')
  return normalized.includes('/.tmp/') || normalized.includes('/temp/')
}

