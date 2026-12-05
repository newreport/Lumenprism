import { useId } from 'react'
import type { CSSProperties } from 'react'
import { cn } from '@/lib/cn'

export interface SliderProps {
  label: string
  value: number
  min?: number
  max?: number
  step?: number
  onChange: (value: number) => void
  format?: (value: number) => string
  disabled?: boolean
  className?: string
  testId?: string
}

/**
 * 滑杆：原生 input[type=range] 承担键盘契约（←→ 1 步、PgUp/PgDn 10 步、Home/End）。
 * 自绘只改轨道与手柄，不劫持键盘。
 */
export function Slider({
  label,
  value,
  min = 0,
  max = 100,
  step = 1,
  onChange,
  format,
  disabled = false,
  className,
  testId
}: SliderProps): JSX.Element {
  const id = useId()
  const percent = max > min ? ((value - min) / (max - min)) * 100 : 0
  const style = { '--lp-slider-value': `${percent}%` } as CSSProperties

  return (
    <div className={cn('flex w-full flex-col gap-2', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-callout text-ink-700">
          {label}
        </label>
        <output htmlFor={id} className="lp-tnum text-footnote text-ink-500">
          {format ? format(value) : value}
        </output>
      </div>
      <input
        id={id}
        type="range"
        data-testid={testId}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={format ? format(value) : String(value)}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
        style={style}
        className="lp-slider h-5 w-full cursor-pointer appearance-none bg-transparent disabled:cursor-not-allowed disabled:opacity-40"
      />
    </div>
  )
}
