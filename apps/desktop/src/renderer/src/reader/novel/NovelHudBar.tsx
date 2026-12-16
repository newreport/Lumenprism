import { useEffect, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { Icon } from '@/ui'
import { FavoriteButton } from '@/components/FavoriteButton'
import { AutoReadControl } from '../shared/autoRead'
import { CompactMenuItem } from '@/features/reader-shell/ReaderTopBar'
import { useTouchLayout } from '@/lib/useLayoutTier'
import type { NovelTopBarProps } from './NovelReaderChrome'

/**
 * 主题插件 v2「小说 HUD 指令条」（layout.readerMenu === 'hud'）。
 *
 * 一条等宽、直角、细框的指令条取代 classic 的小说顶栏 + 底部翻页浮条。
 * 所有动作都由 NovelReader 传入的同一批 handler / state 承担，不另造状态：
 * - 返回 / 收藏 / 书名（目录）/ 阅读方式 / 自动阅读 / 设置 / 更多 与 NovelTopBar 同源；
 * - 标注 / 搜索在 HUD 里提升为直接指令（classic 里它们藏在「更多」菜单），
 *   同名 testid 只出现一次；
 * - paged 流的上一页 / 下一页 / 页码并入本指令条（classic 的 NovelPagedBar）。
 *
 * 面板仍由 ReaderPanelHost 渲染：320px 正常流停靠、挤压正文、图钉按 side 分别记录，
 * 这些行为在 NovelReader 里不变。classic 路径不渲染本组件。
 */

export interface NovelHudBarProps extends NovelTopBarProps {
  /** 是否渲染翻页组（与 classic NovelPagedBar 的出现条件一致）。 */
  pagedAvailable: boolean
  onPrevPage(): void
  onNextPage(): void
}

/** 等宽指令按钮：细右分隔线、直角、hover 底色。 */
function HudCommand({
  testId,
  label,
  active = false,
  ariaExpanded,
  disabled,
  title,
  onClick,
  children,
  badge
}: {
  testId?: string
  label: string
  active?: boolean
  ariaExpanded?: boolean
  disabled?: boolean
  title?: string
  onClick?: () => void
  children?: ReactNode
  badge?: ReactNode
}): JSX.Element {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      title={title ?? label}
      aria-pressed={active || undefined}
      aria-expanded={ariaExpanded}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-none border-r border-ink-900/15 px-2',
        'font-mono text-caption font-semibold tracking-wide',
        active
          ? 'bg-accent text-accent-contrast'
          : 'text-ink-700 hover:bg-cream hover:text-ink-900',
        disabled && 'cursor-not-allowed opacity-45'
      )}
    >
      {children}
      <span className="lp-hud-label">{label}</span>
      {badge}
    </button>
  )
}

/** 按键帽形态的翻页按钮：[←] 上一页 / [→] 下一页。 */
function HudTurnButton({
  glyph,
  label,
  onClick
}: {
  glyph: string
  label: string
  onClick(): void
}): JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        'flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap rounded-none px-2',
        'font-mono text-caption font-semibold text-ink-700',
        'hover:bg-cream hover:text-ink-900'
      )}
    >
      <kbd
        className={cn(
          'inline-flex h-5 min-w-[20px] items-center justify-center rounded-none',
          'border border-ink-900 bg-cream px-1 text-caption leading-none text-ink-900'
        )}
      >
        {glyph}
      </kbd>
      <span className="lp-hud-label">{label}</span>
    </button>
  )
}

