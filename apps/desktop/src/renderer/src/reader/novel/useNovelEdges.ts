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

import type { InputListenersCtx } from './useNovelInputListeners'
import type { useNovelInputListeners } from './useNovelInputListeners'
export type EdgesCtx = InputListenersCtx & ReturnType<typeof useNovelInputListeners>

export function useNovelEdges(ctx: EdgesCtx) {
  const {
    autoContinuousRef,
    autoReadEnabledRef,
    book,
    chapterElsRef,
    chaptersRef,
    currentIndexRef,
    ensureNext,
    ensurePrev,
    flowRef,
    jumpingRef,
    locate,
    meta,
    pagedAnimatingRef,
    pendingTargetRef,
    persistNow,
    rafRef,
    scheduleSave,
    scrollRef,
    setCurrentIndex,
    trimWindow,
  } = ctx

  /* ---------------------------- 边缘判定（跨书连续） ---------------------------- */

  /**
   * 跨书连续的公共逻辑（切书 / 边界提示）由 hook 提供，
   * 漫画与小说共用同一份 —— 两边各写一份必然出现「漫画能跳、小说跳不动」。
   */
  const continuous = useContinuousReading(book.id, persistNow)
  const continuousRef = useRef(continuous)
  continuousRef.current = continuous

  /**
   * 边缘状态机。
   *
   * `armed*` 的作用和漫画一致：**避免「打开就跳」**。
   * 短于一屏的小说在打开时「已在末尾」，无条件起算 800ms 会让用户刚点开
   * 就被扔进下一本。只有先离开过这一侧（armed），再次进入才起算停留。
   */
  const edgeRef = useRef({
    armedEnd: false,
    armedStart: false,
    firedEnd: false,
    firedStart: false,
    timerEnd: null as number | null,
    timerStart: null as number | null
  })

  /**
   * 「到末尾」= 最后一章已加载 且 滚到底；「到开头」= 全书第一章且已到顶。
   *
   * ★ 与书内「上滑回插上一章」的判据**严格不重叠**（REQ-05.10）：
   *   - 回插（`ensurePrev`）：只在当前窗口首章 `index > 0` 时前插；
   *   - 跳上一本（本函数）：只在 `index === 0` 且已到顶时触发。
   * 两者读的是同一个 `chapters[0].result.index`，但条件相反，绝不会同时成立。
   *
   * 抽成独立函数是为了让**计时器到期时能复核当前度量** ——
   * 等待那 800ms 里用户可能已经滚开了，而那条 scroll 事件还没派发到。
   */
  const computeEdges = useCallback((): { atStart: boolean; atEnd: boolean } | null => {
    const scroller = scrollRef.current
    if (scroller === null) return null
    // 左右翻页：scrollTop 恒为 0，纵向度量会把每一页都判成「既在开头又在末尾」，
    // 800ms 后误切下一本。跨书哨兵只在上下滚动模式生效。
    if (flowRef.current === 'paged') return null
    /**
     * 程序化定位/跳章途中**不参与边缘判定**。
     *
     * 定位是「瞬移」而不是「滑动」，中途会经过大量中间位置 ——
     * 若把中间态喂给状态机，会把 armed 提前置真，
     * 于是「打开就跳」「跳完章就跳下一本」这类误触发会被引入。
     * scroll 事件路径本来就有这道闸门（`handleScroll` 里的 pendingTarget 判断），
     * 兜底轮询必须对齐同一口径。
     */
    if (pendingTargetRef.current !== null || jumpingRef.current) return null
    const loaded = chaptersRef.current
    if (loaded.length === 0) return null
    const total = meta?.chapters.length ?? 0
    if (total <= 0) return null

    const lastIndex = loaded[loaded.length - 1]?.result.index ?? -1
    const firstIndex = loaded[0]?.result.index ?? -1
    const distanceBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
    return {
      atEnd: lastIndex === total - 1 && distanceBottom <= 2,
      atStart: firstIndex === 0 && scroller.scrollTop <= 0
    }
  }, [meta])

  const evaluateEdges = useCallback(() => {
    const current = computeEdges()
    if (current === null) return
    const edge = edgeRef.current
    const { atEnd, atStart } = current

    if (!atEnd) {
      edge.armedEnd = true
      edge.firedEnd = false
      if (edge.timerEnd !== null) {
        window.clearTimeout(edge.timerEnd)
        edge.timerEnd = null
      }
    } else if (edge.armedEnd && !edge.firedEnd && edge.timerEnd === null) {
      edge.timerEnd = window.setTimeout(() => {
        edge.timerEnd = null
        /**
         * 复核：等待这 800ms 里用户可能**已经滚开了**，
         * 而那条 scroll 事件还没派发到（见 `EDGE_POLL_MS` 的注释）。
         * 所以计时器到期时按**当前**度量再判一次，不在边缘就不触发。
         */
        const latest = computeEdges()
        if (latest === null || !latest.atEnd) {
          edge.firedEnd = false
          return
        }
        edge.firedEnd = true
        // ★ 自动阅读开启期间不切下一本（自动滚动 ≠ 用户读完）
        if (!autoReadEnabledRef.current) continuousRef.current.handleReachEnd()
      }, DWELL_MS)
    }

    if (!atStart) {
      edge.armedStart = true
      edge.firedStart = false
      if (edge.timerStart !== null) {
        window.clearTimeout(edge.timerStart)
        edge.timerStart = null
      }
    } else if (edge.armedStart && !edge.firedStart && edge.timerStart === null) {
      edge.timerStart = window.setTimeout(() => {
        edge.timerStart = null
        // 复核：同上面 —— 等待期间可能已经滚开了
        const latest = computeEdges()
        if (latest === null || !latest.atStart) {
          edge.firedStart = false
          return
        }
        edge.firedStart = true
        // ★ 自动阅读开启期间不切上一本（自动滚动 ≠ 用户读完）
        if (!autoReadEnabledRef.current) continuousRef.current.handleReachStart()
      }, DWELL_MS)
    }
  }, [computeEdges])

  /**
   * 边缘判定的**兜底轮询**。
   *
   * 只靠 scroll 事件是不够的：scroll 事件会被主线程阻塞推迟
   * （图片解码 + 虚拟列表重排期间可能晚几百毫秒才派发），
   * 那段时间里「用户已经滚开了」还没被记录，800ms 计时器会白跑完 → 误切书。
   * 轮询负责把状态拉回来，scroll 事件负责「立刻响应」。
   */
  useEffect(() => {
    const timer = window.setInterval(() => {
      evaluateEdges()
    }, EDGE_POLL_MS)
    return () => window.clearInterval(timer)
  }, [evaluateEdges])

  // 卸载时清掉未到期的计时器
  useEffect(() => {
    const edge = edgeRef.current
    return () => {
      if (edge.timerEnd !== null) window.clearTimeout(edge.timerEnd)
      if (edge.timerStart !== null) window.clearTimeout(edge.timerStart)
      edge.timerEnd = null
      edge.timerStart = null
    }
  }, [])

  /* ---------------------------- 滚动事件 ---------------------------- */
  const handleScroll = useCallback(() => {
    if (rafRef.current !== null) return
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null
      const scroller = scrollRef.current
      if (scroller === null) return
      // 翻页动画自己每帧在写 transform
      if (pagedAnimatingRef.current) return
      // 左右翻页是「舞台平移」，不产生原生滚动；页号只由 flipPage 写
      if (flowRef.current === 'paged') return
      if (pendingTargetRef.current !== null) return
      if (chapterElsRef.current.size === 0) return

      // 1) 视口中心 → 当前章 + 章内比例
      const located = locate()
      if (located !== null) {
        if (located.index !== currentIndexRef.current) {
          currentIndexRef.current = located.index
          setCurrentIndex(located.index)
        }
      }

      /**
       * 自动连续滚动期间：只更新章号与进度，不做前插 / 裁窗 / 边缘判定。
       *
       * 这三件事每帧都在 scroll 回调里做，会和 rAF 的 scrollTop 推进抢主线程；
       * 更糟的是 `trimWindow()` 会改 `chapters` 并扣 `scrollTop`，在连续滚动中
       * 会形成一次可见的「顿一下」。边缘判定本来就被自动阅读屏蔽（不切书），
       * 前插只在用户手动向上滚时才有意义。
       */
      if (autoContinuousRef.current) {
        scheduleSave()
        return
      }

      // 2) 无极滚动：底部接下一章、顶部前插上一章
      const distanceBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
      if (distanceBottom < APPEND_THRESHOLD_PX) void ensureNext()
      if (scroller.scrollTop < PREPEND_THRESHOLD_PX) void ensurePrev()
      trimWindow()

      // 2.5) 边缘判定（跨书连续）：到末尾 / 到开头
      evaluateEdges()

      // 3) 防抖回写阅读进度
      scheduleSave()
    })
  }, [ensureNext, ensurePrev, evaluateEdges, locate, scheduleSave, trimWindow])
  return {
    computeEdges,
    continuous,
    continuousRef,
    edgeRef,
    evaluateEdges,
    handleScroll,
  }
}
