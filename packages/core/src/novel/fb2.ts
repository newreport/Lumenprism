/**
 * FB2（FictionBook 2）解析。
 *
 * FB2 是俄罗斯电子书事实标准：一个 XML 里同时放元数据、正文和 base64 图片。
 * 宿主只输出结构化块，不把 XML 丢给渲染层：
 *  - `description/title-info` → 书名 / 作者 / 语言 / 封面；
 *  - `body/section` → 章节，`title` 作为章节标题；
 *  - `binary` → 图片资源，按 `fb2:<id>` 命名，由 readResource 解码；
 *  - `ruby`（日文注音）→ `汉字（かんじ）`，正文里直接可读。
 */

import type { RangeReader } from '../provider'
import type { PageBlob } from '../types'
import { buildBlockNovelSource } from './blockSource'
import type { NovelBlock, NovelRun, NovelRunStyle, NovelSource } from './types'
import { readAllTextBytes } from './textFile'
import { attr, child, children, cleanXmlText, descendants, parseXmlDocument, textContent, type XmlNode } from './xml'

const MAX_FB2_BYTES = 64 * 1024 * 1024
const IMAGE_EXTENSIONS: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp'
}

function fileNameWithoutExtension(name: string): string {
  const slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'))
  const base = slash >= 0 ? name.slice(slash + 1) : name
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}

function decodeBase64(value: string): Uint8Array | null {
  const compact = value.replace(/\s+/g, '')
  if (compact.length === 0) return null
  try {
    if (typeof atob === 'function') {
      const binary = atob(compact)
      const out = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
      return out
    }
    const buffer = (globalThis as { Buffer?: { from: (input: string, encoding: string) => Uint8Array } }).Buffer
    if (buffer !== undefined) return new Uint8Array(buffer.from(compact, 'base64'))
  } catch {
    return null
  }
  return null
}

function mediaTypeFor(id: string, declared: string | null): string {
  if (declared !== null && declared.startsWith('image/')) return declared
  const dot = id.lastIndexOf('.')
  const extension = dot >= 0 ? id.slice(dot + 1).toLowerCase() : ''
  return IMAGE_EXTENSIONS[extension] ?? 'application/octet-stream'
}

function imageIdFromRef(ref: string | null): string | null {
  if (ref === null) return null
  const trimmed = ref.trim()
  if (trimmed.startsWith('#')) return trimmed.slice(1)
  return trimmed.length > 0 ? trimmed : null
}

interface InlineResult {
  text: string
  runs: NovelRun[]
}

function appendRun(target: NovelRun[], style: NovelRunStyle, text: string): void {
  if (text.length === 0) return
  const last = target[target.length - 1]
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
  target.push({ ...style, text })
}

function inlineFromNodes(nodes: XmlNode[], style: NovelRunStyle = {}, depth = 0): InlineResult {
  if (depth > 40) return { text: '', runs: [] }
  const runs: NovelRun[] = []
  const walk = (list: XmlNode[], current: NovelRunStyle): void => {
    for (const node of list) {
      if (node.tag === '#text') {
        appendRun(runs, current, cleanXmlText(node.text))
        continue
      }
      switch (node.tag) {
        case 'strong':
        case 'b':
          walk(node.children, { ...current, bold: true })
          break
        case 'emphasis':
        case 'i':
          walk(node.children, { ...current, italic: true })
          break
        case 'u':
          walk(node.children, { ...current, underline: true })
          break
        case 'strikethrough':
          walk(node.children, current)
          break
        case 'style':
          walk(node.children, current)
          break
        case 'a': {
          const type = attr(node, 'type')
          walk(node.children, current)
          if (type === 'note') appendRun(runs, { ...current, color: '#5b6cf9' }, '[注]')
          break
        }
        case 'ruby': {
          // 注音：<ruby><rb>漢字</rb><rt>かんじ</rt></ruby> → 漢字（かんじ）
          const base = node.children.find((item) => item.tag === 'rb')
          const rt = node.children.find((item) => item.tag === 'rt')
          const baseText = base === undefined ? '' : cleanXmlText(textContent(base))
          const rtText = rt === undefined ? '' : cleanXmlText(textContent(rt))
          if (baseText.length === 0) walk(node.children, current)
          else appendRun(runs, current, rtText.length > 0 ? `${baseText}（${rtText}）` : baseText)
          break
        }
        case 'image': {
          const id = imageIdFromRef(attr(node, 'href'))
          if (id !== null) appendRun(runs, current, `[图片:${id}]`)
          break
        }
        case 'empty-line':
          appendRun(runs, current, '\n')
          break
        default:
          walk(node.children, current)
          break
      }
    }
  }
  walk(nodes, style)
  const text = runs.map((run) => run.text).join('')
  const styled = runs.some(
    (run) =>
      run.bold === true ||
      run.italic === true ||
      run.underline === true ||
      run.color !== undefined ||
      run.background !== undefined ||
      run.fontFamily !== undefined ||
      run.fontSize !== undefined
  )
  return { text, runs: styled ? runs : [] }
}

