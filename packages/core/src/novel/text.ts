/**
 * 纯文本切章与分块。
 *
 * 中文 TXT 没有统一结构，能依赖的只有「章节标题行」这一惯例。
 * 因此切章是「宁少勿多」：至少命中两个标题才认为值得切，否则整本当一章。
 */

import type { NovelBlock } from './types'
import { compileTocPattern } from './rules'

export interface TextChapterSlice {
  title: string
  text: string
  offset: number
}

/** 行首章节标题：`第一章` / `第 12 卷` / `序章` / `楔子` … */
const CHAPTER_HEADING = /^(?:第[〇零一二三四五六七八九十百千万两0-9０-９]{1,10}[章节回卷篇集部话]|序章|序言|楔子|引子|尾声|后记|番外)/
/** 标题行里出现句末标点，基本可判定是正文而非标题。 */
const PROSE_PUNCTUATION = /[。！？；]/
const MAX_HEADING_LENGTH = 60

const DIVIDER_LINE = /^(?:\*{3,}|-{3,}|={3,}|_{3,}|—{3,}|·{3,})$/

function isChapterHeading(line: string, custom: RegExp | null): boolean {
  const trimmed = line.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_HEADING_LENGTH) return false
  if (custom !== null) {
    // 自定义规则自带 `m`：这里按单行测试，必须用无状态副本，避免 lastIndex 串行
    custom.lastIndex = 0
    return custom.test(trimmed) && !PROSE_PUNCTUATION.test(trimmed)
  }
  if (!CHAPTER_HEADING.test(trimmed)) return false
  if (PROSE_PUNCTUATION.test(trimmed)) return false
  return true
}

function isDividerLine(line: string): boolean {
  return DIVIDER_LINE.test(line.trim())
}

/** 是否需要在中日韩字符之间补空格（英文单词/数字之间才保留空格）。 */
function isCjkCode(code: number): boolean {
  return (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xffef)
  )
}

function cleanLine(line: string): string {
  return line.replace(/[ \t\u00a0\f\v]+/g, ' ').trim()
}

/** 把被硬换行拆开的同一段拼回去：中文直接相连，西文补一个空格。 */
function joinLines(lines: string[]): string {
  let out = ''
  for (const line of lines) {
    const text = cleanLine(line)
    if (text.length === 0) continue
    if (out.length === 0) {
      out = text
      continue
    }
    const prev = out.charCodeAt(out.length - 1)
    const next = text.charCodeAt(0)
    out += isCjkCode(prev) && isCjkCode(next) ? text : ` ${text}`
  }
  return out
}

interface LineEntry {
  lineStart: number
  lineEnd: number
  nextStart: number
  text: string
}

function indexLines(input: string): LineEntry[] {
  const entries: LineEntry[] = []
  let offset = 0
  for (const line of input.split('\n')) {
    entries.push({
      lineStart: offset,
      lineEnd: offset + line.length,
      nextStart: offset + line.length + 1,
      text: line,
    })
    offset += line.length + 1
  }
  return entries
}

export function splitTextChapters(
  input: string,
  fallbackTitle: string,
  chapterPattern?: string
): TextChapterSlice[] {
  const text = input.replace(/\r\n?/g, '\n')
  let custom: RegExp | null = null
  if (chapterPattern !== undefined && chapterPattern.trim().length > 0) {
    // 设置文件可能被手改成坏正则：退回内置规则，不能让整本书打不开。
    try {
      custom = compileTocPattern('custom', chapterPattern)
    } catch {
      custom = null
    }
  }
  const lines = indexLines(text)
  const headingIndexes: number[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const entry = lines[i]
    if (entry === undefined) continue
    if (isChapterHeading(entry.text, custom)) headingIndexes.push(i)
  }

  // 命中不足两个标题：整本当一章，避免把「第一章节…」这类正文误切
  if (headingIndexes.length < 2) {
    return [{ title: fallbackTitle, text: text.trim(), offset: 0 }]
  }

  const slices: TextChapterSlice[] = []
  const firstIndex = headingIndexes[0]
  if (firstIndex === undefined) return [{ title: fallbackTitle, text: text.trim(), offset: 0 }]
  const firstEntry = lines[firstIndex]
  if (firstEntry === undefined) return [{ title: fallbackTitle, text: text.trim(), offset: 0 }]

  const preamble = text.slice(0, firstEntry.lineStart).trim()
  if (preamble.length > 0) {
    slices.push({ title: fallbackTitle, text: preamble, offset: 0 })
  }

  for (let k = 0; k < headingIndexes.length; k += 1) {
    const lineIndex = headingIndexes[k]
    if (lineIndex === undefined) continue
    const entry = lines[lineIndex]
    if (entry === undefined) continue
    const nextLineIndex = headingIndexes[k + 1]
    const nextEntry = nextLineIndex === undefined ? undefined : lines[nextLineIndex]
    const bodyEnd = nextEntry === undefined ? text.length : nextEntry.lineStart
    const body = text.slice(entry.nextStart, bodyEnd).trim()
    slices.push({
      title: cleanLine(entry.text),
      text: body,
      offset: entry.nextStart,
    })
  }

  return slices
}

export function toBlocks(text: string): NovelBlock[] {
  const normalized = text.replace(/\r\n?/g, '\n')
  const rawLines = normalized.split('\n')
  let blankCount = 0
  let filledCount = 0
  for (const line of rawLines) {
    if (line.trim().length === 0) blankCount += 1
    else filledCount += 1
  }

  const blocks: NovelBlock[] = []
  // 空行极少时，硬换行就是段落边界（大量 TXT 每段只有一行且不空行）
  const perLine = blankCount * 3 < filledCount

  if (perLine) {
    for (const line of rawLines) {
      const trimmed = line.trim()
      if (trimmed.length === 0) continue
      if (isDividerLine(trimmed)) {
        blocks.push({ type: 'divider', text: '' })
        continue
      }
      const paragraph = cleanLine(trimmed)
      if (paragraph.length > 0) blocks.push({ type: 'paragraph', text: paragraph })
    }
    return blocks
  }

  let buffer: string[] = []
  const flush = (): void => {
    if (buffer.length === 0) return
    const paragraph = joinLines(buffer)
    buffer = []
    if (paragraph.length > 0) blocks.push({ type: 'paragraph', text: paragraph })
  }

  for (const line of rawLines) {
    const trimmed = line.trim()
    if (trimmed.length === 0) {
      flush()
      continue
    }
    if (isDividerLine(trimmed)) {
      flush()
      blocks.push({ type: 'divider', text: '' })
      continue
    }
    buffer.push(line)
  }
  flush()

  return blocks
}
