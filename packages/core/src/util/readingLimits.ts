/**
 * 阅读器数值区间的**唯一来源**。
 *
 * 为什么放在 core 而不是各端各写一份：
 *  - 主进程 `settingsStore` 要用它做白名单清洗（越界夹紧）；
 *  - 渲染层控件要用它做 clamp 与按钮禁用；
 *  - 校验脚本要能用同一组数字断言。
 *
 * 一旦两处各写一份，就会出现「UI 允许 200%、存盘只保留到 150%」这类
 * **用户看不见的死区**：手改 settings.json 写一个 UI 达不到的值，
 * 界面上显示和实际存的不一致，而这种 bug 不会报错、只能靠肉眼发现。
 *
 * 区间口径（PRD 裁决，不要自行改回去）：
 *  - 漫画缩放 **0.6–2.0**（REQ-10.6 明文「保持 60%–200%」；
 *    REQ-10.9 的 50%–300% 是 P2 可选项，押后到 v6.1，届时**两处一起改**）；
 *  - 小说字号 **12–40px**（REQ-07.3）。
 */

/** 漫画缩放下限（倍率） */
export const READER_ZOOM_MIN = 0.6

/** 漫画缩放上限（倍率） */
export const READER_ZOOM_MAX = 2

/** 小说字号下限（px） */
export const NOVEL_FONT_MIN = 12

/** 小说字号上限（px） */
export const NOVEL_FONT_MAX = 40

/** 小说字号默认值（px），与 v5 一致 */
export const NOVEL_FONT_DEFAULT = 19

/**
 * 小说字号的四档预设（REQ-07.2）。
 *
 * 只是快捷入口，**不是合法值域** —— 用户可以在 12–40 之间自由输入。
 * v5 时代这里被当成值域用过（`includes` 守卫），导致输入 28 被判非法，已修。
 */
export const NOVEL_FONT_PRESETS = [17, 19, 21, 23] as const

/**
 * 倍率 → 整数百分比（UI 内部与外露的唯一表示）。
 *
 * @param scale 倍率，如 `1.37`
 * @returns 60–200 的整数百分比
 */
export function zoomPercentOf(scale: number): number {
  return clampZoomPercent(scale * 100)
}

/**
 * 整数百分比 → 倍率（传给阅读内核用）。
 *
 * @param percent 60–200 的整数百分比
 * @returns 倍率，如 `1.37`
 */
export function zoomScaleOf(percent: number): number {
  return clampZoomPercent(percent) / 100
}

/**
 * 夹紧并取整成合法百分比。
 *
 * `Math.round` 是必须的：调用方会传 `percent + 0.4` 这种拖动中间值。
 *
 * @param percent 任意数值
 * @returns 60–200 的整数；非有限值退回 100
 */
export function clampZoomPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 100
  const rounded = Math.round(percent)
  return Math.min(READER_ZOOM_MAX * 100, Math.max(READER_ZOOM_MIN * 100, rounded))
}

/**
 * 夹紧并取整成合法字号。
 *
 * @param size 任意数值（px）
 * @returns 12–40 的整数；非有限值退回默认字号
 */
export function clampNovelFontSize(size: number): number {
  if (!Number.isFinite(size)) return NOVEL_FONT_DEFAULT
  const rounded = Math.round(size)
  return Math.min(NOVEL_FONT_MAX, Math.max(NOVEL_FONT_MIN, rounded))
}
