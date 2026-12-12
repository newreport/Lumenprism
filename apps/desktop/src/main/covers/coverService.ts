/**
 * 封面缓存。
 *
 * 目标：书架上每本书最终都有且只有一个封面文件，命名固定为 `<bookId>.<ext>`，
 * 由 lpcover:// 协议按 bookId 直接取。
 *
 * 两档策略（4000 本级的书库必须这么分）：
 *  - 扫描时就抽：folder / image / epub —— 单文件顺序读，代价可控；
 *  - 懒抽：zip / cbz —— 解包中央目录的成本留给「卡片进入视口」时，
 *    扫描 3569 个 zip 不会因为封面把一次扫描拖成几分钟。
 *
 * 缩略图统一转 400px 宽 JPEG：磁盘上几千张原图（每张 2-5MB）不可接受。
 * nativeImage 解不了的格式（webp/jxl 视平台而定）退回原字节，
 * 至少保证「有封面可用」，而不是给用户一片灰格子。
 *
 * 一期遗留的大图不会自己变小：compactCache() 在启动后（延迟、异步）做一次性
 * 原地重编码，跑完写 `.compact-v2` 标记，之后每次启动直接跳过。
 */

import { nativeImage } from 'electron'
import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import type { BookItem } from '@reader/core'
import {
  extractTarEntry,
  extractZipEntry,
  imageEntries,
  isImageName,
  openNovel,
  readImageSize,
  readMobiCover,
  readTarDirectory,
  readZipDirectory,
  tarImageEntries,
  createUmdPageSource,
} from '@reader/core'
import type { FileSystemProvider } from '@reader/core'
import { createDjvuPageSource } from '../library/djvuPageSource'
import { openChmNovel } from '../library/chmNovel'

const MAX_INPUT_BYTES = 12 * 1024 * 1024
const MAX_COVER_WIDTH = 400
const JPEG_QUALITY = 82
const BOOK_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
/**
 * 只读图片头的字节上限。JPEG 的 SOF 段通常紧跟在文件头 / EXIF / ICC 之后，
 * 512KB 对封面（400px 缩略图或用户自定义图）足够；读不到尺寸时回退整文件解码。
 */
const ASPECT_HEADER_BYTES = 512 * 1024

/** 历史封面压缩：超过这个体积、或宽度超标就重编码 */
const COMPACT_MIN_BYTES = 200 * 1024
const COMPACT_MARKER = '.compact-v3'
const COMPACT_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}\.(jpg|jpeg|png|webp|gif|avif|bmp|jxl)$/i

/** 可以按原字节落盘的扩展名白名单（lpcover 协议也认这一组） */
export const COVER_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'jxl'] as const
const COVER_EXTENSION_SET = new Set<string>(COVER_EXTENSIONS)

export interface CompactCacheResult {
  scanned: number
  rewritten: number
  bytesBefore: number
  bytesAfter: number
}

/**
 * 宽高比内存缓存条目。file/mtime/size 是封面文件身份：
 * 自定义封面切换、原封面被重新写入后身份变化，旧比例不会被复用。
 */
interface AspectCacheEntry {
  aspect: number
  file: string
  mtimeMs: number
  size: number
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return ''
  return name.slice(dot + 1).toLowerCase()
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
}

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  jxl: 'image/jxl',
}

export interface CoverServiceOptions {
  coversDir: string
  /** nativeImage 解不了的格式（webp/jxl）交给 Chromium 离屏转码；缺省则退回原字节 */
  transcode?: (bytes: Uint8Array, mime: string) => Promise<Uint8Array | null>
  /**
   * 远程源的第一页缓存查询。
   *
   * 远程源的第一页缓存在 `<缓存根>/remote/<sourceId>/`，与本地封面分开放。
   * 书架卡片取图时先查这里：命中就直接显示，不再走网络。
   */
  remoteLookup?: (sourceId: string, bookId: string) => Promise<string | null>
  /**
   * 封面被删 / 换自定义封面时，通知远程首页缓存一起失效。
   *
   * 远程首页缓存按「源 + uri + 内容身份」分文件存，书被删或封面被覆盖后
   * 不清理会留下孤儿文件，甚至让 `lpcover` 协议按旧文件名吐旧图。
   * 这里只留一个回调，coverService 不直接依赖缓存实现（避免循环依赖）。
   */
  remoteInvalidateBook?: (bookId: string) => void | Promise<void>
}

