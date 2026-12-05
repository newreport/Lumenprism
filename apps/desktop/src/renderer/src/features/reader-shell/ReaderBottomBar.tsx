import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

/**
 * 阅读器底栏（规格 4.11.4）。
 *
 * 只做 48px 的预留带与水平排布，具体控件由调用方给：
 * 漫画 / PDF 放页码、进度与缩放；小说滚动模式放章节进度与朗读。
 * 之所以不做成「万能底栏」，是因为各格式的进度口径不同
 * （页 / 章节 / 百分比），统一抽象只会逼调用方塞进条件分支。
 */
export function ReaderBottomBar({
  children,
  className
}: {
  children: ReactNode
  className?: string
}): JSX.Element {
  return (
    <footer
      data-lp-reader-bottombar
      className={cn(
        'relative z-30 flex h-12 shrink-0 items-center gap-3 border-t-2 border-ink-900 bg-surface px-3 text-ink-900',
        className
      )}
    >
      {children}
    </footer>
  )
}
