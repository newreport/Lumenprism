import { forwardRef } from 'react'
import { Button } from '@/ui'
import type { ButtonProps } from '@/ui'
import { cn } from '@/lib/cn'

/**
 * 手机树行内操作按钮的唯一来源（v14 第 7 条第 2 点）。
 *
 * 笔记 / 整理 / 统计三页的二级按钮统一走这里：
 * - 高度 44、圆角 999、14px/600、横内边距 16、图标 18px 全部由
 *   `mobile-workbench.css` 里的 `html[data-lp-tree='mobile'] .lp-row-action` 给值；
 * - `block` 让按钮在正文操作组里整宽（页头按钮不要传，页头有自己的紧凑 token）；
 * - 桌面树不命中任何 `.lp-row-action` 手机规则，渲染结果与原 `Button` 完全一致。
 *
 * 其余 props（variant / size / icon / loading / disabled / onClick …）原样透传。
 */
export interface TabletRowActionProps extends ButtonProps {
  /** 整宽按钮（手机正文里的整行操作）；默认随内容宽度。 */
  block?: boolean
}

export const TabletRowAction = forwardRef<HTMLButtonElement, TabletRowActionProps>(
  function TabletRowAction({ className, block = false, ...rest }, ref) {
    return (
      <Button
        ref={ref}
        className={cn('lp-row-action', block && 'lp-row-action--block', className)}
        {...rest}
      />
    )
  }
)
