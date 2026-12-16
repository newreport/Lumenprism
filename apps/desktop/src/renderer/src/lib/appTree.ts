/**
 * 布局档位 → **界面树**（第十八批：三棵独立界面树）。
 *
 * 三档宽度，三棵树：
 * - `expanded`（≥1200）→ `desktop`：左侧竖栏 + 二级树 + 桌面页面；
 * - `medium`（640–1199）→ `tablet`：左侧常驻导轨 + 平板独立屏；
 * - `compact`（≤639）→ `mobile`：底部 dock + 手机页面。
 *
 * `data-lp-tree` 只写在 `<html>` 上；壳层根节点使用 `data-lp-tree-root`，
 * 避免 CSS 把壳层根属性误当成全局树作用域。
 *
 * `data-lp-density`：compact 写 `compact`；medium 按横竖屏写
 * `portrait` / `landscape`；expanded 删除。
 */
import {
  BREAKPOINT_COMPACT_MAX,
  BREAKPOINT_MEDIUM_MAX,
  layoutTierFor,
  type LayoutTier
} from '../../../shared/responsive'

export type AppTree = 'desktop' | 'tablet' | 'mobile'

export function treeForTier(tier: LayoutTier): AppTree {
  if (tier === 'expanded') return 'desktop'
  if (tier === 'medium') return 'tablet'
  return 'mobile'
}

/** 把档位写进 `<html>`：`data-lp-tier` 保留，`data-lp-tree` 为三树之一。 */
export function applyTreeAttributes(tier: LayoutTier): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.lpTier = tier
  root.dataset.lpTree = treeForTier(tier)
  if (tier === 'expanded') {
    delete root.dataset.lpDensity
  } else if (tier === 'compact') {
    root.dataset.lpDensity = 'compact'
  } else {
    root.dataset.lpDensity =
      typeof window !== 'undefined' && window.innerWidth >= window.innerHeight
        ? 'landscape'
        : 'portrait'
  }
}

export function currentTier(): LayoutTier {
  if (typeof window === 'undefined') return 'expanded'
  return layoutTierFor(window.innerWidth)
}

/** 首帧之前调用：手机上一帧桌面布局都别出现。 */
export function applyBootTree(): void {
  applyTreeAttributes(currentTier())
}

export const TIER_MEDIA_QUERIES = [
  `(max-width: ${BREAKPOINT_COMPACT_MAX}px)`,
  `(min-width: ${BREAKPOINT_COMPACT_MAX + 1}px) and (max-width: ${BREAKPOINT_MEDIUM_MAX}px)`,
  `(min-width: ${BREAKPOINT_MEDIUM_MAX + 1}px)`
]
