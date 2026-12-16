import { forwardRef } from 'react'
import type { InputHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'
import { useCompactLayout } from '@/lib/useLayoutTier'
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
    inputMode,
    enterKeyHint,
    ...rest
  },
  ref
) {
  // 手机档弹出搜索键盘、回车键显示「搜索」；调用方显式传入时以调用方为准。
  const compact = useCompactLayout()
  return (
    <div
      role="search"
      className={cn(
        'group flex h-9 items-center gap-2 rounded-pill border-2 border-ink-900 bg-surface px-3',
        'focus-within:ring-2 focus-within:ring-accent',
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
        inputMode={inputMode ?? (compact ? 'search' : undefined)}
        enterKeyHint={enterKeyHint ?? (compact ? 'search' : undefined)}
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
        <kbd className="lp-mono shrink-0 rounded-control border-2 border-ink-900 bg-cream px-1.5 text-caption text-ink-700">
          {shortcut}
        </kbd>
      ) : null}
    </div>
  )
})
