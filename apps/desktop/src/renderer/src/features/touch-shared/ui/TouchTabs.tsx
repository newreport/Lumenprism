import { useRef } from 'react'
import { cn } from '@/lib/cn'

export interface TouchTabOption<T extends string> {
  value: T
  label: string
}

interface TouchTabsProps<T extends string> {
  value: T
  options: ReadonlyArray<TouchTabOption<T>>
  onChange: (value: T) => void
  label: string
  testId?: string
  /** 透传到每个按钮的 data-* 键名（如 data-subtab / data-workbench）。 */
  dataKey?: string
  /** 选中项额外 data 属性值映射（默认用 value）。 */
  dataValue?: (value: T) => string
  className?: string
  /** 透传到容器的 data-* / aria-* 属性。 */
  [key: string]: unknown
}

/**
 * 下划线页签（DESIGN-TOUCH §3）：工作台 3 段、统计 4 视图、整理子页。
 * 当前项加粗 + 短下划线 + 强调色；role=tab / aria-selected。
 * 横向可滑，切换不改尺寸、不换行。
 */
export function TouchTabs<T extends string>({
  value,
  options,
  onChange,
  label,
  testId,
  dataKey,
  dataValue,
  className,
  ...rest
}: TouchTabsProps<T>): JSX.Element {
  const stripRef = useRef<HTMLDivElement | null>(null)
  return (
    <div
      ref={stripRef}
      role="tablist"
      aria-label={label}
      data-testid={testId}
      data-lp-touch-tabs="underline"
      className={cn('lp-t-tabs', className)}
      {...rest}
      onWheel={(event) => {
        // 触控板横向滚动 / 鼠标滚轮：只滚这一条，不把页面横向撑出滚动条
        if (stripRef.current === null) return
        if (Math.abs(event.deltaY) < Math.abs(event.deltaX)) return
        stripRef.current.scrollLeft += event.deltaY
      }}
    >
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={selected}
            data-active={selected ? 'true' : undefined}
            data-lp-tab={option.value}
            {...(dataKey !== undefined
              ? { [dataKey]: dataValue ? dataValue(option.value) : option.value }
              : {})}
            onClick={() => onChange(option.value)}
            className={cn('lp-t-tab', selected && 'lp-t-tab--active')}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

interface TouchSubTabsProps<T extends string> {
  value: T
  options: ReadonlyArray<TouchTabOption<T>>
  onChange: (value: T) => void
  label: string
  testId?: string
  dataKey?: string
  className?: string
  /** 透传到容器的 data-* / aria-* 属性。 */
  [key: string]: unknown
}

/**
 * 二级子页胶囊条（续读 / 笔记 / 统计的视图切换）。
 * 一条浅色轨道，选中段强调色填充 + 加粗，无描边无勾号；
 * 等分 / 横向滚动由 CSS 控制（.lp-t-subtabs）。
 */
export function TouchSubTabs<T extends string>({
  value,
  options,
  onChange,
  label,
  testId,
  dataKey = 'data-subtab',
  className,
  ...rest
}: TouchSubTabsProps<T>): JSX.Element {
  const stripRef = useRef<HTMLDivElement | null>(null)
  return (
    <div
      ref={stripRef}
      role="tablist"
      aria-label={label}
      data-testid={testId}
      data-lp-subtabs="true"
      className={cn('lp-t-subtabs', className)}
      {...rest}
      onWheel={(event) => {
        if (stripRef.current === null) return
        if (Math.abs(event.deltaY) < Math.abs(event.deltaX)) return
        stripRef.current.scrollLeft += event.deltaY
      }}
    >
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={selected}
            data-active={selected ? 'true' : undefined}
            data-subtab-value={option.value}
            {...(dataKey !== undefined ? { [dataKey]: option.value } : {})}
            onClick={() => onChange(option.value)}
            className={cn('lp-t-subtab', selected && 'lp-t-subtab--active')}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
