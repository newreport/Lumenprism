/**
 * EPUB 页源：把「图片型 EPUB」当成一本漫画逐页翻。
 *
 * 现实来源：vol.moe / Kmoe 一类站点导出的漫画 EPUB，
 * 每个 spine 项是一页 XHTML，里面只有一张 `<img>`。
 * 这类文件按小说读会得到「一章一张图」的怪异体验，必须走页源。
 *
 * 关键取舍：
 *  - 打开时一次性把 spine 扫一遍，解析出「页 → 图片条目」映射。
 *    每项只有 1KB 左右，132 页的实测打开成本在几十毫秒，
 *    换来的是 pageCount 精确（书架上的 P 数就是真实页数）。
 *  - 没有图片的 spine 项（版权页、纯文字目录）直接跳过，不占页码。
 *  - 同一张图被多个 XHTML 引用时去重，避免连续两页一模一样.
 */

import { extractZipEntry, extractZipEntryHead, readZipDirectory, type ZipEntry } from '../archive/zipDirectory'
import { mediaTypeForName } from '../internal/media'
import { readEpubPackage } from '../novel/epubPackage'
import { decodeText } from '../novel/encoding'
import { normalizePath, resolvePath } from '../novel/paths'
import type { PageSource, RangeReader } from '../provider'
import type { PageBlob } from '../types'

export interface EpubPageSourceOptions {
  size: number
  range: RangeReader
}

/** 从一页 XHTML 里找第一张图的引用；支持 `<img src>` 与 SVG `<image href>`。 */
function firstImageHref(html: string): string | null {
  const img =
    /<img\b[^>]*?\bsrc\s*=\s*("([^"]*)"|'([^']*)')/i.exec(html) ??
    /<image\b[^>]*?\b(?:xlink:)?href\s*=\s*("([^"]*)"|'([^']*)')/i.exec(html)
  if (img === null) return null
  const raw = (img[2] ?? img[3] ?? '').trim()
  if (raw.length === 0) return null
  // 属性里的 &amp; 是 XML 转义，不是文件名字符
  return raw.replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
}

export async function createEpubPageSource(options: EpubPageSourceOptions): Promise<PageSource> {
  const entries = await readZipDirectory(options.size, options.range)
  const pkg = await readEpubPackage(entries, options.range)
  if (pkg === null) throw new Error('EPUB 结构不完整（缺少 OPF 包文件），无法逐页读取')
  if (pkg.spine.length === 0) throw new Error('EPUB 里没有可阅读的页（spine 为空）')

  const byPath = new Map<string, ZipEntry>()
  const byLowerPath = new Map<string, ZipEntry>()
  for (const entry of entries) {
    const normalized = normalizePath(entry.name)
    if (!byPath.has(normalized)) byPath.set(normalized, entry)
    const lower = normalized.toLowerCase()
    if (!byLowerPath.has(lower)) byLowerPath.set(lower, entry)
  }
  const findEntry = (path: string): ZipEntry | null => {
    const normalized = normalizePath(path)
    return byPath.get(normalized) ?? byLowerPath.get(normalized.toLowerCase()) ?? null
  }

  const pages: ZipEntry[] = []
  const seen = new Set<string>()
  for (const item of pkg.spine) {
    const entry = findEntry(item.href)
    if (entry === null) continue

    // spine 项本身是图片（少数打包工具直接放图）
    if (/\.(jpe?g|png|webp|gif|avif|bmp|jxl)$/i.test(entry.name)) {
      if (!seen.has(entry.name)) {
        seen.add(entry.name)
        pages.push(entry)
      }
      continue
    }

    let html: string
    try {
      html = decodeText(await extractZipEntry(entry, options.range)).text
    } catch {
      continue
    }
    const src = firstImageHref(html)
    if (src === null) continue
    const image = findEntry(resolvePath(entry.name, src))
    if (image === null) continue
    if (seen.has(image.name)) continue
    seen.add(image.name)
    pages.push(image)
  }

  if (pages.length === 0) {
    throw new Error('这个 EPUB 里没有图片页（可能是纯文字书），换个阅读方式或检查文件')
  }

  const cache = new Map<number, PageBlob>()
  const pageCount = pages.length

  return {
    pageCount,
    format: 'epub',
    async getPage(index: number): Promise<PageBlob> {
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
    },
    async getPageHeader(index: number, maxBytes: number): Promise<Uint8Array> {
      if (!Number.isInteger(index) || index < 0 || index >= pageCount) {
        throw new RangeError(`页码 ${index} 越界（共 ${pageCount} 页）`)
      }
      const entry = pages[index]
      if (entry === undefined) throw new RangeError(`页码 ${index} 越界（共 ${pageCount} 页）`)
      return extractZipEntryHead(entry, options.range, maxBytes)
    },
    async close(): Promise<void> {
      cache.clear()
    },
  }
}
