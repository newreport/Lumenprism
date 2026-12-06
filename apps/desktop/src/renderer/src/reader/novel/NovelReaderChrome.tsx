import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  NOVEL_FONT_MAX,
  NOVEL_FONT_MIN,
  PAGE_TURN_ANIMATIONS,
  type PageTurnAnimation
} from '@reader/core'
import type { NovelDirection } from '@reader/core'
import type { CustomFontInfo } from '../../../../shared/ipc'
import { cn } from '@/lib/cn'
import { BookIcon, ChevronRightIcon } from '@/components/icons'
import { FavoriteButton } from '@/components/FavoriteButton'
import { Button, IconButton, Select, Slider } from '@/ui'
import { AutoReadControl, type AutoReadApi } from '../shared/autoRead'
import type { NovelTtsController } from './useNovelTts'
import {
  NOVEL_ALIGN_OPTIONS,
  NOVEL_DIRECTION_OPTIONS,
  NOVEL_FONT_SIZES,
  NOVEL_TOKENS,
  NOVEL_VERTICAL_OPTIONS,
  type NovelTextAlign,
  type NovelTheme,
  type NovelTokens,
  type NovelVerticalAlign
} from './novelTheme'
import type { NovelFlow } from '../shared/preferences'
import {
  NOVEL_FONT_FAMILY_OPTIONS,
  NOVEL_LINE_SPACING_OPTIONS,
  NOVEL_PAGE_MARGIN_OPTIONS,
  type NovelFontFamily,
  type NovelLayoutPrefs,
  type NovelLineSpacing,
  type NovelPageMargin,
  type NovelSpread
} from '../shared/preferences'
import { t } from '@/lib/i18n'

/**
 * 小说阅读器的「外壳」三件套：顶栏、翻页浮条、设置面板。
 *
 * 拆出来的原因：`NovelReader` 里滚动 / 分页 / 接章 / TTS 的引擎逻辑已经很重，
 * 再塞 600 行纯展示 JSX 就没法读了。这里只做视图，所有状态与回调用 props 传进来，
 * 不持有任何自己的业务状态 —— 唯一的例外是设置面板的展开动画。
 */

/** 与阅读器其余动效同一条曲线（iOS 的 ease-out）。 */
const EASE = [0.22, 1, 0.36, 1] as const

/** 设置面板里的单选胶囊：选中读主题色，未选读奶油底，描边统一 2px 墨线。 */
function choiceClass(active: boolean, compact = false): string {
  return cn(
    'flex flex-1 items-center justify-center rounded-pill border-2 border-ink-900 transition-colors disabled:cursor-not-allowed disabled:opacity-45',
    compact ? 'h-8 text-caption' : 'h-9 text-footnote',
    active ? 'bg-accent font-semibold text-accent-contrast' : 'bg-cream font-medium text-ink-900 hover:bg-surface'
  )
}

const THEME_OPTIONS: ReadonlyArray<{ key: NovelTheme; label: string }> = [
  { key: 'light', get label() { return t('theme.light') } },
  { key: 'sepia', get label() { return t('theme.sepia') } },
  { key: 'dark', get label() { return t('theme.dark') } }
]

export interface NovelTopBarProps {
  tokens: NovelTokens
  theme: NovelTheme
  /** 收藏星标订阅用（见 FavoriteButton：它读 store 活状态，不读这里的快照） */
  bookId: string
  bookTitle: string
  totalChapters: number
  currentIndex: number
  percent: number
  flow: NovelFlow
  /** 竖排只有翻页一种内核：锁定阅读方式切换（按钮禁用并说明原因） */
  flowLocked?: boolean
  pagedPage: number
  pagedPages: number
  opening: boolean
  autoRead: AutoReadApi
  settingsOpen: boolean
  annotationsOpen: boolean
  annotationCount: number
  /** B12：听书面板（本地音轨 + Media Overlays） */
  audioOpen?: boolean
  audioAvailable?: boolean
  onToggleAudio?(): void
  onExit(): void
  onOpenToc(): void
  onToggleAnnotations(): void
  onOpenSearch(): void
  /** B6：AI 关闭时不渲染入口 */
  aiEnabled?: boolean
  onOpenAi?(): void
  onApplyFlow(next: NovelFlow): void
  onToggleSettings(): void
  /** 「⋯」开合时通知阅读器，用于给右面板追加 导图 / 翻译 页签。 */
  onMoreOpenChange?(open: boolean): void
  onOpenMindMap?(): void
  onOpenTranslate?(): void
}

