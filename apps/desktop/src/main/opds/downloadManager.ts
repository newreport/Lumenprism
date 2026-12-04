/**
 * 网络书库下载队列。
 *
 * 关键行为：
 *  - 并发 2，其余排队；暂停会 abort 当前流但保留 `.part`，恢复用 Range 续传；
 *  - 只有完整收尾后才从 `.part` 改名到目标文件，失败 / 取消不留下半个书；
 *  - 下载前检查磁盘余量；路径必须落在所选本地源目录内，文件名过 core 的清洗；
 *  - 完成后调用 Scanner 扫描，并把扫到的 bookId 回填给 UI。
 *
 * 队列本身持久化到 `<数据目录>/downloads.json`；重启后未完成的会重新排队，
 * 已经 done / failed / cancelled 的记录保留，供用户看结果。
 */

import { promises as fsp } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  isInsideDir,
  opdsFileName,
  planImportName,
  sanitizeCatalogUrl,
} from '@reader/core'
import type { DownloadJob, DownloadProgress, DownloadRequest } from '../../shared/ipc'
import type { LibraryStore } from '../store/libraryStore'
import type { Scanner } from '../library/scanner'
import type { CatalogStore } from './catalogStore'
import type { CatalogClient } from './catalogClient'

const DOWNLOAD_DIR = '网络下载'
const MAX_CONCURRENT = 2
const MIN_FREE_BYTES = 64 * 1024 * 1024
const JOBS_FILE = 'downloads.json'
const MAX_JOBS = 200

interface DownloadFile {
  version: number
  jobs: DownloadJob[]
}

