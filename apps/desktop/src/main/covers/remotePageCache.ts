/**
 * 远程源的第一页缓存。
 *
 * 为什么远程源要单独一套：
 *  - 本地源的封面抽取是「读一个文件」，成本可忽略；
 *  - 远程源的首页要过网络，一次往返几十到几百毫秒。几千本书全量抽一遍
 *    会把扫描拖成几十分钟，而且用户在扫描完成前什么都看不到。
 *
 * 所以这里的策略是**扫描不等待、后台慢慢补**：
 *  1. 扫描只负责列出书目，不碰第一页；
 *  2. 扫描结束后在后台按低并发（默认 3）逐本抽第一页；
 *  3. 每本都有超时上限，慢的源不会把整个队列拖死；
 *  4. 抽到的第一页落到 `<缓存根>/remote/<bookId>.<ext>`，
 *    位置跟着缓存根走 —— 用户改缓存位置，远程首页缓存跟着走。
 *
 * 书架卡片读第一页时先查本地缓存，命中就直接显示，不再走网络。
 *
 * 目录布局刻意做成**扁平**的（不按 sourceId 再分一级）：
 * bookId 已经是 sourceId + relPath 的哈希，全局唯一；
 * 扁平之后 lpcover 协议只要在两个目录里各找一次即可，不必反查书库。
 */

import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import type { BookItem, FileSystemProvider } from '@reader/core'
import { extractFirstPage } from './firstPage'

/** bookId 允许的字符：与 lpcover 协议保持一致，杜绝路径穿越 */
const BOOK_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
/** sourceId 同理 */
const SOURCE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

/** 单本第一页的等待上限。远程源卡住时最多浪费这么久。 */
const DEFAULT_TIMEOUT_MS = 20_000
/** 后台补缓存的并发数。网络 IO 慢，并发高了对 NAS 是灾难 */
const DEFAULT_CONCURRENCY = 3
/** 单本源一次最多补多少本。多补也没意义——用户不会翻到那么深。 */
const MAX_PER_SOURCE = 2000

export interface RemotePageCacheOptions {
  /** 缓存根下的 remote 子目录 */
  remoteDir: string
  /** 单本超时 */
  timeoutMs?: number
  /** 后台补缓存并发 */
  concurrency?: number
  /** 进度回调（已完成 / 总数） */
  onProgress?: (done: number, total: number) => void
}

export interface RemoteCacheStats {
  /** 已缓存的第一页数量 */
  cached: number
  /** 本次新缓存的数量 */
  added: number
}

export class RemotePageCache {
  private readonly remoteDir: string
  private readonly timeoutMs: number
  private readonly concurrency: number
  private readonly onProgress: ((done: number, total: number) => void) | null

  constructor(options: RemotePageCacheOptions) {
    this.remoteDir = path.resolve(options.remoteDir)
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY)
    this.onProgress = options.onProgress ?? null
  }

  /** 某本书的第一页缓存路径；不存在返回 null。 */
  async pathOf(sourceId: string, bookId: string): Promise<string | null> {
    void sourceId
    if (!BOOK_ID_PATTERN.test(bookId)) return null
    for (const extension of REMOTE_EXTENSIONS) {
      const candidate = path.join(this.remoteDir, `${bookId}.${extension}`)
      try {
        const stats = await fsp.stat(candidate)
        if (stats.isFile() && stats.size > 0) return candidate
      } catch {
        // 继续试下一个扩展名
      }
    }
    return null
  }

  /**
   * 补一个源的第一页缓存。**不阻塞调用方** —— 内部开后台任务。
   *
   * 返回一个 promise 供测试与关停时 await，正常路径直接忽略。
   */
  warm(
    sourceId: string,
    books: readonly BookItem[],
    provider: FileSystemProvider
  ): Promise<RemoteCacheStats> {
    const task = this.run(sourceId, books, provider).catch((error: unknown) => {
      console.warn('[remote-cache] 补缓存失败：', error)
      return { cached: 0, added: 0 }
    })
    // 挂到 unhandledRejection 上避免 Node 报警；调用方仍可 await task
    task.catch(() => undefined)
    return task
  }

  private async run(
    sourceId: string,
    books: readonly BookItem[],
    provider: FileSystemProvider
  ): Promise<RemoteCacheStats> {
    if (!SOURCE_ID_PATTERN.test(sourceId)) return { cached: 0, added: 0 }

    const targets = books
      .filter((book) => book.kind === 'comic' || book.format === 'epub' || book.format === 'image')
      .slice(0, MAX_PER_SOURCE)

    let cursor = 0
    let done = 0
    let added = 0
    let cached = 0

    const worker = async (): Promise<void> => {
      for (;;) {
        const index = cursor
        cursor += 1
        if (index >= targets.length) return
        const book = targets[index]
        if (book === undefined) return

        try {
          const existing = await this.pathOf(sourceId, book.id)
          if (existing !== null) {
            cached += 1
          } else {
            const written = await this.fetchOne(sourceId, book, provider)
            if (written !== null) added += 1
          }
        } catch (error) {
          // 单本失败不影响队列
          console.warn(`[remote-cache] 「${book.relPath}」第一页缓存失败：`, error)
        }

        done += 1
        this.onProgress?.(done, targets.length)
        // 让出事件循环：补缓存是后台任务，不能挡住界面
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
    }

    const workerCount = Math.max(1, Math.min(this.concurrency, targets.length))
    await Promise.all(Array.from({ length: workerCount }, () => worker()))
    return { cached, added }
  }

  /** 取一页并落盘；任何一步失败都返回 null（不抛）。 */
  private async fetchOne(
    sourceId: string,
    book: BookItem,
    provider: FileSystemProvider
  ): Promise<string | null> {
    if (!BOOK_ID_PATTERN.test(book.id)) return null

    const page = await withTimeout(
      extractFirstPage(book, provider),
      this.timeoutMs,
      `「${book.title}」第一页`
    ).catch(() => null)
    if (page === null || page.bytes.length === 0) return null

    const extension = extensionOf(page.name)
    if (!REMOTE_EXTENSION_SET.has(extension)) return null

    const target = path.join(this.remoteDir, `${book.id}.${extension}`)
    const tempPath = `${target}.tmp`
    try {
      await fsp.mkdir(this.remoteDir, { recursive: true })
      await fsp.writeFile(tempPath, page.bytes)
      await fsp.rename(tempPath, target)
    } catch (error) {
      await fsp.unlink(tempPath).catch(() => undefined)
      console.warn(`[remote-cache] 写入失败「${book.relPath}」：`, error)
      return null
    }
    return target
  }
}

/** 可以落盘的首图扩展名 */
const REMOTE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp'] as const
const REMOTE_EXTENSION_SET = new Set<string>(REMOTE_EXTENSIONS)

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return ''
  return name.slice(dot + 1).toLowerCase()
}

/**
 * 超时包装。
 *
 * 注意：超时只是**放弃等待**，底层 promise 仍在跑（网络连接不会因此断掉）。
 * 这对缓存任务可接受 —— 迟到的结果会被 fetchOne 内的 catch 吞掉。
 */
async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: NodeJS.Timeout | null = null
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} 超过 ${timeoutMs}ms`)), timeoutMs)
      }),
    ])
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}
