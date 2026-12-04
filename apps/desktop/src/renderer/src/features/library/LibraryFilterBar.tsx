import type { ComponentProps } from 'react'
import { Toolbar } from '@/components/Toolbar'
import { cn } from '@/lib/cn'

type ToolbarProps = ComponentProps<typeof Toolbar>

interface LibraryFilterBarProps extends Omit<ToolbarProps, 'showLayoutToggle'> {
  narrow: boolean
}

/** 筛选 / 排序菜单：搜索、排序、四视图切换、类型、标签、格式、收藏与归档过滤。 */
export function LibraryFilterBar({ narrow, ...toolbar }: LibraryFilterBarProps): JSX.Element {
  return (
    <div className={cn('mt-2 shrink-0', narrow ? 'px-3' : 'px-6')}>
      <Toolbar {...toolbar} showLayoutToggle />
    </div>
  )
}
