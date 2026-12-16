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

import type { AutoReadCtx } from './useNovelAutoRead'
import type { useNovelAutoRead } from './useNovelAutoRead'
export type InputListenersCtx = AutoReadCtx & ReturnType<typeof useNovelAutoRead>

export function useNovelInputListeners(ctx: InputListenersCtx) {
  const {
    autoRead,
    flowRef,
    pagedFlipRef,
    scrollRef,
  } = ctx

  /**
   * 「用户手动操作 ⇒ 立即暂停且不自动恢复」。
   *
   * ★ 绝不用 `scroll` 判定：程序化滚动（自动阅读自己滚的）也会触发 scroll，
   * 用它会让自动阅读自己把自己停掉。
   * 鼠标只认 click：移动 / 悬停 / 未完成的按下都不暂停自动阅读。
   */
  useEffect(() => {
    const node = scrollRef.current
    if (node === null) return
    function onUserIntent(): void {
      autoRead.notifyUserAction()
    }
    node.addEventListener('wheel', onUserIntent, { passive: true })
    node.addEventListener('touchstart', onUserIntent, { passive: true })
    node.addEventListener('click', onUserIntent)
    return () => {
      node.removeEventListener('wheel', onUserIntent)
      node.removeEventListener('touchstart', onUserIntent)
      node.removeEventListener('click', onUserIntent)
    }
  }, [autoRead.notifyUserAction])

  /**
   * 左右翻页下，竖向滚轮 = 上一页 / 下一页；触控板横向滑动也走同一条路。
   *
   * 舞台平移后容器不再有原生横向滚动（否则滚动条和被夹紧的
   * `scrollLeft` 会把对齐重新弄坏），所以 deltaX 也必须在这里接管。
   * 400ms 锁定避免一次惯性滚动连翻好几页。自动阅读的「用户操作即停」
   * 由上面的 passive 监听负责，这里只管翻页。
   */
  const pagedWheelLockRef = useRef(0)
  useEffect(() => {
    const node = scrollRef.current
    if (node === null) return
    function onPagedWheel(event: WheelEvent): void {
      if (flowRef.current !== 'paged') return
      if (event.ctrlKey) return
      const deltaX = event.deltaX
      const deltaY = event.deltaY
      // 横向手势优先；没有横向位移才看竖向滚轮
      const primary = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY
      if (primary === 0) return
      event.preventDefault()
      const now = performance.now()
      if (now - pagedWheelLockRef.current < 400) return
      pagedWheelLockRef.current = now
      pagedFlipRef.current(primary > 0 ? 1 : -1)
    }
    node.addEventListener('wheel', onPagedWheel, { passive: false })
    return () => node.removeEventListener('wheel', onPagedWheel)
  }, [])

  /** 窗口失焦 ⇒ 暂停（后台标签页的定时器会被节流） */
  useEffect(() => {
    function onBlur(): void {
      autoRead.notifyUserAction()
    }
    window.addEventListener('blur', onBlur)
    return () => window.removeEventListener('blur', onBlur)
  }, [autoRead.notifyUserAction])
  return {
    pagedWheelLockRef,
  }
}
