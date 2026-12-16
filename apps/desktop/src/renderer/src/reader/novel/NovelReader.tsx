import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  AUTO_READ_MIN_INTERVAL_MS,
  clampNovelFontSize,
  nextNovelScrollTop,
  trackAutoReadStall,
  NOVEL_FONT_MAX,
  NOVEL_FONT_MIN,
  READING_RULER_HEIGHT,
  rulerTopForPointer,
  type PageTurnAnimation,
  type AutoReadAdvanceResult,
  type AutoReadStallState
} from '@reader/core'
import type { Annotation, AnnotationColor, AnnotationKind, BookItem, NovelDirection } from '@reader/core'
import { ANNOTATION_COLORS, locateNovelOffset, novelBlockSpans } from '@reader/core'
import type { CustomFontInfo, NovelChapterResult, NovelOpenResult } from '../../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { useResolvedTheme } from '@/lib/useTheme'
import { useThemeStyleValue } from '@/lib/themeStyle'
import { ChevronLeftIcon, ChevronRightIcon } from '@/components/icons'
import { NovelChapterBody } from './NovelChapter'
import {
  BLOCK_PAGE,
  ChapterSkeleton,
  ReaderNotice,
  clamp01,
  flashSearchTarget,
  makeLoaded,
  measureVerticalFlowItems,
  type LoadedChapter
} from './NovelReaderParts'
import { NovelAnnotationsPanel } from './NovelAnnotationsPanel'
import { AudioHub } from './AudioHub'
import { NovelSearchPanel } from './NovelSearchPanel'
import { NovelTocContent } from './NovelToc'
import {
  NovelPagedBar,
  NovelSettingsPanel,
  NovelTopBar,
  NovelTtsMenu,
  type NovelTopBarProps
} from './NovelReaderChrome'
import { NovelHudBar } from './NovelHudBar'
import { AiPanel, type AiInitialRequest } from '../shared/AiPanel'
import { DictionaryPanel } from '../shared/DictionaryPanel'
import { MindMapDialog } from '../shared/MindMapDialog'
import { BatchTranslateDialog } from '../shared/BatchTranslateDialog'
import { ReaderPanelHost } from '@/features/reader-shell/ReaderPanelHost'
import { ExcerptCardDialog } from '../shared/ExcerptCardDialog'
import { readableError } from '../shared/hooks'
import { useTouchGestures } from '../shared/useTouchGestures'
import { useAutoRead } from '../shared/autoRead'
import { useNovelTts } from './useNovelTts'
import { playSimulatedTurn } from '../shared/pageTurnFx'
import {
  loadNovelFlow,
  loadNovelLayout,
  loadNovelPageTurn,
  loadNovelReadingRuler,
  loadNovelTextAlign,
  loadNovelVerticalAlign,
  novelFontStack,
  novelLineHeight,
  novelPageMargin,
  saveNovelFlow,
  saveNovelLayout,
  saveNovelPageTurn,
  saveNovelReadingRuler,
  saveNovelTextAlign,
  saveNovelVerticalAlign,
  DEFAULT_NOVEL_LAYOUT,
  type NovelFlow,
  type NovelFontFamily,
  type NovelLayoutPrefs,
  type NovelLineSpacing,
  type NovelPageMargin,
  type NovelSpread
} from '../shared/preferences'
import { EdgeHintBar, useContinuousReading } from '../shared/useContinuousReading'
import {
  NOVEL_TOKENS,
  isVerticalWriting,
  novelChapterTitleStyle,
  novelDirectionStyle,
  pagedMirrorX,
  verticalPageOffsets,
  type VerticalFlowItem,
  type NovelTextAlign,
  type NovelTheme,
  type NovelTokens,
  type NovelVerticalAlign
} from './novelTheme'
import { t } from '@/lib/i18n'

