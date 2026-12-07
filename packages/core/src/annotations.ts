/**
 * 标注锚点与导出（纯函数）。
 *
 * 小说标注不存 DOM Range —— Range 只在当前窗口有效，换设备 / 重排后立刻失效。
 * 这里用「章节 id + 章节内扁平字符偏移」做稳定锚点：
 *   chapterText = blocks.map(text).join('\n')
 * 段落之间的 `\n` 也计入偏移，渲染时用同一函数把偏移切回段落。
 * PDF / 漫画用 pageIndex + 归一化矩形（rects），矩形只负责画，字符偏移负责语义。
 */

import type { NovelBlock } from './novel/types'

export const ANNOTATION_KINDS = ['highlight', 'underline', 'note', 'page-note'] as const
export type AnnotationKind = (typeof ANNOTATION_KINDS)[number]

export const ANNOTATION_COLORS = ['yellow', 'green', 'blue', 'pink', 'purple'] as const
export type AnnotationColor = (typeof ANNOTATION_COLORS)[number]

export const ANNOTATION_EXPORT_FORMATS = ['markdown', 'json', 'csv', 'html', 'pdf'] as const
export type AnnotationExportFormat = (typeof ANNOTATION_EXPORT_FORMATS)[number]

/** PDF / 漫画页上的归一化矩形（相对页面宽高，0..1）。 */
export interface AnnotationRect {
  pageIndex: number
  x: number
  y: number
  width: number
  height: number
}

export interface Annotation {
  id: string
  bookId: string
  /** 同步用的稳定书键；书被移除后仍能定位到「哪本书」 */
  bookSyncKey: string
  kind: AnnotationKind
  color: AnnotationColor
  pageIndex: number | null
  chapterId: string | null
  chapterIndex: number | null
  chapterTitle: string
  startOffset: number | null
  endOffset: number | null
  quote: string
  note: string
  rects: AnnotationRect[]
  createdAt: number
  updatedAt: number
  deletedAt: number | null
  deviceId: string
}

/** 创建标注时的入参；id / 时间戳 / deviceId 由持久层补。 */
export interface AnnotationDraft {
  bookId: string
  kind: AnnotationKind
  color: AnnotationColor
  pageIndex?: number | null
  chapterId?: string | null
  chapterIndex?: number | null
  chapterTitle?: string
  startOffset?: number | null
  endOffset?: number | null
  quote?: string
  note?: string
  rects?: AnnotationRect[]
}

export interface AnnotationPatch {
  color?: AnnotationColor
  note?: string
  kind?: AnnotationKind
}

/** 导出时带上书名，单书导出可以省略。 */
export interface AnnotationExportEntry {
  annotation: Annotation
  bookTitle: string
}

/** 段落偏移表：start/end 为章节扁平文本中的半开区间。 */
export interface BlockSpan {
  index: number
  start: number
  end: number
}

export function isAnnotationKind(value: unknown): value is AnnotationKind {
  return typeof value === 'string' && (ANNOTATION_KINDS as readonly string[]).includes(value)
}

export function isAnnotationColor(value: unknown): value is AnnotationColor {
  return typeof value === 'string' && (ANNOTATION_COLORS as readonly string[]).includes(value)
}

export function isAnnotationExportFormat(value: unknown): value is AnnotationExportFormat {
  return typeof value === 'string' && (ANNOTATION_EXPORT_FORMATS as readonly string[]).includes(value)
}

/** 章节扁平文本：与 DB 里的 start_offset/end_offset 同一口径。 */
export function novelChapterText(blocks: readonly NovelBlock[]): string {
  return blocks.map((block) => block.text).join('\n')
}

export function novelBlockSpans(blocks: readonly NovelBlock[]): BlockSpan[] {
  const spans: BlockSpan[] = []
  let offset = 0
  for (let index = 0; index < blocks.length; index += 1) {
    const text = blocks[index]?.text ?? ''
    spans.push({ index, start: offset, end: offset + text.length })
    offset += text.length + 1
  }
  return spans
}

