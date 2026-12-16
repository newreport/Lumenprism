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

import type { ChromeCtx } from './useNovelChrome'
import type { useNovelChrome } from './useNovelChrome'
export type PagedCoreCtx = ChromeCtx & ReturnType<typeof useNovelChrome>

export function useNovelPagedCore(ctx: PagedCoreCtx) {
  const {
    novelDirection,
    pagedPage,
    pagedPages,
  } = ctx
  /**
   * 翻页模式的「翻一页」实现。定义在 jumpToChapter 之后（它要跳章），
   * 而自动阅读的 advance 在更前面；用 ref 打破声明顺序，避免把两段逻辑绞在一起。
   */
  const pagedFlipRef = useRef<(direction: 1 | -1) => AutoReadAdvanceResult>(() => ({
    ok: false,
    reason: 'end'
  }))
  const pagedPageRef = useRef(0)
  const pagedPagesRef = useRef(1)
  const pagedRtlRef = useRef(false)
  pagedRtlRef.current = novelDirection === 'rtl'
  /** 当前排版方向：舞台横移的符号与页界算法都按它分支（见 pagedXOf） */
  const pagedDirRef = useRef<NovelDirection>(novelDirection)
  pagedDirRef.current = novelDirection
  /**
   * 竖排每一页的实测起点（translate3d 的 x，px，恒为正 = 舞台右移）。
   * `null` = 横排：页界等距，用「页号 × 步长」即可。
   */
  const pagedOffsetsRef = useRef<number[] | null>(null)
  /**
   * 切换「从左向右读 / 从右向左读」时，物理列序会整体镜像。
   * 用这个 ref 把「切换前的逻辑页」护住，等布局测量完再落位。
   */
  const pagedPreserveRef = useRef<number | null>(null)
  pagedPageRef.current = pagedPage
  pagedPagesRef.current = pagedPages
  /** 返回上一章时落到最后一页（而不是开头） */
  const pagedLandLastRef = useRef(false)
  /** 打开 / 切章时要恢复的章内比例（0–1），翻页模式下换算成页号 */
  const pagedRestoreRatioRef = useRef<number | null>(null)
  /** 刚跳完章：自动阅读放过一拍，避免把新章第 1 页直接翻过去 */
  const pagedHoldRef = useRef(false)
  /** 左右翻页动画正在跑 */
  const pagedAnimatingRef = useRef(false)
  const pagedAnimRafRef = useRef<number | null>(null)
  /** 滑动翻页的 Web Animation（合成器线程跑，窗口被遮挡也不会停在半程） */
  const pagedWebAnimRef = useRef<Animation | null>(null)
  /** 平移舞台（真正承载多列正文的那一层） */
  const pagedStageRef = useRef<HTMLDivElement | null>(null)
  /** 多列正文容器：列宽、列数、页数都从它量出来 */
  const pagedContentRef = useRef<HTMLDivElement | null>(null)
  /** 一页的物理步长（= 视口宽，px） */
  const pagedStepRef = useRef(0)
  /** 当前落地的物理列号（rtl 下与逻辑页相反） */
  const pagedPhysicalRef = useRef(0)
  /** 上一次测量结果：用来判断「换字号 / 改窗口宽」后是否需要按比例保位 */
  const pagedMetricsRef = useRef({ step: 0, pages: 1 })

  /**
   * 第 `physical` 页的舞台横移像素（唯一真值来源）。
   *
   * 横排：左移 页号 × 步长；竖排：右移到实测的页起点（页界按段落对齐、不等距）。
   * 所有写 / 补间 `translate3d` 的地方都必须经过这里，散落的字面量迟早漏改一处。
   */
  const pagedXOf = useCallback((physical: number): number => {
    const offsets = pagedOffsetsRef.current
    if (offsets !== null) return offsets[physical] ?? 0
    return -Math.max(0, physical) * Math.max(1, pagedStepRef.current)
  }, [])

  const stopPagedAnimation = useCallback((): void => {
    if (pagedAnimRafRef.current !== null) {
      window.cancelAnimationFrame(pagedAnimRafRef.current)
      pagedAnimRafRef.current = null
    }
    if (pagedWebAnimRef.current !== null) {
      pagedWebAnimRef.current.cancel()
      pagedWebAnimRef.current = null
    }
    pagedAnimatingRef.current = false
    // 动画被打断时把舞台拉回「已落地的那一页」，否则下一次翻页会从中间位置起跳
    const stage = pagedStageRef.current
    if (stage !== null && (pagedStepRef.current > 0 || pagedOffsetsRef.current !== null)) {
      stage.style.transform = `translate3d(${pagedXOf(pagedPhysicalRef.current)}px, 0, 0)`
    }
  }, [pagedXOf])

  useEffect(() => stopPagedAnimation, [stopPagedAnimation])
  return {
    pagedAnimRafRef,
    pagedAnimatingRef,
    pagedContentRef,
    pagedDirRef,
    pagedFlipRef,
    pagedHoldRef,
    pagedLandLastRef,
    pagedMetricsRef,
    pagedOffsetsRef,
    pagedPageRef,
    pagedPagesRef,
    pagedPhysicalRef,
    pagedPreserveRef,
    pagedRestoreRatioRef,
    pagedRtlRef,
    pagedStageRef,
    pagedStepRef,
    pagedWebAnimRef,
    pagedXOf,
    stopPagedAnimation,
  }
}
