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
 *
 * 内容身份（修复「换文件命中旧缓存」）：
 * 图片旁边写一个 `<bookId>.meta.json` sidecar，记录 sourceId、规范化 uri 与
 * 远端身份（size/mtime；WebDAV 的 ETag 只在 provider 内部可见，core 契约的
 * stat 不带它）。warm 时先 stat 远端，身份一致才跳过下载；身份变了就重新抽取
 * 并原子替换图片与 sidecar。拿不到任何身份时**不写缓存**并留 note。
 * 旧版本遗留、没有 sidecar 的图片不被 pathOf 当作命中（但不主动删除，
 * lpcover 协议仍可直接读，warm 会在下次扫描时补写身份）。
 *
 * ── 失效接线（调用点在本文件之外，主进程装配处接线；本类不反向依赖业务层）──
 * 1. 书被删除：`coverService.remove(bookId)`（main/covers/coverService.ts）
 *    附近调 `invalidateBook(bookId)`；
 * 2. 源被移除 / 换地址重挂：`forgetProvider(sourceId)`（main/index.ts）附近
 *    调 `invalidateSource(sourceId)`；
 * 3. 封面换成自定义 / 清除自定义：`coverService.setCustom` / `clearCustom`
 *    （或其 IPC 调用点 main/ipc/reading.ts）调 `invalidateBook(bookId)`，
 *    强制下次按远端身份重抽；显示档清理由 `clearDisplayCache` 负责；
 * 4. 远端文件被删除 / 改名 / 移动：provider 已清内存字节缓存，磁盘首页可按
 *    uri 前缀调 `invalidateUriPrefix(sourceId, uri)`（目录树前缀匹配）。
 */

import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import type { BookItem, FileSystemProvider } from '@reader/core'
import { extractFirstPage } from './firstPage'
import {
  canonicalAnyRemoteUri,
  identityFromRemoteEntry,
  parseRemotePageSidecar,
  remoteUriMatchesPrefix,
  serializeRemotePageSidecar,
  shouldReuseRemotePage,
  type RemoteContentIdentity,
  type RemotePageSidecar
} from '../providers/remote/remoteCommon'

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
/** 磁盘 sidecar 的年龄上限；0 = 不按年龄过期（身份比对是主正确性机制）。 */
const DEFAULT_MAX_AGE_MS = 0

export interface RemotePageCacheOptions {
  /** 缓存根下的 remote 子目录 */
  remoteDir: string
  /** 单本超时 */
  timeoutMs?: number
  /** 后台补缓存并发 */
  concurrency?: number
  /** 进度回调（已完成 / 总数） */
  onProgress?: (done: number, total: number) => void
  /**
   * sidecar 最大年龄（ms）。超过后 pathOf 不再声称命中、warm 会重新 stat。
   * 默认 0：不按年龄过期，只靠远端身份比对与显式失效。
   */
  maxAgeMs?: number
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
  private readonly maxAgeMs: number
  private readonly onProgress: ((done: number, total: number) => void) | null
  /** 同一 bookId 的「无身份 / 跨源」note 只打一次，避免扫描时刷屏 */
  private readonly noted = new Set<string>()