export function NovelHudBar(props: NovelHudBarProps): JSX.Element {
  const {
    theme,
    bookId,
    bookTitle,
    totalChapters,
    currentIndex,
    percent,
    flow,
    flowLocked,
    pagedPage,
    pagedPages,
    opening,
    autoRead,
    settingsOpen,
    annotationsOpen,
    annotationCount,
    audioOpen,
    audioAvailable,
    onToggleAudio,
    onExit,
    onOpenToc,
    onToggleAnnotations,
    onOpenSearch,
    aiEnabled,
    onOpenAi,
    onApplyFlow,
    onToggleSettings,
    onMoreOpenChange,
    onOpenMindMap,
    onOpenTranslate,
    pagedAvailable,
    onPrevPage,
    onNextPage
  } = props

  const touchLayout = useTouchLayout()

  /*
   * 第十四批：HUD 档不再有「⋯」弹层，条目改为常驻工具行。
   * 原来 `onMoreOpenChange` 是在菜单打开时通知 NovelReader 把「导图 / 翻译」两页签
   * 追加进右面板；现在这些入口始终可见，所以在挂载时就应当常开，
   * 否则那两个页签会永远找不到入口。
   */
  useEffect(() => {
    onMoreOpenChange?.(true)
  }, [onMoreOpenChange])

  const subtitle =
    totalChapters > 0
      ? flow === 'paged'
        ? t('novel.progress-paged', {
            pagedPage: pagedPage + 1,
            pagedPages,
            currentIndex: currentIndex + 1,
            totalChapters
          })
        : t('novel.progress-chapter', {
            currentIndex: currentIndex + 1,
            totalChapters,
            percent
          })
      : opening
        ? t('novel.opening')
        : t('novel.no-chapters')

  /* 触控档把阅读方式 / 自动阅读收进「⋯」菜单；expanded 仍在指令条原位。 */
  const renderFlowControl = (inMenu: boolean): JSX.Element => (
    <div
      data-lp-reader-slot={inMenu ? undefined : 'mode'}
      data-lp-compact-control={inMenu ? 'true' : undefined}
      data-testid="novel-flow"
      role="group"
      aria-label={t('novel.reading-mode')}
      className={cn(
        'flex shrink-0 items-center overflow-hidden border-ink-900',
        inMenu ? 'w-full rounded-none border' : 'h-9 rounded-none border'
      )}
    >
      {(
        [
          { key: 'scroll', label: t('reader.comic.direction-ttb') },
          { key: 'paged', label: t('novel.mode.paged') }
        ] as const
      ).map((item) => (
        <button
          key={item.key}
          type="button"
          data-testid={`novel-flow-${item.key}`}
          aria-pressed={flow === item.key}
          disabled={flowLocked}
          title={flowLocked ? t('novel.vertical-mode-locked') : undefined}
          onClick={() => onApplyFlow(item.key)}
          data-locked={flowLocked ? 'true' : undefined}
          style={flowLocked && flow !== item.key ? { opacity: 0.45 } : undefined}
          className={cn(
            'h-full border-r border-ink-900 px-2 font-mono text-caption font-semibold transition-colors last:border-r-0',
            inMenu && 'flex-1',
            flow === item.key
              ? 'bg-accent text-accent-contrast'
              : 'bg-surface text-ink-700 hover:bg-cream hover:text-ink-900',
            'disabled:cursor-not-allowed'
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  )

  const renderAutoControl = (inMenu: boolean): JSX.Element => (
    <span
      data-lp-reader-slot={inMenu ? undefined : 'auto'}
      data-lp-compact-control={inMenu ? 'true' : undefined}
      className={inMenu ? 'flex w-full items-center' : 'contents'}
    >
      <AutoReadControl
        variant="bar"
        tone={theme === 'dark' ? 'dark' : 'light'}
        enabled={autoRead.enabled}
        running={autoRead.running}
        paused={autoRead.paused}
        stopped={autoRead.stopped}
        stopReason={autoRead.stopReason}
        intervalMs={autoRead.intervalMs}
        onToggle={autoRead.toggle}
        onResume={autoRead.resume}
        onIntervalChange={autoRead.changeInterval}
      />
    </span>
  )

  return (
    <header
      data-lp-reader-hud
      data-lp-reader-topbar
      className={cn(
        'z-20 flex min-h-12 shrink-0 flex-wrap items-center gap-x-1 gap-y-1 rounded-none',
        'border-b border-ink-900 bg-surface px-1 py-1 font-mono text-ink-900'
      )}
    >
      {/* 返回 + 收藏 */}
      <span data-lp-reader-slot="back" className="flex h-9 items-center border-r border-ink-900/15">
        <button
          type="button"
          data-testid="reader-back"
          aria-label={t('shelf.title')}
          title={t('shelf.title')}
          onClick={onExit}
          className="flex h-9 w-9 items-center justify-center rounded-none text-ink-700 transition-colors hover:bg-cream hover:text-ink-900"
        >
          <Icon name="chevron-left" size={16} />
        </button>
        <span data-lp-reader-slot="favorite" className="contents">
          <FavoriteButton
            bookId={bookId}
            tone="dark"
            size="sm"
            testId="reader-favorite"
            className="rounded-none"
          />
        </span>
      </span>

      {/* 书名 / 章节进度（点开目录） */}
      <button
        type="button"
        data-lp-reader-slot="title"
        data-testid="novel-toc-title"
        aria-label={t('novel.open-toc')}
        title={t('novel.toc-title-hint')}
        onClick={onOpenToc}
        disabled={totalChapters === 0}
        className="lp-reader-title flex min-w-[120px] flex-1 flex-col justify-center px-2 text-left disabled:cursor-default"
      >
        <span
          className="flex min-w-0 items-center gap-1 font-mono text-caption font-semibold leading-tight"
          title={bookTitle}
        >
          <Icon name="book" size={16} className="shrink-0" />
          <span className="truncate">{bookTitle}</span>
        </span>
        <span className="mt-0.5 truncate font-mono text-caption leading-tight tabular-nums text-ink-500">
          {subtitle}
        </span>
      </button>

      {/* 翻页：仅 paged 流，与 classic NovelPagedBar 同条件、同 testid */}
      {pagedAvailable ? (
        <div
          data-testid="novel-paged-bar"
          className="flex h-9 shrink-0 items-center overflow-hidden rounded-none border border-ink-900/15"
        >
          <HudTurnButton glyph="←" label={t('reader.prev-page')} onClick={onPrevPage} />
          <span className="lp-hud-page-label min-w-[92px] text-center font-mono text-caption font-semibold tabular-nums text-ink-500">
            {t('novel.progress-page-chapter', {
              page: pagedPage + 1,
              pages: pagedPages,
              chapterIndex: currentIndex + 1
            })}
          </span>
          <HudTurnButton glyph="→" label={t('reader.next-page')} onClick={onNextPage} />
        </div>
      ) : null}

      {/* 标注 / 搜索：classic 里在「更多」菜单，HUD 提升为直接指令 */}
      <span className="flex h-9 items-center border-r border-ink-900/15">
        <HudCommand
          testId="novel-annotations-toggle"
          label={t('annotations.panel-title')}
          active={annotationsOpen}
          ariaExpanded={annotationsOpen}
          onClick={onToggleAnnotations}
          badge={
            annotationCount > 0 ? (
              <span className="ml-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-none bg-c2 px-1 text-caption leading-none tabular-nums">
                {annotationCount > 99 ? '99+' : annotationCount}
              </span>
            ) : undefined
          }
        />
        <HudCommand
          testId="novel-search-toggle"
          label={t('novel.search')}
          onClick={onOpenSearch}
        />
      </span>

      {/* 阅读方式 / 自动阅读：触控档收进「⋯」菜单，expanded 原位渲染 */}
      {!touchLayout ? renderFlowControl(false) : null}
      {!touchLayout ? renderAutoControl(false) : null}

      {/* 设置（字体 / 字号 / 行距 / 页边距 / 对齐 / 方向 / 翻页动画 / 主题 / TTS 等都在右侧面板） */}
      <button
        type="button"
        data-lp-reader-slot="settings"
        data-testid="novel-settings-toggle"
        aria-label={t('reader.settings')}
        aria-expanded={settingsOpen}
        onClick={() => {
          onToggleSettings()
        }}
        className={cn(
          'flex h-9 shrink-0 items-center rounded-none border-r border-ink-900/15 px-2.5',
          'font-mono text-caption font-semibold',
          settingsOpen
            ? 'bg-accent text-accent-contrast'
            : 'text-ink-700 hover:bg-cream hover:text-ink-900'
        )}
      >
        Aa
      </button>

      {/* 工具行（第十四批）：原「⋯」里的条目全部下沉到这里，一行横向可滚。 */}
      <div
        data-testid="novel-tool-row"
        data-lp-reader-toolrow
        className="lp-scroll flex w-full min-w-0 items-center gap-1 overflow-x-auto overflow-y-hidden pt-1"
      >
        {renderFlowControl(true)}
        {renderAutoControl(true)}
        <CompactMenuItem
          testId="novel-compact-settings"
          label={t('reader.settings')}
          className="h-11 shrink-0 rounded-none px-2.5 font-mono"
          onClick={onToggleSettings}
        />
        {aiEnabled === true && onOpenAi !== undefined ? (
          <CompactMenuItem
            testId="novel-ai-toggle"
            label={t('ai.title')}
            className="h-11 shrink-0 rounded-none px-2.5 font-mono text-caption"
            onClick={onOpenAi}
          />
        ) : null}
        {onToggleAudio !== undefined ? (
          <CompactMenuItem
            testId="novel-audio-toggle"
            label={t('audio.title')}
            ariaExpanded={audioOpen}
            className="h-11 shrink-0 rounded-none px-2.5 font-mono text-caption"
            onClick={onToggleAudio}
          />
        ) : null}
        {onOpenMindMap !== undefined ? (
          <CompactMenuItem
            testId="novel-mindmap-toggle"
            label={t('mindmap.title')}
            className="h-11 shrink-0 rounded-none px-2.5 font-mono text-caption"
            onClick={onOpenMindMap}
          />
        ) : null}
        {onOpenTranslate !== undefined ? (
          <CompactMenuItem
            testId="novel-translate-toggle"
            label={t('batch-translate.title')}
            className="h-11 shrink-0 rounded-none px-2.5 font-mono text-caption"
            onClick={onOpenTranslate}
          />
        ) : null}
      </div>
    </header>
  )
}
