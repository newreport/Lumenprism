/**
 * DOCX 解析。
 *
 * DOCX 是一个 ZIP：正文在 `word/document.xml`，图片在 `word/media/*`，
 * 正文里的图片引用通过 `word/_rels/document.xml.rels` 换成真实路径。
 * 这里只解这三样东西，不引入完整的 OOXML 引擎：
 *  - 段落样式 `Heading1/2` 与 `outlineLvl` 共同决定标题层级；
 *  - 行内 `w:r` 的粗体 / 斜体 / 下划线 / 颜色 / 字号保留成 runs；
 *  - `w:drawing` / `w:pict` 里的 `r:embed` / `r:id` 解析成图片块；
 *  - 表格按行拍平成 `单元格 | 单元格` 的段落，避免渲染端再造一套表格布局。
 */

import { extractZipEntry, readZipDirectory, type ZipEntry } from '../archive/zipDirectory'
import type { RangeReader } from '../provider'
import type { PageBlob } from '../types'
import { buildBlockNovelSource } from './blockSource'
import { decodeText } from './encoding'
import type { NovelBlock, NovelRun, NovelRunStyle, NovelSource } from './types'
import {
  attr,
  child,
  children,
  cleanXmlText,
  descendants,
  firstDescendant,
  parseXmlDocument,
  textContent,
  type XmlNode
} from './xml'
import { mediaTypeForName } from '../internal/media'

const MAX_DOCX_ENTRIES = 20000
const MAX_DOCX_XML_BYTES = 32 * 1024 * 1024

function fileNameWithoutExtension(name: string): string {
  const slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'))
  const base = slash >= 0 ? name.slice(slash + 1) : name
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}

function normalizeZipPath(value: string): string {
  const parts = value.replace(/\\/g, '/').split('/')
  const out: string[] = []
  for (const part of parts) {
    if (part.length === 0 || part === '.') continue
    if (part === '..') {
      out.pop()
      continue
    }
    out.push(part)
  }
  return out.join('/')
}

function findEntry(entries: ZipEntry[], name: string): ZipEntry | null {
  const target = name.toLowerCase()
  return entries.find((entry) => entry.name.replace(/\\/g, '/').toLowerCase() === target) ?? null
}

async function readXmlEntry(entry: ZipEntry, range: RangeReader): Promise<string> {
  if (entry.uncompressedSize > MAX_DOCX_XML_BYTES) {
    throw new Error(`DOCX 内「${entry.name}」超过 32MB，拒绝解析`)
  }
  const bytes = await extractZipEntry(entry, range)
  return decodeText(bytes).text
}

function relationshipTarget(target: string, relsPath: string): string {
  if (target.startsWith('/')) return normalizeZipPath(target)
  const base = relsPath.slice(0, relsPath.lastIndexOf('/'))
  return normalizeZipPath(`${base}/${target}`)
}

function parseRelationships(xml: string, relsPath: string): Map<string, string> {
  const map = new Map<string, string>()
  const root = parseXmlDocument(xml)
  for (const rel of descendants(root, 'Relationship')) {
    const id = attr(rel, 'Id')
    const target = attr(rel, 'Target')
    const type = attr(rel, 'Type') ?? ''
    if (id === null || target === null || target.length === 0) continue
    if (!type.includes('/image') && !/\.(?:png|jpe?g|gif|webp|bmp|svg)$/i.test(target)) continue
    map.set(id, relationshipTarget(target, relsPath))
  }
  return map
}

function parseCoreMetadata(xml: string): { title: string | null; author: string | null; language: string | null } {
  try {
    const root = parseXmlDocument(xml)
    const title = firstDescendant(root, 'title')
    const creator = firstDescendant(root, 'creator')
    const language = firstDescendant(root, 'language')
    return {
      title: title === null ? null : cleanXmlText(textContent(title)) || null,
      author: creator === null ? null : cleanXmlText(textContent(creator)) || null,
      language: language === null ? null : cleanXmlText(textContent(language)) || null
    }
  } catch {
    return { title: null, author: null, language: null }
  }
}

