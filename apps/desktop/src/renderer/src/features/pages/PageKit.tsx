import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { coverGradient } from '@/lib/format'
import { coverSrcWithDisplay } from '@/lib/coverDisplay'
import type { BookItem } from '@reader/core'
import { t } from '@/lib/i18n'
import { useLayoutTier } from '@/lib/useLayoutTier'
import { useMobileTabs } from '@/lib/mobileTabs'
import { MobilePageHeader } from '@/features/mobile/shell/MobilePageHeader'
import { Icon } from '@/ui'
import type { IconName } from '@/ui'

/**
 * P1 页面通用骨架。
 *
 * 一级栏已经是导航：**桌面**页面里不再出现「返回」按钮，页头只负责标题、一句说明
 * 与 ≤5 个最常用控件；**手机树**页头走 `MobilePageHeader` 的单行契约（返回 / 小字标题
 * + 计数 / 右侧 1–2 个主操作 + ⋯），右侧永不留空。
 */
export function PageScaffold({
  title,
  subtitle,
  actions,
  toolbar,
  children,
  testid,
  mobileTabs,
  mobileHead = 'full'
}: {
  title: string
  subtitle?: string
  actions?: ReactNode
  toolbar?: ReactNode
  children: ReactNode
  testid?: string
  /** 手机树页头下方的整行内容（工作台的分段控件）；桌面不渲染。 */
  mobileTabs?: ReactNode
  /**
   * 手机树页头形态：
   * - `full`（默认）：标题 + 说明 + 操作；
   * - `actions-only`：不画标题文字（外层分段 / 子页胶囊已承担标题），
   *   只保留计数 / 说明 + 主操作 + ⋯ 的窄行。桌面分支完全不受影响。
   */
  mobileHead?: 'full' | 'actions-only'
}): JSX.Element {
  const mobile = useLayoutTier() !== 'expanded'
  const tabsFromContext = useMobileTabs()
  const tabs = mobileTabs ?? tabsFromContext
  if (mobile) {
    return (
      <div
        className="lp-page-scroll h-full overflow-y-auto bg-confetti lp-scroll"
        data-lp-scroll
        data-testid={testid}
      >
        <MobilePageHeader
          title={title}
          subtitle={subtitle}
          headMode={mobileHead}
          actionNodes={actions === undefined ? undefined : [actions]}
        >
          {tabs}
        </MobilePageHeader>
        <div className="lp-page-inner mx-auto w-full px-page pb-10 pt-3">
          {/* 第十四批：页头的「⋯」抽屉已删除，原来塞进抽屉的 toolbar 改成正文里的一列整宽行按钮。 */}
          {toolbar !== undefined ? (
            <div className="lp-m-toolbar-rows" data-lp-mobile-toolbar>
              {toolbar}
            </div>
          ) : null}
          <div className="lp-page-content">{children}</div>
        </div>
      </div>
    )
  }
  return (
    <div
      className="lp-page-scroll h-full overflow-y-auto bg-confetti lp-scroll"
      data-lp-scroll
      data-testid={testid}
    >
      <div className="lp-page-inner mx-auto w-full max-w-[1180px] px-page pb-10 pt-6">
        <header className="lp-page-header flex flex-wrap items-end justify-between gap-3 border-b-2 border-ink-900 pb-4">
          <div className="lp-page-title-wrap min-w-[10rem] flex-1">
            <h1 className="lp-page-title text-large-title text-ink-900">{title}</h1>
            {subtitle !== undefined ? (
              <p className="lp-page-subtitle mt-1 text-callout text-ink-500">{subtitle}</p>
            ) : null}
          </div>
          {actions !== undefined ? (
            <div className="lp-page-actions flex flex-wrap items-center gap-2">{actions}</div>
          ) : null}
        </header>
        {toolbar !== undefined ? <div className="lp-page-toolbar mt-4">{toolbar}</div> : null}
        <div className="lp-page-content mt-5 pb-10">{children}</div>
      </div>
    </div>
  )
}

export function PageCard({
  children,
  className,
  testid
}: {
  children: ReactNode
  className?: string
  testid?: string
}): JSX.Element {
  return (
    <section
      data-testid={testid}
      className={cn('rounded-card border-2 border-ink-900 bg-surface p-card shadow-hard', className)}
    >
      {children}
    </section>
  )
}

export function PageSection({
  title,
  aside,
  icon,
  children
}: {
  title: string
  aside?: ReactNode
  icon?: IconName
  children: ReactNode
}): JSX.Element {
  // 手机树只追加一个钩子类（lp-page-section），间距 / 标题压缩由
  // mobile-workbench.css 按 html[data-lp-tree='mobile'] 收口；桌面类名逐字不变。
  const mobile = useLayoutTier() !== 'expanded'
  return (
    <section className={cn('mt-7 first:mt-0', mobile && 'lp-page-section')}>
      <header className="mb-2 flex items-center justify-between gap-3">
        <h2
          className={cn(
            'flex items-center gap-2 text-title-3 text-ink-900',
            mobile && 'min-w-0'
          )}
        >
          {icon !== undefined ? <Icon name={icon} size={20} /> : null}
          {mobile ? <span className="min-w-0 truncate">{title}</span> : title}
        </h2>
        {aside}
      </header>
      {children}
    </section>
  )
}

