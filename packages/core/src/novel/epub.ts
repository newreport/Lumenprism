/**
 * EPUB 2/3 解析（纯字节，无 DOM、无 XML 库）。
 *
 * 结构链路固定：META-INF/container.xml → OPF → manifest/spine → 按章读 XHTML。
 * 目录优先级：EPUB3 nav → EPUB2 NCX → spine 顺序（标题「第 N 章」）。
 * 书名/作者允许命名空间前缀不同（dc:title / title 都能命中）。
 */

import { extractZipEntry, isImageName, type ZipEntry } from '../archive/zipDirectory'
import { mediaTypeForName } from '../internal/media'
import type { RangeReader } from '../provider'
import type { PageBlob } from '../types'
import { decodeText } from './encoding'
import { htmlToBlocks, htmlToText } from './html'
import { normalizePath, resolvePath, safeDecodeUri } from './paths'
import type { NovelBlock, NovelBookMeta, NovelChapterContent, NovelChapterMeta, NovelSource } from './types'

const MAX_TITLE_LENGTH = 60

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
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
}

function decodeXmlEntities(input: string): string {
  return input.replace(/&(#[xX]?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole: string, body: string) => {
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
    const named = NAMED_ENTITIES[body.toLowerCase()]
    return named === undefined ? whole : named
  })
}

function stripTags(input: string): string {
  return input.replace(/<[^>]*>/g, '')
}

function collapse(input: string): string {
  return decodeXmlEntities(stripTags(input)).replace(/\s+/g, ' ').trim()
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
  while ((match = re.exec(xml)) !== null) {
    out.push(attrsOf(match[1] ?? ''))
  }
  return out
}

/** 按「本地名」读元数据，忽略命名空间前缀。 */
function readMeta(xml: string, localName: string): string | null {
  const re = new RegExp(
    `<([A-Za-z_][\\w.-]*:)?${localName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[A-Za-z_][\\w.-]*:)?${localName}\\s*>`,
    'i',
  )
  const match = re.exec(xml)
  if (match === null) return null
  const value = collapse(match[2] ?? '')
  return value.length > 0 ? value : null
}

function resolveRelativeToOpf(opfPath: string, href: string): string {
  return resolvePath(opfPath, href)
}

function normalizeZipPath(path: string): string {
  return normalizePath(path)
}

function stripExtension(name: string): string {
  const slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'))
  const base = slash >= 0 ? name.slice(slash + 1) : name
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}


/** 中文排版习惯：「第 1 章」→「第1章」；英文标题保持原样（不吞空格）。 */
function normalizeChapterTitle(input: string): string {
  const text = input.replace(/\s+/g, ' ').trim()
  if (!/[第章回卷篇集部节]/.test(text)) return text
  return text.replace(/\s+/g, '')
}

interface ManifestItem {
  id: string
  href: string
  mediaType: string
  properties: string
}

interface TocEntry {
  path: string
  title: string
}

function hasProperty(item: ManifestItem, property: string): boolean {
  return item.properties.split(/\s+/).some((token) => token.toLowerCase() === property)
}

function parseNavToc(xml: string, navPath: string): TocEntry[] {
  const entries: TocEntry[] = []
  const navRe = /<nav\b([^>]*)>([\s\S]*?)<\/nav>/gi
  let chosen: string | null = null
  let match: RegExpExecArray | null
  while ((match = navRe.exec(xml)) !== null) {
    const attrs = attrsOf(match[1] ?? '')
    const type = `${attrs['epub:type'] ?? ''} ${attrs.type ?? ''}`.toLowerCase()
    const content = match[2] ?? ''
    if (chosen === null && type.includes('toc')) {
      chosen = content
      break
    }
    if (chosen === null && type.trim().length === 0) chosen = content
  }
  if (chosen === null) return entries

  const linkRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi
  let link: RegExpExecArray | null
  while ((link = linkRe.exec(chosen)) !== null) {
    const attrs = attrsOf(link[1] ?? '')
    const href = attrs.href
    if (href === undefined || href.length === 0) continue
    const title = collapse(link[2] ?? '')
    if (title.length === 0) continue
    entries.push({ path: resolvePath(navPath, href), title: normalizeChapterTitle(title) })
  }
  return entries
}

function parseNcxToc(xml: string, ncxPath: string): TocEntry[] {
  const entries: TocEntry[] = []
  const pairRe = /<navLabel\b[^>]*>([\s\S]*?)<\/navLabel>[\s\S]*?<content\b([^>]*)>/gi
  let match: RegExpExecArray | null
  while ((match = pairRe.exec(xml)) !== null) {
    const labelHtml = match[1] ?? ''
    const textMatch = /<text\b[^>]*>([\s\S]*?)<\/text>/i.exec(labelHtml)
    const title = collapse(textMatch === null ? labelHtml : textMatch[1] ?? '')
    const attrs = attrsOf(match[2] ?? '')
    const src = attrs.src
    if (title.length === 0 || src === undefined || src.length === 0) continue
    entries.push({ path: resolvePath(ncxPath, src), title: normalizeChapterTitle(title) })
  }
  return entries
}

