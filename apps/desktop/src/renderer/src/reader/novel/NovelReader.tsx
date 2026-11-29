import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AUTO_READ_MIN_INTERVAL_MS,
  clampNovelFontSize,
  nextNovelScrollTop,
  trackAutoReadStall,
  NOVEL_FONT_MAX,
  NOVEL_FONT_MIN,
  PAGE_TURN_ANIMATIONS,
  type PageTurnAnimation,
  type AutoReadAdvanceResult,
  type AutoReadStallState
} from '@reader/core'
import type { BookItem, NovelDirection } from '@reader/core'
import type { NovelChapterResult, NovelOpenResult } from '../../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { BookIcon, ChevronLeftIcon, ChevronRightIcon, InfoIcon } from '@/components/icons'
import { NovelChapterBody } from './NovelChapter'
import { NovelTocDrawer } from './NovelToc'
import { readableError } from '../shared/hooks'
import { AutoReadControl, useAutoRead } from '../shared/autoRead'
import { useNovelTts } from './useNovelTts'
import { playSimulatedTurn } from '../shared/pageTurnFx'
import {
  loadNovelFlow,
  loadNovelPageTurn,
  loadNovelTextAlign,
  loadNovelVerticalAlign,
  saveNovelFlow,
  saveNovelPageTurn,
  saveNovelTextAlign,
  saveNovelVerticalAlign,
  type NovelFlow
} from '../shared/preferences'
import { EdgeHintBar, useContinuousReading } from '../shared/useContinuousReading'
import {
  NOVEL_ALIGN_OPTIONS,
  NOVEL_DIRECTION_OPTIONS,
  NOVEL_FONT_SIZES,
  NOVEL_TOKENS,
  NOVEL_VERTICAL_OPTIONS,
  novelChapterTitleStyle,
  novelDirectionStyle,
  type NovelTextAlign,
  type NovelTheme,
  type NovelTokens,
  type NovelVerticalAlign
} from './novelTheme'

const BLOCK_SOFT_LIMIT = 800
const BLOCK_PAGE = 400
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
  { key: 'light', label: '浅色' },
  { key: 'sepia', label: '米黄' },
  { key: 'dark', label: '深色' }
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

/** 已渲染的一章：result + 当前展开到的段数（软限制用）。 */
interface LoadedChapter {
  result: NovelChapterResult
  visibleBlocks: number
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

/** 居中的说明 / 错误面板：打开失败、目录为空、章节失败共用。 */
function ReaderNotice({
  tokens,
  title,
  detail,
  onRetry,
  onBack
}: {
  tokens: NovelTokens
  title: string
  detail: string
  onRetry?: () => void
  onBack(): void
}): JSX.Element {
  return (
    <div className="flex flex-1 items-center justify-center px-6 py-16">
      <div
        className="w-full max-w-[380px] rounded-xl3 border p-6 text-center shadow-card"
        style={{ background: tokens.raised, borderColor: tokens.line }}
      >
        <div
          className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl"
          style={{ background: tokens.control, color: tokens.sub }}
        >
          <InfoIcon size={22} />
        </div>
        <h2 className="mt-3 text-[16px] font-semibold" style={{ color: tokens.text }}>
          {title}
        </h2>
        <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: tokens.sub }}>
          {detail}
        </p>
        <div className="mt-4 flex items-center justify-center gap-2">
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex h-9 items-center rounded-full px-4 text-[13px] font-medium"
              style={{ background: '#101014', color: '#fff' }}
            >
              重试
            </button>
          ) : null}
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-9 items-center gap-1 rounded-full px-4 text-[13px] font-medium transition-opacity hover:opacity-70"
            style={{
              border: `1px solid ${tokens.line}`,
              color: onRetry ? tokens.sub : tokens.text
            }}
          >
            <ChevronLeftIcon size={14} />
            返回书架
          </button>
        </div>
      </div>
    </div>
  )
}

function ChapterSkeleton({ tokens }: { tokens: NovelTokens }): JSX.Element {
  return (
    <div className="animate-pulse space-y-3" aria-hidden>
      <div className="h-6 w-2/5 rounded-full" style={{ background: tokens.control }} />
      {Array.from({ length: 8 }, (_, index) => (
        <div
          key={index}
          className="h-3.5 rounded-full"
          style={{ background: tokens.control, width: index % 3 === 2 ? '62%' : '100%' }}
        />
      ))}
    </div>
  )
}

