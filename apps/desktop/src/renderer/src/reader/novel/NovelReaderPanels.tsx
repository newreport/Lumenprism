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

import type { NovelReaderCtx } from './useNovelPrefs'

export function NovelLeftPanelBody({ ctx }: { ctx: NovelReaderCtx }): JSX.Element {
  const {
    annotations,
    book,
    currentIndex,
    jumpToAnnotation,
    jumpToChapter,
    jumpToSearchHit,
    leftTab,
    meta,
    removeAnnotation,
    setLeftOpen,
    tokens,
    updateAnnotationNote,
  } = ctx

  return     leftTab === 'toc' ? (
      <NovelTocContent
        chapters={meta?.chapters ?? []}
        current={currentIndex}
        tokens={tokens}
        onSelect={(index) => {
          setLeftOpen(false)
          jumpToChapter(index)
        }}
      />
    ) : leftTab === 'annotations' ? (
      <NovelAnnotationsPanel
        embedded
        annotations={annotations}
        tokens={tokens}
        onClose={() => setLeftOpen(false)}
        onJump={jumpToAnnotation}
        onDelete={(id) => void removeAnnotation(id)}
        onUpdateNote={(id, note) => void updateAnnotationNote(id, note)}
      />
    ) : (
      <NovelSearchPanel
        embedded
        bookId={book.id}
        tokens={tokens}
        onClose={() => setLeftOpen(false)}
        onJump={jumpToSearchHit}
      />
    )
}


export function NovelSettingsPanelBody({ ctx }: { ctx: NovelReaderCtx }): JSX.Element {
  const {
    applyBionic,
    applyDirection,
    applyFocusMode,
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
    commitFontDraft,
    customFonts,
    doubleActive,
    fontDraft,
    fontSize,
    layout,
    novelDirection,
    novelPageTurn,
    nudgeFontSize,
    rulerEnabled,
    setFontDraft,
    setRightOpen,
    textAlign,
    theme,
    toggleReadingRuler,
    tokens,
    tts,
    ttsPluginActive,
    verticalAlign,
  } = ctx

  return (
    <NovelSettingsPanel
      open
      embedded
      tokens={tokens}
      fontSize={fontSize}
      fontDraft={fontDraft}
      direction={novelDirection}
      textAlign={textAlign}
      verticalAlign={verticalAlign}
      theme={theme}
      pageTurn={novelPageTurn}
      layout={layout}
      doubleActive={doubleActive}
      rulerEnabled={rulerEnabled}
      ttsPluginActive={ttsPluginActive}
      tts={tts}
      onClose={() => setRightOpen(false)}
      onFontDraft={setFontDraft}
      onCommitFontDraft={commitFontDraft}
      onNudgeFontSize={nudgeFontSize}
      onApplyFontSize={applyFontSize}
      onApplyDirection={applyDirection}
      onApplyTextAlign={applyTextAlign}
      onApplyVerticalAlign={applyVerticalAlign}
      onApplyFontFamily={applyFontFamily}
      customFonts={customFonts}
      onApplyCustomFont={(next) => applyLayout({ customFontId: next })}
      onApplyLineSpacing={applyLineSpacing}
      onApplyPageMargin={applyPageMargin}
      onApplySpread={applySpread}
      onApplyBionic={applyBionic}
      onApplyFocusMode={applyFocusMode}
      onToggleReadingRuler={toggleReadingRuler}
      onApplyTheme={applyTheme}
      onApplyPageTurn={applyNovelPageTurn}
    />
  )
}


export function NovelRightPanelBody({ ctx }: { ctx: NovelReaderCtx }): JSX.Element {
  const {
    activeChapter,
    activeChapterBlocks,
    aiRequest,
    book,
    currentIndex,
    dictionaryQuery,
    dictionarySentence,
    jumpToChapter,
    meta,
    rightTab,
    setAiRequest,
    setDictionaryQuery,
    setRightOpen,
    tokens,
  } = ctx

  return     rightTab === 'display' ? (
      <NovelSettingsPanelBody ctx={ctx} />
    ) : rightTab === 'ai' ? (
      <AiPanel
        embedded
        bookTitle={book.title}
        bookId={book.id}
        initial={aiRequest ?? { mode: 'ask', chapterTitle: meta?.chapters[currentIndex]?.title }}
        chapters={meta?.chapters.map((chapter) => ({ index: chapter.index, title: chapter.title }))}
        initialChapterIndex={currentIndex}
        loadChapterText={async (index) => {
          const chapter = await window.reader.novel.chapter(book.id, index)
          return chapter.blocks.map((block) => block.text.trim()).filter((text) => text.length > 0).join('\n\n')
        }}
        loadBookText={async () => {
          const text = await window.reader.novel.bookText(book.id)
          return {
            text: text.text,
            label: text.truncated
              ? t('ai.scope.book-truncated', { chapters: text.chapters, total: text.totalChapters })
              : t('ai.scope.book', { chapters: text.chapters, total: text.totalChapters })
          }
        }}
        chapterText={activeChapterBlocks?.map((block) => block.text.trim()).filter((text) => text.length > 0).join('\n\n')}
        onClose={() => {
          setAiRequest(null)
          setRightOpen(false)
        }}
      />
    ) : rightTab === 'dictionary' ? (
      <DictionaryPanel
        embedded
        initialQuery={dictionaryQuery ?? ''}
        sentence={dictionarySentence}
        bookTitle={book.title}
        chapterTitle={meta?.title}
        onClose={() => {
          setDictionaryQuery(null)
          setRightOpen(false)
        }}
      />
    ) : rightTab === 'audio' ? (
      <AudioHub
        open
        embedded
        bookId={book.id}
        bookTitle={book.title}
        tokens={tokens}
        currentIndex={currentIndex}
        chapterTitle={activeChapter?.result.title ?? meta?.chapters[currentIndex]?.title ?? ''}
        overlayCues={activeChapter?.result.overlay ?? []}
        overlayChapters={meta?.overlayChapters ?? []}
        onClose={() => setRightOpen(false)}
        onJumpChapter={jumpToChapter}
      />
    ) : rightTab === 'mindmap' ? (
      <MindMapDialog
        embedded
        bookTitle={book.title}
        chapterTitle={activeChapter?.result.title ?? ''}
        chapterText={activeChapterBlocks?.map((block) => block.text.trim()).filter((text) => text.length > 0).join('\n\n') ?? ''}
        onClose={() => setRightOpen(false)}
      />
    ) : (
      <BatchTranslateDialog
        embedded
        bookId={book.id}
        bookTitle={book.title}
        chapters={meta?.chapters.map((chapter) => ({ index: chapter.index, title: chapter.title })) ?? []}
        initialIndex={currentIndex}
        budgetChars={useAppStore.getState().translationBudgetChars}
        model={useAppStore.getState().aiModel}
        loadChapterText={async (index) => {
          const chapter = await window.reader.novel.chapter(book.id, index)
          return chapter.blocks.map((block) => block.text.trim()).filter((text) => text.length > 0).join('\n\n')
        }}
        onClose={() => setRightOpen(false)}
      />
    )
}
