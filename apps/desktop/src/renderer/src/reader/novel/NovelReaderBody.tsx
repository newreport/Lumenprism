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

export function NovelReaderBody({ ctx }: { ctx: NovelReaderCtx }): JSX.Element {
  const {
    annotations,
    bodyFontFamily,
    bodyLineHeight,
    book,
    chapterElsRef,
    chapterError,
    chapters,
    currentIndex,
    exit,
    expandChapter,
    failedIndex,
    flow,
    focusTarget,
    fontSize,
    jumpToChapter,
    layout,
    meta,
    novelDirection,
    onExit,
    openError,
    opening,
    setChapterError,
    setLeftOpen,
    setLeftTab,
    setOpenAttempt,
    setRightOpen,
    tokens,
    totalChapters,
  } = ctx

  const registerChapterEl = useCallback(
    (index: number, node: HTMLDivElement | null): void => {
      if (node === null) chapterElsRef.current.delete(index)
      else chapterElsRef.current.set(index, node)
    },
    []
  )

  let body: JSX.Element
  if (opening) {
    body = (
      <div className="pt-2">
        <ChapterSkeleton tokens={tokens} />
      </div>
    )
  } else if (openError) {
    body = (
      <ReaderNotice
        tokens={tokens}
        title={t('reader.toast.open-failed')}
        detail={openError}
        onRetry={() => setOpenAttempt((value) => value + 1)}
        onBack={onExit}
      />
    )
  } else if (meta && totalChapters === 0) {
    body = (
      <ReaderNotice
        tokens={tokens}
        title={t('novel.no-chapters.title')}
        detail={t('novel.no-chapters.desc')}
        onBack={onExit}
      />
    )
  } else if (chapterError) {
    body = (
      <ReaderNotice
        tokens={tokens}
        title={t('novel.chapter.load-failed')}
        detail={chapterError}
        onRetry={() => {
          const target = failedIndex
          setChapterError(null)
          if (target !== null) jumpToChapter(target)
        }}
        onBack={exit}
      />
    )
  } else if (chapters.length === 0) {
    body = (
      <div className="pt-2">
        <ChapterSkeleton tokens={tokens} />
      </div>
    )
  } else if (flow === 'paged') {
    /**
     * 左右翻页：一次只挂当前章，整章按列排进横向容器。
     * 只渲染一章是刻意的 —— 多章混排会让「第几页 / 共几页」失去意义，
     * 章与章之间的翻页由 flipPage 负责跳章。
     */
    const chapter =
      chapters.find((item) => item.result.index === currentIndex) ?? chapters[0]!
    body = (
      <div
        key={chapter.result.index}
        ref={(node) => registerChapterEl(chapter.result.index, node)}
        data-testid="novel-paged-page"
        data-novel-chapter={chapter.result.index}
      >
        <h1
          data-testid="novel-chapter-title"
          style={{
            fontSize: `${fontSize + 4}px`,
            fontWeight: 600,
            lineHeight: 1.45,
            margin: 0,
            // 逻辑属性：竖排下标题的段后距落在左侧而不是下方
            marginBlockEnd: '1.2em',
            textIndent: 0,
            ...novelDirectionStyle(novelDirection),
            ...novelChapterTitleStyle(novelDirection, tokens.bg)
          }}
        >
          {chapter.result.title}
        </h1>
        <NovelChapterBody
          bookId={book.id}
          chapterIndex={chapter.result.index}
          blocks={chapter.result.blocks}
          tokens={tokens}
          fontSize={fontSize}
          fontFamily={bodyFontFamily}
          lineHeight={bodyLineHeight}
          direction={novelDirection}
          bionic={layout.bionic}
          focusMode={layout.focusMode}
          focusActiveBlock={focusTarget?.block ?? null}
          focusActiveChapter={focusTarget?.chapter ?? null}
          annotations={annotations.filter((item) => item.chapterIndex === chapter.result.index)}
          onAnnotationClick={() => { setRightOpen(false); setLeftTab('annotations'); setLeftOpen(true) }}
        />
      </div>
    )
  } else {
    body = (
      <>
        {chapters.map((chapter) => {
          const blocks = chapter.result.blocks.slice(0, chapter.visibleBlocks)
          const remaining = chapter.result.blocks.length - blocks.length
          return (
            <div
              key={chapter.result.index}
              ref={(node) => registerChapterEl(chapter.result.index, node)}
              data-novel-chapter={chapter.result.index}
            >
              {/*
                * 章节标题是方向设置的第二个落点（第一个是 NovelChapterBody 的根 div）。
                * 只在这两处加，不加在章节外层 div / 内容包裹层 / 滚动容器上：
                *  - 章节外层 div 里含「继续加载本章剩余内容」按钮，
                *    内容包裹层里含底部分页按钮（上一章/目录/下一章，justify-between），
                *    rtl 会把它们的顺序反过来；
                *  - 滚动容器加 rtl 会翻掉横向原点（见 NovelChapter.tsx 的注释）。
                */}
              <h1
                data-testid="novel-chapter-title"
                style={{
                  fontSize: `${fontSize + 4}px`,
                  fontWeight: 600,
                  lineHeight: 1.45,
                  marginBottom: '1.2em',
                  textIndent: 0,
                  ...novelDirectionStyle(novelDirection),
                  ...novelChapterTitleStyle(novelDirection, tokens.bg)
                }}
              >
                {chapter.result.title}
              </h1>
              <NovelChapterBody
                bookId={book.id}
                chapterIndex={chapter.result.index}
                blocks={blocks}
                tokens={tokens}
                fontSize={fontSize}
                fontFamily={bodyFontFamily}
                lineHeight={bodyLineHeight}
                direction={novelDirection}
                bionic={layout.bionic}
                focusMode={layout.focusMode}
                focusActiveBlock={focusTarget?.block ?? null}
                focusActiveChapter={focusTarget?.chapter ?? null}
                annotations={annotations.filter((item) => item.chapterIndex === chapter.result.index)}
                onAnnotationClick={() => { setRightOpen(false); setLeftTab('annotations'); setLeftOpen(true) }}
              />

              {remaining > 0 ? (
                <button
                  type="button"
                  onClick={() => expandChapter(chapter.result.index)}
                  className="mx-auto mt-6 flex h-10 items-center rounded-full px-5 text-callout font-medium transition-opacity hover:opacity-80"
                  style={{ background: tokens.control, color: tokens.text }}
                >
                  {t('novel.load-more', { remaining: remaining })}</button>
              ) : null}
            </div>
          )
        })}

        {/* 末尾提示：到头了才显示，否则滚动会自动接上 */}
        {chapters[chapters.length - 1]?.result.index === totalChapters - 1 ? (
          <p
            className="mt-12 border-t pt-6 text-center text-footnote"
            style={{ borderColor: tokens.line, color: tokens.sub }}
          >
            {t('novel.last-chapter')}</p>
        ) : (
          <div className="mt-8 flex justify-center" aria-hidden>
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-transparent" style={{ borderTopColor: tokens.sub }} />
          </div>
        )}

        <div
          className="mt-12 flex items-center justify-between gap-2 border-t pt-6"
          style={{ borderColor: tokens.line }}
        >
          <button
            type="button"
            disabled={currentIndex <= 0}
            onClick={() => jumpToChapter(currentIndex - 1)}
            className="flex h-9 items-center gap-1 rounded-full px-3 text-callout font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35"
            style={{ color: tokens.text }}
          >
            <ChevronLeftIcon size={14} />
            {t('novel.prev-chapter')}</button>
          <button
            type="button"
            onClick={() => { setRightOpen(false); setLeftTab('toc'); setLeftOpen(true) }}
            className="flex h-9 items-center rounded-full px-4 text-callout font-medium transition-opacity hover:opacity-75"
            style={{ background: tokens.control, color: tokens.text }}
          >
            {t('reader.panel.toc')}</button>
          <button
            type="button"
            disabled={currentIndex >= totalChapters - 1}
            onClick={() => jumpToChapter(currentIndex + 1)}
            className="flex h-9 items-center gap-1 rounded-full px-3 text-callout font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35"
            style={{ color: tokens.text }}
          >
            {t('novel.next-chapter')}<ChevronRightIcon size={14} />
          </button>
        </div>

        <p className="mt-6 text-center text-caption" style={{ color: tokens.sub }}>
          {t('novel.hint')}</p>
      </>
    )
  }
  return body
}
