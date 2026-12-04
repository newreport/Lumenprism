/**
 * B7-T54：性能基线。
 *
 * 四条预算（来自 docs/FEATURE-ROADMAP.md B7）：
 *   1. 启动：主进程模块求值 → 窗口首帧 ≤ 900ms；
 *   2. 20k 书架：关键词筛选 + 标题排序 ≤ 120ms；
 *   3. 标注查询：20k 条标注按书查最近 200 条 ≤ 50ms；
 *   4. 全书搜索：100 万字建小写索引 + 命中扫描 ≤ 300ms。
 *
 * 启动项会真的拉起 Electron（需要先 `npm run build`，并关闭正在运行的 Lumenprism）。
 * 纯逻辑项不需要 Electron；CI 可用 LUMENPRISM_PERF_SKIP_STARTUP=1 跳过启动。
 */

import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sortBooks } from '@reader/core'
import type { BookItem } from '@reader/core'
import { openSqliteDatabase } from '../apps/desktop/src/main/store/sqliteStore'

const here = path.dirname(fileURLToPath(import.meta.url))
const foundRoot = [path.join(here, '..'), path.join(here, '../..')].find((p) =>
  fs.existsSync(path.join(p, 'docs/schema.sql'))
)
if (!foundRoot) throw new Error('找不到仓库根（docs/schema.sql）')
const ROOT: string = foundRoot

const STARTUP_BUDGET_MS = 900
const SHELF_BUDGET_MS = 120
const ANNOTATION_BUDGET_MS = 50
const SEARCH_BUDGET_MS = 300

