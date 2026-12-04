/**
 * 漫画型 MOBI 的页源：每张图片一页。
 *
 * 页序**只**由正文里 `recindex` 的出现顺序决定 —— 记录表里的资源顺序不可靠
 * （资源区还夹着 FONT / RESC / 缩略图），正文才是作者给的阅读顺序。
 *
 * 映射公式：绝对记录 = recindex + firstResourceIndex − 1（已按 kindlegen 产出的
 * 图片文件名逐张核对过；封面用的偏移公式与它差 1，不能混用）。
 *
 * 内存：单页可达 1 MB（S2 平均 150 KB，229 页合计 34 MB），
 * 所以只缓存最近几页；整本缓存会在手机上直接被系统杀掉。
 */

import type { PageSource, RangeReader } from '../provider'
import type { PageBlob } from '../types'
import { readMobiHeader, readMobiSection, readMobiSections } from '../mobi/header'
import { detectMobiImageKind, mobiImageMediaType } from '../mobi/image'
import { decodeMobiText, parseMobiImageRefs, readMobiText } from '../mobi/text'

export interface MobiPageSourceOptions {
  size: number
  range: RangeReader
}

const PAGE_CACHE_LIMIT = 3

export async function createMobiPageSource(options: MobiPageSourceOptions): Promise<PageSource> {
  const sections = await readMobiSections(options.range, options.size)
  const header = await readMobiHeader(options.range, options.size)
  const raw = await readMobiText({ read: options.range, sections, header })
  const html = decodeMobiText(raw, header)

  const pages: number[] = []
  const seen = new Set<number>()
  for (const recindex of parseMobiImageRefs(html)) {
    const absolute = header.firstResourceIndex + recindex - 1
    if (absolute <= 0 || absolute >= sections.length) continue
    if (seen.has(absolute)) continue
    seen.add(absolute)
    pages.push(absolute)
  }

  if (pages.length === 0) {
    throw new Error('这本 MOBI 里没有图片页（可能是纯文字书），请用小说阅读方式打开')
  }

  const pageCount = pages.length
  // 简单的 FIFO 缓存：翻页方向来回切时不至于重复读同一条记录
  const cache = new Map<number, PageBlob>()

  return {
    pageCount,
    format: 'mobi',
    async getPage(index: number): Promise<PageBlob> {
      if (!Number.isInteger(index) || index < 0 || index >= pageCount) {
        throw new RangeError(`页码 ${index} 越界（共 ${pageCount} 页）`)
      }
      const cached = cache.get(index)
      if (cached !== undefined) return cached

      const absolute = pages[index] as number
      const bytes = await readMobiSection(options.range, sections, absolute)
      if (bytes === null) throw new Error(`第 ${index + 1} 页的图片记录缺失（记录 ${absolute}）`)
      if (detectMobiImageKind(bytes) === null) {
        // 正文引用了非图片记录：说出来比渲染一块空白强
        throw new Error(`第 ${index + 1} 页引用的记录 ${absolute} 不是图片，文件可能已损坏`)
      }

      const blob: PageBlob = { data: bytes, mediaType: mobiImageMediaType(bytes) }
      cache.set(index, blob)
      if (cache.size > PAGE_CACHE_LIMIT) {
        const oldest = cache.keys().next().value
        if (oldest !== undefined) cache.delete(oldest)
      }
      return blob
    },
    async getPageHeader(index: number, maxBytes: number): Promise<Uint8Array> {
      if (!Number.isInteger(index) || index < 0 || index >= pageCount) {
        throw new RangeError(`页码 ${index} 越界（共 ${pageCount} 页）`)
      }
      const absolute = pages[index] as number
      const bytes = await readMobiSection(options.range, sections, absolute)
      if (bytes === null) throw new Error(`第 ${index + 1} 页的图片记录缺失（记录 ${absolute}）`)
      return bytes.subarray(0, Math.max(1, Math.trunc(maxBytes)))
    },
    async close(): Promise<void> {
      cache.clear()
    },
  }
}