/** 扁平偏移 → 段落 + 段内偏移；落在段间 `\n` 时归到下一段段首。 */
export function locateNovelOffset(
  blocks: readonly NovelBlock[],
  offset: number
): { blockIndex: number; localOffset: number } | null {
  if (!Number.isFinite(offset) || offset < 0) return null
  const spans = novelBlockSpans(blocks)
  if (spans.length === 0) return null
  for (let index = 0; index < spans.length; index += 1) {
    const span = spans[index]!
    if (offset < span.end) {
      return { blockIndex: span.index, localOffset: Math.max(0, offset - span.start) }
    }
    if (offset === span.end && index < spans.length - 1) {
      return { blockIndex: spans[index + 1]!.index, localOffset: 0 }
    }
  }
  const last = spans[spans.length - 1]!
  return { blockIndex: last.index, localOffset: last.end - last.start }
}

/**
 * 把标注范围按段落切开。返回每个段落的本地区间；跨段标注会在每段各出一段。
 * `null` 表示该段与标注不相交。
 */
export function annotationLocalRanges(
  blocks: readonly NovelBlock[],
  startOffset: number,
  endOffset: number
): Array<{ blockIndex: number; start: number; end: number }> {
  if (endOffset <= startOffset) return []
  const spans = novelBlockSpans(blocks)
  const out: Array<{ blockIndex: number; start: number; end: number }> = []
  for (const span of spans) {
    const textLength = span.end - span.start
    if (textLength <= 0) continue
    const localStart = Math.max(0, startOffset - span.start)
    const localEnd = Math.min(textLength, endOffset - span.start)
    if (localEnd > localStart) out.push({ blockIndex: span.index, start: localStart, end: localEnd })
  }
  return out
}

export interface TextSlice {
  text: string
  /** 覆盖这一段的标注 id；空数组就是普通文本 */
  annotationIds: string[]
}

/**
 * 按标注边界切一段文字，供渲染层插 `<mark>`。
 * 同一段被多条标注覆盖时，颜色取最后一条（列表已按更新时间升序）。
 */
export function sliceTextByAnnotations(
  text: string,
  blockStart: number,
  annotations: readonly Annotation[]
): TextSlice[] {
  if (text.length === 0) return []
  const relevant = annotations.filter((item) => {
    if (item.deletedAt !== null) return false
    if (item.chapterId === null && item.chapterIndex === null) return false
    if (item.startOffset === null || item.endOffset === null) return false
    return item.startOffset < blockStart + text.length && item.endOffset > blockStart
  })
  if (relevant.length === 0) return [{ text, annotationIds: [] }]

  const boundaries = new Set<number>([0, text.length])
  for (const item of relevant) {
    boundaries.add(Math.max(0, (item.startOffset ?? 0) - blockStart))
    boundaries.add(Math.min(text.length, (item.endOffset ?? 0) - blockStart))
  }
  const points = [...boundaries].sort((left, right) => left - right)
  const out: TextSlice[] = []
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index]!
    const end = points[index + 1]!
    if (end <= start) continue
    const ids = relevant
      .filter(
        (item) =>
          (item.startOffset ?? 0) <= blockStart + start &&
          (item.endOffset ?? 0) >= blockStart + end
      )
      .map((item) => item.id)
    out.push({ text: text.slice(start, end), annotationIds: ids })
  }
  return out
}

/** 阅读顺序：章节/页 → 起点 → 创建时间。 */
export function sortAnnotations(annotations: readonly Annotation[]): Annotation[] {
  return [...annotations].sort((left, right) => {
    const leftPage = left.pageIndex ?? Number.MAX_SAFE_INTEGER
    const rightPage = right.pageIndex ?? Number.MAX_SAFE_INTEGER
    if (leftPage !== rightPage) return leftPage - rightPage
    const leftChapter = left.chapterIndex ?? Number.MAX_SAFE_INTEGER
    const rightChapter = right.chapterIndex ?? Number.MAX_SAFE_INTEGER
    if (leftChapter !== rightChapter) return leftChapter - rightChapter
    const leftStart = left.startOffset ?? Number.MAX_SAFE_INTEGER
    const rightStart = right.startOffset ?? Number.MAX_SAFE_INTEGER
    if (leftStart !== rightStart) return leftStart - rightStart
    return left.createdAt - right.createdAt
  })
}