async function readEntryText(entry: ZipEntry, range: RangeReader): Promise<string> {
  const bytes = await extractZipEntry(entry, range)
  return decodeText(bytes).text
}

export async function createEpubNovelSource(args: {
  name: string
  entries: ZipEntry[]
  range: RangeReader
}): Promise<NovelSource> {
  const { entries, range } = args

  const byPath = new Map<string, ZipEntry>()
  const byLowerPath = new Map<string, ZipEntry>()
  for (const entry of entries) {
    const normalized = normalizePath(entry.name)
    if (!byPath.has(normalized)) byPath.set(normalized, entry)
    const lower = normalized.toLowerCase()
    if (!byLowerPath.has(lower)) byLowerPath.set(lower, entry)
  }

  const findEntry = (path: string): ZipEntry | null => {
    const normalized = normalizeZipPath(path)
    const exact = byPath.get(normalized)
    if (exact !== undefined) return exact
    const lower = byLowerPath.get(normalized.toLowerCase())
    if (lower !== undefined) return lower
    const decoded = normalizeZipPath(safeDecodeUri(path))
    return byPath.get(decoded) ?? byLowerPath.get(decoded.toLowerCase()) ?? null
  }

  async function readPathText(path: string): Promise<string | null> {
    const entry = findEntry(path)
    if (entry === null) return null
    return readEntryText(entry, range)
  }

  // 1) container.xml → OPF 路径
  const containerXml = await readPathText('META-INF/container.xml')
  let opfPath = ''
  if (containerXml !== null) {
    const rootfile = /<rootfile\b([^>]*)>/i.exec(containerXml)
    const attrs = rootfile === null ? {} : attrsOf(rootfile[1] ?? '')
    const fullPath = attrs['full-path']
    if (fullPath !== undefined && fullPath.length > 0) opfPath = normalizeZipPath(safeDecodeUri(fullPath))
  }
  if (opfPath.length === 0) {
    const guess = entries.find((entry) => /\.opf$/i.test(entry.name))
    if (guess === undefined) throw new Error('EPUB 结构异常：找不到 OPF 包文件')
    opfPath = normalizeZipPath(guess.name)
  }

  const opfXml = await readPathText(opfPath)
  if (opfXml === null) throw new Error('EPUB 结构异常：OPF 包文件读取失败')

  // 2) 元数据
  const metadataBlock = /<metadata\b[^>]*>([\s\S]*?)<\/metadata>/i.exec(opfXml)?.[1] ?? opfXml
  const title = readMeta(metadataBlock, 'title') ?? stripExtension(args.name)
  const author = readMeta(metadataBlock, 'creator')
  const language = readMeta(metadataBlock, 'language')

  // 3) manifest / spine
  const manifest = new Map<string, ManifestItem>()
  for (const attrs of findTags(opfXml, 'item')) {
    const id = attrs.id
    const href = attrs.href
    if (id === undefined || href === undefined || id.length === 0 || href.length === 0) continue
    manifest.set(id, {
      id,
      href,
      mediaType: attrs['media-type'] ?? '',
      properties: attrs.properties ?? '',
    })
  }

  const spineTags = findTags(opfXml, 'spine')
  const spineAttrs = spineTags[0] ?? {}
  const tocId = spineAttrs.toc
  const linearHrefs: Array<{ idref: string; href: string }> = []
  for (const attrs of findTags(opfXml, 'itemref')) {
    if ((attrs.linear ?? '').toLowerCase() === 'no') continue
    const idref = attrs.idref
    if (idref === undefined) continue
    const item = manifest.get(idref)
    if (item === undefined) continue
    linearHrefs.push({ idref, href: item.href })
  }

  // spine 缺失（少数打包工具会漏）时退回 manifest 中的 XHTML 顺序
  if (linearHrefs.length === 0) {
    for (const item of manifest.values()) {
      if (item.mediaType === 'application/xhtml+xml' || /\.x?html?$/i.test(item.href)) {
        if (hasProperty(item, 'nav')) continue
        linearHrefs.push({ idref: item.id, href: item.href })
      }
    }
  }

  // 4) 目录
  const toc: TocEntry[] = []
  const navItem = [...manifest.values()].find((item) => hasProperty(item, 'nav'))
  if (navItem !== undefined) {
    const navPath = resolveRelativeToOpf(opfPath, navItem.href)
    const navXml = await readPathText(navPath)
    if (navXml !== null) toc.push(...parseNavToc(navXml, navPath))
  }
  if (toc.length === 0) {
    const ncxItem =
      (tocId === undefined ? undefined : manifest.get(tocId)) ??
      [...manifest.values()].find((item) => item.mediaType.toLowerCase().includes('dtbncx'))
    if (ncxItem !== undefined) {
      const ncxPath = resolveRelativeToOpf(opfPath, ncxItem.href)
      const ncxXml = await readPathText(ncxPath)
      if (ncxXml !== null) toc.push(...parseNcxToc(ncxXml, ncxPath))
    }
  }
  const tocByPath = new Map<string, string>()
  for (const entry of toc) {
    if (!tocByPath.has(entry.path)) tocByPath.set(entry.path, entry.title)
  }

  // 5) 章节列表（保留 spine 顺序，含重复引用）
  const chapterPaths: string[] = []
  const chapterTitles: string[] = []
  for (const ref of linearHrefs) {
    const path = resolveRelativeToOpf(opfPath, ref.href)
    if (path.length === 0) continue
    chapterPaths.push(path)
    chapterTitles.push(tocByPath.get(path) ?? '')
  }

  const htmlCache = new Map<number, string>()

  async function loadChapterHtml(index: number): Promise<string> {
    const cached = htmlCache.get(index)
    if (cached !== undefined) return cached
    const path = chapterPaths[index]
    if (path === undefined) throw new Error(`章节 ${index} 不存在`)
    const entry = findEntry(path)
    if (entry === null) throw new Error(`章节 ${index} 的文件缺失：${path}`)
    const html = await readEntryText(entry, range)
    htmlCache.set(index, html)
    return html
  }

  // 6) 标题补全：TOC 未覆盖的章节用正文首个标题
  for (let index = 0; index < chapterPaths.length; index += 1) {
    if ((chapterTitles[index] ?? '').length > 0) continue
    let title = ''
    try {
      const html = await loadChapterHtml(index)
      for (const block of htmlToBlocks(html)) {
        if (block.type !== 'heading') continue
        const text = block.text.replace(/\s+/g, ' ').trim()
        if (text.length > 0 && text.length <= MAX_TITLE_LENGTH) {
          title = text
          break
        }
      }
      if (title.length === 0) {
        const plain = htmlToText(html).replace(/\s+/g, ' ').trim()
        if (plain.length > 0 && plain.length <= MAX_TITLE_LENGTH) title = plain
      }
    } catch {
      title = ''
    }
    chapterTitles[index] = normalizeChapterTitle(title.length > 0 ? title : `第${index + 1}章`)
  }

  const chapters: NovelChapterMeta[] = chapterPaths.map((path, index) => ({
    index,
    title: chapterTitles[index] ?? `第${index + 1}章`,
    id: path,
  }))

  // 7) 封面
  let coverResource: string | null = null
  const coverMeta = findTags(opfXml, 'meta').find((attrs) => (attrs.name ?? '').toLowerCase() === 'cover')
  if (coverMeta?.content !== undefined) {
    const item = manifest.get(coverMeta.content)
    if (item !== undefined) coverResource = resolveRelativeToOpf(opfPath, item.href)
  }
  if (coverResource === null) {
    const coverItem = [...manifest.values()].find(
      (item) => hasProperty(item, 'cover-image') && isImageName(item.href),
    )
    if (coverItem !== undefined) coverResource = resolveRelativeToOpf(opfPath, coverItem.href)
  }
  if (coverResource === null) {
    const coverEntry = entries.find((entry) => isImageName(entry.name) && /cover/i.test(entry.name))
    if (coverEntry !== undefined) coverResource = normalizeZipPath(coverEntry.name)
  }

  // 同一章被反复读取时不能重复累加，按章号记一次
  const chapterChars = new Map<number, number>()
  let accumulatedChars: number | null = null

  const baseMeta: NovelBookMeta = {
    format: 'epub',
    title,
    author,
    language,
    chapters,
    charCount: null,
    encoding: null,
  }

  async function readResource(name: string): Promise<PageBlob | null> {
    if (typeof name !== 'string' || name.length === 0) return null
    let entry = findEntry(name)
    if (entry === null) entry = findEntry(resolvePath(opfPath, name))
    if (entry === null) return null
    try {
      const data = await extractZipEntry(entry, range)
      return { data, mediaType: mediaTypeForName(entry.name) }
    } catch {
      return null
    }
  }

  async function readChapter(index: number): Promise<NovelChapterContent> {
    const meta = chapters[index]
    if (meta === undefined) {
      return { index, title: `第${index + 1}章`, blocks: [], charCount: 0 }
    }
    try {
      const html = await loadChapterHtml(index)
      const blocks: NovelBlock[] = htmlToBlocks(html)
      const chapterPath = chapterPaths[index] ?? ''
      for (const block of blocks) {
        if (block.type !== 'image') continue
        const resource = block.resource
        if (resource === undefined || resource.length === 0) continue
        block.resource = resolvePath(chapterPath, resource)
      }
      const charCount = blocks.reduce(
        (sum, block) => sum + (block.type === 'divider' ? 0 : block.text.length),
        0,
      )
      if (!chapterChars.has(index)) {
        chapterChars.set(index, charCount)
        accumulatedChars = (accumulatedChars ?? 0) + charCount
      }
      return { index, title: meta.title, blocks, charCount }
    } catch {
      return {
        index,
        title: meta.title,
        blocks: [{ type: 'paragraph', text: '本章解析失败，可尝试重新扫描' }],
        charCount: 0,
      }
    }
  }

  return {
    get meta(): NovelBookMeta {
      return { ...baseMeta, charCount: accumulatedChars }
    },
    get coverResource(): string | null {
      return coverResource
    },
    readChapter,
    readResource,
    async close(): Promise<void> {
      htmlCache.clear()
    },
  }
}
