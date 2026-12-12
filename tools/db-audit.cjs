/**
 * 一次性体检：库规模、高频查询的执行计划、索引用量猜测。
 * 只读打开 `.tmp/perf/r2/db-copy.db`（真库副本），绝不碰 data/ 原件。
 * 用法（先 npm run sqlite:node）：node tools/db-audit.cjs [dbPath]
 */
const path = require('node:path')
const Database = require(path.join(__dirname, '..', 'node_modules', 'better-sqlite3'))

const dbPath = process.argv[2] || path.join(__dirname, '..', '.tmp', 'perf', 'r2', 'db-copy.db')
const db = new Database(dbPath, { readonly: true })

const q = (sql) => db.prepare(sql).all()
const one = (sql) => db.prepare(sql).get()

console.log('--- pragmas ---')
for (const p of ['journal_mode', 'synchronous', 'cache_size', 'temp_store', 'page_size', 'mmap_size']) {
  console.log(p, '=', JSON.stringify(one(`PRAGMA ${p}`)))
}

console.log('\n--- 表行数 ---')
const tables = q("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
for (const { name } of tables) {
  const c = one(`SELECT COUNT(*) AS c FROM "${name}"`).c
  if (c > 0) console.log(name.padEnd(24), c)
}

console.log('\n--- 索引 ---')
for (const r of q("SELECT name, tbl_name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL ORDER BY tbl_name, name")) {
  console.log(r.tbl_name.padEnd(20), r.name)
}

console.log('\n--- 执行计划 ---')
const plans = {
  'books by source': "EXPLAIN QUERY PLAN SELECT * FROM books WHERE source_id = 'x'",
  'books by relPath': "EXPLAIN QUERY PLAN SELECT * FROM books WHERE source_id = 'x' AND rel_path = 'y'",
  'books all order': 'EXPLAIN QUERY PLAN SELECT * FROM books ORDER BY added_at DESC',
  'annotations by book': "EXPLAIN QUERY PLAN SELECT * FROM annotations WHERE book_id = 'x'",
  'sessions latest': 'EXPLAIN QUERY PLAN SELECT * FROM reading_sessions ORDER BY started_at DESC LIMIT 20'
}
for (const [label, sql] of Object.entries(plans)) {
  try {
    console.log(label, '->', q(sql).map((r) => r.detail).join(' | '))
  } catch (err) {
    console.log(label, '-> ERROR', err.message)
  }
}

console.log('\n--- 集合/标签热度 ---')
for (const sql of [
  'SELECT COUNT(*) AS c FROM book_tags',
  'SELECT COUNT(*) AS c FROM collection_books',
  'SELECT COUNT(*) AS c FROM reading_sessions',
  'SELECT COUNT(*) AS c FROM annotations'
]) {
  try {
    console.log(sql, '=>', one(sql).c)
  } catch (err) {
    console.log(sql, '=> ERROR', err.message)
  }
}

db.close()
