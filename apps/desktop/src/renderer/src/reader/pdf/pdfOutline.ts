/**
 * 把 pdf.js 的原始目录解析成 core 的 `OutlineNode` 树。
 *
 * pdf.js 的 `getOutline()` 只给目标（`dest`），不给页码：目标可能是命名目标（字符串），
 * 也可能是显式数组（首元素是页引用）。这里统一解成 0 起的页索引，解不出来的留 null。
 */
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { OutlineNode } from '@reader/core'

interface RawOutlineItem {
  title?: string
  dest?: string | Array<unknown> | null
  items?: RawOutlineItem[]
}

const OUTLINE_TITLE_MAX = 240

/** 目标数组的首元素在 4.x 是 `RefProxy`（`{ num, gen }`）；只认带数字 `num` 的对象。 */
function refOfDest(dest: Array<unknown> | null): { num: number; gen: number } | null {
  const first = dest?.[0]
  if (first === null || typeof first !== 'object') return null
  const candidate = first as { num?: unknown; gen?: unknown }
  if (typeof candidate.num !== 'number' || !Number.isInteger(candidate.num)) return null
  return { num: candidate.num, gen: typeof candidate.gen === 'number' ? candidate.gen : 0 }
}

async function pageIndexOf(doc: PDFDocumentProxy, dest: RawOutlineItem['dest']): Promise<number | null> {
  try {
    const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest
    const ref = refOfDest(Array.isArray(explicit) ? explicit : null)
    if (ref === null) return null
    const index = await doc.getPageIndex(ref)
    return Number.isInteger(index) && index >= 0 ? index : null
  } catch {
    // 损坏的命名目标 / 悬空页引用：这一项照样列出来，只是点了不跳
    return null
  }
}

async function resolveLevel(
  doc: PDFDocumentProxy,
  items: readonly RawOutlineItem[] | undefined,
  depth: number
): Promise<OutlineNode[]> {
  if (!Array.isArray(items) || depth > 32) return []
  const out: OutlineNode[] = []
  // 逐项顺序解析：pdf.js 的引用解析本身在 worker 里排队，并发发过去也快不了
  for (const item of items) {
    if (item === null || typeof item !== 'object') continue
    out.push({
      title: (typeof item.title === 'string' ? item.title : '').slice(0, OUTLINE_TITLE_MAX),
      pageIndex: await pageIndexOf(doc, item.dest),
      children: await resolveLevel(doc, item.items, depth + 1)
    })
  }
  return out
}

export async function resolvePdfOutline(doc: PDFDocumentProxy): Promise<OutlineNode[]> {
  let raw: RawOutlineItem[] | null = null
  try {
    raw = (await doc.getOutline()) as RawOutlineItem[] | null
  } catch {
    return []
  }
  return resolveLevel(doc, raw ?? undefined, 0)
}

/** 页标签（「i / ii / 1…」这种印刷页码）；没有就返回 null，UI 回落到索引 + 1。 */
export async function resolvePdfLabels(doc: PDFDocumentProxy): Promise<string[] | null> {
  try {
    const labels = await doc.getPageLabels()
    return Array.isArray(labels) && labels.length > 0 ? labels.map((l) => (typeof l === 'string' ? l : '')) : null
  } catch {
    return null
  }
}
