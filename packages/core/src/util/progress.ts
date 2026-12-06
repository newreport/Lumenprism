/**
 * 阅读进度换算。跨设备唯一标尺是 0..1000 的 permille，
 * 页码一律 0-based（与 PageSource / ViewerKernel 保持一致）。
 */

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  const rounded = Math.round(value)
  if (rounded < min) return min
  if (rounded > max) return max
  return rounded
}

/**
 * 页码 → 千分比。第 1 页（index 0）为 0，最后一页为 1000。
 * pageCount <= 1 时只有一页：读到第 0 页视为 0，越界视为 1000。
 */
export function permilleFromPage(pageIndex: number, pageCount: number): number {
  const count = Number.isFinite(pageCount) ? Math.trunc(pageCount) : 0
  if (count <= 1) {
    if (count <= 0) return 0
    return pageIndex > 0 ? 1000 : 0
  }
  const index = clampInt(pageIndex, 0, count - 1)
  return clampInt((index / (count - 1)) * 1000, 0, 1000)
}

/** 千分比 → 页码，permilleFromPage 的逆运算，结果始终落在合法页码内。 */
export function pageFromPermille(permille: number, pageCount: number): number {
  const count = Number.isFinite(pageCount) ? Math.trunc(pageCount) : 0
  if (count <= 0) return 0
  const ratio = clampInt(permille, 0, 1000) / 1000
  return clampInt(ratio * (count - 1), 0, count - 1)
}

/** UI 文案：0 → 未读，1000 → 已读完，其余保留一位小数（整数值不带 .0）。 */
export function formatPermille(permille: number): string {
  const value = clampInt(permille, 0, 1000)
  if (value <= 0) return '未读'
  if (value >= 1000) return '已读完'
  const percent = value / 10
  return Number.isInteger(percent) ? `${percent.toFixed(0)}%` : `${percent.toFixed(1)}%`
}
