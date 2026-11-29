/**
 * 纯文本 / 混合文本 ZIP 包。
 *
 * 典型场景：作者把一章一个 txt 打包，或抓取工具把网页存成一堆 xhtml。
 * 判定口径只有扩展名，但顺序走自然序（`第2章` 必须排在 `第10章` 前面）。
 */

import { extractZipEntry, isImageName, type ZipEntry } from '../archive/zipDirectory'
import { extensionOf, mediaTypeForName } from '../internal/media'
import type { RangeReader } from '../provider'
import type { PageBlob } from '../types'
import { sortNatural } from '../util/natural'
import { decodeText } from './encoding'
import { htmlToBlocks } from './html'
import { normalizePath, resolvePath, safeDecodeUri } from './paths'
import { splitTextChapters, toBlocks, type TextChapterSlice } from './text'
import type { NovelBlock, NovelBookMeta, NovelChapterContent, NovelChapterMeta, NovelSource } from './types'

const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'mdown', 'mkd', 'text'])
const HTML_EXTENSIONS = new Set(['htm', 'html', 'xhtml', 'xht'])

function isPlainTextName(name: string): boolean {
  return TEXT_EXTENSIONS.has(extensionOf(name))
}

function isHtmlName(name: string): boolean {
  return HTML_EXTENSIONS.has(extensionOf(name))
}

function baseName(name: string): string {
  const slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'))
  const base = slash >= 0 ? name.slice(slash + 1) : name
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}

function stripExtension(name: string): string {
  return baseName(name)
}

const CN_DIGITS: Record<string, number> = {
  '〇': 0,
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}

/** 中文数字 → 整数，支持「十 / 二十三 / 一百零八」这类章节号。 */
function chineseNumberToInt(raw: string): number | null {
  if (/^[0-9]+$/.test(raw)) return Number(raw)
  let section = 0
  let number = 0
  for (const char of raw) {
    const digit = CN_DIGITS[char]
    if (digit !== undefined) {
      number = digit
      continue
    }
    const unit = char === '十' ? 10 : char === '百' ? 100 : char === '千' ? 1000 : 0
    if (unit === 0) return null
    section += (number === 0 ? 1 : number) * unit
    number = 0
  }
  const total = section + number
  return total > 0 ? total : null
}

/**
 * 章节文件名排序键：把「第一章 / 第十章」换成补零数字，
 * 否则 zh 排序会按拼音排出「二、十、一」的错误顺序。
 */
function chapterSortKey(name: string): string {
  const slash = name.lastIndexOf('/')
  const dir = slash >= 0 ? name.slice(0, slash + 1) : ''
  const base = slash >= 0 ? name.slice(slash + 1) : name
  const match = /^第\s*([〇零一二三四五六七八九十百千两0-9]+)/.exec(base)
  if (match === null) return name
  const value = chineseNumberToInt(match[1] ?? '')
  if (value === null) return name
  const padded = String(value).padStart(6, '0')
  return dir + base.replace(/^第\s*[〇零一二三四五六七八九十百千两0-9]+/, `第${padded}`)
}

