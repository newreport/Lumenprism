/**
 * Markdown（GFM 子集）→ 小说块。
 *
 * 为什么自己做而不用 `marked` / `remark`：
 * 内核要求零依赖、零 DOM，而且渲染端只吃 `NovelBlock`，不需要完整 HTML 管线。
 * 这里覆盖的是「文档型 Markdown」里真正会出现在小说里的部分：
 * 标题、段落、列表、引用、代码块、分隔线，以及粗/斜/等宽/链接的行内标记。
 * 表格、脚注、front-matter 一律降级成纯段落 —— 宁可少渲染，不能吞掉正文。
 */

import type { NovelBlock, NovelRun } from './types'
import { splitTextChapters, type TextChapterSlice } from './text'
import { extensionOf } from '../internal/media'

const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdown', 'mkd'])

export function isMarkdownName(name: string): boolean {
  return MARKDOWN_EXTENSIONS.has(extensionOf(name))
}

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const FENCE = /^\s{0,3}(?:```|~~~)\s*([A-Za-z0-9_+-]*)\s*$/
const QUOTE = /^\s{0,3}>\s?(.*)$/
const BULLET = /^\s*[-*+]\s+(.*)$/
const ORDERED = /^\s*(\d{1,3}[.)])\s+(.*)$/
const DIVIDER = /^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/i
const HARD_BREAK = /\\$/

/**
 * 行内标记 → runs。
 *
 * 只做「明确无歧义」的匹配：`**bold**` / `__bold__` / `*italic*` / `_italic_` /
 * `` `code` `` / `[text](url)` / `<url>`。像 `2 * 3 * 4` 这种算式不会被误判，
 * 因为星号两侧必须有非空格字符。
 */
export function inlineRuns(input: string): NovelRun[] {
  const runs: NovelRun[] = []
  let buffer = ''
  let index = 0

  const flush = (): void => {
    if (buffer.length > 0) {
      runs.push({ text: buffer })
      buffer = ''
    }
  }

  while (index < input.length) {
    const rest = input.slice(index)

    const code = /^`([^`]+)`/.exec(rest)
    if (code !== null) {
      flush()
      runs.push({ text: code[1] as string, fontFamily: 'monospace' })
      index += (code[0] as string).length
      continue
    }

    const strong = /^(\*\*|__)(?=\S)([\s\S]*?\S)\1/.exec(rest)
    if (strong !== null) {
      flush()
      const inner = inlineRuns(strong[2] as string)
      for (const run of inner) runs.push({ ...run, bold: true })
      index += (strong[0] as string).length
      continue
    }

    const italic = /^(\*|_)(?=\S)([\s\S]*?\S)\1/.exec(rest)
    if (italic !== null) {
      flush()
      const inner = inlineRuns(italic[2] as string)
      for (const run of inner) runs.push({ ...run, italic: true })
      index += (italic[0] as string).length
      continue
    }

    const link = /^\[([^\]]*)\]\([^)]*\)/.exec(rest)
    if (link !== null) {
      buffer += link[1] as string
      index += (link[0] as string).length
      continue
    }

    const autoLink = /^<((?:https?|mailto):[^>\s]+)>/.exec(rest)
    if (autoLink !== null) {
      buffer += autoLink[1] as string
      index += (autoLink[0] as string).length
      continue
    }

    const image = /^!\[([^\]]*)\]\([^)]*\)/.exec(rest)
    if (image !== null) {
      // 正文里的图片没有可解析的资源路径，保留替代文字
      buffer += image[1] as string
      index += (image[0] as string).length
      continue
    }

    buffer += input[index] as string
    index += 1
  }

  flush()
  return runs.length > 0 ? runs : [{ text: input }]
}

function textOf(runs: NovelRun[]): string {
  let out = ''
  for (const run of runs) out += run.text
  return out
}

function paragraph(text: string): NovelBlock {
  const runs = inlineRuns(text)
  return { type: 'paragraph', text: textOf(runs), runs }
}

