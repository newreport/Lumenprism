import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTouchLayout } from '@/lib/useLayoutTier'

/**
 * 阅读器触控手势（漫画 / 小说 / PDF 共用）。
 *
 * 只在 compact / medium 触控档启用；expanded（≥1024）返回空绑定，
 * 鼠标点击、滚轮、桌面拖拽一律保持现状（verify:gestures / qa:gestures 守着）。
 *
 * 判定数字（与 docs/RESPONSIVE.md 第 4 节一致）：
 * - 横滑翻页：水平位移 ≥ 24px，且 |dx| > |dy| × 1.5（方向锁定，纵向滚动不抢）。
 * - 单击：按下到抬起 < 250ms 且位移 < 8px。
 * - 双击：两次抬起间隔 < 300ms、两次落点位移 < 24px。
 * - 边缘侧滑：从左/右边缘 24px 内起手，水平位移 ≥ 48px 触发。
 * - 双指捏合：1.0–4.0 夹取；捏合进行中不触发双击 / 横滑 / 单击。
 *
 * 优先级（同一次手势里谁先认领）：
 *   捏合 > 双击 > 横滑（含边缘侧滑）> 单击。
 *
 * 单击在提供 `onDoubleTap` 时会延迟 DOUBLE_TAP_MS 派发（等第二下），
 * 避免「双击放大」的第一下先翻页 / 切工具条；不提供双击回调时立即派发。
 */

export const TOUCH_SWIPE_MIN_PX = 24
export const TOUCH_SWIPE_LOCK_RATIO = 1.5
export const TOUCH_TAP_MAX_MS = 250
export const TOUCH_TAP_MAX_MOVE_PX = 8
export const TOUCH_DOUBLE_TAP_MS = 300
export const TOUCH_DOUBLE_TAP_MOVE_PX = 24
export const TOUCH_EDGE_WIDTH_PX = 24
export const TOUCH_EDGE_SWIPE_MIN_PX = 48
export const TOUCH_PINCH_MIN_SCALE = 1
export const TOUCH_PINCH_MAX_SCALE = 4

/** 方向锁定的起判位移（px）：小于它不决定横 / 纵，避免手抖锁错方向。 */
const DIRECTION_LOCK_SLOP_PX = 10

export type HorizontalSwipe = 'left' | 'right'

/**
 * 纯判定：水平滑动是否成立。
 * 阈值 ≥24px 且水平位移严格大于垂直位移 ×1.5；返回滑动方向（dx<0 为向左）。
 */
export function classifyHorizontalSwipe(dx: number, dy: number): HorizontalSwipe | null {
  if (Math.abs(dx) < TOUCH_SWIPE_MIN_PX) return null
  if (Math.abs(dx) <= Math.abs(dy) * TOUCH_SWIPE_LOCK_RATIO) return null
  return dx < 0 ? 'left' : 'right'
}

export interface TouchGestureOptions {
  /** 手指向左滑（阅读顺序的「下一页」方向由调用方按 rtl 处理）。 */
  onSwipeLeft?: (x: number, y: number) => void
  /** 手指向右滑。 */
  onSwipeRight?: (x: number, y: number) => void
  /** 单击（延迟窗口见文件头）；坐标相对视口。 */
  onTap?: (x: number, y: number) => void
  /** 双击（漫画 / PDF 放大还原）。 */
  onDoubleTap?: (x: number, y: number) => void
  /** 捏合开始（用于记录起始缩放）。 */
  onPinchStart?: () => void
  /** 捏合进行中；scale 相对捏合起点，已夹到 1–4。 */
  onPinch?: (scale: number, centerX: number, centerY: number) => void
  /** 捏合结束（用于落盘缩放）。 */
  onPinchEnd?: () => void
  /** 左边缘右滑：开左面板。 */
  onEdgeSwipeLeft?: () => void
  /** 右边缘左滑：开右面板。 */
  onEdgeSwipeRight?: () => void
  /** 横向翻页模式：touch-action 给 none；默认 pan-y（纵向滚动不被抢）。 */
  horizontal?: boolean
  /** 是否启用双击识别（漫画 / PDF true；小说无缩放 false）。 */
  doubleTap?: boolean
  /** 是否启用边缘侧滑（默认 true）。 */
  edgeSwipe?: boolean
  /** 落在这些选择器上的按下不参与手势（按钮 / 输入 / 面板 / PDF 浮层）。 */
  ignoreSelector?: string
}

