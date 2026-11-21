/**
 * 阅读器状态机（纯逻辑，零副作用）。
 *
 * 渲染层只订阅状态、按 permille 落盘进度，不直接改状态字段 ——
 * 保证桌面/移动端翻页行为一致。越界一律 clamp，不 throw：
 * 用户快速连按翻页时抛异常只会让 UI 崩，而不是停在最后一页。
 */

import { permilleFromPage } from '../util/progress'

export interface ViewerState {
  index: number
  pageCount: number
  zoom: number
  doublePage: boolean
}

export interface ViewerKernel {
  getState(): ViewerState
  subscribe(listener: (state: ViewerState) => void): () => void
  goTo(index: number): void
  next(): void
  prev(): void
  setZoom(zoom: number, anchor?: { x: number; y: number }): void
  toggleDoublePage(): void
  permille(): number
  preloadWindow(radius?: number): number[]
}

const MIN_ZOOM = 0.5
const MAX_ZOOM = 4
const DEFAULT_PRELOAD_RADIUS = 3

function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1
  if (zoom < MIN_ZOOM) return MIN_ZOOM
  if (zoom > MAX_ZOOM) return MAX_ZOOM
  return Math.round(zoom * 100) / 100
}

export function createViewerKernel(options: { pageCount: number; initialIndex?: number }): ViewerKernel {
  const pageCount = Number.isFinite(options.pageCount) ? Math.max(0, Math.trunc(options.pageCount)) : 0

  function clampIndex(index: number): number {
    if (pageCount <= 0) return 0
    if (!Number.isFinite(index)) return 0
    const truncated = Math.trunc(index)
    if (truncated < 0) return 0
    if (truncated > pageCount - 1) return pageCount - 1
    return truncated
  }

  let state: ViewerState = {
    index: clampIndex(options.initialIndex ?? 0),
    pageCount,
    zoom: 1,
    doublePage: false,
  }
  const listeners = new Set<(state: ViewerState) => void>()

  function emit(): void {
    const snapshot: ViewerState = { ...state }
    for (const listener of listeners) listener(snapshot)
  }

  function update(patch: Partial<ViewerState>): void {
    const nextState: ViewerState = { ...state, ...patch }
    if (
      nextState.index === state.index &&
      nextState.pageCount === state.pageCount &&
      nextState.zoom === state.zoom &&
      nextState.doublePage === state.doublePage
    ) {
      return
    }
    state = nextState
    emit()
  }

  const step = (): number => (state.doublePage ? 2 : 1)

  // 不用 this：宿主常把方法解构后传给按钮回调，this 绑定不可靠
  function goToIndex(index: number): void {
    const target = clampIndex(index)
    if (target === state.index) return
    update({ index: target })
  }

  return {
    getState(): ViewerState {
      return { ...state }
    },

    subscribe(listener: (state: ViewerState) => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    goTo(index: number): void {
      goToIndex(index)
    },

    next(): void {
      goToIndex(state.index + step())
    },

    prev(): void {
      goToIndex(state.index - step())
    },

    // anchor 是给渲染层做「以光标为中心缩放」用的，状态机只记倍率
    setZoom(zoom: number, _anchor?: { x: number; y: number }): void {
      const next = clampZoom(zoom)
      if (next === state.zoom) return
      update({ zoom: next })
    },

    toggleDoublePage(): void {
      update({ doublePage: !state.doublePage })
    },

    permille(): number {
      return permilleFromPage(state.index, state.pageCount)
    },

    preloadWindow(radius?: number): number[] {
      const resolved =
        radius === undefined || !Number.isFinite(radius)
          ? DEFAULT_PRELOAD_RADIUS
          : Math.max(0, Math.trunc(radius))
      const pages: number[] = []
      if (pageCount <= 0) return pages
      pages.push(state.index)
      for (let distance = 1; distance <= resolved; distance += 1) {
        const before = state.index - distance
        const after = state.index + distance
        if (before >= 0) pages.push(before)
        if (after < pageCount) pages.push(after)
      }
      return pages
    },
  }
}