function makeLoaded(result: NovelChapterResult): LoadedChapter {
  return {
    result,
    visibleBlocks:
      result.blocks.length > BLOCK_SOFT_LIMIT
        ? Math.min(BLOCK_PAGE, result.blocks.length)
        : result.blocks.length
  }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

export function NovelReader({ book, onExit, preferLast }: NovelReaderProps): JSX.Element {
  /*
   * 字号 / 主题 / 排版方向都来自 settings.json（经 appStore 单向流下来），
   * 不再用局部 state + localStorage：v5 的旧值由 appStore.load() 里
   * `migrateLegacyNovelPrefs()` 一次性搬进 settings.json，搬完就只有一个真值来源。
   *
   * 用选择器订阅而不是 `getState()`：改字号后面板高亮、正文大小都要立刻重渲染。
   */
  const theme = useAppStore((state) => state.novelTheme)
  const fontSize = useAppStore((state) => state.novelFontSize)
  const novelDirection = useAppStore((state) => state.novelDirection)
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
  const [flow, setFlow] = useState<NovelFlow>(loadNovelFlow)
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
  /** 翻页模式的视口宽度：列宽 = 视口宽 − 48，列间距 48，滚动步长恰好一屏 */
  const [pagedWidth, setPagedWidth] = useState(0)

  const [tocOpen, setTocOpen] = useState(false)
  const [ttsMenu, setTtsMenu] = useState<TtsMenuState | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  /**
   * 字号输入框的草稿。
   *
   * `null` = 未在编辑（输入框显示 store 里的真实字号）；
   * 非 null = 用户正在改，Enter / 失焦才提交，Esc 丢弃。
   * 不能用「受控 input 直接写 store」：那样输入 "4" 的瞬间就把正文缩成 4px，
   * 用户还得看完跳变才能继续打第二个字符。
   */
  const [fontDraft, setFontDraft] = useState<string | null>(null)

  const tokens = NOVEL_TOKENS[theme]

  const scrollRef = useRef<HTMLDivElement | null>(null)
  /** 阅读方式的最新值：滚动事件 / 定时推进都在渲染闭包之外读取 */
  const flowRef = useRef<'scroll' | 'paged'>(flow)
  flowRef.current = flow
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
  /**
   * 切换「从左向右读 / 从右向左读」时，物理列序会整体镜像。
   * 那一刻旧 scrollLeft 仍在旧坐标系里，滚动事件会把逻辑页号算反；
   * 用这两个 ref 把「切换前的逻辑页」护住，等布局测量完再落位。
   */
  const pagedPreserveRef = useRef<number | null>(null)
  const pagedDirChangingRef = useRef(false)
  pagedPageRef.current = pagedPage
  pagedPagesRef.current = pagedPages
  /** 返回上一章时落到最后一页（而不是开头） */
  const pagedLandLastRef = useRef(false)
  /** 打开 / 切章时要恢复的章内比例（0–1），翻页模式下换算成页号 */
  const pagedRestoreRatioRef = useRef<number | null>(null)
  /** 刚跳完章：自动阅读放过一拍，避免把新章第 1 页直接翻过去 */
  const pagedHoldRef = useRef(false)
  /** 左右翻页动画正在跑：期间不按 scrollLeft 回算页号 */
  const pagedAnimatingRef = useRef(false)
  const pagedAnimRafRef = useRef<number | null>(null)

  const stopPagedAnimation = useCallback((): void => {
    if (pagedAnimRafRef.current !== null) {
      window.cancelAnimationFrame(pagedAnimRafRef.current)
      pagedAnimRafRef.current = null
    }
    pagedAnimatingRef.current = false
  }, [])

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
  /** 右键朗读落在还没加载的章：等章回来后再从该块继续 */
  const pendingTtsStartRef = useRef<{ chapterIndex: number; blockIndex: number; charOffset: number } | null>(
    null
  )

  // 打开时只取一次：后续 store 里的 progress 更新不应触发重新打开
  const initialIndexRef = useRef(Math.max(0, book.progress?.pageIndex ?? 0))
  const initialOffsetRef = useRef(book.progress?.charOffset ?? 0)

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
      .then((result) => {
        if (cancelled) return
        setMeta(result)
        setOpening(false)
        const total = result.chapters.length
        if (total === 0) return
        // 跨书切到「上一本」且这本书没读过 → 落在最后一章（REQ-05.4）。
        // 有已存进度时一律用进度，绝不覆盖用户读到哪了。
        const landOnLast = preferLast === true && book.progress == null
        const initial = landOnLast
          ? total - 1
          : Math.min(Math.max(0, initialIndexRef.current), total - 1)
        currentIndexRef.current = initial
        setCurrentIndex(initial)
        // 记录「上次读的位置」：等首章渲染完成后滚过去
        pendingTargetRef.current = {
          index: initial,
          ratio: clamp01(initialOffsetRef.current / 1000)
        }
        pagedRestoreRatioRef.current = clamp01(initialOffsetRef.current / 1000)
        void loadChapterRef.current(initial)
          .then((chapter) => {
            if (cancelled) return
            setChapters([makeLoaded(chapter)])
          })
          .catch((error: unknown) => {
            if (cancelled) return
            setFailedIndex(initial)
            setChapterError(readableError(error, '本章加载失败'))
          })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setOpenError(readableError(error, '无法打开这本书'))
        setOpening(false)
      })

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, openAttempt])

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
    void useAppStore.getState().saveNovelProgress(book.id, {
      permille,
      pageIndex: index,
      charOffset: Math.round(clamp01(ratio) * 1000)
    })
  }, [book.id, locate, meta])

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current !== null) return
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null
      persistNow()
    }, SAVE_THROTTLE_MS)
  }, [persistNow])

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

      if (element.scrollTop < max - 0.5) {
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
   * 左右翻页下，竖向滚轮 = 上一页 / 下一页。
   *
   * 触控板横向滑动（deltaX 为主）仍交给原生 `overflow-x`，不劫持；
   * 400ms 锁定避免一次惯性滚动连翻好几页。自动阅读的「用户操作即停」
   * 由上面的 passive 监听负责，这里只管翻页。
   */
  const pagedWheelLockRef = useRef(0)
  useEffect(() => {
    const node = scrollRef.current
    if (node === null) return
    function onPagedWheel(event: WheelEvent): void {
      if (flowRef.current !== 'paged') return
      if (event.ctrlKey || event.deltaY === 0) return
      if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
      event.preventDefault()
      const now = performance.now()
      if (now - pagedWheelLockRef.current < 400) return
      pagedWheelLockRef.current = now
      pagedFlipRef.current(event.deltaY > 0 ? 1 : -1)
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
      // 翻页动画自己每帧在写 scrollLeft：此时回算页号只会拿到中间页
      if (pagedAnimatingRef.current) return
      if (flowRef.current === 'paged') {
        // 方向切换的落位帧还没写完：此时 scrollLeft 仍是旧坐标，算出来必反
        if (pagedDirChangingRef.current) return
        // 横向翻页：当前页只由 scrollLeft 决定，不参与章节定位 / 接章。
        // `pagedPage` 始终是**逻辑页**（0 = 本章第一屏）：rtl 下物理列序
        // 仍是左→右，但第一屏在最右列，所以要反过来映射。
        const step = Math.max(1, scroller.clientWidth)
        const pages = Math.max(1, pagedPagesRef.current)
        const physical = Math.min(
          Math.max(0, pages - 1),
          Math.max(0, Math.round(scroller.scrollLeft / step))
        )
        const next = pagedRtlRef.current ? pages - 1 - physical : physical
        setPagedPage(next)
        pagedPageRef.current = next
        scheduleSave()
        return
      }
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
          setChapterError(readableError(error, '本章加载失败'))
        })
    },
    [loadChapter, stopPagedAnimation, totalChapters]
  )

  /* ---------------------------- 左右翻页（2026-11-22） ---------------------------- */
  /**
   * 翻一页。
   *
   * 页宽 = 滚动容器可视宽（列宽 + 列间距的合计恰好一屏），所以翻页就是
   * `scrollLeft ± clientWidth`——不用算文本高度，也不用拆章节 DOM。
   * 章末：向后跳到下一章第 1 页；向前落到上一章最后一页。
   */
  const flipPage = useCallback(
    (direction: 1 | -1): AutoReadAdvanceResult => {
      const scroller = scrollRef.current
      if (scroller === null) return { ok: false, reason: 'end' }
      const step = Math.max(1, scroller.clientWidth)
      /*
       * 页数按「可滚到的最后一个整列」算，而不是 `ceil(scrollWidth / step)`：
       * 多列布局的 `scrollWidth` 含左右 padding，`ceil` 会多出 1 个滚不到的
       * 虚拟页。rtl 下这个多出来的页会让映射整体偏 1 页（第一屏落不到最右列）。
       */
      const lastPhysical = Math.max(
        0,
        Math.round((scroller.scrollWidth - step) / step)
      )
      const pages = lastPhysical + 1
      if (pages !== pagedPagesRef.current) {
        pagedPagesRef.current = pages
        setPagedPages(pages)
      }
      const rtl = pagedRtlRef.current
      const logical = Math.min(
        Math.max(0, pages - 1),
        Math.max(0, pagedPageRef.current)
      )
      /** 逻辑页 → 物理列：rtl 时第一屏在最右列（pages-1），向前翻是往左走 */
      const physicalOf = (value: number): number => (rtl ? pages - 1 - value : value)

      /**
       * 真正落地到某一页：三档动画都收敛到这里。
       *
       * `none` 直接写位置；`slide` 按 scrollLeft 的物理差值做 rAF 补间
       * （左右方向由差值符号自然决定，不额外传一个「左/右」参数）；
       * `fade` 瞬时切页，再在新页上叠 180ms 透明度过渡。
       */
      const landOnPage = (targetLogical: number): void => {
        const targetPage = physicalOf(targetLogical)
        const targetLeft = targetPage * step
        const from = scroller.scrollLeft
        stopPagedAnimation()
        setPagedPage(targetLogical)
        pagedPageRef.current = targetLogical

        if (novelPageTurn === 'slide' || novelPageTurn === 'simulate') {
          const duration =
            novelPageTurn === 'simulate' ? NOVEL_SIMULATE_MS : NOVEL_SLIDE_MS
          const delta = targetLeft - from
          if (Math.abs(delta) < 1) {
            scroller.scrollLeft = targetLeft
            return
          }
          if (novelPageTurn === 'simulate') {
            // 与漫画同口径：旧页克隆层卷走，scrollLeft 瞬时落到目标页
            playSimulatedTurn(scroller, delta, duration, () => {
              scroller.scrollLeft = targetLeft
              pagedAnimatingRef.current = false
            })
            return
          }
          pagedAnimatingRef.current = true
          const startedAt = performance.now()
          const stepFrame = (now: number): void => {
            const progress = Math.min(1, (now - startedAt) / duration)
            const eased = 1 - Math.pow(1 - progress, 3)
            scroller.scrollLeft = from + delta * eased
            if (progress < 1) {
              pagedAnimRafRef.current = window.requestAnimationFrame(stepFrame)
              return
            }
            pagedAnimRafRef.current = null
            pagedAnimatingRef.current = false
            scroller.scrollLeft = targetLeft
          }
          pagedAnimRafRef.current = window.requestAnimationFrame(stepFrame)
          return
        }

        scroller.scrollLeft = targetLeft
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
    [jumpToChapter, novelPageTurn, stopPagedAnimation, totalChapters]
  )

  /** 自动阅读的 advance 在 `flipPage` 之前定义，用 ref 桥接最新实现 */
  pagedFlipRef.current = flipPage

  const applyFlow = useCallback(
    (next: NovelFlow) => {
      setFlow(next)
      saveNovelFlow(next)
      // 切换渲染内核后从当前章重新落位：滚动的像素坐标系和翻页的列坐标系不通用
      if (flowRef.current !== next) {
        if (next === 'paged') {
          pagedPageRef.current = 0
          setPagedPage(0)
          pagedLandLastRef.current = false
        }
        jumpToChapter(currentIndexRef.current)
      }
    },
    [jumpToChapter]
  )

  /* ---------------------------- 翻页布局测量 ---------------------------- */
  useLayoutEffect(() => {
    if (flow !== 'paged') return
    const scroller = scrollRef.current
    if (scroller === null) return
    let frame = 0
    const measure = (): void => {
      const width = scroller.clientWidth
      if (width <= 0) return
      setPagedWidth((prev) => (Math.abs(prev - width) < 1 ? prev : width))
      const step = Math.max(1, width)
      const lastPhysical = Math.max(
        0,
        Math.round((scroller.scrollWidth - step) / step)
      )
      const pages = lastPhysical + 1
      const rtl = pagedRtlRef.current
      const physicalOf = (value: number): number => (rtl ? pages - 1 - value : value)
      pagedPagesRef.current = pages
      setPagedPages(pages)
      if (pagedPreserveRef.current !== null) {
        // 方向切换：沿用切换前的逻辑页，只换物理列
        const target = Math.min(pages - 1, Math.max(0, pagedPreserveRef.current))
        pagedPreserveRef.current = null
        scroller.scrollLeft = physicalOf(target) * step
        pagedPageRef.current = target
        setPagedPage(target)
        // 等这一帧的 scroll 事件走完再解除保护，否则它会把页号按旧坐标改掉
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            pagedDirChangingRef.current = false
          })
        })
        window.setTimeout(() => {
          pagedDirChangingRef.current = false
        }, 250)
      } else if (pagedRestoreRatioRef.current !== null) {
        const ratio = pagedRestoreRatioRef.current
        pagedRestoreRatioRef.current = null
        const target = Math.min(pages - 1, Math.round(ratio * (pages - 1)))
        scroller.scrollLeft = physicalOf(target) * step
        pagedPageRef.current = target
        setPagedPage(target)
      } else if (pagedLandLastRef.current) {
        pagedLandLastRef.current = false
        const target = pages - 1
        scroller.scrollLeft = physicalOf(target) * step
        pagedPageRef.current = target
        setPagedPage(target)
      } else {
        // 初始 / 换章后：`scroller.scrollLeft` 已被 jumpToChapter 置 0，
        // rtl 下 0 是逻辑最后一页 —— 必须按逻辑页号重新落位到正确的物理列。
        const logical = Math.min(pages - 1, Math.max(0, pagedPageRef.current))
        const left = physicalOf(logical) * step
        if (Math.abs(scroller.scrollLeft - left) > 1) scroller.scrollLeft = left
      }
    }
    // 两帧后再量：第一帧列布局还没结算完，scrollWidth 会是 0 或单页宽
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(measure)
    })
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [flow, chapters, fontSize, novelDirection, pagedWidth])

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

  const startTtsFromMenu = useCallback(() => {
    const menu = ttsMenu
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
        if (ttsMenu !== null) {
          setTtsMenu(null)
          return
        }
        if (settingsOpen) {
          setSettingsOpen(false)
          return
        }
        if (tocOpen) {
          setTocOpen(false)
          return
        }
        event.preventDefault()
        exit()
        return
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        // 手动操作 ⇒ 自动阅读立即暂停（且不自动恢复）
        autoRead.notifyUserAction()
        if (flowRef.current === 'paged') flipPage(-1)
        else jumpToChapter(currentIndexRef.current - 1)
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        autoRead.notifyUserAction()
        if (flowRef.current === 'paged') flipPage(1)
        else jumpToChapter(currentIndexRef.current + 1)
        return
      }
      // PageUp / PageDown 保留浏览器原生滚动
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [autoRead.notifyUserAction, exit, flipPage, jumpToChapter, settingsOpen, tocOpen, ttsMenu])

  /* ---------------------------- 偏好持久化 ---------------------------- */
  /*
   * 三个偏好统一走 `updateSettings`（浅合并 + IPC 落盘，失败静默）。
   * 不再有「先 set 局部 state 再写存储」的双写：局部 state 一旦和 store 不同步，
   * 就会出现「面板显示 28、正文还是 19」这种自相矛盾的界面。
   */
  const applyTheme = useCallback(
    (next: NovelTheme) => {
      updateSettings({ novelTheme: next })
    },
    [updateSettings]
  )

  const applyFontSize = useCallback(
    (next: number) => {
      // 越界一律夹紧（REQ-07.3 的合法区间 12–40 由 core 定义），
      // 但**自由输入框**走的是另一条路：越界退回上一个有效值 + toast，
      // 见 commitFontDraft —— 那条是 REQ-07.3 的明文行为。
      updateSettings({ novelFontSize: clampNovelFontSize(next) })
    },
    [updateSettings]
  )

  const applyDirection = useCallback(
    (next: NovelDirection) => {
      if (flowRef.current === 'paged' && next !== novelDirection) {
        pagedPreserveRef.current = pagedPageRef.current
        pagedDirChangingRef.current = true
      }
      updateSettings({ novelDirection: next })
    },
    [novelDirection, updateSettings]
  )

  const applyTextAlign = useCallback((next: NovelTextAlign) => {
    setTextAlign(next)
    saveNovelTextAlign(next)
  }, [])

  const applyVerticalAlign = useCallback((next: NovelVerticalAlign) => {
    setVerticalAlign(next)
    saveNovelVerticalAlign(next)
  }, [])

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
        `字号要填 ${NOVEL_FONT_MIN}–${NOVEL_FONT_MAX} 之间的整数，已保留 ${fontSize}px`,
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
        title="打开失败"
        detail={openError}
        onRetry={() => setOpenAttempt((value) => value + 1)}
        onBack={onExit}
      />
    )
  } else if (meta && totalChapters === 0) {
    body = (
      <ReaderNotice
        tokens={tokens}
        title="这本书没有解析出章节"
        detail="可能是不常见的排版结构，或文件本身不完整。换一本 EPUB / TXT 试试，或重新扫描后再打开。"
        onBack={onExit}
      />
    )
  } else if (chapterError) {
    body = (
      <ReaderNotice
        tokens={tokens}
        title="本章加载失败"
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
            margin: '0 0 1.2em',
            textIndent: 0,
            ...novelDirectionStyle(novelDirection),
            ...novelChapterTitleStyle(novelDirection, tokens.bg)
          }}
        >
          {chapter.result.title}
        </h1>
        <NovelChapterBody
          bookId={book.id}
          blocks={chapter.result.blocks}
          tokens={tokens}
          fontSize={fontSize}
          direction={novelDirection}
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
                blocks={blocks}
                tokens={tokens}
                fontSize={fontSize}
                direction={novelDirection}
              />

              {remaining > 0 ? (
                <button
                  type="button"
                  onClick={() => expandChapter(chapter.result.index)}
                  className="mx-auto mt-6 flex h-10 items-center rounded-full px-5 text-[12.5px] font-medium transition-opacity hover:opacity-80"
                  style={{ background: tokens.control, color: tokens.text }}
                >
                  继续加载本章剩余内容（还有 {remaining} 段）
                </button>
              ) : null}
            </div>
          )
        })}

        {/* 末尾提示：到头了才显示，否则滚动会自动接上 */}
        {chapters[chapters.length - 1]?.result.index === totalChapters - 1 ? (
          <p
            className="mt-12 border-t pt-6 text-center text-[11px]"
            style={{ borderColor: tokens.line, color: tokens.sub }}
          >
            已到最后一章
          </p>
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
            className="flex h-9 items-center gap-1 rounded-full px-3 text-[12.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35"
            style={{ color: tokens.text }}
          >
            <ChevronLeftIcon size={14} />
            上一章
          </button>
          <button
            type="button"
            onClick={() => setTocOpen(true)}
            className="flex h-9 items-center rounded-full px-4 text-[12.5px] font-medium transition-opacity hover:opacity-75"
            style={{ background: tokens.control, color: tokens.text }}
          >
            目录
          </button>
          <button
            type="button"
            disabled={currentIndex >= totalChapters - 1}
            onClick={() => jumpToChapter(currentIndex + 1)}
            className="flex h-9 items-center gap-1 rounded-full px-3 text-[12.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35"
            style={{ color: tokens.text }}
          >
            下一章
            <ChevronRightIcon size={14} />
          </button>
        </div>

        <p className="mt-6 text-center text-[10.5px]" style={{ color: tokens.sub }}>
          上下滚动自动衔接章节 · ← / → 跳章 · Esc 返回书架
        </p>
      </>
    )
  }

  return (
    <div
      className="relative isolate flex h-full flex-col overflow-hidden"
      data-lp-reader-book={book.id}
      data-lp-reader-kind="novel"
      data-lp-novel-flow={flow}
      data-lp-novel-page={pagedPage}
      data-lp-novel-pages={pagedPages}
      style={{ background: tokens.bg, color: tokens.text }}
    >
      <header
        className="z-20 flex h-14 shrink-0 items-center gap-2 border-b px-3 backdrop-blur-xl"
        style={{ background: tokens.panel, borderColor: tokens.line }}
      >
        <button
          type="button"
          onClick={exit}
          className="flex h-8 shrink-0 items-center gap-1 rounded-full pl-2 pr-3 text-[12.5px] font-medium transition-colors"
          style={{ background: tokens.control, color: tokens.text }}
        >
          <ChevronLeftIcon size={14} />
          书架
        </button>

        <button
          type="button"
          data-testid="novel-toc-title"
          aria-label="打开目录"
          title="点击书名打开目录"
          onClick={() => setTocOpen(true)}
          disabled={totalChapters === 0}
          className="min-w-0 flex-1 px-1 text-left transition-opacity hover:opacity-75 disabled:cursor-default disabled:hover:opacity-100"
        >
          <p className="flex min-w-0 items-center gap-1 text-[13px] font-medium" title={book.title}>
            <BookIcon size={12} />
            <span className="truncate">{book.title}</span>
          </p>
          <p className="mt-0.5 truncate text-[10.5px] tabular-nums" style={{ color: tokens.sub }}>
            {totalChapters > 0
              ? flow === 'paged'
                ? `第 ${pagedPage + 1} / ${pagedPages} 页 · 第 ${currentIndex + 1} / ${totalChapters} 章`
                : `第 ${currentIndex + 1} / ${totalChapters} 章 · ${percent}%`
              : opening
                ? '正在打开…'
                : '没有章节'}
          </p>
        </button>

        {/* 自动阅读入口贴着「阅读方式」左侧，用户不必再进文字设置二级菜单 */}
        <AutoReadControl
          variant="bar"
          tone={theme === 'dark' ? 'dark' : 'light'}
          enabled={autoRead.enabled}
          running={autoRead.running}
          paused={autoRead.paused}
          stopped={autoRead.stopped}
          stopReason={autoRead.stopReason}
          intervalMs={autoRead.intervalMs}
          onToggle={autoRead.toggle}
          onResume={autoRead.resume}
          onIntervalChange={autoRead.changeInterval}
        />

        <div
          data-testid="novel-flow"
          className="flex h-8 shrink-0 items-center rounded-full p-0.5"
          style={{ background: tokens.control }}
          role="group"
          aria-label="阅读方式"
        >
          {([
            { key: 'scroll', label: '上下滚动' },
            { key: 'paged', label: '左右翻页' }
          ] as const).map((item) => (
            <button
              key={item.key}
              type="button"
              data-testid={`novel-flow-${item.key}`}
              aria-pressed={flow === item.key}
              onClick={() => applyFlow(item.key)}
              className="h-7 rounded-full px-2.5 text-[11px] font-medium transition-colors"
              style={{
                background: flow === item.key ? tokens.bg : 'transparent',
                color: flow === item.key ? tokens.text : tokens.sub
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          aria-label="阅读设置"
          aria-expanded={settingsOpen}
          data-testid="novel-settings-toggle"
          onClick={() => setSettingsOpen((value) => !value)}
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[14px] font-semibold transition-colors'
          )}
          style={{
            background: settingsOpen ? tokens.controlHover : tokens.control,
            color: tokens.text
          }}
        >
          Aa
        </button>
      </header>

      {ttsMenu !== null ? (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setTtsMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault()
              setTtsMenu(null)
            }}
            aria-hidden
          />
          <div
            data-testid="novel-tts-context"
            className="fixed z-50 w-[208px] rounded-xl border p-1.5 shadow-lift backdrop-blur-xl"
            style={{
              left: Math.max(8, Math.min(ttsMenu.x, window.innerWidth - 224)),
              top: Math.max(8, Math.min(ttsMenu.y, window.innerHeight - 96)),
              background: tokens.panel,
              borderColor: tokens.line,
              color: tokens.text
            }}
          >
            <button
              type="button"
              data-testid="novel-tts-start-here"
              onClick={startTtsFromMenu}
              className="flex h-9 w-full items-center rounded-lg px-2.5 text-left text-[12px] font-medium transition-colors hover:opacity-80"
              style={{ background: tokens.control }}
            >
              从此处开始朗读
            </button>
            <p className="px-2.5 pt-1.5 text-[10px]" style={{ color: tokens.sub }}>
              第 {ttsMenu.chapterIndex + 1} 章 · 第 {ttsMenu.blockIndex + 1} 段
            </p>
          </div>
        </>
      ) : null}

      <div
        ref={scrollRef}
        data-testid="novel-scroller"
        onScroll={handleScroll}
        onContextMenu={handleContextMenu}
        className={cn(
          'min-h-0 flex-1 overscroll-contain',
          flow === 'paged'
            ? 'overflow-x-auto overflow-y-hidden'
            : 'overflow-y-auto',
          theme === 'dark' && 'lp-dark-scroll'
        )}
        style={{ scrollbarColor: tokens.line, scrollBehavior: 'auto' }}
      >
        {flow === 'paged' ? (
          <div
            data-testid="novel-content"
            style={{
              height: '100%',
              width: '100%',
              boxSizing: 'border-box',
              // 列宽 + 列间距 = 视口宽，翻页步长才与 clientWidth 严格对齐
              padding: '32px 0 32px 24px',
              columnWidth: `${Math.max(240, pagedWidth - 48)}px`,
              columnGap: '48px',
              columnFill: 'auto',
              overflowWrap: 'break-word',
              // 阅读菜单里的「版式」：左右翻页也按用户的对齐偏好排
              textAlign
            }}
          >
            {body}
          </div>
        ) : (
          <div
            data-testid="novel-content"
            className="mx-auto flex min-h-full w-full flex-col px-6 pb-16 pt-8"
            style={{
              maxWidth: 680,
              textAlign,
              justifyContent: verticalAlign === 'center' ? 'center' : 'flex-start'
            }}
          >
            {body}
          </div>
        )}
      </div>

      {flow === 'paged' && !opening && !openError && chapters.length > 0 ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center">
          <div
            data-testid="novel-paged-bar"
            className="pointer-events-auto flex h-11 items-center gap-1 rounded-2xl border px-1 shadow-lift backdrop-blur-2xl"
            style={{ background: tokens.panel, borderColor: tokens.line }}
          >
            <button
              type="button"
              aria-label="上一页"
              onClick={() => {
                autoRead.notifyUserAction()
                flipPage(-1)
              }}
              className="flex h-9 w-9 items-center justify-center rounded-xl transition-colors hover:opacity-80"
              style={{ color: tokens.text }}
            >
              <ChevronLeftIcon size={16} />
            </button>
            <span
              className="min-w-[92px] text-center text-[11px] tabular-nums"
              style={{ color: tokens.sub }}
            >
              {pagedPage + 1} / {pagedPages} 页 · 第 {currentIndex + 1} 章
            </span>
            <button
              type="button"
              aria-label="下一页"
              onClick={() => {
                autoRead.notifyUserAction()
                flipPage(1)
              }}
              className="flex h-9 w-9 items-center justify-center rounded-xl transition-colors hover:opacity-80"
              style={{ color: tokens.text }}
            >
              <ChevronRightIcon size={16} />
            </button>
          </div>
        </div>
      ) : null}

      <AnimatePresence>
        {settingsOpen ? (
          <>
            <div
              className="absolute inset-0 z-30"
              onClick={() => setSettingsOpen(false)}
              aria-hidden
            />
            <motion.div
              key="novel-settings"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: EASE }}
              data-testid="novel-settings-panel"
              className="absolute right-3 top-[60px] z-40 w-[248px] rounded-xl2 border p-4 shadow-lift backdrop-blur-xl"
              style={{ background: tokens.panel, borderColor: tokens.line, color: tokens.text }}
            >
              <div className="flex items-baseline justify-between">
                <p
                  className="text-[10.5px] font-semibold uppercase tracking-[0.12em]"
                  style={{ color: tokens.sub }}
                >
                  字号
                </p>
                <span
                  className="text-[10.5px] tabular-nums"
                  data-testid="novel-font-value"
                  data-font-size={fontSize}
                  style={{ color: tokens.sub }}
                >
                  {fontSize}px
                </span>
              </div>

              {/* 四档快捷预设：只是入口，不是合法值域（REQ-07.2 / 07.3） */}
              <div className="mt-2 flex items-center gap-1.5">
                {NOVEL_FONT_SIZES.map((size) => {
                  const active = fontSize === size
                  return (
                    <button
                      key={size}
                      type="button"
                      aria-label={`字号 ${size}`}
                      aria-pressed={active}
                      title={`${size}px`}
                      onClick={() => applyFontSize(size)}
                      className="flex h-10 flex-1 items-center justify-center rounded-lg transition-colors"
                      style={{
                        background: active ? 'rgba(91,108,249,0.14)' : tokens.control,
                        color: active ? '#5b6cf9' : tokens.text,
                        // 「A」的字号用**相对比例**，不用 `size - 7`：
                        // 自由输入放开到 12–40 之后，40px 会算出 33px 的按钮文字，
                        // 把 40px 高的按钮撑变形（REQ-07.3 引入自由输入的直接后果）。
                        fontSize: `${Math.round(size * 0.72)}px`,
                        fontWeight: 500
                      }}
                    >
                      A
                    </button>
                  )
                })}
              </div>

              {/*
                自由输入（REQ-07.3）：Enter 提交、Esc 丢弃；
                非数字 / 越界 → 退回上一个有效值 + toast（在 commitFontDraft 里）。
                ↑ / ↓ ±1px，Shift + ↑ / ↓ ±5px（REQ-07.4），点号与输入同框更符合直觉。
              */}
              <div className="mt-2 flex items-center gap-2">
                <input
                  data-testid="novel-font-input"
                  type="text"
                  inputMode="numeric"
                  aria-label={`小说字号（${NOVEL_FONT_MIN}–${NOVEL_FONT_MAX}）`}
                  value={fontDraft ?? String(fontSize)}
                  onChange={(event) => setFontDraft(event.target.value)}
                  onBlur={commitFontDraft}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      commitFontDraft()
                      return
                    }
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      setFontDraft(null)
                      event.currentTarget.blur()
                      return
                    }
                    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                      // 必须 preventDefault：否则 ↑/↓ 会把光标跳到字首/字尾（REQ-07.4）
                      event.preventDefault()
                      const step = event.shiftKey ? 5 : 1
                      nudgeFontSize(event.key === 'ArrowUp' ? step : -step)
                    }
                  }}
                  className="h-9 min-w-0 flex-1 rounded-lg border px-2.5 text-center text-[12.5px] tabular-nums outline-none transition-colors focus:border-[#5b6cf9]"
                  style={{
                    background: tokens.control,
                    borderColor: tokens.line,
                    color: tokens.text
                  }}
                />
                <span className="shrink-0 text-[10.5px] tabular-nums" style={{ color: tokens.sub }}>
                  {NOVEL_FONT_MIN}–{NOVEL_FONT_MAX}
                </span>
              </div>

              {/*
                设置项标题必须是「排版方向」，不能叫「方向」/「翻页方向」：
                漫画那套是「翻页方向」（REQ-06.1），两个视图的字面量还有重合，
                名字取得一样会被误传参数，而且传错了两边都不报错（REQ-06.10）。
              */}
              <p
                className="mt-4 text-[10.5px] font-semibold uppercase tracking-[0.12em]"
                style={{ color: tokens.sub }}
              >
                排版方向
              </p>
              <div
                className="mt-2 flex items-center gap-1.5"
                role="radiogroup"
                aria-label="排版方向"
                data-testid="novel-direction"
              >
                {NOVEL_DIRECTION_OPTIONS.map((option) => {
                  const active = novelDirection === option.key
                  return (
                    <button
                      key={option.key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      aria-label={option.label}
                      title={option.hint}
                      data-testid="novel-direction-option"
                      data-direction={option.key}
                      onClick={() => applyDirection(option.key)}
                      className="flex h-9 flex-1 items-center justify-center rounded-lg text-[11.5px] transition-colors"
                      style={{
                        background: active ? 'rgba(91,108,249,0.14)' : tokens.control,
                        color: active ? '#5b6cf9' : tokens.text,
                        fontWeight: active ? 600 : 500
                      }}
                    >
                      {option.label}
                    </button>
                  )
                })}
              </div>

              {/* 版式：用户要求「居中、垂直这些」都放进阅读菜单，而不是顶栏常驻 */}
              <p
                className="mt-4 text-[10.5px] font-semibold uppercase tracking-[0.12em]"
                style={{ color: tokens.sub }}
              >
                版式
              </p>
              <div
                className="mt-2 flex items-center gap-1.5"
                role="radiogroup"
                aria-label="正文对齐"
                data-testid="novel-text-align"
              >
                {NOVEL_ALIGN_OPTIONS.map((option) => {
                  const active = textAlign === option.key
                  return (
                    <button
                      key={option.key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      data-testid="novel-text-align-option"
                      data-align={option.key}
                      onClick={() => applyTextAlign(option.key)}
                      className="flex h-9 flex-1 items-center justify-center rounded-lg text-[11.5px] transition-colors"
                      style={{
                        background: active ? 'rgba(91,108,249,0.14)' : tokens.control,
                        color: active ? '#5b6cf9' : tokens.text,
                        fontWeight: active ? 600 : 500
                      }}
                    >
                      {option.label}
                    </button>
                  )
                })}
              </div>
              <div
                className="mt-1.5 flex items-center gap-1.5"
                role="radiogroup"
                aria-label="垂直位置"
                data-testid="novel-vertical-align"
              >
                {NOVEL_VERTICAL_OPTIONS.map((option) => {
                  const active = verticalAlign === option.key
                  return (
                    <button
                      key={option.key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      data-testid="novel-vertical-align-option"
                      data-align={option.key}
                      onClick={() => applyVerticalAlign(option.key)}
                      className="flex h-9 flex-1 items-center justify-center rounded-lg text-[11.5px] transition-colors"
                      style={{
                        background: active ? 'rgba(91,108,249,0.14)' : tokens.control,
                        color: active ? '#5b6cf9' : tokens.text,
                        fontWeight: active ? 600 : 500
                      }}
                    >
                      {option.label}
                    </button>
                  )
                })}
              </div>

              <p
                className="mt-4 text-[10.5px] font-semibold uppercase tracking-[0.12em]"
                style={{ color: tokens.sub }}
              >
                主题
              </p>
              <div className="mt-2 flex items-center gap-2">
                {THEME_OPTIONS.map((option) => {
                  const optionTokens = NOVEL_TOKENS[option.key]
                  const active = theme === option.key
                  return (
                    <button
                      key={option.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => applyTheme(option.key)}
                      className="flex flex-1 flex-col items-center gap-1 rounded-lg p-1.5 text-[10.5px] transition-colors"
                      style={{
                        background: active ? 'rgba(91,108,249,0.12)' : 'transparent',
                        color: active ? '#5b6cf9' : tokens.sub
                      }}
                    >
                      <span
                        className="flex h-6 w-full items-center justify-center rounded-md border text-[10px]"
                        style={{
                          background: optionTokens.bg,
                          borderColor: active ? '#5b6cf9' : optionTokens.line,
                          color: optionTokens.text
                        }}
                      >
                        文
                      </span>
                      {option.label}
                    </button>
                  )
                })}
              </div>

              <div className="mt-4 border-t pt-3" style={{ borderColor: tokens.line }}>
                <p
                  className="text-[10.5px] font-semibold uppercase tracking-[0.12em]"
                  style={{ color: tokens.sub }}
                >
                  翻页动画
                </p>
                <div
                  className="mt-2 flex items-center gap-1.5"
                  role="radiogroup"
                  aria-label="小说翻页动画"
                  data-testid="page-turn-animation"
                  data-page-turn-animation={novelPageTurn}
                >
                  {PAGE_TURN_ANIMATIONS.map((key) => {
                    const active = novelPageTurn === key
                    const label =
                      key === 'none'
                        ? '无动画'
                        : key === 'slide'
                          ? '滑动'
                          : key === 'simulate'
                            ? '仿真'
                            : '淡入'
                    return (
                      <button
                        key={key}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        data-testid={`page-turn-${key}`}
                        onClick={() => applyNovelPageTurn(key)}
                        className="flex h-9 flex-1 items-center justify-center rounded-lg text-[11.5px] transition-colors"
                        style={{
                          background: active ? 'rgba(91,108,249,0.14)' : tokens.control,
                          color: active ? '#5b6cf9' : tokens.text,
                          fontWeight: active ? 600 : 500
                        }}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
              </div>
              {/*
                novel-tts 插件：朗读、逐字高亮、跟随翻页。
                插件被用户在设置页停用时整块不挂载（不留一个点了没反应的按钮）。
              */}
              {ttsPluginActive && tts.supported ? (
                <>
                  <div
                    className="mt-4 border-t pt-3"
                    style={{ borderColor: tokens.line }}
                    data-testid="novel-tts"
                    data-tts-speaking={tts.speaking ? 'true' : 'false'}
                  >
                    <div className="flex items-center justify-between">
                      <p
                        className="text-[10.5px] font-semibold uppercase tracking-[0.12em]"
                        style={{ color: tokens.sub }}
                      >
                        朗读
                      </p>
                      <span className="text-[10px]" style={{ color: tokens.sub }}>
                        {tts.engineLabel}
                      </span>
                    </div>

                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        data-testid="novel-tts-toggle"
                        data-tts-speaking={tts.speaking ? 'true' : 'false'}
                        aria-pressed={tts.speaking}
                        onClick={tts.toggle}
                        className="relative flex h-[18px] w-9 shrink-0 items-center rounded-full transition-colors"
                        style={{ background: tts.speaking ? '#34d399' : tokens.control }}
                      >
                        <span
                          aria-hidden
                          className={cn(
                            'absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow-sm transition-transform',
                            tts.speaking ? 'translate-x-[20px]' : 'translate-x-[2px]'
                          )}
                        />
                      </button>
                      <p className="text-[11px]" style={{ color: tokens.text }}>
                        {tts.speaking ? '正在朗读 · 点一下暂停' : '从本章开头朗读'}
                      </p>
                    </div>

                    <div className="mt-3 flex items-center justify-between">
                      <span className="text-[10.5px]" style={{ color: tokens.sub }}>
                        语速 {tts.rate.toFixed(1)}×
                      </span>
                      <button
                        type="button"
                        data-testid="novel-tts-highlight"
                        aria-pressed={tts.highlight}
                        onClick={() => tts.setHighlight(!tts.highlight)}
                        className="flex h-6 items-center rounded-full px-2 text-[10.5px]"
                        style={{
                          background: tts.highlight ? 'rgba(91,108,249,0.14)' : tokens.control,
                          color: tts.highlight ? '#5b6cf9' : tokens.sub
                        }}
                      >
                        逐字标记 {tts.highlight ? '开' : '关'}
                      </button>
                    </div>
                    <input
                      type="range"
                      data-testid="novel-tts-rate"
                      aria-label="朗读语速"
                      min={0.5}
                      max={2}
                      step={0.1}
                      value={tts.rate}
                      onChange={(event) => tts.setRate(Number(event.target.value))}
                      className="mt-1.5 h-6 w-full"
                      style={{ accentColor: '#5b6cf9' }}
                    />

                    <p className="mt-2 text-[10.5px]" style={{ color: tokens.sub }}>
                      音色
                    </p>
                    <select
                      data-testid="novel-tts-voice"
                      aria-label="朗读音色"
                      value={
                        tts.voices.some((voice) => voice.voiceURI === tts.voiceUri)
                          ? tts.voiceUri
                          : tts.voices[0]?.voiceURI ?? ''
                      }
                      onChange={(event) => tts.setVoice(event.target.value)}
                      className="mt-1 h-8 w-full rounded-lg px-2 text-[11px] outline-none"
                      style={{
                        background: tokens.control,
                        color: tokens.text,
                        border: `1px solid ${tokens.line}`
                      }}
                    >
                      {tts.voices.map((voice) => (
                        <option key={voice.voiceURI} value={voice.voiceURI}>
                          {voice.name} · {voice.lang}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1.5 text-[10px] leading-relaxed" style={{ color: tokens.sub }}>
                      高亮跟着当前读到的字走；读到当前屏末尾自动翻到下一页。
                      当前只用系统离线语音，GPU/核显推理需要额外模型包，未启用前不会冒充 GPU。
                    </p>
                  </div>
                </>
              ) : null}
            </motion.div>
          </>
        ) : null}
      </AnimatePresence>

      <NovelTocDrawer
        open={tocOpen}
        chapters={meta?.chapters ?? []}
        current={currentIndex}
        tokens={tokens}
        onSelect={(index) => {
          setTocOpen(false)
          jumpToChapter(index)
        }}
        onClose={() => setTocOpen(false)}
      />

      {/* 跨书连续的边界提示（REQ-05.5 / 05.8） */}
      <EdgeHintBar
        hint={continuous.edgeHint}
        onContinue={(direction) => continuous.continueWholeQueue(direction)}
      />
    </div>
  )
}