/** 顶栏：返回、书名（点开目录）、自动阅读、阅读方式、Aa。 */
export function NovelTopBar(props: NovelTopBarProps): JSX.Element {
  const { tokens, theme, bookId, bookTitle, totalChapters, currentIndex, percent, flow, pagedPage, pagedPages, opening, autoRead, settingsOpen, annotationsOpen, annotationCount, onExit, onOpenToc, onToggleAnnotations, onOpenSearch, aiEnabled, onOpenAi, onApplyFlow, onToggleSettings } = props
  const audioOpen = props.audioOpen === true
  const onToggleAudio = props.onToggleAudio
  const flowLocked = props.flowLocked === true
  const [moreOpen, setMoreOpen] = useState(false)

  useEffect(() => {
    if (!moreOpen) return undefined
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Element && target.closest('[data-lp-novel-more]') !== null) return
      setMoreOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setMoreOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [moreOpen])

  useEffect(() => {
    props.onMoreOpenChange?.(moreOpen)
  }, [moreOpen, props.onMoreOpenChange])

  return (
    <header
      data-lp-reader-topbar
      className="z-20 flex h-12 shrink-0 items-center gap-1.5 border-b-2 border-ink-900 bg-surface px-2 text-ink-900"
    >
      <span data-lp-reader-slot="back" className="contents">
        <IconButton icon="chevron-left" label={t('shelf.title')} title={t('shelf.title')} variant="quiet" data-testid="reader-back" onClick={onExit} />
        <FavoriteButton bookId={bookId} tone="dark" size="sm" testId="reader-favorite" />
      </span>

      <button
        type="button"
        data-lp-reader-slot="title"
        data-testid="novel-toc-title"
        aria-label={t('novel.open-toc')}
        title={t('novel.toc-title-hint')}
        onClick={onOpenToc}
        disabled={totalChapters === 0}
        className="min-w-0 flex-1 px-1 text-left transition-opacity hover:opacity-75 disabled:cursor-default disabled:hover:opacity-100"
      >
        <p className="flex min-w-0 items-center gap-1 text-callout font-bold" title={bookTitle}>
          <BookIcon size={12} />
          <span className="truncate">{bookTitle}</span>
        </p>
        <p className="mt-0.5 truncate text-caption tabular-nums text-ink-500">
          {totalChapters > 0
            ? flow === 'paged'
              ? t('novel.progress-paged', { pagedPage: pagedPage + 1, pagedPages: pagedPages, currentIndex: currentIndex + 1, totalChapters: totalChapters })
              : t('novel.progress-chapter', { currentIndex: currentIndex + 1, totalChapters: totalChapters, percent: percent })
            : opening
              ? t('novel.opening')
              : t('novel.no-chapters')}
        </p>
      </button>

      <div
        data-lp-reader-slot="mode"
        data-testid="novel-flow"
        className="flex h-8 shrink-0 items-center overflow-hidden rounded-pill border-2 border-ink-900 bg-surface"
        role="group"
        aria-label={t('novel.reading-mode')}
      >
        {([
          { key: 'scroll', label: t('reader.comic.direction-ttb') },
          { key: 'paged', label: t('novel.mode.paged') }
        ] as const).map((item) => (
          <button
            key={item.key}
            type="button"
            data-testid={`novel-flow-${item.key}`}
            aria-pressed={flow === item.key}
            disabled={flowLocked}
            title={flowLocked ? t('novel.vertical-mode-locked') : undefined}
            onClick={() => onApplyFlow(item.key)}
            className={cn(
              'h-full border-r-2 border-ink-900 px-2 text-caption font-bold transition-colors last:border-r-0',
              flow === item.key
                ? 'bg-accent text-accent-contrast'
                : 'bg-surface text-ink-700 hover:bg-cream hover:text-ink-900',
              'disabled:cursor-not-allowed'
            )}
            data-locked={flowLocked ? 'true' : undefined}
            style={flowLocked && flow !== item.key ? { opacity: 0.45 } : undefined}
          >
            {item.label}
          </button>
        ))}
      </div>

      <span data-lp-reader-slot="auto" className="contents">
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

      <button
        type="button"
        data-lp-reader-slot="settings"
        aria-label={t('reader.settings')}
        aria-expanded={settingsOpen}
        data-testid="novel-settings-toggle"
        onClick={() => {
          setMoreOpen(false)
          onToggleSettings()
        }}
        className={cn(
          'h-8 shrink-0 rounded-pill border-2 border-ink-900 px-2.5 text-callout font-bold transition-colors',
          settingsOpen ? 'bg-accent text-accent-contrast' : 'bg-surface text-ink-900 hover:bg-cream'
        )}
      >
        Aa
      </button>

      <span data-lp-reader-slot="more" data-lp-novel-more className="relative shrink-0">
        <IconButton
          icon="more"
          label={t('reader.more')}
          title={t('reader.more')}
          variant="solid"
          active={moreOpen}
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((value) => !value)}
        />
        {moreOpen ? (
          <div className="absolute right-0 top-10 z-50 flex w-[240px] flex-col gap-1 rounded-panel border-2 border-ink-900 bg-surface p-1.5 text-ink-900 shadow-hard">
            <button
              type="button"
              data-testid="novel-search-toggle"
              onClick={() => {
                setMoreOpen(false)
                onOpenSearch()
              }}
              className="flex h-9 w-full items-center gap-2 rounded-pill px-2.5 text-left text-callout font-bold text-ink-700 transition-colors hover:bg-cream hover:text-ink-900"
            >
              {t('novel.search')}
            </button>
            {aiEnabled === true && onOpenAi !== undefined ? (
              <button
                type="button"
                data-testid="novel-ai-toggle"
                onClick={() => {
                  setMoreOpen(false)
                  onOpenAi()
                }}
                className="flex h-9 w-full items-center gap-2 rounded-pill px-2.5 text-left text-callout font-bold text-ink-700 transition-colors hover:bg-cream hover:text-ink-900"
              >
                {t('ai.title')}
              </button>
            ) : null}
            {onToggleAudio !== undefined ? (
              <button
                type="button"
                data-testid="novel-audio-toggle"
                aria-expanded={audioOpen}
                onClick={() => {
                  setMoreOpen(false)
                  onToggleAudio()
                }}
                className="flex h-9 w-full items-center gap-2 rounded-pill px-2.5 text-left text-callout font-bold text-ink-700 transition-colors hover:bg-cream hover:text-ink-900"
              >
                {t('audio.title')}
                {props.audioAvailable === true ? <span className="ml-auto h-2 w-2 rounded-pill bg-c3" /> : null}
              </button>
            ) : null}
            <button
              type="button"
              data-testid="novel-annotations-toggle"
              aria-expanded={annotationsOpen}
              onClick={() => {
                setMoreOpen(false)
                onToggleAnnotations()
              }}
              className={cn(
                'flex h-9 w-full items-center gap-2 rounded-pill px-2.5 text-left text-callout font-bold transition-colors',
                annotationsOpen
                  ? 'bg-accent text-accent-contrast'
                  : 'text-ink-700 hover:bg-cream hover:text-ink-900'
              )}
            >
              {t('annotations.panel-title')}
              {annotationCount > 0 ? (
                <span className="ml-auto rounded-pill bg-c2 px-1.5 text-caption tabular-nums leading-4">
                  {annotationCount > 99 ? '99+' : annotationCount}
                </span>
              ) : null}
            </button>
            {props.onOpenMindMap !== undefined ? (
              <button
                type="button"
                data-testid="novel-mindmap-toggle"
                onClick={() => {
                  setMoreOpen(false)
                  props.onOpenMindMap?.()
                }}
                className="flex h-9 w-full items-center gap-2 rounded-pill px-2.5 text-left text-callout font-bold text-ink-700 transition-colors hover:bg-cream hover:text-ink-900"
              >
                {t('mindmap.title')}
              </button>
            ) : null}
            {props.onOpenTranslate !== undefined ? (
              <button
                type="button"
                data-testid="novel-translate-toggle"
                onClick={() => {
                  setMoreOpen(false)
                  props.onOpenTranslate?.()
                }}
                className="flex h-9 w-full items-center gap-2 rounded-pill px-2.5 text-left text-callout font-bold text-ink-700 transition-colors hover:bg-cream hover:text-ink-900"
              >
                {t('batch-translate.title')}
              </button>
            ) : null}
          </div>
        ) : null}
      </span>
    </header>
  )
}
export interface NovelPagedBarProps {
  tokens: NovelTokens
  page: number
  pages: number
  chapterIndex: number
  /** 工具栏自动隐藏时同步淡出；不改变布局，只改透明度与命中 */
  visible?: boolean
  onPrev(): void
  onNext(): void
}

