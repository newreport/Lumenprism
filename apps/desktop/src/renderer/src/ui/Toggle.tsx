import { cn } from '@/lib/cn'

export interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  disabled?: boolean
  size?: 'sm' | 'md'
  className?: string
  testId?: string
  /** 开关按钮上的额外 data-*（如 data-plugin-id），只在既有测试契约需要时传。 */
  buttonData?: Record<string, string>
}

/**
 * 只有轨道与拇指的开关，给「标题在外层自己排」的场景复用。
 *
 * 几何是固定的：轨道 `h-6 w-12`、2px 边框，拇指 `h-5 w-5` 贴在边框内沿，
 * 选中位移 24px = 48 - 2×2 - 20；`h-6` 与 `w-11` 的自定义开关正是差在这 2px 上，
 * 点击后拇指会在左右两端各跳一下。绝对定位的起点必须用 `left-0 top-0`：
 * 含 `left-0.5` 会把拇指再向内推 2px，选中时会压到另一侧边框。
 */
export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
  size = 'md',
  className,
  testId,
  buttonData
}: SwitchProps): JSX.Element {
  return (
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
        'disabled:pointer-events-none disabled:opacity-40',
        size === 'sm' ? 'h-5 w-9' : 'h-6 w-12',
        checked ? 'bg-c3' : 'bg-cream',
        className
      )}
    >
      <span
        className={cn(
          'absolute left-0 top-0 rounded-full border-2 border-ink-900 bg-surface transition-transform duration-hover ease-ios',
          size === 'sm' ? 'h-4 w-4' : 'h-5 w-5',
          checked ? (size === 'sm' ? 'translate-x-4' : 'translate-x-6') : 'translate-x-0'
        )}
      />
    </button>
  )
}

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
      <Switch
        checked={checked}
        onChange={onChange}
        label={label}
        disabled={disabled}
        size={size}
        testId={testId}
        buttonData={buttonData}
      />
    </div>
  )
}
