/**
 * EPUB 包结构的最小解析（只读 container.xml + OPF）。
 *
 * 与 novel/epub.ts 的分工：
 *  - epub.ts 负责「按章读文字」，关心 nav/NCX 目录与正文切块；
 *  - 这里只回答三个扫描/翻页阶段需要的问题：
 *      1) 这本书的作者是谁（扫描时直接落库，书架才能按作者排）；
 *      2) spine 里到底有多少个「页」（图片型 EPUB 的 P 数）；
 *      3) spine 的顺序与路径（图片型 EPUB 按页取图）。
 *
 * 刻意不引入 XML 库：EPUB 的 OPF 结构极其固定，正则足够，且能跑在纯 TS 环境。
 */

import { extractZipEntry, type ZipEntry } from '../archive/zipDirectory'
import type { RangeReader } from '../provider'
import { decodeText } from './encoding'
import { normalizePath, resolvePath, safeDecodeUri } from './paths'

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
}

function decodeEntities(input: string): string {
  return input.replace(/&(#[xX]?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body: string) => {
    if (body.charCodeAt(0) === 0x23) {
      const hex = body[1] === 'x' || body[1] === 'X'
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole
      try {
        return String.fromCodePoint(code)
      } catch {
        return whole
      }
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole
  })
}

function plainText(raw: string): string {
  return decodeEntities(raw.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()
}

function attrsOf(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([A-Za-z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g
  let match: RegExpExecArray | null
  while ((match = re.exec(raw)) !== null) {
    const name = match[1]
    if (name === undefined) continue
    attrs[name.toLowerCase()] = (match[3] ?? match[4] ?? match[5] ?? '').trim()
  }
  return attrs
}

function findTags(xml: string, tagName: string): Array<Record<string, string>> {
  const re = new RegExp(`<${tagName}\\b([^>]*)>`, 'gi')
  const out: Array<Record<string, string>> = []
  let match: RegExpExecArray | null
  while ((match = re.exec(xml)) !== null) out.push(attrsOf(match[1] ?? ''))
  return out
}

/** 读 `<dc:title>` 这类元数据；命名空间前缀可有可无。 */
function readMeta(xml: string, tag: string): string | null {
  const re = new RegExp(`<(?:[A-Za-z0-9_]+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:[A-Za-z0-9_]+:)?${tag}>`, 'i')
  const match = re.exec(xml)
  if (match === null) return null
  const text = plainText(match[1] ?? '')
  return text.length === 0 ? null : text
}

/** 读 `<meta name="calibre:series" content="…"/>` 这类自闭合元数据。 */
function readMetaContent(xml: string, name: string): string | null {
  const tagRe = /<meta\b([^>]*)>/gi
  let match: RegExpExecArray | null
  while ((match = tagRe.exec(xml)) !== null) {
    const attrs = attrsOf(match[1] ?? '')
    if ((attrs.name ?? '').toLowerCase() !== name.toLowerCase()) continue
    const value = plainText(attrs.content ?? '')
    if (value.length > 0) return value
  }
  return null
}

/** 读 EPUB3 的 `<meta property="…">正文</meta>`（可带 refines）。 */
function readMetaProperty(xml: string, property: string): string | null {
  const re = new RegExp(
    `<meta\\b([^>]*property\\s*=\\s*["']${property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*)>([\\s\\S]*?)</meta>`,
    'i',
  )
  const match = re.exec(xml)
  if (match === null) return null
  const value = plainText(match[2] ?? '')
  return value.length === 0 ? null : value
}

function parseSeriesIndex(raw: string | null): number | null {
  if (raw === null) return null
  const match = /-?\d+(?:\.\d+)?/.exec(raw.replace(/,/g, '.'))
  if (match === null) return null
  const value = Number.parseFloat(match[0])
  if (!Number.isFinite(value) || value < 0 || value > 100000) return null
  return Math.round(value * 1000) / 1000
}

/**
 * 解析 OPF 的 `<metadata>`。抽成纯函数是为了能在 verify 里直接测，
 * 不必构造一个完整 ZIP；readEpubPackage 只负责找文件与读字节。
 */
export function parseEpubMetadata(metadataXml: string): EpubMetadata {
  const title = readMeta(metadataXml, 'title')
  const author = readMeta(metadataXml, 'creator')
  const language = readMeta(metadataXml, 'language')
  const series =
    readMetaContent(metadataXml, 'calibre:series') ??
    readMetaProperty(metadataXml, 'belongs-to-collection') ??
    readMeta(metadataXml, 'series')
  const seriesIndex =
    parseSeriesIndex(readMetaContent(metadataXml, 'calibre:series_index')) ??
    parseSeriesIndex(readMetaProperty(metadataXml, 'group-position'))
  return { title, author, language, series, seriesIndex }
}

export interface EpubSpineItem {
  /** 容器内绝对路径（不含前导斜杠），已解码百分号 */
  href: string
  mediaType: string
}

/** OPF 里对本库有意义的元数据；其余字段（简介 / 出版日期）暂不落库。 */
export interface EpubMetadata {
  title: string | null
  author: string | null
  language: string | null
  /** calibre:series 或 EPUB3 belongs-to-collection */
  series: string | null
  /** calibre:series_index 或 EPUB3 group-position */
  seriesIndex: number | null
}

export interface EpubPackage extends EpubMetadata {
  opfPath: string
  /** 阅读顺序（linear != no） */
  spine: EpubSpineItem[]
  /** 容器内图片条目数（用于判断是「图片书」还是「文字书」） */
  imageCount: number
  /** 容器内 XHTML/HTML 条目数 */
  xhtmlCount: number
}

function buildIndex(entries: ZipEntry[]): (path: string) => ZipEntry | null {
  const byPath = new Map<string, ZipEntry>()
  const byLower = new Map<string, ZipEntry>()
  for (const entry of entries) {
    const normalized = normalizePath(entry.name)
    if (!byPath.has(normalized)) byPath.set(normalized, entry)
    const lower = normalized.toLowerCase()
    if (!byLower.has(lower)) byLower.set(lower, entry)
  }
  return (path: string) => {
    const normalized = normalizePath(path)
    const exact = byPath.get(normalized)
    if (exact !== undefined) return exact
    return byLower.get(normalized.toLowerCase()) ?? null
  }
}

/**
 * 解析 EPUB 包结构。结构损坏（没有 OPF / OPF 读不出来）返回 null，
 * 由调用方决定退化成什么 —— 分类阶段不能因为一个坏包中断整轮扫描。
 */
export async function readEpubPackage(
  entries: ZipEntry[],
  range: RangeReader,
): Promise<EpubPackage | null> {
  const find = buildIndex(entries)

  const readText = async (path: string): Promise<string | null> => {
    const entry = find(path)
    if (entry === null) return null
    try {
      const bytes = await extractZipEntry(entry, range)
      return decodeText(bytes).text
    } catch {
      return null
    }
  }

  let opfPath = ''
  const containerXml = await readText('META-INF/container.xml')
  if (containerXml !== null) {
    const rootfile = /<rootfile\b([^>]*)>/i.exec(containerXml)
    const attrs = rootfile === null ? {} : attrsOf(rootfile[1] ?? '')
    const fullPath = attrs['full-path']
    if (fullPath !== undefined && fullPath.length > 0) {
      opfPath = normalizePath(safeDecodeUri(fullPath))
    }
  }
  if (opfPath.length === 0) {
    const guess = entries.find((entry) => /\.opf$/i.test(entry.name))
    if (guess === undefined) return null
    opfPath = normalizePath(guess.name)
  }

  const opfXml = await readText(opfPath)
  if (opfXml === null) return null

  const metadata = /<metadata\b[^>]*>([\s\S]*?)<\/metadata>/i.exec(opfXml)?.[1] ?? opfXml
  const meta = parseEpubMetadata(metadata)

  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>()
  for (const attrs of findTags(opfXml, 'item')) {
    const id = attrs.id
    const href = attrs.href
    if (id === undefined || href === undefined || id.length === 0 || href.length === 0) continue
    manifest.set(id, {
      href,
      mediaType: attrs['media-type'] ?? '',
      properties: attrs.properties ?? '',
    })
  }

  const spine: EpubSpineItem[] = []
  for (const attrs of findTags(opfXml, 'itemref')) {
    if ((attrs.linear ?? '').toLowerCase() === 'no') continue
    const idref = attrs.idref
    if (idref === undefined) continue
    const item = manifest.get(idref)
    if (item === undefined) continue
    spine.push({
      href: resolvePath(opfPath, item.href),
      mediaType: item.mediaType,
    })
  }

  if (spine.length === 0) {
    for (const item of manifest.values()) {
      const isHtml = /xhtml|html/i.test(item.mediaType) || /\.x?html?$/i.test(item.href)
      if (!isHtml) continue
      if (item.properties.toLowerCase().includes('nav')) continue
      spine.push({ href: resolvePath(opfPath, item.href), mediaType: item.mediaType })
    }
  }

  let imageCount = 0
  let xhtmlCount = 0
  for (const entry of entries) {
    if (/\.(jpe?g|png|webp|gif|avif|bmp|jxl)$/i.test(entry.name)) imageCount += 1
    else if (/\.x?html?$/i.test(entry.name)) xhtmlCount += 1
  }

  return { opfPath, ...meta, spine, imageCount, xhtmlCount }
}

export interface EpubSpineSample {
  /** 成功抽样的页数；0 = 全部失败，调用方应退回纯计数判据 */
  sampled: number
  /** 抽样页中「一页一图且几乎无文字」的占比（0..1） */
  imagePageRatio: number
  /** 抽样页的平均可见文字数（含标点，不含标签） */
  avgChars: number
}

/**
 * spine 文字量抽样：漫画 EPUB 与「带插图的文本小说」的唯一可靠区分。
 *
 * vol.moe 式漫画的每一页 XHTML 解压后 ~600 字节、可见文字 ≈ 0、页内一个 <img>；
 * 文本小说的章节（哪怕每章配一张插图）可见文字动辄上千。
 * 只在 spine 上均匀取最多 5 页，跳过 >2MB 的超长章节，扫描期成本毫秒级。
 */
export async function sampleEpubSpinePages(
  entries: ZipEntry[],
  range: RangeReader,
  spine: EpubSpineItem[],
  maxSamples = 5,
): Promise<EpubSpineSample> {
  if (spine.length === 0) return { sampled: 0, imagePageRatio: 0, avgChars: 0 }
  const find = buildIndex(entries)
  const positions: number[] = []
  if (spine.length <= maxSamples) {
    for (let i = 0; i < spine.length; i += 1) positions.push(i)
  } else {
    for (let i = 0; i < maxSamples; i += 1) {
      positions.push(Math.round(((i + 0.5) / maxSamples) * (spine.length - 1)))
    }
  }

  let sampled = 0
  let imagePages = 0
  let totalChars = 0
  for (const position of positions) {
    const item = spine[position]
    if (item === undefined) continue
    const entry = find(item.href)
    if (entry === null || entry.uncompressedSize > 2 * 1024 * 1024) continue
    try {
      const bytes = await extractZipEntry(entry, range)
      const text = decodeText(bytes).text
      const imgCount = (text.match(/<img\b/gi) ?? []).length
      const visible = plainText(text)
      sampled += 1
      totalChars += visible.length
      // 「漫画页」：页内至少一张图，且正文短得只剩图注
      if (imgCount >= 1 && visible.length <= 240) imagePages += 1
    } catch {
      // 单页损坏不算数，继续抽下一页
    }
  }
  return {
    sampled,
    imagePageRatio: sampled === 0 ? 0 : imagePages / sampled,
    avgChars: sampled === 0 ? 0 : Math.round(totalChars / sampled),
  }
}
