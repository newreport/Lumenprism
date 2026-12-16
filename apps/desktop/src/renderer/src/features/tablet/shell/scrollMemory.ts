/**
 * 滚动位置记忆（第十一批「切档不丢状态」的一部分）。
 *
 * 两棵树切换会整棵卸载重挂，滚动位置只在 DOM 里就会丢。这里按 **路由 key** 记账：
 * 同一个页面在 desktop 与 mobile 两棵树里用同一个 key（例如书库恒为 `library`），
 * 于是手机 → 桌面回去时落在同一处，桌面 → 手机也一样。
 *
 * 只存内存（`store/slices/mobile.ts` 的 `scrollMemory`），不落盘：重启后回到页面顶部
 * 是正常预期，落盘反而会让用户「打开应用莫名其妙停在中间」。
 */
import { useCallback, useEffect, useRef } from 'react'
import { useAppStore } from '@/store/appStore'
import type { Route } from '@/store/slices/route'

/** 路由 → 滚动 key。同一种页面在任一档位都用同一个 key。 */
export function routeScrollKey(route: Route): string {
  switch (route.name) {
    case 'library':
      // 书库的三种子范围（health / sources / network）各有自己的滚动容器
      return route.scope.kind === 'health' || route.scope.kind === 'sources' || route.scope.kind === 'network'
        ? `library:${route.scope.kind}`
        : 'library'
    case 'continue':
      return `continue:${route.view}`
    case 'notes':
    case 'organize':
    case 'stats':
      return `${route.name}:${route.view}`
    case 'settings':
      return 'settings'
    case 'reader':
      return `reader:${route.bookId}`
    default:
      return 'unknown'
  }
}

/**
 * 绑到一个滚动容器：挂载时还原、滚动时记下（rAF 合并，滚动中不刷 store）。
 *
 * 用法：`const scrollRef = useRememberScroll('library')` 然后把它交给滚动容器。
 * 同一棵树内也会生效，所以页内切换返回时同样不丢位置。
 */
export function useRememberScroll<T extends HTMLElement = HTMLDivElement>(
  key: string
): React.RefObject<T> {
  const ref = useRef<T>(null)
  const remember = useAppStore((state) => state.rememberScroll)

  // 还原：只为「这一次挂载」服务，之后用户自己滚动优先。
  useEffect(() => {
    const element = ref.current
    if (element === null) return
    const saved = useAppStore.getState().scrollMemory[key] ?? 0
    if (saved <= 0) return

    /*
     * 不能只试一帧。上一版在挂载后第一个 rAF 就写 `scrollTop`，而手机书库的书是
     * IPC 异步到达的 —— 那一刻容器 `scrollHeight` 还是 0，浏览器把 320 夹成 0，
     * 之后再没人补写，于是 `qa-tier-handoff` 的「切档后书库滚动位置 320 → 0」一直红。
     *
     * 现在**追到生效为止**，但只追有限的几次：第一帧先试，没成功就按
     * 60 / 140 / 260 / 420 / 700ms 退避重试（总跨度 1.58s）。
     * 不做「每帧读一次 scrollHeight」—— 那是强制同步布局，切档时会把主线程拖住，
     * `qa-tier-handoff` 的「切档耗时 desktop → mobile（设置）」就是这么冲到 631ms 的。
     * 用户一动手（pointerdown / wheel / touchstart，或滚到离 saved 很远）立刻让位。
     */
    let settled = false
    let frame = 0
    let timer = 0
    const RETRY_DELAYS = [60, 140, 260, 420, 700]
    let attemptIndex = 0

    const yieldToUser = (): void => {
      settled = true
    }
    const onScroll = (): void => {
      const node = ref.current
      if (node === null) return
      if (!settled && Math.abs(node.scrollTop - saved) > 4) settled = true
    }
    const attempt = (): void => {
      if (settled) return
      const node = ref.current
      if (node === null) return
      const room = node.scrollHeight - node.clientHeight
      if (room >= saved - 1) {
        if (Math.abs(node.scrollTop - saved) > 1) node.scrollTop = saved
        if (Math.abs(node.scrollTop - saved) <= 1) {
          settled = true
          return
        }
      }
      const delay = RETRY_DELAYS[attemptIndex]
      attemptIndex += 1
      if (delay === undefined) {
        settled = true
        return
      }
      timer = window.setTimeout(attempt, delay)
    }
    frame = window.requestAnimationFrame(attempt)
    element.addEventListener('pointerdown', yieldToUser, { passive: true })
    element.addEventListener('wheel', yieldToUser, { passive: true })
    element.addEventListener('touchstart', yieldToUser, { passive: true })
    element.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      settled = true
      if (frame !== 0) window.cancelAnimationFrame(frame)
      if (timer !== 0) window.clearTimeout(timer)
      element.removeEventListener('pointerdown', yieldToUser)
      element.removeEventListener('wheel', yieldToUser)
      element.removeEventListener('touchstart', yieldToUser)
      element.removeEventListener('scroll', onScroll)
    }
  }, [key])

  const onScroll = useCallback(() => {
    const element = ref.current
    if (element === null) return
    remember(key, element.scrollTop)
  }, [key, remember])

  useEffect(() => {
    const element = ref.current
    if (element === null) return
    let frame = 0
    const handler = (): void => {
      if (frame !== 0) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        onScroll()
      })
    }
    element.addEventListener('scroll', handler, { passive: true })
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame)
      element.removeEventListener('scroll', handler)
    }
  }, [onScroll])

  return ref
}

/** 卸载前把当前滚动位置立刻写进 store（切档瞬间兜底）。 */
export function flushScroll(key: string, element: HTMLElement | null): void {
  if (element === null) return
  useAppStore.getState().rememberScroll(key, element.scrollTop)
}
