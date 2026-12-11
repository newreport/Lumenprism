import { forwardRef, useId } from 'react'
import type { InputHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

export interface TextFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'size'> {
  label: string
  value: string
  onChange: (value: string) => void
  hint?: string
  error?: string
  containerClassName?: string
}

/**
 * 单行输入：胶囊 + 2px 描边；focus 用硬投影而不是模糊光环。
 * 原生 input 保留输入法、撤销与读屏行为。
 */
export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, value, onChange, hint, error, containerClassName, className, id, ...rest },
  ref
) {
  const autoId = useId()
  const inputId = id ?? autoId
  return (
    <div className={cn('flex w-full flex-col gap-1.5', containerClassName)}>
      <label htmlFor={inputId} className="text-footnote font-semibold text-ink-700">
        {label}
      </label>
      <input
        ref={ref}
        id={inputId}
        value={value}
        aria-invalid={error !== undefined || undefined}
        onChange={(event) => onChange(event.currentTarget.value)}
        className={cn(
          'h-9 w-full rounded-pill border-2 border-ink-900 bg-surface px-3',
          'text-callout text-ink-900 outline-none',
          'placeholder:text-ink-400 focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40',
          error !== undefined && 'border-c1',
          className
        )}
        {...rest}
      />
      {error !== undefined ? (
        <p className="text-footnote text-c1">{error}</p>
      ) : hint !== undefined ? (
        <p className="text-footnote text-ink-400">{hint}</p>
      ) : null}
    </div>
  )
})
