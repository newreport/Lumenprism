/**
 * 续读性能沙箱：300 本在读 + 1,500 本读完。
 *
 * 只写 `.tmp/perf-*`，不碰正式 data/，也不造真实书文件。续读页只读书目与进度，
 * 封面留空即可复现「先出骨架卡」的路径。
 *
 * 跑法：
 *   npm run sqlite:node     # prepare/seed 在 Node 里跑，必须用 Node ABI
 *   npm run perf:seed
 *   npm run sqlite:electron # 量测在 Electron 里跑，换回 Electron ABI
 *   npm run perf:continue
 */
const fs = require('node:fs')
const path = require('node:path')
const Database = require('better-sqlite3')

const REPO = path.resolve(__dirname, '..')
const DATA = path.join(REPO, '.tmp', 'perf-data')
const SRC = path.join(REPO, '.tmp', 'perf-src')
const USERDATA = path.join(REPO, '.tmp', 'perf-userdata')
const MANIFEST = path.join(REPO, '.tmp', 'perf-manifest.json')

const READING = 300
const FINISHED = 1500
const SOURCE_ID = 'perf-source'
const NOW = Date.now()
const PLACEHOLDER_COVER = 'covers/perf-cover.png'
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64'
)

for (const target of [DATA, SRC, USERDATA]) {
  fs.mkdirSync(target, { recursive: true })
}
fs.mkdirSync(path.join(DATA, 'covers'), { recursive: true })
fs.writeFileSync(path.join(DATA, PLACEHOLDER_COVER), PNG_1X1)
fs.writeFileSync(path.join(SRC, 'README.txt'), '性能沙箱占位；续读页不读原始书文件。\n', 'utf8')
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ continuousScope: 'group' }, null, 2), 'utf8')

const dbPath = path.join(DATA, 'lumenprism.db')
for (const suffix of ['', '-wal', '-shm']) {
  fs.rmSync(`${dbPath}${suffix}`, { force: true })
}

const db = new Database(dbPath)
db.pragma('journal_mode = WAL')
db.pragma('synchronous = NORMAL')
db.pragma('foreign_keys = OFF')
db.exec(fs.readFileSync(path.join(REPO, 'docs', 'schema.sql'), 'utf8'))

const insertSource = db.prepare(
  `INSERT INTO sources (id, kind, label, uri, created_at, last_scan_at, classifier_version, sync_key)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
)
insertSource.run(SOURCE_ID, 'local', '性能沙箱', 'D:\\library', NOW, NOW, 11, 'perf-source')

const insertBook = db.prepare(
  `INSERT INTO books (
     id, source_id, uri, rel_path, title, format, kind, confidence, needs_confirm,
     evidence_json, overridden, auto_kind, size_bytes, mtime, group_path,
     tags_json, tag_ids_json, author, series, status, folder_name_parsed, series_index,
     page_count, cover_path, cover_aspect, added_at, favorite, cover_custom,
     sync_key, user_updated_at, archived, rating, review, reading_status, manual_order
   ) VALUES (
     @id, @sourceId, @uri, @relPath, @title, 'epub', 'novel', 1, 0,
     '[]', 0, NULL, 4096, @mtime, @groupPath,
     '[]', '[]', @author, NULL, 'ongoing', 0, NULL,
     320, @coverPath, 0.75, @addedAt, 0, NULL,
     NULL, 0, 0, NULL, NULL, @readingStatus, NULL
   )`
)
const insertProgress = db.prepare(
  `INSERT INTO progress (book_id, permille, page_index, char_offset, updated_at)
   VALUES (?, ?, ?, ?, ?)`
)

const seed = db.transaction(() => {
  for (let index = 0; index < READING + FINISHED; index += 1) {
    const finished = index >= READING
    const serial = String(index + 1).padStart(4, '0')
    const id = `perf${String(index + 1).padStart(12, '0')}`
    insertBook.run({
      id,
      sourceId: SOURCE_ID,
      uri: `D:\\library\\books\\perf-${serial}.epub`,
      relPath: `books/perf-${serial}.epub`,
      title: `性能样本 ${serial}`,
      mtime: NOW - index * 1000,
      groupPath: 'books',
      author: `作者 ${String((index % 40) + 1).padStart(2, '0')}`,
      addedAt: NOW - index * 1000,
      coverPath: PLACEHOLDER_COVER,
      readingStatus: finished ? 'finished' : 'reading'
    })

    if (finished) {
      insertProgress.run(id, 1000, 320, 0, NOW - 6 * 3600_000 - index * 1000)
    } else {
      const permille = 80 + (index % 8) * 100
      insertProgress.run(id, permille, Math.round((320 * permille) / 1000), 0, NOW - index * 1000)
    }
  }
  db.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run('library_initialized', '1')
  db.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run('library_version', '9')
})
seed()
db.close()

const manifest = {
  generatedAt: new Date(NOW).toISOString(),
  dataDir: '.tmp/perf-data',
  sourceDir: '.tmp/perf-src',
  userDataDir: '.tmp/perf-userdata',
  sourceId: SOURCE_ID,
  reading: READING,
  finished: FINISHED,
  total: READING + FINISHED
}
fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2), 'utf8')

console.log(
  `[perf] 沙箱就绪：${READING} 本在读 + ${FINISHED} 本读完 = ${READING + FINISHED} 本；` +
    `data=${path.relative(REPO, DATA)}`
)
