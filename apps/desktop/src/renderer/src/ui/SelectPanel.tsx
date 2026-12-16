import { useEffect, useRef } from 'react'
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/cn'
import { useLayoutTier } from '@/lib/useLayoutTier'
import { Icon } from './icons'
import type { SelectOption } from './Select'

export interface SelectPanelProps {
  /** listbox 元素 id，供触发器 aria-controls / aria-activedescendant 引用。 */
  listboxId: string
  /** 与触发器一致的可访问名称。 */
  label: string
  options: readonly SelectOption[]
  /** 当前选中值（决定 aria-selected / data-selected）。 */
  selectedValue: string
  /** 键盘 / 鼠标高亮项下标；null 表示无高亮。 */
  activeIndex: number | null
  panelRef: RefObject<HTMLDivElement>
  /** 生成 option id（useId 前缀，避免手写 id 冲突）。 */
  optionId: (index: number) => string
  /** 鼠标点击 / Enter 确认。 */
  onSelect: (value: string) => void
  /** 鼠标悬停移动高亮（不抢焦点，焦点始终留在触发器）。 */
  onActiveIndexChange: (index: number) => void
  /** 相对触发器的展开方向：down 向下，up 空间不足时向上翻。 */
  placement?: 'down' | 'up'
  /** 触控档底部 sheet 下滑关闭 / 遮罩关闭。 */
  onDismiss?: () => void
}

/**
 * 自绘下拉浮层：WAI-ARIA listbox / option。
 *
 * 固定主题钩子（主题 CSS 可直接覆盖，勿改类名 / 属性名）：
 * - 面板：`.lp-select-panel[data-lp-popover="select"]`
 * - 选项：`.lp-select-option[data-selected][data-active]`
 *
 * 选项文本只渲染 `option.label` 本身（外加一个无文本的勾选图标），
 * 不拼序号 / 装饰字符，QA 按文本断言时与旧原生 option 完全一致。
 *
 * compact / medium：portal 到 body 的底部 sheet（标题固定、选项区滚动、
 * 把手下滑关闭、遮罩点击关闭）；expanded 仍是相对触发器的绝对定位浮层。
 */
export function SelectPanel({
  listboxId,
  label,
  options,
  selectedValue,
  activeIndex,
  panelRef,
  optionId,
  onSelect,
  onActiveIndexChange,
  placement = 'down',
  onDismiss
}: SelectPanelProps): JSX.Element {
  const tier = useLayoutTier()
  const touch = tier !== 'expanded'
  const dragRef = useRef<{ startY: number; delta: number } | null>(null)

  // 高亮项变化时只滚动面板自身，不带动外层页面滚动。
  useEffect(() => {
    const panel = panelRef.current
    if (!panel || activeIndex === null) return
    const active = panel.querySelector<HTMLElement>(`[data-option-index="${activeIndex}"]`)
    if (!active) return
    const panelRect = panel.getBoundingClientRect()
    const optionRect = active.getBoundingClientRect()
    if (optionRect.top < panelRect.top) {
      panel.scrollTop -= panelRect.top - optionRect.top
    } else if (optionRect.bottom > panelRect.bottom) {
      panel.scrollTop += optionRect.bottom - panelRect.bottom
    }
  }, [activeIndex, panelRef])

  const optionNodes = options.map((option, index) => {
    const selected = option.value === selectedValue
    const active = index === activeIndex
    const disabled = option.disabled === true
    return (
      <div
        key={option.value}
        id={optionId(index)}
        role="option"
        aria-selected={selected}
        aria-disabled={disabled || undefined}
        data-option-index={index}
        data-selected={selected ? 'true' : undefined}
        data-active={active ? 'true' : undefined}
        data-disabled={disabled ? 'true' : undefined}
        tabIndex={-1}
        title={option.label}
        onMouseEnter={() => {
          if (!disabled) onActiveIndexChange(index)
        }}
        // 鼠标按下时阻止默认焦点转移：combobox 模式焦点留在触发器，
        // 高亮由 aria-activedescendant 表达。
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (!disabled) onSelect(option.value)
        }}
        className={cn(
          'lp-select-option flex h-8 w-full cursor-pointer items-center gap-2 rounded-control px-2 text-left text-callout',
          disabled
            ? 'cursor-not-allowed opacity-40'
            : 'text-ink-700 hover:bg-fill data-[active]:bg-fill data-[active]:text-ink-900',
          selected && !disabled && 'font-semibold text-ink-900'
        )}
      >
        <span className="flex w-4 shrink-0 justify-center text-ink-400">
          {selected ? <Icon name="check" size={16} /> : null}
        </span>
        <span className="min-w-0 flex-1 truncate">{option.label}</span>
      </div>
    )
  })

  if (touch) {
    const onHandlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
      dragRef.current = { startY: event.clientY, delta: 0 }
      event.currentTarget.setPointerCapture?.(event.pointerId)
    }
    const onHandlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
      const state = dragRef.current
      if (state === null) return
      state.delta = Math.max(0, event.clientY - state.startY)
      if (panelRef.current) {
        panelRef.current.style.transform = `translate3d(0, ${state.delta}px, 0)`
      }
    }
    const endHandleDrag = (): void => {
      const state = dragRef.current
      if (state === null) return
      dragRef.current = null
      if (panelRef.current) panelRef.current.style.transform = ''
      if (state.delta > 120) onDismiss?.()
    }

    return createPortal(
      <div className="lp-select-sheet-root fixed inset-0 z-50" data-lp-select-sheet>
        <button
          type="button"
          aria-label={label}
          tabIndex={-1}
          className="absolute inset-0 bg-scrim/40"
          onClick={() => onDismiss?.()}
        />
        <div
          ref={panelRef}
          id={listboxId}
          role="listbox"
          aria-label={label}
          data-lp-popover="select"
          data-lp-scroll
          className={cn(
            /* 触控档底部弹层：高度跟 `--lp-vh` 实测值走（第十五批：手机树不许用 dvh）。 */
            'lp-select-panel lp-select-sheet absolute inset-x-0 bottom-0 flex max-h-[calc(var(--lp-vh)*0.6)] flex-col',
            'overflow-y-auto overscroll-contain rounded-t-sheet border-2 border-ink-900 bg-surface shadow-l2'
          )}
        >
          <div className="lp-select-sheet-header sticky top-0 z-10 bg-surface">
            <div
              className="lp-select-sheet-handle mx-auto mb-1 mt-2 h-1 w-9 touch-none rounded-full bg-fill-strong"
              onPointerDown={onHandlePointerDown}
              onPointerMove={onHandlePointerMove}
              onPointerUp={endHandleDrag}
              onPointerCancel={endHandleDrag}
            />
            <p className="px-4 pb-2 pt-1 text-callout font-semibold text-ink-900">{label}</p>
          </div>
          <div className="p-1">{optionNodes}</div>
        </div>
      </div>,
      document.body
    )
  }

  return (
    <div
      ref={panelRef}
      id={listboxId}
      role="listbox"
      aria-label={label}
      data-lp-popover="select"
      data-lp-scroll
      className={cn(
        'lp-select-panel absolute left-0 z-50 w-full overflow-y-auto overscroll-contain',
        // 约 8 个 h-8 选项 + 面板 p-1；超过即面板内滚动。
        'max-h-[264px] rounded-panel border-2 border-ink-900 bg-surface p-1 shadow-l2',
        placement === 'up' ? 'bottom-full mb-1' : 'top-full mt-1'
      )}
    >
      {optionNodes}
    </div>
  )
}
