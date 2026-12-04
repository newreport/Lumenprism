/**
 * B9 书库个人元信息的纯函数：评分 / 书评 / 阅读状态 / 全文检索片段。
 *
 * 放在 core 而不是各处 if：
 *  - 渲染层（星级控件）、主进程（落库清洗）、同步（远端载荷）都要同一套夹紧规则；
 *  - 这些规则一旦分叉，表现是「界面显示 4 星，落库变成 5 星」这种不会报错的不一致。
 */

import type { ReadingStatus } from '../types'

export const RATING_MIN = 1
export const RATING_MAX = 5
export const REVIEW_MAX_LENGTH = 2000
/** 检索片段前后各保留的字符数 */
export const SEARCH_SNIPPET_RADIUS = 32

export const READING_STATUSES: readonly ReadingStatus[] = [
  'unread',
  'reading',
  'finished',
  'paused'
]

/** 1–5 的整数；null / 0 / 非数字 = 没有评分。 */
export function normalizeRating(value: unknown): number | null {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) return null
  const rounded = Math.round(numeric)
  if (rounded < RATING_MIN || rounded > RATING_MAX) return null
  return rounded
}

/** 书评：去首尾空白、合并超长空白，空串归一为 null。 */
export function normalizeReview(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim()
  if (text.length === 0) return null
  return text.slice(0, REVIEW_MAX_LENGTH)
}

export function normalizeReadingStatus(value: unknown): ReadingStatus | null {
  return typeof value === 'string' && (READING_STATUSES as readonly string[]).includes(value)
    ? (value as ReadingStatus)
    : null
}

/**
 * 从阅读进度推断「未手填状态」时该显示什么。
 *
 * 只推断两个状态：还没读 = unread，有进度但未标记 = reading。
 * 刻意不猜 finished —— 99% 不等于读完，用户读到最后一页也可能还有后记。
 */
export function inferredReadingStatus(book: {
  readingStatus?: ReadingStatus
  progress?: { permille: number; pageIndex: number } | null
}): ReadingStatus {
  if (book.readingStatus !== undefined) return book.readingStatus
  const progress = book.progress
  if (progress === null || progress === undefined) return 'unread'
  return progress.permille > 0 || progress.pageIndex > 0 ? 'reading' : 'unread'
}

/**
 * 全文检索片段：把命中词周围压成一行，并返回命中在片段内的相对位置。
 *
 * 命中位置由调用方给（原文里的 offset）。片段内保留命中词本身，
 * UI 才能用 `<mark>` 标出来；不要把命中词从片段里删掉再拼。
 */
export function searchSnippet(
  text: string,
  offset: number,
  length: number,
  radius = SEARCH_SNIPPET_RADIUS
): { snippet: string; highlightStart: number; highlightEnd: number } {
  const safeOffset = Math.max(0, Math.min(text.length, Math.trunc(offset)))
  const safeLength = Math.max(0, Math.min(text.length - safeOffset, Math.trunc(length)))
  const start = Math.max(0, safeOffset - radius)
  const end = Math.min(text.length, safeOffset + safeLength + radius)
  const raw = text.slice(start, end).replace(/\s+/g, ' ')
  // 压平空白后，命中词在片段里的位置不能再用原 offset 直接减 —— 前面的空白被折叠了。
  // 用「命中词原文」在片段里找第一次出现，找不到才退回比例位置。
  const needle = text.slice(safeOffset, safeOffset + safeLength)
  const compactNeedle = needle.replace(/\s+/g, ' ').trim()
  const hit = compactNeedle.length === 0 ? -1 : raw.indexOf(compactNeedle)
  const fallback = Math.max(0, Math.min(raw.length, safeOffset - start))
  const highlightStart = hit >= 0 ? hit : fallback
  return {
    snippet: raw,
    highlightStart,
    highlightEnd: Math.min(raw.length, highlightStart + Math.max(0, compactNeedle.length))
  }
}
