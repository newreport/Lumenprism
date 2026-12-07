/**
 * PDF 工作流的纯函数：页码范围解析与体积结果。
 *
 * 打印 / 图片导出 / Markdown 导出都要把「当前页、全部、1-3,5」翻译成
 * 0 起的页索引。解析只在这里做一次，避免三处 UI 各写一套、边界不一致。
 */

export const PDF_WORKFLOW_MAX_PAGES = 5000

export interface PdfPageRangeResult {
  /** 0 起的页索引，升序去重 */
  pages: number[]
  error: string | null
}

/** 把用户输入的 1 起页码（`1-3,5` / `全部`）解析成 0 起索引。 */
export function parsePdfPageRange(input: string, pageCount: number): PdfPageRangeResult {
  // NaN 会穿过 Math.max/min（结果仍是 NaN），下面的范围校验全部失效，
  // 「全部」变成空数组、具体页码则静默解析成第 1 页 —— 导出是破坏性操作，
  // 页数不可信时必须直接报错，不能猜。
  if (!Number.isFinite(pageCount)) {
    return { pages: [], error: '页数未知，无法解析页码范围' }
  }
  const total = Math.max(0, Math.min(PDF_WORKFLOW_MAX_PAGES, Math.trunc(pageCount)))
  if (total === 0) return { pages: [], error: '文档没有可处理的页面' }
  const raw = String(input ?? '')
    .trim()
    .replace(/[，、；;]/g, ',')
    .replace(/\s+/g, '')
  if (raw.length === 0 || raw === '全部' || raw.toLowerCase() === 'all') {
    return { pages: Array.from({ length: total }, (_, index) => index), error: null }
  }

  const picked = new Set<number>()
  for (const token of raw.split(',')) {
    if (token.length === 0) continue
    const match = /^(\d+)(?:-(\d*))?$/.exec(token)
    if (match === null) return { pages: [], error: `页码范围写法无效：${token}` }
    const start = Number(match[1])
    const end = match[2] === undefined || match[2] === '' ? start : Number(match[2])
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
      return { pages: [], error: `页码超出范围：${token}` }
    }
    if (start < 1 || end < 1 || start > total || end > total) {
      return { pages: [], error: `页码必须在 1–${total} 之间：${token}` }
    }
    const from = Math.min(start, end)
    const to = Math.max(start, end)
    for (let page = from; page <= to; page += 1) {
      picked.add(page - 1)
      if (picked.size > PDF_WORKFLOW_MAX_PAGES) return { pages: [], error: '一次选择的页数超过上限' }
    }
  }
  if (picked.size === 0) return { pages: [], error: '请填写页码范围' }
  return { pages: [...picked].sort((left, right) => left - right), error: null }
}

/** 体积变化（正数表示变小）；用于压缩结果提示。 */
export function pdfSizeDelta(beforeBytes: number, afterBytes: number): {
  savedBytes: number
  savedPercent: number
} {
  const before = Number.isFinite(beforeBytes) && beforeBytes > 0 ? beforeBytes : 0
  const after = Number.isFinite(afterBytes) && afterBytes > 0 ? afterBytes : 0
  const savedBytes = before - after
  const savedPercent = before > 0 ? Math.round((savedBytes / before) * 1000) / 10 : 0
  return { savedBytes, savedPercent }
}

export interface PdfTextPageLike {
  /** 0 起页索引 */
  index: number
  text: string
}

/**
 * 去掉每页重复的页眉 / 页脚。
 *
 * 只检查每页第一行和最后一行：正文中间恰好重复的句子不该被删。
 * 扫描件常带书名 / 章节名页眉和页码页脚，页码每页不同不会命中；
 * 书名这类固定短行在多数页出现才删除。
 */
export function stripRepeatedPdfLines(pages: readonly PdfTextPageLike[]): PdfTextPageLike[] {
  if (pages.length < 2) return pages.map((page) => ({ ...page }))
  const counts = new Map<string, number>()
  const remember = (line: string): void => {
    const key = line.trim().replace(/\s+/g, ' ')
    if (key.length === 0 || key.length > 120) return
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  for (const page of pages) {
    const lines = page.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    if (lines.length === 0) continue
    remember(lines[0]!)
    if (lines.length > 1) remember(lines[lines.length - 1]!)
  }
  const threshold = Math.max(2, Math.ceil(pages.length * 0.6))
  const repeated = new Set([...counts.entries()].filter(([, count]) => count >= threshold).map(([line]) => line))
  if (repeated.size === 0) return pages.map((page) => ({ ...page }))
  return pages.map((page) => {
    const lines = page.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    const isRepeated = (line: string): boolean => repeated.has(line.replace(/\s+/g, ' '))
    if (lines.length > 0 && isRepeated(lines[0]!)) lines.shift()
    if (lines.length > 0 && isRepeated(lines[lines.length - 1]!)) lines.pop()
    return { index: page.index, text: lines.join('\n') }
  })
}

/** 生成 Markdown 导出稿；只做确定性拼装，不访问文件。 */
export function buildPdfMarkdown(
  title: string,
  pages: readonly PdfTextPageLike[],
  generatedAt = new Date()
): string {
  const safeTitle = title.trim().length > 0 ? title.trim() : 'PDF'
  const date = `${generatedAt.getFullYear()}-${String(generatedAt.getMonth() + 1).padStart(2, '0')}-${String(
    generatedAt.getDate()
  ).padStart(2, '0')}`
  const lines: string[] = [`# ${safeTitle}`, '', `> Lumenprism 导出 · ${pages.length} 页 · ${date}`, '']
  for (const page of pages) {
    lines.push(`## 第 ${page.index + 1} 页`, '')
    const text = page.text.trim()
    lines.push(text.length > 0 ? text : '（本页没有可抽取的文字）', '')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

