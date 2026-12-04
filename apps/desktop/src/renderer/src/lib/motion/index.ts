/**
 * 动效令牌（规格书 12.2）。
 *
 * 业务组件只从这里取时长与曲线；`verify:motion` 会扫描 features/ 下的时长、
 * 贝塞尔字面量，发现就地写曲线即失败。数值与 styles.css 的 `--lp-dur-*` 对齐。
 */
import type { Transition, Variants } from 'framer-motion'

export const MOTION_DURATION = {
  fast: 0.15,
  base: 0.2,
  sheet: 0.28,
  nav: 0.42,
  page: 0.46
} as const

/** 与 --lp-spring-menu 同形的弹簧参数 */
/** 规格书 12.2：菜单 520/40、抽屉 380/34、书库↔阅读器 320/32。CSS 的 --lp-spring-* 同源。 */
export const SPRING_MENU: Transition = { type: 'spring', stiffness: 520, damping: 40, mass: 1 }
export const SPRING_SHEET: Transition = { type: 'spring', stiffness: 380, damping: 34, mass: 1 }
export const SPRING_NAV: Transition = { type: 'spring', stiffness: 320, damping: 32, mass: 1 }

let appReducedMotion = false

/** 应用内开关（设置页）写进来；模块加载后也能改，动画下次取值即生效。 */
export function setAppReducedMotion(value: boolean): void {
  appReducedMotion = value
}

/** 减弱动效时统一退成 120ms 以内的淡入淡出 */
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return appReducedMotion || window.matchMedia(REDUCED_MOTION_QUERY).matches
}

export function motionTransition(kind: 'menu' | 'sheet' | 'nav' = 'menu'): Transition {
  if (prefersReducedMotion()) return { duration: 0.1, ease: 'linear' }
  if (kind === 'sheet') return SPRING_SHEET
  if (kind === 'nav') return SPRING_NAV
  return SPRING_MENU
}

export const fadeVariants: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 }
}

/** 设置页从右推入、书架左让并压暗 */
export const settingsPushVariants: Variants = {
  initial: { x: '100%', opacity: 0 },
  animate: { x: 0, opacity: 1 },
  exit: { x: '100%', opacity: 0 }
}

export const shelfRecedeVariants: Variants = {
  initial: { x: 0, scale: 1, filter: 'brightness(1)' },
  animate: { x: '-30%', scale: 0.98, filter: 'brightness(0.72)' },
  exit: { x: 0, scale: 1, filter: 'brightness(1)' }
}

/** 封面飞入/飞回共用：只改 transform + opacity，可打断 */
/** 每次取用时才算：运行中切换「减弱动效」立即生效。 */
export function coverFlightTransition(): Transition {
  return prefersReducedMotion()
    ? { duration: 0.1, ease: 'linear' }
    : { type: 'spring', stiffness: 320, damping: 32, mass: 1 }
}

