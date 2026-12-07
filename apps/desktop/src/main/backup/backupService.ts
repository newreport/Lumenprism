/**
 * 全库备份 / 恢复。
 *
 * 只打包「用户自己的数据」：SQLite 一致性快照 + 封面缩略图 + manifest。
 * 挂载源里的原始书籍、缓存目录、日志、插件缓存一律不进 ZIP —— 既避免把用户的
 * 几百 GB 书库复制一遍，也避免备份包里出现第三方内容。
 *
 * 恢复分两段：先解压到 `<数据目录>/.restore` 并校验，再在下次启动、任何 SQLite
 * 连接打开之前原子替换。这样恢复过程中崩溃，最多留下一份待恢复目录，不会出现
 * “半新半旧”的库。
 */

import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { pipeline } from 'node:stream/promises'
import yauzl from 'yauzl'
import yazl from 'yazl'
import type { BackupCreateResult, BackupListItem, BackupManifest, RestoreStageResult } from '../../shared/ipc'

const BACKUP_FORMAT = 'lumenprism-backup' as const
const FORMAT_VERSION = 1 as const
const BACKUP_PREFIX = 'lumenprism-backup-'
const RESTORE_DIR = '.restore'
const PENDING_FILE = 'pending.json'

export interface BackupServiceOptions {
  dataDir: string
  coversDir: string
  appVersion: string
  getDeviceId(): string
  getSchemaVersion(): number
  getCounts(): { books: number; sources: number; annotations: number }
  /** 生成一致性 SQLite 快照；由 LibraryStore 注入，避免服务直接碰连接。 */
  vacuumDatabase(filePath: string): void
}

/**
 * 启动早期可独立调用的恢复落地函数：不依赖 LibraryStore。
 * 返回值 true 表示本次启动完成了一次恢复。
 */
export function applyPendingRestoreFiles(dataDir: string, coversDir: string): boolean {
  const backupsDir = path.join(dataDir, 'backups')
  const restoreDir = path.join(dataDir, RESTORE_DIR)
  const pendingPath = path.join(restoreDir, PENDING_FILE)
  if (!fs.existsSync(pendingPath)) return false
  const pending = JSON.parse(fs.readFileSync(pendingPath, 'utf8')) as PendingRestore
  if (!fs.existsSync(pending.stagedDb)) throw new Error('待恢复的数据库文件不存在')
  const safetyDir = path.join(backupsDir, `pre-restore-files-${Date.now()}`)
  fs.mkdirSync(safetyDir, { recursive: true })
  const dbPath = path.join(dataDir, 'lumenprism.db')
  for (const suffix of ['', '-wal', '-shm']) {
    const current = `${dbPath}${suffix}`
    if (fs.existsSync(current)) fs.renameSync(current, path.join(safetyDir, `lumenprism.db${suffix}`))
  }
  fs.renameSync(pending.stagedDb, dbPath)
  if (pending.stagedCovers !== null && fs.existsSync(pending.stagedCovers)) {
    const currentCovers = path.resolve(coversDir)
    if (fs.existsSync(currentCovers)) fs.renameSync(currentCovers, path.join(safetyDir, 'covers'))
    fs.mkdirSync(path.dirname(currentCovers), { recursive: true })
    fs.renameSync(pending.stagedCovers, currentCovers)
  }
  fs.rmSync(restoreDir, { recursive: true, force: true })
  return true
}

interface PendingRestore {
  stagedDb: string
  stagedCovers: string | null
  safetyBackup: string
  manifest: BackupManifest
  createdAt: number
}

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

function assertInside(root: string, target: string): void {
  const resolvedRoot = path.resolve(root)
  const resolved = path.resolve(target)
  const relative = path.relative(resolvedRoot, resolved)
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('备份路径不在备份目录内')
  }
}

