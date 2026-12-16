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

export function NovelSelectionLayer({ ctx }: { ctx: NovelReaderCtx }): JSX.Element {
  const {
    aiEnabled,
    annotationBusy,
    noteComposer,
    saveAnnotation,
    selectionDraft,
    setAiRequest,
    setDictionaryQuery,
    setDictionarySentence,
    setExcerptDraft,
    setLeftOpen,
    setNoteComposer,
    setRightOpen,
    setRightTab,
    setSelectionDraft,
  } = ctx

  return (<>
      {selectionDraft !== null && noteComposer === null ? (
        <div
          data-testid="novel-selection-toolbar"
          onMouseDown={(event) => event.preventDefault()}
          className="fixed z-50 flex items-center gap-1 rounded-pill border-2 border-ink-900 bg-surface px-2 py-1.5 text-ink-900 shadow-hard"
          style={{
            left: selectionDraft.x,
            top: selectionDraft.y
          }}
        >
          {ANNOTATION_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={t(`annotations.color.${color}`)}
              title={t(`annotations.color.${color}`)}
              onClick={() => void saveAnnotation('highlight', color)}
              className="h-5 w-5 rounded-full border-2 border-ink-900 transition-transform hover:scale-110"
              style={{
                background:
                  color === 'yellow'
                    ? '#facc15'
                    : color === 'green'
                      ? '#4ade80'
                      : color === 'blue'
                        ? '#60a5fa'
                        : color === 'pink'
                          ? '#f472b6'
                          : '#a78bfa'
              }}
            />
          ))}
          <span className="mx-0.5 h-4 w-px bg-ink-900/15" />
          <button
            type="button"
            onClick={() => void saveAnnotation('underline', 'blue')}
            className="h-6 rounded-pill px-2 text-footnote font-medium underline hover:bg-cream"
          >
            {t('annotations.underline')}
          </button>
          <button
            type="button"
            onClick={() => setNoteComposer({ draft: selectionDraft, note: '' })}
            className="h-6 rounded-pill border-2 border-ink-900 bg-surface px-2 text-footnote font-medium text-ink-900 hover:bg-cream"
          >
            {t('annotations.add-note')}
          </button>
          <span className="mx-0.5 h-4 w-px bg-ink-900/15" />
          <button
            type="button"
            data-testid="novel-selection-excerpt"
            onClick={() => {
              setExcerptDraft(selectionDraft)
              setSelectionDraft(null)
            }}
            className="h-6 rounded-pill border-2 border-ink-900 bg-surface px-2 text-footnote font-medium text-ink-900 hover:bg-cream"
          >
            {t('excerpt.action')}
          </button>
          <span className="mx-0.5 h-4 w-px bg-ink-900/15" />
          <button
            type="button"
            data-testid="novel-selection-dictionary"
            onClick={() => {
              setDictionaryQuery(selectionDraft.quote)
              setLeftOpen(false)
              setRightTab('dictionary')
              setRightOpen(true)
              setDictionarySentence(selectionDraft.quote)
              setSelectionDraft(null)
            }}
            className="h-6 rounded-pill border-2 border-ink-900 bg-surface px-2 text-footnote font-medium text-ink-900 hover:bg-cream"
          >
            {t('dictionary.title')}
          </button>
          {aiEnabled ? (
            <>
              <button
                type="button"
                data-testid="novel-selection-translate"
                onClick={() => {
                  setLeftOpen(false)
                  setRightTab('ai')
                  setRightOpen(true)
                  setAiRequest({
                    mode: 'translate',
                    quote: selectionDraft.quote,
                    chapterTitle: selectionDraft.chapterTitle
                  })
                  setSelectionDraft(null)
                }}
                className="h-6 rounded-pill border-2 border-ink-900 bg-surface px-2 text-footnote font-medium text-ink-900 hover:bg-cream"
              >
                {t('ai.mode.translate')}
              </button>
              <button
                type="button"
                data-testid="novel-selection-summarize"
                onClick={() => {
                  setLeftOpen(false)
                  setRightTab('ai')
                  setRightOpen(true)
                  setAiRequest({
                    mode: 'summarize',
                    quote: selectionDraft.quote,
                    chapterTitle: selectionDraft.chapterTitle
                  })
                  setSelectionDraft(null)
                }}
                className="h-6 rounded-pill border-2 border-ink-900 bg-surface px-2 text-footnote font-medium text-ink-900 hover:bg-cream"
              >
                {t('ai.mode.summarize')}
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {noteComposer !== null ? (
        <div
          data-testid="novel-note-composer"
          className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/35 p-6"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setNoteComposer(null)
          }}
        >
          <div className="w-[430px] max-w-full rounded-dialog border-2 border-ink-900 bg-surface p-4 text-ink-900 shadow-hard-lg">
            <p className="mb-1 text-footnote font-medium">{t('annotations.add-note')}</p>
            <p className="mb-2 line-clamp-2 text-footnote text-ink-500">
              {noteComposer.draft.quote}
            </p>
            <textarea
              autoFocus
              rows={4}
              value={noteComposer.note}
              onChange={(event) =>
                setNoteComposer((current) =>
                  current === null ? null : { ...current, note: event.target.value }
                )
              }
              placeholder={t('annotations.note-placeholder')}
              className="w-full resize-none rounded-control border-2 border-ink-900/20 bg-cream p-2.5 text-footnote text-ink-900 outline-none focus:border-ink-900"
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNoteComposer(null)}
                className="rounded-pill border-2 border-ink-900 bg-surface px-3 py-1.5 text-footnote text-ink-900 hover:bg-cream"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={annotationBusy}
                onClick={() => void saveAnnotation('note', 'yellow', noteComposer.note)}
                className="rounded-pill border-2 border-ink-900 bg-accent px-3 py-1.5 text-footnote font-semibold text-accent-contrast disabled:opacity-45"
              >
                {annotationBusy ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
  </>)
}
