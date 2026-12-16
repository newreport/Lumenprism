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

import type { EdgesCtx } from './useNovelEdges'
import type { useNovelEdges } from './useNovelEdges'
export type JumpAndRestoreCtx = EdgesCtx & ReturnType<typeof useNovelEdges>

export function useNovelJumpAndRestore(ctx: JumpAndRestoreCtx) {
  const {
    chapterElsRef,
    chapters,
    currentIndexRef,
    flow,
    flowRef,
    jumpToChapterRef,
    jumpingRef,
    loadChapter,
    onExit,
    pagedPageRef,
    pendingScrollRestoreRef,
    pendingSwapResetRef,
    pendingTargetRef,
    persistNow,
    rafRef,
    saveTimerRef,
    scrollRef,
    setChapterError,
    setChapters,
    setCurrentIndex,
    setFailedIndex,
    setPagedPage,
    stopPagedAnimation,
    topOf,
    totalChapters,
  } = ctx

  /* ---------------------------- 定位恢复（打开 / 跳章后） ---------------------------- */
  useLayoutEffect(() => {
    const pending = pendingTargetRef.current
    if (pending === null) return
    // 目标章可能还没渲染进窗口：等它出现
    const el = chapterElsRef.current.get(pending.index)
    if (el === undefined || el === null) return
    const frame = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        // 期间用户又跳了别的章：这个 target 作废
        if (pendingTargetRef.current !== pending) return
        const scroller = scrollRef.current
        const target = chapterElsRef.current.get(pending.index)
        if (scroller === null || target === undefined || target === null) return
        pendingTargetRef.current = null
        currentIndexRef.current = pending.index
        setCurrentIndex(pending.index)
        const top = topOf(target)
        scroller.scrollTop = top + pending.ratio * target.offsetHeight - scroller.clientHeight / 2
        jumpingRef.current = false
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [chapters, topOf])

  /**
   * 翻页 → 上下滚动的落位。
   *
   * 只在 `flow === 'scroll'` 且确实有 pending 时跑；两帧后再量，等
   * `overflow-y-auto` 的新滚动容器完成一次布局。找不到目标章（跳章还在飞）
   * 就等 `chapters` 更新后重试；仍找不到才回退到 `jumpToChapter`。
   */
  useLayoutEffect(() => {
    if (flow !== 'scroll') return undefined
    const pending = pendingScrollRestoreRef.current
    if (pending === null) return undefined
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        const scroller = scrollRef.current
        const target = chapterElsRef.current.get(pending.index)
        if (scroller === null || target === undefined || target === null) {
          // 目标章不在窗口里：让正常的跳章路径取一次，并保留比例
          if (pendingTargetRef.current === null) {
            pendingScrollRestoreRef.current = null
            jumpToChapterRef.current(pending.index)
            pendingTargetRef.current = { index: pending.index, ratio: pending.ratio }
          }
          return
        }
        pendingScrollRestoreRef.current = null
        jumpingRef.current = false
        const top = topOf(target) + pending.ratio * target.offsetHeight - scroller.clientHeight / 2
        scroller.scrollTop = Math.max(0, top)
      })
    })
    return () => {
      cancelAnimationFrame(first)
      if (second !== 0) cancelAnimationFrame(second)
    }
  }, [flow, chapters, topOf])

  /* ---------------------------- 退出 ---------------------------- */
  const exit = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    persistNow()
    onExit()
  }, [onExit, persistNow])

  // 卸载时兜底保存一次，并清掉未完成的计时器
  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
      persistNow()
    }
  }, [persistNow])

  /* ---------------------------- 章节跳转（目录 / 按钮 / 键盘） ---------------------------- */
  const jumpToChapter = useCallback(
    (index: number) => {
      if (totalChapters === 0) return
      const target = Math.min(Math.max(0, index), totalChapters - 1)
      stopPagedAnimation()
      pendingTargetRef.current = { index: target, ratio: 0 }
      jumpingRef.current = true
      // 翻页模式不等 DOM 落地：页码/进度要立刻指向目标章
      currentIndexRef.current = target
      setCurrentIndex(target)
      setChapterError(null)
      /*
       * 不要在这里清空 chapters：`setChapters([])` 会让正文区立刻变空，
       * 等 IPC 取回新章再填回来 —— 用户看到的就是「点目录闪一下白屏」。
       * 旧章继续留在 DOM 里遮住这一拍，新章回来后再整体替换；
       * 跳转期间的滚动/页码由 pendingTarget 与 jumpingRef 闸住，不会污染进度。
       */
      loadChapter(target)
        .then((result) => {
          if (pendingTargetRef.current === null) return
          chapterElsRef.current.clear()
          // 先立旗标，setChapters 提交后由 useLayoutEffect 在 paint 前归零
          pendingSwapResetRef.current = true
          setChapters([makeLoaded(result)])
          if (flowRef.current === 'paged') {
            pagedPageRef.current = 0
            setPagedPage(0)
          }
        })
        .catch((error: unknown) => {
          if (pendingTargetRef.current === null) return
          jumpingRef.current = false
          pendingTargetRef.current = null
          setFailedIndex(target)
          setChapterError(readableError(error, t('novel.chapter.load-failed')))
        })
    },
    [loadChapter, stopPagedAnimation, totalChapters]
  )
  jumpToChapterRef.current = jumpToChapter
  return {
    exit,
    jumpToChapter,
  }
}
