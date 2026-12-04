/**
 * 目录页源：一堆图片当一个漫画读（S0 里「图片文件夹」的阅读路径）。
 * 不假设 uri 形态，读取一律交给宿主注入的 readAll。
 */

import type { PageSource } from '../provider'
import type { PageBlob } from '../types'
import { isImageName } from '../archive/zipDirectory'
import { sortNatural } from '../util/natural'
import { mediaTypeForName } from '../internal/media'

export interface FolderPageSourceOptions {
  entries: { name: string; uri: string }[]
  readAll: (uri: string) => Promise<Uint8Array>
  /** 只读前 N 字节；不提供时回落 readAll + 截断（远程源会整页下载） */
  readHead?: (uri: string, maxBytes: number) => Promise<Uint8Array>
}

export async function createFolderPageSource(options: FolderPageSourceOptions): Promise<PageSource> {
  const pages = sortNatural(
    options.entries.filter((entry) => isImageName(entry.name)),
    (entry) => entry.name,
  )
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
    const data = await options.readAll(entry.uri)
    const blob: PageBlob = { data, mediaType: mediaTypeForName(entry.name) }
    cache.set(index, blob)
    return blob
  }

  return {
    pageCount,
    format: 'folder',
    getPage: loadPage,
    async getPageHeader(index: number, maxBytes: number): Promise<Uint8Array> {
      if (!Number.isInteger(index) || index < 0 || index >= pageCount) {
        throw new RangeError(`页码 ${index} 越界（共 ${pageCount} 页）`)
      }
      const entry = pages[index]
      if (entry === undefined) throw new RangeError(`页码 ${index} 越界（共 ${pageCount} 页）`)
      const limit = Math.max(1, Math.trunc(maxBytes))
      if (options.readHead !== undefined) return options.readHead(entry.uri, limit)
      return (await options.readAll(entry.uri)).subarray(0, limit)
    },
    async warmup(count: number): Promise<void> {
      const limit = Math.min(Math.max(0, Math.trunc(count)), pageCount)
      for (let index = 0; index < limit; index += 1) {
        try {
          await loadPage(index)
        } catch {
          // 单页读失败留待渲染层报错，不影响其余页可读
        }
      }
    },
    async close(): Promise<void> {
      cache.clear()
    },
  }
}
