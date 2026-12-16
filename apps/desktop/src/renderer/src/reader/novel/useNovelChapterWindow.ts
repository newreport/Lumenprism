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

import type { PagedCoreCtx } from './useNovelPagedCore'
import type { useNovelPagedCore } from './useNovelPagedCore'
export type ChapterWindowCtx = PagedCoreCtx & ReturnType<typeof useNovelPagedCore>

export function useNovelChapterWindow(ctx: ChapterWindowCtx) {
  const {
    book,
    chapters,
    currentIndex,
    flowRef,
    meta,
    openAttempt,
    pagedPageRef,
    pagedPagesRef,
    pagedRestoreRatioRef,
    pendingAnnotationRef,
    pendingSearchRef,
    preferLast,
    scrollRef,
    setAnnotations,
    setChapterError,
    setChapters,
    setCurrentIndex,
    setFailedIndex,
    setMeta,
    setOpenError,
    setOpening,
    setPagedPage,
  } = ctx
  const chapterElsRef = useRef(new Map<number, HTMLDivElement | null>())
  const chaptersRef = useRef<LoadedChapter[]>([])
  const currentIndexRef = useRef(0)
  const cacheRef = useRef(new Map<number, NovelChapterResult>())
  const inflightRef = useRef(new Map<number, Promise<NovelChapterResult>>())
  const appendingRef = useRef(false)
  const prependingRef = useRef(false)
  const jumpingRef = useRef(false)
  const saveTimerRef = useRef<number | null>(null)
  const rafRef = useRef<number | null>(null)
  /** 前插待补偿的「旧内容总高度」：只有渲染后首章 index 确实 -1 才应用，防止竞态误补 */
  const pendingPrependHeightRef = useRef<number | null>(null)
  const prevFirstIndexRef = useRef<number | null>(null)
  const pendingTargetRef = useRef<PendingTarget | null>(null)
  /**
   * 刚替换了章节 DOM，需要在浏览器绘制前把滚动位置归零。
   * 放在 `useLayoutEffect` 里而不是 `requestAnimationFrame`：
   * rAF 可能已经晚于一次绘制，旧 scrollTop 会先套到新章上，表现为闪一下白屏。
   */
  const pendingSwapResetRef = useRef(false)
  /**
   * 翻页 → 上下滚动时，等滚动容器重新挂载后按「当前页中心」落位。
   *
   * 2026-12 修「上下 → 左右 → 翻几页 → 上下」卡空白页：
   * 旧实现切回滚动时又调了一次 `jumpToChapter`，而 `jumpToChapter` 会
   * 替换整章 DOM 并复位滚动；在翻页页号 / 异步章节返回 / 布局 effect 三者
   * 交错时，滚动容器会停在旧坐标系的大 scrollTop 上，正文被推到视口外。
   * 现在翻页 → 滚动只做「同一批章节重新落位」，不重新取章、不换 DOM。
   */
  const pendingScrollRestoreRef = useRef<{ index: number; ratio: number } | null>(null)
  /** 右键朗读落在还没加载的章：等章回来后再从该块继续 */
  const pendingTtsStartRef = useRef<{ chapterIndex: number; blockIndex: number; charOffset: number } | null>(
    null
  )

  /*
   * 打开时只取一次：后续 store 里的 progress 更新不应触发重新打开。
   *
   * 第十一批补：切档（桌面树 ↔ 手机树）会整棵卸载重挂，而进度落库是 800ms 防抖 +
   * 异步，重挂时读到的 `book.progress` 可能还是旧的。所以先看内存镜像
   * （`readerMirror`，同进程内同步写入），镜像属于别的书才回落到数据库进度。
   */
  const mirrorOnMount = useAppStore.getState().readerMirror
  const mountMirror = mirrorOnMount !== null && mirrorOnMount.bookId === book.id ? mirrorOnMount : null
  const initialIndexRef = useRef(Math.max(0, mountMirror?.pageIndex ?? book.progress?.pageIndex ?? 0))
  const initialOffsetRef = useRef(
    mountMirror?.ratio !== undefined
      ? Math.round(clamp01(mountMirror.ratio) * 1000)
      : book.progress?.charOffset ?? 0
  )

  useEffect(() => {
    chaptersRef.current = chapters
  }, [chapters])

  /**
   * 章切换的落位必须在 paint 之前完成。
   * `setChapters([...])` 之后 React 可能先提交 DOM、再让 rAF 在下一帧执行；
   * 这一帧里浏览器会拿旧 scrollTop 去渲染新章（旧 scrollTop 往往几千像素，
   * 新章没那么高）—— 用户看到的就是「点目录闪一下」。
   */
  useLayoutEffect(() => {
    if (!pendingSwapResetRef.current) return
    pendingSwapResetRef.current = false
    const node = scrollRef.current
    if (node === null) return
    node.scrollTop = 0
    node.scrollLeft = 0
    if (flowRef.current === 'paged') {
      pagedPageRef.current = 0
      setPagedPage(0)
    }
  }, [chapters])

  const totalChapters = meta?.chapters.length ?? 0
  /** TTS 只读「当前章」；跳章途中新章还没回来时保持 null，等 blocks 就位再续读 */
  const activeChapter = chapters.find((chapter) => chapter.result.index === currentIndex) ?? null
  const activeChapterBlocks = activeChapter?.result.blocks ?? null

  /* ---------------------------- 打开与目录 ---------------------------- */
  useEffect(() => {
    let cancelled = false
    setOpening(true)
    setOpenError(null)
    setMeta(null)
    setChapters([])
    setChapterError(null)
    setCurrentIndex(Math.max(0, initialIndexRef.current))
    currentIndexRef.current = Math.max(0, initialIndexRef.current)
    chapterElsRef.current.clear()
    cacheRef.current.clear()
    inflightRef.current.clear()
    pendingTargetRef.current = null

    window.reader.novel
      .open(book.id)
      .then(async (result) => {
        if (cancelled) return
        setMeta(result)
        setOpening(false)
        const total = result.chapters.length
        if (total === 0) return
        // 跨书切到「上一本」且这本书没读过 → 落在最后一章（REQ-05.4）。
        // 有已存进度时一律用进度，绝不覆盖用户读到哪了。
        const landOnLast = preferLast === true && book.progress == null
        let initial = landOnLast
          ? total - 1
          : Math.min(Math.max(0, initialIndexRef.current), total - 1)
        let initialOffset = initialOffsetRef.current
        currentIndexRef.current = initial
        setCurrentIndex(initial)
        // 记录「上次读的位置」：等首章渲染完成后滚过去
        pendingTargetRef.current = {
          index: initial,
          ratio: clamp01(initialOffset / 1000)
        }
        pagedRestoreRatioRef.current = clamp01(initialOffset / 1000)
        void loadChapterRef.current(initial)
          .then((chapter) => {
            if (cancelled) return
            setChapters([makeLoaded(chapter)])
          })
          .catch((error: unknown) => {
            if (cancelled) return
            setFailedIndex(initial)
            setChapterError(readableError(error, t('novel.chapter.load-failed')))
          })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setOpenError(readableError(error, t('novel.open-failed')))
        setOpening(false)
      })

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, openAttempt])

  useEffect(() => {
    let cancelled = false
    window.reader.annotations
      .list(book.id)
      .then((list) => {
        if (!cancelled) setAnnotations(list)
      })
      .catch(() => {
        if (!cancelled) setAnnotations([])
      })
    return () => {
      cancelled = true
    }
  }, [book.id])

  useEffect(() => {
    const annotation = pendingAnnotationRef.current
    if (annotation === null) return
    const loaded = chapters.find((item) => item.result.index === annotation.chapterIndex)
    if (loaded === undefined) return
    const frame = window.requestAnimationFrame(() => {
      const block = locateNovelOffset(loaded.result.blocks, annotation.startOffset ?? 0)
      if (block === null) return
      const scroller = scrollRef.current
      const chapterEl = scroller?.querySelector<HTMLElement>(
        `[data-novel-chapter="${annotation.chapterIndex}"]`
      )
      const blockEl =
        chapterEl?.querySelector<HTMLElement>(`[data-novel-block="${block.blockIndex}"]`) ?? null
      blockEl?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      pendingAnnotationRef.current = null
    })
    return () => window.cancelAnimationFrame(frame)
  }, [chapters])

  useEffect(() => {
    const hit = pendingSearchRef.current
    if (hit === null) return
    const loaded = chapters.find((item) => item.result.index === hit.chapterIndex)
    if (loaded === undefined) return
    const frame = window.requestAnimationFrame(() => {
      const block = locateNovelOffset(loaded.result.blocks, hit.offset)
      if (block === null) return
      const scroller = scrollRef.current
      const chapterEl = scroller?.querySelector<HTMLElement>(
        `[data-novel-chapter="${hit.chapterIndex}"]`
      )
      const blockEl =
        chapterEl?.querySelector<HTMLElement>(`[data-novel-block="${block.blockIndex}"]`) ?? null
      blockEl?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      if (blockEl !== null) flashSearchTarget(blockEl)
      pendingSearchRef.current = null
    })
    return () => window.cancelAnimationFrame(frame)
  }, [chapters])

  /* ---------------------------- 章节读取（带缓存） ---------------------------- */
  const loadChapter = useCallback(
    (index: number): Promise<NovelChapterResult> => {
      const cached = cacheRef.current.get(index)
      if (cached) return Promise.resolve(cached)
      const running = inflightRef.current.get(index)
      if (running) return running

      const promise = window.reader.novel.chapter(book.id, index).then((result) => {
        const cache = cacheRef.current
        cache.set(index, result)
        if (cache.size > CACHE_LIMIT) {
          const oldest = cache.keys().next().value
          if (typeof oldest === 'number' && oldest !== index) cache.delete(oldest)
        }
        return result
      })

      inflightRef.current.set(index, promise)
      const clear = (): void => {
        inflightRef.current.delete(index)
      }
      promise.then(clear, clear)
      return promise
    },
    [book.id]
  )

  /** open effect 里引用 loadChapter 但不想把它列为依赖（打开只跑一次） */
  const loadChapterRef = useRef(loadChapter)
  useEffect(() => {
    loadChapterRef.current = loadChapter
  }, [loadChapter])

  /* ---------------------------- 滚动几何 ---------------------------- */

  /** 章节元素在滚动坐标系里的顶部位置（不依赖 offsetTop：滚动容器不是定位祖先） */
  const topOf = useCallback((el: HTMLElement): number => {
    const scroller = scrollRef.current
    if (scroller === null) return 0
    return el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
  }, [])

  /** 视口中心落在哪一章；并返回章内阅读比例 */
  const locate = useCallback((): { index: number; ratio: number } | null => {
    const scroller = scrollRef.current
    if (scroller === null || chapterElsRef.current.size === 0) return null
    const center = scroller.scrollTop + scroller.clientHeight / 2
    // 前插会让 Map 的插入顺序失真：每次按章号排序后再定位
    const entries = [...chapterElsRef.current.entries()]
      .filter((entry): entry is [number, HTMLDivElement] => entry[1] !== null)
      .sort((a, b) => a[0] - b[0])
    let best: { index: number; ratio: number } | null = null
    for (const [index, el] of entries) {
      const top = topOf(el)
      const height = el.offsetHeight
      if (center < top) {
        // center 在该章上方：如果还没找到更近的章，取第一章开头
        if (best === null) best = { index, ratio: 0 }
        break
      }
      if (center <= top + height) {
        best = { index, ratio: clamp01((center - top) / Math.max(1, height)) }
        break
      }
      best = { index, ratio: 1 }
    }
    return best
  }, [topOf])

  /* ---------------------------- 进度回写 ---------------------------- */
  const persistNow = useCallback(() => {
    const total = meta?.chapters.length ?? 0
    if (total <= 0) return
    let index = currentIndexRef.current
    let ratio = 0
    if (flowRef.current === 'paged') {
      // 横向翻页没有纵向滚动量可用，章内进度改用「第几页 / 共几页」。
      ratio = clamp01((pagedPageRef.current + 1) / Math.max(1, pagedPagesRef.current))
    } else {
      const located = locate()
      index = located?.index ?? currentIndexRef.current
      ratio = located?.ratio ?? 0
    }
    const permille = Math.round(Math.min(1000, Math.max(0, ((index + ratio) / total) * 1000)))
    // 落库之外同步写内存镜像：切档时新树要立刻拿到同一章同一位置。
    useAppStore.getState().setReaderMirror(book.id, index, ratio)
    void useAppStore
      .getState()
      .saveNovelProgress(book.id, {
        permille,
        pageIndex: index,
        charOffset: Math.round(clamp01(ratio) * 1000)
      })
      .catch(() => undefined)
  }, [book.id, locate, meta])

  const scheduleSave = useCallback(() => {
    // 内存镜像先写（同步、零 IO）：切档后新树靠它恢复到同一章同一位置，
    // 数据库那份是防抖 + 异步的，来不及。
    const total = meta?.chapters.length ?? 0
    if (total > 0) {
      const index = currentIndexRef.current
      const ratio =
        flowRef.current === 'paged'
          ? clamp01((pagedPageRef.current + 1) / Math.max(1, pagedPagesRef.current))
          : locate()?.ratio ?? 0
      useAppStore.getState().setReaderMirror(book.id, index, ratio)
    }
    if (saveTimerRef.current !== null) return
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null
      persistNow()
    }, SAVE_THROTTLE_MS)
  }, [book.id, locate, meta, persistNow])

  /* ---------------------------- 无极滚动：接章 / 前插 ---------------------------- */

  /** 距底部不足阈值时把下一章接到窗口尾部 */
  const ensureNext = useCallback(() => {
    const current = chaptersRef.current
    const last = current[current.length - 1]
    if (last === undefined) return
    const total = meta?.chapters.length ?? 0
    if (last.result.index >= total - 1) return
    if (appendingRef.current) return
    appendingRef.current = true
    const nextIndex = last.result.index + 1
    loadChapter(nextIndex)
      .then((result) => {
        setChapters((prev) => {
          const prevLast = prev[prev.length - 1]
          if (prevLast === undefined || prevLast.result.index !== last.result.index) return prev
          if (prevLast.result.index + 1 !== result.index) return prev
          return [...prev, makeLoaded(result)]
        })
      })
      .catch(() => undefined)
      .finally(() => {
        appendingRef.current = false
      })
  }, [loadChapter, meta])

  /** 距顶部不足阈值时把上一章插到窗口头部，并补偿滚动位置保持视口不动 */
  const ensurePrev = useCallback(() => {
    const scroller = scrollRef.current
    if (scroller === null) return
    const first = chaptersRef.current[0]
    if (first === undefined) return
    if (first.result.index <= 0) return
    if (prependingRef.current) return
    if (jumpingRef.current) return
    prependingRef.current = true
    const prevIndex = first.result.index - 1
    const heightBefore = scroller.scrollHeight
    loadChapter(prevIndex)
      .then((result) => {
        // 跳章把窗口重置了：前插结果直接丢弃，不做任何补偿
        if (jumpingRef.current) return
        // 记下旧内容总高度，渲染完成后 scrollTop += (新高度 - 旧高度)
        pendingPrependHeightRef.current = heightBefore
        setChapters((prev) => {
          const prevFirst = prev[0]
          if (prevFirst === undefined || prevFirst.result.index !== first.result.index) return prev
          if (prevFirst.result.index - 1 !== result.index) return prev
          return [makeLoaded(result), ...prev]
        })
      })
      .catch(() => undefined)
      .finally(() => {
        prependingRef.current = false
      })
  }, [loadChapter])

  /**
   * 前插后的滚动补偿：只在「首章 index 恰好比上次渲染时 -1」时应用，
   * 前插被竞态丢弃则作废——补偿错了位置比不补偿更糟。
   */
  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (scroller === null) return
    const firstIndex = chapters.length > 0 ? (chapters[0]?.result.index ?? null) : null
    const pending = pendingPrependHeightRef.current
    if (pending !== null && firstIndex !== null) {
      const prevFirst = prevFirstIndexRef.current
      if (prevFirst !== null && firstIndex === prevFirst - 1) {
        scroller.scrollTop += scroller.scrollHeight - pending
      }
      pendingPrependHeightRef.current = null
    }
    prevFirstIndexRef.current = firstIndex
  }, [chapters])

  /** 窗口超限时裁掉离当前章最远的一端（保证内存有界） */
  const trimWindow = useCallback(() => {
    const scroller = scrollRef.current
    const current = chaptersRef.current
    if (current.length <= MAX_LOADED_CHAPTERS || scroller === null) return
    if (jumpingRef.current || pendingTargetRef.current !== null) return
    const firstIndex = current[0]?.result.index ?? 0
    const lastIndex = current[current.length - 1]?.result.index ?? 0
    if (Math.abs(currentIndexRef.current - firstIndex) >= Math.abs(lastIndex - currentIndexRef.current)) {
      // 裁头：先量出头部元素高度，scrollTop 同步扣减，视觉位置不变
      const headEl = chapterElsRef.current.get(firstIndex)
      const headHeight = headEl?.offsetHeight ?? 0
      if (headEl !== undefined && headEl !== null && headHeight > 0) {
        scroller.scrollTop -= headHeight
        chapterElsRef.current.delete(firstIndex)
        setChapters((prev) => prev.slice(1))
      }
    } else {
      chapterElsRef.current.delete(lastIndex)
      setChapters((prev) => prev.slice(0, -1))
    }
  }, [])
  return {
    activeChapter,
    activeChapterBlocks,
    appendingRef,
    cacheRef,
    chapterElsRef,
    chaptersRef,
    currentIndexRef,
    ensureNext,
    ensurePrev,
    inflightRef,
    initialIndexRef,
    initialOffsetRef,
    jumpingRef,
    loadChapter,
    loadChapterRef,
    locate,
    mirrorOnMount,
    mountMirror,
    pendingPrependHeightRef,
    pendingScrollRestoreRef,
    pendingSwapResetRef,
    pendingTargetRef,
    pendingTtsStartRef,
    persistNow,
    prependingRef,
    prevFirstIndexRef,
    rafRef,
    saveTimerRef,
    scheduleSave,
    topOf,
    totalChapters,
    trimWindow,
  }
}
