/**
 * 数据目录迁移：复制 + 校验。
 *
 * 铁律：**绝不删除用户数据**。这里只做三件事：
 *  1. 把当前 SQLite 库留档到旧目录的 backups/（旧 JSON 库仍按 JSON 备份）；
 *  2. 用 SQLite backup API 把 lumenprism.db 与 covers/ 复制到新目录；
 *  3. 逐项校验复制结果。
 *
 * 切换指针由 IPC 层负责 —— 迁移函数不知道 userData 在哪，
 * 也因此不会出现「复制一半就把指针改掉」的窗口期。
 *
 * 失败处理：只回收**本次写入**的文件，旧目录一个字节都不动。
 */

import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import { openSqliteDatabase } from './sqliteStore'
import type { MigrationProgress, MigrationResult } from '../../shared/ipc'

const DATABASE_FILE = 'lumenprism.db'
const LIBRARY_FILE = 'library.json'
const PROGRESS_FILE = 'progress.json'
const COVERS_DIR = 'covers'
const BACKUPS_DIR = 'backups'
const PROGRESS_FILE_STEP = 20
const PROGRESS_INTERVAL_MS = 100
const PROBE_PREFIX = '.lumenprism-write-probe-'

export interface MigrateOptions {
  fromDir: string
  toDir: string
  onProgress: (progress: MigrationProgress) => void
}

interface CopyItem {
  source: string
  target: string
  relPath: string
  size: number
  /** SQLite 不能按普通文件复制：要用 backup API 把 WAL 一起定格 */
  sqlite?: boolean
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message
  return String(error)
}

