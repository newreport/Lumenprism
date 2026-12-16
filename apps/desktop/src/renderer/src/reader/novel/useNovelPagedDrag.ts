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

import type { JumpAndRestoreCtx } from './useNovelJumpAndRestore'
import type { useNovelJumpAndRestore } from './useNovelJumpAndRestore'
export type PagedDragCtx = JumpAndRestoreCtx & ReturnType<typeof useNovelJumpAndRestore>

export function useNovelPagedDrag(ctx: PagedDragCtx) {
  const {
    autoRead,
    bumpChrome,
    chromeTimerRef,
    currentIndexRef,
    flow,
    flowRef,
    focusTargetRef,
    jumpToChapter,
    layout,
    novelDirection,
    novelPageTurn,
    pagedAnimatingRef,
    pagedFlipRef,
    pagedHoldRef,
    pagedLandLastRef,
    pagedPageRef,
    pagedPagesRef,
    pagedPhysicalRef,
    pagedRtlRef,
    pagedStageRef,
    pagedStepRef,
    pagedWebAnimRef,
    pagedXOf,
    readerRootRef,
    rulerElRef,
    rulerEnabled,
    rulerPointerYRef,
    rulerRafRef,
    rulerRectRef,
    scrollRef,
    setChromeVisible,
    setFocusTarget,
    setLeftOpen,
    setPagedPage,
    setRightOpen,
    stopPagedAnimation,
    totalChapters,
  } = ctx

  /* ---------------------------- 左右翻页（2026-11-22 / 几何修正 2026-11-29） ---------------------------- */
  /**
   * 翻一页。
   *
   * 为什么不再用 `scrollLeft ± clientWidth`：横向滚动容器的可滚区间由
   * `scrollWidth` 决定，而多列布局的 `scrollWidth` 只到「最后一列文字」为止，
   * 不含右侧 24px 页边 —— 最后一页永远滚不到列首，末页会整页右移；
   * 同时 `clientWidth` 与真实列步长之间只要差 1px，误差就会逐页累加。
   *
   * 现在用「舞台平移」：正文列宽固定为视口宽 − 48、列间距 48、左右各
   * 24 页边，列步长严格等于视口宽。第 p 页就是把舞台左移 p × 视口宽，
   * 不经过浏览器滚动夹紧，因此每一页（含末页、含 rtl 镜像）都从同一个
   * x = 24 起排。翻页动画也改成对 transform 补间，仍然走合成器。
   */
  const flipPage = useCallback(
    (direction: 1 | -1): AutoReadAdvanceResult => {
      const scroller = scrollRef.current
      const stage = pagedStageRef.current
      if (scroller === null || stage === null) return { ok: false, reason: 'end' }
      const step = Math.max(
        1,
        pagedStepRef.current > 0
          ? pagedStepRef.current
          : Math.round(scroller.getBoundingClientRect().width)
      )
      const pages = Math.max(1, pagedPagesRef.current)
      const rtl = pagedRtlRef.current
      const logical = Math.min(Math.max(0, pages - 1), Math.max(0, pagedPageRef.current))
      /** 逻辑页 → 物理列：rtl 时第一屏在最右列（pages-1），向前翻是往左走 */
      const physicalOf = (value: number): number => (rtl ? pages - 1 - value : value)

      const commitPhysical = (physical: number): void => {
        stage.style.transform = `translate3d(${pagedXOf(physical)}px, 0, 0)`
        pagedPhysicalRef.current = physical
      }

      /**
       * 真正落地到某一页：四档动画都收敛到这里。
       *
       * `none` 直接写 transform；`slide` 按物理列差值做 rAF 补间；
       * `fade` 瞬时切页，再叠 180ms 透明度过渡；`simulate` 旧页快照卷走。
       */
      const landOnPage = (targetLogical: number): void => {
        const targetPage = physicalOf(targetLogical)
        const from = pagedPhysicalRef.current
        const delta = targetPage - from
        stopPagedAnimation()
        setPagedPage(targetLogical)
        pagedPageRef.current = targetLogical

        if (novelPageTurn === 'slide' || novelPageTurn === 'simulate') {
          const duration = novelPageTurn === 'simulate' ? NOVEL_SIMULATE_MS : NOVEL_SLIDE_MS
          if (delta === 0) {
            commitPhysical(targetPage)
            return
          }
          if (novelPageTurn === 'simulate') {
            // 与漫画同口径：旧页克隆层卷走，舞台瞬时落到目标页
            pagedAnimatingRef.current = true
            // 物理位移：横排下一页内容向左走（>0）；竖排行流向左延伸，翻到下一页是内容向右走（<0）
            const travel = pagedXOf(targetPage) - pagedXOf(from)
            playSimulatedTurn(
              scroller,
              -travel,
              duration,
              () => {
                commitPhysical(targetPage)
                pagedAnimatingRef.current = false
              },
              { x: -pagedXOf(from) }
            )
            return
          }
          /*
           * 滑动用 Web Animations，而不是 rAF 写 transform：
           * 合成器线程的动画在窗口被遮挡 / 最小化时仍会跑完，
           * rAF 会被节流停在半程 —— 后台切页再回来看就是「停在两页之间」。
           * 先写最终内联位置，动画只作覆盖层，结束即自动露出终点。
           */
          if (typeof stage.animate !== 'function') {
            commitPhysical(targetPage)
            return
          }
          pagedAnimatingRef.current = true
          commitPhysical(targetPage)
          const anim = stage.animate(
            [
              { transform: `translate3d(${pagedXOf(from)}px, 0, 0)` },
              { transform: `translate3d(${pagedXOf(targetPage)}px, 0, 0)` }
            ],
            { duration, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }
          )
          pagedWebAnimRef.current = anim
          anim.onfinish = () => {
            if (pagedWebAnimRef.current === anim) pagedWebAnimRef.current = null
            pagedAnimatingRef.current = false
          }
          return
        }

        commitPhysical(targetPage)
        if (novelPageTurn === 'fade' && typeof scroller.animate === 'function') {
          scroller.animate([{ opacity: 0.35 }, { opacity: 1 }], {
            duration: NOVEL_FADE_MS,
            easing: 'cubic-bezier(0.32, 0.72, 0, 1)'
          })
        }
      }

      if (direction > 0) {
        if (logical < pages - 1) {
          landOnPage(logical + 1)
          return { ok: true }
        }
        if (currentIndexRef.current < totalChapters - 1) {
          pagedHoldRef.current = true
          jumpToChapter(currentIndexRef.current + 1)
          return { ok: true }
        }
        return { ok: false, reason: 'end' }
      }
      if (logical > 0) {
        landOnPage(logical - 1)
        return { ok: true }
      }
      if (currentIndexRef.current > 0) {
        pagedLandLastRef.current = true
        jumpToChapter(currentIndexRef.current - 1)
        return { ok: true }
      }
      return { ok: false, reason: 'end' }
    },
    [jumpToChapter, novelPageTurn, pagedXOf, stopPagedAnimation, totalChapters]
  )

  /** 自动阅读的 advance 在 `flipPage` 之前定义，用 ref 桥接最新实现 */
  pagedFlipRef.current = flipPage

  /**
   * 视觉方向（-1 屏幕左 / +1 屏幕右）→ 逻辑翻页。
   * rtl 与竖排的下一页在左边，左右互换；拖拽不经过这里（手指向左永远是露出下一页）。
   */
  const flipVisual = useCallback(
    (visual: -1 | 1): AutoReadAdvanceResult => {
      const mirrored = pagedMirrorX(novelDirection)
      return flipPage((mirrored ? -visual : visual) as 1 | -1)
    },
    [flipPage, novelDirection]
  )

  /* ---------------------------- 点击区域 / 横向拖拽 ---------------------------- */
  /**
   * 鼠标与触屏共用一套手势（对标 HomuraReader）：
   *  - 左侧 30% = 上一页（rtl 反转），右侧 30% = 下一页，中间 40% = 唤出 / 收起工具栏；
   *  - 横向拖拽跟手：舞台实时跟随手指，松手超过 18% 视口宽才翻页，否则回弹；
   *  - 拖动超过 8px 或按住超过 300ms 不再算点击，避免「想滑动却误触翻页」。
   */
  const pagedDragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    startedAt: number
    basePhysical: number
    dragging: boolean
  } | null>(null)
  const suppressTapRef = useRef(false)

  /**
   * 触控档边缘侧滑开面板（与漫画 / PDF 同一套阈值与方向锁定）。
   * 小说横向翻页已有跟手拖拽与短点判定，这里不接管横滑 / 单击 / 双击：
   * 小说没有画布缩放，双击捏合不适用（字号在设置面板里调）。
   */
  const novelTouch = useTouchGestures({
    horizontal: flow === 'paged',
    doubleTap: false,
    edgeSwipe: true,
    onEdgeSwipeLeft: () => {
      setRightOpen(false)
      setLeftOpen(true)
      setChromeVisible(true)
    },
    onEdgeSwipeRight: () => {
      setLeftOpen(false)
      setRightOpen(true)
      setChromeVisible(true)
    }
  })

  const pagedStepPx = useCallback((): number => {
    const scroller = scrollRef.current
    if (scroller !== null) {
      const width = Math.round(scroller.getBoundingClientRect().width)
      if (width > 1) return width
    }
    return Math.max(1, pagedStepRef.current)
  }, [])

  const handlePagedPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (flowRef.current !== 'paged' || event.button !== 0) return
      const target = event.target
      if (
        target instanceof Element &&
        target.closest('button, a, input, textarea, select, [data-no-page-swipe]') !== null
      ) {
        return
      }
      const stage = pagedStageRef.current
      if (stage === null) return
      pagedDragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startedAt: performance.now(),
        basePhysical: pagedPhysicalRef.current,
        dragging: false
      }
    },
    []
  )

  const handlePagedPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = pagedDragRef.current
      const stage = pagedStageRef.current
      if (drag === null || stage === null || drag.pointerId !== event.pointerId) return
      const dx = event.clientX - drag.startX
      const dy = event.clientY - drag.startY
      if (!drag.dragging) {
        if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy)) return
        drag.dragging = true
        stopPagedAnimation()
        stage.style.willChange = 'transform'
      }
      if (!drag.dragging) return
      event.preventDefault()
      stage.style.transform = `translate3d(${pagedXOf(drag.basePhysical) + dx}px, 0, 0)`
    },
    [pagedXOf, stopPagedAnimation]
  )

  /**
   * 聚焦目标去重：同一个 {chapter, block} 不再排一次 setState，
   * 避免鼠标在同一段内移动时整棵树重渲染。
   */
  const applyFocusTarget = useCallback(
    (next: { chapter: number; block: number } | null): void => {
      const previous = focusTargetRef.current
      if (previous === null) {
        if (next === null) return
      } else if (
        next !== null &&
        previous.chapter === next.chapter &&
        previous.block === next.block
      ) {
        return
      }
      focusTargetRef.current = next
      setFocusTarget(next)
    },
    []
  )

  /** B8：标尺跟随鼠标。翻页拖拽逻辑先走，标尺只读事件，不 preventDefault。 */
  const handleReaderPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      handlePagedPointerMove(event)

      if (!layout.focusMode) {
        applyFocusTarget(null)
      } else {
        const target = event.target
        if (target instanceof Element) {
          const blockEl = target.closest<HTMLElement>('[data-novel-block]')
          if (blockEl !== null) {
            const block = Number(blockEl.dataset.novelBlock)
            const chapterEl = blockEl.closest<HTMLElement>('[data-novel-chapter]')
            const chapter = Number(chapterEl?.dataset.novelChapter ?? currentIndexRef.current)
            if (Number.isFinite(block) && Number.isFinite(chapter)) {
              applyFocusTarget({ chapter, block })
            }
          }
        }
      }

      if (!rulerEnabled) return
      // 标尺位置直写 DOM：同一帧内的多次 pointermove 只落一次 style.top。
      rulerPointerYRef.current = event.clientY
      if (rulerRafRef.current !== null) return
      rulerRafRef.current = window.requestAnimationFrame(() => {
        rulerRafRef.current = null
        const element = rulerElRef.current
        const pointerY = rulerPointerYRef.current
        if (element === null || pointerY === null) return
        let rect = rulerRectRef.current
        if (rect === null) {
          const root = readerRootRef.current
          if (root === null) return
          const measured = root.getBoundingClientRect()
          rect = { top: measured.top, height: measured.height }
          rulerRectRef.current = rect
        }
        element.style.top = `${rulerTopForPointer(pointerY - rect.top, rect.height)}px`
      })
    },
    [applyFocusTarget, handlePagedPointerMove, layout.focusMode, rulerEnabled]
  )

  /** 把舞台从拖拽偏移弹回已落地页（取消翻页时用） */
  const springPagedStageBack = useCallback(
    (basePhysical: number) => {
      const stage = pagedStageRef.current
      if (stage === null) return
      const step = pagedStepPx()
      const target = `translate3d(${pagedXOf(basePhysical)}px, 0, 0)`
      if (typeof stage.animate !== 'function') {
        stage.style.transform = target
        return
      }
      const anim = stage.animate(
        [{ transform: stage.style.transform || target }, { transform: target }],
        { duration: 180, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }
      )
      anim.onfinish = () => {
        stage.style.transform = target
      }
    },
    [pagedXOf]
  )

  const handlePagedPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      // 边缘侧滑已开面板：这次抬手不再触发跟手翻页 / 短点分区；
      // 若跟手位移已把舞台拖偏，先回弹，避免停在半页。
      if (novelTouch.consumeEdgeSwipe()) {
        const edgeDrag = pagedDragRef.current
        pagedDragRef.current = null
        if (edgeDrag?.dragging === true) {
          const edgeStage = pagedStageRef.current
          if (edgeStage !== null) edgeStage.style.willChange = ''
          springPagedStageBack(edgeDrag.basePhysical)
        }
        suppressTapRef.current = true
        window.setTimeout(() => {
          suppressTapRef.current = false
        }, 0)
        return
      }
      const drag = pagedDragRef.current
      if (drag === null || drag.pointerId !== event.pointerId) return
      pagedDragRef.current = null
      const stage = pagedStageRef.current
      const elapsed = performance.now() - drag.startedAt
      const dx = event.clientX - drag.startX
      const dy = event.clientY - drag.startY
      const moved = Math.hypot(dx, dy)

      if (drag.dragging) {
        const step = pagedStepPx()
        const threshold = Math.max(48, step * 0.18)
        suppressTapRef.current = true
        window.setTimeout(() => {
          suppressTapRef.current = false
        }, 0)
        if (stage !== null) stage.style.willChange = ''
        if (dx <= -threshold) {
          if (stage !== null) stage.style.transform = `translate3d(${pagedXOf(drag.basePhysical)}px, 0, 0)`
          autoRead.notifyUserAction()
          // 手指向左拖 = 露出左边的下一页，横排 / rtl / 竖排一致，逻辑页一律 +1
          flipPage(1)
        } else if (dx >= threshold) {
          if (stage !== null) stage.style.transform = `translate3d(${pagedXOf(drag.basePhysical)}px, 0, 0)`
          autoRead.notifyUserAction()
          flipPage(-1)
        } else {
          springPagedStageBack(drag.basePhysical)
        }
        return
      }

      // 短点：按点击区域翻页 / 收放工具栏
      if (moved > 8 || elapsed > 300) return
      const scroller = scrollRef.current
      if (scroller === null) return
      const rect = scroller.getBoundingClientRect()
      const ratio = (event.clientX - rect.left) / Math.max(1, rect.width)
      suppressTapRef.current = true
      window.setTimeout(() => {
        suppressTapRef.current = false
      }, 0)
      if (ratio < 0.3) {
        autoRead.notifyUserAction()
        flipVisual(-1)
        return
      }
      if (ratio > 0.7) {
        autoRead.notifyUserAction()
        flipVisual(1)
        return
      }
      setChromeVisible((visible) => {
        if (visible) {
          if (chromeTimerRef.current !== null) {
            window.clearTimeout(chromeTimerRef.current)
            chromeTimerRef.current = null
          }
          return false
        }
        bumpChrome()
        return true
      })
    },
    [autoRead, bumpChrome, flipVisual, springPagedStageBack, novelTouch.consumeEdgeSwipe]
  )

  const handlePagedPointerCancel = useCallback(() => {
    const drag = pagedDragRef.current
    pagedDragRef.current = null
    if (drag?.dragging === true) springPagedStageBack(drag.basePhysical)
  }, [springPagedStageBack])
  return {
    applyFocusTarget,
    flipPage,
    flipVisual,
    handlePagedPointerCancel,
    handlePagedPointerDown,
    handlePagedPointerMove,
    handlePagedPointerUp,
    handleReaderPointerMove,
    novelTouch,
    pagedDragRef,
    pagedStepPx,
    springPagedStageBack,
    suppressTapRef,
  }
}