/** Markdown → 块。纯函数，章节内调用。 */
export function markdownToBlocks(markdown: string): NovelBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks: NovelBlock[] = []

  let paragraphLines: string[] = []
  const flushParagraph = (): void => {
    if (paragraphLines.length === 0) return
    const joined = paragraphLines.join(' ')
    paragraphLines = []
    if (joined.trim().length === 0) return
    blocks.push(paragraph(joined))
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] as string

    if (line.trim().length === 0) {
      flushParagraph()
      continue
    }

    const fence = FENCE.exec(line)
    if (fence !== null) {
      flushParagraph()
      const code: string[] = []
      i += 1
      while (i < lines.length && FENCE.exec(lines[i] as string) === null) {
        code.push(lines[i] as string)
        i += 1
      }
      const language = fence[1]?.trim().toLowerCase() ?? ''
      blocks.push({
        type: 'pre',
        text: code.join('\n'),
        ...(language.length > 0 ? { language } : {})
      })
      continue
    }

    const heading = HEADING.exec(line)
    if (heading !== null) {
      flushParagraph()
      const level = (heading[1] as string).length
      const text = textOf(inlineRuns((heading[2] as string).trim()))
      blocks.push({ type: 'heading', text, level })
      continue
    }

    if (DIVIDER.test(line)) {
      flushParagraph()
      blocks.push({ type: 'divider', text: '' })
      continue
    }

    const quote = QUOTE.exec(line)
    if (quote !== null) {
      flushParagraph()
      const parts: string[] = [(quote[1] as string).trim()]
      while (i + 1 < lines.length) {
        const next = QUOTE.exec(lines[i + 1] as string)
        if (next === null) break
        i += 1
        parts.push((next[1] as string).trim())
      }
      const text = parts.join(' ')
      blocks.push({ type: 'quote', text: textOf(inlineRuns(text)), runs: inlineRuns(text) })
      continue
    }

    const bullet = BULLET.exec(line)
    if (bullet !== null) {
      flushParagraph()
      const item = (bullet[1] as string).trim()
      const runs = inlineRuns(item)
      blocks.push({ type: 'paragraph', text: `· ${textOf(runs)}`, runs: [{ text: '· ' }, ...runs] })
      continue
    }

    const ordered = ORDERED.exec(line)
    if (ordered !== null) {
      flushParagraph()
      const marker = ordered[1] as string
      const item = (ordered[2] as string).trim()
      const runs = inlineRuns(item)
      blocks.push({
        type: 'paragraph',
        text: `${marker} ${textOf(runs)}`,
        runs: [{ text: `${marker} ` }, ...runs]
      })
      continue
    }

    // 行尾反斜杠是硬换行：结束当前段，下一行另起一段
    paragraphLines.push(line.replace(HARD_BREAK, '').trim())
    if (HARD_BREAK.test(line)) flushParagraph()
  }

  flushParagraph()
  return blocks
}

/**
 * 按 `# ` / `## ` 级标题切章；标题太少就退回 TXT 的中文「第 N 章」规则。
 *
 * 至少两个一级/二级标题才切：只有一个 # 的文档通常只是「书名」，
 * 照切会出现第二章开始才像正文的怪目录。
 */
export function splitMarkdownChapters(markdown: string, fallbackTitle: string): TextChapterSlice[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const hits: Array<{ line: number; level: number; title: string }> = []
  for (let i = 0; i < lines.length; i += 1) {
    const heading = HEADING.exec(lines[i] as string)
    if (heading === null) continue
    const level = (heading[1] as string).length
    if (level > 2) continue
    hits.push({ line: i, level, title: textOf(inlineRuns((heading[2] as string).trim())) })
  }
  if (hits.length < 2) return splitTextChapters(markdown, fallbackTitle)

  const slices: TextChapterSlice[] = []
  let offset = 0
  for (let i = 0; i < hits.length; i += 1) {
    const hit = hits[i] as { line: number; level: number; title: string }
    const next = hits[i + 1]?.line ?? lines.length
    // 章标题进正文：markdownToBlocks 会把它渲染成 heading，用户仍能看到
    const body = lines.slice(hit.line, next).join('\n').trim()
    if (body.length === 0) continue
    slices.push({ title: hit.title.length > 0 ? hit.title : `第 ${i + 1} 节`, text: body, offset })
    offset += body.length
  }
  return slices
}
