/**
 * PPTX / PPTM（OOXML）按幻灯片提取文字与图片。
 *
 * 只读 ZIP 内的 XML 与 media，不执行宏、不解析动画、不依赖 Office：
 *  - 幻灯片顺序优先读 `ppt/presentation.xml` 的 `p:sldIdLst`
 *    （文件名 slide1.xml 的顺序并不保证等于放映顺序）；
 *  - 文字按 `<a:p>` 段落保序，图片按 `<a:blip r:embed>` 在页面 XML 中的出现顺序插入；
 *  - 图片资源直接指向 ZIP 条目，渲染端通过 readResource 取字节。
 */

import type { PageBlob } from '../types'
import type { RangeReader } from '../provider'
import type { NovelSource } from './types'
import type { ZipEntry } from '../archive/zipDirectory'
import { extractZipEntry, readZipDirectory } from '../archive/zipDirectory'
import { buildBlockNovelSource } from './blockSource'
import { decodeText } from './encoding'
import { natCompare } from '../util/natural'

export interface PptxOpenOptions {
  /** 仅用于诊断 / 标题兜底，解析仍以 ZIP 目录为准 */
  name: string
  entries?: ZipEntry[]
  range: RangeReader
  size: number
  fallbackTitle: string
}

const MAX_SLIDES = 500
const MAX_SLIDE_XML_BYTES = 16 * 1024 * 1024
const MAX_RESOURCE_BYTES = 64 * 1024 * 1024

function normalizeZipPath(path: string): string {
  const parts: string[] = []
  for (const segment of path.replace(/\\/g, '/').split('/')) {
    if (segment.length === 0 || segment === '.') continue
    if (segment === '..') parts.pop()
    else parts.push(segment)
  }
  return parts.join('/')
}