export class CoverService {
  private readonly coversDir: string
  private readonly transcode: ((bytes: Uint8Array, mime: string) => Promise<Uint8Array | null>) | null
  private readonly remoteLookup:
    | ((sourceId: string, bookId: string) => Promise<string | null>)
    | null
  private readonly remoteInvalidateBook: ((bookId: string) => void | Promise<void>) | null
  /** 同一本书的并发抽取合并成一个 Promise，避免书架重复解包 */
  private readonly inflight = new Map<string, Promise<boolean>>()
  /** 目录名索引：4000 本书逐本试 8 个扩展名会产生上万次 stat，这里一次 readdir 兜住 */
  private index: Set<string> | null = null
  /**
   * 封面宽高比缓存（REQ-18）：`bookId` → 宽 / 高 + 文件身份。
   *
   * 只在内存里：它是从封面文件**推算**出来的派生值，落盘由 `LibraryStore`
   * 负责（coverService 不该知道书库的存在 —— 那样就成了循环依赖）。
   * 有了这层缓存，同一本书不会被反复读盘解码。
   */
  private readonly aspectCache = new Map<string, AspectCacheEntry>()
  /** 同一封面文件身份的并发宽高比计算合并成一个 Promise。 */
  private readonly aspectInflight = new Map<string, Promise<number | null>>()
  /** `stats()` 的短期缓存：目录几千文件，用户来回切设置栏时不必重扫（见 stats 注释） */
  private statsCache: { at: number; value: { count: number; bytes: number } } | null = null

  constructor(options: CoverServiceOptions) {
    this.coversDir = path.resolve(options.coversDir)
    this.transcode = options.transcode ?? null
    this.remoteLookup = options.remoteLookup ?? null
    this.remoteInvalidateBook = options.remoteInvalidateBook ?? null
  }

  async has(bookId: string): Promise<boolean> {
    return (await this.pathOf(bookId)) !== null
  }

  async pathOf(bookId: string): Promise<string | null> {
    if (!BOOK_ID_PATTERN.test(bookId)) return null
    const names = await this.names()
    let hit: string | null = null
    for (const extension of COVER_EXTENSIONS) {
      const fileName = `${bookId}.${extension}`
      if (names.has(fileName)) {
        hit = path.join(this.coversDir, fileName)
        break
      }
    }
    if (hit === null) {
      // 可能是外部改动（迁移 / 用户手动放图）：刷新一次索引再判
      const refreshed = await this.refreshNames()
      for (const extension of COVER_EXTENSIONS) {
        const fileName = `${bookId}.${extension}`
        if (refreshed.has(fileName)) {
          hit = path.join(this.coversDir, fileName)
          break
        }
      }
      if (hit === null) return null
    }
    try {
      const stats = await fsp.stat(hit)
      return stats.isFile() && stats.size > 0 ? hit : null
    } catch {
      return null
    }
  }

  /** 用 nativeImage 统一转成 400px 宽 JPEG；失败返回 null。 */
  async ingest(bookId: string, bytes: Uint8Array, sourceName: string): Promise<string | null> {
    if (!BOOK_ID_PATTERN.test(bookId)) {
      console.warn('[cover] 非法的 bookId：', bookId)
      return null
    }
    return this.ingestAs(bookId, bytes, sourceName)
  }

  /**
   * 自定义封面：用户选的本地图片，落成 `<bookId>.custom.<ext>`。
   *
   * 与原封面 `<bookId>.<ext>` **并存**：`lpcover://` 优先返回自定义那份，
   * 恢复原封面只需 `clearCustom` —— 不碰挂载源、不重新解包，离线也瞬间还原。
   */
  async setCustom(bookId: string, bytes: Uint8Array, sourceName: string): Promise<string | null> {
    if (!BOOK_ID_PATTERN.test(bookId)) return null
    const saved = await this.ingestAs(`${bookId}.custom`, bytes, sourceName)
    if (saved !== null) {
      await this.clearDisplayCache(bookId)
      // 封面换了，远程首页缓存里那张旧图也要作废，否则协议层还可能吐旧图
      await this.remoteInvalidateBook?.(bookId)
    }
    return saved
  }