function paragraphFrom(node: XmlNode, type: 'paragraph' | 'quote' | 'pre' = 'paragraph'): NovelBlock | null {
  const inline = inlineFromNodes(node.children)
  const text = cleanXmlText(inline.text)
  if (text.length === 0) return null
  const block: NovelBlock = { type, text }
  if (inline.runs.length > 0) block.runs = inline.runs
  return block
}

function titleBlocks(title: XmlNode, level: number): NovelBlock[] {
  const parts: string[] = []
  for (const item of title.children) {
    if (item.tag === '#text') {
      const text = cleanXmlText(item.text)
      if (text.length > 0) parts.push(text)
      continue
    }
    if (item.tag === 'p' || item.tag === 'subtitle') {
      const text = cleanXmlText(textContent(item))
      if (text.length > 0) parts.push(text)
    }
  }
  const text = parts.join(' ').trim()
  return text.length > 0 ? [{ type: 'heading', text, level }] : []
}

function blocksFromSection(section: XmlNode, level: number, out: NovelBlock[]): void {
  const title = child(section, 'title')
  if (title !== null) out.push(...titleBlocks(title, Math.min(3, level)))

  for (const item of section.children) {
    switch (item.tag) {
      case 'title':
        break
      case 'section':
        blocksFromSection(item, level + 1, out)
        break
      case 'p': {
        const block = paragraphFrom(item)
        if (block !== null) out.push(block)
        break
      }
      case 'subtitle': {
        const text = cleanXmlText(textContent(item))
        if (text.length > 0) out.push({ type: 'heading', text, level: 2 })
        break
      }
      case 'empty-line':
        out.push({ type: 'divider', text: '' })
        break
      case 'image': {
        const id = imageIdFromRef(attr(item, 'href'))
        if (id !== null) out.push({ type: 'image', text: '', resource: `fb2:${id}` })
        break
      }
      case 'poem': {
        const poemTitle = child(item, 'title')
        if (poemTitle !== null) out.push(...titleBlocks(poemTitle, 2))
        for (const stanza of children(item, 'stanza')) {
          for (const verse of children(stanza, 'v')) {
            const inline = inlineFromNodes(verse.children)
            const text = cleanXmlText(inline.text)
            if (text.length > 0) out.push({ type: 'paragraph', text, ...(inline.runs.length > 0 ? { runs: inline.runs } : {}) })
          }
        }
        break
      }
      case 'cite':
      case 'epigraph':
      case 'annotation': {
        for (const p of descendants(item, 'p')) {
          const block = paragraphFrom(p, 'quote')
          if (block !== null) out.push(block)
        }
        break
      }
      case 'table': {
        for (const row of descendants(item, 'tr')) {
          const cells = children(row, 'td').concat(children(row, 'th'))
          const text = cells.map((cell) => cleanXmlText(textContent(cell))).filter((value) => value.length > 0).join(' | ')
          if (text.length > 0) out.push({ type: 'paragraph', text })
        }
        break
      }
      case 'text-author': {
        const text = cleanXmlText(textContent(item))
        if (text.length > 0) out.push({ type: 'paragraph', text })
        break
      }
      default:
        break
    }
  }
}

