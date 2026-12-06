/**
 * locale 敏感的格式化（日期 / 相对时间 / 数字 / 体积）。
 *
 * 为什么单独一层、而不是散在组件里：
 *  - `toLocaleString('zh-CN')` 这种硬编码散落在 21 处时，切英文后日期还是中文格式，
 *    而且没人会想到去搜 `toLocaleString`；
 *  - 「体积单位换算」有产品口径（1024 进制、1 位小数、< 1 MB 显示 KB），
 *    口径写一次才能被 `verify:i18n` 断言。
 *
 * 所有函数都接受可选的 `locale`：默认跟随运行时当前语言，显式传入时用于
 * 导出报告 / 预览这类「不跟随界面语言」的场景。
 */

import type { Locale } from './types'
import { getLocale, tIn } from './runtime'

/** 体积单位：1024 进制，单位符号本身不翻译（B / KB / MB / GB / TB 是国际写法）。 */
const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

function safeFormat(
  format: () => string,
  fallback: () => string,
): string {
  try {
    return format()
  } catch {
    // Intl 在极端环境（无 ICU）下可能抛错：宁可退回简单格式，也不要让界面白屏
    return fallback()
  }
}

/** 数字：跟随语言的千分位与小数点。 */
export function formatNumber(
  value: number,
  options?: Intl.NumberFormatOptions,
  locale: Locale = getLocale(),
): string {
  if (!Number.isFinite(value)) return '—'
  return safeFormat(
    () => new Intl.NumberFormat(locale, options).format(value),
    () => String(value),
  )
}

/** 日期：`2026/11/30`（zh / ja）或 `11/30/2026`（en）。 */
export function formatDate(timestamp?: number, locale: Locale = getLocale()): string {
  if (!timestamp || !Number.isFinite(timestamp)) return tIn(locale, 'format.never')
  const date = new Date(timestamp)
  return safeFormat(
    () =>
      new Intl.DateTimeFormat(locale, {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(date),
    () => {
      const y = date.getFullYear()
      const m = `${date.getMonth() + 1}`.padStart(2, '0')
      const d = `${date.getDate()}`.padStart(2, '0')
      return `${y}/${m}/${d}`
    },
  )
}

/** 时分：`14:05`。用于运行日志这类「同一天内」的行。 */
export function formatTime(timestamp: number, locale: Locale = getLocale()): string {
  const date = new Date(timestamp)
  return safeFormat(
    () => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(date),
    () => date.toTimeString().slice(0, 8),
  )
}

/** 日期 + 时分（不带秒）：`2026/11/23 21:40`，时区跟随本机。 */
export function formatDateTime(timestamp: number, locale: Locale = getLocale()): string {
  const date = new Date(timestamp)
  return safeFormat(
    () =>
      new Intl.DateTimeFormat(locale, {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(date),
    () => {
      const y = date.getFullYear()
      const m = `${date.getMonth() + 1}`.padStart(2, '0')
      const d = `${date.getDate()}`.padStart(2, '0')
      const hh = `${date.getHours()}`.padStart(2, '0')
      const mm = `${date.getMinutes()}`.padStart(2, '0')
      return `${y}/${m}/${d} ${hh}:${mm}`
    },
  )
}

/**
 * 相对时间的「天」口径。
 *
 * 产品口径跨语言统一：10 天以内仍用「N 天前」，超过 10 天必须给出
 * 当时的日期 + 时分，避免续读 / 笔记 / 统计只看到「35 天前」这种粗粒度。
 * 阈值不写进词条，文案仍全部走 `format.*`。
 */
export const RELATIVE_TIME_DAY_LIMIT = 10

/**
 * 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前，超过 10 天落到日期 + 时分。
 *
 * 阈值与文案分开：阈值是产品口径（同一套跨语言），文案走词条。
 */
export function formatRelativeTime(timestamp?: number, locale: Locale = getLocale()): string {
  if (!timestamp || !Number.isFinite(timestamp)) return tIn(locale, 'format.never')
  const diff = Date.now() - timestamp
  if (diff < 60_000) return tIn(locale, 'format.just-now')
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 60) return tIn(locale, 'format.minutes-ago', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return tIn(locale, 'format.hours-ago', { count: hours })
  const days = Math.floor(hours / 24)
  if (days <= RELATIVE_TIME_DAY_LIMIT) return tIn(locale, 'format.days-ago', { count: days })
  return formatDateTime(timestamp, locale)
}

/**
 * 体积：1024 进制、有效位随量级收敛（<10 保留 1 位，>=100 取整），
 * 数字部分走 `Intl.NumberFormat`（英文 `4.7 GB` / 中文 `4.7 GB`，千分位随语言）。
 *
 * < 1 MB 仍然按 KB 报（PRD Q10 已拍板的展示口径）。
 */
export function formatBytes(bytes: number, locale: Locale = getLocale()): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return `0 ${BYTE_UNITS[0]}`
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = unit === 0 ? 0 : value >= 100 ? 0 : 1
  return `${formatNumber(value, { minimumFractionDigits: digits, maximumFractionDigits: digits }, locale)} ${BYTE_UNITS[unit] ?? 'B'}`
}

/** 千分比 → 阅读进度文案（未读 / 已读完 / xx.x%）。 */
export function formatPermille(permille: number, locale: Locale = getLocale()): string {
  const value = Math.min(1000, Math.max(0, Math.round(permille)))
  if (value <= 0) return tIn(locale, 'format.unread')
  if (value >= 1000) return tIn(locale, 'format.finished')
  const percent = value / 10
  return `${formatNumber(percent, { maximumFractionDigits: 1 }, locale)}%`
}
