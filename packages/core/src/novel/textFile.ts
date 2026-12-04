/**
 * 单文件纯文本（TXT / MD）。
 *
 * 分块读取而不是一次 range(0, size)：NAS 上的大文件短读更稳，
 * 同时给 64MB 硬上限兜底，避免把整本 PDF 伪装成 txt 时炸内存。
 */

import type { RangeReader } from '../provider'
import type { PageBlob } from '../types'
import { decodeText } from './encoding'
import { isMarkdownName, markdownToBlocks, splitMarkdownChapters } from './markdown'
import { splitTextChapters, toBlocks, type TextChapterSlice } from './text'
import type {
  NovelBlock,
  NovelBookMeta,
  NovelChapterContent,
  NovelChapterMeta,
  NovelContainerFormat,
  NovelSource
} from './types'

const CHUNK_SIZE = 1024 * 1024
const MAX_TEXT_BYTES = 64 * 1024 * 1024

function fileNameWithoutExtension(name: string): string {
  const slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'))
  const base = slash >= 0 ? name.slice(slash + 1) : name
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}

export async function readAllTextBytes(size: number, range: RangeReader): Promise<Uint8Array> {
  if (size > MAX_TEXT_BYTES) {
    throw new Error('文本超过 64MB，建议拆分')
  }
  const buffer = new Uint8Array(size)
  let offset = 0
  while (offset < size) {
    const length = Math.min(CHUNK_SIZE, size - offset)
    const piece = await range(offset, length)
    if (piece.length === 0) break
    buffer.set(piece.subarray(0, Math.min(piece.length, size - offset)), offset)
    offset += piece.length
  }
  return offset === size ? buffer : buffer.subarray(0, offset)
}

export async function createTextNovelSource(args: {
  name: string
  size: number
  range: RangeReader
  chapterPattern?: string
}): Promise<NovelSource> {
  const bytes = await readAllTextBytes(Math.max(0, args.size), args.range)
  const decoded = decodeText(bytes)
  return buildTextNovelSource({
    name: args.name,
    text: decoded.text,
    encoding: decoded.encoding,
    format: isMarkdownName(args.name) ? 'markdown' : 'txt',
    chapterPattern: args.chapterPattern
  })
}

/**
 * 已解压出正文的文本容器（TXT / Markdown / 纯 PalmDOC）共用同一条装配线。
 *
 * 抽出来的原因：`.prc` 的正文要先按 PalmDOC 记录解压再解码，拿到的仍然是一段
 * 字符串；没必要为它再写一遍切章、分块、缓存那套。
 */
export function buildTextNovelSource(args: {
  name: string
  text: string
  encoding: string | null
  format: NovelContainerFormat
  chapterPattern?: string
}): NovelSource {
  const fallbackTitle = fileNameWithoutExtension(args.name)
  const markdown = isMarkdownName(args.name)
  const slices: TextChapterSlice[] = markdown
    ? splitMarkdownChapters(args.text, fallbackTitle)
    : splitTextChapters(args.text, fallbackTitle, args.chapterPattern)

  const chapters: NovelChapterMeta[] = slices.map((slice, index) => ({
    index,
    title: slice.title,
    id: `txt:${slice.offset}`
  }))

  const metaBase: NovelBookMeta = {
    format: args.format,
    title: fallbackTitle,
    author: null,
    language: null,
    chapters,
    charCount: args.text.length,
    encoding: args.encoding
  }

  const blockCache = new Map<number, NovelBlock[]>()

  return {
    get meta(): NovelBookMeta {
      return metaBase
    },
    get coverResource(): string | null {
      return null
    },
    async readChapter(index: number): Promise<NovelChapterContent> {
      const slice: TextChapterSlice | undefined = slices[index]
      if (slice === undefined) {
        return { index, title: `第 ${index + 1} 章`, blocks: [], charCount: 0 }
      }
      try {
        let blocks = blockCache.get(index)
        if (blocks === undefined) {
          blocks = markdown ? markdownToBlocks(slice.text) : toBlocks(slice.text)
          blockCache.set(index, blocks)
        }
        return { index, title: slice.title, blocks, charCount: slice.text.length }
      } catch {
        return {
          index,
          title: slice.title,
          blocks: [{ type: 'paragraph', text: '本章解析失败，可尝试重新扫描' }],
          charCount: 0
        }
      }
    },
    async readResource(_name: string): Promise<PageBlob | null> {
      return null
    },
    async close(): Promise<void> {
      blockCache.clear()
    }
  }
}