import {
  SAVE_THROTTLE_MS, CACHE_LIMIT, APPEND_THRESHOLD_PX, PREPEND_THRESHOLD_PX,
  MAX_LOADED_CHAPTERS, DWELL_MS, EDGE_POLL_MS, EASE, NOVEL_SLIDE_MS, NOVEL_SIMULATE_MS, NOVEL_FADE_MS,
  THEME_OPTIONS,
  type NovelReaderProps, type PendingTarget, type TtsMenuState, type SelectionDraft,
  type NovelLeftTab, type NovelRightTab
} from './NovelReaderHelpers'

import { useNovelReaderState } from './useNovelReaderState'
import { useNovelChrome } from './useNovelChrome'
import { useNovelPagedCore } from './useNovelPagedCore'
import { useNovelChapterWindow } from './useNovelChapterWindow'
import { useNovelAutoRead } from './useNovelAutoRead'
import { useNovelInputListeners } from './useNovelInputListeners'
import { useNovelEdges } from './useNovelEdges'
import { useNovelJumpAndRestore } from './useNovelJumpAndRestore'
import { useNovelPagedDrag } from './useNovelPagedDrag'
import { useNovelPagedMeasure } from './useNovelPagedMeasure'
import { useNovelSelection } from './useNovelSelection'
import { useNovelKeyboard } from './useNovelKeyboard'
import { useNovelPrefs } from './useNovelPrefs'
import { NovelReaderBody } from './NovelReaderBody'
import { NovelLeftPanelBody, NovelSettingsPanelBody, NovelRightPanelBody } from './NovelReaderPanels'
import { NovelSelectionLayer } from './NovelSelectionLayer'
import type { NovelReaderCtx } from './useNovelPrefs'