/** child 是否等于 parent 或位于 parent 之内（跨盘时 relative 会带盘符，天然不匹配）。 */
function isWithin(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  if (relative === '') return true
  if (relative.startsWith('..')) return false
  return !path.isAbsolute(relative)
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

async function fileSize(filePath: string): Promise<number | null> {
  try {
    const stats = await fsp.stat(filePath)
    return stats.isFile() ? stats.size : null
  } catch {
    return null
  }
}

async function readdirFiles(dir: string): Promise<{ name: string; size: number }[]> {
  let dirents
  try {
    dirents = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const files: { name: string; size: number }[] = []
  for (const dirent of dirents) {
    if (!dirent.isFile()) continue
    const stats = await fileSize(path.join(dir, dirent.name))
    if (stats === null) continue
    files.push({ name: dirent.name, size: stats })
  }
  return files
}

async function countJsonBooks(filePath: string): Promise<number | null> {
  try {
    const text = await fsp.readFile(filePath, 'utf8')
    const parsed = JSON.parse(text) as unknown
    if (typeof parsed !== 'object' || parsed === null) return null
    const books = (parsed as Record<string, unknown>)['books']
    return Array.isArray(books) ? books.length : null
  } catch {
    return null
  }
}

/** 用 SQLite 自己的备份接口复制，保证 WAL 里的最新进度也一起过去。 */
async function backupDatabase(source: string, target: string): Promise<void> {
  const db = openSqliteDatabase(source, { readonly: true })
  try {
    await db.backup(target)
  } finally {
    db.close()
  }
}

function countDatabaseBooks(file: string): number | null {
  try {
    const db = openSqliteDatabase(file, { readonly: true })
    try {
      const row = db.prepare('SELECT COUNT(*) AS count FROM books').get() as
        | { count: number }
        | undefined
      return row?.count ?? null
    } finally {
      db.close()
    }
  } catch {
    return null
  }
}

async function assertTargetUsable(fromDir: string, toDir: string): Promise<void> {
  if (fromDir.toLowerCase() === toDir.toLowerCase()) {
    throw new Error('目标目录与当前数据目录相同，无需迁移')
  }
  if (isWithin(fromDir, toDir) || isWithin(toDir, fromDir)) {
    throw new Error('目标目录不能与当前数据目录互相包含，请换一个独立的目录')
  }

  await fsp.mkdir(toDir, { recursive: true })

  const existingLibrary = path.join(toDir, LIBRARY_FILE)
  if (
    (await fileSize(existingLibrary)) !== null ||
    (await fileSize(path.join(toDir, DATABASE_FILE))) !== null
  ) {
    throw new Error('目标目录已存在书库数据，请先清空或换一个空目录')
  }

  // 只把「真正的封面」当成占用：covers/.compact-v3 这类点开头的标记文件是应用自己
  // 留下的元数据，被它挡在门外会让「搬到程序目录」在第二次使用时必然失败。
  const existingCovers = (await readdirFiles(path.join(toDir, COVERS_DIR))).filter(
    (file) => !file.name.startsWith('.'),
  )
  if (existingCovers.length > 0) {
    throw new Error('目标目录已存在封面缓存，请先清空或换一个空目录')
  }

  const probe = path.join(toDir, `${PROBE_PREFIX}${Date.now()}.tmp`)
  try {
    await fsp.writeFile(probe, 'probe', 'utf8')
    await fsp.unlink(probe)
  } catch {
    throw new Error('目标目录不可写，请检查权限或换一个位置')
  }
}

/** 迁移前把旧库留档到旧目录 backups/，返回备份路径（没有数据库/JSON 时为 null）。 */
async function backupLibrary(fromDir: string): Promise<string | null> {
  const database = path.join(fromDir, DATABASE_FILE)
  const backupsDir = path.join(fromDir, BACKUPS_DIR)
  if ((await fileSize(database)) !== null) {
    await fsp.mkdir(backupsDir, { recursive: true })
    const target = path.join(backupsDir, `lumenprism-${timestamp()}.db`)
    await backupDatabase(database, target)
    return target
  }
  const source = path.join(fromDir, LIBRARY_FILE)
  if ((await fileSize(source)) === null) return null
  await fsp.mkdir(backupsDir, { recursive: true })
  const target = path.join(backupsDir, `library-${timestamp()}.json`)
  await fsp.copyFile(source, target)
  return target
}

export async function migrateDataRoot(options: MigrateOptions): Promise<MigrationResult> {
  const fromDir = path.resolve(options.fromDir)
  const toDir = path.resolve(options.toDir)
  const warnings: string[] = []
  const written: string[] = []

  const emit = (progress: MigrationProgress): void => {
    try {
      options.onProgress(progress)
    } catch {
      // 订阅方（窗口）已销毁时 send 会抛，迁移必须继续
    }
  }

  emit({
    phase: 'preparing',
    copiedFiles: 0,
    totalFiles: 0,
    copiedBytes: 0,
    totalBytes: 0,
    currentFile: '',
    message: '正在检查目标目录',
  })

  await assertTargetUsable(fromDir, toDir)

  const sourceDb = path.join(fromDir, DATABASE_FILE)
  const databaseSize = await fileSize(sourceDb)
  const sourceLibrary = path.join(fromDir, LIBRARY_FILE)
  const librarySize = await fileSize(sourceLibrary)
  const useDatabase = databaseSize !== null
  if (!useDatabase && librarySize === null) {
    throw new Error('当前数据目录里没有书库数据库或旧 JSON，无需迁移')
  }

  const backupFile = await backupLibrary(fromDir)

  // ── 待复制清单 ───────────────────────────────────────────────────────
  const items: CopyItem[] = []
  if (useDatabase) {
    items.push({
      source: sourceDb,
      target: path.join(toDir, DATABASE_FILE),
      relPath: DATABASE_FILE,
      size: databaseSize,
      sqlite: true,
    })
  } else {
    items.push({
      source: sourceLibrary,
      target: path.join(toDir, LIBRARY_FILE),
      relPath: LIBRARY_FILE,
      size: librarySize ?? 0,
    })
    // 旧库才有的独立进度文件
    const sourceProgress = path.join(fromDir, PROGRESS_FILE)
    const progressSize = await fileSize(sourceProgress)
    if (progressSize !== null) {
      items.push({
        source: sourceProgress,
        target: path.join(toDir, PROGRESS_FILE),
        relPath: PROGRESS_FILE,
        size: progressSize,
      })
    }
  }

  const sourceCovers = path.join(fromDir, COVERS_DIR)
  const coverFiles = await readdirFiles(sourceCovers)
  for (const file of coverFiles) {
    items.push({
      source: path.join(sourceCovers, file.name),
      target: path.join(toDir, COVERS_DIR, file.name),
      relPath: `${COVERS_DIR}/${file.name}`,
      size: file.size,
    })
  }

  const totalFiles = items.length
  const totalBytes = items.reduce((sum, item) => sum + item.size, 0)
  if (coverFiles.length === 0) warnings.push('当前数据目录没有封面缓存，本次只迁移书库数据库')

  let copiedFiles = 0
  let copiedBytes = 0
  let lastEmitAt = 0
  let sinceEmit = 0

  const emitProgress = (currentFile: string, force = false): void => {
    const now = Date.now()
    if (!force && sinceEmit < PROGRESS_FILE_STEP && now - lastEmitAt < PROGRESS_INTERVAL_MS) return
    lastEmitAt = now
    sinceEmit = 0
    emit({
      phase: 'copying',
      copiedFiles,
      totalFiles,
      copiedBytes,
      totalBytes,
      currentFile,
    })
  }

  try {
    emitProgress('', true)

    for (const item of items) {
      const parent = path.dirname(item.target)
      await fsp.mkdir(parent, { recursive: true })
      if (item.sqlite === true) {
        await backupDatabase(item.source, item.target)
      } else {
        await fsp.copyFile(item.source, item.target)
      }
      written.push(item.target)
      copiedFiles += 1
      copiedBytes += item.size
      sinceEmit += 1
      emitProgress(item.relPath)
    }

    emitProgress('', true)

    // ── 校验 ───────────────────────────────────────────────────────────
    emit({
      phase: 'verifying',
      copiedFiles,
      totalFiles,
      copiedBytes,
      totalBytes,
      currentFile: '',
      message: '正在校验复制结果',
    })

    const sourceBookCount = useDatabase
      ? countDatabaseBooks(sourceDb)
      : await countJsonBooks(sourceLibrary)
    const targetBookCount = useDatabase
      ? countDatabaseBooks(path.join(toDir, DATABASE_FILE))
      : await countJsonBooks(path.join(toDir, LIBRARY_FILE))
    if (targetBookCount === null) {
      throw new Error('复制校验失败，原数据未被修改')
    }
    if (sourceBookCount !== null && sourceBookCount !== targetBookCount) {
      throw new Error('复制校验失败，原数据未被修改')
    }

    const targetCoverCount = (await readdirFiles(path.join(toDir, COVERS_DIR))).length
    if (targetCoverCount !== coverFiles.length) {
      throw new Error('复制校验失败，原数据未被修改')
    }

    emit({
      phase: 'switching',
      copiedFiles,
      totalFiles,
      copiedBytes,
      totalBytes,
      currentFile: '',
      message: '正在切换数据目录指针',
    })

    return {
      ok: true,
      dataDir: toDir,
      copiedFiles,
      copiedBytes,
      backupFile,
      warnings,
    }
  } catch (error) {
    // 只回收本次写入的文件；目录为空才删目录，绝不递归删除
    for (const file of written.reverse()) {
      await fsp.unlink(file).catch(() => undefined)
    }
    await fsp.rmdir(path.join(toDir, COVERS_DIR)).catch(() => undefined)
    await fsp.rmdir(toDir).catch(() => undefined)
    throw new Error(messageOf(error))
  }
}
