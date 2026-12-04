/**
 * ComicInfo.xml 元数据读取（CBZ / ZIP 漫画）。
 *
 * 只做三件事：找到根部的 ComicInfo.xml、解出少量字段、把值收敛到本库已有的
 * `title / author / series / seriesIndex`。不认识、不落库的字段（Summary / Genre
 * / Year ……）一律不读，避免「看起来支持元数据，实际只存了一半」。
 *
 * 体积上限是硬约束：ComicInfo.xml 正常只有几 KB，超过 512KB 的不是元数据而是
 * 塞了整本正文的畸形包；解压它只会让扫描变慢甚至吃内存。
 */

import { extractZipEntry, type ZipEntry } from '../archive/zipDirectory'
import { decodeText } from '../novel/encoding'
import type { RangeReader } from '../provider'

const MAX_COMIC_INFO_BYTES = 512 * 1024
const MAX_TITLE = 200
const MAX_AUTHOR = 120
const MAX_SERIES = 120
const MAX_INDEX = 100000

export interface ComicInfoMetadata {
  title: string | null
  author: string | null
  series: string | null
  seriesIndex: number | null
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, body: string) => {
    const lower = body.toLowerCase()
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[lower] ?? whole
  })
}

function clean(value: string): string {
  return decodeEntities(value.replace(/<[^>]*>/g, ' '))
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function textOf(xml: string, tag: string): string | null {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(xml)
  if (match === null) return null
  const value = clean(match[1] ?? '')
  return value.length === 0 ? null : value
}

function clamp(value: string | null, max: number): string | null {
  if (value === null) return null
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  return trimmed.slice(0, max)
}

function parseIndex(raw: string | null): number | null {
  if (raw === null) return null
  // 「第 3 卷」「Vol.3」这类写法在民间 ComicInfo 里很常见，取出第一个数字即可。
  const match = /-?\d+(?:\.\d+)?/.exec(raw.replace(/,/g, '.'))
  if (match === null) return null
  const value = Number.parseFloat(match[0])
  if (!Number.isFinite(value)) return null
  const rounded = Math.round(value * 1000) / 1000
  if (rounded < 0 || rounded > MAX_INDEX) return null
  return rounded
}

function joinAuthors(raw: string | null): string | null {
  if (raw === null) return null
  const parts = raw
    .split(/[;,/、，；]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
  if (parts.length === 0) return null
  const unique: string[] = []
  for (const part of parts) {
    if (!unique.includes(part)) unique.push(part)
    if (unique.length >= 3) break
  }
  return clamp(unique.join(' / '), MAX_AUTHOR)
}

/**
 * 纯解析入口。没有 Title / Series / Writer / Number 任一字段时返回 null，
 * 让调用方继续用文件名与目录名，而不是把空值当成「元数据已覆盖」。
 */
export function parseComicInfoXml(xml: string): ComicInfoMetadata | null {
  const title = clamp(textOf(xml, 'Title'), MAX_TITLE)
  const series = clamp(textOf(xml, 'Series'), MAX_SERIES)
  const writer = textOf(xml, 'Writer') ?? textOf(xml, 'Penciller') ?? textOf(xml, 'Author')
  const author = joinAuthors(writer)
  const number = textOf(xml, 'Number') ?? textOf(xml, 'Volume')
  const seriesIndex = parseIndex(number)

  if (title === null && series === null && author === null && seriesIndex === null) return null

  // 有些合集会只写 Series + Number，没写 Title；此时用「系列 卷号」补一个可读书名。
  const effectiveTitle =
    title ??
    (series !== null && seriesIndex !== null
      ? clamp(`${series} ${seriesIndex}`, MAX_TITLE)
      : series)

  return { title: effectiveTitle, author, series, seriesIndex }
}

/**
 * 从 ZIP 中央目录里找 ComicInfo.xml 并读取。
 *
 * 优先根部；`ComicInfo.xml` / `comicinfo.xml` 都认。压缩包内若有多个同名文件，
 * 取路径层级最浅的那个，避免把 `extras/` 里的样例元数据当成整本书的。
 */
export async function readComicInfoMetadata(
  entries: ZipEntry[],
  range: RangeReader,
): Promise<ComicInfoMetadata | null> {
  let best: ZipEntry | null = null
  for (const entry of entries) {
    if (entry.isDirectory) continue
    const base = entry.name.slice(Math.max(entry.name.lastIndexOf('/'), entry.name.lastIndexOf('\\')) + 1)
    if (base.toLowerCase() !== 'comicinfo.xml') continue
    if (entry.uncompressedSize > MAX_COMIC_INFO_BYTES) continue
    if (best === null || entry.name.length < best.name.length) best = entry
  }
  if (best === null) return null
  try {
    const bytes = await extractZipEntry(best, range)
    return parseComicInfoXml(decodeText(bytes).text)
  } catch {
    // 坏条目不该让整轮扫描失败；调用方继续用文件名。
    return null
  }
}
