import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  AUTO_READ_MIN_INTERVAL_MS,
  autoReadScrollDurationMs,
  autoReadScrollProgress,
  comicDisplayHeight,
  comicSplitHalfHeight,
  easedScrollTop,
  edgeAwayCounts,
  isComicSpread,
  nextAutoPage
} from '@reader/core'
import { cn } from '@/lib/cn'
import { useElementWidth, useZoomAnchor, readableError } from '../shared/hooks'
import { useComicPageSizes, useComicPageSource, type PageEntry } from './comicPageSource'
import { FALLBACK_ASPECT, type ReaderCommonProps, type ReaderHandle } from '../shared/types'
import { COMIC_WIDTH_MODE_OPTIONS, type ComicWidthMode } from '../shared/preferences'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { ComicOcrDialog } from '../shared/ComicOcrDialog'

const PREFETCH_RADIUS = 3
/** 上下页间距默认值；设置页 / 顶栏的滑杆会把它变成 -40–40 的任意整数。 */
const DEFAULT_PAGE_GAP_PX = 8

/**
 * 哨兵带高度（px）。
 *
 * 它同时是三件事，缺一不可：
 *  1. **「读完」的度量**：末尾哨兵进入视口 = 已经越过末页底部（REQ-05.3）；
 *  2. **「下拉超过 200px」的度量**：哨兵带本身 200px 高，滚到底正好越界 200px
 *     —— REQ-05.3 的 200px 不是另加的阈值，就是这条带子；
 *  3. **视觉留白**：用户看到「下面还有东西可以拉」，而不是撞上一堵硬边。
 */
const SENTINEL_PX = 200

/**
 * 「读完」判定：哨兵进入视口后需停留的时长（REQ-05.9）。
 *
 * 为什么要停留时间：纯「到最后一页」会被快速划过误触发 ——
 * 用户手快划过末页就被扔进下一本，体感非常突兀（PRD Q5 已拍板）。
 */
const DWELL_MS = 800

/**
 * 边缘判定的兜底轮询间隔（ms）。
 *
 * 取 150ms：比 DWELL_MS 小一个量级（滑走一定能被轮询抓到），
 * 又不至于密到影响滚动帧率。
 */
const EDGE_POLL_MS = 150

function ComicPage({
  index,
  load,
  zoom,
  baseWidth,
  splitSpreads,
  panorama,
  onAspect
}: {
  index: number
  load(index: number): Promise<PageEntry>
  zoom: number
  baseWidth: number
  splitSpreads: boolean
  panorama: boolean
  /** 上报真实页比例：父层用固定估算高度，不再依赖 DOM 测量（避免页交界重排卡顿） */
  onAspect?(index: number, aspect: number): void
}): JSX.Element {
  const [entry, setEntry] = useState<PageEntry | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setFailed(null)
    load(index)
      .then((result) => {
        if (!cancelled) setEntry(result)
      })
      .catch((error: unknown) => {
        if (!cancelled) setFailed(readableError(error, t('image.load-failed')))
      })
    return () => {
      cancelled = true
    }
  }, [index, load, attempt])

  useEffect(() => {
    if (entry !== null) onAspect?.(index, entry.aspect)
  }, [entry, index, onAspect])

  const width = Math.max(1, baseWidth || 720)
  const aspect = entry?.aspect ?? FALLBACK_ASPECT
  const splitActive = splitSpreads && isComicSpread(aspect)
  const displayHeight = comicDisplayHeight(width, aspect, splitSpreads, zoom)
  const halfHeight = comicSplitHalfHeight(width, aspect, zoom)

  if (failed) {
    return (
      <div className="mx-auto flex w-full max-w-[900px] flex-col items-center justify-center gap-2 rounded-card border border-white/10 bg-white/[0.04] px-6 py-16 text-center">
        <p className="text-callout text-white/60">{t('image.page-load-failed-index', { index: index + 1 })}</p>
        <p className="max-w-[360px] truncate text-caption text-white/30">{failed}</p>
        <button
          type="button"
          onClick={() => {
            setEntry(null)
            setAttempt((value) => value + 1)
          }}
          className="mt-1 rounded-full border border-white/15 px-3 py-1 text-footnote text-white/70 transition-colors hover:border-white/30 hover:text-white"
        >
          {t('common.retry')}</button>
      </div>
    )
  }

  if (!entry) {
    return (
      <div
        className="mx-auto w-full max-w-[900px] animate-pulse rounded-sm bg-white/[0.06]"
        style={{ height: displayHeight }}
      />
    )
  }

  if (splitActive) {
    const fullWidth = width * 2
    const fullHeight = Math.round(fullWidth / aspect)
    return (
      <div
        data-lp-comic-page={index}
        data-lp-comic-split="true"
        data-lp-animated={entry.animated ? 'true' : 'false'}
        className="relative mx-auto flex w-full flex-col overflow-hidden"
        style={{ height: displayHeight, maxWidth: panorama ? 'none' : 900 }}
      >
        {(['left', 'right'] as const).map((half) => (
          <div
            key={half}
            data-lp-comic-split-half={half}
            className="relative overflow-hidden"
            style={{ width, height: halfHeight, flex: '0 0 auto' }}
          >
            <img
              src={entry.url}
              alt={t('image.page-number-index', { index: index + 1 })}
              draggable={false}
              loading="eager"
              decoding="async"
              data-testid="comic-page-image"
              data-media-type={entry.mediaType}
              data-animated={entry.animated ? 'true' : 'false'}
              onLoad={() => setLoaded(true)}
              onError={() => setFailed(t('image.decode-failed'))}
              className={cn(
                'lp-page-image absolute left-0 top-0 block max-w-none select-none transition-opacity duration-300',
                loaded ? 'opacity-100' : 'opacity-0'
              )}
              style={{
                width: fullWidth,
                height: fullHeight,
                left: half === 'left' ? 0 : -width,
                transform: `scale(${zoom})`,
                transformOrigin: 'top left'
              }}
            />
          </div>
        ))}
        {entry.animated ? (
          <span
            data-testid="comic-animated-badge"
            className="pointer-events-none absolute right-3 top-20 rounded-full bg-black/60 px-2 py-0.5 text-caption text-white/70"
          >
            {t('comic.animated')}
          </span>
        ) : null}
      </div>
    )
  }

  return (
    <div
      className={cn('relative flex justify-center', panorama ? 'w-full' : 'mx-auto max-w-[900px]')}
      data-lp-comic-page={index}
      data-lp-comic-split="false"
      style={{ height: displayHeight }}
    >
      <img
        src={entry.url}
        alt={t('image.page-number-index', { index: index + 1 })}
        draggable={false}
        loading="eager"
        decoding="async"
        data-testid="comic-page-image"
        data-media-type={entry.mediaType}
        data-animated={entry.animated ? 'true' : 'false'}
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(t('image.decode-failed'))}
        className={cn(
          'lp-page-image block select-none transition-opacity duration-300',
          loaded ? 'opacity-100' : 'opacity-0'
        )}
        style={{
          width,
          height: Math.round(width / aspect),
          transform: `scale(${zoom})`,
          transformOrigin: 'top center'
        }}
      />
      {entry.animated ? (
        <span
          data-testid="comic-animated-badge"
          className="pointer-events-none absolute right-3 top-3 rounded-full bg-black/60 px-2 py-0.5 text-caption text-white/70"
        >
          {t('comic.animated')}
        </span>
      ) : null}
    </div>
  )
}

