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

export function useNovelReaderState(book: BookItem, onExit: () => void, preferLast?: boolean) {
  /*
   * 字号 / 主题 / 排版方向都来自 settings.json（经 appStore 单向流下来），
   * 不再用局部 state + localStorage：v5 的旧值由 appStore.load() 里
   * `migrateLegacyNovelPrefs()` 一次性搬进 settings.json，搬完就只有一个真值来源。
   *
   * 用选择器订阅而不是 `getState()`：改字号后面板高亮、正文大小都要立刻重渲染。
   */
  const storeTheme = useAppStore((state) => state.novelTheme)
  const storeFontSize = useAppStore((state) => state.novelFontSize)
  const storeDirection = useAppStore((state) => state.novelDirection)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const pushToast = useAppStore((state) => state.pushToast)

  const [meta, setMeta] = useState<NovelOpenResult | null>(null)
  const [opening, setOpening] = useState(true)
  const [openError, setOpenError] = useState<string | null>(null)
  const [openAttempt, setOpenAttempt] = useState(0)
  /** 朗读插件被用户停用 → 阅读菜单里整个 TTS 区块都不挂载 */
  const [ttsPluginActive, setTtsPluginActive] = useState(true)
  useEffect(() => {
    let cancelled = false
    window.reader.plugins
      .list()
      .then((list) => {
        if (cancelled) return
        const entry = list.find((plugin) => plugin.id === 'novel-tts')
        // 老数据目录里没有这个插件时按「内置可用」处理；只有明确 disabled 才隐藏
        setTtsPluginActive(entry === undefined || entry.status === 'active')
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  /** 连续章节窗口：chapters[i].result.index 严格递增 1 */
  const [chapters, setChapters] = useState<LoadedChapter[]>([])
  const [chapterError, setChapterError] = useState<string | null>(null)
  const [failedIndex, setFailedIndex] = useState<number | null>(null)
  /** 视口中心所在的章：仅用于展示与进度锚点 */
  const [currentIndex, setCurrentIndex] = useState(0)
  /**
   * 阅读方式：上下连续滚动 / 左右翻页。
   *
   * 放在本地存储而不是 settings 里：settings 的字段与 core 契约绑定，
   * 新增一个纯视图偏好没必要让主进程参与校验与迁移。
   */
  const [flowSetting, setFlow] = useState<NovelFlow>(loadNovelFlow)
  /**
   * 小说翻页动画**独立**于漫画：用户要求两套阅读设置隔离。
   * 漫画那份在 settings.json 的 `pageTurnAnimation`，这里只写 localStorage。
   */
  const [novelPageTurn, setNovelPageTurn] = useState<PageTurnAnimation>(loadNovelPageTurn)
  const applyNovelPageTurn = useCallback((next: PageTurnAnimation) => {
    setNovelPageTurn(next)
    saveNovelPageTurn(next)
  }, [])
  /** 版式偏好：水平对齐 + 垂直位置（放在阅读菜单里，纯视图偏好所以不进 settings.json） */
  const [textAlign, setTextAlign] = useState<NovelTextAlign>(loadNovelTextAlign)
  const [verticalAlign, setVerticalAlign] = useState<NovelVerticalAlign>(loadNovelVerticalAlign)
  /** 翻页模式的当前页 / 总页数（只用于页码与进度，不参与布局） */
  const [pagedPage, setPagedPage] = useState(0)
  const [pagedPages, setPagedPages] = useState(1)
  /**
   * 翻页模式的视口宽。
   *
   * 几何约定（2026-11-29 修正）：正文列宽 = 视口宽 − 48，左右各留 24 的
   * 页边，列间距 48 —— 「列宽 + 列间距 = 视口宽」，所以第 N 页的列顶
   * 一定落在 (N-1) × 视口宽 + 24 的位置。**列容器必须与这个列宽等宽**，
   * 否则多列布局会把列拉伸到容器内容宽，步长变成「列宽 + 间距 + 边距」，
   * 每翻一页文本就右移 24px（这就是上一版「没对齐」的根因）。
   */
  const [pagedWidth, setPagedWidth] = useState(0)

  /**
   * 按书保存的排版偏好：字体族 / 行距 / 页边距 / 单双页。
   *
   * 为什么不是全局 settings：同一台机器上，一本宋体宽边的散文集和一本
   * 楷体紧凑的网络小说不该互相覆盖。HomuraReader 的「按书保留排版」
   * 就是这个粒度；换书时组件会按 book.id 重新读一次。
   */
  const [layout, setLayout] = useState<NovelLayoutPrefs>(() => loadNovelLayout(book.id))
  /** B8：阅读标尺是全局开关；位置跟随鼠标，只在本次阅读会话内保存。 */
  const [rulerEnabled, setRulerEnabled] = useState<boolean>(() => loadNovelReadingRuler())
  /**
   * 标尺位置**不进 state**：鼠标在正文上每移动 1px 就 setState，会让整个
   * NovelReader（含整窗章节正文）重渲染一次，另加一次 getBoundingClientRect 强制同步布局。
   * 这里改成 ref 直写 DOM + rAF 合帧；位置只存在 `rulerElRef.current.style.top` 上。
   */
  const rulerElRef = useRef<HTMLDivElement | null>(null)
  const rulerRafRef = useRef<number | null>(null)
  const rulerPointerYRef = useRef<number | null>(null)
  /** readerRoot 的 rect 缓存：resize / 任何 scroll 时失效，避免每帧强制同步布局。 */
  const rulerRectRef = useRef<{ top: number; height: number } | null>(null)
  const [focusTarget, setFocusTarget] = useState<{ chapter: number; block: number } | null>(null)
  /** focusTarget 的镜像：相同 {chapter, block} 不再排一次 setState。 */
  const focusTargetRef = useRef<{ chapter: number; block: number } | null>(null)
  const readerRootRef = useRef<HTMLDivElement | null>(null)

  /** rect 缓存失效：窗口尺寸变化 / 任何滚动都可能改变 root 的几何。 */
  useEffect(() => {
    const invalidate = (): void => {
      rulerRectRef.current = null
    }
    window.addEventListener('resize', invalidate)
    // capture：内层 scroller 的 scroll 也要冒到 window 上失效缓存
    window.addEventListener('scroll', invalidate, true)
    return () => {
      window.removeEventListener('resize', invalidate)
      window.removeEventListener('scroll', invalidate, true)
    }
  }, [])

  /** 卸载时释放标尺的合帧 rAF。 */
  useEffect(
    () => () => {
      if (rulerRafRef.current !== null) {
        window.cancelAnimationFrame(rulerRafRef.current)
        rulerRafRef.current = null
      }
    },
    []
  )
  /** 每本书的字号覆盖；未设置时沿用全局默认。 */
  const fontSize = layout.fontSize ?? storeFontSize
  /** 每本书的阅读方向覆盖；未设置时沿用全局默认。 */
  const novelDirection = layout.direction ?? storeDirection
  /** 每本书的主题覆盖；未设置时沿用全局默认（纸色跟着这本书走）。 */
  const theme = layout.theme ?? storeTheme
  /**
   * 真·竖排只有翻页一种阅读方式：竖排的行流是横向的（列从右向左推进），
   * 上下滚动内核的 scrollTop / 接章 / 前插全都建立在纵向滚动量上，套不进去。
   * 所以竖排时无视「上下滚动」偏好，强制走翻页内核；偏好本身原样保留，
   * 切回横排后自动恢复。
   */
  const verticalWriting = isVerticalWriting(novelDirection)
  const flow: NovelFlow = verticalWriting ? 'paged' : flowSetting
  const applyLayout = useCallback(
    (patch: Partial<NovelLayoutPrefs>) => {
      setLayout((prev) => {
        const next = { ...prev, ...patch }
        saveNovelLayout(book.id, next)
        return next
      })
    },
    [book.id]
  )

  /** 顶栏 / 底部翻页条的自动隐藏（2.2s 无操作，设置或目录打开时不隐藏） */
  const [chromeVisible, setChromeVisible] = useState(true)
  const chromeTimerRef = useRef<number | null>(null)

  const [leftOpen, setLeftOpen] = useState(false)
  const [leftTab, setLeftTab] = useState<NovelLeftTab>('toc')
  const [rightOpen, setRightOpen] = useState(false)
  const [rightTab, setRightTab] = useState<NovelRightTab>('display')
  /** 图钉按左右分别记；默认不固定。 */
  const [pinnedLeft, setPinnedLeft] = useState(false)
  const [pinnedRight, setPinnedRight] = useState(false)
  const [moreExtras, setMoreExtras] = useState(false)
  // 主题插件 v2：hud 时用一条指令条取代顶栏 + 翻页浮条；classic（含未写/写错）照旧。
  const readerMenu = useThemeStyleValue('readerMenu')
  const readerHud = readerMenu === 'hud'
  const [ttsMenu, setTtsMenu] = useState<TtsMenuState | null>(null)
  const tocOpen = leftOpen && leftTab === 'toc'
  const annotationsOpen = leftOpen && leftTab === 'annotations'
  const searchOpen = leftOpen && leftTab === 'search'
  const settingsOpen = rightOpen && rightTab === 'display'
  const audioOpen = rightOpen && rightTab === 'audio'
  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const [selectionDraft, setSelectionDraft] = useState<SelectionDraft | null>(null)
  const [noteComposer, setNoteComposer] = useState<{ draft: SelectionDraft; note: string } | null>(null)
  const [aiRequest, setAiRequest] = useState<AiInitialRequest | null>(null)
  const [dictionaryQuery, setDictionaryQuery] = useState<string | null>(null)
  const [dictionarySentence, setDictionarySentence] = useState<string | undefined>(undefined)
  const [excerptDraft, setExcerptDraft] = useState<SelectionDraft | null>(null)
  const [customFonts, setCustomFonts] = useState<CustomFontInfo[]>([])

  useEffect(() => {
    let alive = true
    void window.reader.fonts
      .list()
      .then((list) => {
        if (alive) setCustomFonts(list)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    const style = document.createElement('style')
    style.dataset['lumenprismFonts'] = 'custom'
    style.textContent = customFonts
      .map((font) => {
        const format = font.format === 'ttf' ? 'truetype' : font.format === 'otf' ? 'opentype' : 'woff2'
        return `@font-face{font-family:"LPFont-${font.id}";src:url("${font.url}") format("${format}");font-display:swap;}`
      })
      .join('\n')
    document.head.appendChild(style)
    return () => style.remove()
  }, [customFonts])

  const aiEnabled = useAppStore((state) => state.aiEnabled)
  const [annotationBusy, setAnnotationBusy] = useState(false)
  const pendingAnnotationRef = useRef<Annotation | null>(null)
  const pendingSearchRef = useRef<{ chapterIndex: number; offset: number } | null>(null)
  /** jumpToChapter 在下方声明；标注跳转回调必须晚一层拿它，避免 TDZ。 */
  const jumpToChapterRef = useRef<(index: number) => void>(() => undefined)
  /**
   * 字号输入框的草稿。
   *
   * `null` = 未在编辑（输入框显示 store 里的真实字号）；
   * 非 null = 用户正在改，Enter / 失焦才提交，Esc 丢弃。
   * 不能用「受控 input 直接写 store」：那样输入 "4" 的瞬间就把正文缩成 4px，
   * 用户还得看完跳变才能继续打第二个字符。
   */
  const [fontDraft, setFontDraft] = useState<string | null>(null)
  /** 设置 / 目录 / 右键朗读菜单任一打开时不自动隐藏工具栏 */
  const overlayOpenRef = useRef(false)
  overlayOpenRef.current = tocOpen || settingsOpen || ttsMenu !== null || annotationsOpen || searchOpen || noteComposer !== null || selectionDraft !== null || aiRequest !== null || dictionaryQuery !== null || excerptDraft !== null

  const resolvedTheme = useResolvedTheme()
  const tokens = useMemo(() => {
    const base = NOVEL_TOKENS[theme]
    // 应用是「纯黑」且小说选了深色：纸面跟到纯黑（OLED 不发光），面板留一点浮起
    return resolvedTheme === 'black' && theme === 'dark'
      ? { ...base, bg: '#000000', raised: '#0c0c0c', panel: 'rgba(12,12,12,0.78)' }
      : base
  }, [resolvedTheme, theme])

  /* ── 排版几何 ────────────────────────────────────────────────────────────
   * 契约仍然是「列宽 + 列间距 = 视口宽」：
   *   单页：内容宽 = 视口 − 2×页边，间距 = 2×页边；
   *   双页：内容宽 = 视口 − 2×页边，列间距 = 2×页边，
   *         单列宽 = (内容宽 − 间距) / 2。
   * 二者展开后步长都正好是一屏，翻页不会随页边加宽而漂移。
   */
  const margin = novelPageMargin(layout.pageMargin)
  const bodyFontStack = novelFontStack(layout.fontFamily)
  const activeCustomFont = customFonts.find((font) => font.id === layout.customFontId) ?? null
  const bodyFontFamily =
    activeCustomFont === null ? bodyFontStack : `"LPFont-${activeCustomFont.id}", ${bodyFontStack}`
  const bodyLineHeight = novelLineHeight(layout.lineSpacing)
  const columnGap = margin.pad * 2
  const doubleWidth = pagedWidth > 0 ? (pagedWidth - margin.pad * 2 - columnGap) / 2 : 0
  // 竖排没有等宽列，双页无从谈起
  const doubleActive =
    layout.spread === 'double' && !verticalWriting && pagedWidth >= 768 && doubleWidth >= 300 && novelDirection !== 'rtl'
  const columnWidth = doubleActive
    ? doubleWidth
    : pagedWidth > 0
      ? pagedWidth - margin.pad * 2
      : 0
  return {
    book,
    onExit,
    preferLast,
    activeCustomFont,
    aiEnabled,
    aiRequest,
    annotationBusy,
    annotations,
    annotationsOpen,
    applyLayout,
    applyNovelPageTurn,
    audioOpen,
    bodyFontFamily,
    bodyFontStack,
    bodyLineHeight,
    chapterError,
    chapters,
    chromeTimerRef,
    chromeVisible,
    columnGap,
    columnWidth,
    currentIndex,
    customFonts,
    dictionaryQuery,
    dictionarySentence,
    doubleActive,
    doubleWidth,
    excerptDraft,
    failedIndex,
    flow,
    flowSetting,
    focusTarget,
    focusTargetRef,
    fontDraft,
    fontSize,
    jumpToChapterRef,
    layout,
    leftOpen,
    leftTab,
    margin,
    meta,
    moreExtras,
    noteComposer,
    novelDirection,
    novelPageTurn,
    openAttempt,
    openError,
    opening,
    overlayOpenRef,
    pagedPage,
    pagedPages,
    pagedWidth,
    pendingAnnotationRef,
    pendingSearchRef,
    pinnedLeft,
    pinnedRight,
    pushToast,
    readerHud,
    readerMenu,
    readerRootRef,
    resolvedTheme,
    rightOpen,
    rightTab,
    rulerElRef,
    rulerEnabled,
    rulerPointerYRef,
    rulerRafRef,
    rulerRectRef,
    searchOpen,
    selectionDraft,
    setAiRequest,
    setAnnotationBusy,
    setAnnotations,
    setChapterError,
    setChapters,
    setChromeVisible,
    setCurrentIndex,
    setCustomFonts,
    setDictionaryQuery,
    setDictionarySentence,
    setExcerptDraft,
    setFailedIndex,
    setFlow,
    setFocusTarget,
    setFontDraft,
    setLayout,
    setLeftOpen,
    setLeftTab,
    setMeta,
    setMoreExtras,
    setNoteComposer,
    setNovelPageTurn,
    setOpenAttempt,
    setOpenError,
    setOpening,
    setPagedPage,
    setPagedPages,
    setPagedWidth,
    setPinnedLeft,
    setPinnedRight,
    setRightOpen,
    setRightTab,
    setRulerEnabled,
    setSelectionDraft,
    setTextAlign,
    setTtsMenu,
    setTtsPluginActive,
    setVerticalAlign,
    settingsOpen,
    storeDirection,
    storeFontSize,
    storeTheme,
    textAlign,
    theme,
    tocOpen,
    tokens,
    ttsMenu,
    ttsPluginActive,
    updateSettings,
    verticalAlign,
    verticalWriting,
  }
}

export type NovelReaderState = ReturnType<typeof useNovelReaderState>
