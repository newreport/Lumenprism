/**
 * 已解析成块的书源装配线。
 *
 * FB2 / DOCX / 单文件 HTML 的共同点：解析器一次把正文变成 `NovelBlock[]`，
 * 之后切章、字符统计、按章读取都只面对块数组。把这段公共逻辑抽出来，
 * 三种格式就不必各写一遍「按标题切章 + 惰性返回」的胶水。
 */

import type { PageBlob } from '../types'
import type {
  NovelBlock,
  NovelBookMeta,
  NovelChapterContent,
  NovelChapterMeta,
  NovelContainerFormat,
  NovelSource
} from './types'

export interface BlockChapter {
  title: string
  id: string
  blocks: NovelBlock[]
  charCount: number
}

export interface BuildBlockNovelOptions {
  format: NovelContainerFormat
  title: string
  author: string | null
  language: string | null
  blocks: NovelBlock[]
  /** 没有任何标题时整本用的章名 */
  fallbackTitle: string
  /** 标题层级 ≤ 该值才切章；默认 2（h1/h2、Heading1/2） */
  splitLevel?: number
  coverResource?: string | null
  readResource?: (name: string) => Promise<PageBlob | null>
}

function blockText(block: NovelBlock): string {
  if (block.type === 'divider' || block.type === 'image') return block.text
  return block.text
}

/**
 * 按标题切章。
 *
 * 规则与 TXT / Markdown 的口径一致：至少两个标题才认为「这本书有章节结构」，
 * 只有一个标题时整本当一章，避免把书籍大标题误当成唯一章节、把正文切碎。
 * 第一个标题之前的非空内容作为「前言」单独成章。
 */
export function chaptersFromBlocks(
  blocks: NovelBlock[],
  fallbackTitle: string,
  splitLevel = 2
): BlockChapter[] {
  const headingIndexes: number[] = []
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]
    if (block !== undefined && block.type === 'heading' && (block.level ?? 2) <= splitLevel) {
      headingIndexes.push(index)
    }
  }

  if (headingIndexes.length < 2) {
    const charCount = blocks.reduce((sum, block) => sum + blockText(block).length, 0)
    return [{ title: fallbackTitle, id: 'block:0', blocks, charCount }]
  }

  const chapters: BlockChapter[] = []
  const firstHeading = headingIndexes[0] ?? 0
  const preamble = blocks.slice(0, firstHeading)
  if (preamble.some((block) => blockText(block).trim().length > 0)) {
    chapters.push({
      title: fallbackTitle,
      id: 'block:0',
      blocks: preamble,
      charCount: preamble.reduce((sum, block) => sum + blockText(block).length, 0)
    })
  }

  for (let k = 0; k < headingIndexes.length; k += 1) {
    const start = headingIndexes[k]
    if (start === undefined) continue
    const end = headingIndexes[k + 1] ?? blocks.length
    const slice = blocks.slice(start, end)
    const heading = blocks[start]
    const title = heading !== undefined && heading.text.trim().length > 0 ? heading.text.trim() : fallbackTitle
    chapters.push({
      title,
      id: `block:${start}`,
      blocks: slice,
      charCount: slice.reduce((sum, block) => sum + blockText(block).length, 0)
    })
  }
  return chapters
}

export function buildBlockNovelSource(options: BuildBlockNovelOptions): NovelSource {
  const chapters = chaptersFromBlocks(options.blocks, options.fallbackTitle, options.splitLevel ?? 2)
  const metas: NovelChapterMeta[] = chapters.map((chapter, index) => ({
    index,
    title: chapter.title,
    id: chapter.id
  }))
  const meta: NovelBookMeta = {
    format: options.format,
    title: options.title.length > 0 ? options.title : options.fallbackTitle,
    author: options.author,
    language: options.language,
    chapters: metas,
    charCount: chapters.reduce((sum, chapter) => sum + chapter.charCount, 0),
    encoding: 'UTF-8'
  }

  return {
    get meta(): NovelBookMeta {
      return meta
    },
    get coverResource(): string | null {
      return options.coverResource ?? null
    },
    async readChapter(index: number): Promise<NovelChapterContent> {
      const chapter = chapters[index]
      if (chapter === undefined) {
        return { index, title: `第 ${index + 1} 章`, blocks: [], charCount: 0 }
      }
      return {
        index,
        title: chapter.title,
        blocks: chapter.blocks,
        charCount: chapter.charCount
      }
    },
    async readResource(name: string): Promise<PageBlob | null> {
      return options.readResource === undefined ? null : options.readResource(name)
    },
    async close(): Promise<void> {
      // 块数组由闭包持有，close 后随句柄一起被 GC 回收
    }
  }
}