/**
 * 哨兵（虚拟列表的首尾两项）。
 *
 * 首尾各放一个「哨兵」虚拟项：**它们不是页面**，只是 200px 高的留白带，
 * 用来告诉阅读器「用户已经越过末页 / 越过首页」。
 */
function Sentinel({
  kind,
  height
}: {
  kind: 'start' | 'end'
  height: number
}): JSX.Element {
  return (
    <div
      data-sentinel={kind}
      aria-hidden
      className="flex w-full items-center justify-center"
      style={{ height }}
    >
      <span className="text-caption tracking-[0.18em] text-white/25">
        {kind === 'end' ? t('comic.continue-down') : t('comic.continue-up')}
      </span>
    </div>
  )
}

/**
 * 纵向滚动阅读器的 props。
 *
 * 比 `ReaderCommonProps` 多两个**只服务于自动阅读**的可选项
 * （REQ-23.1）：ReaderHandle / ReaderCommonProps 是几个阅读内核共用的契约，
 * 只跟 ttb 滚动有关的参数不该塞进去。所以就地扩展，别改 `types.ts`。
 */
export interface ComicScrollReaderProps extends ReaderCommonProps {
  /** 书文件身份（体积 + mtime + 页数）；进 lpcomic 地址，文件替换后缓存换一代 */
  fileRevision: string
  /**
   * 上下页间距（px），与双页中缝同一套 -40–40 档位。
   * 算进虚拟项高度：正值留白，负值让相邻页轻微重叠。
   */
  pageGap?: number
  /** 单页宽度档位：完整 / 适中 / 满屏（只影响 ttb 滚动） */
  widthMode?: ComicWidthMode
  /** T47：宽幅双页扫描拆成上下两屏（左半 → 右半） */
  splitSpreads?: boolean
  /** T47：全景沉浸，铺满宽度、页间无缝 */
  panorama?: boolean
  /** 自动阅读当前间隔（毫秒）；连续滚动速度按「一页 ≈ 一个间隔」换算 */
  autoReadIntervalMs?: number
  /**
   * 是否正在连续自动滚动（2026-11-22 用户口径）。
   *
   * 旧行为是「每个间隔滚到下一页顶部」，观感是几秒一跳；现在改为**匀速连续滚**：
   * 速度 = 一个平均页高 / 间隔，滚到底直接交给外壳切下一本。
   * 左右翻页路径不读这个 prop（它仍然一页一页翻）。
   */
  autoScrollActive?: boolean
  /** 连续滚动到末尾（用于外壳立刻无缝切书 / 停住），与手动「读完」判定无关 */
  onAutoScrollEnd?(): void
  /**
   * 滚动动画的起止上报（只用于 DOM 钩子 `data-auto-read-animating`）。
   */
  onAutoScrollAnimating?(animating: boolean): void
}

/** 一次自动滚动动画的状态（全部放 ref，动画循环里读写都不该触发 React 渲染） */
interface AutoScrollAnim {
  /** 当前这一帧的句柄；null = 还没排或已结束 */
  raf: number | null
  /** 起点 scrollTop */
  from: number
  /** 终点 scrollTop（页边界） */
  to: number
  /** 总时长（毫秒） */
  durationMs: number
  /** 首帧时间戳（rAF 的 timestamp，与 performance.now() 同基准） */
  startedAt: number | null
}

