import { useEffect, useState } from 'react'

/**
 * 触控动效刻度（DESIGN-TOUCH §1）。
 *
 * - 150ms：退出与普通状态变化（easeOutCubic）；
 * - 250ms：展开、弹层启用；
 * - 380ms：大范围进入（页面切换 / 底部 sheet 入场）。
 *
 * 只允许 transform / opacity 动画；尊重系统「减少动态效果」。
 */
export const TOUCH_MOTION = {
  fast: 150,
  base: 250,
  slow: 380,
  easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
} as const

/** 系统开启「减少动态效果」时返回 true（组件据此把过渡压到 0ms）。 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (event: MediaQueryListEvent): void => setReduced(event.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  return reduced
}

/** 统一的过渡时长内联样式（减少动效时归零）。 */
export function touchTransition(
  reduced: boolean,
  duration: number = TOUCH_MOTION.base,
  property: string = 'transform, opacity'
): string {
  if (reduced) return 'none'
  return `${property} ${duration}ms ${TOUCH_MOTION.easing}`
}