export function NovelReader({ book, onExit, preferLast }: NovelReaderProps): JSX.Element {
  const c0 = useNovelReaderState(book, onExit, preferLast)
  const c1 = useNovelChrome({ ...c0 })
  const c2 = useNovelPagedCore({ ...c0, ...c1 })
  const c3 = useNovelChapterWindow({ ...c0, ...c1, ...c2 })
  const c4 = useNovelAutoRead({ ...c0, ...c1, ...c2, ...c3 })
  const c5 = useNovelInputListeners({ ...c0, ...c1, ...c2, ...c3, ...c4 })
  const c6 = useNovelEdges({ ...c0, ...c1, ...c2, ...c3, ...c4, ...c5 })
  const c7 = useNovelJumpAndRestore({ ...c0, ...c1, ...c2, ...c3, ...c4, ...c5, ...c6 })
  const c8 = useNovelPagedDrag({ ...c0, ...c1, ...c2, ...c3, ...c4, ...c5, ...c6, ...c7 })
  const c9 = useNovelPagedMeasure({ ...c0, ...c1, ...c2, ...c3, ...c4, ...c5, ...c6, ...c7, ...c8 })
  const c10 = useNovelSelection({ ...c0, ...c1, ...c2, ...c3, ...c4, ...c5, ...c6, ...c7, ...c8, ...c9 })
  const c11 = useNovelKeyboard({ ...c0, ...c1, ...c2, ...c3, ...c4, ...c5, ...c6, ...c7, ...c8, ...c9, ...c10 })
  const c12 = useNovelPrefs({ ...c0, ...c1, ...c2, ...c3, ...c4, ...c5, ...c6, ...c7, ...c8, ...c9, ...c10, ...c11 })
  const ctx: NovelReaderCtx = { ...c0, ...c1, ...c2, ...c3, ...c4, ...c5, ...c6, ...c7, ...c8, ...c9, ...c10, ...c11, ...c12 }
  const {
    activeChapter,
    activeChapterBlocks,
    activeCustomFont,
    aiEnabled,
    aiRequest,
    annotationBusy,
    annotations,
    annotationsOpen,
    appendingRef,
    applyBionic,
    applyDirection,
    applyFlow,
    applyFocusMode,
    applyFocusTarget,
    applyFontFamily,
    applyFontSize,
    applyLayout,
    applyLineSpacing,
    applyNovelPageTurn,
    applyPageMargin,
    applySpread,
    applyTextAlign,
    applyTheme,
    applyVerticalAlign,
    audioOpen,
    autoAdvance,
    autoContinuousActive,
    autoContinuousRef,
    autoEnsureNextRef,
    autoFinishRef,
    autoIntervalRef,
    autoNextAttemptRef,
    autoRafRef,
    autoRead,
    autoReadEnabledRef,
    autoReadStallRef,
    autoStallSinceRef,
    autoTotalRef,
    bodyFontFamily,
    bodyFontStack,
    bodyLineHeight,
    bumpChrome,
    cacheRef,
    chapterElsRef,
    chapterError,
    chapters,
    chaptersRef,
    chromeTimerRef,
    chromeVisible,
    columnGap,
    columnWidth,
    commitFontDraft,
    computeEdges,
    continuous,
    continuousRef,
    currentIndex,
    currentIndexRef,
    customFonts,
    dictionaryQuery,
    dictionarySentence,
    doubleActive,
    doubleWidth,
    edgeRef,
    ensureNext,
    ensurePrev,
    evaluateEdges,
    excerptDraft,
    exit,
    expandChapter,
    failedIndex,
    flipPage,
    flipVisual,
    flow,
    flowRef,
    flowSetting,
    focusTarget,
    focusTargetRef,
    fontDraft,
    fontSize,
    handleContextMenu,
    handlePagedPointerCancel,
    handlePagedPointerDown,
    handlePagedPointerMove,
    handlePagedPointerUp,
    handleReaderPointerMove,
    handleScroll,
    handleSelectionEnd,
    inflightRef,
    initialIndexRef,
    initialOffsetRef,
    jumpToAnnotation,
    jumpToChapter,
    jumpToChapterRef,
    jumpToSearchHit,
    jumpingRef,
    layout,
    leftOpen,
    leftTab,
    loadChapter,
    loadChapterRef,
    locate,
    margin,
    measurePagedLayout,
    meta,
    mirrorOnMount,
    moreExtras,
    mountMirror,
    noteComposer,
    novelDirection,
    novelPageTurn,
    novelTouch,
    nudgeFontSize,
    offsetInBlock,
    openAttempt,
    openError,
    opening,
    overlayOpenRef,
    pagedAnimRafRef,
    pagedAnimatingRef,
    pagedContentRef,
    pagedDirRef,
    pagedDragRef,
    pagedFlipRef,
    pagedHoldRef,
    pagedLandLastRef,
    pagedMetricsRef,
    pagedOffsetsRef,
    pagedPage,
    pagedPageRef,
    pagedPages,
    pagedPagesRef,
    pagedPhysicalRef,
    pagedPreserveRef,
    pagedRestoreRatioRef,
    pagedRtlRef,
    pagedStageRef,
    pagedStepPx,
    pagedStepRef,
    pagedWebAnimRef,
    pagedWheelLockRef,
    pagedWidth,
    pagedXOf,
    pendingAnnotationRef,
    pendingPrependHeightRef,
    pendingScrollRestoreRef,
    pendingSearchRef,
    pendingSwapResetRef,
    pendingTargetRef,
    pendingTtsStartRef,
    persistNow,
    pinnedLeft,
    pinnedRight,
    prependingRef,
    prevFirstIndexRef,
    pushToast,
    rafRef,
    readerHud,
    readerMenu,
    readerRootRef,
    removeAnnotation,
    resolvedTheme,
    rightOpen,
    rightTab,
    rulerElRef,
    rulerEnabled,
    rulerPointerYRef,
    rulerRafRef,
    rulerRectRef,
    saveAnnotation,
    saveTimerRef,
    scheduleSave,
    scrollRef,
    searchOpen,
    selectionDraft,
    setAiRequest,
    setAnnotationBusy,
    setAnnotations,
    setChapterError,
    setChapters,
    setChromeVisible,
    setCurrentIndex,
    setCustomFonts,
    setDictionaryQuery,
    setDictionarySentence,
    setExcerptDraft,
    setFailedIndex,
    setFlow,
    setFocusTarget,
    setFontDraft,
    setLayout,
    setLeftOpen,
    setLeftTab,
    setMeta,
    setMoreExtras,
    setNoteComposer,
    setNovelPageTurn,
    setOpenAttempt,
    setOpenError,
    setOpening,
    setPagedPage,
    setPagedPages,
    setPagedWidth,
    setPinnedLeft,
    setPinnedRight,
    setRightOpen,
    setRightTab,
    setRulerEnabled,
    setSelectionDraft,
    setTextAlign,
    setTtsMenu,
    setTtsPluginActive,
    setVerticalAlign,
    settingsOpen,
    springPagedStageBack,
    startTtsFromMenu,
    stopPagedAnimation,
    storeDirection,
    storeFontSize,
    storeTheme,
    suppressTapRef,
    textAlign,
    theme,
    tocOpen,
    toggleReadingRuler,
    tokens,
    topOf,
    totalChapters,
    trimWindow,
    tts,
    ttsMenu,
    ttsPluginActive,
    updateAnnotationNote,
    updateSettings,
    verticalAlign,
    verticalWriting,
  } = ctx

  const percent =
    totalChapters > 0
      ? Math.round(Math.min(100, Math.max(0, ((currentIndex + 1) / totalChapters) * 100)))
      : 0

  const leftPanelTabs: ReadonlyArray<{ key: NovelLeftTab; label: string; testId: string }> = [
    { key: 'toc', get label() { return t('reader.panel.toc') }, testId: 'novel-nav-tab-toc' },
    { key: 'annotations', get label() { return t('annotations.panel-title') }, testId: 'novel-nav-tab-annotations' },
    { key: 'search', get label() { return t('novel.search') }, testId: 'novel-nav-tab-search' }
  ]
  const rightPanelTabs: ReadonlyArray<{ key: NovelRightTab; label: string; testId: string }> = [
    { key: 'display', get label() { return t('reader.panel.display') }, testId: 'novel-right-tab-display' },
    { key: 'ai', get label() { return t('ai.title') }, testId: 'novel-right-tab-ai' },
    { key: 'dictionary', get label() { return t('dictionary.title') }, testId: 'novel-right-tab-dictionary' },
    { key: 'audio', get label() { return t('audio.title') }, testId: 'novel-right-tab-audio' },
    ...(moreExtras
      ? [
          { key: 'mindmap' as const, get label() { return t('mindmap.title') }, testId: 'novel-right-tab-mindmap' },
          { key: 'translate' as const, get label() { return t('batch-translate.title') }, testId: 'novel-right-tab-translate' }
        ]
      : [])
  ]

  // 翻页浮条 / HUD 翻页组的出现条件（与 classic 原内联条件一致）。
  const pagedBarAvailable = flow === 'paged' && !opening && !openError && chapters.length > 0

  // classic 顶栏与 HUD 指令条共用同一批 state / handler，避免两套行为漂移。
  const topBarProps: NovelTopBarProps = {
    tokens,
    theme,
    bookId: book.id,
    bookTitle: book.title,
    totalChapters,
    currentIndex,
    percent,
    flow,
    flowLocked: verticalWriting,
    pagedPage,
    pagedPages,
    opening,
    autoRead,
    settingsOpen,
    annotationsOpen,
    annotationCount: annotations.length,
    audioOpen,
    audioAvailable:
      activeChapter?.result.overlay !== undefined || (meta?.overlayChapters?.length ?? 0) > 0,
    onToggleAudio: () => {
      setLeftOpen(false)
      setRightTab('audio')
      setRightOpen((value) => (rightTab === 'audio' ? !value : true))
    },
    onExit: exit,
    onOpenToc: () => {
      // 面板开合会改正文宽；先把当前逻辑页钉住，页码不因伸缩而跳。
      pagedPreserveRef.current = pagedPageRef.current
      setRightOpen(false)
      setLeftTab('toc')
      setLeftOpen(true)
    },
    onToggleAnnotations: () => {
      setRightOpen(false)
      setLeftTab('annotations')
      setLeftOpen((value) => (leftTab === 'annotations' ? !value : true))
    },
    onOpenSearch: () => {
      setRightOpen(false)
      setLeftTab('search')
      setLeftOpen(true)
    },
    aiEnabled,
    onOpenAi: () => {
      setLeftOpen(false)
      setAiRequest({ mode: 'ask', chapterTitle: meta?.chapters[currentIndex]?.title })
      setRightTab('ai')
      setRightOpen(true)
    },
    onApplyFlow: applyFlow,
    onToggleSettings: () => {
      setLeftOpen(false)
      pagedPreserveRef.current = pagedPageRef.current
      setRightTab('display')
      setRightOpen((value) => (rightTab === 'display' ? !value : true))
    },
    onMoreOpenChange: setMoreExtras,
    onOpenMindMap: () => {
      setLeftOpen(false)
      setMoreExtras(true)
      setRightTab('mindmap')
      setRightOpen(true)
    },
    onOpenTranslate: () => {
      setLeftOpen(false)
      setMoreExtras(true)
      setRightTab('translate')
      setRightOpen(true)
    }
  }

  return (
    <div
      ref={readerRootRef}
      className="relative isolate flex h-full flex-col overflow-hidden"
      data-lp-reader-book={book.id}
      data-lp-reader-kind="novel"
      data-lp-reader-page={currentIndex}
      data-lp-novel-flow={flow}
      data-lp-novel-writing={verticalWriting ? 'vertical' : 'horizontal'}
      data-lp-novel-page={pagedPage}
      data-lp-novel-pages={pagedPages}
      data-lp-novel-spread={layout.spread}
      data-lp-novel-double={doubleActive ? 'true' : 'false'}
      data-lp-novel-font={layout.fontFamily}
      data-lp-novel-line-spacing={layout.lineSpacing}
      data-lp-novel-page-margin={layout.pageMargin}
      data-lp-novel-bionic={layout.bionic ? 'true' : 'false'}
      data-lp-novel-focus={layout.focusMode ? 'true' : 'false'}
      data-lp-novel-ruler={rulerEnabled ? 'true' : 'false'}
      data-lp-novel-chrome={chromeVisible ? 'visible' : 'hidden'}
      data-lp-reader-chrome={
        leftOpen || rightOpen
          ? 'panel'
          : chromeVisible
            ? 'tools'
            : 'immersive'
      }
      data-novel-theme={theme}
      style={{ background: tokens.bg, color: tokens.text }}
    >
      <div
        className={cn(
          'shrink-0 transition-opacity duration-300',
          // 翻页内核靠 `clientHeight` 算页高：顶栏若从流里消失，隐藏那一刻会重排全书，
          // 页码与版心全变。paged 只做透明占位，滚动模式才真正让出高度。
          !chromeVisible && flow !== 'paged' && 'hidden'
        )}
        style={{
          opacity: flow === 'paged' && !chromeVisible ? 0 : 1,
          pointerEvents: flow === 'paged' && !chromeVisible ? 'none' : 'auto'
        }}
      >
        {readerHud ? (
          <NovelHudBar
            {...topBarProps}
            pagedAvailable={pagedBarAvailable}
            onPrevPage={() => {
              autoRead.notifyUserAction()
              flipPage(-1)
            }}
            onNextPage={() => {
              autoRead.notifyUserAction()
              flipPage(1)
            }}
          />
        ) : (
          <NovelTopBar {...topBarProps} />
        )}
      </div>

      {ttsMenu !== null ? (
        <NovelTtsMenu
          tokens={tokens}
          menu={ttsMenu}
          onClose={() => setTtsMenu(null)}
          onStartHere={startTtsFromMenu}
        />
      ) : null}

      <div className="flex min-h-0 flex-1">
        {leftOpen ? (
          <ReaderPanelHost<NovelLeftTab>
            side="left"
            title={t('reader.panel.navigate')}
            closeLabel={t('reader.panel.collapse')}
            onClose={() => setLeftOpen(false)}
            testId="reader-left-panel"
            tabs={leftPanelTabs}
            activeTab={leftTab}
            onTabChange={setLeftTab}
            pinned={pinnedLeft}
            pinLabel={t('reader.panel.pin')}
            onTogglePin={() => setPinnedLeft((value) => !value)}
            footer={
              <span data-testid="reader-left-footer">
                {t('reader.panel.progress', { PERCENT: percent, READ: currentIndex + 1, TOTAL: totalChapters })}
              </span>
            }
            scroll={false}
          >
            <NovelLeftPanelBody ctx={ctx} />
          </ReaderPanelHost>
        ) : null}
      <div
        ref={scrollRef}
        data-testid="novel-scroller"
        onScroll={handleScroll}
        onContextMenu={handleContextMenu}
        onMouseUp={handleSelectionEnd}
        onPointerDown={(event) => {
          novelTouch.bind.onPointerDown(event)
          handlePagedPointerDown(event)
        }}
        onPointerMove={(event) => {
          novelTouch.bind.onPointerMove(event)
          handleReaderPointerMove(event)
        }}
        onPointerUp={(event) => {
          novelTouch.bind.onPointerUp(event)
          handlePagedPointerUp(event)
        }}
        onPointerCancel={(event) => {
          novelTouch.bind.onPointerCancel(event)
          handlePagedPointerCancel()
        }}
        onPointerLeave={() => {
          if (layout.focusMode) applyFocusTarget(null)
        }}
        onClickCapture={(event) => {
          if (!suppressTapRef.current) return
          event.preventDefault()
          event.stopPropagation()
        }}
        className={cn(
          'relative z-0 min-h-0 flex-1 overscroll-contain',
          flow === 'paged' ? 'overflow-hidden' : 'overflow-y-auto',
          theme === 'dark' && 'lp-dark-scroll'
        )}
        style={{
          scrollbarColor: tokens.line,
          scrollBehavior: 'auto',
          ...(flow === 'paged'
            ? { scrollbarWidth: 'none' as const, touchAction: 'none' as const }
            : { touchAction: 'pan-y' as const })
        }}
      >
        {flow === 'paged' ? (
          /*
           * 三层结构，缺一不可：
           *   1. 舞台：transform 平移，第 p 页 = -p × 视口宽；
           *   2. 页边层：左右各 24 / 上下 32 的 padding；
           *   3. 列容器：**宽度必须等于列宽**（视口宽 − 48），
           *      否则多列布局会把列拉伸到容器内容宽，步长就不再是视口宽。
           *
           * 竖排（vrtl）走的是另一套几何：页边层设 `writing-mode: vertical-rl`，
           * 行流容器不设任何 column-*（Chromium 的 vertical-rl 不做横向分栏，
           * 设了 column-width 反而会把内容排成「向下换行」的横条），
           * 段落自带整列、向左依次排开，页界按段落对齐（见 verticalPageOffsets）。
           */
          <div
            ref={pagedStageRef}
            data-testid="novel-content"
            data-lp-paged-stage="true"
            style={{ height: '100%', width: '100%', willChange: 'transform' }}
          >
            {verticalWriting ? (
              <div
                data-testid="novel-vertical-flow"
                data-writing-mode="vertical-rl"
                style={{
                  height: '100%',
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: `${margin.pad}px`,
                  writingMode: 'vertical-rl'
                }}
              >
                <div
                  ref={pagedContentRef}
                  key="vertical-flow"
                  style={{ height: '100%', width: '100%', textAlign, overflowWrap: 'break-word' }}
                >
                  <NovelReaderBody ctx={ctx} />
                </div>
              </div>
            ) : (
              <div style={{ height: '100%', boxSizing: 'border-box', padding: `32px ${margin.pad}px` }}>
                <div
                  ref={pagedContentRef}
                  /*
                   * Chromium 在容器宽度不变、只改 column-width（单页 1272 → 双页 612）时，
                   * 可能沿用旧的列数，把内容仍按一列排。换 key 让列容器重挂载，
                   * 首帧就以新列宽参与布局，切单/双页立刻生效。
                   */
                  key={doubleActive ? 'spread-double' : 'spread-single'}
                  style={{
                    height: '100%',
                    width: pagedWidth > 0 ? `${pagedWidth - margin.pad * 2}px` : '100%',
                    columnWidth: columnWidth > 0 ? `${columnWidth}px` : undefined,
                    columnGap: `${columnGap}px`,
                    columnFill: 'auto',
                    overflowWrap: 'break-word',
                    // 阅读菜单里的「版式」：左右翻页也按用户的对齐偏好排
                    textAlign
                  }}
                >
                  <NovelReaderBody ctx={ctx} />
                </div>
              </div>
            )}
          </div>
        ) : (
          <div
            data-testid="novel-content"
            className="mx-auto flex min-h-full w-full flex-col pb-16 pt-8"
            style={{
              maxWidth: margin.scrollMax,
              paddingLeft: margin.pad,
              paddingRight: margin.pad,
              textAlign,
              justifyContent: verticalAlign === 'center' ? 'center' : 'flex-start'
            }}
          >
            <NovelReaderBody ctx={ctx} />
          </div>
        )}
      </div>

        {rightOpen ? (
          <ReaderPanelHost<NovelRightTab>
            side="right"
            title={t('reader.settings')}
            closeLabel={t('reader.panel.collapse')}
            onClose={() => setRightOpen(false)}
            testId="reader-right-panel"
            tabs={rightPanelTabs}
            activeTab={rightTab}
            onTabChange={setRightTab}
            pinned={pinnedRight}
            pinLabel={t('reader.panel.pin')}
            onTogglePin={() => setPinnedRight((value) => !value)}
            scroll={rightTab === 'display'}
          >
            <NovelRightPanelBody ctx={ctx} />
          </ReaderPanelHost>
        ) : null}
      </div>

      {rulerEnabled ? (
        <div
          ref={rulerElRef}
          data-testid="novel-reading-ruler"
          aria-hidden
          className="pointer-events-none absolute inset-x-0 z-10"
          style={{
            // top 由 pointermove 的 rAF 合帧直写（见 handleReaderPointerMove），
            // 这里不能再由 React 托管，否则每次重渲染都会把直写的值覆盖掉。
            height: `${READING_RULER_HEIGHT}px`,
            background:
              theme === 'dark' ? 'rgba(255, 214, 102, 0.10)' : 'rgba(250, 204, 21, 0.16)',
            borderTop: `1px solid ${tokens.line}`,
            borderBottom: `1px solid ${tokens.line}`,
            mixBlendMode: theme === 'dark' ? 'screen' : 'multiply',
            transition: 'top 60ms linear'
          }}
        />
      ) : null}

      {!readerHud && pagedBarAvailable ? (
        <NovelPagedBar
          tokens={tokens}
          page={pagedPage}
          pages={pagedPages}
          chapterIndex={currentIndex}
          visible={chromeVisible}
          onPrev={() => {
            autoRead.notifyUserAction()
            flipPage(-1)
          }}
          onNext={() => {
            autoRead.notifyUserAction()
            flipPage(1)
          }}
        />
      ) : null}

        <NovelSelectionLayer ctx={ctx} />

      {excerptDraft !== null ? (
        <ExcerptCardDialog
          bookTitle={book.title}
          chapterTitle={excerptDraft.chapterTitle}
          quote={excerptDraft.quote}
          onClose={() => setExcerptDraft(null)}
        />
      ) : null}

      {/* 跨书连续的边界提示（REQ-05.5 / 05.8） */}
      <EdgeHintBar
        hint={continuous.edgeHint}
        onContinue={(direction) => continuous.continueWholeQueue(direction)}
      />
    </div>
  )
}