function statusOf(job: DownloadJob): DownloadJob['status'] {
  return job.status
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function isInside(parent: string, child: string): boolean {
  return isInsideDir(path.resolve(child), path.resolve(parent), process.platform === 'win32')
}

function cloneJob(job: DownloadJob): DownloadJob {
  return { ...job }
}

export class DownloadManager {
  private readonly filePath: string
  private readonly tempPath: string
  private readonly jobs = new Map<string, DownloadJob>()
  private readonly controllers = new Map<string, AbortController>()
  private readonly running = new Set<string>()
  private readonly lastEmit = new Map<string, number>()
  private active = 0
  private persistTimer: NodeJS.Timeout | null = null

  constructor(
    private readonly deps: {
      dataDir: string
      catalogs: CatalogStore
      client: CatalogClient
      library: LibraryStore
      scanner: Scanner
      onProgress: (progress: DownloadProgress) => void
    }
  ) {
    this.filePath = path.join(path.resolve(deps.dataDir), JOBS_FILE)
    this.tempPath = `${this.filePath}.tmp`
    this.load()
    setTimeout(() => this.pump(), 0)
  }

  list(): DownloadJob[] {
    return [...this.jobs.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((job) => cloneJob(job))
  }

  enqueue(request: DownloadRequest): DownloadJob {
    const catalog = this.deps.catalogs.get(request.catalogId)
    if (catalog === null) throw new Error('网络书库不存在，请重新添加')
    const source = this.deps.library.getSource(request.targetSourceId)
    if (source === null) throw new Error('目标书库不存在')
    if (source.kind !== 'local') throw new Error('只能下载到本地书库')
    const url = sanitizeCatalogUrl(request.url)
    if (url === null) throw new Error('下载地址无效：只支持 http / https')
    const extension = normalizeExtension(request.extension)
    const sourceDir = path.resolve(source.uri)
    const targetDir = path.join(sourceDir, DOWNLOAD_DIR)
    if (!isInside(sourceDir, targetDir)) throw new Error('目标目录不合法')
    fs.mkdirSync(targetDir, { recursive: true })
    const existing = safeReadDir(targetDir)
    const reserved = new Set(
      [...this.jobs.values()]
        .filter((job) => job.targetSourceId === request.targetSourceId && job.status !== 'cancelled')
        .map((job) => path.basename(job.filePath ?? '').toLowerCase())
    )
    const base = opdsFileName(request.title.trim().length > 0 ? request.title : '未命名', extension)
    const unique = planImportName(base, [...existing, ...reserved])
    const filePath = path.join(targetDir, unique)
    if (!isInside(sourceDir, filePath)) throw new Error('目标路径越界')

    const now = Date.now()
    const job: DownloadJob = {
      id: `dl-${randomUUID().slice(0, 8)}`,
      catalogId: catalog.id,
      title: request.title.trim().length > 0 ? request.title.trim() : '未命名',
      url,
      extension,
      totalBytes: Math.max(0, Math.trunc(request.totalBytes)),
      receivedBytes: 0,
      status: 'queued',
      error: null,
      filePath,
      bookId: null,
      targetSourceId: source.id,
      createdAt: now,
      updatedAt: now
    }
    this.jobs.set(job.id, job)
    this.trim()
    this.changed(job)
    this.pump()
    return cloneJob(job)
  }

  pause(id: string): DownloadJob | null {
    const job = this.jobs.get(id)
    if (job === undefined) return null
    if (job.status === 'done' || job.status === 'failed' || job.status === 'cancelled') return cloneJob(job)
    if (job.status === 'downloading') {
      job.status = 'paused'
      job.updatedAt = Date.now()
      this.controllers.get(id)?.abort()
      this.changed(job)
    } else if (job.status === 'queued') {
      job.status = 'paused'
      job.updatedAt = Date.now()
      this.changed(job)
    }
    return cloneJob(job)
  }

  resume(id: string): DownloadJob | null {
    const job = this.jobs.get(id)
    if (job === undefined) return null
    if (job.status !== 'paused') return cloneJob(job)
    job.status = 'queued'
    job.error = null
    job.updatedAt = Date.now()
    this.changed(job)
    this.pump()
    return cloneJob(job)
  }

  retry(id: string): DownloadJob | null {
    const job = this.jobs.get(id)
    if (job === undefined) return null
    if (job.status !== 'failed' && job.status !== 'cancelled') return cloneJob(job)
    job.status = 'queued'
    job.error = null
    job.receivedBytes = job.filePath === null ? 0 : partSize(job.filePath)
    job.updatedAt = Date.now()
    this.changed(job)
    this.pump()
    return cloneJob(job)
  }

  cancel(id: string): DownloadJob | null {
    const job = this.jobs.get(id)
    if (job === undefined) return null
    if (job.status === 'done') return cloneJob(job)
    job.status = 'cancelled'
    job.error = null
    job.updatedAt = Date.now()
    this.controllers.get(id)?.abort()
    if (job.filePath !== null) {
      void fsp.rm(`${job.filePath}.part`, { force: true }).catch(() => undefined)
    }
    this.changed(job)
    return cloneJob(job)
  }

  /** 关窗 / 退出前把状态落盘；进行中的任务会停在 downloading，下次启动按 queued 恢复。 */
  flush(): void {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    this.persist()
  }

  private pump(): void {
    while (this.active < MAX_CONCURRENT) {
      const next = [...this.jobs.values()]
        .filter((job) => job.status === 'queued')
        .sort((a, b) => a.createdAt - b.createdAt)[0]
      if (next === undefined) return
      void this.run(next)
    }
  }

  private async run(job: DownloadJob): Promise<void> {
    // 暂停后立刻恢复时，旧 run 可能还没退出；同一个任务绝不能有两个写入者，
    // 否则两个句柄会同时写 `.part`，取消时也删不干净。
    if (this.running.has(job.id) || job.status !== 'queued') return
    this.running.add(job.id)
    this.active += 1
    const controller = new AbortController()
    this.controllers.set(job.id, controller)
    job.status = 'downloading'
    job.error = null
    job.updatedAt = Date.now()
    this.changed(job, true)

    let handle: FileHandle | null = null
    try {
      const catalog = this.deps.catalogs.get(job.catalogId)
      if (catalog === null) throw new Error('网络书库已被删除')
      if (job.filePath === null) throw new Error('缺少目标文件路径')
      const targetDir = path.dirname(job.filePath)
      await fsp.mkdir(targetDir, { recursive: true })
      const partPath = `${job.filePath}.part`
      const existingPart = await fileSize(partPath)
      if (existingPart > 0 && existingPart === job.totalBytes) {
        await fsp.rename(partPath, job.filePath)
        await this.finish(job, job.filePath)
        return
      }
      await this.checkDisk(targetDir, Math.max(0, job.totalBytes - existingPart))

      const response = await this.deps.client.openDownload(catalog, job.url, {
        rangeStart: existingPart,
        signal: controller.signal
      })
      if (response.status === 416) {
        if (existingPart > 0) {
          await fsp.rename(partPath, job.filePath)
          await this.finish(job, job.filePath)
          return
        }
        throw new Error('服务器拒绝续传请求（416）')
      }

      const isPartial = response.status === 206
      const start = isPartial ? existingPart : 0
      const contentLength = Number(response.headers.get('content-length') ?? '0')
      const contentRange = response.headers.get('content-range')
      if (contentRange !== null) {
        const match = /bytes\s+\d+-\d+\/(\d+)/i.exec(contentRange)
        if (match !== null) job.totalBytes = Number(match[1])
      } else if (contentLength > 0) {
        job.totalBytes = start + contentLength
      }
      job.receivedBytes = start
      handle = await fsp.open(partPath, isPartial && existingPart > 0 ? 'a' : 'w')
      if (!isPartial && existingPart > 0) job.receivedBytes = 0
      this.changed(job, true)

      if (response.body === null) throw new Error('服务器没有返回文件内容')
      const reader = response.body.getReader()
      // `net.fetch` 的 signal 只在建立响应时生效；响应体开始读之后要主动 cancel reader，
      // 否则慢速流会把 `reader.read()` 挂住，取消后一直等下一块数据。
      const onAbort = (): void => {
        void reader.cancel('下载已取消').catch(() => undefined)
      }
      controller.signal.addEventListener('abort', onAbort, { once: true })
      const aborted = new Promise<null>((resolve) => {
        controller.signal.addEventListener('abort', () => resolve(null), { once: true })
      })
      try {
        for (;;) {
          if (controller.signal.aborted || statusOf(job) === 'paused' || statusOf(job) === 'cancelled') {
            const stopped = new Error('下载已中止')
            stopped.name = 'AbortError'
            throw stopped
          }
          // 不能只等 reader.read()：慢速流在取消后可能迟迟不返回下一块。
          // 用 abort 信号和读取赛跑，谁先到谁结束循环，句柄关闭后马上清理 `.part`。
          const next = await Promise.race([reader.read(), aborted])
          if (next === null) {
            const stopped = new Error('下载已中止')
            stopped.name = 'AbortError'
            throw stopped
          }
          if (next.done) break
          if (next.value === undefined || next.value.byteLength === 0) continue
          await writeAll(handle, next.value)
          job.receivedBytes += next.value.byteLength
          if (job.totalBytes > 0) job.receivedBytes = Math.min(job.receivedBytes, job.totalBytes)
          job.updatedAt = Date.now()
          this.changed(job)
        }
      } finally {
        controller.signal.removeEventListener('abort', onAbort)
        try {
          reader.releaseLock()
        } catch {
          // 还有未决的 read 时 releaseLock 会抛；取消路径不需要再复用这个 reader。
        }
      }
      await handle.close()
      handle = null
      if (job.totalBytes > 0 && job.receivedBytes < job.totalBytes) {
        throw new Error(`下载不完整：${job.receivedBytes}/${job.totalBytes} 字节`)
      }
      await fsp.rename(partPath, job.filePath)
      await this.finish(job, job.filePath)
    } catch (error) {
      if (handle !== null) {
        await handle.close().catch(() => undefined)
        handle = null
      }
      if (statusOf(job) === 'paused' || statusOf(job) === 'cancelled' || isAbort(error)) {
        if (statusOf(job) === 'cancelled' && job.filePath !== null) {
          // 先截断再删：Windows 某些会话里 unlink 会停在 delete-pending，目录项要等
          // 进程退出才消失；截断保证即使删除延迟，也不会留下半个可被误读的文件。
          await fsp.truncate(`${job.filePath}.part`, 0).catch(() => undefined)
          const partPath = `${job.filePath}.part`
          try {
            fs.unlinkSync(partPath)
          } catch {
            // 删除失败留给 finally 的兜底；文件在写入前已被截断为 0，不会留下半本书。
          }
        }
        if (statusOf(job) === 'downloading') {
          job.status = 'paused'
          this.changed(job, true)
        }
      } else {
        job.status = 'failed'
        job.error = messageOf(error)
        job.updatedAt = Date.now()
        this.changed(job, true)
      }
    } finally {
      // 最后一道兜底：取消时即使 run 在 open 之前就被 abort，也要保证不留 `.part`。
      if (statusOf(job) === 'cancelled' && job.filePath !== null) {
        await fsp.rm(`${job.filePath}.part`, { force: true }).catch(() => undefined)
      }
      this.controllers.delete(job.id)
      this.running.delete(job.id)
      this.active -= 1
      this.pump()
    }
  }

  private async finish(job: DownloadJob, filePath: string): Promise<void> {
    job.filePath = filePath
    job.receivedBytes = job.totalBytes > 0 ? job.totalBytes : job.receivedBytes
    job.status = 'downloading'
    job.error = null
    job.updatedAt = Date.now()
    this.changed(job, true)
    try {
      await this.deps.scanner.scan(job.targetSourceId)
      const source = this.deps.library.getSource(job.targetSourceId)
      const absolute = path.resolve(filePath)
      const relPath =
        source === null
          ? null
          : path.relative(path.resolve(source.uri), absolute).split(path.sep).join('/')
      const book =
        relPath === null
          ? undefined
          : this.deps.library
              .listBooks()
              .find((item) => item.sourceId === job.targetSourceId && item.relPath === relPath)
      job.bookId = book?.id ?? null
      if (book === undefined) job.error = '文件已下载，但没有被书库识别（格式可能不支持）'
      job.status = 'done'
    } catch (error) {
      job.error = `文件已下载，但入库扫描失败：${messageOf(error)}`
      job.status = 'done'
    }
    job.updatedAt = Date.now()
    this.changed(job, true)
  }

  private async checkDisk(dir: string, extraBytes: number): Promise<void> {
    if (extraBytes <= 0) return
    try {
      const stats = await fsp.statfs(dir)
      const free = Number(stats.bavail) * Number(stats.bsize)
      if (Number.isFinite(free) && free < extraBytes + MIN_FREE_BYTES) {
        throw new Error(
          `磁盘空间不足：需要 ${formatBytes(extraBytes + MIN_FREE_BYTES)}，剩余 ${formatBytes(free)}`
        )
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('磁盘空间不足')) throw error
      // 某些文件系统不支持 statfs；余量检查失败不应阻断下载，写入时仍会报 ENOSPC。
    }
  }

  private changed(job: DownloadJob, force = false): void {
    const now = Date.now()
    const last = this.lastEmit.get(job.id) ?? 0
    const terminal = job.status === 'done' || job.status === 'failed' || job.status === 'cancelled'
    if (force || terminal || now - last >= 200) {
      this.lastEmit.set(job.id, now)
      this.deps.onProgress({
        jobId: job.id,
        status: job.status,
        receivedBytes: job.receivedBytes,
        totalBytes: job.totalBytes,
        error: job.error,
        bookId: job.bookId
      })
    }
    this.schedulePersist()
  }

  private schedulePersist(): void {
    if (this.persistTimer !== null) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      this.persist()
    }, 500)
    this.persistTimer.unref?.()
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const payload: DownloadFile = { version: 1, jobs: [...this.jobs.values()].slice(0, MAX_JOBS) }
      fs.writeFileSync(this.tempPath, JSON.stringify(payload, null, 2), 'utf8')
      fs.renameSync(this.tempPath, this.filePath)
    } catch (error) {
      console.warn('[downloads] 保存下载队列失败：', error)
    }
  }

  private load(): void {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as unknown
      if (typeof parsed !== 'object' || parsed === null) return
      const rows = (parsed as DownloadFile).jobs
      if (!Array.isArray(rows)) return
      for (const raw of rows) {
        const job = normalizeJob(raw)
        if (job === null) continue
        if (job.status === 'downloading') job.status = 'queued'
        this.jobs.set(job.id, job)
      }
    } catch {
      // 没有档或坏档：从空队列开始。
    }
  }

  private trim(): void {
    if (this.jobs.size <= MAX_JOBS) return
    const kept = [...this.jobs.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_JOBS)
    this.jobs.clear()
    for (const job of kept) this.jobs.set(job.id, job)
  }
}

