import { useRef } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from './icons'
import type { SegmentedOption } from './types'

export interface SegmentedControlProps<T extends string = string> {
  value: T
  options: Array<SegmentedOption<T>>
  onChange: (value: T) => void
  label: string
  size?: 'sm' | 'md'
  className?: string
  /** 给每个选项补 data-*（如 data-layout），供端到端测试按稳定键定位。 */
  itemData?: (value: T) => Record<string, string>
  /** 容器 testid，端到端测试按它抓整组分段。 */
  testId?: string
  /** 容器上的额外 data-*（如 data-page-mode），只在既有测试契约需要时传。 */
  containerData?: Record<string, string>
}

/**
 * 分段控件：单选语义 + 方向键移动。
 * 焦点用 roving tabindex：只有当前项可 Tab 进入，左右键切换并立即选中。
 */
export function SegmentedControl<T extends string = string>({
  value,
  options,
  onChange,
  label,
  size = 'md',
  className,
  itemData,
  testId,
  containerData
}: SegmentedControlProps<T>): JSX.Element {
  const refs = useRef<Array<HTMLButtonElement | null>>([])

  const move = (from: number, delta: number): void => {
    if (options.length === 0) return
    let next = from
    for (let step = 0; step < options.length; step += 1) {
      next = (next + delta + options.length) % options.length
      if (!options[next]?.disabled) break
    }
    const option = options[next]
    if (!option || option.disabled) return
    onChange(option.value)
    refs.current[next]?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      data-testid={testId}
      {...containerData}
      className={cn(
        'lp-segmented inline-flex max-w-full items-center overflow-hidden rounded-pill border-2 border-ink-900 bg-surface',
        className
      )}
      onKeyDown={(event) => {
        const index = options.findIndex((option) => option.value === value)
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
          event.preventDefault()
          move(index, 1)
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
          event.preventDefault()
          move(index, -1)
        } else if (event.key === 'Home') {
          event.preventDefault()
          move(-1, 1)
        } else if (event.key === 'End') {
          event.preventDefault()
          move(options.length, -1)
        }
      }}
    >
      {options.map((option, index) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            ref={(node) => {
              refs.current[index] = node
            }}
            type="button"
            role="radio"
            aria-label={option.label}
            aria-checked={selected}
            title={option.title}
            disabled={option.disabled}
            tabIndex={selected ? 0 : -1}
            {...itemData?.(option.value)}
            onClick={() => onChange(option.value)}
            className={cn(
              'lp-segmented-item lp-pressable inline-flex items-center justify-center gap-1.5 border-r-2 border-ink-900 font-semibold transition-colors duration-hover last:border-r-0',
              size === 'sm' ? 'h-7 px-2.5 text-footnote' : 'h-8 px-3 text-callout',
              selected ? 'bg-accent text-accent-contrast' : 'bg-surface text-ink-900 hover:bg-cream',
              option.disabled && 'opacity-40'
            )}
          >
            {option.icon ? <Icon name={option.icon} size={16} /> : null}
            {/* 文字包一层：手机等分后超长省略号需要可收缩的 flex 子项；
                桌面树该 span 为普通 inline，不改变既有排版。 */}
            <span className="lp-segmented-item-label">{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
