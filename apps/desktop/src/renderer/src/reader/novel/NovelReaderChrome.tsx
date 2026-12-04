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
import { BookIcon, ChevronLeftIcon, ChevronRightIcon, EditIcon, HeadphonesIcon, SearchIcon, SparkIcon } from '@/components/icons'
import { FavoriteButton } from '@/components/FavoriteButton'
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
}

/** 顶栏：返回、书名（点开目录）、自动阅读、阅读方式、Aa。 */
export function NovelTopBar(props: NovelTopBarProps): JSX.Element {
  const { tokens, theme, bookId, bookTitle, totalChapters, currentIndex, percent, flow, pagedPage, pagedPages, opening, autoRead, settingsOpen, annotationsOpen, annotationCount, onExit, onOpenToc, onToggleAnnotations, onOpenSearch, aiEnabled, onOpenAi, onApplyFlow, onToggleSettings } = props
  const audioOpen = props.audioOpen === true
  const onToggleAudio = props.onToggleAudio
  const flowLocked = props.flowLocked === true

  return (
    <header
      className="z-20 flex h-14 shrink-0 items-center gap-2 border-b px-3 backdrop-blur-xl"
      style={{ background: tokens.panel, borderColor: tokens.line }}
    >
      <button
        type="button"
        onClick={onExit}
        className="flex h-8 shrink-0 items-center gap-1 rounded-full pl-2 pr-3 text-[12.5px] font-medium transition-colors"
        style={{ background: tokens.control, color: tokens.text }}
      >
        <ChevronLeftIcon size={14} />
        {t('shelf.title')}</button>

      <FavoriteButton
        bookId={bookId}
        tone={theme === 'dark' ? 'light' : 'dark'}
        size="sm"
        testId="reader-favorite"
        className="border"
      />

      <button
        type="button"
        data-testid="novel-toc-title"
        aria-label={t('novel.open-toc')}
        title={t('novel.toc-title-hint')}
        onClick={onOpenToc}
        disabled={totalChapters === 0}
        className="min-w-0 flex-1 px-1 text-left transition-opacity hover:opacity-75 disabled:cursor-default disabled:hover:opacity-100"
      >
        <p className="flex min-w-0 items-center gap-1 text-[13px] font-medium" title={bookTitle}>
          <BookIcon size={12} />
          <span className="truncate">{bookTitle}</span>
        </p>
        <p className="mt-0.5 truncate text-[10.5px] tabular-nums" style={{ color: tokens.sub }}>
          {totalChapters > 0
            ? flow === 'paged'
              ? t('novel.progress-paged', { pagedPage: pagedPage + 1, pagedPages: pagedPages, currentIndex: currentIndex + 1, totalChapters: totalChapters })
              : t('novel.progress-chapter', { currentIndex: currentIndex + 1, totalChapters: totalChapters, percent: percent })
            : opening
              ? t('novel.opening')
              : t('novel.no-chapters')}
        </p>
      </button>

      {/* 自动阅读入口贴着「阅读方式」左侧，用户不必再进文字设置二级菜单 */}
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

      <div
        data-testid="novel-flow"
        className="flex h-8 shrink-0 items-center rounded-full p-0.5"
        style={{ background: tokens.control }}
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
            className="h-7 rounded-full px-2.5 text-[11px] font-medium transition-colors disabled:cursor-not-allowed"
            data-locked={flowLocked ? 'true' : undefined}
            style={{
              background: flow === item.key ? tokens.bg : 'transparent',
              color: flow === item.key ? tokens.text : tokens.sub,
              opacity: flowLocked && flow !== item.key ? 0.45 : 1
            }}
          >
            {item.label}
          </button>
        ))}
      </div>

      <button
        type="button"
        aria-label={t('novel.search')}
        title={t('novel.search')}
        data-testid="novel-search-toggle"
        onClick={onOpenSearch}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors"
        style={{ background: tokens.control, color: tokens.text }}
      >
        <SearchIcon size={14} />
      </button>

      {aiEnabled === true && onOpenAi !== undefined ? (
        <button
          type="button"
          aria-label={t('ai.title')}
          title={t('ai.title')}
          data-testid="novel-ai-toggle"
          onClick={onOpenAi}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors"
          style={{ background: tokens.control, color: tokens.text }}
        >
          <SparkIcon size={14} />
        </button>
      ) : null}

      {onToggleAudio !== undefined ? (
        <button
          type="button"
          aria-label={t('audio.title')}
          aria-expanded={audioOpen}
          title={t('audio.title')}
          data-testid="novel-audio-toggle"
          onClick={onToggleAudio}
          className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors"
          style={{
            background: audioOpen ? tokens.controlHover : tokens.control,
            color: tokens.text
          }}
        >
          <HeadphonesIcon size={14} />
          {props.audioAvailable === true ? (
            <span
              className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full"
              style={{ background: '#3fb950' }}
              aria-hidden
            />
          ) : null}
        </button>
      ) : null}

      <button
        type="button"
        aria-label={t('annotations.panel-title')}
        aria-expanded={annotationsOpen}
        title={t('annotations.panel-title')}
        data-testid="novel-annotations-toggle"
        onClick={onToggleAnnotations}
        className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors"
        style={{
          background: annotationsOpen ? tokens.controlHover : tokens.control,
          color: tokens.text
        }}
      >
        <EditIcon size={14} />
        {annotationCount > 0 ? (
          <span
            className="absolute -right-1 -top-1 min-w-[15px] rounded-full px-1 text-center text-[9px] font-semibold leading-[15px]"
            style={{ background: tokens.text, color: tokens.bg }}
          >
            {annotationCount > 99 ? '99+' : annotationCount}
          </span>
        ) : null}
      </button>

      <button
        type="button"
        aria-label={t('reader.settings')}
        aria-expanded={settingsOpen}
        data-testid="novel-settings-toggle"
        onClick={onToggleSettings}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[14px] font-semibold transition-colors"
        style={{
          background: settingsOpen ? tokens.controlHover : tokens.control,
          color: tokens.text
        }}
      >
        Aa
      </button>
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
  const { tokens, page, pages, chapterIndex, visible = true, onPrev, onNext } = props

  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center transition-opacity duration-300"
      style={{ opacity: visible ? 1 : 0, pointerEvents: 'none' }}
      aria-hidden={visible ? undefined : true}
    >
      <div
        data-testid="novel-paged-bar"
        className="pointer-events-auto flex h-11 items-center gap-1 rounded-2xl border px-1 shadow-lift backdrop-blur-2xl"
        style={{
          background: tokens.panel,
          borderColor: tokens.line,
          pointerEvents: visible ? 'auto' : 'none'
        }}
      >
        <button
          type="button"
          aria-label={t('reader.prev-page')}
          onClick={onPrev}
          className="flex h-9 w-9 items-center justify-center rounded-xl transition-colors hover:opacity-80"
          style={{ color: tokens.text }}
        >
          <ChevronLeftIcon size={16} />
        </button>
        <span className="min-w-[92px] text-center text-[11px] tabular-nums" style={{ color: tokens.sub }}>
          {t('novel.progress-page-chapter', { page: page + 1, pages: pages, chapterIndex: chapterIndex + 1 })}</span>
        <button
          type="button"
          aria-label={t('reader.next-page')}
          onClick={onNext}
          className="flex h-9 w-9 items-center justify-center rounded-xl transition-colors hover:opacity-80"
          style={{ color: tokens.text }}
        >
          <ChevronRightIcon size={16} />
        </button>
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
  const { tokens, menu, onClose, onStartHere } = props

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
        className="fixed z-50 w-[208px] rounded-xl border p-1.5 shadow-lift backdrop-blur-xl"
        style={{
          left: Math.max(8, Math.min(menu.x, window.innerWidth - 224)),
          top: Math.max(8, Math.min(menu.y, window.innerHeight - 96)),
          background: tokens.panel,
          borderColor: tokens.line,
          color: tokens.text
        }}
      >
        <button
          type="button"
          data-testid="novel-tts-start-here"
          onClick={onStartHere}
          className="flex h-9 w-full items-center rounded-lg px-2.5 text-left text-[12px] font-medium transition-colors hover:opacity-80"
          style={{ background: tokens.control }}
        >
          {t('novel.tts.start-here')}</button>
        <p className="px-2.5 pt-1.5 text-[10px]" style={{ color: tokens.sub }}>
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
    onApplyPageTurn
  } = props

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
            className="lp-hide-scrollbar absolute right-3 top-[60px] z-40 max-h-[calc(100vh-76px)] w-[272px] overflow-y-auto rounded-xl2 border p-4 shadow-lift backdrop-blur-xl"
            style={{ background: tokens.panel, borderColor: tokens.line, color: tokens.text }}
          >
            <div className="flex items-baseline justify-between">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: tokens.sub }}>
                {t('novel.font-size')}</p>
              <span
                className="text-[10.5px] tabular-nums"
                data-testid="novel-font-value"
                data-font-size={fontSize}
                style={{ color: tokens.sub }}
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
                    className="flex h-10 flex-1 items-center justify-center rounded-lg transition-colors"
                    style={{
                      background: active ? 'rgba(91,108,249,0.14)' : tokens.control,
                      color: active ? '#5b6cf9' : tokens.text,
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
                className="h-9 min-w-0 flex-1 rounded-lg border px-2.5 text-center text-[12.5px] tabular-nums outline-none transition-colors focus:border-[#5b6cf9]"
                style={{ background: tokens.control, borderColor: tokens.line, color: tokens.text }}
              />
              <span className="shrink-0 text-[10.5px] tabular-nums" style={{ color: tokens.sub }}>
                {NOVEL_FONT_MIN}–{NOVEL_FONT_MAX}
              </span>
            </div>

            <p className="mt-4 text-[10.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: tokens.sub }}>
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
                    className="flex h-8 items-center justify-center rounded-lg text-[10.5px] transition-colors"
                    style={{
                      background: active ? 'rgba(91,108,249,0.14)' : tokens.control,
                      color: active ? '#5b6cf9' : tokens.text,
                      fontFamily: option.stack,
                      fontWeight: active ? 600 : 500
                    }}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>

            {customFonts.length > 0 ? (
              <label className="mt-2 flex items-center gap-2" data-testid="novel-custom-font">
                <span className="shrink-0 text-[10.5px]" style={{ color: tokens.sub }}>
                  {t('novel.custom-font')}
                </span>
                <select
                  value={layout.customFontId ?? ''}
                  onChange={(event) => onApplyCustomFont(event.target.value || null)}
                  className="h-8 min-w-0 flex-1 rounded-lg px-2 text-[11px] outline-none"
                  style={{ background: tokens.control, color: tokens.text }}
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
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: tokens.sub }}>
                {t('novel.line-spacing')}</p>
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: tokens.sub }}>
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
                      className="flex h-8 flex-1 items-center justify-center rounded-lg text-[10.5px] transition-colors"
                      style={{
                        background: active ? 'rgba(91,108,249,0.14)' : tokens.control,
                        color: active ? '#5b6cf9' : tokens.text,
                        fontWeight: active ? 600 : 500
                      }}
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
                      className="flex h-8 flex-1 items-center justify-center rounded-lg text-[10.5px] transition-colors"
                      style={{
                        background: active ? 'rgba(91,108,249,0.14)' : tokens.control,
                        color: active ? '#5b6cf9' : tokens.text,
                        fontWeight: active ? 600 : 500
                      }}
                    >
                      {option.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: tokens.sub }}>
                {t('novel.pagination')}</p>
              <span className="text-[10px]" style={{ color: tokens.sub }}>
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
                    className="flex h-8 flex-1 items-center justify-center rounded-lg text-[11px] transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                    style={{
                      background: active ? 'rgba(91,108,249,0.14)' : tokens.control,
                      color: active ? '#5b6cf9' : tokens.text,
                      fontWeight: active ? 600 : 500
                    }}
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
            <p className="mt-4 text-[10.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: tokens.sub }}>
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
                    className="flex h-9 flex-1 items-center justify-center rounded-lg text-[11.5px] transition-colors"
                    style={{
                      background: active ? 'rgba(91,108,249,0.14)' : tokens.control,
                      color: active ? '#5b6cf9' : tokens.text,
                      fontWeight: active ? 600 : 500
                    }}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>

            {/* 版式：用户要求「居中、垂直这些」都放进阅读菜单，而不是顶栏常驻 */}
            <p className="mt-4 text-[10.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: tokens.sub }}>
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
                    className="flex h-9 flex-1 items-center justify-center rounded-lg text-[11.5px] transition-colors"
                    style={{
                      background: active ? 'rgba(91,108,249,0.14)' : tokens.control,
                      color: active ? '#5b6cf9' : tokens.text,
                      fontWeight: active ? 600 : 500
                    }}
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
                    className="flex h-9 flex-1 items-center justify-center rounded-lg text-[11.5px] transition-colors"
                    style={{
                      background: active ? 'rgba(91,108,249,0.14)' : tokens.control,
                      color: active ? '#5b6cf9' : tokens.text,
                      fontWeight: active ? 600 : 500
                    }}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>

            <div className="mt-4 border-t pt-3" style={{ borderColor: tokens.line }} data-testid="novel-reading-aids">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: tokens.sub }}>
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
                    className="flex h-9 items-center justify-center rounded-lg px-1 text-[10.5px] font-medium transition-colors"
                    style={{
                      background: option.active ? 'rgba(91,108,249,0.14)' : tokens.control,
                      color: option.active ? '#5b6cf9' : tokens.text
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[10px] leading-relaxed" style={{ color: tokens.sub }}>
                {t('novel.aids.desc')}</p>
            </div>

            <p className="mt-4 text-[10.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: tokens.sub }}>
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
                    className="flex flex-1 flex-col items-center gap-1 rounded-lg p-1.5 text-[10.5px] transition-colors"
                    style={{
                      background: active ? 'rgba(91,108,249,0.12)' : 'transparent',
                      color: active ? '#5b6cf9' : tokens.sub
                    }}
                  >
                    <span
                      className="flex h-6 w-full items-center justify-center rounded-md border text-[10px]"
                      style={{
                        background: optionTokens.bg,
                        borderColor: active ? '#5b6cf9' : optionTokens.line,
                        color: optionTokens.text
                      }}
                    >
                      {t('novel.glyph-text')}</span>
                    {option.label}
                  </button>
                )
              })}
            </div>

            <div className="mt-4 border-t pt-3" style={{ borderColor: tokens.line }}>
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: tokens.sub }}>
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
                      className="flex h-9 flex-1 items-center justify-center rounded-lg text-[11.5px] transition-colors"
                      style={{
                        background: active ? 'rgba(91,108,249,0.14)' : tokens.control,
                        color: active ? '#5b6cf9' : tokens.text,
                        fontWeight: active ? 600 : 500
                      }}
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
                className="mt-4 border-t pt-3"
                style={{ borderColor: tokens.line }}
                data-testid="novel-tts"
                data-tts-speaking={tts.speaking ? 'true' : 'false'}
              >
                <div className="flex items-center justify-between">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: tokens.sub }}>
                    {t('novel.tts')}</p>
                  <span className="text-[10px]" style={{ color: tokens.sub }}>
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
                    className="relative flex h-[18px] w-9 shrink-0 items-center rounded-full transition-colors"
                    style={{ background: tts.speaking ? '#34d399' : tokens.control }}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        'absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow-sm transition-transform',
                        tts.speaking ? 'translate-x-[20px]' : 'translate-x-[2px]'
                      )}
                    />
                  </button>
                  <p className="text-[11px]" style={{ color: tokens.text }}>
                    {tts.speaking ? t('novel.tts.pause') : t('novel.tts.from-chapter')}
                  </p>
                </div>

                <div className="mt-3 flex items-center justify-between">
                  <span className="text-[10.5px]" style={{ color: tokens.sub }}>
                    {t('novel.tts.speed', { toFixed: tts.rate.toFixed(1) })}</span>
                  <button
                    type="button"
                    data-testid="novel-tts-highlight"
                    aria-pressed={tts.highlight}
                    onClick={() => tts.setHighlight(!tts.highlight)}
                    className="flex h-6 items-center rounded-full px-2 text-[10.5px]"
                    style={{
                      background: tts.highlight ? 'rgba(91,108,249,0.14)' : tokens.control,
                      color: tts.highlight ? '#5b6cf9' : tokens.sub
                    }}
                  >
                    {t('novel.tts.highlight', { highlight: tts.highlight ? t('common.on') : t('common.off') })}</button>
                </div>
                <input
                  type="range"
                  data-testid="novel-tts-rate"
                  aria-label={t('novel.tts.speed-aria')}
                  min={0.5}
                  max={2}
                  step={0.1}
                  value={tts.rate}
                  onChange={(event) => tts.setRate(Number(event.target.value))}
                  className="mt-1.5 h-6 w-full"
                  style={{ accentColor: '#5b6cf9' }}
                />

                <p className="mt-2 text-[10.5px]" style={{ color: tokens.sub }}>
                  {t('novel.tts.voice')}</p>
                {tts.engineKind === 'system' ? (
                  <select
                    data-testid="novel-tts-voice"
                    aria-label={t('novel.tts.voice-aria')}
                    value={
                      tts.voices.some((voice) => voice.voiceURI === tts.voiceUri)
                        ? tts.voiceUri
                        : tts.voices[0]?.voiceURI ?? ''
                    }
                    onChange={(event) => tts.setVoice(event.target.value)}
                    className="mt-1 h-8 w-full rounded-lg px-2 text-[11px] outline-none"
                    style={{ background: tokens.control, color: tokens.text, border: `1px solid ${tokens.line}` }}
                  >
                    {tts.voices.map((voice) => (
                      <option key={voice.voiceURI} value={voice.voiceURI}>
                        {voice.name} · {voice.lang}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="mt-1 text-[10.5px]" style={{ color: tokens.sub }}>
                    {t('novel.tts.voice-in-settings')}</p>
                )}
                {tts.lastError !== null ? (
                  <p className="mt-1.5 text-[10.5px]" style={{ color: '#dc2626' }} role="alert">
                    {tts.lastError}</p>
                ) : null}
                <p className="mt-1.5 text-[10px] leading-relaxed" style={{ color: tokens.sub }}>
                  {t('novel.tts.desc')}</p>
              </div>
            ) : null}
          </motion.div>
        </>
      ) : null}
    </AnimatePresence>
  )
}
