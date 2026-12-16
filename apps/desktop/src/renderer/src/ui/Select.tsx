import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type {
  ChangeEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  SelectHTMLAttributes
} from 'react'
import { cn } from '@/lib/cn'
import { Icon } from './icons'
import { SelectPanel } from './SelectPanel'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

export interface SelectProps
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange' | 'size'> {
  label: string
  value: string
  onChange: (value: string) => void
  options: readonly SelectOption[]
  /** 容器 class（宽度、外边距） */
  className?: string
  /**
   * 显式声明 data-testid：JSX 允许 data-* 但函数体解构需要类型上存在。
   * 该值同时挂到隐藏原生 select 与自绘触发器（隐藏 select 在前，
   * querySelector 命中它，旧脚本的 .value / options 断言不变）。
   */
  'data-testid'?: string
}

const TYPEAHEAD_RESET_MS = 600

/**
 * 下拉：触发器按钮 + 自绘 listbox 浮层（键盘 / 读屏走 WAI-ARIA combobox）。
 *
 * 兼容旧 API：
 * - `label / value / onChange / options / className / id / disabled` 一行不改；
 * - 额外保留一个视觉隐藏（`aria-hidden` + `tabIndex={-1}` + `opacity-0`，
 *   不使用 `display:none`）的原生 `<select>`，与触发器共用同一个
 *   `data-testid` 与 `id`，承载 `value` / `<option>` 文本，并挂真实 change
 *   转发：外部脚本 `select.value = x; select.dispatchEvent(new Event('change'))`
 *   依然生效（qa-settings-smoke / qa-theme-plugin / qa-perf 依赖）。
 * - ref 仍指向隐藏原生 select（旧代码若 `ref.current.value` / `.focus()` 可用）。
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  {
    label,
    value,
    onChange,
    options,
    className,
    id,
    disabled,
    onClick,
    onKeyDown,
    autoFocus,
    multiple,
    'aria-label': ariaLabel,
    'data-testid': testId,
    ...rest
  },
  ref
) {
  const autoId = useId()
  const listboxId = `${autoId}-listbox`
  const optionId = useCallback((index: number) => `${autoId}-option-${index}`, [autoId])

  const wrapperRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const hiddenSelectRef = useRef<HTMLSelectElement | null>(null)
  const typeaheadRef = useRef<{ buffer: string; timer: ReturnType<typeof setTimeout> | null }>({
    buffer: '',
    timer: null
  })

  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const [placement, setPlacement] = useState<'down' | 'up'>('down')

  const enabledIndices = useMemo(
    () => options.map((option, index) => (option.disabled ? -1 : index)).filter((index) => index >= 0),
    [options]
  )

  const selectedIndex = useMemo(() => {
    const current = options.findIndex((option) => option.value === value)
    if (current >= 0 && !options[current]?.disabled) return current
    return enabledIndices[0] ?? -1
  }, [options, value, enabledIndices])

  const selectedLabel = useMemo(
    () => options.find((option) => option.value === value)?.label ?? '',
    [options, value]
  )

  // 合并外部 ref 与内部隐藏 select ref。
  const setSelectRef = useCallback(
    (node: HTMLSelectElement | null) => {
      hiddenSelectRef.current = node
      if (typeof ref === 'function') {
        ref(node)
      } else if (ref) {
        ;(ref as { current: HTMLSelectElement | null }).current = node
      }
    },
    [ref]
  )

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false)
    setActiveIndex(null)
    if (returnFocus) triggerRef.current?.focus({ preventScroll: true })
  }, [])

  const openPanel = useCallback(() => {
    if (disabled) return
    setOpen(true)
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : null)
  }, [disabled, selectedIndex])

  const toggle = useCallback(() => {
    if (disabled) return
    if (open) close(false)
    else openPanel()
  }, [disabled, open, close, openPanel])

  const commit = useCallback(
    (value: string) => {
      const index = options.findIndex((option) => option.value === value)
      const option = options[index]
      if (!option || option.disabled) return
      onChange(value)
      close(true)
    },
    [options, onChange, close]
  )

  const moveActive = useCallback(
    (delta: number) => {
      if (enabledIndices.length === 0) return
      setActiveIndex((current) => {
        const base = current ?? selectedIndex
        const position = enabledIndices.indexOf(base)
        let nextPosition: number
        if (position === -1) {
          nextPosition = delta > 0 ? 0 : enabledIndices.length - 1
        } else {
          nextPosition = Math.min(
            enabledIndices.length - 1,
            Math.max(0, position + delta)
          )
        }
        return enabledIndices[nextPosition] ?? null
      })
    },
    [enabledIndices, selectedIndex]
  )

  const handleTypeahead = useCallback(
    (char: string) => {
      const state = typeaheadRef.current
      if (state.timer) clearTimeout(state.timer)
      state.buffer += char.toLowerCase()
      const match = options.findIndex(
        (option) => !option.disabled && option.label.toLowerCase().startsWith(state.buffer)
      )
      if (match >= 0) {
        if (!open) setOpen(true)
        setActiveIndex(match)
      }
      state.timer = setTimeout(() => {
        state.buffer = ''
        state.timer = null
      }, TYPEAHEAD_RESET_MS)
    },
    [options, open]
  )

  // 卸载时清掉首字母缓冲定时器。
  useEffect(() => {
    return () => {
      if (typeaheadRef.current.timer) clearTimeout(typeaheadRef.current.timer)
    }
  }, [])

  // 选项列表变化（如异步语音列表到达）后，高亮不能停在失效 / 禁用项上。
  useEffect(() => {
    if (!open) return
    if (
      activeIndex === null ||
      !options[activeIndex] ||
      options[activeIndex]?.disabled
    ) {
      setActiveIndex(selectedIndex >= 0 ? selectedIndex : null)
    }
  }, [open, activeIndex, options, selectedIndex])

  // 点外部关闭（pointerdown 捕获，先于触发器 click）。
  // 触控档面板 portal 到 body，不在 wrapper 内，需要把面板自身也排除。
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const wrapper = wrapperRef.current
      if (wrapper && event.target instanceof Node && wrapper.contains(event.target)) return
      const panel = panelRef.current
      if (panel && event.target instanceof Node && panel.contains(event.target)) return
      close(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open, close])

  // 打开时按真实高度决定向上 / 向下；滚动 / 缩放时重算（面板绝对定位，
  // 会随触发器一起滚动，这里只负责视口内的翻转）。
  useLayoutEffect(() => {
    if (!open) return
    const updatePlacement = () => {
      const trigger = triggerRef.current
      const panel = panelRef.current
      if (!trigger || !panel) return
      const rect = trigger.getBoundingClientRect()
      const panelHeight = panel.offsetHeight
      const spaceBelow = window.innerHeight - rect.bottom
      const spaceAbove = rect.top
      setPlacement(
        spaceBelow < panelHeight + 8 && spaceAbove > spaceBelow ? 'up' : 'down'
      )
    }
    updatePlacement()
    window.addEventListener('resize', updatePlacement)
    window.addEventListener('scroll', updatePlacement, true)
    return () => {
      window.removeEventListener('resize', updatePlacement)
      window.removeEventListener('scroll', updatePlacement, true)
    }
  }, [open, activeIndex, options.length])

  const handleTriggerClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (event.defaultPrevented) return
    toggle()
  }

  const handleWrapperKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (disabled) return
    // 隐藏原生 select 自己的键盘事件不被自绘逻辑接管（它不可聚焦，
    // 这里只是避免外部脚本在其上派发事件时被误拦截）。
    if (event.target === hiddenSelectRef.current) return

    const key = event.key

    // Tab：关闭但不 preventDefault，让焦点自然移出触发器。
    if (key === 'Tab') {
      if (open) setOpen(false)
      return
    }

    // Esc：关闭并把焦点还给触发器。
    if (key === 'Escape') {
      if (open) {
        event.preventDefault()
        event.stopPropagation()
        close(true)
      }
      return
    }

    if (!open) {
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        event.preventDefault()
        openPanel()
        moveActive(key === 'ArrowDown' ? 1 : -1)
      } else if (key === 'Home') {
        event.preventDefault()
        openPanel()
        setActiveIndex(enabledIndices[0] ?? null)
      } else if (key === 'End') {
        event.preventDefault()
        openPanel()
        setActiveIndex(enabledIndices[enabledIndices.length - 1] ?? null)
      } else if (key === 'Enter' || key === ' ') {
        // 闭合时 Enter / Space 只负责展开；展开后再按一次才确认。
        event.preventDefault()
        openPanel()
      } else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        handleTypeahead(key)
      }
      return
    }

    switch (key) {
      case 'ArrowDown':
        event.preventDefault()
        moveActive(1)
        break
      case 'ArrowUp':
        event.preventDefault()
        moveActive(-1)
        break
      case 'Home':
        event.preventDefault()
        setActiveIndex(enabledIndices[0] ?? null)
        break
      case 'End':
        event.preventDefault()
        setActiveIndex(enabledIndices[enabledIndices.length - 1] ?? null)
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        if (activeIndex !== null) {
          const activeOption = options[activeIndex]
          if (activeOption) commit(activeOption.value)
        }
        break
      default:
        if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          handleTypeahead(key)
        }
    }
  }

  // 外部脚本对隐藏 select 赋值并派发 change 时，走真实 onChange 转发。
  const handleNativeChange = (event: ChangeEvent<HTMLSelectElement>) => {
    onChange(event.currentTarget.value)
  }

  // 程序化 click（如 QA 直接点 testid）也能展开；真实点击被 pointer-events-none
  // 挡在触发器上，不会走到这里。
  const handleHiddenClick = (event: ReactMouseEvent<HTMLSelectElement>) => {
    if (!disabled) openPanel()
    onClick?.(event)
  }

  return (
    <div
      ref={wrapperRef}
      className={cn('relative', className)}
      onKeyDown={handleWrapperKeyDown}
    >
      {/*
        兼容垫片：视觉隐藏但保留布局 / value / options / change。
        必须是 opacity-0 + absolute（不能 display:none），否则部分浏览器
        不渲染 option、外部 value 赋值与 change 派发也可能失效。
      */}
      <select
        ref={setSelectRef}
        id={id}
        value={value}
        disabled={disabled}
        multiple={multiple}
        aria-hidden="true"
        tabIndex={-1}
        data-testid={testId}
        onChange={handleNativeChange}
        onClick={handleHiddenClick}
        onKeyDown={onKeyDown}
        className="pointer-events-none absolute inset-0 h-full w-full cursor-default opacity-0"
        {...rest}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>

      <button
        type="button"
        ref={triggerRef}
        data-testid={testId}
        role="combobox"
        aria-label={ariaLabel ?? label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open && activeIndex !== null ? optionId(activeIndex) : undefined}
        disabled={disabled}
        autoFocus={autoFocus}
        onClick={handleTriggerClick}
        className={cn(
          'lp-select-trigger relative flex h-9 w-full items-center justify-between gap-2 rounded-pill border-2 border-ink-900 bg-surface',
          'pl-3 pr-9 text-callout font-semibold text-ink-900',
          'outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40'
        )}
      >
        <span className="min-w-0 flex-1 truncate text-left">{selectedLabel}</span>
        <Icon
          name="chevron-down"
          size={16}
          className={cn(
            'pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-700 transition-transform duration-hover',
            open && 'rotate-180'
          )}
        />
      </button>

      {open ? (
        <SelectPanel
          listboxId={listboxId}
          label={label}
          options={options}
          selectedValue={value}
          activeIndex={activeIndex}
          panelRef={panelRef}
          optionId={optionId}
          placement={placement}
          onSelect={commit}
          onActiveIndexChange={setActiveIndex}
          onDismiss={() => close(false)}
        />
      ) : null}
    </div>
  )
})
