/**
 * Slice：toast 通知。
 *
 * 其它所有 slice 都通过 `get().pushToast` 报错 / 报成功，所以它必须最先可用
 * （组合顺序上放第一个，虽然 zustand 对顺序无要求 —— 写在最前面是给读代码的人看的）。
 */

import type { StateCreator } from 'zustand'
import type { AppState } from '../appStore'
import type { ToastMessage } from '../types'

export interface ToastSlice {
  toasts: ToastMessage[]
  pushToast(text: string, tone?: ToastMessage['tone'], actions?: ToastMessage['actions']): void
  dismissToast(id: number): void
}

let toastSeed = 0
/** 无操作按钮的提示停留时间 */
const TOAST_TTL_MS = 3200
/** 带操作按钮（如「改判」）的提示停留久一点，让用户来得及点 */
const TOAST_ACTION_TTL_MS = 6000

export const createToastSlice: StateCreator<AppState, [], [], ToastSlice> = (set, get) => ({
  toasts: [],

  pushToast(text, tone = 'info', actions) {
    toastSeed += 1
    const id = toastSeed
    set({ toasts: [...get().toasts, { id, text, tone, actions }] })
    window.setTimeout(() => {
      get().dismissToast(id)
    }, actions && actions.length > 0 ? TOAST_ACTION_TTL_MS : TOAST_TTL_MS)
  },

  dismissToast(id) {
    set({ toasts: get().toasts.filter((item) => item.id !== id) })
  }
})
