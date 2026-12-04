import { forwardRef } from 'react'
import type { InputHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'
import { Icon } from './icons'
import { IconButton } from './IconButton'

export interface SearchFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'size' | 'onSubmit'> {
  value: string
  onChange: (value: string) => void
  label: string
  clearLabel: string
  placeholder?: string
  shortcut?: string
  onSubmit?: (value: string) => void
  onClear?: () => void
  containerClassName?: string
}

/**
 * 搜索框：原生 input[type=search] 保留输入法与读屏行为；
 * Esc 先清空（有内容时），再退出焦点；⌘/Ctrl+K 由壳层统一聚焦。
 */
export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField(
  {
    value,
    onChange,
    label,
    clearLabel,
    placeholder,
    shortcut,
    onSubmit,
    onClear,
    containerClassName,
    className,
    ...rest
  },
  ref
) {
  return (
    <div
      role="search"
      className={cn(
        'group flex h-8 items-center gap-2 rounded-control border border-separator bg-fill px-2.5',
        'focus-within:border-accent/40 focus-within:bg-surface focus-within:shadow-l1',
        containerClassName
      )}
    >
      <Icon name="search" size={16} className="shrink-0 text-ink-400" />
      <input
        ref={ref}
        type="search"
        value={value}
        aria-label={label}
        placeholder={placeholder}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onSubmit?.(value)
          if (event.key === 'Escape') {
            event.stopPropagation()
            if (value) {
              onChange('')
              onClear?.()
            } else {
              event.currentTarget.blur()
            }
          }
        }}
        className={cn(
          'min-w-0 flex-1 appearance-none bg-transparent text-callout text-ink-900 outline-none',
          'placeholder:text-ink-400 [&::-webkit-search-cancel-button]:hidden',
          className
        )}
        {...rest}
      />
      {value ? (
        <IconButton
          icon="close"
          label={clearLabel}
          size="sm"
          variant="quiet"
          onClick={() => {
            onChange('')
            onClear?.()
          }}
        />
      ) : shortcut ? (
        <kbd className="lp-mono rounded-control border border-separator px-1 text-caption text-ink-400">{shortcut}</kbd>
      ) : null}
    </div>
  )
})
