import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { IconButton } from '@/ui'
import { useTouchLayout } from '@/lib/useLayoutTier'

export interface ReaderPanelTabItem<K extends string = string> {
  key: K
  label: string
  testId?: string
}

/**
 * 左右停靠面板（规格 4.11.1 / 4.11.5 / 4.11.6）。
 *
 * expanded（≥1024）：正常流里的 320px 列，打开时正文宽度真的变窄，关闭恢复；
 * 同一时刻只允许挂载一个，宿主由调用方保证。
 *
 * compact / medium（触控档）：由 mobile-reader.css / responsive-reader.css 改成
 * **底部抽屉 drawer**（fixed、不挤压正文、最高 60dvh、顶部拖拽把手）。把手原生
 * pointer 事件拖拽高度：向下拖过起始高度 25%（或快速甩下，速度 >0.6px/ms）
 * 即关闭，松手保留拖到的高度；点背景遮罩 / Esc 也可关闭。页签在抽屉底部横滑。
 * 图钉在触控档不再表示「停靠挤压」，降级为「记住上次展开的 side」：
 * `data-lp-panel-docked` 在触控档取 side（left/right），expanded 仍为
 * true/false（桌面断言不变）。
 *
 * 关闭后焦点回到打开面板的触发按钮（仅当它仍在文档里）。
 */