/** 同一锚点上重叠的同类标注只留最新一条，避免渲染出三层同色底。 */
export function mergeOverlappingAnnotations(annotations: readonly Annotation[]): Annotation[] {
  // 先按更新时间倒序：同一锚点重叠时保留最新一条，而不是先遍历到的那条。
  const byNewest = [...annotations].sort((left, right) => {
    if (left.updatedAt !== right.updatedAt) return right.updatedAt - left.updatedAt
    return left.id.localeCompare(right.id)
  })
  const kept: Annotation[] = []
  /**
   * 按 (书, 章, 类型, 页) 分桶后再找重叠。
   *
   * 原来对每条都 `kept.find(...)` 全表扫，几千条标注是平方级；而且判重只看
   * chapterId/kind，**没看 bookId 和 pageIndex** —— 两本书里章节 id 恰好相同的
   * 标注会被当成「重叠」，其中一条被静默丢弃。桶键收全了这两个维度，顺带把
   * 比较范围缩到同页同章。
   */
  const buckets = new Map<string, Annotation[]>()
  for (const item of byNewest) {
    if (item.deletedAt !== null) continue
    if (item.startOffset === null || item.endOffset === null) {
      kept.push(item)
      continue
    }
    const bucketKey = [
      item.bookId,
      item.chapterId,
      item.chapterIndex ?? '',
      item.kind,
      item.pageIndex ?? ''
    ].join('\u0001')
    const bucket = buckets.get(bucketKey)
    const duplicate = bucket?.find(
      (other) =>
        other.chapterId === item.chapterId &&
        other.chapterIndex === item.chapterIndex &&
        other.kind === item.kind &&
        other.bookId === item.bookId &&
        other.pageIndex === item.pageIndex &&
        other.startOffset !== null &&
        other.endOffset !== null &&
        other.startOffset < item.endOffset! &&
        other.endOffset > item.startOffset!
    )
    if (duplicate === undefined) {
      kept.push(item)
      if (bucket === undefined) buckets.set(bucketKey, [item])
      else bucket.push(item)
    }
  }
  return sortAnnotations(kept)
}

export function annotationMatchesText(annotation: Annotation, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (needle.length === 0) return true
  return (
    annotation.quote.toLowerCase().includes(needle) ||
    annotation.note.toLowerCase().includes(needle) ||
    annotation.chapterTitle.toLowerCase().includes(needle)
  )
}

/** 时间 + deviceId 的确定性 LWW；与 sync/merge 的规则一致。 */
export function isAnnotationNewer(left: Annotation, right: Annotation): boolean {
  if (left.updatedAt !== right.updatedAt) return left.updatedAt > right.updatedAt
  return left.deviceId > right.deviceId
}

