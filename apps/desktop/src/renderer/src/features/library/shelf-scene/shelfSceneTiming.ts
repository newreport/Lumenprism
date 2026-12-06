/**
 * 封面流 / 爆炸书库的准备耗时探针（C-3）。
 *
 * 只做量测，不改变加载与渲染顺序：
 * - chunk：three 相关 lazy chunk 从发起到 resolve；
 * - group：爆炸书库全量 buildExplodedGroups；
 * - layout：layoutCoverFlow / layoutClusters 的同步计算；
 * - texture：单张封面纹理从请求到 THREE.Texture 可用（读盘 + 解码）。
 *
 * 日志统一前缀 `[shelf-scene-timing]`，结构化 JSON 一行一条；
 * 同时挂到 `window.__lpShelfSceneTimings` 供 QA 读取，最多保留 200 条。
 */
export type ShelfSceneKind = 'coverflow' | 'exploded'

export interface ShelfSceneTimingEntry {
  phase: 'chunk' | 'group' | 'layout' | 'texture' | 'ready'
  scene: ShelfSceneKind
  books: number
  ms: number
  at: string
  detail?: Record<string, number | string>
}

interface SceneSession {
  scene: ShelfSceneKind
  books: number
  startedAt: number
  groupLogged: boolean
  layoutLogged: boolean
  textureFirstLogged: boolean
  textureCount: number
  textureTotalMs: number
  textureMaxMs: number
}

const chunkMs = new Map<ShelfSceneKind, number>()
let session: SceneSession | null = null
const entries: ShelfSceneTimingEntry[] = []

declare global {
  interface Window {
    __lpShelfSceneTimings?: ShelfSceneTimingEntry[]
  }
}

function emit(entry: ShelfSceneTimingEntry): void {
  entries.push(entry)
  if (entries.length > 200) entries.shift()
  if (typeof window !== 'undefined') window.__lpShelfSceneTimings = entries
  // eslint-disable-next-line no-console
  console.info('[shelf-scene-timing]', JSON.stringify(entry))
}

/** lazy import 包一层，只在 chunk 真正被加载时计时。 */
export function recordShelfSceneChunk(scene: ShelfSceneKind, ms: number): void {
  chunkMs.set(scene, ms)
  emit({
    phase: 'chunk',
    scene,
    books: session?.books ?? 0,
    ms: Math.round(ms * 10) / 10,
    at: new Date().toISOString()
  })
}

export function beginShelfSceneTiming(scene: ShelfSceneKind, books: number): void {
  session = {
    scene,
    books,
    startedAt: performance.now(),
    groupLogged: false,
    layoutLogged: false,
    textureFirstLogged: false,
    textureCount: 0,
    textureTotalMs: 0,
    textureMaxMs: 0
  }
}

export function recordShelfSceneGroup(ms: number, groups: number): void {
  const current = session
  if (current === null || current.groupLogged) return
  current.groupLogged = true
  emit({
    phase: 'group',
    scene: current.scene,
    books: current.books,
    ms: Math.round(ms * 10) / 10,
    at: new Date().toISOString(),
    detail: { groups }
  })
}

export function recordShelfSceneLayout(ms: number, items: number): void {
  const current = session
  if (current === null || current.layoutLogged) return
  current.layoutLogged = true
  emit({
    phase: 'layout',
    scene: current.scene,
    books: current.books,
    ms: Math.round(ms * 10) / 10,
    at: new Date().toISOString(),
    detail: { items }
  })
}

/** 纹理加载结束（成功或失败都算一次请求耗时）。 */
export function recordShelfSceneTexture(ms: number): void {
  const current = session
  if (current === null) return
  current.textureCount += 1
  current.textureTotalMs += ms
  current.textureMaxMs = Math.max(current.textureMaxMs, ms)
  if (current.textureFirstLogged) return
  current.textureFirstLogged = true
  emit({
    phase: 'texture',
    scene: current.scene,
    books: current.books,
    ms: Math.round(ms * 10) / 10,
    at: new Date().toISOString(),
    detail: { first: '1', cachedChunkMs: chunkMs.get(current.scene) ?? 0 }
  })
}

/** 首帧真正建立时补一条总耗时；纹理总数与均值一起带上。 */
export function recordShelfSceneReady(): void {
  const current = session
  if (current === null) return
  emit({
    phase: 'ready',
    scene: current.scene,
    books: current.books,
    ms: Math.round((performance.now() - current.startedAt) * 10) / 10,
    at: new Date().toISOString(),
    detail: {
      textures: current.textureCount,
      textureAvgMs:
        current.textureCount === 0
          ? 0
          : Math.round((current.textureTotalMs / current.textureCount) * 10) / 10,
      textureMaxMs: Math.round(current.textureMaxMs * 10) / 10
    }
  })
}