  constructor(options: RemotePageCacheOptions) {
    this.remoteDir = path.resolve(options.remoteDir)
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY)
    this.maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS
    this.onProgress = options.onProgress ?? null
  }

  private noteOnce(key: string, message: string): void {
    if (this.noted.has(key)) return
    this.noted.add(key)
    console.warn(`[remote-cache] ${message}`)
  }

  /**
   * 某本书的第一页缓存路径；不存在、身份缺失或跨源时返回 null。
   *
   * 注意：这里只做本地信任判断（sidecar 的 sourceId / 年龄），不触网；
   * 远端身份比对发生在 warm 的 fetchOne 里。lpcover 协议直接按文件名读盘，
   * 不经过本方法，因此「远端已换文件但 warm 尚未重验」的窗口仍可能由协议
   * 读到旧图——这是已知残余窗口，见交付说明。
   */
  async pathOf(sourceId: string, bookId: string): Promise<string | null> {
    if (!BOOK_ID_PATTERN.test(bookId)) return null
    const image = await this.findImageFile(bookId)
    if (image === null) return null

    const meta = await this.readSidecar(bookId)
    if (meta === null) {
      // 旧版本遗留 / sidecar 损坏 / 写入时拿不到身份：不能证明内容未变。
      // 不主动删图（lpcover 协议仍可直接读），但不向 coverService 声称命中，
      // 让它走网络重抽；warm 下次会补写 sidecar。
      this.noteOnce(
        `missing-meta:${bookId}`,
        `「${bookId}」缺少内容身份记录，本次不按远程缓存命中处理`
      )
      return null
    }
    if (meta.sourceId !== sourceId) {
      // 跨源孤儿（bookId 哈希碰撞 / 源删除后重挂）：图片与 sidecar 一起清掉，
      // 避免 lpcover 协议按 bookId 串到别的源的封面。
      this.noteOnce(
        `source-mismatch:${bookId}`,
        `「${bookId}」缓存属于其他源，已清理`
      )
      await this.deleteBookFiles(bookId)
      return null
    }
    if (this.maxAgeMs > 0 && Date.now() - meta.cachedAt > this.maxAgeMs) {
      return null
    }
    return image
  }

  /** 按扩展名顺序找磁盘上的图片文件；没有返回 null。 */
  private async findImageFile(bookId: string): Promise<string | null> {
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

  private sidecarPath(bookId: string): string {
    return path.join(this.remoteDir, `${bookId}.meta.json`)
  }

  private async readSidecar(bookId: string): Promise<RemotePageSidecar | null> {
    try {
      const text = await fsp.readFile(this.sidecarPath(bookId), 'utf8')
      return parseRemotePageSidecar(text)
    } catch {
      return null
    }
  }

  private async writeSidecar(bookId: string, meta: RemotePageSidecar): Promise<void> {
    const target = this.sidecarPath(bookId)
    const temp = `${target}.tmp`
    try {
      await fsp.mkdir(this.remoteDir, { recursive: true })
      await fsp.writeFile(temp, serializeRemotePageSidecar(meta), 'utf8')
      await fsp.rename(temp, target)
    } catch (error) {
      await fsp.unlink(temp).catch(() => undefined)
      // sidecar 写失败不影响图片本身：下次 warm 会重新抽取并补写
      console.warn(`[remote-cache] 身份记录写入失败「${bookId}」：`, error)
    }
  }

  /** 删除某本书的全部图片扩展名与 sidecar（失效入口共用）。 */
  async deleteBookFiles(bookId: string): Promise<void> {
    if (!BOOK_ID_PATTERN.test(bookId)) return
    await Promise.all([
      ...REMOTE_EXTENSIONS.map((extension) =>
        fsp
          .unlink(path.join(this.remoteDir, `${bookId}.${extension}`))
          .catch(() => undefined)
      ),
      fsp.unlink(this.sidecarPath(bookId)).catch(() => undefined)
    ])
  }

  /** 列出全部可解析的 sidecar（sourceId / uri 前缀失效扫描用）。 */
  private async listSidecars(): Promise<
    Array<{ bookId: string; meta: RemotePageSidecar }>
  > {
    let names: string[]
    try {
      names = await fsp.readdir(this.remoteDir)
    } catch {
      return []
    }
    const result: Array<{ bookId: string; meta: RemotePageSidecar }> = []
    for (const name of names) {
      if (!name.endsWith('.meta.json')) continue
      const bookId = name.slice(0, -'.meta.json'.length)
      if (!BOOK_ID_PATTERN.test(bookId)) continue
      const meta = await this.readSidecar(bookId)
      if (meta !== null) result.push({ bookId, meta })
    }
    return result
  }

  /** 书被删除时调用：清掉图片与身份记录。 */
  async invalidateBook(bookId: string): Promise<void> {
    await this.deleteBookFiles(bookId)
  }

  /** 源被移除 / 换地址重挂时调用：清掉该源的全部磁盘首页缓存。 */
  async invalidateSource(sourceId: string): Promise<void> {
    if (!SOURCE_ID_PATTERN.test(sourceId)) return
    const sidecars = await this.listSidecars()
    await Promise.all(
      sidecars
        .filter(({ meta }) => meta.sourceId === sourceId)
        .map(({ bookId }) => this.deleteBookFiles(bookId))
    )
  }

  /** 远端文件删除 / 改名 / 移动时按 uri 前缀（目录树）失效。 */
  async invalidateUriPrefix(sourceId: string, uriPrefix: string): Promise<void> {
    if (!SOURCE_ID_PATTERN.test(sourceId)) return
    const canonicalPrefix = canonicalAnyRemoteUri(uriPrefix)
    const sidecars = await this.listSidecars()
    await Promise.all(
      sidecars
        .filter(({ meta }) => {
          if (meta.sourceId !== sourceId) return false
          return remoteUriMatchesPrefix(
            canonicalAnyRemoteUri(meta.uri),
            canonicalPrefix
          )
        })
        .map(({ bookId }) => this.deleteBookFiles(bookId))
    )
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
          // fetchOne 内部先 stat 远端身份：一致则复用（cached），
          // 身份变化或首次抽取才真正下载/解码（added）。
          const result = await this.fetchOne(sourceId, book, provider)
          if (result === null) {
            // 失败、超时或服务端给不出身份：不计入成功数
          } else if (result.reused) {
            cached += 1
          } else {
            added += 1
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

  /**
   * 取一页并落盘；任何一步失败都返回 null（不抛）。
   *
   * 返回 reused=true 表示远端身份与磁盘 sidecar 一致、没有重新下载；
   * reused=false 表示本次新抽取并写入。
   */
  private async fetchOne(
    sourceId: string,
    book: BookItem,
    provider: FileSystemProvider
  ): Promise<{ path: string; reused: boolean } | null> {
    if (!BOOK_ID_PATTERN.test(book.id)) return null

    // 1) 先取远端身份。拿不到（stat 失败 / 服务端不给 size/mtime）就不写缓存，
    //    也不把旧图当命中——宁可下次再试，绝不盲命中。
    const identity = await this.resolveIdentity(book, provider)
    if (identity === null) {
      this.noteOnce(
        `no-identity:${book.id}`,
        `「${book.relPath}」远端未提供 size/mtime/etag，本次不写远程首页缓存`
      )
      return null
    }

    // 2) 磁盘已有同身份图片：跳过抽取与下载。
    const existingImage = await this.findImageFile(book.id)
    const existingMeta = await this.readSidecar(book.id)
    if (
      existingImage !== null &&
      shouldReuseRemotePage(existingMeta, sourceId, identity, Date.now(), this.maxAgeMs)
    ) {
      return { path: existingImage, reused: true }
    }

    // 3) 抽取第一页（内部走 provider 范围读 / 整包读）。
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
      // 扩展名可能变化（jpg→png）：删掉同 bookId 的旧扩展名，
      // 否则 findImageFile 按固定顺序可能先命中旧图。
      await Promise.all(
        REMOTE_EXTENSIONS.filter((ext) => ext !== extension).map((ext) =>
          fsp
            .unlink(path.join(this.remoteDir, `${book.id}.${ext}`))
            .catch(() => undefined)
        )
      )
    } catch (error) {
      await fsp.unlink(tempPath).catch(() => undefined)
      console.warn(`[remote-cache] 写入失败「${book.relPath}」：`, error)
      return null
    }

    // 4) 写身份 sidecar。失败不影响图片本身，下次 warm 会重抽并补写。
    const meta: RemotePageSidecar = {
      v: 1,
      sourceId,
      uri: canonicalAnyRemoteUri(book.uri),
      identity,
      cachedAt: Date.now(),
      ext: extension
    }
    await this.writeSidecar(book.id, meta)
    return { path: target, reused: false }
  }

  /** stat 远端文件并提取身份；任何失败都返回 null（调用方按「无身份」处理）。 */
  private async resolveIdentity(
    book: BookItem,
    provider: FileSystemProvider
  ): Promise<RemoteContentIdentity | null> {
    try {
      const entry = await provider.stat(book.uri)
      return identityFromRemoteEntry(entry)
    } catch {
      return null
    }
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
