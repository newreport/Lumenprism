/**
 * 一级页 chunk 的唯一加载器表。
 *
 * `AppShell` 的 `lazy()` 与空闲预热、悬停预热都从这里取同一个函数：
 * 同一份 `import()` 说明符只会产生一个 chunk、一次网络请求，
 * 预热过的页面在真正切过去时直接命中模块缓存，不再有加载等待。
 *
 * 顺序即预热优先级：越靠前越可能先被点到。
 */
export const routeChunkLoaders = {
  continue: () => import('@/features/pages/ContinueScreen'),
  notes: () => import('@/features/pages/NotesScreen'),
  organize: () => import('@/features/pages/OrganizeScreen'),
  stats: () => import('@/features/pages/StatsScreen'),
  settings: () => import('@/SettingsView'),
  lan: () => import('@/features/pages/LanAccessScreen'),
  sources: () => import('@/features/pages/SourcesScreen'),
  health: () => import('@/screens/HealthScreen'),
  network: () => import('@/features/pages/NetworkScreen'),
  reader: () => import('@/reader/ReaderView')
} as const

export type RouteChunkKey = keyof typeof routeChunkLoaders

const started = new Set<RouteChunkKey>()

/**
 * 预热一个 chunk。重复调用只发一次请求；失败不抛（真正切页时 lazy 会再试一次）。
 */
export function preloadRouteChunk(key: RouteChunkKey): void {
  if (started.has(key)) return
  started.add(key)
  void routeChunkLoaders[key]().catch(() => {
    // 预热失败不算错误：留给 lazy 自己再加载一次
    started.delete(key)
  })
}

/**
 * 空闲时依次预热一组 chunk。
 *
 * 逐个排队而不是一次性并发：首屏正在渲染书库，一次塞七八个 chunk 的解析任务
 * 会和首屏抢主线程。每两个之间让出一帧，页面先出首帧再慢慢补齐其余页面。
 */
export function preloadRouteChunksInIdle(
  keys: readonly RouteChunkKey[],
  options: { startDelayMs?: number; stepMs?: number } = {}
): () => void {
  const startDelayMs = options.startDelayMs ?? 600
  const stepMs = options.stepMs ?? 180
  let cancelled = false
  const timers: number[] = []

  const schedule = (index: number): void => {
    if (cancelled || index >= keys.length) return
    const key = keys[index]
    if (key !== undefined) preloadRouteChunk(key)
    const timer = window.setTimeout(() => schedule(index + 1), stepMs)
    timers.push(timer)
  }

  const first = window.setTimeout(() => schedule(0), startDelayMs)
  timers.push(first)

  return () => {
    cancelled = true
    for (const timer of timers) window.clearTimeout(timer)
  }
}