interface PointerTrack {
  id: number
  x: number
  y: number
  startX: number
  startY: number
  startT: number
  locked: 'h' | 'v' | null
  edge: 'left' | 'right' | null
  edgeFired: boolean
  moved: boolean
}

interface PinchState {
  startDistance: number
  startMidX: number
  startMidY: number
}

export interface TouchGestureBindings {
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void
  onPointerMove: (event: React.PointerEvent<HTMLElement>) => void
  onPointerUp: (event: React.PointerEvent<HTMLElement>) => void
  onPointerCancel: (event: React.PointerEvent<HTMLElement>) => void
}

export interface TouchGestures {
  /** 当前是否在触控档（compact / medium）。 */
  enabled: boolean
  /** 直接展开到画布元素上的 touch-action。 */
  touchAction: 'pan-y' | 'none' | undefined
  /** 展开到画布元素上的指针事件四件套。 */
  bind: TouchGestureBindings
  /**
   * 原生 click 是否应被抑制：指针序列已被手势认领（单击延迟派发 / 滑动 / 双击）。
   * React onClick 里调用一次即复位，避免「延迟 onTap + 原生 click」双翻页。
   */
  consumeClick: () => boolean
  /** 本次抬手是否刚触发边缘侧滑（供阅读器自带拖拽逻辑让路，避免边滑开面板又翻页）。 */
  consumeEdgeSwipe: () => boolean
}

const DEFAULT_IGNORE_SELECTOR =
  'button, a, input, textarea, select, [data-lp-reader-panel], [data-pdf-overlay], [data-lp-reader-more-menu]'