export function ReaderPanelHost<K extends string = string>({
  side,
  title,
  closeLabel,
  onClose,
  tabs,
  activeTab,
  onTabChange,
  pinned,
  pinLabel,
  onTogglePin,
  footer,
  children,
  testId,
  scroll = true
}: {
  side: 'left' | 'right'
  title: string
  closeLabel: string
  onClose(): void
  tabs?: ReadonlyArray<ReaderPanelTabItem<K>>
  activeTab?: K
  onTabChange?(key: K): void
  pinned?: boolean
  pinLabel?: string
  onTogglePin?(): void
  footer?: ReactNode
  children: ReactNode
  testId?: string
  /** 缩略图这类自带滚动容器的页签传 false，避免双滚动条。 */
  scroll?: boolean
}): JSX.Element {
  const hasTabs = tabs !== undefined && tabs.length > 0
  const touch = useTouchLayout()

  /* 打开瞬间记录焦点（顶栏触发按钮），卸载时归还。
     从「⋯」收纳菜单里点条目打开时，菜单项会随菜单一起卸载，
     因此把焦点改记到菜单所属的 ⋯ 触发钮上。 */
  const triggerRef = useRef<Element | null>(null)
  useEffect(() => {
    const active = document.activeElement
    let trigger: Element | null = active
    if (active instanceof HTMLElement) {
      const menu = active.closest(
        '[data-lp-reader-compact-menu],[data-lp-reader-more-menu],[data-lp-novel-more]'
      )
      if (menu !== null) {
        const owner =
          menu.closest('[data-lp-reader-slot="actions"],[data-lp-novel-more]') ?? menu.parentElement
        const toggle = owner?.querySelector<HTMLElement>(
          '[data-lp-reader-action="compact-more"],[data-lp-reader-action="left-panel"],[data-lp-reader-action="right-panel"],button[aria-expanded]'
        )
        if (toggle) trigger = toggle
      }
    }
    triggerRef.current = trigger
    return () => {
      const trigger = triggerRef.current
      if (
        trigger instanceof HTMLElement &&
        trigger.isConnected &&
        !trigger.closest('[data-lp-reader-panel]') &&
        trigger.closest('[data-lp-reader-topbar],[data-lp-reader-hud],[data-lp-reader-bottombar]')
      ) {
        trigger.focus()
      }
    }
  }, [])

  /*
   * 拖拽把手（原生 pointer 事件 + setPointerCapture）：
   * 向下拖 = 降低抽屉高度，最大 70dvh；松手时高度低于关闭阈值（或快速甩下）
   * 即关闭，否则保留拖到的高度。拖到接近 0 又没到阈值时回弹默认高度。
   */
  const panelRef = useRef<HTMLElement | null>(null)
  const [sheetHeight, setSheetHeight] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{
    id: number
    startY: number
    startHeight: number
    lastY: number
    lastT: number
  } | null>(null)
  // 发生过明显拖动时，吞掉浏览器在 pointerup 后补发的 click，避免松手误关。
  const suppressHandleClickRef = useRef(false)

  const maxSheetHeight = (): number => {
    const viewport = window.visualViewport?.height ?? window.innerHeight
    // 手机抽屉最高 60vh（契约）；CSS 侧 mobile-reader.css 同步写 60dvh。
    return viewport * 0.6
  }

  const onHandlePointerDown = (event: React.PointerEvent<HTMLButtonElement>): void => {
    if (!touch) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      id: event.pointerId,
      startY: event.clientY,
      startHeight: panelRef.current?.getBoundingClientRect().height ?? 0,
      lastY: event.clientY,
      lastT: event.timeStamp
    }
    setDragging(true)
  }
  const onHandlePointerMove = (event: React.PointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current
    if (drag === null || drag.id !== event.pointerId) return
    const next = Math.min(
      maxSheetHeight(),
      Math.max(0, drag.startHeight - (event.clientY - drag.startY))
    )
    drag.lastY = event.clientY
    drag.lastT = event.timeStamp
    setSheetHeight(next)
  }
  const finishHandleDrag = (event: React.PointerEvent<HTMLButtonElement>, cancelled: boolean): void => {
    const drag = dragRef.current
    if (drag === null || drag.id !== event.pointerId) return
    dragRef.current = null
    setDragging(false)
    // 直接按位移算最终高度，不依赖最后一次 pointermove 的 state 是否已提交。
    const height = Math.min(
      maxSheetHeight(),
      Math.max(0, drag.startHeight - (event.clientY - drag.startY))
    )
    const draggedDown = drag.startHeight - height
    const idle = event.timeStamp - drag.lastT
    const velocity = idle > 80 ? 0 : (event.clientY - drag.lastY) / Math.max(1, idle)
    // 关闭阈值：向下拖过抽屉起始高度的 25%，或快速下甩（速度 > 0.6 px/ms）。
    if (!cancelled && (draggedDown >= drag.startHeight * 0.25 || velocity > 0.6)) {
      onClose()
      return
    }
    // 取消拖拽，或拖了一段但未到关闭阈值：回弹到 CSS 默认高度。
    // 纯点按把手（位移 ≤8px）不重置，避免无谓的高度 state 写入。
    if (cancelled || draggedDown > 8) setSheetHeight(null)
    if (event.clientY - drag.startY > 8) {
      suppressHandleClickRef.current = true
      window.setTimeout(() => {
        suppressHandleClickRef.current = false
      }, 0)
    }
  }
  const onHandlePointerUp = (event: React.PointerEvent<HTMLButtonElement>): void =>
    finishHandleDrag(event, false)
  const onHandlePointerCancel = (event: React.PointerEvent<HTMLButtonElement>): void =>
    finishHandleDrag(event, true)

  /* Esc 关闭抽屉：输入框聚焦时把 Esc 留给输入框（失焦 / 取消），
     有模态对话框（批注 / OCR / 整理等）打开时也不抢 Esc。 */
  useEffect(() => {
    if (!touch) return undefined
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      const target = event.target as HTMLElement | null
      if (
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if (document.querySelector('[role="dialog"]') !== null) return
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [touch, onClose])

  return (
    <>
      {touch ? (
        <div
          data-lp-panel-backdrop
          aria-hidden="true"
          className="fixed inset-0 z-50 bg-ink-900/40"
          onClick={onClose}
        />
      ) : null}
      <aside
        ref={panelRef}
        data-lp-reader-panel={side}
        data-lp-reader-panel-pinned={pinned === true ? 'true' : 'false'}
        data-lp-panel-mode={touch ? 'drawer' : 'dock'}
        data-lp-panel-docked={touch ? side : pinned === true ? 'true' : 'false'}
        data-testid={testId}
        style={
          touch
            ? {
                height: sheetHeight !== null ? `${sheetHeight}px` : undefined,
                transition: dragging ? 'none' : undefined
              }
            : undefined
        }
        className={cn(
          'flex h-full w-[320px] shrink-0 flex-col bg-surface text-ink-900',
          side === 'left' ? 'border-r-2 border-ink-900' : 'border-l-2 border-ink-900'
        )}
      >
      {/* 触控档底部抽屉的拖拽把手（桌面隐藏，CSS 控制） */}
      <button
        type="button"
        data-lp-panel-handle
        aria-label={closeLabel}
        title={closeLabel}
        onPointerDown={onHandlePointerDown}
        onPointerMove={onHandlePointerMove}
        onPointerUp={onHandlePointerUp}
        onPointerCancel={onHandlePointerCancel}
        onClick={() => {
          // 明显拖动后的补发 click 吞掉；纯点按把手 = 关闭。
          if (suppressHandleClickRef.current) {
            suppressHandleClickRef.current = false
            return
          }
          onClose()
        }}
        className="lp-panel-handle"
      >
        <span className="lp-panel-handle-bar" aria-hidden="true" />
      </button>

      <div className="flex h-10 shrink-0 items-center justify-between gap-1 border-b-2 border-ink-900 px-2">
        <p className="truncate px-1 text-caption font-semibold text-ink-500">{title}</p>
        <span className="flex shrink-0 items-center gap-0.5">
          {onTogglePin !== undefined ? (
            <IconButton
              icon="pin"
              label={pinLabel ?? ''}
              title={pinLabel ?? ''}
              size="sm"
              variant={pinned === true ? 'solid' : 'quiet'}
              active={pinned === true}
              data-testid={side === 'right' ? 'reader-panel-pin' : 'reader-panel-pin-left'}
              onClick={onTogglePin}
            />
          ) : null}
          <IconButton
            icon="close"
            label={closeLabel}
            title={closeLabel}
            size="sm"
            variant="quiet"
            data-testid={side === 'left' ? 'reader-panel-close' : 'reader-panel-close-right'}
            onClick={onClose}
          />
        </span>
      </div>

      {hasTabs ? (
        <div
          role="tablist"
          data-lp-panel-tabs
          aria-label={title}
          className="flex h-10 shrink-0 items-stretch gap-0.5 overflow-x-auto border-b-2 border-ink-900 px-1"
        >
          {tabs.map((tab) => {
            const selected = tab.key === activeTab
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={tab.testId}
                data-panel-tab={tab.key}
                onClick={() => onTabChange?.(tab.key)}
                className={cn(
                  'shrink-0 border-b-2 px-2 text-caption font-semibold transition-colors',
                  selected
                    ? 'border-ink-900 bg-accent text-accent-contrast'
                    : 'border-transparent text-ink-500 hover:bg-cream hover:text-ink-900'
                )}
              >
                {tab.label}
              </button>
            )
          })}
        </div>
      ) : null}

      <div
        data-lp-scroll
        className={cn(
          'lp-hide-scrollbar min-h-0 flex-1',
          scroll ? 'overflow-y-auto p-3' : 'flex flex-col overflow-hidden p-2'
        )}
      >
        {children}
      </div>
      {footer !== undefined ? (
        <div className="shrink-0 border-t-2 border-ink-900/15 px-3 py-2 text-caption font-semibold tabular-nums text-ink-500">
          {footer}
        </div>
      ) : null}
      </aside>
    </>
  )
}
