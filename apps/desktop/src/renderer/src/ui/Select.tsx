import { forwardRef, useId } from 'react'
import type { SelectHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from './icons'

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
}

/**
 * 下拉：原生 `<select>` 承担键盘与读屏，外观只做胶囊 + 2px 描边 + 硬投影。
 * 弹层菜单由系统绘制（Electron 下是原生菜单），不自己造一份。
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, value, onChange, options, className, id, disabled, ...rest },
  ref
) {
  const autoId = useId()
  const selectId = id ?? autoId
  return (
    <div className={cn('relative', className)}>
      <select
        ref={ref}
        id={selectId}
        value={value}
        aria-label={label}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value)}
        className={cn(
          'h-9 w-full appearance-none rounded-pill border-2 border-ink-900 bg-surface',
          'pl-3 pr-9 text-callout font-semibold text-ink-900',
          'outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40'
        )}
        {...rest}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
      <Icon
        name="chevron-down"
        size={16}
        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-700"
      />
    </div>
  )
})