export const ComicScrollReader = forwardRef<ReaderHandle, ComicScrollReaderProps>(function ComicScrollReader(
  {
    bookId,
    fileRevision,
    pageCount,
    initialPage,
    zoom,
    pageGap = DEFAULT_PAGE_GAP_PX,
    widthMode = 'wide',
    splitSpreads = false,
    panorama = false,
    onPageChange,
    onReachEnd,
    onReachStart,
    autoReadIntervalMs,
    autoScrollActive,
    onAutoScrollEnd,
    onAutoScrollAnimating
  },
  ref
) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const width = useElementWidth(scrollRef)
  // 容器左右各 12px 内边距，扣除后才能保证 100% 时不出现横向滚动
  const usableWidth = width > 0 ? width - 24 : 720
  const widthLimit =
    COMIC_WIDTH_MODE_OPTIONS.find((option) => option.key === widthMode)?.max ?? null
  /** 全景：忽略宽度档位，直接铺满；页间也不留缝 */
  const effectivePageGap = panorama ? 0 : pageGap
  const baseWidth = Math.max(
    1,
    panorama ? usableWidth : Math.min(usableWidth, widthLimit ?? Number.POSITIVE_INFINITY)
  )

  /*
   * 取图与缓存走**共用**的 `useComicPageSource`（与横向翻页器同一份实现）。
   *
   * 为什么原来这里是自己抄的一份：早期两条渲染路径各写各的；后来图像增强要在
   * 「读到字节 → 显示」之间插一步，两份实现就必须同步维护 —— 而漏掉一边的表现是
   * 「纵向滚动开了增强、横向翻页没开」。合并成一份后，增强、失败回落、参数变更失效
   * 全都只写在 comicPageSource 里。
   *
   * `load` 的函数标识会随「换书 / 增强参数变更」变化，下面 ComicPage 的 effect
   * 依赖它，所以已渲染的页会自动重取 —— 这正是参数改完立刻看到新图的那条链路。
   */
  const pageSizes = useComicPageSizes(bookId, fileRevision)
  const load = useComicPageSource(bookId, pageSizes, fileRevision)

  /*
   * 真实页比例缓存。
   *
   * 以前每一页都挂 `measureElement`，图片解码完成触发重新测量 → 总高、后续页的
   * `translateY` 全部重排。2400×3390 的扫描页解码要几十到上百毫秒，重排恰好落在
   * 页交界处，于是「每翻一页停一下」，连续滚动也会被瞬时满足的「到底」判定打断。
   *
   * 现在比例一旦拿到就只写进这个 ref，虚拟项高度由比例直接算出来（固定、不再测量）。
   * 未加载的页先用常见 2:3 估算；预取会提前把真实比例填进来，用户滚到时高度已经稳定。
   */
  const aspectsRef = useRef(new Map<number, number>())
  const aspectTickRaf = useRef<number | null>(null)
  const [aspectTick, setAspectTick] = useState(0)
  const reportAspect = useCallback((index: number, aspect: number): void => {
    if (!(aspect > 0) || !Number.isFinite(aspect)) return
    if (Math.abs((aspectsRef.current.get(index) ?? 0) - aspect) < 0.001) return
    aspectsRef.current.set(index, aspect)
    if (aspectTickRaf.current !== null) return
    aspectTickRaf.current = window.requestAnimationFrame(() => {
      aspectTickRaf.current = null
      setAspectTick((value) => value + 1)
    })
  }, [])
  /**
   * 预解析尺寸一到，先一次性填满比例表，再让虚拟列表重算。
   *
   * 这一步用 `useLayoutEffect`：第二次打开同一本书时，SQLite 的尺寸数组通常在
   * 首帧前就回来；如果放到普通 effect，用户会先看到按 2:3 估算的滚动条，
   * 下一帧再跳成真实长度 —— 正是本轮要消掉的变化。
   */
  useLayoutEffect(() => {
    if (pageSizes === null) return
    let changed = false
    pageSizes.forEach((size, index) => {
      if (size === null || size.width <= 0 || size.height <= 0) return
      const aspect = size.width / size.height
      if (Math.abs((aspectsRef.current.get(index) ?? 0) - aspect) < 0.001) return
      aspectsRef.current.set(index, aspect)
      changed = true
    })
    if (changed) setAspectTick((value) => value + 1)
  }, [pageSizes])
  useEffect(
    () => () => {
      if (aspectTickRaf.current !== null) window.cancelAnimationFrame(aspectTickRaf.current)
    },
    []
  )

  /**
   * 虚拟列表里多出**首尾两个哨兵**：
   *  虚拟下标 0            → 顶部哨兵
   *  虚拟下标 1..pageCount → 真实页面（真实页号 = 虚拟下标 - 1）
   *  虚拟下标 pageCount+1  → 底部哨兵
   *
   * 为什么要塞进虚拟列表而不是放在列表外面：哨兵必须**参与滚动高度计算**，
   * 否则「滚到底」的度量（`scrollHeight`）和哨兵的真实位置对不上，
   * 「到达末尾」的判定就成了猜。
   */
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: pageCount + 2,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => {
      if (index === 0 || index === pageCount + 1) return SENTINEL_PX
      // 读一次 tick，让 estimateSize 的闭包随比例更新而换新
      void aspectTick
      const aspect = aspectsRef.current.get(index - 1) ?? FALLBACK_ASPECT
      return Math.max(
        1,
        comicDisplayHeight(baseWidth, aspect > 0 ? aspect : FALLBACK_ASPECT, splitSpreads, zoom) +
          effectivePageGap
      )
    },
    /*
     * 自动阅读越快，需要的上下缓冲越多：0.1s/页时只留 2 页会在页交界前才开始取图。
     * 但也不能无限加大 —— 每个缓冲页都是一张 2400×3390 的解码图，5 页已经是内存上限。
     */
    overscan: Math.min(
      5,
      Math.max(2, Math.ceil(1500 / Math.max(AUTO_READ_MIN_INTERVAL_MS, autoReadIntervalMs ?? 3000)))
    )
  })

  // 比例补齐后重算总高；item 高度是估算值，不再依赖 DOM 测量，重算不会改滚动位置。
  // 必须用 layout effect：预解析尺寸在首帧前到达时，等 paint 后再 measure 会先画出
  // 一屏错误高度、下一帧再跳；这正是本轮要消掉的现象。
  useLayoutEffect(() => {
    /*
     * 先同步量一次，再在下一帧补量一次：useVirtualizer 在本组件的 layout effect
     * 之后才把自己的 options（含 estimateSize 闭包）刷新到实例上，第一次 measure
     * 可能仍按旧的 pageGap 算高度。补一帧才能让页间距真正进入虚拟项高度。
     */
    virtualizer.measure()
    const frame = requestAnimationFrame(() => virtualizer.measure())
    return () => cancelAnimationFrame(frame)
  }, [aspectTick, zoom, baseWidth, effectivePageGap, splitSpreads, virtualizer])

  // 图片高度由内联样式显式给出，缩放后 ResizeObserver 会自己重新测量，
  // 这里不需要重置虚拟列表的缓存，否则会短暂用过时的估算高度还原滚动位置。
  const noRemeasure = useCallback(() => undefined, [])
  const trackAnchor = useZoomAnchor(scrollRef, zoom, noRemeasure)

  const [current, setCurrent] = useState(() =>
    Math.min(Math.max(0, initialPage), Math.max(0, pageCount - 1))
  )
  const currentRef = useRef(current)
  currentRef.current = current

  /* ------------------- 自动阅读：平滑滚到下一页顶部（REQ-23.1） ------------------- */

  /**
   * ── 为什么是「滚到下一页的顶部」，不是「滚 0.9 屏」 ──────────────────────
   *
   * 漫画纵向是**一页一图**，页边界就是阅读单位。若按「0.9 × 视口高」滚，
   * 每拍都会比页边界少 0.1 屏：滚 4 拍就累积 0.4 屏的错位，
   * 用户会看到某一页永远卡在屏幕中间半截 —— 而且永远追不回来。
   *
   * 另一个理由是语义：自动阅读的推进单位本来就是 `nextAutoPage()`
   * = **页号 + 1**。滚动的落点必须与「页号」这一件事对齐，
   * 否则「现在是第几页」（顶栏数字、进度条、progress.json）会和
   * 「眼睛看到的画面」系统性错开。
   *
   * ── 为什么自己写 rAF 而不用 framer-motion ─────────────────────────────
   * 这个滚动容器被虚拟列表（tanstack virtual）接管，它靠 `scrollTop`
   * 反算要渲染哪些项。让 framer-motion 去动 transform / scrollTop
   * 会和虚拟列表打架（一边按旧 scrollTop 渲染，一边位移），
   * 表现是「滚过去的页是空白」。所以这里只用最原始的
   * `scrollTop = …`，每个 rAF 一帧，虚拟列表的 scroll 监听照常工作。
   */
  const animRef = useRef<AutoScrollAnim | null>(null)
  /**
   * 「动画进行中」的**同步**镜像。
   *
   * 为什么需要两份（ref + state）：ref 供 `nextAuto()` / `handleScroll`
   * 在事件里**同步**判断（state 要等下一次渲染才可见，一拍之内读不到），
   * state 只负责把 `data-lp-auto-scroll-animating` 这个 DOM 钩子刷出来。
   */
  const animatingRef = useRef(false)
  /** 动画状态的可观测镜像（只为了 `data-lp-auto-scroll-animating` 这个 DOM 钩子） */
  const [animatingUi, setAnimatingUi] = useState(false)
  /** 连续滚动的可观测镜像（只为 `data-lp-auto-scrolling` 钩子） */
  const [continuousUi, setContinuousUi] = useState(false)
  /** 动画状态上报给 ReaderShell（它要写到 `[data-lp-auto-read]` 上） */
  const onAutoScrollAnimatingRef = useRef(onAutoScrollAnimating)
  onAutoScrollAnimatingRef.current = onAutoScrollAnimating
  const onAutoScrollEndRef = useRef(onAutoScrollEnd)
  onAutoScrollEndRef.current = onAutoScrollEnd

  /* ---------------------------- 连续自动滚动（2026-11-22） ---------------------------- */
  /**
   * 与「翻页动画」并列的第二条自动滚动路径。
   *
   * 为什么不是把 `startAutoScroll` 的终点一直往后挪：虚拟列表总高会随图片
   * 测量变化，长距离动画的终点在几秒后就过期；而连续滚动每帧只关心
   * `scrollTop + speed*dt`，不依赖任何预先算好的终点。
   *
   * 与离散动画的关系：
   *  - 两者互斥（启动任何一个都会先掐掉另一个）；
   *  - `animatingRef` 仍然表示「有程序化滚动」，DOM 钩子照旧；
   *  - 但**页码重算**只被离散动画挡住：连续滚动需要实时更新当前页，
   *    否则页码/进度会停在起始页（见 computeCurrentPage 的门槛）。
   */
  const continuousRef = useRef(false)
  const continuousRafRef = useRef<number | null>(null)
  const continuousLastTsRef = useRef<number | null>(null)

  /**
   * 动画读间隔用的 ref：`nextAuto()` 必须是**稳定引用**
   * （它被塞进 `useImperativeHandle`，跟着 interval 变化重建没有意义），
   * 所以间隔走 ref 读最新值，而不是进依赖数组。
   */
  const intervalMsRef = useRef(autoReadIntervalMs)
  intervalMsRef.current = autoReadIntervalMs

  /**
   * 把「当前页重算」这件事的**最新闭包**存进 ref。
   *
   * 动画回调、用户中断、卸载清理都可能在「某一次渲染之后很久」才触发，
   * 那时直接调用渲染作用域里的函数会拿到过期的 `virtualizer` / `pageCount`。
   */
  const recomputeRef = useRef<() => void>(() => undefined)

  /** 只在状态真的变化时 setState（动画每帧都会经过这里，不能每帧都触发渲染） */
  const emitAnimating = useCallback((value: boolean): void => {
    if (animatingRef.current === value) return
    animatingRef.current = value
    setAnimatingUi(value)
    onAutoScrollAnimatingRef.current?.(value)
  }, [])

  const stopContinuousAutoScroll = useCallback((): void => {
    if (continuousRafRef.current !== null) {
      window.cancelAnimationFrame(continuousRafRef.current)
      continuousRafRef.current = null
    }
    continuousLastTsRef.current = null
    if (!continuousRef.current) return
    continuousRef.current = false
    setContinuousUi(false)
    emitAnimating(false)
    recomputeRef.current()
  }, [emitAnimating])

  /**
   * 启动连续滚动。
   *
   * `speed` 单位 px/s。每帧最多推进 50ms 的量：窗口被节流 / 断点调试回来时，
   * `timestamp` 可能一下跳几秒，不夹紧就会「瞬移一大段」，看起来像跳页。
   */
  const startContinuousAutoScroll = useCallback(
    (speed: number): void => {
      const node = scrollRef.current
      if (node === null || !(speed > 0)) return
      const previous = animRef.current
      if (previous !== null && previous.raf !== null) window.cancelAnimationFrame(previous.raf)
      animRef.current = null
      if (continuousRafRef.current !== null) {
        window.cancelAnimationFrame(continuousRafRef.current)
        continuousRafRef.current = null
      }
      continuousRef.current = true
      continuousLastTsRef.current = null
      setContinuousUi(true)
      emitAnimating(true)

      const frame = (timestamp: number): void => {
        if (!continuousRef.current) return
        const element = scrollRef.current
        if (element === null) {
          stopContinuousAutoScroll()
          return
        }
        const max = Math.max(0, element.scrollHeight - element.clientHeight)
        if (element.scrollTop >= max - 0.5) {
          stopContinuousAutoScroll()
          onAutoScrollEndRef.current?.()
          return
        }
        const last = continuousLastTsRef.current
        continuousLastTsRef.current = timestamp
        const dt = last === null ? 0 : Math.min(50, Math.max(0, timestamp - last))
        if (dt > 0) {
          element.scrollTop = Math.min(max, element.scrollTop + (speed * dt) / 1000)
        }
        continuousRafRef.current = window.requestAnimationFrame(frame)
      }
      continuousRafRef.current = window.requestAnimationFrame(frame)
    },
    [emitAnimating, stopContinuousAutoScroll]
  )

  /**
   * **中断**动画：停在**当前位置**（用户手动接管时就是这么要求的，
   * 不能在用户拽走之后又把页面弹到下一页）。
   *
   * 正常走完的收尾在 `frame()` 里（那里要吸附到终点），这里只管打断。
   * 中断后补一次「当前页重算」：动画期间我们刻意不重算
   * （每帧都是中间态，算了也只是噪声），中断这一次才是真正落地的那一页。
   */
  const interruptAutoScroll = useCallback((): void => {
    stopContinuousAutoScroll()
    const anim = animRef.current
    animRef.current = null
    if (anim !== null && anim.raf !== null) window.cancelAnimationFrame(anim.raf)
    emitAnimating(false)
    recomputeRef.current()
  }, [emitAnimating, stopContinuousAutoScroll])

  /**
   * 开始一段滚到 `to` 的动画。
   *
   * 三重防护，缺一不可：
   *  1. **同一时刻只允许一段动画**：先 `cancelAnimationFrame` 掉旧的 ——
   *     两段动画叠在一起会各写各的 `scrollTop`，表现是页面「飞」过去；
   *  2. `Math.abs(target - from) < 1` ⇒ 已经在目标位置，直接结束，不起动画；
   *  3. 每帧都复核 `animRef.current === anim`：一旦被中断
   *     （用户操作 / 卸载 / 新一拍）就立刻退出循环，不会再写一次 scrollTop。
   */
  const startAutoScroll = useCallback(
    (to: number, durationMs: number): void => {
      const node = scrollRef.current
      if (node === null) return

      // 离散翻页动画与连续滚动互斥：任一方启动都要先停掉另一方
      stopContinuousAutoScroll()
      const previous = animRef.current
      if (previous !== null && previous.raf !== null) window.cancelAnimationFrame(previous.raf)

      const max = Math.max(0, node.scrollHeight - node.clientHeight)
      const target = Math.min(max, Math.max(0, to))
      const from = node.scrollTop

      if (durationMs <= 0 || Math.abs(target - from) < 1) {
        animRef.current = null
        node.scrollTop = target
        emitAnimating(false)
        recomputeRef.current()
        return
      }

      const anim: AutoScrollAnim = {
        raf: null,
        from,
        to: target,
        durationMs,
        startedAt: null
      }
      animRef.current = anim
      emitAnimating(true)

      const frame = (timestamp: number): void => {
        // 被中断 / 被新动画顶掉：这一帧直接作废，绝不再写 scrollTop
        if (animRef.current !== anim) return
        const element = scrollRef.current
        if (element === null) {
          animRef.current = null
          emitAnimating(false)
          return
        }
        if (anim.startedAt === null) anim.startedAt = timestamp
        const progress = autoReadScrollProgress(timestamp - anim.startedAt, anim.durationMs)
        element.scrollTop = easedScrollTop(anim.from, anim.to, progress)
        if (progress >= 1) {
          element.scrollTop = anim.to
          animRef.current = null
          emitAnimating(false)
          recomputeRef.current()
          return
        }
        anim.raf = window.requestAnimationFrame(frame)
      }
      anim.raf = window.requestAnimationFrame(frame)
    },
    [emitAnimating, stopContinuousAutoScroll]
  )

  useEffect(() => {
    onPageChange(current)
  }, [current, onPageChange])

  /*
   * 预取：不再是「当前页 ±3 一次性全发」。
   *
   * ±3 会在每次页码变化时同时解码 7 张大图（每张 2400×3390、约 32MB 位图），
   * 主线程正好在页交界处被解码任务占满 —— 这就是「每页卡一下」的另一半原因。
   *
   * 现在改成：
   *  ① 前向多取（滚动方向确定是往下），后向只补 1 页；
   *  ② 串行取图：一次只解码一张，把 CPU 均匀摊到整个间隔里，而不是一次性打满。
   */
  const prefetchQueueRef = useRef<number[]>([])
  const prefetchingRef = useRef(false)
  const prefetchRunRef = useRef<() => Promise<void>>(async () => undefined)
  prefetchRunRef.current = async (): Promise<void> => {
    if (prefetchingRef.current) return
    prefetchingRef.current = true
    try {
      while (prefetchQueueRef.current.length > 0) {
        const target = prefetchQueueRef.current.shift()
        if (target === undefined) break
        await load(target).catch(() => undefined)
      }
    } finally {
      prefetchingRef.current = false
    }
  }
  useEffect(() => {
    const forward = Math.max(
      PREFETCH_RADIUS,
      Math.min(
        6,
        Math.ceil(
          1500 / Math.max(AUTO_READ_MIN_INTERVAL_MS, autoReadIntervalMs ?? 3000)
        )
      )
    )
    const targets: number[] = []
    for (let offset = 1; offset <= forward; offset += 1) targets.push(current + offset)
    targets.push(current - 1)
    for (const target of targets) {
      if (target < 0 || target >= pageCount) continue
      if (prefetchQueueRef.current.includes(target)) continue
      prefetchQueueRef.current.push(target)
    }
    void prefetchRunRef.current()
  }, [current, load, pageCount, autoReadIntervalMs])

  /* ---------------------------- 边缘判定（跨书连续） ---------------------------- */

  const onReachEndRef = useRef(onReachEnd)
  onReachEndRef.current = onReachEnd
  const onReachStartRef = useRef(onReachStart)
  onReachStartRef.current = onReachStart

  /**
   * 边缘状态机。
   *
   * `armed*` = 「用户确实到过这一侧的外面」，用来避免**打开就跳**：
   * 短于一屏的书在打开时末尾哨兵就已经在视口里，若无条件起算 800ms，
   * 用户刚点开就被扔进下一本。所以只有**先离开过这一侧**（armed），
   * 再次进入才起算停留。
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
   * 首次定位是否完成（给**非渲染路径**用：兜底轮询）。
   *
   * 为什么要有这道闸门：定位之前滚动位置还停在 0，
   * 兜底轮询若据此置 `armed`，就会把「打开在末页」误判成「读完」，
   * 800ms 后自动跳下一本 —— 正是 `armed` 这道闸门本身要防的事。
   *
   * 用 ref 而不是 state：轮询回调不在 React 渲染流程里，
   * 闭包捕获的 state 可能是上一帧的值。
   */
  const readyRef = useRef(false)

  /**
   * 「离开过边缘」的判定依据（规则见 core 的 `edgeAwayCounts`）：
   * - `lastScrollAtRef`：最近一次滚动位置变化的时刻 —— 首次定位的逐步落位也算「在动」；
   * - `intentAtRef`：最近一次用户主动操作（滚轮 / 指针 / 跳页）的时刻。
   * 只有「静置过」或「用户自己动的」才算用户到过边缘外面。
   */
  const lastScrollAtRef = useRef(0)
  const intentAtRef = useRef<number | null>(null)
  const noteIntent = useCallback((): void => {
    intentAtRef.current = performance.now()
  }, [])

  /**
   * 边缘状态机的**可观测快照**（暴露成 data-lp-comic-edge）。
   *
   * 为什么把它摊到 DOM 上：这个状态机有 4 个标志 + 2 个计时器，
   * 「为什么没切书」「为什么切了书」光看界面根本看不出来 ——
   * 只有把内部状态暴露出来，自动化断言才能区分
   * 「计时器没被清掉」和「计时器压根没启动」。
   *
   * 为什么走 DOM 属性而不是 React state：
   * 标签里带实时 `scrollTop`，连续滚动/自动滚动时几乎每帧都在变，
   * 用 setState 会把整棵阅读器（虚拟列表、顶栏、进度条）每一帧重渲染一次，
   * 表现就是「每过几秒卡一下」。这里直接写 attribute，只给 QA/debug 看，
   * 不进入 React 渲染路径。
   */
  const edgeLabelRef = useRef('')

  /**
   * 用**滚动度量**而不是哨兵元素的 getBoundingClientRect。
   *
   * 原因：哨兵是虚拟项，滚远之后会被卸载，元素引用随时为 null ——
   * 用元素判定就会出现「哨兵不在 DOM 里 ⇒ 到底了」的误判。
   * 滚动度量永远可用，且与哨兵的真实位置严格对应：
   * 内容总高 = 真实页 + 首尾两条 200px 带子，所以
   *   末尾哨兵进入视口 ⟺ 视口下沿越过「真实页底部」⟺ scrollTop + clientHeight > scrollHeight - 200
   *   开头哨兵进入视口 ⟺ 视口上沿还在首条带子里 ⟺ scrollTop < 200
   */
  const computeEdges = useCallback((): { atStart: boolean; atEnd: boolean } | null => {
    const node = scrollRef.current
    if (node === null) return null
    const contentHeight = node.scrollHeight
    if (contentHeight <= 0) return null
    return {
      atEnd: node.scrollTop + node.clientHeight > contentHeight - SENTINEL_PX,
      atStart: node.scrollTop < SENTINEL_PX
    }
  }, [])

  const evaluateEdges = useCallback(() => {
    const node = scrollRef.current
    if (node === null) return
    const contentHeight = node.scrollHeight
    if (contentHeight <= 0) return
    const edge = edgeRef.current
    const atEnd = node.scrollTop + node.clientHeight > contentHeight - SENTINEL_PX
    const atStart = node.scrollTop < SENTINEL_PX

    const label = [
      atStart ? 'atStart' : '-',
      atEnd ? 'atEnd' : '-',
      `h${Math.round(contentHeight)}`,
      `t${Math.round(node.scrollTop)}`,
      edge.armedStart ? 'armedStart' : '-',
      edge.armedEnd ? 'armedEnd' : '-',
      edge.timerStart !== null ? 'timerStart' : '-',
      edge.timerEnd !== null ? 'timerEnd' : '-'
    ].join(' ')
    if (label !== edgeLabelRef.current) {
      edgeLabelRef.current = label
      node.setAttribute('data-lp-comic-edge', label)
    }

    // 「到过边缘外面」只有静置过 / 用户主动动过才算（首次定位的逐步落位不算）
    const away = readyRef.current && edgeAwayCounts(false, performance.now(), lastScrollAtRef.current, intentAtRef.current)

    if (!atEnd) {
      if (away) edge.armedEnd = true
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
         * 而那条 scroll 事件还没派发到（见下面轮询的注释）。
         * 所以计时器到期时按**当前**度量再判一次，不在边缘就不触发。
         */
        const current = computeEdges()
        if (current === null || !current.atEnd) {
          edge.firedEnd = false
          return
        }
        edge.firedEnd = true
        onReachEndRef.current?.()
      }, DWELL_MS)
    }

    if (!atStart) {
      if (away) edge.armedStart = true
      edge.firedStart = false
      if (edge.timerStart !== null) {
        window.clearTimeout(edge.timerStart)
        edge.timerStart = null
      }
    } else if (edge.armedStart && !edge.firedStart && edge.timerStart === null) {
      edge.timerStart = window.setTimeout(() => {
        edge.timerStart = null
        // 复核：同上面 —— 等待期间可能已经滚开了
        const current = computeEdges()
        if (current === null || !current.atStart) {
          edge.firedStart = false
          return
        }
        edge.firedStart = true
        onReachStartRef.current?.()
      }, DWELL_MS)
    }
  }, [computeEdges])

  // 挂载后 / 宽度变化后评估一次 —— 但必须等首次定位完成：定位之前位置在 0，
  // 此刻判定「不在末尾」会把 armedEnd 置上，落位到末页的那一下就直接起算停留，
  // 800ms 后把一本「打开在末页」的书误判成读完 → 自动跳下一本。
  useEffect(() => {
    if (!readyRef.current) return
    evaluateEdges()
  }, [evaluateEdges, width])

  /**
   * 边缘判定的**兜底轮询**。
   *
   * 为什么必须有它：边缘判定挂在 scroll 事件上，而 **scroll 事件会被主线程
   * 阻塞推迟** —— 图片解码 + 虚拟列表重排期间，滚动事件可能晚几百毫秒才派发。
   * 那段时间里「用户已经滚开了」这件事还没被记录下来，800ms 的计时器就白白跑完，
   * 结果是「明明已经滚回顶了，���还是切了下一本」。
   *
   * 判定只看**当前**的滚动度量，所以事件早到晚到都不影响结论：
   * scroll 事件负责「立刻响应」，轮询负责「兜底拉回状态」。
   */
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!readyRef.current) return
      evaluateEdges()
    }, EDGE_POLL_MS)
    return () => window.clearInterval(timer)
  }, [evaluateEdges])

  // 卸载时清掉未到期的计时器，避免卸载后还回调一次
  useEffect(() => {
    const edge = edgeRef.current
    return () => {
      if (edge.timerEnd !== null) window.clearTimeout(edge.timerEnd)
      if (edge.timerStart !== null) window.clearTimeout(edge.timerStart)
      edge.timerEnd = null
      edge.timerStart = null
    }
  }, [])

  /**
   * 当前页的计算必须**延后一帧**。
   *
   * 滚动事件触发的那一刻，虚拟列表还没按新位置重算区间 ——
   * `getVirtualItems()` 返回的还是**旧区间**的项。于是「滚到底」算出来的
   * 当前页会停在中间某一页，进度也就存错了（实测存成第 2 页而不是末页）。
   *
   * 延后一帧后 React 已经用新位置重渲染过，拿到的就是新区间。
   * 这也是小说阅读器早就用 rAF 节流的原因。
   */
  const scrollRaf = useRef<number | null>(null)

  /** 真正干活的那一步：按视口中点算「现在是第几页」 */
  const computeCurrentPage = useCallback((): void => {
    /**
     * 动画进行中一律不算。
     *
     * 除了 `handleScroll` 会提前返回，这里还要再挡一次：
     * 上一拍可能已经排了一个 rAF，它会在动画开始**之后**才执行 ——
     * 那一帧拿到的是动画的中间态，会把页码和 `onPageChange` 带进沟里。
     * 收尾时（`animatingRef` 已复位）会重新排一帧，那一帧才是真值。
     */
    if (animatingRef.current && !continuousRef.current) return
    const node = scrollRef.current
    if (!node) return
    const items = virtualizer.getVirtualItems()
    if (items.length === 0) return
    const midpoint = node.scrollTop + node.clientHeight / 2
    let best = items[0]
    if (!best) return
    let bestDistance = Number.POSITIVE_INFINITY
    for (const item of items) {
      const center = item.start + item.size / 2
      const distance = Math.abs(center - midpoint)
      if (distance < bestDistance) {
        bestDistance = distance
        best = item
      }
    }
    // 虚拟下标 → 真实页号（首尾各有一个哨兵）
    const page = Math.min(Math.max(0, best.index - 1), Math.max(0, pageCount - 1))
    if (page !== currentRef.current) {
      currentRef.current = page
      setCurrent(page)
    }
  }, [virtualizer, pageCount])

  /** 排一帧「当前页重算」（同一时刻只排一帧） */
  const schedulePageRecompute = useCallback((): void => {
    if (scrollRaf.current !== null) return
    scrollRaf.current = window.requestAnimationFrame(() => {
      scrollRaf.current = null
      computeCurrentPage()
    })
  }, [computeCurrentPage])

  recomputeRef.current = schedulePageRecompute

  const handleScroll = useCallback(() => {
    trackAnchor()
    lastScrollAtRef.current = performance.now()
    // 首次定位的滚动不参与边缘判定：它一路经过「不在末尾」的位置，会把 armedEnd 置上
    if (readyRef.current) evaluateEdges()
    /**
     * 自动滚动动画进行中**不重算当前页**。
     *
     * 动画每帧都在改 scrollTop，此刻 `virtualizer.getVirtualItems()` 还是
     * 上一帧的区间，算出来的「当前页」全是中间态 —— 那会让顶栏页码
     * 在动画途中乱跳、让 `onPageChange` 连发好几次、让 progress.json
     * 记下一个中途页。动画收尾（正常走完 / `interruptAutoScroll`）会补一次重算，
     * 那一次才是真正落地的页。
     */
    if (animatingRef.current && !continuousRef.current) return
    schedulePageRecompute()
  }, [evaluateEdges, schedulePageRecompute, trackAnchor])

  // 卸载时取消未执行的帧
  useEffect(() => {
    return () => {
      if (scrollRaf.current !== null) {
        window.cancelAnimationFrame(scrollRaf.current)
        scrollRaf.current = null
      }
    }
  }, [])

  /**
   * 卸载 / 切书时**清掉残留动画**。
   *
   * 切书会让 `ReaderShell` 整体重挂载（`key={book.id}`），
   * 滚动容器一换，旧动画的 rAF 若还活着就会去写一个已经不在文档里的
   * 元素（`scrollRef.current` 变成 null）—— 虽然写了也没效果，
   * 但循环不会自己停，会一直空转到下一次 GC。
   * 所以这里直接掐掉，且**不**调 setState（组件正在卸载）。
   */
  useEffect(() => {
    return () => {
      const anim = animRef.current
      animRef.current = null
      animatingRef.current = false
      continuousRef.current = false
      if (anim !== null && anim.raf !== null) window.cancelAnimationFrame(anim.raf)
      if (continuousRafRef.current !== null) {
        window.cancelAnimationFrame(continuousRafRef.current)
        continuousRafRef.current = null
      }
    }
  }, [])

  /**
   * 用户手动操作 ⇒ **立刻中断自动滚动动画**，停在当前位置。
   *
   * 判定事件与 ReaderShell 的「用户接管」完全一致（wheel / touchstart /
   * click），绝不用 `scroll` —— 动画自己就在派发 scroll，
   * 用它会把每一段动画都在第一帧掐掉。
   *
   * 鼠标用 click 而不是 pointerdown：按下产生的 pointerdown 在拖动滚动条时
   * 也会连发，用户只是按一下没点成也会把连续滚动掐断。
   *
   * 这里只管「停动画」；「暂停自动阅读」由 ReaderShell 的监听器负责
   * （两件事分开，是因为自动阅读的暂停还需要更新顶栏胶囊的状态）。
   */
  useEffect(() => {
    const node = scrollRef.current
    if (node === null) return
    function onUserIntent(): void {
      if (animatingRef.current) interruptAutoScroll()
    }
    node.addEventListener('wheel', onUserIntent, { passive: true })
    node.addEventListener('touchstart', onUserIntent, { passive: true })
    node.addEventListener('click', onUserIntent)
    return () => {
      node.removeEventListener('wheel', onUserIntent)
      node.removeEventListener('touchstart', onUserIntent)
      node.removeEventListener('click', onUserIntent)
    }
  }, [interruptAutoScroll])

  const goTo = useCallback(
    (index: number) => {
      if (pageCount <= 0) return
      const target = Math.min(Math.max(0, index), pageCount - 1)
      // 跳页是用户主动操作：滚离边缘要算数（键盘 / 进度条都走这里）
      noteIntent()
      // 真实页号 → 虚拟下标（+1 是顶部哨兵）
      virtualizer.scrollToIndex(target + 1, { align: 'start' })
      currentRef.current = target
      setCurrent(target)
    },
    [pageCount, virtualizer, noteIntent]
  )

  /**
   * 自动阅读用的一步（REQ-21 / REQ-23.1）。
   *
   * 走到末页返回 false，**不跳下一本**：
   * 「到末尾之后怎么办」是外壳（ReaderShell）的事 ——
   * ttb 下它可能预读下一本并无缝切过去，ltr/rtl 下它就停住 + 提示。
   * 阅读内核只负责「这一本里还能不能往前走」。
   *
   * ★ 推进方式：**动画滚到「下一页的顶部」**（不是滚 0.9 屏，也不是瞬移）。
   *   - 瞬移（旧的 `scrollToIndex`）在 3s 一拍下太跳，观感像闪屏；
   *   - 滚 0.9 屏会与页边界累积错位（见上面那段注释）。
   *
   * ★ 动画进行中直接返回 `true`（视为「已推进」）：
   * 两拍叠在一起会各写各的 scrollTop，表现是页面「飞」过好几页。
   *
   * ★ 页号**立刻**前进（`currentRef` / `setCurrent`），与旧版瞬移行为一致：
   * 顶栏页码、进度条、`progress.json` 都以页号为准，
   * 它们不该等动画落地才更新；动画只影响「眼睛看到的位置」。
   */
  const nextAuto = useCallback((): boolean => {
    if (animatingRef.current) return true
    const next = nextAutoPage(currentRef.current, pageCount)
    if (next === null) return false
    const offset = virtualizer.getOffsetForIndex(next + 1, 'start')
    currentRef.current = next
    setCurrent(next)
    if (offset === undefined) {
      // 量不出来（书太短 / 还没测量完）：退回瞬移，至少不会卡住不动
      goTo(next)
      return true
    }
    startAutoScroll(offset[0], autoReadScrollDurationMs(intervalMsRef.current ?? 0))
    return true
  }, [goTo, pageCount, startAutoScroll, virtualizer])

  useImperativeHandle(
    ref,
    () => ({
      next: () => goTo(currentRef.current + 1),
      prev: () => goTo(currentRef.current - 1),
      goTo,
      nextAuto
    }),
    [goTo, nextAuto]
  )

  const jumped = useRef(false)
  /**
   * 是否已经完成首次定位。
   *
   * 首次定位必须等宽度已知（页高估算依赖宽度），而宽度来自 ResizeObserver，
   * 所以它发生在挂载后的第一帧左右。UI 层用它判断「可以开始滚了」——
   * 否则自动化脚本会在定位之前就滚动，位置被顶回去（表现为「滚到底却没到底」）。
   */
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (jumped.current || width <= 0) return
    jumped.current = true
    const targetPage = Math.min(Math.max(0, currentRef.current), Math.max(0, pageCount - 1))
    /*
     * 先等当前页的真实比例到位再定位：首屏页往往是 2:3 以外的比例，
     * 先按估算定位、再被真实高度顶走，用户看到的就是「一打开就跳一下」。
     */
    void load(targetPage)
      .then((entry) => {
        if (entry.aspect > 0) {
          aspectsRef.current.set(targetPage, entry.aspect)
          setAspectTick((value) => value + 1)
        }
      })
      .catch(() => undefined)
      .finally(() => {
        // 定位本身算一次「在动」：落位是逐步完成的（行高随解码变化），
        // 在它静置下来之前，离开边缘的判定不成立（见 core 的 edgeAwayCounts）
        lastScrollAtRef.current = performance.now()
        virtualizer.scrollToIndex(targetPage + 1, { align: 'start' })
        // 初始跳转之后立刻评估一次：此刻若已经在末尾（短书），
        // armed 保持 false，用户必须先离开末尾再回来才会触发切书。
        evaluateEdges()
        readyRef.current = true
        setReady(true)
      })
  }, [width, virtualizer, evaluateEdges, load, pageCount])

  /**
   * 用户主动操作（滚轮 / 指针按下）记一笔：哪怕位置还在动，
   * 滚离边缘也算「到过外面」—— 否则快速一甩滚离末尾再回来，切书判定会不认。
   */
  useEffect(() => {
    const node = scrollRef.current
    if (node === null) return
    node.addEventListener('wheel', noteIntent, { passive: true })
    node.addEventListener('pointerdown', noteIntent, { passive: true })
    return () => {
      node.removeEventListener('wheel', noteIntent)
      node.removeEventListener('pointerdown', noteIntent)
    }
  }, [noteIntent])

  /**
   * 连续自动滚动的启停。
   *
   * 速度换算：「一个平均页高 = 一个间隔」——用户调 3s，读起来就是约 3 秒过一页，
   * 但画面是**一直在动**的，不再是每 3 秒跳一次。
   *
   * 平均页高用虚拟列表的估算式（`max(320, 宽×1.4)`）而不是当前页真实高度：
   * 长条漫画的页高差异极大，用真实高度会让速度在翻页时忽快忽慢。
   */
  useEffect(() => {
    if (!autoScrollActive || !ready || pageCount <= 0) {
      stopContinuousAutoScroll()
      return
    }
    const pageHeight = Math.max(320, baseWidth * 1.4) * zoom + effectivePageGap
    const interval = Math.max(AUTO_READ_MIN_INTERVAL_MS, autoReadIntervalMs ?? 3000)
    const speed = Math.max(1, (Math.max(1, pageHeight) / interval) * 1000)
    startContinuousAutoScroll(speed)
    return () => stopContinuousAutoScroll()
  }, [
    autoScrollActive,
    ready,
    pageCount,
    baseWidth,
    zoom,
    effectivePageGap,
    autoReadIntervalMs,
    startContinuousAutoScroll,
    stopContinuousAutoScroll
  ])

  const comicOcrEnabled = useAppStore((state) => state.comicOcrEnabled)
  const [ocrOpen, setOcrOpen] = useState(false)
  /**
   * 有预解析尺寸时，等 `aspectTick` 走过一轮再宣告 ready。
   *
   * `pageSizes` 非空只代表 IPC 回来了；虚拟列表还要在 layout effect 里
   * `measure()` 一次才会把 fallback 高度换成真实比例。提前把 ready 置 true，
   * 外部量到的就是旧的 2:3 总高（实测 15955 → 8247）。
   */
  const hasPrecomputed = pageSizes?.some((size) => size !== null) ?? false
  const layoutSettled = !hasPrecomputed || aspectTick > 0
  return (
      <>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
      data-lp-comic-scroll
      data-lp-comic-page={current}
      data-lp-comic-page-count={pageCount}
      data-page-count={pageCount}
      data-lp-page-gap={effectivePageGap}
      data-lp-comic-width-mode={widthMode}
      data-lp-comic-split={splitSpreads ? 'true' : 'false'}
      data-lp-comic-panorama={panorama ? 'true' : 'false'}
      data-lp-comic-ready={ready && pageSizes !== null && layoutSettled ? 'true' : 'false'}
      data-lp-auto-scroll-animating={animatingUi ? 'true' : 'false'}
      data-lp-auto-scrolling={continuousUi ? 'true' : 'false'}
      className="lp-hide-scrollbar h-full w-full overflow-y-auto overflow-x-auto overscroll-contain bg-reader-canvas"
      style={{ visibility: pageSizes === null ? 'hidden' : 'visible' }}
    >
      <div
        className={cn('relative w-full', panorama ? 'px-0' : 'px-3')}
        // 虚拟列表的总高只该在测量后立刻生效，不能参与任何 CSS 过渡：
        // 实测首帧会被外面的 transition:all 以 150ms 从旧总高（15955）补间到真实值（8247），
        // 滚动条因此在首屏可见地缩一次。
        style={{ height: virtualizer.getTotalSize(), transition: 'none' }}
      >
        {virtualizer.getVirtualItems().map((item) => {
          if (item.index === 0) {
            return (
              <div
                key={item.key}
                data-index={item.index}
                ref={virtualizer.measureElement}
                className="absolute left-0 top-0 w-full"
                style={{ transform: `translateY(${item.start}px)` }}
              >
                <Sentinel kind="start" height={SENTINEL_PX} />
              </div>
            )
          }
          if (item.index === pageCount + 1) {
            return (
              <div
                key={item.key}
                data-index={item.index}
                ref={virtualizer.measureElement}
                className="absolute left-0 top-0 w-full"
                style={{ transform: `translateY(${item.start}px)` }}
              >
                <Sentinel kind="end" height={SENTINEL_PX} />
              </div>
            )
          }
          return (
            <div
              key={item.key}
              data-index={item.index}
              data-page-height={item.size}
              data-lp-comic-page-index={item.index - 1}
              className="absolute left-0 top-0 w-full"
              style={{ height: item.size, transform: `translateY(${item.start}px)` }}
            >
              <ComicPage
                index={item.index - 1}
                load={load}
                zoom={zoom}
                baseWidth={baseWidth}
                splitSpreads={splitSpreads}
                panorama={panorama}
                onAspect={reportAspect}
              />
            </div>
          )
        })}
      </div>
    </div>
      {comicOcrEnabled ? (
        <button
          type="button"
          data-testid="comic-ocr-open"
          onClick={() => setOcrOpen(true)}
          className="fixed bottom-5 right-5 z-40 h-9 rounded-full border border-white/20 bg-black/65 px-3 text-caption text-white/80 hover:bg-black/80"
        >
          {t('comic-ocr.action')}
        </button>
      ) : null}
      {ocrOpen ? (
        <ComicOcrDialog
          bookId={bookId}
          fileRevision={fileRevision}
          pageIndex={current}
          pageLabel={t('comic-ocr.page', { page: current + 1 })}
          onClose={() => setOcrOpen(false)}
        />
      ) : null}
      </>
  )
})
