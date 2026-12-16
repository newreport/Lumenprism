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

import type { KeyboardCtx } from './useNovelKeyboard'
import type { useNovelKeyboard } from './useNovelKeyboard'
export type PrefsCtx = KeyboardCtx & ReturnType<typeof useNovelKeyboard>

export function useNovelPrefs(ctx: PrefsCtx) {
  const {
    applyLayout,
    currentIndexRef,
    flowRef,
    flowSetting,
    fontDraft,
    fontSize,
    jumpingRef,
    locate,
    novelDirection,
    pagedLandLastRef,
    pagedPageRef,
    pagedPagesRef,
    pagedPreserveRef,
    pagedRestoreRatioRef,
    pendingTargetRef,
    pushToast,
    readerRootRef,
    rulerElRef,
    rulerEnabled,
    rulerRectRef,
    setChapters,
    setFontDraft,
    setRulerEnabled,
    setTextAlign,
    setVerticalAlign,
  } = ctx

  /* ---------------------------- 偏好持久化 ---------------------------- */
  /*
   * 三个偏好统一走 `updateSettings`（浅合并 + IPC 落盘，失败静默）。
   * 不再有「先 set 局部 state 再写存储」的双写：局部 state 一旦和 store 不同步，
   * 就会出现「面板显示 28、正文还是 19」这种自相矛盾的界面。
   */
  const applyTheme = useCallback(
    (next: NovelTheme) => {
      applyLayout({ theme: next })
    },
    [applyLayout]
  )

  const applyFontSize = useCallback(
    (next: number) => {
      // 越界一律夹紧（REQ-07.3 的合法区间 12–40 由 core 定义），
      // 但**自由输入框**走的是另一条路：越界退回上一个有效值 + toast，
      // 见 commitFontDraft —— 那条是 REQ-07.3 的明文行为。
      // 字号按书保存：A 书调到 24 不该让 B 书也跟着变大。
      applyLayout({ fontSize: clampNovelFontSize(next) })
    },
    [applyLayout]
  )

  const applyDirection = useCallback(
    (next: NovelDirection) => {
      if (next === novelDirection) return
      const wasVertical = isVerticalWriting(novelDirection)
      const nextVertical = isVerticalWriting(next)
      if (flowRef.current === 'paged') {
        if (wasVertical === nextVertical) {
          // 同一族几何（横排 ↔ 横排）：沿用逻辑页，只换物理列
          pagedPreserveRef.current = pagedPageRef.current
        } else {
          // 横排 ↔ 竖排的页界口径不同（等距 vs 按段落对齐）：页数不是线性关系，按「当前页中心比例」重落位
          const ratio =
            pagedPagesRef.current > 1 ? (pagedPageRef.current + 0.5) / pagedPagesRef.current : 0
          const nextFlow: NovelFlow = nextVertical ? 'paged' : flowSetting
          if (nextFlow === 'paged') {
            pagedRestoreRatioRef.current = ratio
          } else {
            // 竖排翻页 → 横排上下滚动：换回纵向坐标系，按比例落到当前章的对应位置
            pendingTargetRef.current = { index: currentIndexRef.current, ratio }
            jumpingRef.current = true
            setChapters((prev) => [...prev])
          }
        }
      } else {
        // 上下滚动 → 竖排（强制翻页）：按章内滚动比例换算成页号
        pagedRestoreRatioRef.current = locate()?.ratio ?? 0
        pagedLandLastRef.current = false
      }
      applyLayout({ direction: next })
    },
    [applyLayout, flowSetting, locate, novelDirection]
  )

  const applyTextAlign = useCallback((next: NovelTextAlign) => {
    setTextAlign(next)
    saveNovelTextAlign(next)
  }, [])

  const applyVerticalAlign = useCallback((next: NovelVerticalAlign) => {
    setVerticalAlign(next)
    saveNovelVerticalAlign(next)
  }, [])

  const applyFontFamily = useCallback(
    (next: NovelFontFamily) => applyLayout({ fontFamily: next }),
    [applyLayout]
  )
  const applyBionic = useCallback(
    (next: boolean) => applyLayout({ bionic: next }),
    [applyLayout]
  )
  const applyFocusMode = useCallback(
    (next: boolean) => applyLayout({ focusMode: next }),
    [applyLayout]
  )
  const toggleReadingRuler = useCallback(() => {
    setRulerEnabled((previous) => {
      const next = !previous
      saveNovelReadingRuler(next)
      return next
    })
  }, [])

  // 标尺的初始落位用 layout effect：位置不再由 React 托管（见 rulerElRef），
  // 晚于首帧就会有一帧停在「没有 top 的静态位置」。
  useLayoutEffect(() => {
    if (!rulerEnabled) return
    const root = readerRootRef.current
    const element = rulerElRef.current
    if (root === null || element === null) return
    const rect = root.getBoundingClientRect()
    rulerRectRef.current = { top: rect.top, height: rect.height }
    element.style.top = `${rulerTopForPointer(rect.height / 2, rect.height)}px`
  }, [rulerEnabled])
  const applyLineSpacing = useCallback(
    (next: NovelLineSpacing) => applyLayout({ lineSpacing: next }),
    [applyLayout]
  )
  const applyPageMargin = useCallback(
    (next: NovelPageMargin) => applyLayout({ pageMargin: next }),
    [applyLayout]
  )
  const applySpread = useCallback(
    (next: NovelSpread) => {
      if (flowRef.current === 'paged') {
        // 单双页之间的页数不是线性关系，按「当前页中心比例」重落位
        pagedRestoreRatioRef.current =
          pagedPagesRef.current > 1
            ? (pagedPageRef.current + 0.5) / pagedPagesRef.current
            : 0
      }
      applyLayout({ spread: next })
    },
    [applyLayout]
  )

  /**
   * 提交字号输入框。
   *
   * REQ-07.3：非数字 / 越界 → **回退到上一个有效值 + toast**，不是夹紧。
   * 夹紧会让「我输 999 想看最大字号」变成静默变成 40，用户不知道发生了什么；
   * 回退 + 说明则是明确的「这个值不合法」。
   */
  const commitFontDraft = useCallback(() => {
    const draft = fontDraft
    setFontDraft(null)
    if (draft === null) return
    const trimmed = draft.trim()
    // `Number.parseInt('12abc')` 会得到 12，属于「宽容到错」：必须整串都是数字。
    const parsed = /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : Number.NaN
    if (!Number.isFinite(parsed) || parsed < NOVEL_FONT_MIN || parsed > NOVEL_FONT_MAX) {
      pushToast(
        t('novel.font-size-invalid', { NOVEL_FONT_MIN: NOVEL_FONT_MIN, NOVEL_FONT_MAX: NOVEL_FONT_MAX, fontSize: fontSize }),
        'error'
      )
      return
    }
    applyFontSize(parsed)
  }, [applyFontSize, fontSize, fontDraft, pushToast])

  /** ↑/↓ 微调（REQ-07.4）：±1px，按住 Shift 时 ±5px；越界夹紧而不是报错。 */
  const nudgeFontSize = useCallback(
    (delta: number) => {
      setFontDraft(null)
      applyFontSize(fontSize + delta)
    },
    [applyFontSize, fontSize]
  )

  const expandChapter = useCallback((index: number) => {
    setChapters((prev) =>
      prev.map((chapter) =>
        chapter.result.index === index
          ? { ...chapter, visibleBlocks: chapter.visibleBlocks + BLOCK_PAGE }
          : chapter
      )
    )
  }, [])
  return {
    applyBionic,
    applyDirection,
    applyFocusMode,
    applyFontFamily,
    applyFontSize,
    applyLineSpacing,
    applyPageMargin,
    applySpread,
    applyTextAlign,
    applyTheme,
    applyVerticalAlign,
    commitFontDraft,
    expandChapter,
    nudgeFontSize,
    toggleReadingRuler,
  }
}

export type NovelReaderCtx = PrefsCtx & ReturnType<typeof useNovelPrefs>