function readManifestFromZip(zipPath: string): Promise<BackupManifest> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (openError, zipfile) => {
      if (openError !== null || zipfile === undefined) {
        reject(new Error(`打不开备份文件：${openError?.message ?? '未知错误'}`))
        return
      }
      let settled = false
      const fail = (error: Error): void => {
        if (settled) return
        settled = true
        zipfile.close()
        reject(error)
      }
      const readManifest = (entry: yauzl.Entry): void => {
        zipfile.openReadStream(entry, (streamError, stream) => {
          if (streamError !== null || stream === undefined) {
            fail(new Error(`读取 manifest 失败：${streamError?.message ?? '未知错误'}`))
            return
          }
          const chunks: Buffer[] = []
          let size = 0
          stream.on('data', (chunk: Buffer) => {
            size += chunk.length
            if (size > 1024 * 1024) {
              stream.destroy(new Error('manifest 过大'))
              return
            }
            chunks.push(chunk)
          })
          stream.on('error', (error) => fail(error instanceof Error ? error : new Error(String(error))))
          stream.on('end', () => {
            if (settled) return
            settled = true
            zipfile.close()
            try {
              const raw = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Partial<BackupManifest>
              if (raw.format !== BACKUP_FORMAT || raw.formatVersion !== FORMAT_VERSION) {
                reject(new Error('不是 Lumenprism 备份文件'))
                return
              }
              if (
                typeof raw.schemaVersion !== 'number' ||
                typeof raw.dbSha256 !== 'string' ||
                raw.dbSha256.length !== 64
              ) {
                reject(new Error('备份 manifest 缺少 schemaVersion / dbSha256'))
                return
              }
              resolve(raw as BackupManifest)
            } catch (error) {
              reject(new Error(`备份 manifest 解析失败：${error instanceof Error ? error.message : String(error)}`))
            }
          })
        })
      }
      zipfile.on('entry', (entry: yauzl.Entry) => {
        if (entry.fileName === 'manifest.json') {
          readManifest(entry)
          return
        }
        zipfile.readEntry()
      })
      zipfile.on('end', () => {
        if (!settled) {
          settled = true
          reject(new Error('备份里没有 manifest.json'))
        }
      })
      zipfile.on('error', (error) => fail(error instanceof Error ? error : new Error(String(error))))
      zipfile.readEntry()
    })
  })
}

function safeZipName(name: string): string | null {
  const normalized = name.replace(/\\/g, '/')
  if (normalized.startsWith('/') || normalized.includes('../') || normalized === '..') return null
  if (normalized === 'lumenprism.db' || normalized === 'manifest.json') return normalized
  if (normalized.startsWith('covers/') && normalized.length > 'covers/'.length) return normalized
  return null
}

function extractZip(zipPath: string, targetDir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (openError, zipfile) => {
      if (openError !== null || zipfile === undefined) {
        reject(new Error(`打不开备份文件：${openError?.message ?? '未知错误'}`))
        return
      }
      const tasks: Promise<void>[] = []
      // 备份里可能有几千张封面：每个条目同时开读流 + 写流会瞬间用光 fd。
      // 串行太慢，这里限并发 6。
      const MAX_PARALLEL_EXTRACTS = 6
      let active = 0
      const waiters: Array<() => void> = []
      const acquire = (): Promise<void> =>
        new Promise((resolveSlot) => {
          if (active < MAX_PARALLEL_EXTRACTS) {
            active += 1
            resolveSlot()
          } else {
            waiters.push(() => {
              active += 1
              resolveSlot()
            })
          }
        })
      const release = (): void => {
        active -= 1
        waiters.shift()?.()
      }
      const fail = (error: Error): void => {
        zipfile.close()
        reject(error)
      }
      zipfile.on('entry', (entry: yauzl.Entry) => {
        if (entry.fileName.endsWith('/')) {
          zipfile.readEntry()
          return
        }
        const safe = safeZipName(entry.fileName)
        if (safe === null) {
          fail(new Error(`备份包含不允许的路径：${entry.fileName}`))
          return
        }
        if (safe === 'manifest.json') {
          zipfile.readEntry()
          return
        }
        const target = path.join(targetDir, ...safe.split('/'))
        assertInside(targetDir, target)
        tasks.push(
          (async () => {
            await acquire()
            try {
              await new Promise<void>((done, failed) => {
                zipfile.openReadStream(entry, (streamError, stream) => {
                  if (streamError !== null || stream === undefined) {
                    failed(new Error(`解压 ${safe} 失败：${streamError?.message ?? '未知错误'}`))
                    return
                  }
                  fs.mkdirSync(path.dirname(target), { recursive: true })
                  const output = fs.createWriteStream(target)
                  output.on('error', failed)
                  output.on('close', done)
                  pipeline(stream, output).catch(failed)
                })
              })
            } finally {
              release()
            }
          })()
        )
        zipfile.readEntry()
      })
      zipfile.on('end', () => {
        void Promise.all(tasks).then(() => {
          zipfile.close()
          resolve()
        }).catch(fail)
      })
      zipfile.on('error', (error) => fail(error instanceof Error ? error : new Error(String(error))))
      zipfile.readEntry()
    })
  })
}

