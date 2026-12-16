import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'

export type ShelfSceneState = 'ready' | 'fallback' | 'off'
/**
 * 降级原因：
 * - no-webgl / context-lost / slow-frame：运行时画布健康问题（会弹一次提示）；
 * - compact-viewport / medium-viewport：触控窄屏档位主动降级（不弹提示，
 *   属于响应式策略，不是故障）。
 */
export type ShelfSceneDegradeReason =
  | 'no-webgl'
  | 'context-lost'
  | 'slow-frame'
  | 'compact-viewport'
  | 'medium-viewport'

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
  /** 画布把 `webglcontextlost` 接到这里。 */
  onContextLost: () => void
  /** 画布每帧把帧耗时（ms）传进来。 */
  onFrame: (frameMs: number) => void
}

/**
 * 降级判定收在这一处（规格 4.3.5）：
 * - WebGL2 不可用；
 * - 上下文丢失 2 次；
 * - 连续 2 秒帧时间 > 40ms。
 */
export function useShelfSceneHealth(
  active: boolean,
  hasRenderer: boolean,
  ready: boolean
): ShelfSceneHealth {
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

  const state: ShelfSceneState = !active
    ? 'off'
    : hasRenderer && reason === null && ready
      ? 'ready'
      : 'fallback'
  return { state, reason, onContextLost, onFrame }
}

interface SceneHostProps {
  active: boolean
  /** 当前聚焦的组 / 书；写到 DOM 供端到端断言。 */
  focus?: string | number | null
  /**
   * 3D 画布。lazy chunk 到达不等于首帧就绪，必须等画布回调 `ready`。
   * 函数形式能把 health 的 onContextLost / onFrame 交给画布。
   */
  renderer?: ReactNode | ((health: ShelfSceneHealth) => ReactNode)
  /** 画布首帧真正建立后置位；未就绪时绝不把状态标成 ready。 */
  ready?: boolean
  /** 无 WebGL 等价物（网格 / 矩形树图）。 */
  fallback: ReactNode
  /** off 或 ready 时渲染的正常书架。 */
  children: ReactNode
  /**
   * 外部强制降级原因（如 compact/medium 视口主动不加载 3D 画布）。
   * 与运行时 health 原因取「先到先得」，但**不触发**降级 toast：
   * 这是响应式策略而非画布故障。传入后状态恒为 `fallback`，
   * `data-lp-shelf-scene-reason` 写该原因，绝不伪造 ready。
   */
  forcedReason?: ShelfSceneDegradeReason | null
}

/**
 * 3D 书架的统一宿主：只负责状态钩子与 `data-lp-shelf-scene` 契约。
 *
 * 状态三档（规格 7.5）：
 * - `ready`：画布已挂载且首帧建立；
 * - `fallback`：chunk 未到 / 首帧未建立 / WebGL 不可用 / 已降级；
 * - `off`：当前不是 3D 格式，正常书架直出。
 */
export function SceneHost({
  active,
  focus = null,
  renderer,
  ready = false,
  fallback,
  children,
  forcedReason = null
}: SceneHostProps): JSX.Element {
  const hasRenderer = renderer !== undefined && renderer !== null
  const health = useShelfSceneHealth(active, hasRenderer, ready)
  // 外部强制原因（窄屏档位）只在 3D 格式激活时生效；off（非 3D 格式）不写原因。
  // 它优先于运行时原因展示，但不进 health 的 toast 流程（响应式策略不是故障）。
  const reason = health.reason ?? (active ? forcedReason : null)
  const state: ShelfSceneState = !active
    ? 'off'
    : hasRenderer && reason === null && ready
      ? 'ready'
      : 'fallback'
  const focusValue = focus === null || focus === '' ? undefined : String(focus)
  // 画布在 ready 之前也要挂载，否则 onCreated 永远等不到；用透明层藏着预热。
  const warmCanvas = active && hasRenderer && reason === null
  const showFallback = !active || !ready || reason !== null
  const rendered =
    typeof renderer === 'function' ? renderer(health) : renderer

  return (
    <div
      data-lp-shelf-scene={state}
      data-lp-shelf-scene-focus={focusValue}
      data-lp-shelf-scene-reason={reason ?? undefined}
      className="relative flex min-h-0 w-full flex-1 flex-col"
    >
      {warmCanvas ? (
        <div
          className={
            ready
              ? 'flex min-h-0 w-full flex-1 flex-col'
              : 'pointer-events-none absolute inset-0 opacity-0'
          }
        >
          {rendered}
        </div>
      ) : null}
      {showFallback ? (
        <div className="flex min-h-0 w-full flex-1 flex-col">{active ? fallback : children}</div>
      ) : null}
    </div>
  )
}
