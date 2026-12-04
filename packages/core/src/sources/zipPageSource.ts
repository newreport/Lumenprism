/**
 * ZIP / CBZ 页源：把中央目录里的图片条目按自然序映射成页。
 *
 * 缓存策略刻意保持简单（Map，不淘汰）：一次阅读会话的页数通常在几百到几千，
 * 且 PageSource 生命周期与阅读会话等长，close() 时整体释放。
 */

import type { PageSource, RangeReader } from '../provider'
import type { PageBlob } from '../types'
import { extractZipEntry, extractZipEntryHead, imageEntries, readZipDirectory, type ZipEntry } from '../archive/zipDirectory'
import { mediaTypeForName } from '../internal/media'

export interface ZipPageSourceOptions {
  size: number
  range: RangeReader
  /** 已解析的条目（调用方扫描阶段已拿过，可直接复用，省一次尾部读取） */
  images?: ZipEntry[]
}

export async function createZipPageSource(options: ZipPageSourceOptions): Promise<PageSource> {
  const entries =
    options.images !== undefined ? options.images : await readZipDirectory(options.size, options.range)
  const pages = imageEntries(entries)
  const cache = new Map<number, PageBlob>()
  const pageCount = pages.length

  async function loadPage(index: number): Promise<PageBlob> {
    if (!Number.isInteger(index) || index < 0 || index >= pageCount) {
      throw new RangeError(`页码 ${index} 越界（共 ${pageCount} 页）`)
    }
    const cached = cache.get(index)
    if (cached !== undefined) return cached
    const entry = pages[index]
    if (entry === undefined) throw new RangeError(`页码 ${index} 越界（共 ${pageCount} 页）`)
    const data = await extractZipEntry(entry, options.range)
    const blob: PageBlob = { data, mediaType: mediaTypeForName(entry.name) }
    cache.set(index, blob)
    return blob
  }

  return {
    pageCount,
    format: 'zip',
    getPage: loadPage,
    async getPageHeader(index: number, maxBytes: number): Promise<Uint8Array> {
      if (!Number.isInteger(index) || index < 0 || index >= pageCount) {
        throw new RangeError(`页码 ${index} 越界（共 ${pageCount} 页）`)
      }
      const entry = pages[index]
      if (entry === undefined) throw new RangeError(`页码 ${index} 越界（共 ${pageCount} 页）`)
      return extractZipEntryHead(entry, options.range, maxBytes)
    },
    async warmup(count: number): Promise<void> {
      const limit = Math.min(Math.max(0, Math.trunc(count)), pageCount)
      for (let index = 0; index < limit; index += 1) {
        try {
          await loadPage(index)
        } catch {
          // 单页损坏不应阻断打开：渲染层取该页时会再次报错提示用户
        }
      }
    },
    async close(): Promise<void> {
      cache.clear()
    },
  }
}
