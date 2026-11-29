/**
 * 远程源封面（第一页）后台缓存队列 —— 从 ipc.ts 下沉为独立服务。
 *
 * 要求：封面在**扫描期间**就陆续落到本地缓存（`<缓存根>/remote/<bookId>.<ext>`），
 * 而不是等扫描完再一起补 —— 100GB 的共享扫完可能要几十分钟，书架不能一直灰着。
 *
 * 所以这是一个「跟着扫描进度走」的消费者：每 1 秒看一眼书库里新出现的书，
 * 小批量（6 本）抽第一页；扫描暂停时它也暂停，源被移除 / 扫完且没新书时自己退出。
 *
 * 为什么串行小批量：SMB 的读带宽要留给扫描本身，抽封面只抢很小一份。
 *
 * 为什么不再寄居在 ipc.ts 里：它有独立的生命周期（按源单飞、自己退出），
 * 而且 `sources` / `library` 两个域都要启动它。放在任一域里都会让另一个域反向依赖，
 * 所以作为服务被两边**共同依赖**，ipc 层只剩一行 `warmup.start(sourceId)`。
 */

import type { FileSystemProvider, SourceRecord } from '@reader/core'
import type { LibraryStore } from '../store/libraryStore'
import type { Scanner } from '../library/scanner'
import type { RemotePageCache } from './remotePageCache'
import { sleep } from '../ipc/shared'

/** 单个源最多补多少本第一页；超过说明是个巨型库，封面交给视口懒抽 */
const REMOTE_COVER_LIMIT = 2000
/** 每批抽几本 */
const BATCH_SIZE = 6
/** 批间让路时间，给扫描留出 SMB 带宽 */
const BATCH_GAP_MS = 120
/** 无新书且扫描仍在跑时的轮询间隔 */
const IDLE_POLL_MS = 1000
/** 扫描暂停时的轮询间隔 */
const PAUSED_POLL_MS = 1200

export interface RemoteWarmupDeps {
  store: LibraryStore
  scanner: Scanner
  remotePages: RemotePageCache
  getProvider: (source: SourceRecord) => FileSystemProvider
}

export class RemoteCoverWarmup {
  private readonly deps: RemoteWarmupDeps
  /** 每个源同一时刻只有一个预热任务 */
  private readonly running = new Map<string, Promise<void>>()

  constructor(deps: RemoteWarmupDeps) {
    this.deps = deps
  }

  /** 启动某个源的预热；已在跑或不是远程源则什么也不做（幂等）。 */
  start(sourceId: string): void {
    if (this.running.has(sourceId)) return
    const source = this.deps.store.getSource(sourceId)
    if (source === null || source.kind === 'local') return

    const task = this.run(sourceId, source.label)
    this.running.set(sourceId, task)
    void task
      .catch((error: unknown) => {
        console.warn('[remote-cache] 封面缓存任务异常：', error)
      })
      .finally(() => {
        if (this.running.get(sourceId) === task) this.running.delete(sourceId)
      })
  }

  /** 该源是否有预热任务在跑（测试与诊断用）。 */
  isRunning(sourceId: string): boolean {
    return this.running.has(sourceId)
  }

  private async run(sourceId: string, label: string): Promise<void> {
    const { store, scanner, remotePages, getProvider } = this.deps
    const seen = new Set<string>()
    let added = 0
    for (;;) {
      const current = store.getSource(sourceId)
      if (current === null || current.kind === 'local') return
      // 扫描暂停 → 封面也别去读 NAS，否则「暂停」名不副实
      if (scanner.isPaused(sourceId)) {
        await sleep(PAUSED_POLL_MS)
        continue
      }
      const pending = store
        .listBooksOfSource(sourceId)
        .filter(
          (book) =>
            book.coverPath === null &&
            !seen.has(book.id) &&
            (book.kind === 'comic' || book.format === 'epub' || book.format === 'image')
        )
      if (pending.length === 0) {
        // 扫描还在跑：等下一批书目出现；扫描结束且没有待补的书 → 收工
        if (!scanner.isScanning(sourceId)) break
        await sleep(IDLE_POLL_MS)
        continue
      }
      if (seen.size >= REMOTE_COVER_LIMIT) break
      const batch = pending.slice(0, BATCH_SIZE)
      for (const book of batch) seen.add(book.id)
      try {
        const stats = await remotePages.warm(sourceId, batch, getProvider(current))
        added += stats.added
      } catch (error) {
        console.warn('[remote-cache] 补第一页缓存失败：', error)
      }
      // 给扫描让路：抽封面是后台活，不能把 SMB 连接占满
      await sleep(BATCH_GAP_MS)
    }
    if (added > 0) {
      console.info(`[remote-cache] 「${label}」缓存了 ${added} 本第一页`)
    }
  }
}
