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

import type { SelectionCtx } from './useNovelSelection'
import type { useNovelSelection } from './useNovelSelection'
export type KeyboardCtx = SelectionCtx & ReturnType<typeof useNovelSelection>

export function useNovelKeyboard(ctx: KeyboardCtx) {
  const {
    autoRead,
    bumpChrome,
    chromeVisible,
    currentIndexRef,
    exit,
    flipPage,
    flipVisual,
    flowRef,
    jumpToChapter,
    leftOpen,
    leftTab,
    rightOpen,
    rightTab,
    setChromeVisible,
    setLeftOpen,
    setLeftTab,
    setRightOpen,
    setRightTab,
    setTtsMenu,
    ttsMenu,
  } = ctx

  /* ---------------------------- 键盘 ---------------------------- */
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return
      }
      if (event.key === 'Escape') {
        if (document.fullscreenElement !== null) {
          event.preventDefault()
          void document.exitFullscreen().catch(() => undefined)
          return
        }
        if (ttsMenu !== null) {
          setTtsMenu(null)
          return
        }
        if (rightOpen) {
          setRightOpen(false)
          return
        }
        if (leftOpen) {
          setLeftOpen(false)
          return
        }
        // 逐层退出（规格 4.11.1）：工具态 → 沉浸态 → 书架
        if (chromeVisible) {
          event.preventDefault()
          setChromeVisible(false)
          return
        }
        event.preventDefault()
        exit()
        return
      }
      // 规格 7.7：T 左面板目录、A 右面板显示；再按一次收起
      if ((event.key === 't' || event.key === 'T') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        setRightOpen(false)
        setLeftTab('toc')
        setLeftOpen((value) => (leftTab === 'toc' ? !value : true))
        return
      }
      if ((event.key === 'a' || event.key === 'A') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        setLeftOpen(false)
        setRightTab('display')
        setRightOpen((value) => (rightTab === 'display' ? !value : true))
        return
      }
      bumpChrome()
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        // 手动操作 ⇒ 自动阅读立即暂停（且不自动恢复）
        autoRead.notifyUserAction()
        if (flowRef.current === 'paged') flipVisual(-1)
        else jumpToChapter(currentIndexRef.current - 1)
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        autoRead.notifyUserAction()
        if (flowRef.current === 'paged') flipVisual(1)
        else jumpToChapter(currentIndexRef.current + 1)
        return
      }
      if (flowRef.current === 'paged' && (event.key === ' ' || event.key === 'Spacebar')) {
        // Space 下一页；Shift + Space 上一页（与 HomuraReader / 常见阅读器一致）
        event.preventDefault()
        autoRead.notifyUserAction()
        flipPage(event.shiftKey ? -1 : 1)
        return
      }
      if (flowRef.current === 'paged' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault()
        autoRead.notifyUserAction()
        flipVisual(event.key === 'ArrowUp' ? -1 : 1)
        return
      }
      if (event.key === 'f' || event.key === 'F') {
        event.preventDefault()
        if (document.fullscreenElement !== null) {
          void document.exitFullscreen().catch(() => undefined)
        } else {
          void document.documentElement.requestFullscreen().catch(() => undefined)
        }
        return
      }
      // PageUp / PageDown 保留浏览器原生滚动
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    autoRead.notifyUserAction,
    bumpChrome,
    exit,
    flipPage,
    flipVisual,
    jumpToChapter,
    rightOpen,
    leftOpen,
    leftTab,
    rightTab,
    ttsMenu,
    chromeVisible
  ])
  return {

  }
}
