import { cn } from '@/lib/cn'

export interface ToggleProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  description?: string
  disabled?: boolean
  size?: 'sm' | 'md'
  className?: string
  testId?: string
  /** 开关按钮上的额外 data-*（如 data-active），只在既有测试契约需要时传。 */
  buttonData?: Record<string, string>
}

/**
 * 开关：role=switch + aria-checked。按钮原生支持 Space / Enter，
 * 不额外拦截键盘；只做 transform 位移，不做宽度动画。
 */
export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  size = 'md',
  className,
  testId,
  buttonData
}: ToggleProps): JSX.Element {
  return (
    <div className={cn('flex items-center justify-between gap-4', disabled && 'opacity-40', className)}>
      <span className="min-w-0">
        <span className="block text-callout text-ink-700">{label}</span>
        {description ? <span className="mt-0.5 block text-footnote text-ink-400">{description}</span> : null}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        data-testid={testId}
        {...buttonData}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative shrink-0 rounded-pill border-2 border-ink-900 transition-colors duration-hover ease-ios',
          'disabled:pointer-events-none',
          size === 'sm' ? 'h-5 w-9' : 'h-6 w-12',
          checked ? 'bg-c3' : 'bg-cream'
        )}
      >
        <span
          className={cn(
            'absolute left-0.5 top-0.5 rounded-full border-2 border-ink-900 bg-surface transition-transform duration-hover ease-ios',
            size === 'sm' ? 'h-4 w-4' : 'h-5 w-5',
            checked ? (size === 'sm' ? 'translate-x-4' : 'translate-x-6') : 'translate-x-0'
          )}
        />
      </button>
    </div>
  )
}
