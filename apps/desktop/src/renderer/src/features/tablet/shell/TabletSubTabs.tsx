import { useRef } from 'react'
import { cn } from '@/lib/cn'

export interface TabletSubTab<T extends string> {
  value: T
  label: string
}

/**
 * 手机二级子页胶囊条（第十一批）。
 *
 * 桌面靠二级栏（`AppSubSidebar`）切子页；手机树没有二级栏，子页切换必须留在页面内。
 * 这一条就是「页内二级」：横向可滚、44 高、选中态靠 `aria-selected`，
 * 不依赖 hover（`hover:none` 下唯一可见状态就是选中态）。
 */
export function TabletSubTabs<T extends string>({
  value,
  options,
  onChange,
  label,
  testId,
  dataKey
}: {
  value: T
  options: ReadonlyArray<TabletSubTab<T>>
  onChange: (value: T) => void
  label: string
  testId?: string
  dataKey?: string
}): JSX.Element {
  const stripRef = useRef<HTMLDivElement | null>(null)
  return (
    <div
      ref={stripRef}
      role="tablist"
      aria-label={label}
      data-lp-subtabs
      data-testid={testId}
      className="lp-v17-subtabs lp-t-subtabs"
      onWheel={(event) => {
        // 触控板横向滑动 / 鼠标滚轮：只滚这一条，不把页面横向撑出滚动条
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
            {...(dataKey !== undefined ? { [dataKey]: option.value } : {})}
            data-subtab={option.value}
            data-subtab-value={option.value}
            onClick={() => onChange(option.value)}
            className={cn(
              'lp-v17-subtab lp-t-subtab',
              selected && 'lp-v17-subtab-active lp-t-subtab--active'
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
