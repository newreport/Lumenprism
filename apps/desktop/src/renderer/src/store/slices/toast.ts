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
  /** 旧字段保留为空数组，读取方无需改；真正渲染统一走 overlayToasts。 */
  toasts: ToastMessage[]
  pushToast(text: string, tone?: ToastMessage['tone'], actions?: ToastMessage['actions']): void
  dismissToast(id: number): void
}

const TONE_MAP = {
  info: 'neutral',
  success: 'success',
  warning: 'warning',
  error: 'danger'
} as const

export const createToastSlice: StateCreator<AppState, [], [], ToastSlice> = (_set, get) => ({
  toasts: [],

  pushToast(text, tone = 'info', actions) {
    // 只把真的带回调的菜单项转成 toast 动作；回调由注册表接手，store 只落 id
    const mapped = (actions ?? []).flatMap((action) =>
      typeof action.onSelect === 'function'
        ? [{ label: action.label, onAction: action.onSelect }]
        : []
    )
    get().pushOverlayToast(text, {
      tone: TONE_MAP[tone] ?? 'neutral',
      duration: mapped.length > 0 ? 6000 : 3200,
      actions: mapped
    })
  },

  dismissToast(id) {
    get().dismissOverlayToast(`legacy-toast-${id}`)
  }
})
