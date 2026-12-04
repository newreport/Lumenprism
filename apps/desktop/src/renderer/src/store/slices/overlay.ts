/**
 * Slice：浮层栈。
 *
 * 浮层是「后进先出」的：Menu / Popover / Sheet / Dialog 全走同一条栈，
 * Esc 只关栈顶，避免一次把设置抽屉和确认框一起关掉。
 *
 * 每一项都记录打开时的 `returnFocus`；关闭由 OverlayHost 负责把焦点还回去
 * （store 不碰 DOM，保证纯数据、可被 verify 直接调用）。
 */
import type { StateCreator } from 'zustand'
import type { AppState } from '../appStore'
import type { AnchorPoint, MenuItem, ToastMessage, ToastTone } from '../../ui/types'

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
  returnFocus?: HTMLElement | null
}

export type OverlayInput = Omit<OverlayEntry, 'id' | 'returnFocus'> & {
  id?: string
  returnFocus?: HTMLElement | null
}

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
  pushOverlayToast(message: string, options?: { tone?: ToastTone; duration?: number; action?: ToastMessage['action']; actions?: ToastMessage['actions'] }): string
  dismissOverlayToast(id: string): void
}

export const createOverlaySlice: StateCreator<AppState, [], [], OverlaySlice> = (set, get) => ({
  overlays: [],
  overlayToasts: [],

  pushOverlay(entry) {
    overlaySeq += 1
    const id = entry.id ?? `overlay-${overlaySeq}`
    const returnFocus =
      entry.returnFocus !== undefined
        ? entry.returnFocus
        : typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
    set({ overlays: pushOverlayEntry(get().overlays, { ...entry, id, returnFocus }) })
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
    const toast: ToastMessage = {
      id: `overlay-toast-${toastSeq}`,
      message,
      tone: options?.tone ?? 'neutral',
      duration: options?.duration ?? 4000,
      action: options?.action,
      actions: options?.actions
    }
    set({ overlayToasts: [...get().overlayToasts, toast].slice(-MAX_TOASTS) })
    return toast.id
  },

  dismissOverlayToast(id) {
    set({ overlayToasts: get().overlayToasts.filter((toast) => toast.id !== id) })
  }
})
