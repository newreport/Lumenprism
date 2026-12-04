import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(',')

export function getFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) => {
    if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') return false
    if (element.tabIndex < 0) return false
    return true
  })
}

/** 归还焦点。独立导出，verify:navigation 用一个假元素就能断言「关闭后焦点回到原处」。 */
export function restoreFocus(element: HTMLElement | null): void {
  if (element && typeof element.focus === 'function') element.focus({ preventScroll: true })
}

interface FocusTrapOptions {
  active: boolean
  containerRef: RefObject<HTMLElement>
  onEscape?: () => void
  /** 默认 true：关闭时把焦点还给打开浮层前的元素。 */
  restore?: boolean
}

/**
 * 模态浮层的键盘契约：
 * - 打开时记住 previousFocus，把焦点送进容器；
 * - Tab / Shift+Tab 在容器内循环，不允许跑到背景；
 * - Esc 只关最上层（由调用方保证 onEscape 指向栈顶）；
 * - 卸载时归还焦点。
 */
export function useFocusTrap({ active, containerRef, onEscape, restore = true }: FocusTrapOptions): void {
  const escapeRef = useRef(onEscape)
  escapeRef.current = onEscape

  useEffect(() => {
    if (!active || typeof document === 'undefined') return
    const container = containerRef.current
    if (!container) return

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const first = container.querySelector<HTMLElement>('[data-autofocus]') ?? getFocusable(container)[0] ?? container
    first.focus({ preventScroll: true })

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        escapeRef.current?.()
        return
      }
      if (event.key !== 'Tab') return
      const focusables = getFocusable(container)
      if (focusables.length === 0) {
        event.preventDefault()
        container.focus({ preventScroll: true })
        return
      }
      const head = focusables[0]!
      const tail = focusables[focusables.length - 1]!
      const current = document.activeElement
      if (event.shiftKey && (current === head || !container.contains(current))) {
        event.preventDefault()
        tail.focus({ preventScroll: true })
      } else if (!event.shiftKey && (current === tail || !container.contains(current))) {
        event.preventDefault()
        head.focus({ preventScroll: true })
      }
    }

    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      if (restore) restoreFocus(previous)
    }
  }, [active, containerRef, restore])
}

interface DismissOptions {
  active: boolean
  containerRef: RefObject<HTMLElement>
  onDismiss: () => void
}

/** 非模态浮层（Menu / Popover）：点外关闭，Esc 关闭；不抢焦点循环。 */
export function useDismissable({ active, containerRef, onDismiss }: DismissOptions): void {
  const dismissRef = useRef(onDismiss)
  dismissRef.current = onDismiss

  useEffect(() => {
    if (!active || typeof document === 'undefined') return
    const onPointerDown = (event: PointerEvent): void => {
      const container = containerRef.current
      if (container && event.target instanceof Node && container.contains(event.target)) return
      dismissRef.current()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      dismissRef.current()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [active, containerRef])
}
