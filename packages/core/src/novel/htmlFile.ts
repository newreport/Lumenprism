/**
 * 单文件 HTML / XHTML 小说。
 *
 * 复用 EPUB 那条已经打磨过的 `htmlToBlocks`（实体、行内样式、图片、列表都在里面），
 * 这里只补三件事：解码、从 `<title>/<meta>` 取元数据、按 h1/h2 切章。
 * 图片资源指向文件本身无法访问的同目录图片，明确返回 null，不让渲染端拿到假字节。
 */

import type { RangeReader } from '../provider'
import type { PageBlob } from '../types'
import { buildBlockNovelSource } from './blockSource'
import { decodeText } from './encoding'
import { htmlToBlocks } from './html'
import { readAllTextBytes } from './textFile'
import type { NovelSource } from './types'

const MAX_HTML_BYTES = 64 * 1024 * 1024

function fileNameWithoutExtension(name: string): string {
  const slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'))
  const base = slash >= 0 ? name.slice(slash + 1) : name
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

function metaContent(html: string, name: string): string | null {
  const regex = new RegExp(
    `<meta\\b[^>]*\\bname\\s*=\\s*["']${name}["'][^>]*\\bcontent\\s*=\\s*["']([^"']*)["'][^>]*>`,
    'i'
  )
  const match = regex.exec(html)
  return match === null ? null : decodeEntities(match[1] ?? '').trim() || null
}

function documentTitle(html: string): string | null {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  if (match === null) return null
  const title = decodeEntities((match[1] ?? '').replace(/<[^>]*>/g, '')).trim()
  return title.length > 0 ? title : null
}

function documentLanguage(html: string): string | null {
  const match = /<html\b[^>]*\blang\s*=\s*["']([^"']+)["']/i.exec(html)
  return match === null ? null : (match[1] ?? '').trim() || null
}

export async function createHtmlNovelSource(args: {
  name: string
  size: number
  range: RangeReader
}): Promise<NovelSource> {
  if (args.size > MAX_HTML_BYTES) throw new Error('HTML 文件超过 64MB，建议先拆分')
  const bytes = await readAllTextBytes(Math.max(0, args.size), args.range)
  const decoded = decodeText(bytes)
  const html = decoded.text
  const blocks = htmlToBlocks(html)
  if (blocks.length === 0) throw new Error('HTML 正文为空，无法阅读')

  return buildBlockNovelSource({
    format: 'html',
    title: documentTitle(html) ?? '',
    author: metaContent(html, 'author'),
    language: documentLanguage(html),
    blocks,
    fallbackTitle: fileNameWithoutExtension(args.name),
    splitLevel: 2,
    coverResource: null,
    readResource: async (_name: string): Promise<PageBlob | null> => null
  })
}