export async function createZipTextNovelSource(args: {
  name: string
  entries: ZipEntry[]
  range: RangeReader
}): Promise<NovelSource> {
  const { entries, range } = args

  const byPath = new Map<string, ZipEntry>()
  for (const entry of entries) {
    const key = normalizePath(entry.name)
    if (!byPath.has(key)) byPath.set(key, entry)
  }

  const findEntry = (path: string): ZipEntry | null => {
    const key = normalizePath(path)
    const exact = byPath.get(key)
    if (exact !== undefined) return exact
    const decoded = byPath.get(normalizePath(safeDecodeUri(path)))
    if (decoded !== undefined) return decoded
    const lower = key.toLowerCase()
    for (const entry of entries) {
      if (normalizePath(entry.name).toLowerCase() === lower) return entry
    }
    return null
  }

  const readable = sortNatural(
    entries.filter((entry) => !entry.isDirectory && (isPlainTextName(entry.name) || isHtmlName(entry.name))),
    (entry) => chapterSortKey(entry.name),
  )
  if (readable.length === 0) throw new Error('这个压缩包内没有可阅读的文本')

  const plainEntries = readable.filter((entry) => isPlainTextName(entry.name))
  const fallbackTitle = stripExtension(args.name)

  let coverResource: string | null = null
  const coverEntry = entries.find((entry) => !entry.isDirectory && isImageName(entry.name) && /cover/i.test(entry.name))
  if (coverEntry !== undefined) coverResource = normalizePath(coverEntry.name)

  // ── 只有一个 txt、没有 html：整本按章节标题切 ───────────────────────────────
  if (readable.length === 1 && plainEntries.length === 1) {
    const entry = readable[0]
    if (entry === undefined) throw new Error('这个压缩包内没有可阅读的文本')
    const decoded = decodeText(await extractZipEntry(entry, range))
    const slices = splitTextChapters(decoded.text, fallbackTitle)
    const chapters: NovelChapterMeta[] = slices.map((slice, index) => ({
      index,
      title: slice.title,
      id: `txt:${slice.offset}`,
    }))
    const metaBase: NovelBookMeta = {
      format: 'zip',
      title: fallbackTitle,
      author: null,
      language: null,
      chapters,
      charCount: decoded.text.length,
      encoding: decoded.encoding,
    }
    const blockCache = new Map<number, NovelBlock[]>()

    return {
      get meta(): NovelBookMeta {
        return metaBase
      },
      get coverResource(): string | null {
        return coverResource
      },
      async readChapter(index: number): Promise<NovelChapterContent> {
        const slice: TextChapterSlice | undefined = slices[index]
        if (slice === undefined) {
          return { index, title: `第 ${index + 1} 章`, blocks: [], charCount: 0 }
        }
        try {
          let blocks = blockCache.get(index)
          if (blocks === undefined) {
            blocks = toBlocks(slice.text)
            blockCache.set(index, blocks)
          }
          return {
            index,
            title: slice.title,
            blocks,
            charCount: slice.text.length,
          }
        } catch {
          return {
            index,
            title: slice.title,
            blocks: [{ type: 'paragraph', text: '本章解析失败，可尝试重新扫描' }],
            charCount: 0,
          }
        }
      },
      async readResource(name: string): Promise<PageBlob | null> {
        const entry = findEntry(name)
        if (entry === null) return null
        try {
          const data = await extractZipEntry(entry, range)
          return { data, mediaType: mediaTypeForName(entry.name) }
        } catch {
          return null
        }
      },
      async close(): Promise<void> {
        blockCache.clear()
      },
    }
  }

  // ── 多条目：一个文件一章 ────────────────────────────────────────────────────
  const chapters: NovelChapterMeta[] = readable.map((entry, index) => ({
    index,
    title: stripExtension(entry.name),
    id: normalizePath(entry.name),
  }))

  const chapterChars = new Map<number, number>()
  let accumulatedChars: number | null = null
  let detectedEncoding: string | null = null

  async function readChapter(index: number): Promise<NovelChapterContent> {
    const entry = readable[index]
    const chapter = chapters[index]
    if (entry === undefined || chapter === undefined) {
      return { index, title: `第 ${index + 1} 章`, blocks: [], charCount: 0 }
    }
    try {
      const bytes = await extractZipEntry(entry, range)
      let blocks: NovelBlock[]
      if (isHtmlName(entry.name)) {
        blocks = htmlToBlocks(decodeText(bytes).text)
        const chapterPath = normalizePath(entry.name)
        for (const block of blocks) {
          if (block.type !== 'image') continue
          const resource = block.resource
          if (resource === undefined || resource.length === 0) continue
          block.resource = resolvePath(chapterPath, resource)
        }
      } else {
        const decoded = decodeText(bytes)
        if (detectedEncoding === null) detectedEncoding = decoded.encoding
        blocks = toBlocks(decoded.text)
      }
      const charCount = blocks.reduce(
        (sum, block) => sum + (block.type === 'divider' ? 0 : block.text.length),
        0,
      )
      if (!chapterChars.has(index)) {
        chapterChars.set(index, charCount)
        accumulatedChars = (accumulatedChars ?? 0) + charCount
      }
      return { index, title: chapter.title, blocks, charCount }
    } catch {
      return {
        index,
        title: chapter.title,
        blocks: [{ type: 'paragraph', text: '本章解析失败，可尝试重新扫描' }],
        charCount: 0,
      }
    }
  }

  const metaBase: NovelBookMeta = {
    format: 'zip',
    title: fallbackTitle,
    author: null,
    language: null,
    chapters,
    charCount: null,
    encoding: null,
  }

  return {
    get meta(): NovelBookMeta {
      return { ...metaBase, charCount: accumulatedChars, encoding: detectedEncoding }
    },
    get coverResource(): string | null {
      return coverResource
    },
    readChapter,
    async readResource(name: string): Promise<PageBlob | null> {
      const entry = findEntry(name)
      if (entry === null) return null
      try {
        const data = await extractZipEntry(entry, range)
        return { data, mediaType: mediaTypeForName(entry.name) }
      } catch {
        return null
      }
    },
    async close(): Promise<void> {
      // 无跨章节缓存，无需释放
    },
  }
}

/** 供 openNovel 判定「文本包」用；避免两处扩展名列表漂移。 */
export function zipTextEntryCount(entries: ZipEntry[]): number {
  return entries.filter((entry) => !entry.isDirectory && (isPlainTextName(entry.name) || isHtmlName(entry.name)))
    .length
}
