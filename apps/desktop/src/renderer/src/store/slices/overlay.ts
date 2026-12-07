/**
 * Slice：浮层栈。
 *
 * 浮层是「后进先出」的：Menu / Popover / Sheet / Dialog 全走同一条栈，
 * Esc 只关栈顶，避免一次把设置抽屉和确认框一起关掉。
 *
 * ★ store 只存纯数据：不存 DOM，也不存函数（可快照 / 可序列化 / verify 能直接调）。
 * 打开浮层时的焦点由 `OverlayHost` 在挂载时捕获、卸载时还回去；
 * toast 上的动作只存注册表 id，点了再回表取函数。
 */
import type { StateCreator } from 'zustand'
import type { AppState } from '../appStore'
import type { AnchorPoint, MenuItem, ToastAction, ToastActionInput, ToastMessage, ToastTone } from '../../ui/types'
import { registerToastAction, releaseToastAction } from '../../lib/toastActions'

export type OverlayKind = 'menu' | 'popover' | 'sheet' | 'dialog'

export interface OverlayEntry {
  id: string
  kind: OverlayKind
  /** 内容 id：OverlayHost 用它查注册表；Menu 也可直接用 items。 */
  content: string
  label?: string
  description?: string
  anchor?: AnchorPoint
  items?: MenuItem[]
  tone?: 'default' | 'danger'
  side?: 'bottom' | 'right'
  width?: number
}

export type OverlayInput = Omit<OverlayEntry, 'id'> & { id?: string }

let overlaySeq = 0
let toastSeq = 0
const MAX_STACK = 8
const MAX_TOASTS = 3

/** 纯函数：栈顶追加，超过 8 层丢最老的，避免错误递归把内存撑爆。 */
export function pushOverlayEntry(stack: OverlayEntry[], entry: OverlayEntry): OverlayEntry[] {
  return [...stack, entry].slice(-MAX_STACK)
}

/** 纯函数：移除指定项；不传 id 时移除栈顶。 */
export function popOverlayEntry(stack: OverlayEntry[], id?: string): OverlayEntry[] {
  if (stack.length === 0) return stack
  if (!id) return stack.slice(0, -1)
  return stack.filter((entry) => entry.id !== id)
}

export interface OverlaySlice {
  overlays: OverlayEntry[]
  overlayToasts: ToastMessage[]
  pushOverlay(entry: OverlayInput): string
  popOverlay(id?: string): void
  clearOverlays(): void
  pushOverlayToast(
    message: string,
    options?: { tone?: ToastTone; duration?: number; action?: ToastActionInput; actions?: ToastActionInput[] }
  ): string
  dismissOverlayToast(id: string): void
}

export const createOverlaySlice: StateCreator<AppState, [], [], OverlaySlice> = (set, get) => ({
  overlays: [],
  overlayToasts: [],

  pushOverlay(entry) {
    overlaySeq += 1
    const id = entry.id ?? `overlay-${overlaySeq}`
    set({ overlays: pushOverlayEntry(get().overlays, { ...entry, id }) })
    return id
  },

  popOverlay(id) {
    set({ overlays: popOverlayEntry(get().overlays, id) })
  },

  clearOverlays() {
    set({ overlays: [] })
  },

  pushOverlayToast(message, options) {
    toastSeq += 1
    const toStored = (input: ToastActionInput): ToastAction => ({
      label: input.label,
      actionId: registerToastAction(input.onAction)
    })
    const toast: ToastMessage = {
      id: `overlay-toast-${toastSeq}`,
      message,
      tone: options?.tone ?? 'neutral',
      duration: options?.duration ?? 4000,
      action: options?.action === undefined ? undefined : toStored(options.action),
      actions: options?.actions?.map(toStored)
    }
    set({ overlayToasts: [...get().overlayToasts, toast].slice(-MAX_TOASTS) })
    return toast.id
  },

  dismissOverlayToast(id) {
    // 关掉的提示要把没执行的动作从注册表里摘掉，否则闭包会一直挂着
    const toast = get().overlayToasts.find((item) => item.id === id)
    if (toast?.action !== undefined) releaseToastAction(toast.action.actionId)
    for (const action of toast?.actions ?? []) releaseToastAction(action.actionId)
    set({ overlayToasts: get().overlayToasts.filter((item) => item.id !== id) })
  }
})
