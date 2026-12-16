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

const SAVE_THROTTLE_MS = 800
const CACHE_LIMIT = 8

/** 距底部多远时开始接下一章（比书架的 600px 更宽裕：章加载有 IPC 延迟） */
const APPEND_THRESHOLD_PX = 900
/** 距顶部多远时开始前插上一章 */
const PREPEND_THRESHOLD_PX = 360
/** 连续窗口最多同时挂着的章数：超过就裁掉离当前阅读位置最远的一端 */
const MAX_LOADED_CHAPTERS = 24
/**
 * 「读完」判定：到达末章/首章后需停留的时长（REQ-05.9）。
 *
 * 快速划过末章不触发切书 —— 用户手快滑过去就被扔进下一本，体感很突兀。
 * 与漫画阅读器的 `DWELL_MS` 是同一个口径。
 */
const DWELL_MS = 800
/**
 * 边缘判定的**兜底轮询**间隔。
 *
 * 为什么必须有它：边缘判定挂在 scroll 事件上，而 **scroll 事件会被主线程
 * 阻塞推迟** —— 图片解码 + 虚拟列表重排期间，滚动事件可能晚几百毫秒才派发。
 * 那段时间里「用户已经滚开了」这件事还没被记录下来，800ms 的计时器就白白跑完，
 * 结果是「明明已经滚回顶了，还是切了下一本」。
 *
 * 判定只看**当前**的滚动度量，所以事件早到晚到都不影响结论：
 * scroll 事件负责「立刻响应」，轮询负责「兜底拉回状态」。
 */
const EDGE_POLL_MS = 150
const EASE = [0.22, 1, 0.36, 1] as const
/** 左右翻页「滑动」动画时长（ms） */
const NOVEL_SLIDE_MS = 240
/** 左右翻页「仿真」动画时长（ms） */
const NOVEL_SIMULATE_MS = 560
/** 左右翻页「淡入」动画时长（ms） */
const NOVEL_FADE_MS = 180

const THEME_OPTIONS: ReadonlyArray<{ key: NovelTheme; label: string }> = [
  { key: 'light', get label() { return t('theme.light') } },
  { key: 'sepia', get label() { return t('theme.sepia') } },
  { key: 'dark', get label() { return t('theme.dark') } }
]

interface NovelReaderProps {
  book: BookItem
  onExit(): void
  /**
   * 落点偏好：跨书切换到**上一本**且目标书没有已存进度时，
   * 落在最后一章而不是开头（REQ-05.4 的「停在最后一页」）。
   */
  preferLast?: boolean
}

/** 挂起的滚动定位：等目标章渲染完成后执行。 */
interface PendingTarget {
  index: number
  /** 0..1 章内比例 */
  ratio: number
}

interface TtsMenuState {
  x: number
  y: number
  chapterIndex: number
  blockIndex: number
  charOffset: number
}

/** 用户在正文里选中的一段；x/y 是浮动工具条的屏幕坐标。 */
interface SelectionDraft {
  chapterIndex: number
  chapterId: string
  chapterTitle: string
  startOffset: number
  endOffset: number
  quote: string
  x: number
  y: number
}

