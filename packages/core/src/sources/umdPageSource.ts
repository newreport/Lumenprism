/**
 * UMD 漫画页源：把 UMD 图片段按出现顺序映射成页。
 * UMD 没有 ZIP 式中央目录，解析时一次性读出图片字节；单本上限 128MB。
 */

import type { PageSource, RangeReader } from '../provider'
import type { PageBlob } from '../types'
import { parseUmd } from '../novel/umd'

export interface UmdPageSourceOptions {
  size: number
  range: RangeReader
}

export async function createUmdPageSource(options: UmdPageSourceOptions): Promise<PageSource> {
  if (options.size > 128 * 1024 * 1024) throw new Error('UMD 文件超过 128MB，无法打开')
  const bytes = await options.range(0, options.size)
  if (bytes.length !== options.size) throw new Error('UMD 文件读取不完整')
  const parsed = parseUmd(bytes)
  const pages = parsed.images
  const cache = new Map<number, PageBlob>()

  async function loadPage(index: number): Promise<PageBlob> {
    if (!Number.isInteger(index) || index < 0 || index >= pages.length) {
      throw new RangeError(`页码 ${index} 越界（共 ${pages.length} 页）`)
    }
    const cached = cache.get(index)
    if (cached !== undefined) return cached
    const image = pages[index]
    if (image === undefined) throw new RangeError(`页码 ${index} 越界（共 ${pages.length} 页）`)
    const blob: PageBlob = { data: image.data, mediaType: image.mediaType }
    cache.set(index, blob)
    return blob
  }

  return {
    pageCount: pages.length,
    format: 'umd',
    getPage: loadPage,
    async getPageHeader(index: number, maxBytes: number): Promise<Uint8Array> {
      if (!Number.isInteger(index) || index < 0 || index >= pages.length) {
        throw new RangeError(`页码 ${index} 越界（共 ${pages.length} 页）`)
      }
      const image = pages[index]
      if (image === undefined) throw new RangeError(`页码 ${index} 越界（共 ${pages.length} 页）`)
      return image.data.subarray(0, Math.max(1, Math.trunc(maxBytes)))
    },
    async warmup(count: number): Promise<void> {
      const limit = Math.min(Math.max(0, Math.trunc(count)), pages.length)
      for (let index = 0; index < limit; index += 1) {
        try {
          await loadPage(index)
        } catch {
          // 单页损坏不阻断打开
        }
      }
    },
    async close(): Promise<void> {
      cache.clear()
    }
  }
}
