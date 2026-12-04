/**
 * TAR / CBT 页源：图片条目按自然序映射成页，阅读体验与 CBZ 完全一致。
 *
 * 与 ZIP 页源相同，缓存随阅读会话释放；单页只在真正翻到时解出。
 */

import type { PageSource, RangeReader } from '../provider'
import type { PageBlob } from '../types'
import { extractTarEntry, extractTarEntryHead, readTarDirectory, tarImageEntries, type TarEntry } from '../archive/tarDirectory'
import { mediaTypeForName } from '../internal/media'

export interface TarPageSourceOptions {
  size: number
  range: RangeReader
  /** 扫描阶段已读到的条目，可直接复用 */
  entries?: TarEntry[]
}

export async function createTarPageSource(options: TarPageSourceOptions): Promise<PageSource> {
  const entries = options.entries !== undefined ? options.entries : await readTarDirectory(options.size, options.range)
  const pages = tarImageEntries(entries)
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
    const data = await extractTarEntry(entry, options.range)
    const blob: PageBlob = { data, mediaType: mediaTypeForName(entry.name) }
    cache.set(index, blob)
    return blob
  }

  return {
    pageCount,
    format: 'tar',
    getPage: loadPage,
    async getPageHeader(index: number, maxBytes: number): Promise<Uint8Array> {
      if (!Number.isInteger(index) || index < 0 || index >= pageCount) {
        throw new RangeError(`页码 ${index} 越界（共 ${pageCount} 页）`)
      }
      const entry = pages[index]
      if (entry === undefined) throw new RangeError(`页码 ${index} 越界（共 ${pageCount} 页）`)
      return extractTarEntryHead(entry, options.range, maxBytes)
    },
    async warmup(count: number): Promise<void> {
      const limit = Math.min(Math.max(0, Math.trunc(count)), pageCount)
      for (let index = 0; index < limit; index += 1) {
        try {
          await loadPage(index)
        } catch {
          // 单页损坏不阻断打开，渲染到该页时再提示
        }
      }
    },
    async close(): Promise<void> {
      cache.clear()
    },
  }
}