export function useTouchGestures(options: TouchGestureOptions): TouchGestures {
  const touchTier = useTouchLayout()
  const enabled = touchTier

  // 回调放 ref：指针事件处理器只绑定一次，闭包永远拿到最新 handler。
  const optionsRef = useRef(options)
  optionsRef.current = options

  const pointersRef = useRef<Map<number, PointerTrack>>(new Map())
  const pinchRef = useRef<PinchState | null>(null)
  const tapTimerRef = useRef<number | null>(null)
  const lastTapRef = useRef<{ x: number; y: number; t: number } | null>(null)
  const suppressClickRef = useRef(false)
  const edgeConsumedRef = useRef(false)
  /** 捏合刚结束：剩余一指的抬手不再算单击（见 finishPointer）。 */
  const pinchEndedRef = useRef(false)
  const surfaceRef = useRef<HTMLElement | null>(null)

  const clearTapTimer = useCallback(() => {
    if (tapTimerRef.current !== null) {
      window.clearTimeout(tapTimerRef.current)
      tapTimerRef.current = null
    }
  }, [])

  useEffect(() => clearTapTimer, [clearTapTimer])

  const setGestureMarker = useCallback((name: string) => {
    const node = surfaceRef.current
    if (node !== null) node.dataset.lpGesture = name
  }, [])

  const consumeClick = useCallback(() => {
    const value = suppressClickRef.current
    suppressClickRef.current = false
    return value
  }, [])

  const consumeEdgeSwipe = useCallback(() => {
    const value = edgeConsumedRef.current
    edgeConsumedRef.current = false
    return value
  }, [])

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (!enabled) return
      const opts = optionsRef.current
      surfaceRef.current = event.currentTarget
      delete event.currentTarget.dataset.lpGesture
      edgeConsumedRef.current = false
      // 上一轮若没有补发 click（如 pointercancel），新按下时清掉陈旧抑制。
      suppressClickRef.current = false
      pinchEndedRef.current = false

      const target = event.target instanceof Element ? event.target : null
      if (target?.closest(opts.ignoreSelector ?? DEFAULT_IGNORE_SELECTOR) !== null) {
        return
      }

      // 第二指落下：捏合优先，取消待派发的单击 / 双击判定。
      if (pointersRef.current.size === 1) {
        clearTapTimer()
        lastTapRef.current = null
        const [first] = [...pointersRef.current.values()]
        if (first !== undefined) {
          const dx = event.clientX - first.x
          const dy = event.clientY - first.y
          pinchRef.current = {
            startDistance: Math.max(1, Math.hypot(dx, dy)),
            startMidX: (event.clientX + first.x) / 2,
            startMidY: (event.clientY + first.y) / 2
          }
          opts.onPinchStart?.()
          setGestureMarker('pinch')
        }
      }

      const rect = event.currentTarget.getBoundingClientRect()
      const edge: PointerTrack['edge'] =
        event.clientX - rect.left <= TOUCH_EDGE_WIDTH_PX
          ? 'left'
          : rect.right - event.clientX <= TOUCH_EDGE_WIDTH_PX
            ? 'right'
            : null

      pointersRef.current.set(event.pointerId, {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        startX: event.clientX,
        startY: event.clientY,
        startT: event.timeStamp,
        locked: null,
        edge,
        edgeFired: false,
        moved: false
      })
    },
    [clearTapTimer, enabled, setGestureMarker]
  )

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (!enabled) return
      const opts = optionsRef.current
      const track = pointersRef.current.get(event.pointerId)
      if (track === undefined) return

      // 双指捏合：只认两指距离比，夹到 1–4。
      if (pinchRef.current !== null && pointersRef.current.size >= 2) {
        const other = [...pointersRef.current.values()].find((p) => p.id !== event.pointerId)
        if (other === undefined) return
        const distance = Math.max(
          1,
          Math.hypot(event.clientX - other.x, event.clientY - other.y)
        )
        const rawScale = distance / pinchRef.current.startDistance
        const scale = Math.min(TOUCH_PINCH_MAX_SCALE, Math.max(TOUCH_PINCH_MIN_SCALE, rawScale))
        opts.onPinch?.(scale, (event.clientX + other.x) / 2, (event.clientY + other.y) / 2)
        track.x = event.clientX
        track.y = event.clientY
        return
      }

      const dx = event.clientX - track.startX
      const dy = event.clientY - track.startY
      track.x = event.clientX
      track.y = event.clientY
      if (Math.hypot(dx, dy) > TOUCH_TAP_MAX_MOVE_PX) track.moved = true

      if (track.locked === null) {
        if (Math.abs(dx) < DIRECTION_LOCK_SLOP_PX && Math.abs(dy) < DIRECTION_LOCK_SLOP_PX) {
          return
        }
        // 方向锁定：水平位移必须明显大于垂直位移才认横滑，否则交给纵向滚动。
        if (Math.abs(dx) > Math.abs(dy) * TOUCH_SWIPE_LOCK_RATIO) track.locked = 'h'
        else if (Math.abs(dy) > Math.abs(dx) * TOUCH_SWIPE_LOCK_RATIO) track.locked = 'v'
        else return
      }
      if (track.locked !== 'h') return

      // 边缘侧滑：起手在边缘、向屏幕内拖够 48px，只触发一次。
      if (
        opts.edgeSwipe !== false &&
        !track.edgeFired &&
        track.edge === 'left' &&
        dx >= TOUCH_EDGE_SWIPE_MIN_PX
      ) {
        track.edgeFired = true
        edgeConsumedRef.current = true
        setGestureMarker('edge-left')
        opts.onEdgeSwipeLeft?.()
      } else if (
        opts.edgeSwipe !== false &&
        !track.edgeFired &&
        track.edge === 'right' &&
        dx <= -TOUCH_EDGE_SWIPE_MIN_PX
      ) {
        track.edgeFired = true
        edgeConsumedRef.current = true
        setGestureMarker('edge-right')
        opts.onEdgeSwipeRight?.()
      }
    },
    [enabled, setGestureMarker]
  )

  const finishPointer = useCallback(
    (event: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
      if (!enabled) return
      const opts = optionsRef.current
      const track = pointersRef.current.get(event.pointerId)
      pointersRef.current.delete(event.pointerId)

      // 捏合结束（任一指抬起）：本次手势不再产生单击 / 滑动。
      if (pinchRef.current !== null) {
        if (pointersRef.current.size < 2) {
          pinchRef.current = null
          pinchEndedRef.current = true
          opts.onPinchEnd?.()
        }
        suppressClickRef.current = true
        return
      }
      if (track === undefined) return
      if (pointersRef.current.size > 0) return

      // 捏合最后一指抬起：吞掉这次抬手，避免被当成单击 / 横滑。
      if (pinchEndedRef.current) {
        pinchEndedRef.current = false
        suppressClickRef.current = true
        return
      }

      const dx = event.clientX - track.startX
      const dy = event.clientY - track.startY
      const duration = event.timeStamp - track.startT

      // 边缘侧滑已在移动中触发：抬手只负责吞掉 click，不再翻页 / 点中间。
      if (track.edgeFired) {
        suppressClickRef.current = true
        return
      }

      if (cancelled) {
        suppressClickRef.current = false
        return
      }

      // 横滑翻页：方向锁定 + 阈值（无时长上限，慢拖也算）。
      if (track.locked === 'h') {
        const swipe = classifyHorizontalSwipe(dx, dy)
        if (swipe !== null) {
          suppressClickRef.current = true
          setGestureMarker(swipe === 'left' ? 'swipe-left' : 'swipe-right')
          if (swipe === 'left') opts.onSwipeLeft?.(event.clientX, event.clientY)
          else opts.onSwipeRight?.(event.clientX, event.clientY)
          return
        }
      }

      // 纵向滚动 / 拖动距离过大 / 按住过久：不是点击；吞掉浏览器补发的 click，
      // 避免 ReaderShell 的原生 click 兜底把它当成点中间翻页 / 切工具条。
      if (track.locked === 'v' || track.moved || duration > TOUCH_TAP_MAX_MS) {
        suppressClickRef.current = true
        return
      }

      // 单击候选：先吞掉浏览器随后补发的 click，再按双击窗口决定是否延迟派发。
      suppressClickRef.current = true
      const now = event.timeStamp
      const last = lastTapRef.current
      const isDouble =
        opts.doubleTap === true &&
        last !== null &&
        now - last.t < TOUCH_DOUBLE_TAP_MS &&
        Math.hypot(event.clientX - last.x, event.clientY - last.y) < TOUCH_DOUBLE_TAP_MOVE_PX

      if (isDouble) {
        clearTapTimer()
        lastTapRef.current = null
        setGestureMarker('double-tap')
        opts.onDoubleTap?.(event.clientX, event.clientY)
        return
      }

      lastTapRef.current = { x: event.clientX, y: event.clientY, t: now }

      if (opts.doubleTap === true) {
        clearTapTimer()
        tapTimerRef.current = window.setTimeout(() => {
          tapTimerRef.current = null
          lastTapRef.current = null
          setGestureMarker('tap')
          opts.onTap?.(event.clientX, event.clientY)
        }, TOUCH_DOUBLE_TAP_MS)
      } else {
        setGestureMarker('tap')
        opts.onTap?.(event.clientX, event.clientY)
      }
    },
    [clearTapTimer, enabled, setGestureMarker]
  )

  const onPointerUp = useCallback(
    (event: React.PointerEvent<HTMLElement>) => finishPointer(event, false),
    [finishPointer]
  )
  const onPointerCancel = useCallback(
    (event: React.PointerEvent<HTMLElement>) => finishPointer(event, true),
    [finishPointer]
  )

  const bind = useMemo<TouchGestureBindings>(
    () => ({ onPointerDown, onPointerMove, onPointerUp, onPointerCancel }),
    [onPointerDown, onPointerMove, onPointerUp, onPointerCancel]
  )

  const touchAction = enabled ? (options.horizontal ? 'none' : 'pan-y') : undefined

  return {
    enabled,
    touchAction,
    bind,
    consumeClick,
    consumeEdgeSwipe
  }
}

/**
 * 软键盘 / 浏览器地址栏导致 visual viewport 收缩时，把底部被遮挡的高度
 * 写成 `--lp-vv-bottom`（px），固定定位的底部抽屉 / 底栏用它让开键盘。
 * 只在触控档写；expanded 下不挂监听。
 */
export function useVisualViewportInset(): void {
  const touchTier = useTouchLayout()
  useEffect(() => {
    if (!touchTier || typeof window === 'undefined' || !window.visualViewport) return
    const vv = window.visualViewport
    const update = (): void => {
      const bottom = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
      document.documentElement.style.setProperty('--lp-vv-bottom', `${bottom}px`)
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      document.documentElement.style.removeProperty('--lp-vv-bottom')
    }
  }, [touchTier])
}