/** 左右翻页模式底部的悬浮翻页条。 */
export function NovelPagedBar(props: NovelPagedBarProps): JSX.Element {
  const { page, pages, chapterIndex, visible = true, onPrev, onNext } = props

  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center transition-opacity duration-300"
      style={{ opacity: visible ? 1 : 0, pointerEvents: 'none' }}
      aria-hidden={visible ? undefined : true}
    >
      <div
        data-testid="novel-paged-bar"
        className="pointer-events-auto flex h-12 items-center gap-2 rounded-pill border-2 border-ink-900 bg-surface px-2 text-ink-900 shadow-hard"
        style={{ pointerEvents: visible ? 'auto' : 'none' }}
      >
        <IconButton
          icon="chevron-left"
          label={t('reader.prev-page')}
          variant="solid"
          onClick={onPrev}
        />
        <span className="min-w-[92px] text-center text-caption font-bold tabular-nums text-ink-700">
          {t('novel.progress-page-chapter', { page: page + 1, pages: pages, chapterIndex: chapterIndex + 1 })}</span>
        <IconButton
          icon="chevron-right"
          label={t('reader.next-page')}
          variant="solid"
          onClick={onNext}
        />
      </div>
    </div>
  )
}

export interface NovelTtsMenuState {
  x: number
  y: number
  chapterIndex: number
  blockIndex: number
}