function csvCell(value: string): string {
  // 电子表格公式注入：= + - @ 开头的单元格会被 Excel / Numbers 当公式执行
  const guarded = /^[=+\-@]/.test(value) ? `'${value}` : value
  if (/[",\n\r]/.test(guarded)) return `"${guarded.replace(/"/g, '""')}"`
  return guarded
}

/** Markdown 文字字段：标题里的 # * _ [ ] 会被当成语法，导出后书名就「消失」了 */
function mdEscape(value: string): string {
  return value.replace(/[#*_[\]`]/g, (match) => `\\${match}`)
}

function locationOf(annotation: Annotation): string {
  if (annotation.pageIndex !== null) return `第 ${annotation.pageIndex + 1} 页`
  if (annotation.chapterTitle.length > 0) return annotation.chapterTitle
  if (annotation.chapterIndex !== null) return `第 ${annotation.chapterIndex + 1} 章`
  return ''
}

function isoTime(value: number): string {
  return new Date(value).toISOString()
}

function htmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * 导出标注。Markdown 按书分组，JSON 保留完整锚点，CSV 给表格工具。
 * 不包含书名以外的书籍内容，导出文件可以安全地单独分享。
 */
export function exportAnnotations(
  entries: readonly AnnotationExportEntry[],
  format: AnnotationExportFormat,
  options: { title?: string } = {}
): string {
  const visible = entries.filter((entry) => entry.annotation.deletedAt === null)
  if (format === 'json') {
    return JSON.stringify(
      {
        exportedAt: Date.now(),
        count: visible.length,
        annotations: visible.map((entry) => ({
          ...entry.annotation,
          bookTitle: entry.bookTitle
        }))
      },
      null,
      2
    )
  }
  if (format === 'csv') {
    const header = 'book,location,kind,color,quote,note,createdAt'
    const rows = visible.map((entry) =>
      [
        entry.bookTitle,
        locationOf(entry.annotation),
        entry.annotation.kind,
        entry.annotation.color,
        entry.annotation.quote,
        entry.annotation.note,
        isoTime(entry.annotation.createdAt)
      ]
        .map(csvCell)
        .join(',')
    )
    return [header, ...rows].join('\n')
  }
  if (format === 'pdf') {
    throw new Error('PDF 标注导出由主进程排版生成')
  }
  if (format === 'html') {
    const title = options.title ?? 'Lumenprism 标注'
    const groups = new Map<string, AnnotationExportEntry[]>()
    for (const entry of visible) {
      const list = groups.get(entry.bookTitle) ?? []
      list.push(entry)
      groups.set(entry.bookTitle, list)
    }
    const sections: string[] = []
    for (const [bookTitle, list] of groups) {
      const items = sortAnnotations(list.map((item) => item.annotation))
        .map((annotation) => {
          const location = locationOf(annotation)
          const quote =
            annotation.quote.length > 0
              ? `<blockquote>${htmlEscape(annotation.quote).replace(/\n/g, '<br>')}</blockquote>`
              : ''
          const note =
            annotation.note.length > 0
              ? `<p class="note">${htmlEscape(annotation.note).replace(/\n/g, '<br>')}</p>`
              : ''
          return `<article class="annotation">
  <h3>${htmlEscape(location.length > 0 ? location : '未定位')}</h3>
  ${quote}
  ${note}
  <p class="meta">${htmlEscape(annotation.kind)} / ${htmlEscape(annotation.color)} · ${htmlEscape(isoTime(annotation.createdAt))}</p>
</article>`
        })
        .join('\n')
      sections.push(`<section><h2>${htmlEscape(bookTitle)}</h2>\n${items}</section>`)
    }
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${htmlEscape(title)}</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0 auto; max-width: 820px; padding: 32px 20px 64px; font: 16px/1.75 -apple-system, "Segoe UI", "Noto Sans SC", sans-serif; }
h1 { font-size: 28px; margin: 0 0 8px; }
h2 { margin: 36px 0 12px; padding-bottom: 6px; border-bottom: 1px solid color-mix(in srgb, currentColor 18%, transparent); }
h3 { font-size: 15px; margin: 20px 0 6px; opacity: .72; font-weight: 600; }
blockquote { margin: 0 0 10px; padding: 8px 14px; border-left: 3px solid #d4a017; background: color-mix(in srgb, #d4a017 9%, transparent); }
.note { margin: 0 0 8px; }
.meta { margin: 0 0 18px; font-size: 12px; opacity: .55; }
.empty { opacity: .6; }
</style>
</head>
<body>
<h1>${htmlEscape(title)}</h1>
<p class="meta">导出 ${visible.length} 条标注 · ${htmlEscape(isoTime(Date.now()))}</p>
${sections.length === 0 ? '<p class="empty">还没有标注。</p>' : sections.join('\n')}
</body>
</html>
`
  }

  const title = options.title ?? 'Lumenprism 标注'
  const groups = new Map<string, AnnotationExportEntry[]>()
  for (const entry of visible) {
    const list = groups.get(entry.bookTitle) ?? []
    list.push(entry)
    groups.set(entry.bookTitle, list)
  }
  const lines: string[] = [`# ${mdEscape(title)}`, '']
  if (visible.length === 0) lines.push('_还没有标注。_', '')
  for (const [bookTitle, list] of groups) {
    lines.push(`## ${mdEscape(bookTitle)}`, '')
    for (const annotation of sortAnnotations(list.map((item) => item.annotation))) {
      const location = locationOf(annotation)
      lines.push(`### ${location.length > 0 ? mdEscape(location) : '未定位'}`, '')
      if (annotation.quote.length > 0) {
        lines.push(...annotation.quote.split('\n').map((line) => `> ${line}`), '')
      }
      if (annotation.note.length > 0) lines.push(annotation.note, '')
      lines.push(`- ${annotation.kind} / ${annotation.color}`, '')
    }
  }
  return lines.join('\n')
}
