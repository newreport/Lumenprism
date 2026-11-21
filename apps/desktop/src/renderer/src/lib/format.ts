/** 渲染层展示用格式化工具，纯函数、无副作用。 */

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = value >= 100 || unit === 0 ? 0 : value >= 10 ? 1 : 1
  return `${value.toFixed(digits)} ${units[unit] ?? 'B'}`
}

export function formatDate(timestamp?: number): string {
  if (!timestamp || !Number.isFinite(timestamp)) return '—'
  const date = new Date(timestamp)
  const y = date.getFullYear()
  const m = `${date.getMonth() + 1}`.padStart(2, '0')
  const d = `${date.getDate()}`.padStart(2, '0')
  return `${y}/${m}/${d}`
}

export function formatRelative(timestamp?: number): string {
  if (!timestamp || !Number.isFinite(timestamp)) return '从未'
  const diff = Date.now() - timestamp
  if (diff < 60_000) return '刚刚'
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} 天前`
  return formatDate(timestamp)
}

/** 千分比 → 人类文案，与 core 的 formatPermille 同义，UI 侧独立一份避免循环依赖。 */
export function formatPermille(permille: number): string {
  const value = Math.min(1000, Math.max(0, Math.round(permille)))
  if (value <= 0) return '未读'
  if (value >= 1000) return '已读完'
  const percent = value / 10
  return Number.isInteger(percent) ? `${percent.toFixed(0)}%` : `${percent.toFixed(1)}%`
}

/** 书名首字，用于无封面时的占位块。 */
export function coverInitial(title: string): string {
  const trimmed = title.trim()
  if (!trimmed) return '书'
  return Array.from(trimmed)[0] ?? '书'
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

export function formatKind(kind: 'comic' | 'novel' | 'unsupported'): string {
  if (kind === 'comic') return '漫画'
  if (kind === 'novel') return '小说'
  return '不支持'
}

export function formatFormat(format: string): string {
  switch (format) {
    case 'zip':
      return 'ZIP 压缩包'
    case 'cbz':
      return 'CBZ 压缩包'
    case 'folder':
      return '图片文件夹'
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
      return '单张图片'
    default:
      return '未知格式'
  }
}

export function truncateMiddle(text: string, max = 48): string {
  if (text.length <= max) return text
  const head = Math.ceil((max - 1) / 2)
  const tail = Math.floor((max - 1) / 2)
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`
}
