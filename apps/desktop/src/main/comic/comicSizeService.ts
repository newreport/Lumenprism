/**
 * 漫画页尺寸后台预解析。
 *
 * 打开一本漫画时，先读 SQLite 里已缓存的尺寸数组给渲染层；
 * 同时后台按“当前进度前后十几页 → 全书”的顺序逐页读图片头，
 * 解析结果分批入库。第二次打开同一本书时，滚动条在首屏就能用真实比例。
 *
 * 约束：
 *  - 绝不整页解码；页源有 `getPageHeader` 就只取头部（ZIP 按块膨胀到够读就停）。
 *  - 文件头解析在 worker_threads 里做，主进程只做 I/O 和调度。
 *  - 同一时间只跑一本书；换书时取消上一本，避免用户已经离开还在后台啃旧书。
 */

import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { ImageSize } from '@reader/core'
import { comicRevision, type ComicPageSize } from '../../shared/ipc'
import type { LibraryStore } from '../store/libraryStore'
import type { ReaderService } from '../library/readerService'

/** JPEG 的 SOF 段可能排在 EXIF / ICC 之后；256KB 足够覆盖常见扫描页。 */
const HEADER_BYTES = 256 * 1024
/** 入库批次：一页一次事务太碎，全攒着又会在中途退出时丢太多。 */
const WRITE_BATCH = 8
/** 当前页前后优先计算的页数（单侧）。 */
const PRIORITY_RADIUS = 16

interface PendingParse {
  resolve: (size: ImageSize | null) => void
  reject: (error: Error) => void
}

export class ComicSizeService {
  private readonly store: LibraryStore
  private readonly reader: ReaderService
  private readonly workerPath: string
  private worker: Worker | null = null
  private nextId = 0
  private readonly pending = new Map<number, PendingParse>()
  private running: Promise<void> | null = null
  private runningBookId: string | null = null
  private runningRevision: string | null = null
  private closed = false

  constructor(store: LibraryStore, reader: ReaderService, workerPath: string = join(__dirname, 'comicSizeWorker.js')) {
    this.store = store
    this.reader = reader
    this.workerPath = workerPath
  }

  /**
   * 返回整本书的尺寸数组（下标 = 0 起页号；未算完为 null）。
   * 调用即触发后台预解析，不会等待计算完成。
   */
  async read(bookId: string): Promise<Array<ComicPageSize | null>> {
    const open = await this.reader.open(bookId)
    if (open.kind !== 'comic' || open.pageCount <= 0) return []
    const revision = this.reader.revisionOf(bookId) ?? comicRevision(0, 0, open.pageCount)
    const known = this.knownMap(bookId, revision)
    // 不 await：首屏先拿到已缓存的项，剩余项后台补齐
    void this.start(bookId, revision)
    return Array.from({ length: open.pageCount }, (_, index) => known.get(index) ?? null)
  }

  /** 打开书时预热（不经过渲染层的尺寸查询也能开始算）。 */
  prefetch(bookId: string, revision: string): void {
    void this.start(bookId, revision)
  }

  async close(): Promise<void> {
    this.closed = true
    this.runningBookId = null
    this.runningRevision = null
    this.running = null
    for (const item of this.pending.values()) item.reject(new Error('漫画尺寸服务已关闭'))
    this.pending.clear()
    const worker = this.worker
    this.worker = null
    if (worker !== null) await worker.terminate().catch(() => undefined)
  }

  private knownMap(bookId: string, revision: string): Map<number, ComicPageSize> {
    const cached = this.store.readPageSizes(bookId)
    // 文件被替换后 revision 变了：旧宽高比整本作废，不能“只换一部分”
    if (cached.revision !== revision) {
      if (cached.sizes.length > 0) this.store.deletePageSizes([bookId])
      return new Map()
    }
    const map = new Map<number, ComicPageSize>()
    for (const row of cached.sizes) {
      if (row.width > 0 && row.height > 0) map.set(row.pageIndex, { width: row.width, height: row.height })
    }
    return map
  }

  private start(bookId: string, revision: string): Promise<void> {
    if (this.closed) return Promise.resolve()
    if (
      this.runningBookId === bookId &&
      this.runningRevision === revision &&
      this.running !== null
    ) {
      return this.running
    }
    // 换书或换文件身份：让旧任务在下一次循环检查时退出；worker 的请求各自带 id，不会串结果。
    this.runningBookId = bookId
    this.runningRevision = revision
    const task = this.run(bookId, revision).finally(() => {
      if (this.runningBookId === bookId && this.runningRevision === revision) {
        this.runningBookId = null
        this.runningRevision = null
        this.running = null
      }
    })
    this.running = task
    return task
  }

