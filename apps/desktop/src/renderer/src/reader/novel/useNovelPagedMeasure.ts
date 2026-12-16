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

import type { PagedDragCtx } from './useNovelPagedDrag'
import type { useNovelPagedDrag } from './useNovelPagedDrag'
export type PagedMeasureCtx = PagedDragCtx & ReturnType<typeof useNovelPagedDrag>

export function useNovelPagedMeasure(ctx: PagedMeasureCtx) {
  const {
    chapters,
    currentIndexRef,
    flow,
    flowRef,
    fontSize,
    layout,
    locate,
    novelDirection,
    pagedContentRef,
    pagedDirRef,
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
    pagedWidth,
    pagedXOf,
    pendingScrollRestoreRef,
    pendingTargetRef,
    scrollRef,
    setFlow,
    setPagedPage,
    setPagedPages,
    setPagedWidth,
    textAlign,
    verticalAlign,
  } = ctx
  const applyFlow = useCallback(
    (next: NovelFlow) => {
      // 竖排只有翻页一种内核：偏好原样保留，切回横排后自动恢复
      if (isVerticalWriting(pagedDirRef.current)) return
      if (flowRef.current === next) return
      /*
       * 两种内核的坐标系完全不通用，但**不需要重新取章**：
       *  - 滚动 → 翻页：记下当前章内比例，`measurePagedLayout` 会按比例落页；
       *  - 翻页 → 滚动：记下当前页中心比例，等滚动容器挂载后按同一比例落位。
       *
       * 旧实现两条路都调 `jumpToChapter`，会替换整章 DOM 并复位滚动；
       * 翻页页号与异步章节返回交错时，滚动容器会停在旧坐标系的大 scrollTop，
       * 正文被推到视口外 —— 用户看到的就是「切回上下滚动卡空白页」。
       */
      const wasPaged = flowRef.current === 'paged'
      if (next === 'paged') {
        const located = locate()
        if (located !== null && located.index === currentIndexRef.current) {
          pagedRestoreRatioRef.current = clamp01(located.ratio)
        } else {
          pagedRestoreRatioRef.current = 0
        }
        pagedPageRef.current = 0
        setPagedPage(0)
        pagedLandLastRef.current = false
        pendingScrollRestoreRef.current = null
      } else if (wasPaged) {
        const pages = Math.max(1, pagedPagesRef.current)
        pendingScrollRestoreRef.current = {
          index: currentIndexRef.current,
          ratio: clamp01((pagedPageRef.current + 0.5) / pages)
        }
        /*
         * 翻页时若正有一次跳章在飞，它回来的章节会顶掉当前 DOM。先立一个
         * 同目标的 pending，让 `jumpToChapter` 的 `.then` 正常落地；滚动
         * 恢复 effect 会等 DOM 就位后再按 ratio 落位。
         */
        if (pendingTargetRef.current !== null) {
          pendingScrollRestoreRef.current = {
            index: pendingTargetRef.current.index,
            ratio: pendingTargetRef.current.ratio
          }
        }
      }
      setFlow(next)
      saveNovelFlow(next)
    },
    [locate]
  )

  /* ---------------------------- 翻页布局测量 ---------------------------- */
  /**
   * 量一次分栏几何，并决定落到哪一页。
   *
   * 横排：页数 = ceil(列内容宽 / 视口宽)。多列容器的 `scrollWidth` 只覆盖到
   * 最后一列文字的右缘，不含右侧页边 —— 所以用 `ceil` 而不是四舍五入，
   * 保证最后一列（哪怕只写了两行）也算一页；同时不做 `scrollWidth - step`
   * 的减法，避免把正常页数减掉一页。
   *
   * 竖排：页界按段落对齐（`verticalPageOffsets`），页数 = 实测页界数，
   * 每页的舞台横移单独记在 `pagedOffsetsRef` 里（不等距）。
   */
  const measurePagedLayout = useCallback((): void => {
    const scroller = scrollRef.current
    const stage = pagedStageRef.current
    const content = pagedContentRef.current
    if (scroller === null || stage === null || content === null) return
    const width = Math.round(scroller.getBoundingClientRect().width)
    if (width <= 1) return
    setPagedWidth((prev) => (Math.abs(prev - width) < 1 ? prev : width))
    const step = Math.max(1, width)
    pagedStepRef.current = step
    const rtl = pagedRtlRef.current
    let pages: number
    if (isVerticalWriting(pagedDirRef.current)) {
      // 页界直接用「块右缘 → 行流容器右缘」的距离：舞台右移同样的像素，块右缘正好落到
      // 行流容器右缘（= 页面右边距内沿）。这里**不再加页边**——块位置本来就是在扣掉
      // 页边之后的行流容器里量的，再加一次会让整页右移、末列挤进右边距。
      pagedOffsetsRef.current = verticalPageOffsets(
        measureVerticalFlowItems(content),
        content.getBoundingClientRect().width
      )
      pages = Math.max(1, pagedOffsetsRef.current.length)
    } else {
      pagedOffsetsRef.current = null
      const extent = Math.max(step, content.scrollWidth)
      pages = Math.max(1, Math.ceil(extent / step))
    }
    const physicalOf = (value: number): number => (rtl ? pages - 1 - value : value)
    const prev = pagedMetricsRef.current
    pagedPagesRef.current = pages
    setPagedPages(pages)

    let target: number
    if (pagedPreserveRef.current !== null) {
      // 方向切换：沿用切换前的逻辑页，只换物理列
      target = Math.min(pages - 1, Math.max(0, pagedPreserveRef.current))
      pagedPreserveRef.current = null
    } else if (pagedRestoreRatioRef.current !== null) {
      const ratio = pagedRestoreRatioRef.current
      pagedRestoreRatioRef.current = null
      target = Math.min(pages - 1, Math.max(0, Math.round(ratio * (pages - 1))))
    } else if (pagedLandLastRef.current) {
      pagedLandLastRef.current = false
      target = pages - 1
    } else if (prev.pages > 1 && pages !== prev.pages) {
      /*
       * 页数变了（换字号 / 拖窗口 / webfont 晚到）：按「当前页中心」在
       * 章内的比例保位。只守页码会把读者推到相邻几段之外 —— 页数从
       * 8 变 24 时，第 3 页和第 3 页不是同一段文字。
       */
      const center = (Math.min(pagedPageRef.current, prev.pages - 1) + 0.5) / prev.pages
      target = Math.min(pages - 1, Math.max(0, Math.floor(center * pages)))
    } else {
      target = Math.min(pages - 1, Math.max(0, pagedPageRef.current))
    }

    const physical = physicalOf(target)
    if (prev.step !== step || physical !== pagedPhysicalRef.current) {
      stage.style.transform = `translate3d(${pagedXOf(physical)}px, 0, 0)`
    }
    pagedPhysicalRef.current = physical
    pagedPageRef.current = target
    setPagedPage(target)
    pagedMetricsRef.current = { step, pages }
  }, [pagedXOf])

  useLayoutEffect(() => {
    if (flow !== 'paged') return
    const scroller = scrollRef.current
    if (scroller === null) return
    let frame = 0
    const measureLater = (): void => {
      if (frame !== 0) cancelAnimationFrame(frame)
      // 两帧后再量：第一帧列布局还没结算完，scrollWidth 会是 0 或单页宽
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          measurePagedLayout()
        })
      })
    }
    measureLater()
    const observer = new ResizeObserver(() => {
      measureLater()
    })
    observer.observe(scroller)
    // 字体是异步的：webfont 落地后列数会变，但容器盒子尺寸不变，
    // ResizeObserver 收不到信号，所以补一次延时测量 + fonts.ready
    const timer = window.setTimeout(measurePagedLayout, 300)
    void document.fonts?.ready.then(() => {
      measurePagedLayout()
    })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.clearTimeout(timer)
    }
  }, [
    flow,
    chapters,
    fontSize,
    novelDirection,
    pagedWidth,
    textAlign,
    verticalAlign,
    layout.fontFamily,
    layout.lineSpacing,
    layout.pageMargin,
    layout.spread,
    layout.bionic,
    measurePagedLayout
  ])
  return {
    applyFlow,
    measurePagedLayout,
  }
}
