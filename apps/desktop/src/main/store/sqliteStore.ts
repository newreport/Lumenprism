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
  BookItem,
  BookKind,
  BookMetaPatch,
  Collection,
  SourceRecord,
  TagNode
} from '@reader/core'

export const DATABASE_FILE = 'lumenprism.db'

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
}

interface ProgressRow {
  book_id: string
  permille: number
  page_index: number
  char_offset: number
  updated_at: number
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
    `)
    // ── 老库补列（新库由上面的 CREATE 建出来时还没有这几列，这里统一补）──
    ensureColumn(this.db, 'books', 'favorite', 'INTEGER NOT NULL DEFAULT 0')
    ensureColumn(this.db, 'books', 'cover_custom', 'INTEGER')
    ensureColumn(this.db, 'collections', 'parent_id', 'TEXT')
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
    }>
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
        addedAt: row.added_at,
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
        classifierVersion: row.classifier_version ?? undefined
      })),
      books,
      overrides,
      meta,
      tags,
      collections
    }
  }

  writeLibrary(state: LibraryState, version: number): void {
    const now = Date.now()
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM sources').run()
      this.db.prepare('DELETE FROM books').run()
      this.db.prepare('DELETE FROM progress').run()
      this.db.prepare('DELETE FROM overrides').run()
      this.db.prepare('DELETE FROM book_meta').run()
      this.db.prepare('DELETE FROM tags').run()
      this.db.prepare('DELETE FROM collections').run()
      this.db.prepare('DELETE FROM collection_books').run()

      const insertSource = this.db.prepare(
        `INSERT INTO sources (id, kind, label, uri, created_at, last_scan_at, classifier_version)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      for (const source of state.sources) {
        insertSource.run(
          source.id,
          source.kind,
          source.label,
          source.uri,
          source.createdAt,
          source.lastScanAt ?? null,
          source.classifierVersion ?? null
        )
      }

      const insertBook = this.db.prepare(
        `INSERT INTO books (
          id, source_id, uri, rel_path, title, format, kind, confidence, needs_confirm,
          evidence_json, overridden, auto_kind, size_bytes, mtime, group_path,
          tags_json, tag_ids_json, author, series, status, folder_name_parsed,
          series_index, page_count, cover_path, cover_aspect, added_at, favorite, cover_custom
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const book of state.books) {
        insertBook.run(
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
          book.coverCustom ?? null
        )
      }

      const insertProgress = this.db.prepare(
        `INSERT INTO progress (book_id, permille, page_index, char_offset, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      for (const book of state.books) {
        if (book.progress === null || book.progress === undefined) continue
        insertProgress.run(
          book.id,
          book.progress.permille,
          book.progress.pageIndex,
          book.progress.charOffset,
          book.progress.updatedAt
        )
      }

      const insertOverride = this.db.prepare(
        'INSERT INTO overrides (book_id, kind) VALUES (?, ?)'
      )
      for (const [bookId, kind] of Object.entries(state.overrides)) {
        insertOverride.run(bookId, kind)
      }

      const insertMeta = this.db.prepare(
        'INSERT INTO book_meta (book_id, patch_json) VALUES (?, ?)'
      )
      for (const [bookId, patch] of Object.entries(state.meta)) {
        insertMeta.run(bookId, JSON.stringify(patch))
      }

      const insertTag = this.db.prepare(
        'INSERT INTO tags (id, name, parent_id, created_at) VALUES (?, ?, ?, ?)'
      )
      for (const tag of state.tags) {
        insertTag.run(tag.id, tag.name, tag.parentId, tag.createdAt)
      }

      const insertCollection = this.db.prepare(
        `INSERT INTO collections (id, name, description, rule_json, created_at, updated_at, parent_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      const insertMember = this.db.prepare(
        'INSERT INTO collection_books (collection_id, book_id, ord) VALUES (?, ?, ?)'
      )
      for (const collection of state.collections) {
        insertCollection.run(
          collection.id,
          collection.name,
          collection.description,
          collection.rule === null ? null : JSON.stringify(collection.rule),
          collection.createdAt,
          collection.updatedAt,
          collection.parentId ?? null
        )
        collection.bookIds.forEach((bookId, index) => {
          insertMember.run(collection.id, bookId, index)
        })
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

  writeProgress(books: readonly BookItem[]): void {
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM progress').run()
      const insert = this.db.prepare(
        `INSERT INTO progress (book_id, permille, page_index, char_offset, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      for (const book of books) {
        if (book.progress === null || book.progress === undefined) continue
        insert.run(
          book.id,
          book.progress.permille,
          book.progress.pageIndex,
          book.progress.charOffset,
          book.progress.updatedAt
        )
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
      this.db.prepare('DELETE FROM settings').run()
      const insert = this.db.prepare(
        'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)'
      )
      const now = Date.now()
      for (const [key, value] of Object.entries(state)) {
        insert.run(key, JSON.stringify(value), now)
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