  /** 自定义封面文件路径；没有返回 null。 */
  async customPathOf(bookId: string): Promise<string | null> {
    if (!BOOK_ID_PATTERN.test(bookId)) return null
    const names = await this.names()
    for (const extension of COVER_EXTENSIONS) {
      const fileName = `${bookId}.custom.${extension}`
      if (names.has(fileName)) {
        const full = path.join(this.coversDir, fileName)
        try {
          const stats = await fsp.stat(full)
          if (stats.isFile() && stats.size > 0) return full
        } catch {
          // 继续试下一个扩展名
        }
      }
    }
    return null
  }

  /** 删自定义封面（恢复原封面）；顺带清显示档缓存，否则书架还显示旧图。 */
  async clearCustom(bookId: string): Promise<void> {
    if (!BOOK_ID_PATTERN.test(bookId)) return
    this.aspectCache.delete(bookId)
    this.statsCache = null
    await Promise.all(
      COVER_EXTENSIONS.map((extension) => {
        const fileName = `${bookId}.custom.${extension}`
        this.index?.delete(fileName)
        return fsp.unlink(path.join(this.coversDir, fileName)).catch(() => undefined)
      }),
    )
    await this.clearDisplayCache(bookId)
    await this.remoteInvalidateBook?.(bookId)
  }

  /**
   * 清掉某本书的全部显示档（`<coversDir>/.display/<bookId>_<w>_<kb>[_<version>].jpg`）。
   * 换封面后必须调：文件名虽带源版本后缀，但统一以 `<bookId>_` 为前缀，
   * 按前缀删除即可覆盖旧版与新版，不清会一直吐旧缩略图。
   */
  async clearDisplayCache(bookId: string): Promise<void> {
    if (!BOOK_ID_PATTERN.test(bookId)) return
    const dir = path.join(this.coversDir, '.display')
    let entries: string[]
    try {
      entries = await fsp.readdir(dir)
    } catch {
      return
    }
    const prefix = `${bookId}_`
    await Promise.all(
      entries
        .filter((name) => name.startsWith(prefix))
        .map((name) => fsp.unlink(path.join(dir, name)).catch(() => undefined)),
    )
  }

  /** 真正的落盘：`stem` 是文件名主干（`<id>` 或 `<id>.custom`）。 */
  private async ingestAs(stem: string, bytes: Uint8Array, sourceName: string): Promise<string | null> {
    const bookId = stem.split('.')[0] ?? stem
    if (bytes.length === 0 || bytes.length > MAX_INPUT_BYTES) return null

    await fsp.mkdir(this.coversDir, { recursive: true })

    const converted = this.toThumbnail(bytes)
    if (converted !== null) {
      const saved = await this.writeCover(stem, converted.bytes, 'jpg')
      if (saved !== null && converted.aspect !== null) {
        const st = await fsp.stat(saved).catch(() => null)
        this.aspectCache.set(bookId, {
          aspect: converted.aspect,
          file: saved,
          mtimeMs: st?.mtimeMs ?? 0,
          size: converted.bytes.length,
        })
      }
      return saved
    }

    // nativeImage 解不了的格式（主要是 webp）：交给离屏 Chromium 转码，
    // 这样新抽出来的封面也是 400px 缩略图，而不是动辄 2MB 的原图。
    const mime = MIME_BY_EXTENSION[extensionOf(sourceName)] ?? ''
    if (this.transcode !== null && mime.length > 0) {
      const transcoded = await this.transcode(bytes, mime)
      if (transcoded !== null) {
        const saved = await this.writeCover(stem, transcoded, 'jpg')
        if (saved !== null) {
          // 转码结果同样能算宽高比（REQ-18）；算不出就留 null，界面回退 2:3
          const aspect = this.aspectOfBytes(transcoded)
          if (aspect !== null) {
            const st = await fsp.stat(saved).catch(() => null)
            this.aspectCache.set(bookId, {
              aspect,
              file: saved,
              mtimeMs: st?.mtimeMs ?? 0,
              size: transcoded.length,
            })
          }
        }
        return saved
      }
    }

    // 实在解不了：原字节 + 原扩展名，至少 <img> 能显示
    let extension = extensionOf(sourceName)
    if (!COVER_EXTENSION_SET.has(extension)) {
      if (!isJpeg(bytes)) {
        console.warn(`[cover] 无法解码且扩展名不在白名单（${sourceName}），跳过`)
        return null
      }
      extension = 'jpg'
    }
    return this.writeCover(stem, bytes, extension)
  }

