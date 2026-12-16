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

import type { PagedMeasureCtx } from './useNovelPagedMeasure'
import type { useNovelPagedMeasure } from './useNovelPagedMeasure'
export type SelectionCtx = PagedMeasureCtx & ReturnType<typeof useNovelPagedMeasure>

export function useNovelSelection(ctx: SelectionCtx) {
  const {
    activeChapter,
    activeChapterBlocks,
    autoRead,
    book,
    chapters,
    currentIndex,
    currentIndexRef,
    flipPage,
    flowRef,
    jumpToChapter,
    jumpToChapterRef,
    meta,
    noteComposer,
    pendingAnnotationRef,
    pendingSearchRef,
    pendingTtsStartRef,
    pushToast,
    scrollRef,
    selectionDraft,
    setAnnotationBusy,
    setAnnotations,
    setLeftOpen,
    setLeftTab,
    setNoteComposer,
    setRightOpen,
    setSelectionDraft,
    setTtsMenu,
    totalChapters,
    ttsMenu,
    ttsPluginActive,
  } = ctx

  /* ---------------------------- TTS（novel-tts 插件） ---------------------------- */
  const tts = useNovelTts({
    bookId: book.id,
    chapterIndex: currentIndex,
    blocks: activeChapterBlocks,
    scrollerRef: scrollRef,
    onAdvancePage: () => {
      if (flowRef.current !== 'paged') return false
      return flipPage(1).ok === true
    },
    onNextChapter: () => {
      if (currentIndex >= totalChapters - 1) return false
      jumpToChapter(currentIndex + 1)
      return true
    },
    onUserAction: () => autoRead.notifyUserAction()
  })

  /* ---------------------------- 右键从正文处朗读 ---------------------------- */
  const handleContextMenu = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (!ttsPluginActive || !tts.supported) return
      const target = event.target
      if (!(target instanceof Element)) return
      const blockEl = target.closest<HTMLElement>('[data-novel-block]')
      if (blockEl === null) return
      const chapterEl = blockEl.closest<HTMLElement>('[data-novel-chapter]')
      const chapterIndex = Number(
        chapterEl?.dataset.novelChapter ?? String(currentIndexRef.current)
      )
      const blockIndex = Number(blockEl.dataset.novelBlock)
      if (!Number.isFinite(chapterIndex) || !Number.isFinite(blockIndex)) return

      /*
       * 字符偏移用 caretRangeFromPoint 现算，而不是按块首朗读：
       * 用户点在段落中间时「从此处」就该是那一字，不能退回段首。
       */
      let charOffset = 0
      const point = document.caretRangeFromPoint?.(event.clientX, event.clientY)
      if (point !== null && point !== undefined) {
        const prefix = document.createRange()
        prefix.selectNodeContents(blockEl)
        try {
          prefix.setEnd(point.startContainer, point.startOffset)
          charOffset = prefix.toString().length
        } catch {
          charOffset = 0
        }
      }
      event.preventDefault()
      event.stopPropagation()
      setTtsMenu({
        x: event.clientX,
        y: event.clientY,
        chapterIndex,
        blockIndex,
        charOffset
      })
    },
    [tts.supported, ttsPluginActive]
  )

  /* ---------------------------- 正文选区 → 标注 ---------------------------- */
  const offsetInBlock = (
    blockEl: HTMLElement,
    node: Node,
    offset: number
  ): number | null => {
    const prefix = document.createRange()
    prefix.selectNodeContents(blockEl)
    try {
      prefix.setEnd(node, offset)
      return prefix.toString().length
    } catch {
      return null
    }
  }

  const handleSelectionEnd = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      const selection = window.getSelection()
      if (selection === null || selection.isCollapsed || selection.rangeCount === 0) {
        setSelectionDraft(null)
        return
      }
      const range = selection.getRangeAt(0)
      const startEl =
        range.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as Element)
          : range.startContainer.parentElement
      const endEl =
        range.endContainer.nodeType === Node.ELEMENT_NODE
          ? (range.endContainer as Element)
          : range.endContainer.parentElement
      const startBlock = startEl?.closest<HTMLElement>('[data-novel-block]') ?? null
      const endBlock = endEl?.closest<HTMLElement>('[data-novel-block]') ?? null
      const startChapter = startBlock?.closest<HTMLElement>('[data-novel-chapter]') ?? null
      const endChapter = endBlock?.closest<HTMLElement>('[data-novel-chapter]') ?? null
      if (startBlock === null || endBlock === null || startChapter === null || endChapter === null) {
        setSelectionDraft(null)
        return
      }
      const chapterIndex = Number(startChapter.dataset.novelChapter)
      if (!Number.isFinite(chapterIndex) || endChapter !== startChapter) {
        setSelectionDraft(null)
        return
      }
      const loaded = chapters.find((item) => item.result.index === chapterIndex)
      if (loaded === undefined) return
      const startBlockIndex = Number(startBlock.dataset.novelBlock)
      const endBlockIndex = Number(endBlock.dataset.novelBlock)
      const spans = novelBlockSpans(loaded.result.blocks)
      const startSpan = spans[startBlockIndex]
      const endSpan = spans[endBlockIndex]
      if (!Number.isFinite(startBlockIndex) || !Number.isFinite(endBlockIndex) || startSpan === undefined || endSpan === undefined) {
        setSelectionDraft(null)
        return
      }
      const localStart = offsetInBlock(startBlock, range.startContainer, range.startOffset)
      const localEnd = offsetInBlock(endBlock, range.endContainer, range.endOffset)
      if (localStart === null || localEnd === null) return
      const startOffset = startSpan.start + localStart
      const endOffset = endSpan.start + localEnd
      if (endOffset <= startOffset) {
        setSelectionDraft(null)
        return
      }
      const quote = selection.toString().replace(/\s+/g, ' ').trim().slice(0, 1000)
      if (quote.length === 0) {
        setSelectionDraft(null)
        return
      }
      const rect = range.getBoundingClientRect()
      const toolbarWidth = 430
      const x = Math.min(
        Math.max(12, window.innerWidth - toolbarWidth - 12),
        Math.max(12, rect.left + rect.width / 2 - toolbarWidth / 2)
      )
      const y = rect.top > 86 ? rect.top - 48 : rect.bottom + 12
      setSelectionDraft({
        chapterIndex,
        chapterId: meta?.chapters[chapterIndex]?.id ?? String(chapterIndex),
        chapterTitle: loaded.result.title,
        startOffset,
        endOffset,
        quote,
        x,
        y
      })
      // 选区本身留着会让浏览器继续画原生高亮；工具条已经拿到锚点，主动收掉。
      selection.removeAllRanges()
      event.stopPropagation()
    },
    [chapters, meta]
  )

  const saveAnnotation = useCallback(
    async (kind: AnnotationKind, color: AnnotationColor, note = '') => {
      const draft = noteComposer?.draft ?? selectionDraft
      if (draft === null) return
      setAnnotationBusy(true)
      try {
        const saved = await window.reader.annotations.create({
          bookId: book.id,
          kind,
          color,
          pageIndex: null,
          chapterId: draft.chapterId,
          chapterIndex: draft.chapterIndex,
          chapterTitle: draft.chapterTitle,
          startOffset: draft.startOffset,
          endOffset: draft.endOffset,
          quote: draft.quote,
          note
        })
        setAnnotations((prev) => [...prev, saved])
        setSelectionDraft(null)
        setNoteComposer(null)
        setRightOpen(false)
        setLeftTab('annotations')
        setLeftOpen(true)
        pushToast(t('annotations.saved'), 'success')
      } catch (error) {
        pushToast(readableError(error, t('annotations.save-failed')), 'error')
      } finally {
        setAnnotationBusy(false)
      }
    },
    [book.id, noteComposer, pushToast, selectionDraft]
  )

  const removeAnnotation = useCallback(
    async (id: string) => {
      try {
        await window.reader.annotations.remove(id)
        setAnnotations((prev) => prev.filter((item) => item.id !== id))
      } catch (error) {
        pushToast(readableError(error, t('annotations.delete-failed')), 'error')
      }
    },
    [pushToast]
  )

  const updateAnnotationNote = useCallback(
    async (id: string, note: string) => {
      try {
        const saved = await window.reader.annotations.update(id, { note })
        setAnnotations((prev) => prev.map((item) => (item.id === id ? saved : item)))
      } catch (error) {
        pushToast(readableError(error, t('annotations.save-failed')), 'error')
      }
    },
    [pushToast]
  )

  const jumpToAnnotation = useCallback(
    (annotation: Annotation) => {
      if (annotation.chapterIndex === null) return
      pendingAnnotationRef.current = annotation
      if (annotation.chapterIndex !== currentIndexRef.current) {
        jumpToChapterRef.current(annotation.chapterIndex)
      } else {
        const block = locateNovelOffset(
          chapters.find((item) => item.result.index === annotation.chapterIndex)?.result.blocks ?? [],
          annotation.startOffset ?? 0
        )
        const scroller = scrollRef.current
        const chapterEl = scroller?.querySelector<HTMLElement>(
          `[data-novel-chapter="${annotation.chapterIndex}"]`
        )
        const blockEl =
          block === null
            ? null
            : chapterEl?.querySelector<HTMLElement>(`[data-novel-block="${block.blockIndex}"]`) ?? null
        blockEl?.scrollIntoView({ block: 'center', behavior: 'smooth' })
        pendingAnnotationRef.current = null
      }
    },
    [chapters, jumpToChapterRef]
  )

  const jumpToSearchHit = useCallback(
    (hit: { chapterIndex: number; offset: number }) => {
      pendingSearchRef.current = { chapterIndex: hit.chapterIndex, offset: hit.offset }
      if (hit.chapterIndex !== currentIndexRef.current) {
        jumpToChapterRef.current(hit.chapterIndex)
      } else {
        const loaded = chapters.find((item) => item.result.index === hit.chapterIndex)
        const block = loaded === undefined ? null : locateNovelOffset(loaded.result.blocks, hit.offset)
        if (block === null) return
        const chapterEl = scrollRef.current?.querySelector<HTMLElement>(
          `[data-novel-chapter="${hit.chapterIndex}"]`
        )
        const blockEl =
          chapterEl?.querySelector<HTMLElement>(`[data-novel-block="${block.blockIndex}"]`) ?? null
        blockEl?.scrollIntoView({ block: 'center', behavior: 'smooth' })
        if (blockEl !== null) flashSearchTarget(blockEl)
        pendingSearchRef.current = null
      }
    },
    [chapters]
  )

  const startTtsFromMenu = useCallback(() => {    const menu = ttsMenu
    if (menu === null) return
    setTtsMenu(null)
    if (
      menu.chapterIndex === currentIndexRef.current &&
      activeChapterBlocks !== null &&
      activeChapter?.result.index === menu.chapterIndex
    ) {
      tts.startAt(menu.blockIndex, menu.charOffset)
      return
    }
    pendingTtsStartRef.current = menu
    if (menu.chapterIndex !== currentIndexRef.current) jumpToChapter(menu.chapterIndex)
  }, [activeChapter?.result.index, activeChapterBlocks, jumpToChapter, tts, ttsMenu])

  useEffect(() => {
    const pending = pendingTtsStartRef.current
    if (pending === null) return
    if (activeChapterBlocks === null) return
    if (activeChapter?.result.index !== pending.chapterIndex) return
    pendingTtsStartRef.current = null
    tts.startAt(pending.blockIndex, pending.charOffset)
  }, [activeChapter?.result.index, activeChapterBlocks, tts])
  return {
    handleContextMenu,
    handleSelectionEnd,
    jumpToAnnotation,
    jumpToSearchHit,
    offsetInBlock,
    removeAnnotation,
    saveAnnotation,
    startTtsFromMenu,
    tts,
    updateAnnotationNote,
  }
}
