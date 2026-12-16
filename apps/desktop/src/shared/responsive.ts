/**
 * 三档布局断点（桌面端 + 局域网浏览器端共用的唯一真值）。
 *
 * - `compact`  ≤ 639：手机竖屏、窄窗口
 * - `medium`   640–1199：平板竖屏/横屏、桌面窗口拖窄
 * - `expanded` ≥ 1200：现状桌面布局（逐像素不动）
 *
 * 为什么放在 shared：主进程（预置窗口尺寸 / 网页端注入）与渲染层都要读同一组数字，
 * 断点写两处早晚会漂。渲染层只允许通过 `lib/useLayoutTier` 读当前档位，
 * 不要在组件里散写 `window.innerWidth < 640`。
 *
 * 容器查询与档位的关系：档位来自视口（`<html data-lp-tier>`），局部网格再用
 * `@container` 按**可用宽度**细化（同一个 tablet 窗口，侧栏展开与否会让书库可用宽
 * 差 232px）。档位定「结构」，容器查询定「列数」。
 */

export const BREAKPOINT_COMPACT_MAX = 639
export const BREAKPOINT_MEDIUM_MAX = 1199

export type LayoutTier = 'compact' | 'medium' | 'expanded'

export const LAYOUT_TIERS: readonly LayoutTier[] = ['compact', 'medium', 'expanded']

/** 触控热区下限（CSS px）。视觉可以 32，热区必须 44。 */
export const TOUCH_TARGET_MIN = 44

/** 相邻可点目标的最小间距（防误触）。 */
export const TOUCH_GAP_MIN = 8

/** 长按替代右键 / 二次点击的阈值（ms），与 BookCard 的长按菜单共用同一个数。 */
export const LONG_PRESS_MS = 500

export function layoutTierFor(width: number): LayoutTier {
  if (width <= BREAKPOINT_COMPACT_MAX) return 'compact'
  if (width <= BREAKPOINT_MEDIUM_MAX) return 'medium'
  return 'expanded'
}

/** 只用于 CSS 与验收脚本的查询串；渲染层运行时判断走 useLayoutTier。 */
export const LAYOUT_TIER_QUERY = {
  compact: `(max-width: ${BREAKPOINT_COMPACT_MAX}px)`,
  medium: `(min-width: ${BREAKPOINT_COMPACT_MAX + 1}px) and (max-width: ${BREAKPOINT_MEDIUM_MAX}px)`,
  expanded: `(min-width: ${BREAKPOINT_MEDIUM_MAX + 1}px)`
} as const

/** 容器查询名（responsive.css 里 `container-name` 与组件里的 class 对应）。 */
export const CONTAINER_NAMES = {
  main: 'lp-main',
  shelf: 'lp-shelf',
  leaves: 'lp-leaves',
  reader: 'lp-reader'
} as const