  /** 书架懒加载入口：缺封面才抽；返回最终是否有封面。 */
  async ensure(book: BookItem, provider: FileSystemProvider): Promise<boolean> {
    if (await this.has(book.id)) return true

    // 远程源优先查本地第一页缓存：命中就等于「有封面」，
    // 完全不必再过网络抽一次（远程源的抽取动辄几百毫秒一趟）。
    if (this.remoteLookup !== null) {
      const cached = await this.remoteLookup(book.sourceId, book.id).catch(() => null)
      if (cached !== null) return true
    }

    const running = this.inflight.get(book.id)
    if (running !== undefined) return running

    const task = this.extract(book, provider)
      .catch((error: unknown) => {
        console.warn(`[cover] 抽取封面失败「${book.title}」：`, error)
        // 临时性失败（盘休眠、权限）必须让渲染层知道可以重试；
        // 返回 false 会被当成「这本书没有封面」永久落成占位图。
        throw new Error('封面抽取失败，请稍后重试')
      })
      .finally(() => {
        this.inflight.delete(book.id)
      })
    this.inflight.set(book.id, task)
    return task
  }

  async remove(bookId: string): Promise<void> {
    if (!BOOK_ID_PATTERN.test(bookId)) return
    this.aspectCache.delete(bookId)
    this.statsCache = null
    await Promise.all(
      COVER_EXTENSIONS.map((extension) => {
        this.index?.delete(`${bookId}.${extension}`)
        this.index?.delete(`${bookId}.custom.${extension}`)
        return Promise.all([
          fsp.unlink(path.join(this.coversDir, `${bookId}.${extension}`)).catch(() => undefined),
          fsp.unlink(path.join(this.coversDir, `${bookId}.custom.${extension}`)).catch(() => undefined),
        ])
      }),
    )
    await this.clearDisplayCache(bookId)
    await this.remoteInvalidateBook?.(bookId)
  }

  /**
   * 封面宽高比（宽 / 高，REQ-18）。
   *
   * 取法顺序：
   *  1. 内存缓存且文件身份（路径 + mtime + size）未变（本次会话抽过 / 算过）；
   *  2. 只读图片头解析尺寸 —— **存量书走的就是这条路**：封面早就在盘上，
   *     但当年没有记过比例，不重扫整库也能补上，且不必整文件读入解码；
   *  3. 头解析不支持（AVIF/JXL 等）或头不完整时，回退整文件读入 + nativeImage
   *     解码（与旧实现一致）；
   *  4. 都没有 → null（界面回退 2:3）。
   *
   * 同一文件身份的并发调用合并成一次计算。注意算的是**缩略图**的比例：
   * 缩略图按宽度等比缩放，比例与原图一致。
   */
  async aspectOf(bookId: string): Promise<number | null> {
    if (!BOOK_ID_PATTERN.test(bookId)) return null
    const identity = await this.resolveCoverIdentity(bookId)
    if (identity === null) {
      this.aspectCache.delete(bookId)
      return null
    }

    const cached = this.aspectCache.get(bookId)
    if (
      cached !== undefined &&
      cached.file === identity.file &&
      cached.size === identity.size &&
      (cached.mtimeMs === 0 || cached.mtimeMs === identity.mtimeMs)
    ) {
      return cached.aspect
    }

    const inflightKey = `${bookId}\u0000${identity.file}\u0000${Math.round(
      identity.mtimeMs
    )}\u0000${identity.size}`
    const running = this.aspectInflight.get(inflightKey)
    if (running !== undefined) return running

    const task = this.computeAspect(identity.file)
      .then((aspect) => {
        if (aspect === null) return null
        // 计算期间用户可能换了自定义封面 / 删了书：只有仍是同一文件身份时
        // 才写缓存，避免旧计算结果覆盖新封面的比例。
        return this.resolveCoverIdentity(bookId).then((current) => {
          if (
            current !== null &&
            current.file === identity.file &&
            current.mtimeMs === identity.mtimeMs &&
            current.size === identity.size
          ) {
            this.aspectCache.set(bookId, {
              aspect,
              file: identity.file,
              mtimeMs: identity.mtimeMs,
              size: identity.size,
            })
          }
          return aspect
        })
      })
      .finally(() => {
        if (this.aspectInflight.get(inflightKey) === task) {
          this.aspectInflight.delete(inflightKey)
        }
      })
    this.aspectInflight.set(inflightKey, task)
    return task
  }

