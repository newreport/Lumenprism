/**
 * Web 客户端「只读模式」标志（第二十批 WP-E）。
 *
 * 真值在主进程：设置 `webAccessMode: 'full' | 'readonly'`，服务端在
 * `main/web/dispatch.ts` 对 invoke/send 做权威拦截。本模块只负责把状态
 * 同步到渲染层，供三棵树（桌面 / 手机 / 平板）隐藏、禁用写操作与显示徽标：
 *
 * - `isWebReadOnly()`：非 React 代码（如 IPC 封装、事件回调）同步读取；
 * - `useWebReadOnly()`：组件订阅，状态变化自动重渲；
 * - `refreshWebReadOnly()`：挂载 / 窗口重新聚焦 / 可见时拉一次 `webServer.status()`，
 *   覆盖「桌面端在服务运行中切换权限」的运行期变化；
 * - 状态变化时在 `<html>` 上写 `data-lp-web-readonly="true|false"`，
 *   供 CSS 与触控树（`features/mobile`、`features/tablet`，另一子代理维护）挂样式。
 *
 * 桌面 Electron 窗口永远不是只读（`isWebMode()` 为 false），本模块恒返回 false。
 */

import { useSyncExternalStore } from 'react'
import { isWebMode } from './webMode'

const HTML_ATTR = 'data-lp-web-readonly'

let readOnly = false
let started = false
const listeners = new Set<() => void>()

function emitChange(): void {
  for (const listener of listeners) listener()
}

function applyToDom(value: boolean): void {
  if (typeof document === 'undefined') return
  if (value) document.documentElement.setAttribute(HTML_ATTR, 'true')
  else document.documentElement.removeAttribute(HTML_ATTR)
}

/** 同步读取当前是否只读（非 React 场景）。 */
export function isWebReadOnly(): boolean {
  return readOnly
}

/** 模块内部 / 主进程事件更新只读状态；相同值不触发重渲。 */
export function setWebReadOnly(value: boolean): void {
  const next = value === true
  if (next === readOnly) return
  readOnly = next
  applyToDom(next)
  emitChange()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * React hook：只读模式下返回 true。
 * 触控两棵树直接消费本 hook 做写操作禁用 / 隐藏与「只读模式」徽标。
 */
export function useWebReadOnly(): boolean {
  return useSyncExternalStore(subscribe, () => readOnly, () => false)
}

/**
 * 从主进程拉取最新状态。仅 Web 模式发请求；失败时保留当前值（首帧默认 false，
 * 服务端拦截仍是最终防线）。返回最新值。
 */
export async function refreshWebReadOnly(): Promise<boolean> {
  if (!isWebMode()) {
    setWebReadOnly(false)
    return false
  }
  try {
    const status = await window.reader.webServer.status()
    setWebReadOnly(status?.readOnly === true)
  } catch {
    // 网络 / 登录失效等：保留已知状态，不在这里弹错误（桥已有统一处理）。
  }
  return readOnly
}

/**
 * 启动状态同步：挂载时拉一次，并在窗口重新可见 / 聚焦时刷新。
 * 幂等：重复调用只注册一次监听。
 */
export function startWebReadOnlySync(): void {
  if (started || typeof window === 'undefined') return
  started = true
  if (!isWebMode()) return
  void refreshWebReadOnly()
  const onVisible = (): void => {
    if (document.visibilityState === 'visible') void refreshWebReadOnly()
  }
  window.addEventListener('focus', () => void refreshWebReadOnly())
  document.addEventListener('visibilitychange', onVisible)
}
