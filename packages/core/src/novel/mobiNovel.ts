/**
 * 小说型 MOBI → NovelSource。
 *
 * 章节划分完全来自正文 `<guide>` 的 `type="text"` 条目（filepos 是**解压后正文的字节偏移**，
 * 已由 oracle 验证：偏移 556 正好落在第一章的 `<img>` 上）。
 * 没有 guide（漫画型或转制粗糙的文件）时退化成「整本一章」，而不是报错 ——
 * 用户手动把一本漫画改判成小说时，至少还能读文字。
 *
 * 图片资源名统一用 `mobi-res:<绝对记录下标>`：章节切分之后 `recindex` 的相对语义
 * 已经过期，只有先换算成绝对下标，读资源时才不会再算错一次。
 */

import type { PageBlob } from '../types'
import type { RangeReader } from '../provider'
import { alignToCharBoundary, decodeMobiBytes } from '../mobi/decode'
import { mobiCoverBytes } from '../mobi/cover'
import { readMobiHeader, readMobiSection, readMobiSections } from '../mobi/header'
import { mobiImageMediaType } from '../mobi/image'
import { decodeMobiText, parseGuideToc, readMobiText } from '../mobi/text'
import type { MobiHeader, MobiSection } from '../mobi/types'
import { htmlToBlocks } from './html'
import type { NovelBlock, NovelBookMeta, NovelChapterContent, NovelChapterMeta, NovelSource } from './types'

const COVER_RESOURCE = 'mobi-cover'
const RESOURCE_PREFIX = 'mobi-res:'
const MAX_TITLE_LENGTH = 60

function stripExtension(name: string): string {
  const slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'))
  const base = slash >= 0 ? name.slice(slash + 1) : name
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}

function normalizeTitle(input: string): string {
  const text = input.replace(/\s+/g, ' ').trim()
  return text.length > MAX_TITLE_LENGTH ? `${text.slice(0, MAX_TITLE_LENGTH)}…` : text
}

/**
 * 把正文里的 `recindex` 改写成绝对记录名。
 *
 * MOBI 的 `<img>` 没有 src，只有 `recindex="00002"`；html 清洗器只认 src，
 * 这里补一层转换，让「图片块」在小说视图里也能正常显示插图。
 */
function rewriteImageRefs(html: string, firstResourceIndex: number): string {
  return html.replace(/<img\b([^>]*?)\/?>/gi, (whole: string, rawAttrs: string) => {
    const rec = /recindex\s*=\s*"?(\d+)"?/i.exec(rawAttrs)
    if (rec === null) return whole
    const recindex = Number(rec[1])
    if (!Number.isFinite(recindex) || recindex <= 0) return whole
    const absolute = firstResourceIndex + recindex - 1
    const rest = rawAttrs.replace(/\brecindex\s*=\s*"?\d+"?/i, ' ').trim()
    return `<img src="${RESOURCE_PREFIX}${absolute}"${rest.length > 0 ? ` ${rest}` : ''} />`
  })
}

interface ChapterSlice {
  title: string
  start: number
  end: number
}

/** 在字节里找 ASCII 子串（UTF-8 的多字节序列不会包含 ASCII 字节，按字节找是安全的）。 */
function findAscii(bytes: Uint8Array, needle: string): number[] {
  const target: number[] = []
  for (let i = 0; i < needle.length; i += 1) target.push(needle.charCodeAt(i))
  const hits: number[] = []
  const limit = bytes.length - target.length
  outer: for (let i = 0; i <= limit; i += 1) {
    for (let k = 0; k < target.length; k += 1) {
      if (bytes[i + k] !== target[k]) continue outer
    }
    hits.push(i)
  }
  return hits
}