function normalizeJob(raw: unknown): DownloadJob | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  const id = typeof value['id'] === 'string' ? value['id'] : ''
  const catalogId = typeof value['catalogId'] === 'string' ? value['catalogId'] : ''
  const title = typeof value['title'] === 'string' ? value['title'] : ''
  const url = typeof value['url'] === 'string' ? value['url'] : ''
  const targetSourceId = typeof value['targetSourceId'] === 'string' ? value['targetSourceId'] : ''
  const status = value['status']
  const allowed = ['queued', 'downloading', 'paused', 'done', 'failed', 'cancelled']
  if (id.length === 0 || catalogId.length === 0 || title.length === 0 || url.length === 0) return null
  if (targetSourceId.length === 0 || typeof status !== 'string' || !allowed.includes(status)) return null
  return {
    id,
    catalogId,
    title,
    url,
    extension: typeof value['extension'] === 'string' ? value['extension'] : 'epub',
    totalBytes: numberOrZero(value['totalBytes']),
    receivedBytes: numberOrZero(value['receivedBytes']),
    status: status as DownloadJob['status'],
    error: typeof value['error'] === 'string' ? value['error'] : null,
    filePath: typeof value['filePath'] === 'string' ? value['filePath'] : null,
    bookId: typeof value['bookId'] === 'string' ? value['bookId'] : null,
    targetSourceId,
    createdAt: numberOrNow(value['createdAt']),
    updatedAt: numberOrNow(value['updatedAt'])
  }
}

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0
}

function numberOrNow(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : Date.now()
}

function normalizeExtension(value: string): string {
  const cleaned = value.trim().toLowerCase().replace(/^\./, '')
  if (!/^[a-z0-9]{1,8}$/.test(cleaned)) return 'epub'
  return cleaned
}

function safeReadDir(dir: string): string[] {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}

async function fileSize(file: string): Promise<number> {
  try {
    const stat = await fsp.stat(file)
    return stat.isFile() ? stat.size : 0
  } catch {
    return 0
  }
}

function partSize(filePath: string): number {
  try {
    return fs.statSync(`${filePath}.part`).size
  } catch {
    return 0
  }
}

async function writeAll(handle: FileHandle, chunk: Uint8Array): Promise<void> {
  let offset = 0
  while (offset < chunk.byteLength) {
    const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength - offset)
    if (bytesWritten <= 0) throw new Error('写入下载文件失败')
    offset += bytesWritten
  }
}

function formatBytes(value: number): string {
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`
  if (value >= 1024 ** 2) return `${Math.ceil(value / 1024 ** 2)} MB`
  if (value >= 1024) return `${Math.ceil(value / 1024)} KB`
  return `${value} B`
}