function blocksFromBody(body: XmlNode): NovelBlock[] {
  const out: NovelBlock[] = []
  for (const item of body.children) {
    if (item.tag === 'title') {
      out.push(...titleBlocks(item, 1))
      continue
    }
    if (item.tag === 'section') {
      blocksFromSection(item, 1, out)
      continue
    }
    if (item.tag === 'p') {
      const block = paragraphFrom(item)
      if (block !== null) out.push(block)
      continue
    }
    if (item.tag === 'image') {
      const id = imageIdFromRef(attr(item, 'href'))
      if (id !== null) out.push({ type: 'image', text: '', resource: `fb2:${id}` })
    }
  }
  return out
}

export async function createFb2NovelSource(args: {
  name: string
  size: number
  range: RangeReader
}): Promise<NovelSource> {
  if (args.size > MAX_FB2_BYTES) throw new Error('FB2 文件超过 64MB，建议先拆分或转换')
  const bytes = await readAllTextBytes(Math.max(0, args.size), args.range)
  const xml = new TextDecoder('utf-8').decode(bytes)
  const root = parseXmlDocument(xml)
  if (root.tag.toLowerCase() !== 'fictionbook') {
    throw new Error('不是有效的 FB2 文件：缺少 FictionBook 根元素')
  }

  const description = child(root, 'description')
  const titleInfo = description === null ? null : child(description, 'title-info')
  const bookTitle = titleInfo === null ? null : child(titleInfo, 'book-title')
  const title = bookTitle === null ? '' : cleanXmlText(textContent(bookTitle))
  const authorNode = titleInfo === null ? null : child(titleInfo, 'author')
  let author: string | null = null
  if (authorNode !== null) {
    const realName = ['first-name', 'middle-name', 'last-name']
      .map((tag) => child(authorNode, tag))
      .filter((node): node is XmlNode => node !== null)
      .map((node) => cleanXmlText(textContent(node)))
      .filter((value) => value.length > 0)
    // 有本名就用本名；只有笔名时才退回 nickname，避免「本名 笔名」拼成一串。
    const nicknameNode = child(authorNode, 'nickname')
    const nickname = nicknameNode === null ? '' : cleanXmlText(textContent(nicknameNode))
    const parts = realName.length > 0 ? realName : nickname.length > 0 ? [nickname] : []
    author = parts.length > 0 ? parts.join(' ') : null
  }
  const languageNode = titleInfo === null ? null : child(titleInfo, 'lang')
  const language = languageNode === null ? null : cleanXmlText(textContent(languageNode)) || null

  const binaries = new Map<string, { data: Uint8Array; mediaType: string }>()
  for (const binary of children(root, 'binary')) {
    const id = attr(binary, 'id')
    if (id === null || id.length === 0) continue
    const data = decodeBase64(cleanXmlText(textContent(binary)))
    if (data === null || data.length === 0) continue
    binaries.set(id, { data, mediaType: mediaTypeFor(id, attr(binary, 'content-type')) })
  }

  let coverResource: string | null = null
  if (titleInfo !== null) {
    const coverpage = child(titleInfo, 'coverpage')
    const coverImage = coverpage === null ? null : child(coverpage, 'image')
    const coverId = coverImage === null ? null : imageIdFromRef(attr(coverImage, 'href'))
    if (coverId !== null && binaries.has(coverId)) coverResource = `fb2:${coverId}`
  }

  const bodies = children(root, 'body')
  const mainBody = bodies.find((body) => (attr(body, 'name') ?? '').toLowerCase() !== 'notes') ?? bodies[0]
  const blocks = mainBody === undefined ? [] : blocksFromBody(mainBody)
  if (blocks.length === 0) throw new Error('FB2 正文为空，无法阅读')

  return buildBlockNovelSource({
    format: 'fb2',
    title,
    author,
    language,
    blocks,
    fallbackTitle: fileNameWithoutExtension(args.name),
    splitLevel: 1,
    coverResource,
    readResource: async (name: string): Promise<PageBlob | null> => {
      if (!name.startsWith('fb2:')) return null
      const id = name.slice(4)
      const binary = binaries.get(id)
      return binary === undefined ? null : { data: binary.data, mediaType: binary.mediaType }
    }
  })
}