export interface NovelTtsMenuProps {
  tokens: NovelTokens
  menu: NovelTtsMenuState
  onClose(): void
  onStartHere(): void
}

/** 正文右键菜单：只提供「从此处开始朗读」。 */
export function NovelTtsMenu(props: NovelTtsMenuProps): JSX.Element {
  const { menu, onClose, onStartHere } = props

  return (
    <>
      <div
        className="fixed inset-0 z-40"
        onClick={onClose}
        onContextMenu={(event) => {
          event.preventDefault()
          onClose()
        }}
        aria-hidden
      />
      <div
        data-testid="novel-tts-context"
        className="fixed z-50 w-[208px] rounded-card border-2 border-ink-900 bg-surface p-1.5 text-ink-900 shadow-hard"
        style={{
          left: Math.max(8, Math.min(menu.x, window.innerWidth - 224)),
          top: Math.max(8, Math.min(menu.y, window.innerHeight - 96))
        }}
      >
        <button
          type="button"
          data-testid="novel-tts-start-here"
          onClick={onStartHere}
          className="flex h-9 w-full items-center rounded-pill px-2.5 text-left text-callout font-bold transition-colors hover:bg-cream"
        >
          {t('novel.tts.start-here')}</button>
        <p className="px-2.5 pt-1.5 text-caption text-ink-500">
          {t('novel.tts.position', { chapterIndex: menu.chapterIndex + 1, blockIndex: menu.blockIndex + 1 })}</p>
      </div>
    </>
  )
}

export interface NovelSettingsPanelProps {
  open: boolean
  tokens: NovelTokens
  fontSize: number
  fontDraft: string | null
  direction: NovelDirection
  textAlign: NovelTextAlign
  verticalAlign: NovelVerticalAlign
  theme: NovelTheme
  pageTurn: PageTurnAnimation
  layout: NovelLayoutPrefs
  /** 当前窗口是否真的排成了双页（窄窗会退回单页） */
  doubleActive: boolean
  /** B8：阅读标尺是全局开关 */
  rulerEnabled: boolean
  ttsPluginActive: boolean
  tts: NovelTtsController
  onClose(): void
  onFontDraft(next: string | null): void
  onCommitFontDraft(): void
  onNudgeFontSize(step: number): void
  onApplyFontSize(size: number): void
  onApplyDirection(next: NovelDirection): void
  onApplyTextAlign(next: NovelTextAlign): void
  onApplyVerticalAlign(next: NovelVerticalAlign): void
  onApplyFontFamily(next: NovelFontFamily): void
  /** B14：自定义字体列表与选择；null 表示回到内置字体栈。 */
  customFonts: CustomFontInfo[]
  onApplyCustomFont(next: string | null): void
  onApplyLineSpacing(next: NovelLineSpacing): void
  onApplyPageMargin(next: NovelPageMargin): void
  onApplySpread(next: NovelSpread): void
  onApplyBionic(next: boolean): void
  onApplyFocusMode(next: boolean): void
  onToggleReadingRuler(): void
  onApplyTheme(next: NovelTheme): void
  onApplyPageTurn(next: PageTurnAnimation): void
  /** 嵌入 ReaderPanelHost 时去掉浮层壳、遮罩与标题栏。 */
  embedded?: boolean
}

/**
 * Aa 设置面板：字号（预设 + 自由输入）、排版方向、版式、主题、翻页动画、朗读。
 *
 * 面板本身不持有字号草稿状态：草稿在阅读器里（切书 / 卸载时也要能读到最后一次输入），
 * 这里只把输入事件原样转给回调。
 */