export function KpiTile({
  label,
  value,
  hint,
  tone = 'paper'
}: {
  label: string
  value: string
  hint?: string
  tone?: 'paper' | 'coral' | 'sun' | 'mint' | 'sky' | 'lilac'
}): JSX.Element {
  const toneClass: Record<string, string> = {
    paper: 'bg-surface',
    coral: 'bg-c1',
    sun: 'bg-c2',
    mint: 'bg-c3',
    sky: 'bg-c4',
    lilac: 'bg-c5'
  }
  return (
    <div className={cn('rounded-card border-2 border-ink-900 px-4 py-3 shadow-hard-sm', toneClass[tone])}>
      <p className="text-footnote text-ink-500">{label}</p>
      <p className="mt-1 text-title-2 tabular-nums text-ink-900">{value}</p>
      {hint !== undefined ? <p className="mt-1 text-footnote text-ink-500">{hint}</p> : null}
    </div>
  )
}

export function EmptyPanel({
  title,
  body,
  action
}: {
  title: string
  body?: string
  action?: ReactNode
}): JSX.Element {
  return (
    <div className="rounded-card border-2 border-dashed border-dash bg-surface px-6 py-10 text-center">
      <p className="text-body font-semibold text-ink-900">{title}</p>
      {body !== undefined ? <p className="mt-1 text-callout text-ink-500">{body}</p> : null}
      {action !== undefined ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  )
}

/**
 * 封面卡：续读 / 读完 / 最近会话共用。
 * 封面走 `lpcover://` 协议并按清晰度偏好取小图；没有封面时退回几何渐变，
 * 不阻塞首屏。
 */
export function BookPoster({
  book,
  footer,
  onOpen,
  onRemove,
  removeLabel
}: {
  book: BookItem
  footer?: ReactNode
  onOpen?: () => void
  /** 传入后封面右上角出现 hover/键盘可达的「移出」按钮（合集/标签成员管理）。 */
  onRemove?: (book: BookItem) => void
  removeLabel?: string
}): JSX.Element {
  const src = coverSrcWithDisplay(window.reader.coverUrl(book.id), book.coverCustom ?? undefined)
  const gradient = coverGradient(book.title)
  // 手机树整理成员卡的字号收口（mobile-workbench.css 按 .lp-m-org-subpages 限定）；
  // 桌面不追加类名，像素与 DOM 不变。
  const mobile = useLayoutTier() !== 'expanded'
  const removeAriaLabel = removeLabel ?? t('common.remove')
  return (
    <article className="group flex min-w-0 flex-col">
      <div className="relative">
        <button
          type="button"
          onClick={onOpen}
          className="relative block aspect-[3/4] w-full overflow-hidden rounded-card border-2 border-ink-900 bg-cream text-left shadow-hard-sm lp-pressable"
          aria-label={book.title}
        >
          <span
            className="absolute inset-0"
            style={{ background: `linear-gradient(160deg, ${gradient.from}, ${gradient.to})` }}
            aria-hidden="true"
          />
          {book.coverPath !== null ? (
            <img
              src={src}
              alt=""
              loading="lazy"
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover"
              onError={(event) => {
                event.currentTarget.style.display = 'none'
              }}
            />
          ) : null}
          <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink-900/70 to-transparent px-2 pb-1.5 pt-6 text-caption font-semibold text-paper-100">
            {book.kind === 'comic'
              ? t('shelf.kind.comic')
              : book.kind === 'novel'
                ? t('shelf.kind.novel')
                : book.format.toUpperCase()}
          </span>
        </button>
        {onRemove ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onRemove(book)
            }}
            aria-label={removeAriaLabel}
            title={removeAriaLabel}
            data-testid="organize-member-remove"
            className="absolute right-1.5 top-1.5 z-10 flex h-7 w-7 items-center justify-center rounded-full border-2 border-ink-900 bg-paper-100/95 text-ink-900 opacity-0 shadow-hard-sm transition-opacity duration-150 hover:bg-red-600 hover:text-paper-100 focus-visible:opacity-100 group-hover:opacity-100"
          >
            <Icon name="close" size={16} />
          </button>
        ) : null}
      </div>
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          'mt-2 truncate text-left text-callout font-semibold text-ink-900 hover:underline',
          mobile && 'lp-book-poster-title'
        )}
      >
        {book.title}
      </button>
      <p
        className={cn(
          'truncate text-footnote text-ink-500',
          mobile && 'lp-book-poster-author'
        )}
      >
        {book.author ?? book.series ?? '—'}
      </p>
      {footer}
    </article>
  )
}

export function MiniBar({ percent }: { percent: number }): JSX.Element {
  return (
    <div className="mt-1.5 h-2 overflow-hidden rounded-pill border-2 border-ink-900 bg-cream" aria-hidden="true">
      <div className="h-full bg-accent" style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
    </div>
  )
}

