-- Lumenprism 数据库 DDL：`lumenprism.db`（本仓库唯一一份，schema v8 · 2026-12）。
--
-- 真值是 apps/desktop/src/main/store/sqliteStore.ts；本文件是它的逐语句镜像，
-- `npm run verify:schema` 保证两者一致。改动顺序：先改 sqliteStore.ts，再同步本文件。
-- 本文件只服务 Windows 桌面端，不再向其他平台分发拷贝。列级说明见同目录 SCHEMA.md。
--
-- 本文件只含 DDL。连接级设置由应用在打开连接时设置：
--   journal_mode = WAL；synchronous = NORMAL；foreign_keys = OFF。
-- 表里没有任何外键 / UNIQUE 约束：删书、删源时由应用层清理关联行。
-- PRAGMA user_version 由应用自己维护；本应用写出的文件通常为 0，schema 版本以 app_meta.library_version 为准。
--
-- v7 新增 sync_* / reading_sessions 与 sources.sync_key、books.sync_key / user_updated_at：
-- 它们服务跨设备同步（WebDAV 单文件合并），不改变书目与阅读行为。同步协议见 SCHEMA.md §5。

PRAGMA user_version = 1;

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
  classifier_version INTEGER,
  sync_key TEXT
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
  added_at INTEGER NOT NULL,
  favorite INTEGER NOT NULL DEFAULT 0,
  cover_custom INTEGER,
  sync_key TEXT,
  user_updated_at INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  rating INTEGER,
  review TEXT,
  reading_status TEXT,
  manual_order REAL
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
  updated_at INTEGER NOT NULL,
  parent_id TEXT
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

-- 漫画页尺寸缓存：只由后台按图片文件头解析写入，用于首屏排版宽高比。
-- revision 是写入时的书文件身份（体积 + mtime + 页数）；文件被替换后整本作废重算。
-- 不参与同步；书被移除时随书清理。
CREATE TABLE IF NOT EXISTS comic_page_sizes (
  book_id TEXT NOT NULL,
  page_index INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  revision TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (book_id, page_index)
);

-- ── 标注（v8）────────────────────────────────────────────────────────────
-- 小说：chapter_id + 章节内扁平字符偏移；PDF/漫画：page_index + rects_json。
-- 删除写 deleted_at，同步时作为墓碑；quote 只存用户选中的片段，不存全书。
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

-- ── 跨设备同步（v7）──────────────────────────────────────────────────────
-- 同步状态是覆盖型元信息，不参与书库整表重写。
CREATE TABLE IF NOT EXISTS sync_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 删除墓碑：删除动作本身要被同步，不能靠「对方没有这条」推断。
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

-- ── 阅读目标与成就（v9）──────────────────────────────────────────────────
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
