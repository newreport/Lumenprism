import { useEffect, useState } from 'react'
import { applyTreeAttributes, currentTier, treeForTier, type AppTree } from './appTree'
import { TIER_MEDIA_QUERIES } from './appTree'
import type { LayoutTier } from '../../../shared/responsive'

/**
 * 当前布局档位：**唯一**的运行时来源。
 *
 * 每次档位变化同时写根属性（`data-lp-tier` / `data-lp-tree` / `data-lp-density`），
 * 见 `lib/appTree.ts`。CSS 侧只应问当前树（desktop/tablet/mobile），
 * 不要在组件里散写 `innerWidth < 640`。
 *
 * 监听 `matchMedia` 的两条查询而不是 resize：跨档位才回调，拖窗口不会每像素重渲。
 * 首帧之前由 `applyBootTree()` 先写一次（main.tsx 里调用）。
 */
export function applyBootTier(): void {
  applyTreeAttributes(currentTier())
}

/** 订阅档位变化；`useLayoutTier()`、`useAppTree()` 与 CSS 属性同源。 */
export function useLayoutTier(): LayoutTier {
  const [tier, setTier] = useState(currentTier)

  useEffect(() => {
    const apply = (): void => {
      const next = currentTier()
      applyTreeAttributes(next)
      setTier(next)
    }
    apply()
    const queries = TIER_MEDIA_QUERIES.map((query) => window.matchMedia(query))
    for (const query of queries) query.addEventListener('change', apply)
    // 平板横竖屏切换不改变 width 档位，但 data-lp-density 要在 portrait/landscape 间更新。
    window.addEventListener('orientationchange', apply)
    return () => {
      for (const query of queries) query.removeEventListener('change', apply)
      window.removeEventListener('orientationchange', apply)
    }
  }, [])

  return tier
}

/** 当前该挂哪一棵树：expanded→desktop，medium→tablet，compact→mobile。 */
export function useAppTree(): AppTree {
  return treeForTier(useLayoutTier())
}

/** 常见简写：手机档（≤639）。 */
export function useCompactLayout(): boolean {
  return useLayoutTier() === 'compact'
}

/** 触控树（mobile + tablet）：触控 HUD、抽屉面板、长按菜单等按这一档起。 */
export function useTouchLayout(): boolean {
  const tier = useLayoutTier()
  return tier === 'compact' || tier === 'medium'
}
