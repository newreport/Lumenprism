import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon, IconButton, type IconName } from '@/ui'
import { FavoriteButton } from '@/components/FavoriteButton'
import { useTouchLayout } from '@/lib/useLayoutTier'

/**
 * 阅读器顶栏（规格 4.11.2）。
 *
 * 固定槽位：返回 / 收藏 | 书名 · 页码 | 左面板 / 右面板 / 更多。
 * 任何会随「格式 / 方向 / 有无音频」增删的控件都不许再塞进来 ——
 * 它们属于右面板或「更多」菜单。这样 800px 宽时右侧三个 36px 槽位
 * 永远放得下，中间标题只在剩余空间里截断。
 *
 * compact / medium（触控档）：单行化 —— 返回 / 书名·进度 / 收藏 / 一个「⋯」，
 * extra（方向 / 写批注 / 全屏）、左右面板、自动阅读 / 缩放与原「更多」都收进 ⋯ 菜单；
 * 抽屉面板由底部页签与菜单共同打开。expanded 下 DOM 与行为逐像素不变。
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
  /**
   * 触控档的工具行内容（目录 / 显示 / 标注 / 方向 / 自动阅读 / 缩放）。
   * 第十四批起它们**不再挂在本组件**，而由 `ReaderShell` 渲染进底栏第一行
   * （`ReaderTouchToolRow`）—— 顶栏没有「⋯」，也就没有弹层。
   */
  className?: string
}

export interface CompactMenuItemProps {
  label: string
  active?: boolean
  /** 选中态（与 active 等价的语义别名，供带勾选的条目使用）。 */
  checked?: boolean
  /** 行首图标，一律走 src/ui 的 Icon（IconName），不允许字体图标 / unicode 字形。 */
  icon?: IconName
  /** 行尾徽标（计数 / 小圆点等），由调用方传入。 */
  badge?: ReactNode
  disabled?: boolean
  ariaExpanded?: boolean
  onClick(): void
  testId?: string
  /**
   * 桌面视觉类名透传：小说经典 / HUD 菜单在桌面树有各自的字号、圆角与高度，
   * 用 tailwind-merge 覆盖默认值；手机树的 44px 几何由 mobile-reader.css 统一收口。
   */
  className?: string
}

export function CompactMenuItem({
  label,
  active,
  checked,
  icon,
  badge,
  disabled,
  ariaExpanded,
  onClick,
  testId,
  className
}: CompactMenuItemProps): JSX.Element {
  const selected = active === true || checked === true
  return (
    <button
      type="button"
      data-testid={testId}
      data-lp-compact-menu-item
      data-lp-reader-menu-item="true"
      aria-pressed={selected || undefined}
      aria-expanded={ariaExpanded}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex h-11 w-full items-center gap-2 rounded-pill px-3 text-left text-callout font-semibold',
        selected ? 'bg-accent text-accent-contrast' : 'text-ink-700 hover:bg-cream hover:text-ink-900',
        disabled && 'cursor-not-allowed opacity-40',
        className
      )}
    >
      {icon !== undefined ? <Icon name={icon} size={16} className="shrink-0" /> : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge}
    </button>
  )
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

  // 触控档只影响「桌面专属槽位是否渲染」（extra / 更多弹层）；本组件在触控档
  // 已经没有自己的弹出层了（第十四批删掉「⋯」）。
  const touch = useTouchLayout()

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

      <div data-lp-reader-slot="title" className="lp-reader-title min-w-0 flex-1 px-1">
        <p className="truncate text-callout font-semibold leading-tight" title={title}>
          {title}
        </p>
        <p className="truncate text-caption leading-tight tabular-nums text-ink-500">{subtitle}</p>
      </div>

      {extra !== undefined && !touch ? (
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
        {onToggleMore !== undefined && moreOpen && more !== undefined && !touch ? (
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

        {/* 触控档**不再有「⋯」**（第十四批：所有界面右上角的更多操作都删掉）。
            原来塞进这个菜单的目录 / 显示 / 标注 / 方向 / 自动阅读 / 缩放，改由
            `ReaderTouchToolRow` 渲染在底栏第一行（同一个行容器，图标 + 文字横排，
            横向可滚，不是弹层）。 */}
      </div>
    </header>
  )
}