export function NovelSettingsPanel(props: NovelSettingsPanelProps): JSX.Element {
  const {
    open,
    tokens,
    fontSize,
    fontDraft,
    direction,
    textAlign,
    verticalAlign,
    theme,
    pageTurn,
    layout,
    doubleActive,
    rulerEnabled,
    ttsPluginActive,
    tts,
    onClose,
    onFontDraft,
    onCommitFontDraft,
    onNudgeFontSize,
    onApplyFontSize,
    onApplyDirection,
    onApplyTextAlign,
    onApplyVerticalAlign,
    onApplyFontFamily,
    customFonts,
    onApplyCustomFont,
    onApplyLineSpacing,
    onApplyPageMargin,
    onApplySpread,
    onApplyBionic,
    onApplyFocusMode,
    onToggleReadingRuler,
    onApplyTheme,
    onApplyPageTurn,
    embedded = false
  } = props

  const body = (
    <>
            <div className="flex items-baseline justify-between">
              <p className="text-caption font-bold uppercase tracking-[0.12em] text-ink-500">
                {t('novel.font-size')}</p>
              <span
                className="text-caption font-bold tabular-nums text-ink-500"
                data-testid="novel-font-value"
                data-font-size={fontSize}
              >
                {fontSize}px
              </span>
            </div>

            {/* 四档快捷预设：只是入口，不是合法值域（REQ-07.2 / 07.3） */}
            <div className="mt-2 flex items-center gap-1.5">
              {NOVEL_FONT_SIZES.map((size) => {
                const active = fontSize === size
                return (
                  <button
                    key={size}
                    type="button"
                    aria-label={t('novel.font-size-value', { count: size })}
                    aria-pressed={active}
                    title={`${size}px`}
                    onClick={() => onApplyFontSize(size)}
                    className={cn(
                      'flex h-10 flex-1 items-center justify-center rounded-pill border-2 border-ink-900 transition-colors',
                      active ? 'bg-accent text-accent-contrast' : 'bg-surface text-ink-900 hover:bg-cream'
                    )}
                    style={{
                      // 「A」的字号用**相对比例**，不用 `size - 7`：
                      // 自由输入放开到 12–40 之后，40px 会算出 33px 的按钮文字，
                      // 把 40px 高的按钮撑变形（REQ-07.3 引入自由输入的直接后果）。
                      fontSize: `${Math.round(size * 0.72)}px`,
                      fontWeight: 500
                    }}
                  >
                    A
                  </button>
                )
              })}
            </div>

            {/*
              自由输入（REQ-07.3）：Enter 提交、Esc 丢弃；
              非数字 / 越界 → 退回上一个有效值 + toast（在 commitFontDraft 里）。
              ↑ / ↓ ±1px，Shift + ↑ / ↓ ±5px（REQ-07.4），点号与输入同框更符合直觉。
            */}
            <div className="mt-2 flex items-center gap-2">
              <input
                data-testid="novel-font-input"
                type="text"
                inputMode="numeric"
                aria-label={t('novel.font-size-aria', { NOVEL_FONT_MIN: NOVEL_FONT_MIN, NOVEL_FONT_MAX: NOVEL_FONT_MAX })}
                value={fontDraft ?? String(fontSize)}
                onChange={(event) => onFontDraft(event.target.value)}
                onBlur={onCommitFontDraft}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    onCommitFontDraft()
                    return
                  }
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    onFontDraft(null)
                    event.currentTarget.blur()
                    return
                  }
                  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                    // 必须 preventDefault：否则 ↑/↓ 会把光标跳到字首/字尾（REQ-07.4）
                    event.preventDefault()
                    const step = event.shiftKey ? 5 : 1
                    onNudgeFontSize(event.key === 'ArrowUp' ? step : -step)
                  }
                }}
                className="h-9 min-w-0 flex-1 rounded-pill border-2 border-ink-900 bg-cream px-2.5 text-center text-callout font-bold tabular-nums text-ink-900 outline-none transition-shadow focus-visible:shadow-hard-sm"
              />
              <span className="shrink-0 text-caption tabular-nums text-ink-400">
                {NOVEL_FONT_MIN}–{NOVEL_FONT_MAX}
              </span>
            </div>

            <p className="mt-4 text-caption font-semibold uppercase tracking-[0.12em] text-ink-400">
              {t('novel.font')}</p>
            <div
              className="mt-2 grid grid-cols-5 gap-1"
              role="radiogroup"
              aria-label={t('novel.font.aria')}
              data-testid="novel-font-family"
              data-font-family={layout.fontFamily}
            >
              {NOVEL_FONT_FAMILY_OPTIONS.map((option) => {
                const active = layout.fontFamily === option.key
                return (
                  <button
                    key={option.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid={`novel-font-family-${option.key}`}
                    title={option.label}
                    onClick={() => onApplyFontFamily(option.key)}
                    className={cn(choiceClass(active, true), 'flex-none')}
                    style={{ fontFamily: option.stack }}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>

            {customFonts.length > 0 ? (
              <label className="mt-2 flex items-center gap-2" data-testid="novel-custom-font">
                <span className="shrink-0 text-caption text-ink-400">
                  {t('novel.custom-font')}
                </span>
                <select
                  value={layout.customFontId ?? ''}
                  onChange={(event) => onApplyCustomFont(event.target.value || null)}
                  className="h-8 min-w-0 flex-1 rounded-pill border-2 border-ink-900 bg-cream px-2 text-footnote text-ink-900 outline-none"
                >
                  <option value="">{t('novel.custom-font.none')}</option>
                  {customFonts.map((font) => (
                    <option key={font.id} value={font.id}>
                      {font.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <div className="mt-3 flex items-center justify-between">
              <p className="text-caption font-bold uppercase tracking-[0.12em] text-ink-500">
                {t('novel.line-spacing')}</p>
              <p className="text-caption font-bold uppercase tracking-[0.12em] text-ink-500">
                {t('novel.page-margin')}</p>
            </div>
            <div className="mt-2 flex items-center gap-1.5">
              <div
                className="flex flex-1 items-center gap-1"
                role="radiogroup"
                aria-label={t('novel.line-spacing')}
                data-testid="novel-line-spacing"
                data-line-spacing={layout.lineSpacing}
              >
                {NOVEL_LINE_SPACING_OPTIONS.map((option) => {
                  const active = layout.lineSpacing === option.key
                  return (
                    <button
                      key={option.key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      data-testid={`novel-line-spacing-${option.key}`}
                      title={`${option.label} · ${option.ratio}`}
                      onClick={() => onApplyLineSpacing(option.key)}
                      className={choiceClass(active, true)}
                    >
                      {option.label}
                    </button>
                  )
                })}
              </div>
              <div
                className="flex flex-1 items-center gap-1"
                role="radiogroup"
                aria-label={t('novel.page-margin')}
                data-testid="novel-page-margin"
                data-page-margin={layout.pageMargin}
              >
                {NOVEL_PAGE_MARGIN_OPTIONS.map((option) => {
                  const active = layout.pageMargin === option.key
                  return (
                    <button
                      key={option.key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      data-testid={`novel-page-margin-${option.key}`}
                      onClick={() => onApplyPageMargin(option.key)}
                      className={choiceClass(active, true)}
                    >
                      {option.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between">
              <p className="text-caption font-bold uppercase tracking-[0.12em] text-ink-500">
                {t('novel.pagination')}</p>
              <span className="text-caption text-ink-400">
                {direction === 'vrtl' ? t('novel.pagination.vertical-hint') : doubleActive ? t('novel.pagination.double') : layout.spread === 'double' ? t('reader.comic.narrow-single') : t('novel.pagination.fit')}
              </span>
            </div>
            <div
              className="mt-2 flex items-center gap-1.5"
              role="radiogroup"
              aria-label={t('reader.comic.spread')}
              data-testid="novel-spread"
              data-spread={layout.spread}
              data-double-active={doubleActive ? 'true' : 'false'}
            >
              {([
                { key: 'single', label: t('reader.comic.single') },
                { key: 'double', label: t('reader.comic.double') }
              ] as const).map((option) => {
                const active = layout.spread === option.key
                return (
                  <button
                    key={option.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid={`novel-spread-${option.key}`}
                    disabled={direction === 'vrtl'}
                    onClick={() => onApplySpread(option.key)}
                    className={choiceClass(active, true)}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>

            {/*
              设置项标题必须是「排版方向」，不能叫「方向」/「翻页方向」：
              漫画那套是「翻页方向」（REQ-06.1），两个视图的字面量还有重合，
              名字取得一样会被误传参数，而且传错了两边都不报错（REQ-06.10）。
            */}
            <p className="mt-4 text-caption font-semibold uppercase tracking-[0.12em] text-ink-400">
              {t('novel.direction')}</p>
            <div className="mt-2 flex items-center gap-1.5" role="radiogroup" aria-label={t('novel.direction')} data-testid="novel-direction">
              {NOVEL_DIRECTION_OPTIONS.map((option) => {
                const active = direction === option.key
                return (
                  <button
                    key={option.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={option.label}
                    title={option.hint}
                    data-testid="novel-direction-option"
                    data-direction={option.key}
                    onClick={() => onApplyDirection(option.key)}
                    className={choiceClass(active)}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>

            {/* 版式：用户要求「居中、垂直这些」都放进阅读菜单，而不是顶栏常驻 */}
            <p className="mt-4 text-caption font-semibold uppercase tracking-[0.12em] text-ink-400">
              {t('novel.layout')}</p>
            <div className="mt-2 flex items-center gap-1.5" role="radiogroup" aria-label={t('novel.align')} data-testid="novel-text-align">
              {NOVEL_ALIGN_OPTIONS.map((option) => {
                const active = textAlign === option.key
                return (
                  <button
                    key={option.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid="novel-text-align-option"
                    data-align={option.key}
                    onClick={() => onApplyTextAlign(option.key)}
                    className={choiceClass(active)}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>
            <div className="mt-1.5 flex items-center gap-1.5" role="radiogroup" aria-label={t('novel.valign')} data-testid="novel-vertical-align">
              {NOVEL_VERTICAL_OPTIONS.map((option) => {
                const active = verticalAlign === option.key
                return (
                  <button
                    key={option.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid="novel-vertical-align-option"
                    data-align={option.key}
                    onClick={() => onApplyVerticalAlign(option.key)}
                    className={choiceClass(active)}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>

            <div className="mt-4 border-t-2 border-ink-900/15 pt-3" data-testid="novel-reading-aids">
              <p className="text-caption font-bold uppercase tracking-[0.12em] text-ink-500">
                {t('novel.aids')}</p>
              <div className="mt-2 grid grid-cols-3 gap-1">
                {[
                  {
                    key: 'bionic',
                    label: t('novel.aids.bionic'),
                    title: t('novel.aids.bionic-desc'),
                    active: layout.bionic,
                    onClick: () => onApplyBionic(!layout.bionic)
                  },
                  {
                    key: 'focus',
                    label: t('novel.aids.focus'),
                    title: t('novel.aids.focus-desc'),
                    active: layout.focusMode,
                    onClick: () => onApplyFocusMode(!layout.focusMode)
                  },
                  {
                    key: 'ruler',
                    label: t('novel.aids.ruler'),
                    title: t('novel.aids.ruler-desc'),
                    active: rulerEnabled,
                    onClick: onToggleReadingRuler
                  }
                ].map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    aria-pressed={option.active}
                    title={option.title}
                    data-testid={`novel-aid-${option.key}`}
                    data-active={option.active ? 'true' : 'false'}
                    onClick={option.onClick}
                    className={cn(
                      'flex h-9 items-center justify-center rounded-pill border-2 border-ink-900 px-1 text-caption font-bold transition-colors',
                      option.active ? 'bg-accent text-accent-contrast' : 'bg-surface text-ink-700 hover:bg-cream'
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-caption leading-relaxed text-ink-400">
                {t('novel.aids.desc')}</p>
            </div>

            <p className="mt-4 text-caption font-semibold uppercase tracking-[0.12em] text-ink-400">
              {t('novel.theme')}</p>
            <div className="mt-2 flex items-center gap-2">
              {THEME_OPTIONS.map((option) => {
                const optionTokens = NOVEL_TOKENS[option.key]
                const active = theme === option.key
                return (
                  <button
                    key={option.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onApplyTheme(option.key)}
                    className={cn(
                      'flex flex-1 flex-col items-center gap-1 rounded-pill border-2 p-1.5 text-caption font-bold transition-colors',
                      active ? 'border-ink-900 bg-accent text-accent-contrast' : 'border-transparent text-ink-500 hover:bg-cream'
                    )}
                  >
                    <span
                      className="flex h-6 w-full items-center justify-center rounded-pill border text-caption"
                      style={{
                        background: optionTokens.bg,
                        borderColor: active ? 'rgb(var(--ink-900))' : optionTokens.line,
                        color: optionTokens.text
                      }}
                    >
                      {t('novel.glyph-text')}</span>
                    {option.label}
                  </button>
                )
              })}
            </div>

            <div className="mt-4 border-t-2 border-ink-900/15 pt-3">
              <p className="text-caption font-bold uppercase tracking-[0.12em] text-ink-500">
                {t('reader.animation.title')}</p>
              <div
                className="mt-2 flex items-center gap-1.5"
                role="radiogroup"
                aria-label={t('novel.animation-title')}
                data-testid="page-turn-animation"
                data-page-turn-animation={pageTurn}
              >
                {PAGE_TURN_ANIMATIONS.map((key) => {
                  const active = pageTurn === key
                  const label =
                    key === 'none' ? t('reader.animation.none') : key === 'slide' ? t('reader.animation.slide') : key === 'simulate' ? t('reader.animation.curl') : t('reader.animation.fade')
                  return (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      data-testid={`page-turn-${key}`}
                      onClick={() => onApplyPageTurn(key)}
                      className={choiceClass(active)}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>

            {/*
              novel-tts 插件：朗读、逐字高亮、跟随翻页。
              插件被用户在设置页停用时整块不挂载（不留一个点了没反应的按钮）。
            */}
            {ttsPluginActive && tts.supported ? (
              <div
                className="mt-4 border-t-2 border-ink-900/15 pt-3"
                data-testid="novel-tts"
                data-tts-speaking={tts.speaking ? 'true' : 'false'}
              >
                <div className="flex items-center justify-between">
                  <p className="text-caption font-bold uppercase tracking-[0.12em] text-ink-500">
                    {t('novel.tts')}</p>
                  <span className="text-caption text-ink-400">
                    {tts.engineLabel}
                  </span>
                </div>

                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="novel-tts-toggle"
                    data-tts-speaking={tts.speaking ? 'true' : 'false'}
                    aria-pressed={tts.speaking}
                    onClick={tts.toggle}
                    className={cn(
                      'relative flex h-5 w-9 shrink-0 items-center rounded-pill border-2 border-ink-900 transition-colors',
                      tts.speaking ? 'bg-c3' : 'bg-cream'
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        'absolute top-[2px] h-3 w-3 rounded-pill border-2 border-ink-900 bg-surface transition-transform',
                        tts.speaking ? 'translate-x-[18px]' : 'translate-x-[2px]'
                      )}
                    />
                  </button>
                  <p className="text-footnote font-bold text-ink-900">
                    {tts.speaking ? t('novel.tts.pause') : t('novel.tts.from-chapter')}
                  </p>
                </div>

                <div className="mt-3 flex items-center justify-between">
                  <span className="text-caption text-ink-400">
                    {t('novel.tts.speed', { toFixed: tts.rate.toFixed(1) })}</span>
                  <button
                    type="button"
                    data-testid="novel-tts-highlight"
                    aria-pressed={tts.highlight}
                    onClick={() => tts.setHighlight(!tts.highlight)}
                    className={cn(
                      'flex h-7 items-center rounded-pill border-2 border-ink-900 px-2.5 text-caption font-bold transition-colors',
                      tts.highlight ? 'bg-accent text-accent-contrast' : 'bg-surface text-ink-700 hover:bg-cream'
                    )}
                  >
                    {t('novel.tts.highlight', { highlight: tts.highlight ? t('common.on') : t('common.off') })}</button>
                </div>
                <div className="mt-1.5">
                  <Slider
                    label={t('novel.tts.speed-aria')}
                    value={tts.rate}
                    min={0.5}
                    max={2}
                    step={0.1}
                    format={(value) => value.toFixed(1)}
                    onChange={tts.setRate}
                    testId="novel-tts-rate"
                  />
                </div>

                <p className="mt-2 text-caption text-ink-400">
                  {t('novel.tts.voice')}</p>
                {tts.engineKind === 'system' ? (
                  <Select
                    label={t('novel.tts.voice-aria')}
                    className="mt-1"
                    value={
                      tts.voices.some((voice) => voice.voiceURI === tts.voiceUri)
                        ? tts.voiceUri
                        : tts.voices[0]?.voiceURI ?? ''
                    }
                    options={tts.voices.map((voice) => ({
                      value: voice.voiceURI,
                      label: `${voice.name} · ${voice.lang}`
                    }))}
                    onChange={tts.setVoice}
                    data-testid="novel-tts-voice"
                  />
                ) : (
                  <p className="mt-1 text-caption text-ink-400">
                    {t('novel.tts.voice-in-settings')}</p>
                )}
                {tts.lastError !== null ? (
                  <p className="mt-1.5 text-footnote text-c1" role="alert">
                    {tts.lastError}</p>
                ) : null}
                <p className="mt-1.5 text-caption leading-relaxed text-ink-400">
                  {t('novel.tts.desc')}</p>
              </div>
            ) : null}
    </>
  )

  if (embedded) {
    return (
      <div
        data-testid="novel-settings-panel"
        data-embedded="true"
        className="flex min-h-0 flex-1 flex-col text-ink-900"
      >
        {body}
      </div>
    )
  }

  return (
    <AnimatePresence>
      {open ? (
        <>
          <div className="absolute inset-0 z-30" onClick={onClose} aria-hidden />
          <motion.div
            key="novel-settings"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: EASE }}
            data-testid="novel-settings-panel"
            className="lp-hide-scrollbar absolute right-3 top-16 z-40 max-h-[calc(100vh-92px)] w-[272px] overflow-y-auto rounded-panel border-2 border-ink-900 bg-surface p-4 text-ink-900 shadow-hard"
          >
            {body}
          </motion.div>
        </>
      ) : null}
    </AnimatePresence>
  )
}
