import { useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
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
 * 位移按轨道实际内容宽实时计算：`travel = clientWidth - 拇指 border-box 宽`
 * （clientWidth 已不含 2px 边框）。桌面固定 `w-12`/`w-9` 时结果仍是
 * 24px（48-4-20）/ 16px（36-4-16），与旧的 `translate-x-6`/`translate-x-4`
 * 完全一致；手机树把顶栏/面板按钮热区抬到 44px（min-width/min-height）或
 * 轨道被 CSS 改窄时，拇指也不会越界或停在半道。垂直方向用 `top-1/2` +
 * `translateY(-50%)` 居中，轨道被拉高时拇指不再贴顶。
 *
 * 拇指绝对定位起点保持 `left-0`：含 `left-0.5` 会把拇指再向内推 2px，
 * 选中时会压到另一侧边框。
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
  const trackRef = useRef<HTMLButtonElement | null>(null)
  const thumbSize = size === 'sm' ? 16 : 20
  const [travel, setTravel] = useState(0)

  useLayoutEffect(() => {
    const el = trackRef.current
    if (!el) return undefined
    const update = (): void => {
      // clientWidth = 内容宽 + padding（本组件无 padding），不含 border。
      const next = Math.max(0, el.clientWidth - thumbSize)
      setTravel((prev) => (prev === next ? prev : next))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [thumbSize])

  return (
    <button
      ref={trackRef}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      data-lp-switch="true"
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
          'absolute left-0 top-1/2 rounded-full border-2 border-ink-900 bg-surface transition-transform duration-hover ease-ios',
          size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'
        )}
        style={{
          transform: `translateY(-50%) translateX(${checked ? travel : 0}px)`
        }}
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
  // 整行可点：点文字 / 描述也能切换；点在 Switch 按钮上时交给按钮自身，
  // 否则事件冒泡到这里会再切一次。
  const handleRowClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (disabled) return
    if (event.target instanceof Element && event.target.closest('button')) return
    onChange(!checked)
  }

  return (
    <div
      className={cn('lp-toggle-row flex items-center justify-between gap-4', disabled && 'opacity-40', className)}
      onClick={handleRowClick}
    >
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