/** 取章节开头的第一行短文本当标题（HTML 标签与实体都会先被剥掉）。 */
function titleOfChunk(raw: Uint8Array, start: number, end: number, codepage: number): string {
  const [from, to] = alignToCharBoundary(raw, start, Math.min(end, start + 1600))
  const head = decodeMobiBytes(raw.subarray(from, to), codepage)
  const lines = head
    .replace(/<[^>]*>/g, '\n')
    .replace(/&[a-zA-Z#0-9]+;/g, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0)

  // 章节首行常常是正文长句（前言就是一段话），往里多找几行挑短的，
  // 短行更像「序言 / 第一章」这种标题而不是正文。
  for (const line of lines.slice(0, 12)) {
    if (line.length <= 24) return normalizeTitle(line)
  }
  const first = lines[0]
  return first === undefined ? '' : normalizeTitle(`${first.slice(0, 18)}…`)
}

/**
 * 无 `<guide>` 目录时按 `<mbp:pagebreak>` 切章。
 *
 * 为什么要这层兜底：实测西尾维新/伯里曼这几本转制书根本没有 guide 段，
 * 不切章就只能给用户「一整本 9 万字一章」的目录。pagebreak 是 kindlegen
 * 在章首插入的分页符，切出来与阅读顺序一致。
 *
 * 上限 60：有的书**每页**都插 pagebreak（几百个），照切会变成几千章。
 */
function splitByPageBreak(raw: Uint8Array, codepage: number): ChapterSlice[] {
  const hits = findAscii(raw, '<mbp:pagebreak')
  if (hits.length < 2 || hits.length > 60) return []

  const slices: ChapterSlice[] = []
  for (let i = 0; i < hits.length; i += 1) {
    const start = hits[i] as number
    const end = (hits[i + 1] as number | undefined) ?? raw.length
    if (end <= start) continue
    const title = titleOfChunk(raw, start, end, codepage) || `第${slices.length + 1}节`
    slices.push({ title, start, end })
  }
  return slices
}

function buildSlices(
  raw: Uint8Array,
  html: string,
  fallbackTitle: string,
  codepage: number,
): ChapterSlice[] {
  const total = raw.length
  const entries = parseGuideToc(html)
    .filter((entry) => Number.isFinite(entry.filepos) && entry.filepos >= 0 && entry.filepos < total)
    .sort((a, b) => a.filepos - b.filepos)

  const slices: ChapterSlice[] = []
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i] as { title: string; filepos: number }
    const next = entries[i + 1]?.filepos ?? total
    if (next <= entry.filepos) continue
    slices.push({
      title: normalizeTitle(entry.title) || `第${slices.length + 1}节`,
      start: entry.filepos,
      end: next,
    })
  }

  if (slices.length >= 2) return slices

  const byPageBreak = splitByPageBreak(raw, codepage)
  if (byPageBreak.length >= 2) return byPageBreak
  if (slices.length === 1) return slices
  return [{ title: fallbackTitle, start: 0, end: total }]
}

export async function createMobiNovelSource(args: {
  name: string
  size: number
  range: RangeReader
}): Promise<NovelSource> {
  const { range } = args
  const sections: MobiSection[] = await readMobiSections(range, args.size)
  const header: MobiHeader = await readMobiHeader(range, args.size)
  const raw = await readMobiText({ read: range, sections, header })
  const html = decodeMobiText(raw, header)

  const fallbackTitle = header.title.length > 0 ? header.title : stripExtension(args.name)
  const slices = buildSlices(raw, html, normalizeTitle(fallbackTitle), header.codepage)

  const chapters: NovelChapterMeta[] = slices.map((slice, index) => ({
    index,
    title: slice.title,
    // 前缀与 EPUB 的 href 明确区分；`mobi:` 之后是解压后正文的字节偏移
    id: `mobi:${slice.start}`,
  }))

  const coverResource = header.coverOffset === null ? null : COVER_RESOURCE

  // 与 EPUB 一致：按章累计字符数，只有真正读过的章才计入
  const chapterChars = new Map<number, number>()
  let accumulatedChars: number | null = null

  function chapterHtml(index: number): string {
    const slice = slices[index]
    if (slice === undefined) return ''
    // 章节边界按字节切，切点可能落在多字节字符中间，先对齐再解码
    const [from, to] = alignToCharBoundary(raw, slice.start, slice.end)
    const text = decodeMobiBytes(raw.subarray(from, to), header.codepage)
    return rewriteImageRefs(text, header.firstResourceIndex)
  }

  async function readChapter(index: number): Promise<NovelChapterContent> {
    const meta = chapters[index]
    if (meta === undefined) {
      return { index, title: `第${index + 1}节`, blocks: [], charCount: 0 }
    }
    try {
      const blocks: NovelBlock[] = htmlToBlocks(chapterHtml(index))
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

  async function readResource(name: string): Promise<PageBlob | null> {
    if (typeof name !== 'string' || name.length === 0) return null
    if (name === COVER_RESOURCE) {
      const bytes = await mobiCoverBytes(range, header, sections)
      return bytes === null ? null : { data: bytes, mediaType: mobiImageMediaType(bytes) }
    }
    if (!name.startsWith(RESOURCE_PREFIX)) return null
    const index = Number(name.slice(RESOURCE_PREFIX.length))
    if (!Number.isInteger(index) || index <= 0) return null
    const bytes = await readMobiSection(range, sections, index)
    if (bytes === null) return null
    return { data: bytes, mediaType: mobiImageMediaType(bytes) }
  }

  const baseMeta: NovelBookMeta = {
    format: 'mobi',
    title: normalizeTitle(fallbackTitle),
    author: header.author,
    language: header.language,
    chapters,
    charCount: null,
    encoding: header.codepage === 65001 ? 'UTF-8' : `Windows-${header.codepage}`,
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
      chapterChars.clear()
    },
  }
}