export class BackupService {
  private readonly options: BackupServiceOptions
  readonly backupsDir: string

  constructor(options: BackupServiceOptions) {
    this.options = options
    this.backupsDir = path.join(options.dataDir, 'backups')
    fs.mkdirSync(this.backupsDir, { recursive: true })
  }

  private coversSnapshot(): Array<{ name: string; path: string }> {
    let dirents: fs.Dirent[]
    try {
      dirents = fs.readdirSync(this.options.coversDir, { withFileTypes: true })
    } catch {
      return []
    }
    const covers: Array<{ name: string; path: string }> = []
    for (const dirent of dirents) {
      // 只收顶层封面文件；`.display` 是运行时缩略图缓存，恢复后会自动重建。
      if (!dirent.isFile() || dirent.name.startsWith('.')) continue
      covers.push({ name: dirent.name, path: path.join(this.options.coversDir, dirent.name) })
    }
    return covers
  }

  async create(prefix = BACKUP_PREFIX): Promise<BackupCreateResult> {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19)
    // 秒级时间戳在同一秒内会撞名：手动备份后立刻恢复时，pre-restore 备份会把
    // 刚生成的那份覆盖掉。加一段随机后缀，文件名仍以时间开头可读。
    const suffix = Math.random().toString(36).slice(2, 8)
    const fileName = `${prefix}${stamp}-${suffix}.zip`
    const finalPath = path.join(this.backupsDir, fileName)
    const tempPath = `${finalPath}.tmp-${process.pid}`
    const dbTemp = path.join(this.backupsDir, `.db-${process.pid}-${Date.now()}.sqlite`)
    const covers = this.coversSnapshot()
    try {
      this.options.vacuumDatabase(dbTemp)
      const dbSha256 = await sha256File(dbTemp)
      const manifest: BackupManifest = {
        format: BACKUP_FORMAT,
        formatVersion: FORMAT_VERSION,
        schemaVersion: this.options.getSchemaVersion(),
        appVersion: this.options.appVersion,
        createdAt: Date.now(),
        deviceId: this.options.getDeviceId(),
        dbSha256,
        ...this.options.getCounts(),
        covers: covers.length
      }
      await this.writeZip(tempPath, dbTemp, covers, manifest)
      fs.renameSync(tempPath, finalPath)
      const item: BackupListItem = {
        fileName,
        path: finalPath,
        bytes: fs.statSync(finalPath).size,
        createdAt: manifest.createdAt,
        schemaVersion: manifest.schemaVersion,
        deviceId: manifest.deviceId,
        books: manifest.books,
        valid: true
      }
      fs.writeFileSync(`${finalPath}.meta.json`, JSON.stringify(manifest, null, 2), 'utf8')
      return { item, skippedCovers: 0 }
    } catch (error) {
      fs.rmSync(tempPath, { force: true })
      throw error
    } finally {
      fs.rmSync(dbTemp, { force: true })
    }
  }

  private writeZip(
    target: string,
    dbPath: string,
    covers: Array<{ name: string; path: string }>,
    manifest: BackupManifest
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const zip = new yazl.ZipFile()
      zip.addFile(dbPath, 'lumenprism.db')
      for (const cover of covers) zip.addFile(cover.path, `covers/${cover.name}`)
      zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'), 'manifest.json')
      const output = fs.createWriteStream(target)
      output.on('error', reject)
      output.on('close', () => resolve())
      zip.outputStream.on('error', reject)
      zip.outputStream.pipe(output)
      zip.end()
    })
  }

  async inspect(filePath: string): Promise<BackupListItem> {
    assertInside(this.backupsDir, filePath)
    const fileName = path.basename(filePath)
    try {
      const manifest = await readManifestFromZip(filePath)
      return {
        fileName,
        path: filePath,
        bytes: fs.statSync(filePath).size,
        createdAt: manifest.createdAt,
        schemaVersion: manifest.schemaVersion,
        deviceId: manifest.deviceId,
        books: manifest.books,
        valid: true
      }
    } catch (error) {
      return {
        fileName,
        path: filePath,
        bytes: fs.statSync(filePath).size,
        createdAt: fs.statSync(filePath).mtimeMs,
        schemaVersion: 0,
        deviceId: '',
        books: 0,
        valid: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  async list(): Promise<BackupListItem[]> {
    const names = await fs.promises.readdir(this.backupsDir).catch(() => [] as string[])
    const items: BackupListItem[] = []
    for (const name of names) {
      if (!name.toLowerCase().endsWith('.zip')) continue
      const filePath = path.join(this.backupsDir, name)
      const metaPath = `${filePath}.meta.json`
      try {
        const stat = await fs.promises.stat(filePath)
        if (!stat.isFile()) continue
        const meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf8')) as BackupManifest
        items.push({
          fileName: name,
          path: filePath,
          bytes: stat.size,
          createdAt: meta.createdAt,
          schemaVersion: meta.schemaVersion,
          deviceId: meta.deviceId,
          books: meta.books,
          valid: true
        })
      } catch {
        items.push(await this.inspect(filePath))
      }
    }
    return items.sort((a, b) => b.createdAt - a.createdAt)
  }

  async stageRestore(filePath: string): Promise<RestoreStageResult> {
    assertInside(this.backupsDir, filePath)
    const manifest = await readManifestFromZip(filePath)
    if (manifest.schemaVersion > this.options.getSchemaVersion()) {
      throw new Error(`备份来自更新版本（schema v${manifest.schemaVersion}），当前版本无法恢复`)
    }
    if (manifest.dbSha256.length !== 64) throw new Error('备份校验和格式不对')

    // 先备份当前库：恢复失败/恢复后反悔都有一条可走的路。
    const safety = await this.create('lumenprism-pre-restore-')
    const restoreDir = path.join(this.options.dataDir, RESTORE_DIR)
    fs.rmSync(restoreDir, { recursive: true, force: true })
    fs.mkdirSync(restoreDir, { recursive: true })
    try {
      await extractZip(filePath, restoreDir)
      const stagedDb = path.join(restoreDir, 'lumenprism.db')
      if (!fs.existsSync(stagedDb)) throw new Error('备份里没有 lumenprism.db')
      const actual = await sha256File(stagedDb)
      if (actual !== manifest.dbSha256) throw new Error('备份校验和不匹配，文件可能已损坏')
      const stagedCovers = path.join(restoreDir, 'covers')
      const pending: PendingRestore = {
        stagedDb,
        stagedCovers: fs.existsSync(stagedCovers) ? stagedCovers : null,
        safetyBackup: safety.item.path,
        manifest,
        createdAt: Date.now()
      }
      fs.writeFileSync(path.join(restoreDir, PENDING_FILE), JSON.stringify(pending, null, 2), 'utf8')
      return { staged: true, manifest, safetyBackup: safety.item.path }
    } catch (error) {
      fs.rmSync(restoreDir, { recursive: true, force: true })
      throw error
    }
  }

  /**
   * 启动早期调用：在任何 SQLite 连接打开之前替换。
   * 返回 true 表示本次启动完成了一次恢复。
   */
  applyPendingRestore(coversDir = this.options.coversDir): boolean {
    return applyPendingRestoreFiles(this.options.dataDir, coversDir)
  }

  async remove(filePath: string): Promise<void> {
    assertInside(this.backupsDir, filePath)
    await fs.promises.rm(filePath, { force: true })
    await fs.promises.rm(`${filePath}.meta.json`, { force: true })
  }

  /** 最近一次启动是否留下可回滚的恢复前目录（UI 不需要展示，排障用）。 */
  preRestoreDirs(): string[] {
    return fs
      .readdirSync(this.backupsDir, { withFileTypes: true })
      .filter((dirent) => dirent.isDirectory() && dirent.name.startsWith('pre-restore-files-'))
      .map((dirent) => path.join(this.backupsDir, dirent.name))
  }
}