  private async run(bookId: string, revision: string): Promise<void> {
    let pageCount = 0
    try {
      const open = await this.reader.open(bookId)
      if (open.kind !== 'comic' || open.pageCount <= 0) return
      pageCount = open.pageCount
    } catch {
      return
    }

    const known = this.knownMap(bookId, revision)
    const book = this.store.getBook(bookId)
    const center = Math.min(
      Math.max(0, book?.progress?.pageIndex ?? 0),
      Math.max(0, pageCount - 1)
    )
    const order = this.priorityOrder(pageCount, center)
    let batch: Array<{ pageIndex: number; width: number; height: number }> = []

    const flush = (): void => {
      if (batch.length === 0) return
      // 换书 / 文件身份已翻篇：这批结果属于旧世代，宁可丢也不能盖掉新一版的尺寸
      if (this.runningBookId !== bookId || this.runningRevision !== revision) {
        batch = []
        return
      }
      try {
        this.store.writePageSizes(bookId, revision, batch)
      } catch {
        // 写库失败不阻断后续页；下次打开会重算这一批
      }
      batch = []
    }

    for (const index of order) {
      if (this.closed || this.runningBookId !== bookId || this.runningRevision !== revision) break
      if (known.has(index)) continue
      const size = await this.measure(bookId, index).catch(() => null)
      if (this.closed || this.runningBookId !== bookId || this.runningRevision !== revision) break
      if (size === null) continue
      known.set(index, size)
      batch.push({ pageIndex: index, width: size.width, height: size.height })
      if (batch.length >= WRITE_BATCH) flush()
    }
    flush()
  }

  private async measure(bookId: string, index: number): Promise<ComicPageSize | null> {
    let size: ImageSize | null = null
    try {
      size = await this.reader.getPageSize(bookId, index)
    } catch {
      size = null
    }
    if (size === null) {
      const bytes = await this.reader.getPageHeader(bookId, index, HEADER_BYTES)
      if (bytes.length === 0) return null
      size = await this.parseInWorker(bytes)
    }
    if (size === null || size.width <= 0 || size.height <= 0) return null
    return { width: Math.trunc(size.width), height: Math.trunc(size.height) }
  }

  /** 当前进度前后 PRIORITY_RADIUS 页，然后全书从前往后补齐。 */
  private priorityOrder(pageCount: number, center: number): number[] {
    const seen = new Set<number>()
    const order: number[] = []
    const push = (index: number): void => {
      if (index < 0 || index >= pageCount || seen.has(index)) return
      seen.add(index)
      order.push(index)
    }
    push(center)
    for (let distance = 1; distance <= PRIORITY_RADIUS; distance += 1) {
      push(center + distance)
      push(center - distance)
    }
    for (let index = 0; index < pageCount; index += 1) push(index)
    return order
  }

  private getWorker(): Worker {
    if (this.worker !== null) return this.worker
    const worker = new Worker(this.workerPath)
    worker.on('message', (message: { id?: number; size?: ImageSize | null }) => {
      if (typeof message.id !== 'number') return
      const pending = this.pending.get(message.id)
      if (pending === undefined) return
      this.pending.delete(message.id)
      pending.resolve(message.size ?? null)
    })
    worker.on('error', (error: Error) => {
      for (const item of this.pending.values()) item.reject(error)
      this.pending.clear()
      if (this.worker === worker) this.worker = null
    })
    worker.on('exit', () => {
      if (this.worker === worker) this.worker = null
    })
    worker.unref()
    this.worker = worker
    return worker
  }

  private parseInWorker(bytes: Uint8Array): Promise<ImageSize | null> {
    const worker = this.getWorker()
    const id = this.nextId++
    return new Promise<ImageSize | null>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      /*
       * 必须真正拷一份再 transfer。
       *
       * `Buffer.prototype.slice` 是 `subarray` 的别名：返回的是**视图**，不是副本。
       * 远程书（WebDAV / SMB 整包进内存）的页头常常是整本书那根 ArrayBuffer 上的
       * 一段视图，直接把 `copy.buffer` 转移给 worker，会把整本书的内存 detach 掉，
       * 之后每次 `pages:get` 都抛 "Cannot perform Construct on a detached ArrayBuffer"。
       * `new Uint8Array(n)` + `set` 不认 Buffer 语义，拿到的一定是独立内存。
       */
      const copy = new Uint8Array(bytes.byteLength)
      copy.set(bytes)
      worker.postMessage({ id, bytes: copy.buffer }, [copy.buffer])
    })
  }
}
