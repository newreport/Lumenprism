import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'

export type ShelfSceneState = 'ready' | 'fallback' | 'off'
export type ShelfSceneDegradeReason = 'no-webgl' | 'context-lost' | 'slow-frame'

const CONTEXT_LOST_LIMIT = 2
const SLOW_FRAME_MS = 40
const SLOW_FRAME_WINDOW_MS = 2000

let webgl2Support: boolean | null = null
/** 全进程只提示一次：降级后重新挂载、切个格式都不该再弹。 */
let fallbackNoticeShown = false

/** WebGL2 能力只探测一次：创建上下文本身有成本，不能每帧问。 */
export function supportsWebgl2(): boolean {
  if (webgl2Support !== null) return webgl2Support
  if (typeof document === 'undefined') {
    webgl2Support = false
    return false
  }
  try {
    const canvas = document.createElement('canvas')
    webgl2Support = canvas.getContext('webgl2') !== null
  } catch {
    webgl2Support = false
  }
  return webgl2Support
}

export interface ShelfSceneHealth {
  state: ShelfSceneState
  reason: ShelfSceneDegradeReason | null
  /** 第二批的画布把 `webglcontextlost` 接到这里。 */
  onContextLost: () => void
  /** 第二批的画布每帧把帧耗时（ms）传进来。 */
  onFrame: (frameMs: number) => void
}

/**
 * 降级判定收在这一处（规格 4.3.5）：
 * - WebGL2 不可用；
 * - 上下文丢失 2 次；
 * - 连续 2 秒帧时间 > 40ms。
 *
 * 本批没有 3D 画布，因此 `hasRenderer=false` 时直接走 fallback，
 * 不假装 ready，也不弹「降级」提示 —— 那不是设备降级，是能力还没上。
 */
export function useShelfSceneHealth(active: boolean, hasRenderer: boolean): ShelfSceneHealth {
  const pushToast = useAppStore((state) => state.pushToast)
  const [reason, setReason] = useState<ShelfSceneDegradeReason | null>(null)
  const contextLostCount = useRef(0)
  const slowSince = useRef<number | null>(null)
  const notified = useRef(false)

  const degrade = useCallback((next: ShelfSceneDegradeReason) => {
    setReason((previous) => previous ?? next)
  }, [])

  useEffect(() => {
    if (!active || !hasRenderer) return
    if (supportsWebgl2()) return
    degrade('no-webgl')
  }, [active, hasRenderer, degrade])

  useEffect(() => {
    if (reason === null || !active || notified.current || fallbackNoticeShown) return
    notified.current = true
    fallbackNoticeShown = true
    pushToast(t('shelf.scene.fallback-notice'), 'info')
  }, [reason, active, pushToast])

  const onContextLost = useCallback(() => {
    contextLostCount.current += 1
    if (contextLostCount.current >= CONTEXT_LOST_LIMIT) degrade('context-lost')
  }, [degrade])

  const onFrame = useCallback(
    (frameMs: number) => {
      if (!active || frameMs <= SLOW_FRAME_MS) {
        slowSince.current = null
        return
      }
      const now = performance.now()
      if (slowSince.current === null) {
        slowSince.current = now
        return
      }
      if (now - slowSince.current >= SLOW_FRAME_WINDOW_MS) degrade('slow-frame')
    },
    [active, degrade]
  )

  const state: ShelfSceneState = !active ? 'off' : hasRenderer && reason === null ? 'ready' : 'fallback'
  return { state, reason, onContextLost, onFrame }
}

interface SceneHostProps {
  active: boolean
  /** 当前聚焦的组 / 书；写到 DOM 供端到端断言。 */
  focus?: string | number | null
  /**
   * 第二批才传 Canvas。本批不传 => 一律 fallback，
   * 不把「能力未上线」伪装成设备降级。
   */
  renderer?: ReactNode
  /** 无 WebGL 等价物（矩形树图 / 旧封面流 DOM）。 */
  fallback: ReactNode
  /** off 或 ready 时渲染的正常书架。 */
  children: ReactNode
}

/**
 * 3D 书架的统一宿主：只负责状态钩子与 `data-lp-shelf-scene` 契约。
 *
 * 状态三档（规格 7.5）：
 * - `ready`：3D 画布可用（本批不会出现）；
 * - `fallback`：回落到 DOM 等价物；
 * - `off`：当前不是 3D 格式，正常书架直出。
 */
export function SceneHost({
  active,
  focus = null,
  renderer,
  fallback,
  children
}: SceneHostProps): JSX.Element {
  const health = useShelfSceneHealth(active, renderer !== undefined && renderer !== null)
  const focusValue = focus === null || focus === '' ? undefined : String(focus)

  return (
    <div
      data-lp-shelf-scene={health.state}
      data-lp-shelf-scene-focus={focusValue}
      className="flex min-h-0 w-full flex-1 flex-col"
    >
      {health.state === 'ready' ? renderer : health.state === 'fallback' ? fallback : children}
    </div>
  )
}
