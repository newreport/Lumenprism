import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Icon, type IconName } from '@/ui'
import { FavoriteButton } from '@/components/FavoriteButton'
import { t } from '@/lib/i18n'

/**
 * 主题插件 v2「HUD 指令条」（layout.readerMenu === 'hud'）。
 *
 * 一条等宽、直角、细框的指令条取代 classic 的顶栏 + 底部工具条。
 * 本组件只负责排布与按键提示形态：所有动作都由 ReaderShell 传入的
 * 同一批 handler / state / 节点承担，不另造状态。
 *
 * 注意：
 * - 面板（ReaderPanelHost）仍由 ReaderShell 正常流渲染，320px 停靠、
 *   挤压正文、图钉按 side 分别记录的行为不变。
 * - 经典路径（readerMenu !== 'hud'）不渲染本组件，ReaderTopBar /
 *   ReaderBottomBar 的 DOM 与行为保持原样。
 */

export interface ReaderHudBarProps {
  className?: string
  title: string
  subtitle: string
  onBack(): void
  backLabel: string
  bookId?: string
  leftLabel: string
  rightLabel: string
  leftActive: boolean
  rightActive: boolean
  onToggleLeft(): void
  onToggleRight(): void
  moreOpen: boolean
  moreLabel: string
  /** 省略即不渲染「更多」（漫画在 classic 里也没有更多入口）。 */
  onToggleMore?: () => void
  more?: ReactNode
  /** 顶栏 extra 槽位（方向 / 写页批注 / 全屏），由 ReaderShell 原样构建。 */
  extra?: ReactNode
  /** 自动阅读控件（classic 底栏同一个 AutoReadControl 节点）。 */
  autoRead?: ReactNode
  /** 页码 + 百分比（classic 底栏同一批节点）。 */
  pageIndicator?: ReactNode
  /** 进度拖拽条（classic 底栏同一个节点，含 barRef / 指针 / 键盘处理）。 */
  progressSlider?: ReactNode
  /** 缩放控件（classic 底栏同一个节点，含 zoom refs / 输入 / 拖拽）。 */
  zoomControl?: ReactNode
  /** 显式上一页 / 下一页（阅读顺序，rtl 下按键方向由 glyph 表达）。 */
  onPrevPage(): void
  onNextPage(): void
  /** rtl 时物理左右箭头与阅读顺序相反。 */
  reversed: boolean
}

/** 带等宽文字标签的 HUD 指令按钮；data-lp-reader-action 与 classic 对齐。 */
function HudCommand({
  icon,
  label,
  testId,
  dataAction,
  active = false,
  ariaExpanded,
  onClick,
  title,
  disabled
}: {
  icon: IconName
  label: string
  testId?: string
  dataAction?: 'left-panel' | 'right-panel' | 'more'
  active?: boolean
  ariaExpanded?: boolean
  onClick?: () => void
  title?: string
  disabled?: boolean
}): JSX.Element {
  return (
    <button
      type="button"
      data-testid={testId}
      data-lp-reader-action={dataAction}
      aria-label={label}
      title={title ?? label}
      aria-pressed={active || undefined}
      aria-expanded={ariaExpanded}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-none px-2',
        'font-mono text-caption font-semibold tracking-wide',
        'border-r border-ink-900/15 transition-colors',
        active
          ? 'bg-accent text-accent-contrast'
          : 'text-ink-700 hover:bg-cream hover:text-ink-900'
      )}
    >
      <Icon name={icon} size={16} className="shrink-0" />
      <span className="lp-hud-label">{label}</span>
    </button>
  )
}

/** 按键帽形态的翻页按钮：[←] 上一页 / [→] 下一页。 */
function HudTurnButton({
  glyph,
  label,
  testId,
  onClick
}: {
  glyph: string
  label: string
  testId: string
  onClick(): void
}): JSX.Element {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        'flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-none px-2',
        'font-mono text-caption font-semibold text-ink-700',
        'hover:bg-cream hover:text-ink-900'
      )}
    >
      {/* 桌面保留键帽字形；手机树由 mobile-reader.css 隐藏 kbd、显示真实 SVG，
          避免等宽字体缺箭头字形时出现方框。 */}
      <kbd
        aria-hidden
        className={cn(
          'lp-hud-turn-kbd inline-flex h-5 min-w-[20px] items-center justify-center rounded-none',
          'border border-ink-900 bg-cream px-1 text-caption leading-none text-ink-900'
        )}
      >
        {glyph}
      </kbd>
      <Icon
        name={glyph === '→' ? 'arrow-right' : 'arrow-left'}
        size={16}
        aria-hidden
        className="lp-hud-turn-icon hidden shrink-0"
      />
      <span className="lp-hud-label">{label}</span>
    </button>
  )
}

