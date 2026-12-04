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
  className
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
      className={cn('inline-flex items-center gap-0.5 rounded-control bg-fill p-0.5', className)}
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
            aria-checked={selected}
            disabled={option.disabled}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={cn(
              'lp-pressable inline-flex items-center justify-center gap-1.5 rounded-control font-medium transition-colors duration-hover',
              size === 'sm' ? 'h-6 px-2 text-footnote' : 'h-7 px-2.5 text-callout',
              selected ? 'bg-surface text-ink-900 shadow-l1' : 'text-ink-500 hover:text-ink-900',
              option.disabled && 'opacity-40'
            )}
          >
            {option.icon ? <Icon name={option.icon} size={16} /> : null}
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