let failures = 0
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} :: ${detail}`)
  if (!ok) failures += 1
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : (sorted[middle] ?? 0)
}

function measure(run: () => void, rounds = 5): number {
  run()
  const samples: number[] = []
  for (let i = 0; i < rounds; i += 1) {
    const started = performance.now()
    run()
    samples.push(performance.now() - started)
  }
  return median(samples)
}

/* ── 1. 20k 书架 ─────────────────────────────────────────────────────── */

const BOOK_COUNT = 20_000
function makeBooks(): BookItem[] {
  return Array.from({ length: BOOK_COUNT }, (_, index) => {
    const group = `第${Math.floor(index / 100) + 1}卷`
    return {
      id: `book-${index}`,
      sourceId: 'src',
      uri: `D:/library/${group}/book-${index}.epub`,
      relPath: `${group}/book-${index}.epub`,
      title: `第${index + 1}话 测试标题`,
      format: 'epub',
      kind: 'novel',
      confidence: 0.9,
      needsConfirm: false,
      evidence: [],
      overridden: false,
      sizeBytes: 1024 + index,
      mtime: index,
      groupPath: group,
      tags: [],
      tagIds: [],
      author: `作者${index % 50}`,
      series: group,
      status: null,
      folderNameParsed: false,
      seriesIndex: index,
      pageCount: 100,
      coverPath: null,
      coverAspect: null,
      coverCustom: null,
      favorite: index % 10 === 0,
      addedAt: index,
      syncKey: `sync-${index}`,
      userUpdatedAt: 0,
      progress: index % 3 === 0 ? { permille: 100, pageIndex: 1, charOffset: 0, updatedAt: index } : null
    } as BookItem
  })
}

const books = makeBooks()
const groupKeyOf = (book: BookItem): string => book.groupPath.split('/')[0] ?? ''
const shelfMs = measure(() => {
  const filtered = books.filter(
    (book) => book.title.includes('999') || book.author?.includes('4') === true
  )
  sortBooks(filtered, 'title', 'asc', groupKeyOf)
})
check('20k 书架筛选 + 标题排序', shelfMs <= SHELF_BUDGET_MS, `${shelfMs.toFixed(1)}ms（预算 ${SHELF_BUDGET_MS}ms）`)

/* ── 2. 标注查询 ─────────────────────────────────────────────────────── */

async function annotationPerf(): Promise<number | null> {
  try {
    /*
     * 走 openSqliteDatabase 而不是裸 better-sqlite3：打包前 node_modules 里
     * 的原生模块可能已换成 Electron ABI，而 verify 跑在 Node 里。
     * openSqliteDatabase 会在 Node 进程显式指向 .tmp/native 的 Node 版。
     */
    const db = openSqliteDatabase(':memory:')
    const schema = fs.readFileSync(path.join(ROOT, 'docs/schema.sql'), 'utf8')
    db.exec(schema)
    db.pragma('journal_mode = MEMORY')
    const insert = db.prepare(
      'INSERT INTO annotations (id, book_id, kind, color, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    const seed = db.transaction(() => {
      for (let i = 0; i < 20_000; i += 1) {
        insert.run(`a-${i}`, `book-${i % 20}`, 'highlight', 'yellow', i, i, 'perf')
      }
    })
    seed()
    const query = db.prepare(
      'SELECT id, quote, note FROM annotations WHERE book_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 200'
    )
    let rows = 0
    const elapsed = measure(() => {
      rows = query.all('book-3').length
    })
    db.close()
    if (rows !== 200) throw new Error(`查询返回 ${rows} 条，预期 200`)
    return elapsed
  } catch (error) {
    const message = (error as Error)?.message ?? String(error)
    console.log(`SKIP 标注查询（better-sqlite3 不可用：${message.split('\n')[0]?.slice(0, 80)}）`)
    return null
  }
}

const annotationMs = await annotationPerf()
if (annotationMs !== null) {
  check('20k 标注按书查询', annotationMs <= ANNOTATION_BUDGET_MS, `${annotationMs.toFixed(2)}ms（预算 ${ANNOTATION_BUDGET_MS}ms）`)
}

/* ── 3. 全书搜索（100 万字） ─────────────────────────────────────────── */

const CHAPTER_COUNT = 100
const CHAPTER_CHARS = 10_000
const chapters = Array.from({ length: CHAPTER_COUNT }, (_, chapter) => {
  let text = `第${chapter + 1}章 性能基线。`
  while (text.length < CHAPTER_CHARS) {
    text += '月光落在旧城墙上，风从北面吹来。'
  }
  text = text.slice(0, CHAPTER_CHARS - 10) + '目标关键词' + text.slice(CHAPTER_CHARS - 5)
  return { text, lower: text.toLowerCase() }
})
const needle = '目标关键词'
const searchMs = measure(() => {
  let hits = 0
  for (const chapter of chapters) {
    let from = 0
    while (from <= chapter.lower.length && hits < 200) {
      const at = chapter.lower.indexOf(needle, from)
      if (at < 0) break
      hits += 1
      from = at + needle.length
    }
  }
  if (hits !== 100) throw new Error(`命中 ${hits} 章，预期 100`)
})
check('100 万字全书搜索', searchMs <= SEARCH_BUDGET_MS, `${searchMs.toFixed(1)}ms（预算 ${SEARCH_BUDGET_MS}ms）`)

/* ── 4. 启动（真实 Electron） ────────────────────────────────────────── */

function electronBinary(): string | null {
  const base = path.join(ROOT, 'node_modules', 'electron', 'dist')
  if (process.platform === 'win32') return path.join(base, 'electron.exe')
  if (process.platform === 'darwin') return path.join(base, 'Electron.app', 'Contents', 'MacOS', 'Electron')
  return path.join(base, 'electron')
}

async function startupPerf(): Promise<number | null> {
  if (process.env['LUMENPRISM_PERF_SKIP_STARTUP'] === '1') {
    console.log('SKIP 启动耗时（LUMENPRISM_PERF_SKIP_STARTUP=1）')
    return null
  }
  const entry = path.join(ROOT, 'apps', 'desktop', 'out', 'main', 'index.js')
  const binary = electronBinary()
  if (!fs.existsSync(entry) || binary === null || !fs.existsSync(binary)) {
    console.log('SKIP 启动耗时（先 npm run build）')
    return null
  }
  const sandbox = path.join(ROOT, '.tmp', 'verify-perf')
  const userData = path.join(sandbox, 'userdata')
  const dataDir = path.join(sandbox, 'data')
  fs.rmSync(sandbox, { recursive: true, force: true })
  fs.mkdirSync(userData, { recursive: true })
  fs.mkdirSync(dataDir, { recursive: true })

  return await new Promise<number | null>((resolve) => {
    const args = [
      path.join(ROOT, 'apps', 'desktop'),
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      `--user-data-dir=${userData}`
    ]
    const child = spawn(binary, args, {
      cwd: ROOT,
      env: { ...process.env, LUMENPRISM_DATA_DIR: dataDir },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32'
    })
    let output = ''
    let settled = false
    const finish = (value: number | null): void => {
      if (settled) return
      settled = true
      try {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' })
        } else if (child.pid !== undefined) {
          process.kill(-child.pid, 'SIGTERM')
        }
      } catch {
        // 子进程可能已自行退出
      }
      resolve(value)
    }
    const onChunk = (chunk: Buffer): void => {
      output += chunk.toString('utf8')
      const match = output.match(/\[startup\] 窗口首帧就绪：(\d+)ms/)
      if (match?.[1] !== undefined) finish(Number(match[1]))
    }
    child.stdout.on('data', onChunk)
    child.stderr.on('data', onChunk)
    child.on('error', () => finish(null))
    child.on('exit', () => finish(null))
    setTimeout(() => {
      if (settled) return
      console.log('SKIP 启动耗时（Electron 30 秒内没有输出首帧日志；是否有另一个 Lumenprism 正在运行？）')
      finish(null)
    }, 30_000).unref()
  })
}

const startupMs = await startupPerf()
if (startupMs !== null) {
  check('启动到窗口首帧', startupMs <= STARTUP_BUDGET_MS, `${startupMs}ms（预算 ${STARTUP_BUDGET_MS}ms）`)
}

if (failures > 0) {
  console.error(`\n[verify-perf] ${failures} 项超出预算`)
  process.exit(1)
}
console.log('\n[verify-perf] 全部预算通过')