function HudGroup({
  children,
  className
}: {
  children: ReactNode
  className?: string
}): JSX.Element {
  return (
    <div
      className={cn(
        'flex h-9 shrink-0 items-center border-r border-ink-900/15',
        className
      )}
    >
      {children}
    </div>
  )
}

export function ReaderHudBar(props: ReaderHudBarProps): JSX.Element {
  const {
    className,
    title,
    subtitle,
    onBack,
    backLabel,
    bookId,
    leftLabel,
    rightLabel,
    leftActive,
    rightActive,
    onToggleLeft,
    onToggleRight,
    moreOpen,
    moreLabel,
    onToggleMore,
    more,
    extra,
    autoRead,
    pageIndicator,
    progressSlider,
    zoomControl,
    onPrevPage,
    onNextPage,
    reversed
  } = props

  return (
    <footer
      data-lp-reader-hud
      data-lp-reader-bottombar
      data-testid="reader-hud-bar"
      className={cn(
        'relative z-30 flex min-h-12 shrink-0 flex-wrap items-center gap-x-1 gap-y-1 rounded-none',
        'border-t border-ink-900 bg-surface px-1 py-1 font-mono text-ink-900',
        className
      )}
    >
      {/* 返回 + 收藏 */}
      <HudGroup>
        <HudCommand
          icon="chevron-left"
          label={backLabel}
          testId="reader-back"
          onClick={onBack}
        />
        {bookId !== undefined ? (
          <span className="flex items-center px-1">
            <FavoriteButton bookId={bookId} testId="reader-favorite" className="rounded-none" />
          </span>
        ) : null}
      </HudGroup>

      {/* 书名 / 页码副标题：compact/medium 由 responsive-reader.css 压成单行 */}
      <div
        data-lp-reader-slot="title"
        className="lp-reader-title flex min-w-[120px] flex-1 flex-col justify-center px-2"
      >
        <p
          className="truncate font-mono text-caption font-semibold leading-tight"
          title={title}
        >
          {title}
        </p>
        <p className="truncate font-mono text-caption leading-tight tabular-nums text-ink-500">
          {subtitle}
        </p>
      </div>

      {/* 翻页：按键帽提示形态；rtl 下物理箭头方向反转 */}
      <HudGroup>
        <HudTurnButton
          glyph={reversed ? '→' : '←'}
          label={t('reader.prev-page')}
          testId="reader-hud-prev-page"
          onClick={onPrevPage}
        />
        <HudTurnButton
          glyph={reversed ? '←' : '→'}
          label={t('reader.next-page')}
          testId="reader-hud-next-page"
          onClick={onNextPage}
        />
      </HudGroup>

      {/* 页码 + 百分比（classic 同一节点） */}
      {pageIndicator !== undefined ? (
        <HudGroup className="gap-2 px-2">{pageIndicator}</HudGroup>
      ) : null}

      {/* 进度拖拽条：占满剩余宽度 */}
      {progressSlider !== undefined ? (
        <div className="flex min-w-[160px] flex-1 items-center px-1">
          {progressSlider}
        </div>
      ) : null}

      {/* 方向 / 写页批注 / 全屏（classic 顶栏 extra 同一节点） */}
      {extra !== undefined ? (
        <HudGroup className="px-1">{extra}</HudGroup>
      ) : null}

      {/* 自动阅读（classic 底栏同一控件） */}
      {autoRead !== undefined ? (
        <HudGroup className="px-1">{autoRead}</HudGroup>
      ) : null}

      {/* 缩放（classic 底栏同一控件） */}
      {zoomControl !== undefined ? (
        <HudGroup className="px-1">{zoomControl}</HudGroup>
      ) : null}

      {/* 左 / 右面板 + 更多（PDF 沉浸入口） */}
      <HudGroup className="border-r-0">
        <HudCommand
          icon="outline"
          label={leftLabel}
          dataAction="left-panel"
          active={leftActive}
          onClick={onToggleLeft}
        />
        <HudCommand
          icon="sliders"
          label={rightLabel}
          dataAction="right-panel"
          active={rightActive}
          onClick={onToggleRight}
        />
        {onToggleMore !== undefined ? (
          <div className="relative flex h-9 items-center">
            <HudCommand
              icon="more"
              label={moreLabel}
              dataAction="more"
              active={moreOpen}
              ariaExpanded={moreOpen}
              onClick={onToggleMore}
            />
            {moreOpen && more !== undefined ? (
              <div
                data-lp-reader-more-menu
                className={cn(
                  'absolute bottom-full right-0 z-50 mb-1 flex w-[240px] flex-col gap-1',
                  'border border-ink-900 bg-surface p-1.5 text-ink-900 shadow-hard'
                )}
              >
                {more}
              </div>
            ) : null}
          </div>
        ) : null}
      </HudGroup>
    </footer>
  )
}
