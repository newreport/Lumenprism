import {
  AUTO_READ_MAX_INTERVAL_MS,
  AUTO_READ_MIN_INTERVAL_MS,
  msToSeconds
} from '@reader/core'
import type { Annotation, PageBookmark } from '@reader/core'
import { t } from '@/lib/i18n'

/** 左面板搜索命中项（页码 + 摘要）。 */
export interface ReaderNavHit {
  pageIndex: number
  snippet: string
}

/**
 * 漫画没有章节元数据，目录按 100 页一卷分组：这是**真实页范围**的派生，
 * 不伪造卷名；当前页所在卷默认展开并标成 accent。
 */
export function buildComicVolumes(pageCount: number): Array<{ start: number; end: number }> {
  const size = 100
  const total = Math.max(0, pageCount)
  const groups: Array<{ start: number; end: number }> = []
  for (let start = 0; start < total; start += size) {
    groups.push({ start, end: Math.min(total, start + size) - 1 })
  }
  return groups
}

/** 左面板搜索：在页批注与页书签里按查询词过滤，按页码升序。 */
export function buildNavHits(
  leftQuery: string,
  pageNotes: Annotation[],
  bookmarks: PageBookmark[]
): ReaderNavHit[] {
  const q = leftQuery.trim()
  if (q.length === 0) return []
  const lower = q.toLowerCase()
  const hits: ReaderNavHit[] = []
  for (const note of pageNotes) {
    const text = (note.note ?? note.quote ?? '').trim()
    if (note.pageIndex !== null && text.toLowerCase().includes(lower)) {
      hits.push({ pageIndex: note.pageIndex, snippet: text })
    }
  }
  for (const mark of bookmarks) {
    const text = mark.title.trim()
    if (text.toLowerCase().includes(lower) || String(mark.pageIndex + 1).includes(q)) {
      hits.push({
        pageIndex: mark.pageIndex,
        snippet: text.length > 0 ? text : t('pdf.bookmark.page', { pageIndex: mark.pageIndex + 1 })
      })
    }
  }
  return hits.sort((a, b) => a.pageIndex - b.pageIndex)
}

/** 漫画双页中缝 / 上下页间距统一夹紧到 -40–40 的整数档位。 */
export function clampComicGap(value: number): number {
  return Math.min(40, Math.max(-40, Math.round(value)))
}

/** 自动阅读间隔步进：以秒为单位调整，保留一位小数，夹紧到允许区间后回毫秒。 */
export function nextAutoReadIntervalMs(currentMs: number, deltaSeconds: number): number {
  const currentSeconds = msToSeconds(currentMs)
  const nextSeconds = Math.min(
    AUTO_READ_MAX_INTERVAL_MS / 1000,
    Math.max(
      AUTO_READ_MIN_INTERVAL_MS / 1000,
      Math.round((currentSeconds + deltaSeconds) * 10) / 10
    )
  )
  return nextSeconds * 1000
}