  /** 当前生效封面（自定义优先）的文件身份；没有封面返回 null。 */
  private async resolveCoverIdentity(
    bookId: string
  ): Promise<{ file: string; mtimeMs: number; size: number } | null> {
    const filePath = (await this.customPathOf(bookId)) ?? (await this.pathOf(bookId))
    if (filePath === null) return null
    try {
      const stats = await fsp.stat(filePath)
      if (!stats.isFile() || stats.size <= 0) return null
      return { file: filePath, mtimeMs: stats.mtimeMs, size: stats.size }
    } catch {
      return null
    }
  }

  /** 先读文件头解析；失败再整文件解码（覆盖头解析不支持的格式）。 */
  private async computeAspect(filePath: string): Promise<number | null> {
    const header = await this.readImageHeader(filePath)
    if (header !== null) {
      const size = readImageSize(header)
      if (size !== null && size.width > 0 && size.height > 0) {
        return size.width / size.height
      }
    }
    try {
      const buffer = await fsp.readFile(filePath)
      return this.aspectOfBytes(
        new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
      )
    } catch {
      return null
    }
  }

  /** 只读前 ASPECT_HEADER_BYTES 字节；文件更小则读全量。 */
  private async readImageHeader(filePath: string): Promise<Uint8Array | null> {
    let handle: fsp.FileHandle | null = null
    try {
      handle = await fsp.open(filePath, 'r')
      const stats = await handle.stat()
      const length = Math.min(ASPECT_HEADER_BYTES, stats.size)
      if (length <= 0) return null
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, 0)
      if (bytesRead <= 0) return null
      return new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead)
    } catch {
      return null
    } finally {
      await handle?.close().catch(() => undefined)
    }
  }

  async stats(): Promise<{ count: number; bytes: number }> {
    /*
     * 封面目录是「几千个文件」量级（真实环境 3196 张）。
     * 旧实现串行 `await stat`，一次请求要排几千个文件系统往返；而它跑在
     * **主进程**里，会把设置页「数据与缓存」的进入硬生生拖卡。
     *
     * 两个修法叠加：
     *  1. 30 秒内复用结果 —— 用户来回切设置栏不必重扫；
     *  2. 每批 64 个并发 stat，把往返从 O(n) 轮压到 O(n/64) 轮。
     * 统计不是关键路径，单个文件失败仍然忽略。
     */
    const now = Date.now()
    if (this.statsCache !== null && now - this.statsCache.at < 30_000) {
      return this.statsCache.value
    }
    let dirents
    try {
      dirents = await fsp.readdir(this.coversDir, { withFileTypes: true })
    } catch {
      return { count: 0, bytes: 0 }
    }
    const files = dirents.filter((dirent) => dirent.isFile()).map((dirent) => dirent.name)
    let count = 0
    let bytes = 0
    const BATCH = 64
    for (let offset = 0; offset < files.length; offset += BATCH) {
      const slice = files.slice(offset, offset + BATCH)
      const sizes = await Promise.all(
        slice.map(async (name) => {
          try {
            const item = await fsp.stat(path.join(this.coversDir, name))
            return item.isFile() ? item.size : 0
          } catch {
            return 0
          }
        })
      )
      for (const size of sizes) {
        if (size > 0) {
          count += 1
          bytes += size
        }
      }
    }
    const value = { count, bytes }
    this.statsCache = { at: Date.now(), value }
    return value
  }

  /**
   * 一次性压缩一期落下的原始大图（真实环境 3196 张 / 2.1GB）。
   *
   * 规则：
   *  - 只碰 `<bookId>.<图片扩展名>`，其余文件（标记、临时文件）不动作；
   *  - 宽度 > 400 或体积 > 200KB 才重编码，输出 `<bookId>.jpg`；
   *  - 解码失败保留原文件（skipped），绝不删用户数据；
   *  - 跑完写 `.compact-v2`，之后启动直接跳过。
   *
   * 整个过程在后台异步跑，调用方不得 await 它来阻塞首屏。
   */
  async compactCache(): Promise<CompactCacheResult> {
    const summary: CompactCacheResult = { scanned: 0, rewritten: 0, bytesBefore: 0, bytesAfter: 0 }
    const marker = path.join(this.coversDir, COMPACT_MARKER)

    if (await this.pathExists(marker)) return summary

    let dirents
    try {
      dirents = await fsp.readdir(this.coversDir, { withFileTypes: true })
    } catch {
      // 还没有 covers 目录：写标记避免每次启动重复探测
      await this.writeMarker(marker, summary)
      return summary
    }

    let skipped = 0
    for (const dirent of dirents) {
      if (!dirent.isFile()) continue
      const name = dirent.name
      if (!COMPACT_NAME_PATTERN.test(name)) continue

      const filePath = path.join(this.coversDir, name)
      const dot = name.lastIndexOf('.')
      const bookId = name.slice(0, dot)
      const extension = name.slice(dot + 1).toLowerCase()

      let originalSize: number
      let bytes: Buffer
      try {
        originalSize = (await fsp.stat(filePath)).size
        bytes = await fsp.readFile(filePath)
      } catch {
        continue
      }

      summary.scanned += 1
      summary.bytesBefore += originalSize

      const image = this.decode(bytes)
      if (image === null) {
        // nativeImage 解不了（webp/jxl）：离屏转码后再压一遍，仍失败就保留原文件
        if (this.transcode !== null && originalSize > COMPACT_MIN_BYTES) {
          const mime = MIME_BY_EXTENSION[extension] ?? ''
          const transcoded = mime.length > 0 ? await this.transcode(bytes, mime) : null
          if (transcoded !== null) {
            try {
              const target = path.join(this.coversDir, `${bookId}.jpg`)
              const tempPath = `${target}.tmp`
              await fsp.writeFile(tempPath, transcoded)
              await fsp.rename(tempPath, target)
              if (extension !== 'jpg') await fsp.unlink(filePath).catch(() => undefined)
              summary.rewritten += 1
              summary.bytesAfter += transcoded.length
              continue
            } catch (error) {
              console.warn(`[cover] 写入转码封面失败「${name}」：`, error)
            }
          }
        }
        skipped += 1
        summary.bytesAfter += originalSize
        continue
      }

      const width = image.getSize().width
      const tooWide = width > MAX_COVER_WIDTH
      const tooBig = originalSize > COMPACT_MIN_BYTES
      if (!tooWide && !tooBig) {
        summary.bytesAfter += originalSize
        continue
      }

      const jpeg = this.encodeThumbnail(image)
      if (jpeg === null) {
        skipped += 1
        summary.bytesAfter += originalSize
        continue
      }
      // 只是体积超标但压不动、尺寸也合规：不折腾，保持原文件
      if (!tooWide && jpeg.length >= originalSize) {
        summary.bytesAfter += originalSize
        continue
      }

      try {
        const target = path.join(this.coversDir, `${bookId}.jpg`)
        const tempPath = `${target}.tmp`
        await fsp.writeFile(tempPath, jpeg)
        await fsp.rename(tempPath, target)
        // 同名（本来就是 .jpg）时 rename 已覆盖，不能再删
        if (extension !== 'jpg') await fsp.unlink(filePath).catch(() => undefined)
        summary.rewritten += 1
        summary.bytesAfter += jpeg.length
      } catch (error) {
        skipped += 1
        summary.bytesAfter += originalSize
        console.warn(`[cover] 压缩封面失败「${name}」：`, error)
      }
    }

    await this.writeMarker(marker, summary)
    if (skipped > 0) console.warn(`[cover] 压缩跳过 ${skipped} 个无法解码/写入失败的封面`)
    // 文件名变了（png → jpg），索引必须重建
    this.index = null
    return summary
  }

  private async pathExists(filePath: string): Promise<boolean> {
    try {
      await fsp.access(filePath)
      return true
    } catch {
      return false
    }
  }

  private async writeMarker(marker: string, summary: CompactCacheResult): Promise<void> {
    try {
      await fsp.mkdir(this.coversDir, { recursive: true })
      await fsp.writeFile(
        marker,
        JSON.stringify({ version: 2, at: new Date().toISOString(), ...summary }),
        'utf8',
      )
    } catch (error) {
      // 标记写不进去只会让下次启动再压一遍，不影响正确性
      console.warn('[cover] 写入压缩标记失败：', error)
    }
  }

  private decode(bytes: Uint8Array): Electron.NativeImage | null {
    try {
      const image = nativeImage.createFromBuffer(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
      return image.isEmpty() ? null : image
    } catch {
      return null
    }
  }

  private encodeThumbnail(image: Electron.NativeImage): Uint8Array | null {
    try {
      const { width } = image.getSize()
      const target = width > MAX_COVER_WIDTH ? image.resize({ width: MAX_COVER_WIDTH, quality: 'good' }) : image
      const jpeg = target.toJPEG(JPEG_QUALITY)
      return jpeg.length === 0 ? null : new Uint8Array(jpeg)
    } catch {
      return null
    }
  }

  // ── 内部 ─────────────────────────────────────────────────────────────

  private async names(): Promise<Set<string>> {
    if (this.index !== null) return this.index
    return this.refreshNames()
  }

  private async refreshNames(): Promise<Set<string>> {
    try {
      this.index = new Set(await fsp.readdir(this.coversDir))
    } catch {
      this.index = new Set()
    }
    return this.index
  }

  private toThumbnail(bytes: Uint8Array): { bytes: Uint8Array; aspect: number | null } | null {
    const image = this.decode(bytes)
    if (image === null) return null
    const encoded = this.encodeThumbnail(image)
    if (encoded === null) return null
    return { bytes: encoded, aspect: this.aspectOfImage(image) }
  }

  /** 图片的宽高比；尺寸非法（0 宽 / 0 高）时返回 null。 */
  private aspectOfImage(image: Electron.NativeImage): number | null {
    const { width, height } = image.getSize()
    if (width <= 0 || height <= 0) return null
    return width / height
  }

  /** 原始字节的宽高比；解不开返回 null。 */
  private aspectOfBytes(bytes: Uint8Array): number | null {
    const image = this.decode(bytes)
    return image === null ? null : this.aspectOfImage(image)
  }

  private async writeCover(bookId: string, bytes: Uint8Array, extension: string): Promise<string | null> {
    const target = path.join(this.coversDir, `${bookId}.${extension}`)
    const tempPath = `${target}.tmp`
    try {
      await fsp.mkdir(this.coversDir, { recursive: true })
      await fsp.writeFile(tempPath, bytes)
      await fsp.rename(tempPath, target)
    } catch (error) {
      await fsp.unlink(tempPath).catch(() => undefined)
      console.warn('[cover] 写入封面失败：', error)
      return null
    }

    // 同名不同扩展名的旧封面要清掉，否则协议可能取到过期的那张
    await Promise.all(
      COVER_EXTENSIONS.filter((item) => item !== extension).map((item) => {
        this.index?.delete(`${bookId}.${item}`)
        return fsp.unlink(path.join(this.coversDir, `${bookId}.${item}`)).catch(() => undefined)
      }),
    )
    this.index?.add(`${bookId}.${extension}`)
    this.statsCache = null
    return target
  }

  private async extract(book: BookItem, provider: FileSystemProvider): Promise<boolean> {
    if (book.format === 'epub') {
      return this.extractEpub(book, provider)
    }
    if (book.format === 'mobi' || book.format === 'azw3') {
      const stats = await provider.stat(book.uri)
      if (stats === null) return false
      // 纯 PalmDOC（TEXtREAd）没有 MOBI 头，也就没有封面记录；
      // 先看 78 字节的 PalmDB ident，别让 readMobiCover 在每本 PRC 上抛一次错。
      const head = await provider.readRange(book.uri, 0, 78)
      const ident = Buffer.from(head.subarray(60, 68)).toString('latin1')
      if (ident !== 'BOOKMOBI') return false
      // 封面在记录表里是一条独立记录，只需读头 + 那一条，不碰 43 MB 的图片区
      const bytes = await readMobiCover(
        (offset, length) => provider.readRange(book.uri, offset, length),
        stats.size,
      )
      if (bytes === null) return false
      return (await this.ingest(book.id, bytes, 'cover.jpg')) !== null
    }
    if (book.format === 'zip' || book.format === 'cbz') {
      return this.extractZip(book, provider)
    }
    if (book.format === 'tar' || book.format === 'cbt') {
      return this.extractTar(book, provider)
    }
    if (book.format === 'djvu') {
      return this.extractDjvu(book, provider)
    }
    if (book.format === 'umd' && book.kind === 'comic') {
      return this.extractUmdComic(book, provider)
    }
    if (
      book.format === 'pptx' ||
      book.format === 'rtf' ||
      book.format === 'mhtml' ||
      book.format === 'umd'
    ) {
      return this.extractTextContainerCover(book, provider)
    }
    if (book.format === 'chm') {
      return this.extractChm(book, provider)
    }
    if (book.format === 'folder') {
      const children = await provider.list(book.uri)
      const first = children.find((child) => !child.isDir && isImageName(child.name))
      if (first === undefined) return false
      const bytes = await provider.readAll(first.uri)
      return (await this.ingest(book.id, bytes, first.name)) !== null
    }
    if (book.format === 'image') {
      const bytes = await provider.readAll(book.uri)
      return (await this.ingest(book.id, bytes, path.basename(book.relPath))) !== null
    }
    // pdf 封面由渲染进程首屏渲染后回存；txt/unknown 无从抽起
    return false
  }

  private async extractEpub(book: BookItem, provider: FileSystemProvider): Promise<boolean> {
    const stats = await provider.stat(book.uri)
    if (stats === null) return false
    const novel = await openNovel({
      name: path.basename(book.relPath),
      size: stats.size,
      range: (offset, length) => provider.readRange(book.uri, offset, length),
    })
    try {
      const resource = novel.coverResource
      if (resource === null) return false
      const blob = await novel.readResource(resource)
      if (blob === null) return false
      return (await this.ingest(book.id, blob.data, resource)) !== null
    } finally {
      await novel.close().catch(() => undefined)
    }
  }

  private async extractTar(book: BookItem, provider: FileSystemProvider): Promise<boolean> {
    const stats = await provider.stat(book.uri)
    if (stats === null) return false
    const range = (offset: number, length: number) => provider.readRange(book.uri, offset, length)
    const entries = await readTarDirectory(stats.size, range)
    const first = tarImageEntries(entries)[0]
    if (first === undefined) return false
    const bytes = await extractTarEntry(first, range)
    return (await this.ingest(book.id, bytes, first.name)) !== null
  }

  private async extractDjvu(book: BookItem, provider: FileSystemProvider): Promise<boolean> {
    const stats = await provider.stat(book.uri)
    if (stats === null) return false
    const source = await createDjvuPageSource({
      size: stats.size,
      range: (offset, length) => provider.readRange(book.uri, offset, length)
    })
    try {
      const page = await source.getPage(0)
      return (await this.ingest(book.id, page.data, 'page-1.png')) !== null
    } finally {
      await source.close().catch(() => undefined)
    }
  }

  private async extractUmdComic(book: BookItem, provider: FileSystemProvider): Promise<boolean> {
    const stats = await provider.stat(book.uri)
    if (stats === null) return false
    const source = await createUmdPageSource({
      size: stats.size,
      range: (offset, length) => provider.readRange(book.uri, offset, length)
    })
    try {
      if (source.pageCount === 0) return false
      const page = await source.getPage(0)
      return (await this.ingest(book.id, page.data, 'page-1.png')) !== null
    } finally {
      await source.close().catch(() => undefined)
    }
  }

  private async extractTextContainerCover(book: BookItem, provider: FileSystemProvider): Promise<boolean> {
    const stats = await provider.stat(book.uri)
    if (stats === null) return false
    const novel = await openNovel({
      name: path.basename(book.relPath),
      size: stats.size,
      range: (offset, length) => provider.readRange(book.uri, offset, length)
    })
    try {
      const resource = novel.coverResource
      if (resource === null) return false
      const blob = await novel.readResource(resource)
      if (blob === null) return false
      return (await this.ingest(book.id, blob.data, resource)) !== null
    } finally {
      await novel.close().catch(() => undefined)
    }
  }

  private async extractChm(book: BookItem, provider: FileSystemProvider): Promise<boolean> {
    const stats = await provider.stat(book.uri)
    if (stats === null || stats.size > 64 * 1024 * 1024) return false
    const bytes = await provider.readAll(book.uri)
    const novel = await openChmNovel({ bytes, fallbackTitle: book.title })
    try {
      const resource = novel.coverResource
      if (resource === null) return false
      const blob = await novel.readResource(resource)
      if (blob === null) return false
      return (await this.ingest(book.id, blob.data, resource)) !== null
    } finally {
      await novel.close().catch(() => undefined)
    }
  }

  private async extractZip(book: BookItem, provider: FileSystemProvider): Promise<boolean> {
    const stats = await provider.stat(book.uri)
    if (stats === null) return false
    const range = (offset: number, length: number) => provider.readRange(book.uri, offset, length)
    const entries = await readZipDirectory(stats.size, range)
    const first = imageEntries(entries)[0]
    if (first === undefined) return false
    const bytes = await extractZipEntry(first, range)
    return (await this.ingest(book.id, bytes, first.name)) !== null
  }
}