/** 颜色只接受 6 位十六进制；DOCX 里的 `auto` 等值直接忽略。 */
function safeColor(value: string | null): string | undefined {
  if (value === null) return undefined
  const normalized = value.trim().replace(/^#/, '')
  return /^[0-9a-fA-F]{6}$/.test(normalized) ? `#${normalized.toLowerCase()}` : undefined
}

function runStyle(run: XmlNode): NovelRunStyle {
  const props = child(run, 'rPr')
  if (props === null) return {}
  const style: NovelRunStyle = {}
  const bold = child(props, 'b')
  if (bold !== null && (attr(bold, 'val') ?? '1') !== '0' && (attr(bold, 'val') ?? 'true') !== 'false') style.bold = true
  const italic = child(props, 'i')
  if (italic !== null && (attr(italic, 'val') ?? '1') !== '0' && (attr(italic, 'val') ?? 'true') !== 'false') style.italic = true
  const underline = child(props, 'u')
  if (underline !== null && (attr(underline, 'val') ?? 'single') !== 'none') style.underline = true
  const color = child(props, 'color')
  const parsedColor = color === null ? undefined : safeColor(attr(color, 'val'))
  if (parsedColor !== undefined) style.color = parsedColor
  const size = child(props, 'sz')
  const halfPoints = size === null ? null : attr(size, 'val')
  if (halfPoints !== null && /^\d+$/.test(halfPoints)) {
    const points = Number(halfPoints) / 2
    if (points >= 6 && points <= 72) style.fontSize = `${points}pt`
  }
  const fonts = child(props, 'rFonts')
  const family = fonts === null ? null : attr(fonts, 'ascii') ?? attr(fonts, 'eastAsia')
  if (family !== null && family.trim().length > 0) style.fontFamily = family.trim()
  return style
}

function appendRun(runs: NovelRun[], style: NovelRunStyle, text: string): void {
  if (text.length === 0) return
  const last = runs[runs.length - 1]
  if (
    last !== undefined &&
    last.bold === style.bold &&
    last.italic === style.italic &&
    last.underline === style.underline &&
    last.color === style.color &&
    last.background === style.background &&
    last.fontFamily === style.fontFamily &&
    last.fontSize === style.fontSize
  ) {
    last.text += text
    return
  }
  runs.push({ ...style, text })
}

interface ParagraphContent {
  text: string
  runs: NovelRun[]
  images: string[]
}

function paragraphContent(paragraph: XmlNode, relationships: Map<string, string>): ParagraphContent {
  const runs: NovelRun[] = []
  const images: string[] = []
  for (const run of descendants(paragraph, 'r')) {
    const style = runStyle(run)
    for (const item of run.children) {
      if (item.tag === 't' || item.tag === 'instrText' || item.tag === 'delText') {
        appendRun(runs, style, item.text)
        continue
      }
      if (item.tag === 'tab') {
        appendRun(runs, style, '\t')
        continue
      }
      if (item.tag === 'br' || item.tag === 'cr') {
        const type = attr(item, 'type')
        appendRun(runs, style, type === 'page' ? '\n\n' : '\n')
        continue
      }
      if (item.tag === 'drawing' || item.tag === 'pict' || item.tag === 'object') {
        for (const blip of descendants(item, 'blip')) {
          const embed = attr(blip, 'embed') ?? attr(blip, 'link')
          yieldImage(embed, relationships, images)
        }
        for (const imageData of descendants(item, 'imagedata')) {
          yieldImage(attr(imageData, 'id'), relationships, images)
        }
      }
    }
  }
  // 有些图片是段落直属的 `<w:drawing>`（没有 w:r 包裹），再扫一遍补齐
  for (const drawing of descendants(paragraph, 'drawing')) {
    for (const blip of descendants(drawing, 'blip')) {
      yieldImage(attr(blip, 'embed') ?? attr(blip, 'link'), relationships, images)
    }
  }
  const text = runs.map((run) => run.text).join('')
  const styled = runs.some(
    (run) =>
      run.bold === true ||
      run.italic === true ||
      run.underline === true ||
      run.color !== undefined ||
      run.fontFamily !== undefined ||
      run.fontSize !== undefined
  )
  return { text, runs: styled ? runs : [], images }
}

function yieldImage(id: string | null, relationships: Map<string, string>, images: string[]): void {
  if (id === null) return
  const target = relationships.get(id)
  if (target === undefined || images.includes(target)) return
  images.push(target)
}

function headingLevel(paragraph: XmlNode, text: string): number | null {
  const props = child(paragraph, 'pPr')
  if (props !== null) {
    const style = child(props, 'pStyle')
    const styleId = style === null ? null : attr(style, 'val')
    if (styleId !== null) {
      const normalized = styleId.toLowerCase().replace(/\s+/g, '')
      const heading = /^(?:heading|标题)([1-6])$/.exec(normalized)
      if (heading !== null) {
        const level = Number(heading[1])
        return level <= 2 ? level : 2
      }
      if (normalized === 'title' || normalized === 'subtitle') return 1
    }
    const outline = child(props, 'outlineLvl')
    const val = outline === null ? null : attr(outline, 'val')
    if (val !== null && /^\d+$/.test(val)) {
      const level = Number(val)
      if (level <= 2) return level + 1
    }
  }
  // 没有样式信息的中文文稿：保守地只认「第 N 章」这类短标题，
  // 宁可不切章，也不要把正文段落误判成标题。
  if (
    text.length > 0 &&
    text.length <= 60 &&
    !/[。！？；]/.test(text) &&
    /^(?:第[〇零一二三四五六七八九十百千万两0-9]{1,10}[章节回卷篇集部话]|序章|序言|楔子|引子|尾声|后记|番外)/.test(text)
  ) {
    return 1
  }
  return null
}

function blocksFromDocument(documentXml: string, relationships: Map<string, string>): NovelBlock[] {
  const root = parseXmlDocument(documentXml)
  const body = firstDescendant(root, 'body')
  if (body === null) throw new Error('DOCX 缺少 w:body 正文节点')
  const blocks: NovelBlock[] = []

  for (const item of body.children) {
    if (item.tag === 'p') {
      const content = paragraphContent(item, relationships)
      const text = cleanXmlText(content.text)
      if (text.length === 0 && content.images.length === 0) continue
      const level = headingLevel(item, text)
      if (level !== null && text.length > 0) {
        blocks.push({ type: 'heading', text, level, ...(content.runs.length > 0 ? { runs: content.runs } : {}) })
      } else if (text.length > 0) {
        blocks.push({ type: 'paragraph', text, ...(content.runs.length > 0 ? { runs: content.runs } : {}) })
      }
      for (const image of content.images) {
        blocks.push({ type: 'image', text: '', resource: `docx:${image}` })
      }
      continue
    }
    if (item.tag === 'tbl') {
      for (const row of descendants(item, 'tr')) {
        const cells = children(row, 'tc').map((cell) => cleanXmlText(textContent(cell)))
        const text = cells.filter((value) => value.length > 0).join(' | ')
        if (text.length > 0) blocks.push({ type: 'paragraph', text })
      }
    }
  }
  return blocks
}

export async function createDocxNovelSource(args: {
  name: string
  size: number
  range: RangeReader
}): Promise<NovelSource> {
  const entries = await readZipDirectory(args.size, args.range)
  if (entries.length > MAX_DOCX_ENTRIES) throw new Error('DOCX 条目过多，疑似异常压缩包')
  const documentEntry = findEntry(entries, 'word/document.xml')
  if (documentEntry === null) throw new Error('不是有效的 DOCX：缺少 word/document.xml')

  const documentXml = await readXmlEntry(documentEntry, args.range)
  let relationships = new Map<string, string>()
  const relsEntry = findEntry(entries, 'word/_rels/document.xml.rels')
  if (relsEntry !== null) {
    try {
      relationships = parseRelationships(await readXmlEntry(relsEntry, args.range), 'word/document.xml')
    } catch {
      // 关系表坏了不影响正文，只是图片取不到
    }
  }

  let core = { title: null as string | null, author: null as string | null, language: null as string | null }
  const coreEntry = findEntry(entries, 'docProps/core.xml')
  if (coreEntry !== null) {
    try {
      core = parseCoreMetadata(await readXmlEntry(coreEntry, args.range))
    } catch {
      // 元数据不是正文，坏了就退回文件名
    }
  }

  const blocks = blocksFromDocument(documentXml, relationships)
  if (blocks.length === 0) throw new Error('DOCX 正文为空，无法阅读')

  const mediaEntries = new Map(entries.filter((entry) => entry.name.toLowerCase().startsWith('word/media/')).map((entry) => [entry.name.toLowerCase(), entry]))
  const firstMedia = [...mediaEntries.values()].find((entry) => /\.(?:png|jpe?g|gif|webp|bmp)$/i.test(entry.name)) ?? null

  return buildBlockNovelSource({
    format: 'docx',
    title: core.title ?? '',
    author: core.author,
    language: core.language,
    blocks,
    fallbackTitle: fileNameWithoutExtension(args.name),
    splitLevel: 2,
    coverResource: firstMedia === null ? null : `docx:${firstMedia.name}`,
    readResource: async (name: string): Promise<PageBlob | null> => {
      if (!name.startsWith('docx:')) return null
      const target = normalizeZipPath(name.slice(5)).toLowerCase()
      const entry = mediaEntries.get(target)
      if (entry === undefined) return null
      const data = await extractZipEntry(entry, args.range)
      return { data, mediaType: mediaTypeForName(entry.name) }
    }
  })
}
