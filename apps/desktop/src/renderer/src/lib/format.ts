/**
 * 渲染层展示用格式化工具。
 *
 * 真正的格式化逻辑在 `shared/i18n/format.ts`（locale 敏感、可被主进程复用、
 * 可被 `verify:i18n` 断言）；这里只是一层**面向渲染层调用点的门面**：
 * 保持原有函数名不变，调用点不用改，同时自动跟随界面语言。
 */

import {
  formatBytes as intlBytes,
  formatDate as intlDate,
  formatPermille as intlPermille,
  formatRelativeTime as intlRelative,
  t,
} from '../../../shared/i18n'

export { formatNumber, formatTime } from '../../../shared/i18n'

/** 体积：1024 进制，`4.7 GB`；数字走 Intl，千分位随语言。 */
export function formatBytes(bytes: number): string {
  return intlBytes(bytes)
}

/** 日期：短格式，随语言（`2026/11/30` / `11/30/2026`）。缺时间戳显示破折号。 */
export function formatDate(timestamp?: number): string {
  if (!timestamp || !Number.isFinite(timestamp)) return '—'
  return intlDate(timestamp)
}

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前；超过 10 天落到日期 + 时分。 */
export function formatRelative(timestamp?: number): string {
  return intlRelative(timestamp)
}

/** 千分比 → 阅读进度文案（未读 / 已读完 / xx.x%）。 */
export function formatPermille(permille: number): string {
  return intlPermille(permille)
}

/** 秒数 → 「不到 1 分钟 / N 分钟 / N 小时 / N 小时 M 分」。 */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return t('stats.duration.under-minute')
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return t('stats.duration.minutes', { minutes })
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0
    ? t('stats.duration.hours', { hours })
    : t('stats.duration.hours-minutes', { hours, minutes: rest })
}

/** 书名首字，用于无封面时的占位块。空书名回退到「书」的本地写法。 */
export function coverInitial(title: string): string {
  const trimmed = title.trim()
  const fallback = t('format.book-initial')
  if (!trimmed) return fallback
  return Array.from(trimmed)[0] ?? fallback
}

const COVER_PALETTE: ReadonlyArray<readonly [string, string]> = [
  ['#c7d2fe', '#8b9cf7'],
  ['#fde68a', '#f5b96a'],
  ['#bbf7d0', '#6ecf9a'],
  ['#fecdd3', '#f1919f'],
  ['#ddd6fe', '#a78bfa'],
  ['#bfdbfe', '#7aa8f2'],
  ['#e9e6df', '#c9c2b4']
]

/** 根据书名稳定地挑一组柔和渐变，避免每次渲染颜色跳变。 */
export function coverGradient(title: string): { from: string; to: string } {
  let hash = 0
  for (const char of title) {
    hash = (hash * 31 + char.codePointAt(0)!) % 100000
  }
  const pair = COVER_PALETTE[hash % COVER_PALETTE.length] ?? COVER_PALETTE[0]!
  return { from: pair[0], to: pair[1] }
}

/** 书的类型标签：漫画 / 小说 / 不支持。 */
export function formatKind(kind: 'comic' | 'novel' | 'unsupported'): string {
  if (kind === 'comic') return t('format.kind-comic')
  if (kind === 'novel') return t('format.kind-novel')
  return t('format.kind-unsupported')
}

/** 容器格式标签。`PDF` / `EPUB` 这类专有名词在四语里保持原样。 */
export function formatFormat(format: string): string {
  switch (format) {
    case 'zip':
      return t('format.zip')
    case 'cbz':
      return t('format.cbz')
    case 'cbt':
      return t('format.cbt')
    case 'tar':
      return t('format.tar')
    case 'pptx':
      return t('format.pptx')
    case 'ppt':
      return t('format.ppt')
    case 'rtf':
      return t('format.rtf')
    case 'mhtml':
      return t('format.mhtml')
    case 'umd':
      return t('format.umd')
    case 'chm':
      return t('format.chm')
    case 'djvu':
      return t('format.djvu')
    case 'folder':
      return t('format.folder-images')
    case 'pdf':
      return 'PDF'
    case 'epub':
      return 'EPUB'
    case 'mobi':
      return 'MOBI'
    case 'azw3':
      return 'AZW3'
    case 'txt':
      return 'TXT'
    case 'image':
      return t('format.single-image')
    default:
      return t('format.unknown-format')
  }
}

/** 中间省略：`很长的书名…结尾`。用于一行放不下时保留首尾信息。 */
export function truncateMiddle(text: string, max = 48): string {
  if (text.length <= max) return text
  const head = Math.ceil((max - 1) / 2)
  const tail = Math.floor((max - 1) / 2)
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`
}