function resolveZipPath(baseDir: string, target: string): string {
  if (target.startsWith('/')) return normalizeZipPath(target.slice(1))
  return normalizeZipPath(`${baseDir}/${target}`)
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function xmlAttribute(attributes: string, name: string): string | null {
  const pattern = new RegExp(`(?:^|\\s)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*["']([^"']*)["']`, 'i')
  const match = pattern.exec(attributes)
  return match === null ? null : decodeXmlEntities(match[1] ?? '')
}

function textRuns(xml: string): string {
  let out = ''
  const token = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>|<a:br\b[^>]*\/?>/gi
  let match: RegExpExecArray | null
  while ((match = token.exec(xml)) !== null) {
    if (match[1] !== undefined) out += decodeXmlEntities(match[1])
    else out += '\n'
  }
  return out.replace(/\r\n?/g, '\n').trim()
}

function slideParagraphs(xml: string): string[] {
  const paragraphs: string[] = []
  const paragraphPattern = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/gi
  let match: RegExpExecArray | null
  while ((match = paragraphPattern.exec(xml)) !== null) {
    const text = textRuns(match[1] ?? '')
    if (text.length > 0) paragraphs.push(text)
  }
  if (paragraphs.length === 0) {
    // 少数生成器省略 a:p，直接给 a:t；兜底保住文字
    const text = textRuns(xml)
    if (text.length > 0) paragraphs.push(text)
  }
  return paragraphs
}

function parseRelationships(xml: string): Map<string, string> {
  const map = new Map<string, string>()
  const pattern = /<Relationship\b([^>]*)\/?>/gi
  let match: RegExpExecArray | null
  while ((match = pattern.exec(xml)) !== null) {
    const attrs = match[1] ?? ''
    const id = xmlAttribute(attrs, 'Id')
    const target = xmlAttribute(attrs, 'Target')
    if (id !== null && target !== null) map.set(id, target)
  }
  return map
}

function parseSlideOrder(presentationXml: string, rels: Map<string, string>): string[] {
  const order: string[] = []
  const pattern = /<p:sldId\b([^>]*)\/?>/gi
  let match: RegExpExecArray | null
  while ((match = pattern.exec(presentationXml)) !== null) {
    const relId = xmlAttribute(match[1] ?? '', 'r:id')
    if (relId === null) continue
    const target = rels.get(relId)
    if (target !== undefined) order.push(resolveZipPath('ppt', target))
  }
  return order
}

function fallbackSlideOrder(entries: ZipEntry[]): string[] {
  return entries
    .map((entry) => entry.name.replace(/\\/g, '/'))
    .filter((name) => /^ppt\/slides\/slide[^/]+\.xml$/i.test(name))
    .sort((left, right) => natCompare(left, right))
}

function metadataValue(xml: string, tag: string): string | null {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(xml)
  if (match === null) return null
  const value = decodeXmlEntities(match[1] ?? '').trim()
  return value.length > 0 ? value : null
}

function imageTargets(slideXml: string, rels: Map<string, string>, slidePath: string): string[] {
  const baseDir = slidePath.slice(0, slidePath.lastIndexOf('/'))
  const targets: string[] = []
  const seen = new Set<string>()
  const pattern = /<a:blip\b([^>]*)\/?>/gi
  let match: RegExpExecArray | null
  while ((match = pattern.exec(slideXml)) !== null) {
    const relId = xmlAttribute(match[1] ?? '', 'r:embed')
    if (relId === null) continue
    const target = rels.get(relId)
    if (target === undefined) continue
    const resolved = resolveZipPath(baseDir, target)
    if (seen.has(resolved)) continue
    seen.add(resolved)
    targets.push(resolved)
  }
  return targets
}

export async function openPptxNovel(options: PptxOpenOptions): Promise<NovelSource> {
  const entries = options.entries ?? (await readZipDirectory(options.size, options.range))
  const byName = new Map(entries.map((entry) => [entry.name.replace(/\\/g, '/'), entry]))
  const isFile = (name: string): boolean => {
    const entry = byName.get(name)
    return entry !== undefined && !entry.isDirectory
  }

  const readEntryText = async (name: string, maxBytes: number): Promise<string | null> => {
    const entry = byName.get(name)
    if (entry === undefined || entry.isDirectory) return null
    if (entry.uncompressedSize > maxBytes) return null
    const bytes = await extractZipEntry(entry, options.range)
    return decodeText(bytes).text
  }

  const presentationXml = (await readEntryText('ppt/presentation.xml', MAX_SLIDE_XML_BYTES)) ?? ''
  const presentationRelsXml = (await readEntryText('ppt/_rels/presentation.xml.rels', 4 * 1024 * 1024)) ?? ''
  const rels = parseRelationships(presentationRelsXml)
  let slides = parseSlideOrder(presentationXml, rels)
  if (slides.length === 0) slides = fallbackSlideOrder(entries)
  slides = slides.filter(isFile).slice(0, MAX_SLIDES)

  const blocks: import('./types').NovelBlock[] = []
  let coverResource: string | null = null
  for (let index = 0; index < slides.length; index += 1) {
    const slidePath = slides[index] ?? ''
    const slideXml = (await readEntryText(slidePath, MAX_SLIDE_XML_BYTES)) ?? ''
    const paragraphs = slideParagraphs(slideXml)
    const title = paragraphs[0]?.replace(/\s+/g, ' ').trim() ?? ''
    const headingText = title.length > 0 ? `第 ${index + 1} 页 · ${title.slice(0, 80)}` : `第 ${index + 1} 页`
    blocks.push({ type: 'heading', text: headingText, level: 2 })

    // 第一段如果是标题，正文里再重复一次会让阅读体验变差；保留全文更利于搜索。
    for (const paragraph of paragraphs) {
      blocks.push({ type: 'paragraph', text: paragraph })
    }

    const slideDir = slidePath.slice(0, slidePath.lastIndexOf('/'))
    const relPath = `${slideDir}/_rels/${slidePath.slice(slidePath.lastIndexOf('/') + 1)}.rels`
    const slideRelsXml = (await readEntryText(relPath, 4 * 1024 * 1024)) ?? ''
    const imageMap = parseRelationships(slideRelsXml)
    const images = imageTargets(slideXml, imageMap, slidePath).filter(isFile)
    for (const image of images) {
      if (coverResource === null) coverResource = image
      blocks.push({ type: 'image', text: '', resource: image })
    }

    if (paragraphs.length === 0 && images.length === 0) {
      blocks.push({ type: 'paragraph', text: '（本页没有可提取的文字或图片）' })
    }
  }

  const coreXml = (await readEntryText('docProps/core.xml', 2 * 1024 * 1024)) ?? ''
  const title =
    metadataValue(coreXml, 'dc:title') ??
    metadataValue(coreXml, 'title') ??
    options.fallbackTitle
  const author = metadataValue(coreXml, 'dc:creator') ?? metadataValue(coreXml, 'creator')

  return buildBlockNovelSource({
    format: 'pptx',
    title,
    author,
    language: null,
    blocks,
    fallbackTitle: options.fallbackTitle,
    coverResource,
    readResource: async (name: string): Promise<PageBlob | null> => {
      const entry = byName.get(normalizeZipPath(name))
      if (entry === undefined || entry.isDirectory) return null
      if (entry.uncompressedSize > MAX_RESOURCE_BYTES) throw new Error('PPTX 内图片超过 64MB，拒绝读取')
      const data = await extractZipEntry(entry, options.range)
      return { data, mediaType: mediaTypeOf(entry.name) }
    }
  })
}

function mediaTypeOf(name: string): string {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
  if (ext === 'gif') return 'image/gif'
  if (ext === 'webp') return 'image/webp'
  if (ext === 'svg') return 'image/svg+xml'
  if (ext === 'bmp') return 'image/bmp'
  return 'image/png'
}
