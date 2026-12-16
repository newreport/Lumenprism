/**
 * 渲染进程可见的全局类型。
 *
 * `reader` 的形状必须与渲染层（src/renderer/src/env.d.ts）指向同一个类型，
 * 否则 interface 合并会触发 TS2717。渲染层当前 import 的是 ReaderApiExposed，
 * 这里保持一致；若哪天要回到纯 ReaderApi，两处必须同时改。
 *
 * 最大化状态事件是运行时加法能力：ReaderApi 契约不变，
 * 需类型时用 ReaderApiExposed 的 window.onMaximizedChange。
 */

import type { ReaderApi } from '../shared/ipc'

/** 加法扩展（可选使用，不属于契约） */
export interface ReaderWindowApi extends ReaderApi['window'] {
  onMaximizedChange(listener: (maximized: boolean) => void): () => void
  onOpenSettings(listener: () => void): () => void
}

export interface ReaderApiExposed extends ReaderApi {
  window: ReaderWindowApi
}

declare global {
  interface Window {
    reader: ReaderApi
  }
}

export {}