export function NovelReader({ book, onExit, preferLast }: NovelReaderProps): JSX.Element {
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

  type NovelLeftTab = 'toc' | 'annotations' | 'search'
  type NovelRightTab = 'display' | 'ai' | 'dictionary' | 'audio' | 'mindmap' | 'translate'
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

  const scrollRef = useRef<HTMLDivElement | null>(null)
  /** 阅读方式的最新值：滚动事件 / 定时推进都在渲染闭包之外读取 */
  const flowRef = useRef<'scroll' | 'paged'>(flow)
  flowRef.current = flow

  /**
   * 工具栏自动隐藏：2.2s 无操作后顶栏与底部翻页条淡出，点中间 40% 或任何
   * 键盘操作会重新唤出。设置 / 目录 / TTS 菜单打开期间不隐藏 —— 用户正在
   * 操作面板，把背后的顶栏藏起来只会让「返回书架」突然点不到。
   */
  const bumpChrome = useCallback((): void => {
    setChromeVisible(true)
    if (chromeTimerRef.current !== null) window.clearTimeout(chromeTimerRef.current)
    chromeTimerRef.current = null
    if (flowRef.current !== 'paged') return
    chromeTimerRef.current = window.setTimeout(() => {
      chromeTimerRef.current = null
      if (overlayOpenRef.current) return
      setChromeVisible(false)
    }, 2200)
  }, [])

  useEffect(() => {
    bumpChrome()
    return () => {
      if (chromeTimerRef.current !== null) {
        window.clearTimeout(chromeTimerRef.current)
        chromeTimerRef.current = null
      }
    }
  }, [bumpChrome, flow, settingsOpen, tocOpen, ttsMenu])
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

  /* ---------------------------- 自动阅读（REQ-21） ---------------------------- */

  /**
   * 接章停滞计数（跨拍保留）。
   *
   * 每次「已经滚到底、需要接下一章」时更新一次。
   * 进度键 = 已加载的最后一章的序号（单调递增，见 core 的注释）。
   */
  const autoReadStallRef = useRef<AutoReadStallState | null>(null)

  /**
   * 连续滚动的运行标记 / 句柄。
   *
   * 与漫画同一套思路：rAF 每帧推进 `scrollTop`，速度 = 0.9 屏 / 间隔。
   * 定时器不再负责「滚一屏」，只负责维持自动阅读状态（见 autoAdvance 顶部）。
   */
  const autoContinuousRef = useRef(false)
  const autoRafRef = useRef<number | null>(null)
  /** 下一次尝试接章的时间（performance.now），避免每一帧都发 IPC */
  const autoNextAttemptRef = useRef(0)
  /** 到底后开始等待接章的时间；超过 3s 还没长出新章节就熔断 */
  const autoStallSinceRef = useRef<number | null>(null)
  /** rAF 循环里用的最新回调 / 数据；放在 ref 里，避免依赖变化重建循环丢帧 */
  const autoEnsureNextRef = useRef(ensureNext)
  const autoFinishRef = useRef<(reason?: 'end' | 'stall') => void>(() => undefined)
  const autoIntervalRef = useRef(6000)
  const autoTotalRef = useRef(0)

  /**
   * 自动阅读：滚一屏。
   *
   * 口径（主理人裁定 / PRD §5 Q2）：**每 N 秒滚一屏**；
   * 「一屏」= **0.9 × 滚动容器的 `clientHeight`**。
   *
   * ⚠️ 分母是**滚动容器**（`scrollRef`）的高度，**不是 `window.innerHeight`** ——
   * 顶栏 / 底部工具条占掉的高度不能算进去，用 window 的会滚过头。
   * ⚠️ 是**比例**不是固定像素：字号 / 主题 / 窗口大小变了，节奏依然稳定。
   *
   * 到底了怎么办：
   *  - 还有下一章 → 把下一章**接上来**（`ensureNext`）并继续（不是「跳章」，
   *    只是让内容跟上滚动）；
   *  - 已经是最后一章 → 停止并提示（`reason: 'end'`）；
   *  - 接章一直失败 → 熔断停止（`reason: 'stall'`）。
   */
  const autoAdvance = useCallback((): AutoReadAdvanceResult => {
    /**
     * 左右翻页模式（2026-11-22）：定时器每一拍翻一页。
     * 翻页实现挂在 ref 上（见 pagedFlipRef 的注释），这里只做路由。
     */
    if (flowRef.current === 'paged') {
      if (pagedHoldRef.current) {
        pagedHoldRef.current = false
        return { ok: true }
      }
      return pagedFlipRef.current(1)
    }
    /**
     * 连续滚动模式（2026-11-22）：推进由下面的 rAF 负责。
     * 定时器保留只是为了维持 `running` 状态与兜底，不再自己跳 0.9 屏。
     */
    if (autoContinuousRef.current) return { ok: true }
    const scroller = scrollRef.current
    if (scroller === null) return { ok: false, reason: 'end' }
    const max = scroller.scrollHeight - scroller.clientHeight
    if (scroller.scrollTop < max - 1) {
      // ★「滚一屏」= 0.9 屏（算法在 core 里，是纯函数，便于单测）
      scroller.scrollTop = nextNovelScrollTop(
        scroller.scrollTop,
        scroller.clientHeight,
        scroller.scrollHeight
      )
      // 有进展（滚动了）⇒ 清掉停滞计数
      autoReadStallRef.current = null
      return { ok: true }
    }
    const loaded = chaptersRef.current
    const last = loaded[loaded.length - 1]
    if (last === undefined) return { ok: false, reason: 'end' }
    const total = meta?.chapters.length ?? 0
    if (last.result.index >= total - 1) {
      // 真的是最后一章 ⇒ 到末尾了（停 + 提示，不循环）
      autoReadStallRef.current = null
      return { ok: false, reason: 'end' }
    }
    /**
     * 还有下一章 ⇒ 接上来。
     *
     * ★ 这一拍返回 `ok: true` 但**实际没滚动**：
     * `ensureNext()` 是异步的（IPC → 解析 → setState → DOM 重新布局），
     * 内容要等下一拍才长出来。
     *
     * ⇒ 「连着两拍返回 true 但实际没动」**确实会发生**（正常 1–2 拍）。
     * 但要区分两种「没动」：
     *  - **还在飞**（`appendingRef.current === true`，加载请求没回来）
     *    ⇒ 正常等待，**不算停滞**；
     *  - **已落地但进度没变**（加载回来了、章节序号却没变）
     *    ⇒ 接章**失败**（解析不出来 / 文件损坏），
     *      此时若不熔断，定时器会**永远空转** ⇒ 连续 3 拍判停滞，停止。
     */
    const progress = trackAutoReadStall({
      prev: autoReadStallRef.current,
      progressKey: last.result.index,
      pending: appendingRef.current
    })
    autoReadStallRef.current = progress.state
    if (progress.stalled) return { ok: false, reason: 'stall' }
    void ensureNext()
    return { ok: true }
  }, [ensureNext, meta])

  const autoRead = useAutoRead({
    bookId: book.id,
    kind: 'novel',
    advance: autoAdvance
  })

  // rAF 循环只建一次（见下面的 effect）：这些值每帧都该读最新的，但不该触发重建。
  autoEnsureNextRef.current = ensureNext
  autoFinishRef.current = autoRead.finish
  autoIntervalRef.current = autoRead.intervalMs
  autoTotalRef.current = meta?.chapters.length ?? 0

  /**
   * 自动阅读是否处于「开启」状态（用 ref 读，避免重建边缘判定回调）。
   *
   * ★ 开启期间**屏蔽跨书切换**：自动滚到末章 → 末尾哨兵进入视口 →
   * 停留 800ms → 触发「读完」→ 切下一本。用户开的是「自动读这一本」，
   * 不是「自动读下一本」—— 自动滚动绝不能被判定成「用户读完」。
   */
  const autoReadEnabledRef = useRef(false)
  autoReadEnabledRef.current = autoRead.enabled

  /** 连续滚动是否应当运行（暂停 / 停止 / 关闭都会让它归 false） */
  const autoContinuousActive =
    flow === 'scroll' && autoRead.enabled && autoRead.running && !autoRead.paused && !autoRead.stopped

  /**
   * 连续自动滚动（2026-11-22 用户口径：小说也要「上下连续滚动」，不是每几秒跳一屏）。
   *
   * 速度沿用旧口径的**语义**：`0.9 × 容器高 / 间隔`，即「一个间隔约过一屏」；
   * 但画面是连续移动的。到底后：
   *  - 还有下一章 ⇒ 静默接章，内容长出来后自动继续（不用重新点开关）；
   *  - 最后一章 ⇒ `finish('end')`；
   *  - 接章 3 秒没长出新内容 ⇒ `finish('stall')`（与旧熔断语义一致）。
   */
  useEffect(() => {
    autoContinuousRef.current = autoContinuousActive
    if (autoRafRef.current !== null) {
      window.cancelAnimationFrame(autoRafRef.current)
      autoRafRef.current = null
    }
    if (!autoContinuousActive) {
      autoStallSinceRef.current = null
      autoNextAttemptRef.current = 0
      return
    }
    if (scrollRef.current === null) return
    let lastTs: number | null = null

    const frame = (timestamp: number): void => {
      if (!autoContinuousRef.current) return
      const element = scrollRef.current
      if (element === null) return
      const max = Math.max(0, element.scrollHeight - element.clientHeight)
      const interval = Math.max(AUTO_READ_MIN_INTERVAL_MS, autoIntervalRef.current)
      const speed = Math.max(1, ((element.clientHeight * 0.9) / interval) * 1000)
      const dt = lastTs === null ? 0 : Math.min(50, Math.max(0, timestamp - lastTs))
      lastTs = timestamp

      // scrollTop 会被浏览器按设备像素钳到非整数（如 13453.33 / max 13454），
      // 0.5px 阈值下会永远差 0.67px：既到不了 else 的「末章结束」，又每帧
      // 都在原地写同一个值。留 2px 容差，避免末尾 0.x 像素导致停不下来。
      if (element.scrollTop < max - 2) {
        if (dt > 0) element.scrollTop = Math.min(max, element.scrollTop + (speed * dt) / 1000)
        autoStallSinceRef.current = null
        // 提前两屏接章：不要等真的贴到底才发 IPC，否则接章那一下必然停顿。
        const distanceBottom = max - element.scrollTop
        if (distanceBottom < Math.max(480, element.clientHeight * 2)) {
          const now = performance.now()
          if (!appendingRef.current && now - autoNextAttemptRef.current > 120) {
            autoNextAttemptRef.current = now
            void autoEnsureNextRef.current()
          }
        } else {
          autoNextAttemptRef.current = 0
        }
      } else {
        const loaded = chaptersRef.current
        const tail = loaded[loaded.length - 1]
        const total = autoTotalRef.current
        if (tail === undefined || tail.result.index >= total - 1) {
          autoFinishRef.current('end')
          return
        }
        const now = performance.now()
        if (autoStallSinceRef.current === null) autoStallSinceRef.current = now
        // 接章在飞：这是**正常等待**，不计入停滞，也不停 rAF。
        if (!appendingRef.current && now - autoNextAttemptRef.current > 250) {
          autoNextAttemptRef.current = now
          void autoEnsureNextRef.current()
        }
        if (!appendingRef.current && now - autoStallSinceRef.current > 3000) {
          autoFinishRef.current('stall')
          return
        }
      }
      autoRafRef.current = window.requestAnimationFrame(frame)
    }
    autoRafRef.current = window.requestAnimationFrame(frame)
    return () => {
      autoContinuousRef.current = false
      if (autoRafRef.current !== null) {
        window.cancelAnimationFrame(autoRafRef.current)
        autoRafRef.current = null
      }
    }
    // 只依赖「是否应当滚动」：间隔 / 章节数 / 接章回调都从 ref 读，
    // 依赖它们会让每一拍都重建 rAF，重建的第一帧 dt=0 —— 看起来就是定时器顿一下。
  }, [autoContinuousActive])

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

  /* ---------------------------- TTS（novel-tts 插件） ---------------------------- */
  const tts = useNovelTts({
    bookId: book.id,
    chapterIndex: currentIndex,
    blocks: activeChapterBlocks,
    scrollerRef: scrollRef,
    onAdvancePage: () => {
      if (flowRef.current !== 'paged') return false
      return flipPage(1).ok === true
    },
    onNextChapter: () => {
      if (currentIndex >= totalChapters - 1) return false
      jumpToChapter(currentIndex + 1)
      return true
    },
    onUserAction: () => autoRead.notifyUserAction()
  })

  /* ---------------------------- 右键从正文处朗读 ---------------------------- */
  const handleContextMenu = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (!ttsPluginActive || !tts.supported) return
      const target = event.target
      if (!(target instanceof Element)) return
      const blockEl = target.closest<HTMLElement>('[data-novel-block]')
      if (blockEl === null) return
      const chapterEl = blockEl.closest<HTMLElement>('[data-novel-chapter]')
      const chapterIndex = Number(
        chapterEl?.dataset.novelChapter ?? String(currentIndexRef.current)
      )
      const blockIndex = Number(blockEl.dataset.novelBlock)
      if (!Number.isFinite(chapterIndex) || !Number.isFinite(blockIndex)) return

      /*
       * 字符偏移用 caretRangeFromPoint 现算，而不是按块首朗读：
       * 用户点在段落中间时「从此处」就该是那一字，不能退回段首。
       */
      let charOffset = 0
      const point = document.caretRangeFromPoint?.(event.clientX, event.clientY)
      if (point !== null && point !== undefined) {
        const prefix = document.createRange()
        prefix.selectNodeContents(blockEl)
        try {
          prefix.setEnd(point.startContainer, point.startOffset)
          charOffset = prefix.toString().length
        } catch {
          charOffset = 0
        }
      }
      event.preventDefault()
      event.stopPropagation()
      setTtsMenu({
        x: event.clientX,
        y: event.clientY,
        chapterIndex,
        blockIndex,
        charOffset
      })
    },
    [tts.supported, ttsPluginActive]
  )

  /* ---------------------------- 正文选区 → 标注 ---------------------------- */
  const offsetInBlock = (
    blockEl: HTMLElement,
    node: Node,
    offset: number
  ): number | null => {
    const prefix = document.createRange()
    prefix.selectNodeContents(blockEl)
    try {
      prefix.setEnd(node, offset)
      return prefix.toString().length
    } catch {
      return null
    }
  }

  const handleSelectionEnd = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      const selection = window.getSelection()
      if (selection === null || selection.isCollapsed || selection.rangeCount === 0) {
        setSelectionDraft(null)
        return
      }
      const range = selection.getRangeAt(0)
      const startEl =
        range.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as Element)
          : range.startContainer.parentElement
      const endEl =
        range.endContainer.nodeType === Node.ELEMENT_NODE
          ? (range.endContainer as Element)
          : range.endContainer.parentElement
      const startBlock = startEl?.closest<HTMLElement>('[data-novel-block]') ?? null
      const endBlock = endEl?.closest<HTMLElement>('[data-novel-block]') ?? null
      const startChapter = startBlock?.closest<HTMLElement>('[data-novel-chapter]') ?? null
      const endChapter = endBlock?.closest<HTMLElement>('[data-novel-chapter]') ?? null
      if (startBlock === null || endBlock === null || startChapter === null || endChapter === null) {
        setSelectionDraft(null)
        return
      }
      const chapterIndex = Number(startChapter.dataset.novelChapter)
      if (!Number.isFinite(chapterIndex) || endChapter !== startChapter) {
        setSelectionDraft(null)
        return
      }
      const loaded = chapters.find((item) => item.result.index === chapterIndex)
      if (loaded === undefined) return
      const startBlockIndex = Number(startBlock.dataset.novelBlock)
      const endBlockIndex = Number(endBlock.dataset.novelBlock)
      const spans = novelBlockSpans(loaded.result.blocks)
      const startSpan = spans[startBlockIndex]
      const endSpan = spans[endBlockIndex]
      if (!Number.isFinite(startBlockIndex) || !Number.isFinite(endBlockIndex) || startSpan === undefined || endSpan === undefined) {
        setSelectionDraft(null)
        return
      }
      const localStart = offsetInBlock(startBlock, range.startContainer, range.startOffset)
      const localEnd = offsetInBlock(endBlock, range.endContainer, range.endOffset)
      if (localStart === null || localEnd === null) return
      const startOffset = startSpan.start + localStart
      const endOffset = endSpan.start + localEnd
      if (endOffset <= startOffset) {
        setSelectionDraft(null)
        return
      }
      const quote = selection.toString().replace(/\s+/g, ' ').trim().slice(0, 1000)
      if (quote.length === 0) {
        setSelectionDraft(null)
        return
      }
      const rect = range.getBoundingClientRect()
      const toolbarWidth = 430
      const x = Math.min(
        Math.max(12, window.innerWidth - toolbarWidth - 12),
        Math.max(12, rect.left + rect.width / 2 - toolbarWidth / 2)
      )
      const y = rect.top > 86 ? rect.top - 48 : rect.bottom + 12
      setSelectionDraft({
        chapterIndex,
        chapterId: meta?.chapters[chapterIndex]?.id ?? String(chapterIndex),
        chapterTitle: loaded.result.title,
        startOffset,
        endOffset,
        quote,
        x,
        y
      })
      // 选区本身留着会让浏览器继续画原生高亮；工具条已经拿到锚点，主动收掉。
      selection.removeAllRanges()
      event.stopPropagation()
    },
    [chapters, meta]
  )

  const saveAnnotation = useCallback(
    async (kind: AnnotationKind, color: AnnotationColor, note = '') => {
      const draft = noteComposer?.draft ?? selectionDraft
      if (draft === null) return
      setAnnotationBusy(true)
      try {
        const saved = await window.reader.annotations.create({
          bookId: book.id,
          kind,
          color,
          pageIndex: null,
          chapterId: draft.chapterId,
          chapterIndex: draft.chapterIndex,
          chapterTitle: draft.chapterTitle,
          startOffset: draft.startOffset,
          endOffset: draft.endOffset,
          quote: draft.quote,
          note
        })
        setAnnotations((prev) => [...prev, saved])
        setSelectionDraft(null)
        setNoteComposer(null)
        setRightOpen(false)
        setLeftTab('annotations')
        setLeftOpen(true)
        pushToast(t('annotations.saved'), 'success')
      } catch (error) {
        pushToast(readableError(error, t('annotations.save-failed')), 'error')
      } finally {
        setAnnotationBusy(false)
      }
    },
    [book.id, noteComposer, pushToast, selectionDraft]
  )

  const removeAnnotation = useCallback(
    async (id: string) => {
      try {
        await window.reader.annotations.remove(id)
        setAnnotations((prev) => prev.filter((item) => item.id !== id))
      } catch (error) {
        pushToast(readableError(error, t('annotations.delete-failed')), 'error')
      }
    },
    [pushToast]
  )

  const updateAnnotationNote = useCallback(
    async (id: string, note: string) => {
      try {
        const saved = await window.reader.annotations.update(id, { note })
        setAnnotations((prev) => prev.map((item) => (item.id === id ? saved : item)))
      } catch (error) {
        pushToast(readableError(error, t('annotations.save-failed')), 'error')
      }
    },
    [pushToast]
  )

  const jumpToAnnotation = useCallback(
    (annotation: Annotation) => {
      if (annotation.chapterIndex === null) return
      pendingAnnotationRef.current = annotation
      if (annotation.chapterIndex !== currentIndexRef.current) {
        jumpToChapterRef.current(annotation.chapterIndex)
      } else {
        const block = locateNovelOffset(
          chapters.find((item) => item.result.index === annotation.chapterIndex)?.result.blocks ?? [],
          annotation.startOffset ?? 0
        )
        const scroller = scrollRef.current
        const chapterEl = scroller?.querySelector<HTMLElement>(
          `[data-novel-chapter="${annotation.chapterIndex}"]`
        )
        const blockEl =
          block === null
            ? null
            : chapterEl?.querySelector<HTMLElement>(`[data-novel-block="${block.blockIndex}"]`) ?? null
        blockEl?.scrollIntoView({ block: 'center', behavior: 'smooth' })
        pendingAnnotationRef.current = null
      }
    },
    [chapters, jumpToChapterRef]
  )

  const jumpToSearchHit = useCallback(
    (hit: { chapterIndex: number; offset: number }) => {
      pendingSearchRef.current = { chapterIndex: hit.chapterIndex, offset: hit.offset }
      if (hit.chapterIndex !== currentIndexRef.current) {
        jumpToChapterRef.current(hit.chapterIndex)
      } else {
        const loaded = chapters.find((item) => item.result.index === hit.chapterIndex)
        const block = loaded === undefined ? null : locateNovelOffset(loaded.result.blocks, hit.offset)
        if (block === null) return
        const chapterEl = scrollRef.current?.querySelector<HTMLElement>(
          `[data-novel-chapter="${hit.chapterIndex}"]`
        )
        const blockEl =
          chapterEl?.querySelector<HTMLElement>(`[data-novel-block="${block.blockIndex}"]`) ?? null
        blockEl?.scrollIntoView({ block: 'center', behavior: 'smooth' })
        if (blockEl !== null) flashSearchTarget(blockEl)
        pendingSearchRef.current = null
      }
    },
    [chapters]
  )

  const startTtsFromMenu = useCallback(() => {    const menu = ttsMenu
    if (menu === null) return
    setTtsMenu(null)
    if (
      menu.chapterIndex === currentIndexRef.current &&
      activeChapterBlocks !== null &&
      activeChapter?.result.index === menu.chapterIndex
    ) {
      tts.startAt(menu.blockIndex, menu.charOffset)
      return
    }
    pendingTtsStartRef.current = menu
    if (menu.chapterIndex !== currentIndexRef.current) jumpToChapter(menu.chapterIndex)
  }, [activeChapter?.result.index, activeChapterBlocks, jumpToChapter, tts, ttsMenu])

  useEffect(() => {
    const pending = pendingTtsStartRef.current
    if (pending === null) return
    if (activeChapterBlocks === null) return
    if (activeChapter?.result.index !== pending.chapterIndex) return
    pendingTtsStartRef.current = null
    tts.startAt(pending.blockIndex, pending.charOffset)
  }, [activeChapter?.result.index, activeChapterBlocks, tts])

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

  /* ---------------------------- 渲染 ---------------------------- */
  const percent =
    totalChapters > 0
      ? Math.round(Math.min(100, Math.max(0, ((currentIndex + 1) / totalChapters) * 100)))
      : 0

  const registerChapterEl = useCallback(
    (index: number, node: HTMLDivElement | null): void => {
      if (node === null) chapterElsRef.current.delete(index)
      else chapterElsRef.current.set(index, node)
    },
    []
  )

  let body: JSX.Element
  if (opening) {
    body = (
      <div className="pt-2">
        <ChapterSkeleton tokens={tokens} />
      </div>
    )
  } else if (openError) {
    body = (
      <ReaderNotice
        tokens={tokens}
        title={t('reader.toast.open-failed')}
        detail={openError}
        onRetry={() => setOpenAttempt((value) => value + 1)}
        onBack={onExit}
      />
    )
  } else if (meta && totalChapters === 0) {
    body = (
      <ReaderNotice
        tokens={tokens}
        title={t('novel.no-chapters.title')}
        detail={t('novel.no-chapters.desc')}
        onBack={onExit}
      />
    )
  } else if (chapterError) {
    body = (
      <ReaderNotice
        tokens={tokens}
        title={t('novel.chapter.load-failed')}
        detail={chapterError}
        onRetry={() => {
          const target = failedIndex
          setChapterError(null)
          if (target !== null) jumpToChapter(target)
        }}
        onBack={exit}
      />
    )
  } else if (chapters.length === 0) {
    body = (
      <div className="pt-2">
        <ChapterSkeleton tokens={tokens} />
      </div>
    )
  } else if (flow === 'paged') {
    /**
     * 左右翻页：一次只挂当前章，整章按列排进横向容器。
     * 只渲染一章是刻意的 —— 多章混排会让「第几页 / 共几页」失去意义，
     * 章与章之间的翻页由 flipPage 负责跳章。
     */
    const chapter =
      chapters.find((item) => item.result.index === currentIndex) ?? chapters[0]!
    body = (
      <div
        key={chapter.result.index}
        ref={(node) => registerChapterEl(chapter.result.index, node)}
        data-testid="novel-paged-page"
        data-novel-chapter={chapter.result.index}
      >
        <h1
          data-testid="novel-chapter-title"
          style={{
            fontSize: `${fontSize + 4}px`,
            fontWeight: 600,
            lineHeight: 1.45,
            margin: 0,
            // 逻辑属性：竖排下标题的段后距落在左侧而不是下方
            marginBlockEnd: '1.2em',
            textIndent: 0,
            ...novelDirectionStyle(novelDirection),
            ...novelChapterTitleStyle(novelDirection, tokens.bg)
          }}
        >
          {chapter.result.title}
        </h1>
        <NovelChapterBody
          bookId={book.id}
          chapterIndex={chapter.result.index}
          blocks={chapter.result.blocks}
          tokens={tokens}
          fontSize={fontSize}
          fontFamily={bodyFontFamily}
          lineHeight={bodyLineHeight}
          direction={novelDirection}
          bionic={layout.bionic}
          focusMode={layout.focusMode}
          focusActiveBlock={focusTarget?.block ?? null}
          focusActiveChapter={focusTarget?.chapter ?? null}
          annotations={annotations.filter((item) => item.chapterIndex === chapter.result.index)}
          onAnnotationClick={() => { setRightOpen(false); setLeftTab('annotations'); setLeftOpen(true) }}
        />
      </div>
    )
  } else {
    body = (
      <>
        {chapters.map((chapter) => {
          const blocks = chapter.result.blocks.slice(0, chapter.visibleBlocks)
          const remaining = chapter.result.blocks.length - blocks.length
          return (
            <div
              key={chapter.result.index}
              ref={(node) => registerChapterEl(chapter.result.index, node)}
              data-novel-chapter={chapter.result.index}
            >
              {/*
                * 章节标题是方向设置的第二个落点（第一个是 NovelChapterBody 的根 div）。
                * 只在这两处加，不加在章节外层 div / 内容包裹层 / 滚动容器上：
                *  - 章节外层 div 里含「继续加载本章剩余内容」按钮，
                *    内容包裹层里含底部分页按钮（上一章/目录/下一章，justify-between），
                *    rtl 会把它们的顺序反过来；
                *  - 滚动容器加 rtl 会翻掉横向原点（见 NovelChapter.tsx 的注释）。
                */}
              <h1
                data-testid="novel-chapter-title"
                style={{
                  fontSize: `${fontSize + 4}px`,
                  fontWeight: 600,
                  lineHeight: 1.45,
                  marginBottom: '1.2em',
                  textIndent: 0,
                  ...novelDirectionStyle(novelDirection),
                  ...novelChapterTitleStyle(novelDirection, tokens.bg)
                }}
              >
                {chapter.result.title}
              </h1>
              <NovelChapterBody
                bookId={book.id}
                chapterIndex={chapter.result.index}
                blocks={blocks}
                tokens={tokens}
                fontSize={fontSize}
                fontFamily={bodyFontFamily}
                lineHeight={bodyLineHeight}
                direction={novelDirection}
                bionic={layout.bionic}
                focusMode={layout.focusMode}
                focusActiveBlock={focusTarget?.block ?? null}
                focusActiveChapter={focusTarget?.chapter ?? null}
                annotations={annotations.filter((item) => item.chapterIndex === chapter.result.index)}
                onAnnotationClick={() => { setRightOpen(false); setLeftTab('annotations'); setLeftOpen(true) }}
              />

              {remaining > 0 ? (
                <button
                  type="button"
                  onClick={() => expandChapter(chapter.result.index)}
                  className="mx-auto mt-6 flex h-10 items-center rounded-full px-5 text-callout font-medium transition-opacity hover:opacity-80"
                  style={{ background: tokens.control, color: tokens.text }}
                >
                  {t('novel.load-more', { remaining: remaining })}</button>
              ) : null}
            </div>
          )
        })}

        {/* 末尾提示：到头了才显示，否则滚动会自动接上 */}
        {chapters[chapters.length - 1]?.result.index === totalChapters - 1 ? (
          <p
            className="mt-12 border-t pt-6 text-center text-footnote"
            style={{ borderColor: tokens.line, color: tokens.sub }}
          >
            {t('novel.last-chapter')}</p>
        ) : (
          <div className="mt-8 flex justify-center" aria-hidden>
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-transparent" style={{ borderTopColor: tokens.sub }} />
          </div>
        )}

        <div
          className="mt-12 flex items-center justify-between gap-2 border-t pt-6"
          style={{ borderColor: tokens.line }}
        >
          <button
            type="button"
            disabled={currentIndex <= 0}
            onClick={() => jumpToChapter(currentIndex - 1)}
            className="flex h-9 items-center gap-1 rounded-full px-3 text-callout font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35"
            style={{ color: tokens.text }}
          >
            <ChevronLeftIcon size={14} />
            {t('novel.prev-chapter')}</button>
          <button
            type="button"
            onClick={() => { setRightOpen(false); setLeftTab('toc'); setLeftOpen(true) }}
            className="flex h-9 items-center rounded-full px-4 text-callout font-medium transition-opacity hover:opacity-75"
            style={{ background: tokens.control, color: tokens.text }}
          >
            {t('reader.panel.toc')}</button>
          <button
            type="button"
            disabled={currentIndex >= totalChapters - 1}
            onClick={() => jumpToChapter(currentIndex + 1)}
            className="flex h-9 items-center gap-1 rounded-full px-3 text-callout font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35"
            style={{ color: tokens.text }}
          >
            {t('novel.next-chapter')}<ChevronRightIcon size={14} />
          </button>
        </div>

        <p className="mt-6 text-center text-caption" style={{ color: tokens.sub }}>
          {t('novel.hint')}</p>
      </>
    )
  }

  const leftPanelTabs: ReadonlyArray<{ key: NovelLeftTab; label: string; testId: string }> = [
    { key: 'toc', get label() { return t('reader.panel.toc') }, testId: 'novel-nav-tab-toc' },
    { key: 'annotations', get label() { return t('annotations.panel-title') }, testId: 'novel-nav-tab-annotations' },
    { key: 'search', get label() { return t('novel.search') }, testId: 'novel-nav-tab-search' }
  ]
  const rightPanelTabs: ReadonlyArray<{ key: NovelRightTab; label: string; testId: string }> = [
    { key: 'display', get label() { return t('reader.panel.display') }, testId: 'novel-right-tab-display' },
    { key: 'ai', get label() { return t('ai.title') }, testId: 'novel-right-tab-ai' },
    { key: 'dictionary', get label() { return t('dictionary.title') }, testId: 'novel-right-tab-dictionary' },
    { key: 'audio', get label() { return t('audio.title') }, testId: 'novel-right-tab-audio' },
    ...(moreExtras
      ? [
          { key: 'mindmap' as const, get label() { return t('mindmap.title') }, testId: 'novel-right-tab-mindmap' },
          { key: 'translate' as const, get label() { return t('batch-translate.title') }, testId: 'novel-right-tab-translate' }
        ]
      : [])
  ]

  const leftPanelBody =
    leftTab === 'toc' ? (
      <NovelTocContent
        chapters={meta?.chapters ?? []}
        current={currentIndex}
        tokens={tokens}
        onSelect={(index) => {
          setLeftOpen(false)
          jumpToChapter(index)
        }}
      />
    ) : leftTab === 'annotations' ? (
      <NovelAnnotationsPanel
        embedded
        annotations={annotations}
        tokens={tokens}
        onClose={() => setLeftOpen(false)}
        onJump={jumpToAnnotation}
        onDelete={(id) => void removeAnnotation(id)}
        onUpdateNote={(id, note) => void updateAnnotationNote(id, note)}
      />
    ) : (
      <NovelSearchPanel
        embedded
        bookId={book.id}
        tokens={tokens}
        onClose={() => setLeftOpen(false)}
        onJump={jumpToSearchHit}
      />
    )

  const settingsPanelBody = (
    <NovelSettingsPanel
      open
      embedded
      tokens={tokens}
      fontSize={fontSize}
      fontDraft={fontDraft}
      direction={novelDirection}
      textAlign={textAlign}
      verticalAlign={verticalAlign}
      theme={theme}
      pageTurn={novelPageTurn}
      layout={layout}
      doubleActive={doubleActive}
      rulerEnabled={rulerEnabled}
      ttsPluginActive={ttsPluginActive}
      tts={tts}
      onClose={() => setRightOpen(false)}
      onFontDraft={setFontDraft}
      onCommitFontDraft={commitFontDraft}
      onNudgeFontSize={nudgeFontSize}
      onApplyFontSize={applyFontSize}
      onApplyDirection={applyDirection}
      onApplyTextAlign={applyTextAlign}
      onApplyVerticalAlign={applyVerticalAlign}
      onApplyFontFamily={applyFontFamily}
      customFonts={customFonts}
      onApplyCustomFont={(next) => applyLayout({ customFontId: next })}
      onApplyLineSpacing={applyLineSpacing}
      onApplyPageMargin={applyPageMargin}
      onApplySpread={applySpread}
      onApplyBionic={applyBionic}
      onApplyFocusMode={applyFocusMode}
      onToggleReadingRuler={toggleReadingRuler}
      onApplyTheme={applyTheme}
      onApplyPageTurn={applyNovelPageTurn}
    />
  )

  const rightPanelBody =
    rightTab === 'display' ? (
      settingsPanelBody
    ) : rightTab === 'ai' ? (
      <AiPanel
        embedded
        bookTitle={book.title}
        bookId={book.id}
        initial={aiRequest ?? { mode: 'ask', chapterTitle: meta?.chapters[currentIndex]?.title }}
        chapters={meta?.chapters.map((chapter) => ({ index: chapter.index, title: chapter.title }))}
        initialChapterIndex={currentIndex}
        loadChapterText={async (index) => {
          const chapter = await window.reader.novel.chapter(book.id, index)
          return chapter.blocks.map((block) => block.text.trim()).filter((text) => text.length > 0).join('\n\n')
        }}
        loadBookText={async () => {
          const text = await window.reader.novel.bookText(book.id)
          return {
            text: text.text,
            label: text.truncated
              ? t('ai.scope.book-truncated', { chapters: text.chapters, total: text.totalChapters })
              : t('ai.scope.book', { chapters: text.chapters, total: text.totalChapters })
          }
        }}
        chapterText={activeChapterBlocks?.map((block) => block.text.trim()).filter((text) => text.length > 0).join('\n\n')}
        onClose={() => {
          setAiRequest(null)
          setRightOpen(false)
        }}
      />
    ) : rightTab === 'dictionary' ? (
      <DictionaryPanel
        embedded
        initialQuery={dictionaryQuery ?? ''}
        sentence={dictionarySentence}
        bookTitle={book.title}
        chapterTitle={meta?.title}
        onClose={() => {
          setDictionaryQuery(null)
          setRightOpen(false)
        }}
      />
    ) : rightTab === 'audio' ? (
      <AudioHub
        open
        embedded
        bookId={book.id}
        bookTitle={book.title}
        tokens={tokens}
        currentIndex={currentIndex}
        chapterTitle={activeChapter?.result.title ?? meta?.chapters[currentIndex]?.title ?? ''}
        overlayCues={activeChapter?.result.overlay ?? []}
        overlayChapters={meta?.overlayChapters ?? []}
        onClose={() => setRightOpen(false)}
        onJumpChapter={jumpToChapter}
      />
    ) : rightTab === 'mindmap' ? (
      <MindMapDialog
        embedded
        bookTitle={book.title}
        chapterTitle={activeChapter?.result.title ?? ''}
        chapterText={activeChapterBlocks?.map((block) => block.text.trim()).filter((text) => text.length > 0).join('\n\n') ?? ''}
        onClose={() => setRightOpen(false)}
      />
    ) : (
      <BatchTranslateDialog
        embedded
        bookId={book.id}
        bookTitle={book.title}
        chapters={meta?.chapters.map((chapter) => ({ index: chapter.index, title: chapter.title })) ?? []}
        initialIndex={currentIndex}
        budgetChars={useAppStore.getState().translationBudgetChars}
        model={useAppStore.getState().aiModel}
        loadChapterText={async (index) => {
          const chapter = await window.reader.novel.chapter(book.id, index)
          return chapter.blocks.map((block) => block.text.trim()).filter((text) => text.length > 0).join('\n\n')
        }}
        onClose={() => setRightOpen(false)}
      />
    )

  // 翻页浮条 / HUD 翻页组的出现条件（与 classic 原内联条件一致）。
  const pagedBarAvailable = flow === 'paged' && !opening && !openError && chapters.length > 0

  // classic 顶栏与 HUD 指令条共用同一批 state / handler，避免两套行为漂移。
  const topBarProps: NovelTopBarProps = {
    tokens,
    theme,
    bookId: book.id,
    bookTitle: book.title,
    totalChapters,
    currentIndex,
    percent,
    flow,
    flowLocked: verticalWriting,
    pagedPage,
    pagedPages,
    opening,
    autoRead,
    settingsOpen,
    annotationsOpen,
    annotationCount: annotations.length,
    audioOpen,
    audioAvailable:
      activeChapter?.result.overlay !== undefined || (meta?.overlayChapters?.length ?? 0) > 0,
    onToggleAudio: () => {
      setLeftOpen(false)
      setRightTab('audio')
      setRightOpen((value) => (rightTab === 'audio' ? !value : true))
    },
    onExit: exit,
    onOpenToc: () => {
      // 面板开合会改正文宽；先把当前逻辑页钉住，页码不因伸缩而跳。
      pagedPreserveRef.current = pagedPageRef.current
      setRightOpen(false)
      setLeftTab('toc')
      setLeftOpen(true)
    },
    onToggleAnnotations: () => {
      setRightOpen(false)
      setLeftTab('annotations')
      setLeftOpen((value) => (leftTab === 'annotations' ? !value : true))
    },
    onOpenSearch: () => {
      setRightOpen(false)
      setLeftTab('search')
      setLeftOpen(true)
    },
    aiEnabled,
    onOpenAi: () => {
      setLeftOpen(false)
      setAiRequest({ mode: 'ask', chapterTitle: meta?.chapters[currentIndex]?.title })
      setRightTab('ai')
      setRightOpen(true)
    },
    onApplyFlow: applyFlow,
    onToggleSettings: () => {
      setLeftOpen(false)
      pagedPreserveRef.current = pagedPageRef.current
      setRightTab('display')
      setRightOpen((value) => (rightTab === 'display' ? !value : true))
    },
    onMoreOpenChange: setMoreExtras,
    onOpenMindMap: () => {
      setLeftOpen(false)
      setMoreExtras(true)
      setRightTab('mindmap')
      setRightOpen(true)
    },
    onOpenTranslate: () => {
      setLeftOpen(false)
      setMoreExtras(true)
      setRightTab('translate')
      setRightOpen(true)
    }
  }

  return (
    <div
      ref={readerRootRef}
      className="relative isolate flex h-full flex-col overflow-hidden"
      data-lp-reader-book={book.id}
      data-lp-reader-kind="novel"
      data-lp-reader-page={currentIndex}
      data-lp-novel-flow={flow}
      data-lp-novel-writing={verticalWriting ? 'vertical' : 'horizontal'}
      data-lp-novel-page={pagedPage}
      data-lp-novel-pages={pagedPages}
      data-lp-novel-spread={layout.spread}
      data-lp-novel-double={doubleActive ? 'true' : 'false'}
      data-lp-novel-font={layout.fontFamily}
      data-lp-novel-line-spacing={layout.lineSpacing}
      data-lp-novel-page-margin={layout.pageMargin}
      data-lp-novel-bionic={layout.bionic ? 'true' : 'false'}
      data-lp-novel-focus={layout.focusMode ? 'true' : 'false'}
      data-lp-novel-ruler={rulerEnabled ? 'true' : 'false'}
      data-lp-novel-chrome={chromeVisible ? 'visible' : 'hidden'}
      data-lp-reader-chrome={
        leftOpen || rightOpen
          ? 'panel'
          : chromeVisible
            ? 'tools'
            : 'immersive'
      }
      data-novel-theme={theme}
      style={{ background: tokens.bg, color: tokens.text }}
    >
      <div
        className={cn(
          'shrink-0 transition-opacity duration-300',
          // 翻页内核靠 `clientHeight` 算页高：顶栏若从流里消失，隐藏那一刻会重排全书，
          // 页码与版心全变。paged 只做透明占位，滚动模式才真正让出高度。
          !chromeVisible && flow !== 'paged' && 'hidden'
        )}
        style={{
          opacity: flow === 'paged' && !chromeVisible ? 0 : 1,
          pointerEvents: flow === 'paged' && !chromeVisible ? 'none' : 'auto'
        }}
      >
        {readerHud ? (
          <NovelHudBar
            {...topBarProps}
            pagedAvailable={pagedBarAvailable}
            onPrevPage={() => {
              autoRead.notifyUserAction()
              flipPage(-1)
            }}
            onNextPage={() => {
              autoRead.notifyUserAction()
              flipPage(1)
            }}
          />
        ) : (
          <NovelTopBar {...topBarProps} />
        )}
      </div>

      {ttsMenu !== null ? (
        <NovelTtsMenu
          tokens={tokens}
          menu={ttsMenu}
          onClose={() => setTtsMenu(null)}
          onStartHere={startTtsFromMenu}
        />
      ) : null}

      <div className="flex min-h-0 flex-1">
        {leftOpen ? (
          <ReaderPanelHost<NovelLeftTab>
            side="left"
            title={t('reader.panel.navigate')}
            closeLabel={t('reader.panel.collapse')}
            onClose={() => setLeftOpen(false)}
            testId="reader-left-panel"
            tabs={leftPanelTabs}
            activeTab={leftTab}
            onTabChange={setLeftTab}
            pinned={pinnedLeft}
            pinLabel={t('reader.panel.pin')}
            onTogglePin={() => setPinnedLeft((value) => !value)}
            footer={
              <span data-testid="reader-left-footer">
                {t('reader.panel.progress', { PERCENT: percent, READ: currentIndex + 1, TOTAL: totalChapters })}
              </span>
            }
            scroll={false}
          >
            {leftPanelBody}
          </ReaderPanelHost>
        ) : null}
      <div
        ref={scrollRef}
        data-testid="novel-scroller"
        onScroll={handleScroll}
        onContextMenu={handleContextMenu}
        onMouseUp={handleSelectionEnd}
        onPointerDown={(event) => {
          novelTouch.bind.onPointerDown(event)
          handlePagedPointerDown(event)
        }}
        onPointerMove={(event) => {
          novelTouch.bind.onPointerMove(event)
          handleReaderPointerMove(event)
        }}
        onPointerUp={(event) => {
          novelTouch.bind.onPointerUp(event)
          handlePagedPointerUp(event)
        }}
        onPointerCancel={(event) => {
          novelTouch.bind.onPointerCancel(event)
          handlePagedPointerCancel()
        }}
        onPointerLeave={() => {
          if (layout.focusMode) applyFocusTarget(null)
        }}
        onClickCapture={(event) => {
          if (!suppressTapRef.current) return
          event.preventDefault()
          event.stopPropagation()
        }}
        className={cn(
          'relative z-0 min-h-0 flex-1 overscroll-contain',
          flow === 'paged' ? 'overflow-hidden' : 'overflow-y-auto',
          theme === 'dark' && 'lp-dark-scroll'
        )}
        style={{
          scrollbarColor: tokens.line,
          scrollBehavior: 'auto',
          ...(flow === 'paged'
            ? { scrollbarWidth: 'none' as const, touchAction: 'none' as const }
            : { touchAction: 'pan-y' as const })
        }}
      >
        {flow === 'paged' ? (
          /*
           * 三层结构，缺一不可：
           *   1. 舞台：transform 平移，第 p 页 = -p × 视口宽；
           *   2. 页边层：左右各 24 / 上下 32 的 padding；
           *   3. 列容器：**宽度必须等于列宽**（视口宽 − 48），
           *      否则多列布局会把列拉伸到容器内容宽，步长就不再是视口宽。
           *
           * 竖排（vrtl）走的是另一套几何：页边层设 `writing-mode: vertical-rl`，
           * 行流容器不设任何 column-*（Chromium 的 vertical-rl 不做横向分栏，
           * 设了 column-width 反而会把内容排成「向下换行」的横条），
           * 段落自带整列、向左依次排开，页界按段落对齐（见 verticalPageOffsets）。
           */
          <div
            ref={pagedStageRef}
            data-testid="novel-content"
            data-lp-paged-stage="true"
            style={{ height: '100%', width: '100%', willChange: 'transform' }}
          >
            {verticalWriting ? (
              <div
                data-testid="novel-vertical-flow"
                data-writing-mode="vertical-rl"
                style={{
                  height: '100%',
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: `${margin.pad}px`,
                  writingMode: 'vertical-rl'
                }}
              >
                <div
                  ref={pagedContentRef}
                  key="vertical-flow"
                  style={{ height: '100%', width: '100%', textAlign, overflowWrap: 'break-word' }}
                >
                  {body}
                </div>
              </div>
            ) : (
              <div style={{ height: '100%', boxSizing: 'border-box', padding: `32px ${margin.pad}px` }}>
                <div
                  ref={pagedContentRef}
                  /*
                   * Chromium 在容器宽度不变、只改 column-width（单页 1272 → 双页 612）时，
                   * 可能沿用旧的列数，把内容仍按一列排。换 key 让列容器重挂载，
                   * 首帧就以新列宽参与布局，切单/双页立刻生效。
                   */
                  key={doubleActive ? 'spread-double' : 'spread-single'}
                  style={{
                    height: '100%',
                    width: pagedWidth > 0 ? `${pagedWidth - margin.pad * 2}px` : '100%',
                    columnWidth: columnWidth > 0 ? `${columnWidth}px` : undefined,
                    columnGap: `${columnGap}px`,
                    columnFill: 'auto',
                    overflowWrap: 'break-word',
                    // 阅读菜单里的「版式」：左右翻页也按用户的对齐偏好排
                    textAlign
                  }}
                >
                  {body}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div
            data-testid="novel-content"
            className="mx-auto flex min-h-full w-full flex-col pb-16 pt-8"
            style={{
              maxWidth: margin.scrollMax,
              paddingLeft: margin.pad,
              paddingRight: margin.pad,
              textAlign,
              justifyContent: verticalAlign === 'center' ? 'center' : 'flex-start'
            }}
          >
            {body}
          </div>
        )}
      </div>

        {rightOpen ? (
          <ReaderPanelHost<NovelRightTab>
            side="right"
            title={t('reader.settings')}
            closeLabel={t('reader.panel.collapse')}
            onClose={() => setRightOpen(false)}
            testId="reader-right-panel"
            tabs={rightPanelTabs}
            activeTab={rightTab}
            onTabChange={setRightTab}
            pinned={pinnedRight}
            pinLabel={t('reader.panel.pin')}
            onTogglePin={() => setPinnedRight((value) => !value)}
            scroll={rightTab === 'display'}
          >
            {rightPanelBody}
          </ReaderPanelHost>
        ) : null}
      </div>

      {rulerEnabled ? (
        <div
          ref={rulerElRef}
          data-testid="novel-reading-ruler"
          aria-hidden
          className="pointer-events-none absolute inset-x-0 z-10"
          style={{
            // top 由 pointermove 的 rAF 合帧直写（见 handleReaderPointerMove），
            // 这里不能再由 React 托管，否则每次重渲染都会把直写的值覆盖掉。
            height: `${READING_RULER_HEIGHT}px`,
            background:
              theme === 'dark' ? 'rgba(255, 214, 102, 0.10)' : 'rgba(250, 204, 21, 0.16)',
            borderTop: `1px solid ${tokens.line}`,
            borderBottom: `1px solid ${tokens.line}`,
            mixBlendMode: theme === 'dark' ? 'screen' : 'multiply',
            transition: 'top 60ms linear'
          }}
        />
      ) : null}

      {!readerHud && pagedBarAvailable ? (
        <NovelPagedBar
          tokens={tokens}
          page={pagedPage}
          pages={pagedPages}
          chapterIndex={currentIndex}
          visible={chromeVisible}
          onPrev={() => {
            autoRead.notifyUserAction()
            flipPage(-1)
          }}
          onNext={() => {
            autoRead.notifyUserAction()
            flipPage(1)
          }}
        />
      ) : null}

      {selectionDraft !== null && noteComposer === null ? (
        <div
          data-testid="novel-selection-toolbar"
          onMouseDown={(event) => event.preventDefault()}
          className="fixed z-50 flex items-center gap-1 rounded-pill border-2 border-ink-900 bg-surface px-2 py-1.5 text-ink-900 shadow-hard"
          style={{
            left: selectionDraft.x,
            top: selectionDraft.y
          }}
        >
          {ANNOTATION_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={t(`annotations.color.${color}`)}
              title={t(`annotations.color.${color}`)}
              onClick={() => void saveAnnotation('highlight', color)}
              className="h-5 w-5 rounded-full border-2 border-ink-900 transition-transform hover:scale-110"
              style={{
                background:
                  color === 'yellow'
                    ? '#facc15'
                    : color === 'green'
                      ? '#4ade80'
                      : color === 'blue'
                        ? '#60a5fa'
                        : color === 'pink'
                          ? '#f472b6'
                          : '#a78bfa'
              }}
            />
          ))}
          <span className="mx-0.5 h-4 w-px bg-ink-900/15" />
          <button
            type="button"
            onClick={() => void saveAnnotation('underline', 'blue')}
            className="h-6 rounded-pill px-2 text-footnote font-medium underline hover:bg-cream"
          >
            {t('annotations.underline')}
          </button>
          <button
            type="button"
            onClick={() => setNoteComposer({ draft: selectionDraft, note: '' })}
            className="h-6 rounded-pill border-2 border-ink-900 bg-surface px-2 text-footnote font-medium text-ink-900 hover:bg-cream"
          >
            {t('annotations.add-note')}
          </button>
          <span className="mx-0.5 h-4 w-px bg-ink-900/15" />
          <button
            type="button"
            data-testid="novel-selection-excerpt"
            onClick={() => {
              setExcerptDraft(selectionDraft)
              setSelectionDraft(null)
            }}
            className="h-6 rounded-pill border-2 border-ink-900 bg-surface px-2 text-footnote font-medium text-ink-900 hover:bg-cream"
          >
            {t('excerpt.action')}
          </button>
          <span className="mx-0.5 h-4 w-px bg-ink-900/15" />
          <button
            type="button"
            data-testid="novel-selection-dictionary"
            onClick={() => {
              setDictionaryQuery(selectionDraft.quote)
              setLeftOpen(false)
              setRightTab('dictionary')
              setRightOpen(true)
              setDictionarySentence(selectionDraft.quote)
              setSelectionDraft(null)
            }}
            className="h-6 rounded-pill border-2 border-ink-900 bg-surface px-2 text-footnote font-medium text-ink-900 hover:bg-cream"
          >
            {t('dictionary.title')}
          </button>
          {aiEnabled ? (
            <>
              <button
                type="button"
                data-testid="novel-selection-translate"
                onClick={() => {
                  setLeftOpen(false)
                  setRightTab('ai')
                  setRightOpen(true)
                  setAiRequest({
                    mode: 'translate',
                    quote: selectionDraft.quote,
                    chapterTitle: selectionDraft.chapterTitle
                  })
                  setSelectionDraft(null)
                }}
                className="h-6 rounded-pill border-2 border-ink-900 bg-surface px-2 text-footnote font-medium text-ink-900 hover:bg-cream"
              >
                {t('ai.mode.translate')}
              </button>
              <button
                type="button"
                data-testid="novel-selection-summarize"
                onClick={() => {
                  setLeftOpen(false)
                  setRightTab('ai')
                  setRightOpen(true)
                  setAiRequest({
                    mode: 'summarize',
                    quote: selectionDraft.quote,
                    chapterTitle: selectionDraft.chapterTitle
                  })
                  setSelectionDraft(null)
                }}
                className="h-6 rounded-pill border-2 border-ink-900 bg-surface px-2 text-footnote font-medium text-ink-900 hover:bg-cream"
              >
                {t('ai.mode.summarize')}
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {noteComposer !== null ? (
        <div
          data-testid="novel-note-composer"
          className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/35 p-6"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setNoteComposer(null)
          }}
        >
          <div className="w-[430px] max-w-full rounded-dialog border-2 border-ink-900 bg-surface p-4 text-ink-900 shadow-hard-lg">
            <p className="mb-1 text-footnote font-medium">{t('annotations.add-note')}</p>
            <p className="mb-2 line-clamp-2 text-footnote text-ink-500">
              {noteComposer.draft.quote}
            </p>
            <textarea
              autoFocus
              rows={4}
              value={noteComposer.note}
              onChange={(event) =>
                setNoteComposer((current) =>
                  current === null ? null : { ...current, note: event.target.value }
                )
              }
              placeholder={t('annotations.note-placeholder')}
              className="w-full resize-none rounded-control border-2 border-ink-900/20 bg-cream p-2.5 text-footnote text-ink-900 outline-none focus:border-ink-900"
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNoteComposer(null)}
                className="rounded-pill border-2 border-ink-900 bg-surface px-3 py-1.5 text-footnote text-ink-900 hover:bg-cream"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={annotationBusy}
                onClick={() => void saveAnnotation('note', 'yellow', noteComposer.note)}
                className="rounded-pill border-2 border-ink-900 bg-accent px-3 py-1.5 text-footnote font-semibold text-accent-contrast disabled:opacity-45"
              >
                {annotationBusy ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {excerptDraft !== null ? (
        <ExcerptCardDialog
          bookTitle={book.title}
          chapterTitle={excerptDraft.chapterTitle}
          quote={excerptDraft.quote}
          onClose={() => setExcerptDraft(null)}
        />
      ) : null}

      {/* 跨书连续的边界提示（REQ-05.5 / 05.8） */}
      <EdgeHintBar
        hint={continuous.edgeHint}
        onContinue={(direction) => continuous.continueWholeQueue(direction)}
      />
    </div>
  )
}

