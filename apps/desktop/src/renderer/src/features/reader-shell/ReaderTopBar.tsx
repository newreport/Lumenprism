import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { IconButton } from '@/ui'
import { FavoriteButton } from '@/components/FavoriteButton'

/**
 * 阅读器顶栏（规格 4.11.2）。
 *
 * 固定槽位：返回 / 收藏 | 书名 · 页码 | 左面板 / 右面板 / 更多。
 * 任何会随「格式 / 方向 / 有无音频」增删的控件都不许再塞进来 ——
 * 它们属于右面板或「更多」菜单。这样 800px 宽时右侧三个 36px 槽位
 * 永远放得下，中间标题只在剩余空间里截断。
 */
export interface ReaderTopBarProps {
  title: string
  subtitle: string
  onBack(): void
  backLabel: string
  bookId?: string
  leftLabel?: string
  rightLabel?: string
  leftActive?: boolean
  rightActive?: boolean
  onToggleLeft?: () => void
  onToggleRight?: () => void
  /** 额外槽位：只给「格式固定、不随窗口增删」的单个控件（如漫画方向）。 */
  extra?: ReactNode
  moreOpen?: boolean
  moreLabel?: string
  /**
   * 省略即不渲染「更多」按钮。
   *
   * 规格 4.11.2 的槽位约束：右上角只有 左面板 / 右面板 / 更多 三个 36px 槽位；
   * 某种格式没有「更多」里的条目时就不该画一个点开是空菜单的按钮。
   */
  onToggleMore?: () => void
  /** 更多菜单内容；由调用方决定条目，顶栏只负责锚点与宽度。 */
  more?: ReactNode
  className?: string
}

export function ReaderTopBar(props: ReaderTopBarProps): JSX.Element {
  const {
    title,
    subtitle,
    onBack,
    backLabel,
    bookId,
    leftLabel,
    rightLabel,
    leftActive = false,
    rightActive = false,
    onToggleLeft,
    onToggleRight,
    moreOpen = false,
    moreLabel,
    onToggleMore,
    more,
    extra,
    className
  } = props

  return (
    <header
      data-lp-reader-topbar
      className={cn(
        'relative z-30 flex h-12 shrink-0 items-center gap-1.5 border-b-2 border-ink-900 bg-surface px-2 text-ink-900',
        className
      )}
    >
      <span data-lp-reader-slot="back" className="shrink-0">
        <IconButton icon="chevron-left" label={backLabel} title={backLabel} variant="quiet" data-testid="reader-back" onClick={onBack} />
      </span>
      {bookId !== undefined ? (
        <span data-lp-reader-slot="favorite" className="shrink-0">
          <FavoriteButton bookId={bookId} testId="reader-favorite" />
        </span>
      ) : null}

      <div data-lp-reader-slot="title" className="min-w-0 flex-1 px-1">
        <p className="truncate text-callout font-semibold leading-tight" title={title}>
          {title}
        </p>
        <p className="truncate text-caption leading-tight tabular-nums text-ink-500">{subtitle}</p>
      </div>

      {extra !== undefined ? (
        <span data-lp-reader-slot="extra" className="shrink-0">
          {extra}
        </span>
      ) : null}

      <div data-lp-reader-slot="actions" className="relative flex shrink-0 items-center gap-1">
        {onToggleLeft !== undefined ? (
          <IconButton
            icon="outline"
            label={leftLabel ?? ''}
            title={leftLabel ?? ''}
            variant="solid"
            active={leftActive}
            data-lp-reader-action="left-panel"
            onClick={onToggleLeft}
          />
        ) : null}
        {onToggleRight !== undefined ? (
          <IconButton
            icon="sliders"
            label={rightLabel ?? ''}
            title={rightLabel ?? ''}
            variant="solid"
            active={rightActive}
            data-lp-reader-action="right-panel"
            onClick={onToggleRight}
          />
        ) : null}
        {onToggleMore !== undefined ? (
          <IconButton
            icon="more"
            label={moreLabel ?? ''}
            title={moreLabel ?? ''}
            variant="solid"
            active={moreOpen}
            aria-expanded={moreOpen}
            data-lp-reader-action="more"
            onClick={onToggleMore}
          />
        ) : null}
        {onToggleMore !== undefined && moreOpen && more !== undefined ? (
          <div
            data-lp-reader-more-menu
            className={cn(
              'absolute right-0 top-10 z-50 flex w-[240px] flex-col gap-1',
              'rounded-panel border-2 border-ink-900 bg-surface p-1.5 text-ink-900 shadow-hard'
            )}
          >
            {more}
          </div>
        ) : null}
      </div>
    </header>
  )
}
