import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { useLayoutTier } from '@/lib/useLayoutTier'
import { IconButton } from './IconButton'
import { useFocusTrap } from './focus'

export interface DialogProps {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  children?: ReactNode
  actions?: ReactNode
  /** alertdialog 用于删除 / 覆盖这类不可逆确认。 */
  tone?: 'default' | 'danger'
  closeLabel: string
  dismissOnBackdrop?: boolean
  /** 栈下层保持挂载但不可交互；只有栈顶为 true。 */
  interactive?: boolean
  testId?: string
}

/**
 * 对话框：模态焦点陷阱 + Esc + 归还焦点。
 * 关闭按钮永远存在；危险操作不默认聚焦「确认」，避免回车误触。
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  actions,
  tone = 'default',
  closeLabel = 'Close',
  dismissOnBackdrop = true,
  interactive = true,
  testId
}: DialogProps): JSX.Element | null {
  const panel = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const tier = useLayoutTier()
  const compact = tier === 'compact'
  // compact / medium 都是底部 sheet：把手拖拽、安全区与 60dvh 上限在两档生效。
  const touch = tier !== 'expanded'
  // 内容超过 85dvh 时切全屏（阈值判定只在 compact；expanded 不挂任何样式）。
  const [fullscreen, setFullscreen] = useState(false)
  const drag = useRef<{ startY: number; delta: number; active: boolean } | null>(null)
  useFocusTrap({ active: open && interactive, containerRef: panel, onEscape: onClose })

  useEffect(() => {
    if (!root.current) return
    if (interactive) root.current.removeAttribute('inert')
    else root.current.setAttribute('inert', '')
  }, [interactive])

  // 用 body 的自然滚动高度与 85dvh 下可用高度比较，避免「全屏后又缩回」的抖动：
  // scrollHeight 不随 body 自身高度变化，所以结果只取决于内容量。
  useLayoutEffect(() => {
    if (!open || !compact) {
      setFullscreen(false)
      return
    }
    const panelNode = panel.current
    const bodyNode = body.current
    if (!panelNode || !bodyNode) return
    const evaluate = (): void => {
      const header = panelNode.querySelector<HTMLElement>('[data-lp-dialog-header]')
      const actions = panelNode.querySelector<HTMLElement>('[data-lp-dialog-actions]')
      const handle = panelNode.querySelector<HTMLElement>('[data-lp-dialog-handle]')
      const chrome =
        (header?.offsetHeight ?? 0) +
        (actions?.offsetHeight ?? 0) +
        (handle?.offsetHeight ?? 0)
      // body 上的 padding-top 计入 scrollHeight，这里不再额外加 margin。
      const available = window.innerHeight * 0.85 - chrome
      setFullscreen(bodyNode.scrollHeight > available + 1)
    }
    evaluate()
    const observer = new ResizeObserver(evaluate)
    observer.observe(bodyNode)
    window.addEventListener('resize', evaluate)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', evaluate)
    }
  }, [open, compact, children])

  // 把手下拉关闭：只在触控档生效（expanded 把手 display:none，收不到事件）。
  const onHandlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!touch) return
    drag.current = { startY: event.clientY, delta: 0, active: true }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const onHandlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const state = drag.current
    if (!state?.active) return
    state.delta = Math.max(0, event.clientY - state.startY)
    if (panel.current) {
      panel.current.style.transform = `translate3d(0, ${state.delta}px, 0)`
    }
  }
  const endHandleDrag = (): void => {
    const state = drag.current
    if (!state) return
    drag.current = null
    if (panel.current) panel.current.style.transform = ''
    if (state.delta > 120) onClose()
  }

  if (!open) return null

  return (
    <div
      ref={root}
      aria-hidden={!interactive || undefined}
      className="lp-dialog-root fixed inset-0 z-40 grid place-items-center p-page"
    >
      <button
        type="button"
        aria-label={closeLabel}
        tabIndex={-1}
        onClick={() => {
          if (dismissOnBackdrop) onClose()
        }}
        className="absolute inset-0 bg-scrim/40"
      />
      <div
        ref={panel}
        data-testid={testId}
        data-lp-dialog-full={fullscreen ? 'true' : undefined}
        data-lp-dialog-has-actions={actions ? 'true' : undefined}
        role={tone === 'danger' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={`${title}-dialog-title`}
        aria-describedby={description ? `${title}-dialog-desc` : undefined}
        tabIndex={-1}
        className={cn(
          'lp-dialog-enter lp-dialog-panel relative w-[26rem] max-w-full rounded-dialog border-2 border-ink-900 bg-surface p-5 shadow-l3',
          'focus-visible:outline-none'
        )}
      >
        <div
          data-lp-dialog-handle
          aria-hidden="true"
          className="lp-dialog-handle mx-auto mb-2 h-1 w-9 rounded-full bg-fill-strong"
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={endHandleDrag}
          onPointerCancel={endHandleDrag}
        />
        <div data-lp-dialog-header className="lp-dialog-header flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 id={`${title}-dialog-title`} className="text-title-2 text-ink-900">
              {title}
            </h2>
            {description ? (
              <p id={`${title}-dialog-desc`} className="mt-1.5 text-callout text-ink-500">
                {description}
              </p>
            ) : null}
          </div>
          <IconButton icon="close" label={closeLabel} size="sm" onClick={onClose} />
        </div>
        {children ? (
          <div ref={body} data-lp-dialog-body className="lp-dialog-body mt-4 text-body text-ink-700">
            {children}
          </div>
        ) : null}
        {actions ? (
          <div
            data-lp-dialog-actions
            className="lp-dialog-actions mt-5 flex items-center justify-end gap-2"
          >
            {actions}
          </div>
        ) : null}
      </div>
    </div>
  )
}
