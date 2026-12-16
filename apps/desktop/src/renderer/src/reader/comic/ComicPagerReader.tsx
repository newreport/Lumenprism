import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import {
  DRAG_SLOP_PX,
  DRAG_VELOCITY_WINDOW_MS,
  flickVelocity,
  dragTurnStep,
  edgeAwayCounts,
  edgeState,
  flipBeyond,
  landedOnSlot,
  nextAutoPage,
  pageAtScroll,
  pageOfSlot,
  pagerAnchor,
  slotOfPage,
  slotStart,
  slotExtent,
  visibleSlots,
  type ComicDirection,
  type ComicLayout
} from '@reader/core'
import { useElementWidth, readableError } from '../shared/hooks'
import { ComicOcrDialog } from '../shared/ComicOcrDialog'
import { useComicPageSizes, useComicPageSource, type PageEntry } from './comicPageSource'
import { playSimulatedTurn } from '../shared/pageTurnFx'
import type { ReaderCommonProps, ReaderHandle } from '../shared/types'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'

/**
 * 越界提示带的厚度（px）。
 *
 * 与纵向滚动阅读器同口径：它同时是「越过书边界」的度量与视觉留白。
 */
const SENTINEL_PX = 200

/**
 * 「读完」判定：越界带进入视口后需停留的时长（REQ-05.9）。
 *
 * 与纵向阅读器同口径：纯「到边」会被快速划过误触发。
 */
const DWELL_MS = 800

/**
 * 边缘判定的兜底轮询间隔（ms）。
 *
 * 与纵向阅读器同口径：scroll 事件会被主线程阻塞推迟（图片解码 + 虚拟列表
 * 重排），只靠事件的话，「已经滑开」这件事可能几百毫秒都没被记录，
 * 800ms 的计时器就白白跑完。判定只看当前度量，事件早晚不影响结论。
 */
const EDGE_POLL_MS = 150

/**
 * 落位重试的上限帧数（≈ 8 帧 / 130ms）。
 *
 * 落位不是「写一次 scrollLeft」就能完成的：容器刚挂载时内容宽度还没长出来，
 * 写入会被浏览器夹短。这里按帧重试，直到真的落在目标槽位上。
 *
 * ★ 必须有上限：极端布局（窗口比内容还宽、视口 0 宽）下永远落不了位，
 * 没有上限就会让阅读器永远停在「未就绪」—— 边缘判定被闸住、翻页也不响应。
 * 到期就算没落位也必须置 ready。
 */
const ANCHOR_MAX_FRAMES = 8

/** 左右翻页「滑动」动画时长（ms） */
const PAGE_SLIDE_MS = 260
/** 左右翻页「仿真」动画时长（ms） */
const PAGE_SIMULATE_MS = 560
/** 左右翻页「淡入」动画时长（ms） */
const PAGE_FADE_MS = 180

export interface ComicPagerReaderProps extends ReaderCommonProps {
  /** 书文件身份（体积 + mtime + 页数）；进 lpcomic 地址，文件替换后缓存换一代 */
  fileRevision: string
  /** 横向翻页方向：ltr = 从左往右，rtl = 从右往左 */
  direction: Extract<ComicDirection, 'ltr' | 'rtl'>
  /** 双页阅读：一屏放两页，翻页按「跨页」步进 */
  doublePage?: boolean
  /** 双页时首页单独一屏（封面不被右页挤掉一半） */
  firstPageSingle?: boolean
  /** 双页中缝像素；正值为间隙，负值表示两页重叠；0 = 两页紧贴 */
  spreadGap?: number
}

function PagerPage({
  pages,
  load,
  zoom,
  spreadGap = 0
}: {
  /** 单页 = 1 个索引；双页 = 2 个索引（rtl 时已按阅读顺序反排） */
  pages: number[]
  load(index: number): Promise<PageEntry>
  zoom: number
  spreadGap?: number
}): JSX.Element {
  const [entries, setEntries] = useState<Array<PageEntry | null>>(() =>
    pages.map(() => null)
  )
  const [failed, setFailed] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const key = pages.join(',')

  useEffect(() => {
    let cancelled = false
    setFailed(null)
    setEntries(pages.map(() => null))
    pages.forEach((page, slot) => {
      load(page).then(
        (result) => {
          if (cancelled) return
          setEntries((previous) => {
            const next = [...previous]
            next[slot] = result
            return next
          })
        },
        (error: unknown) => {
          if (!cancelled) setFailed(readableError(error, t('image.load-failed')))
        }
      )
    })
    return () => {
      cancelled = true
    }
    // pages 的数组身份每帧都会变，用 key 作为唯一依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, load, attempt])

  if (failed) {
    return (
      <div className="flex w-full max-w-[420px] flex-col items-center justify-center gap-2 rounded-card border border-white/10 bg-white/[0.04] px-6 py-10 text-center">
        <p className="text-callout text-white/60">{t('image.page-load-failed', { count: (pages[0] ?? 0) + 1 })}</p>
        <p className="max-w-[360px] truncate text-caption text-white/30">{failed}</p>
        <button
          type="button"
          onClick={() => {
            setEntries(pages.map(() => null))
            setAttempt((value) => value + 1)
          }}
          className="mt-1 rounded-full border border-white/15 px-3 py-1 text-footnote text-white/70 transition-colors hover:border-white/30 hover:text-white"
        >
          {t('common.retry')}</button>
      </div>
    )
  }

  /**
   * 双页时每一页的「半屏槽」。
   *
   * 为什么不直接把两张 `<img>` 塞进同一个 flex 行：
   *  `object-contain` 在**自己的盒子**里居中。图比半屏窄时，图片内容离中线
   *  还差一截 —— 中缝设成 0 也能看见黑边。而且 `scale(zoom)` 是围绕图片中心
   *  放大的，放大后图片会越过中线压到另一页上。
   * 所以这里给每页一个 **overflow-hidden 的半屏 wrapper**，图片贴着中线一侧
   * 对齐、超出部分由 wrapper 自己裁掉；正/负 `spreadGap` 仍按原来的语义
   * 只作用在两个 wrapper 的间距上。
   */
  const double = pages.length > 1
  const positiveGap = Math.max(0, spreadGap)
  const overlap = Math.max(0, -spreadGap)
  const halfWidth = double
    ? spreadGap < 0
      ? `calc((100% + ${overlap}px) / 2)`
      : `calc((100% - ${positiveGap}px) / 2)`
    : '100%'

  return (
    <div
      className="flex h-full w-full items-stretch justify-center"
      style={{ gap: positiveGap }}
      data-lp-spread={double ? 'true' : 'false'}
    >
      {pages.map((page, slot) => {
        const entry = entries[slot]
        if (!entry) {
          return (
            <div
              key={`skeleton-${page}`}
              data-lp-spread-half={slot === 0 ? 'left' : 'right'}
              className="h-full animate-pulse overflow-hidden bg-white/[0.04]"
              style={{
                width: halfWidth,
                marginLeft: slot === 1 && spreadGap < 0 ? spreadGap : 0,
                flex: '0 0 auto'
              }}
            />
          )
        }
        return (
          <div
            key={page}
            data-lp-spread-half={slot === 0 ? 'left' : 'right'}
            className="flex h-full items-center overflow-hidden"
            style={{
              width: halfWidth,
              // 负值重叠：右槽整体左移，两页在中线附近叠起来；
              // 正值间隙：交给外层 flex 的 gap，槽本身不加 margin。
              marginLeft: slot === 1 && spreadGap < 0 ? spreadGap : 0,
              justifyContent: double ? (slot === 0 ? 'flex-end' : 'flex-start') : 'center',
              flex: '0 0 auto'
            }}
          >
            <img
              src={entry.url}
              alt={t('image.page-number', { page: page + 1 })}
              draggable={false}
              decoding="async"
              data-testid="comic-page-image"
              data-media-type={entry.mediaType}
              data-animated={entry.animated ? 'true' : 'false'}
              className="lp-page-image max-h-full max-w-full select-none object-contain"
              style={{
                // 贴中线一侧：左页贴右、右页贴左。这样即使图比半屏窄，
                // 图像边缘也落在中线上，0 中缝不会留出黑边。
                transform: `scale(${zoom})`,
                transformOrigin: double ? (slot === 0 ? 'right center' : 'left center') : 'center'
              }}
            />
          </div>
        )
      })}
    </div>
  )
}

/**
 * 横向翻页器（REQ-06.4 / 06.5 / 06.13）。
 *
 * 与纵向滚动阅读器是**两条独立的渲染路径**：
 *  - 槽位编号完全一致（0 = 物理首端提示带，1..n = 页，n+1 = 物理末端提示带）；
 *  - 差别只在「哪一页放在哪个槽位」—— rtl 把页序在**数据层**反过来
 *    （槽位 1 放最后一页、槽位 n 放第一页）。
 *
 * 为什么不用 CSS `direction: rtl` 去「凑」：
 * `direction` 只翻转文字与内联流，翻不动绝对定位的槽位（`translateX`
 * 不受 direction 影响）。用 direction 凑出来的效果是「文字反了、页序没反」——
 * 那是错的。所以 rtl 必须在数据层真的把页序反过来。
 *
 * 为什么不用虚拟列表库：
 * 这里的槽位宽度是**解析式**已知的（一屏一页 = 视口宽度），
 * 用库的测量缓存反而要处理「窗口变宽 → 缓存失效 → 滚动位置漂移」，
 * 自己算反而更短也更可测（几何函数在 @reader/core 里，有单测）。
 */
export const ComicPagerReader = forwardRef<ReaderHandle, ComicPagerReaderProps>(
  function ComicPagerReader(
    { bookId, fileRevision, pageCount, initialPage, zoom, onPageChange, onReachEnd, onReachStart, direction, doublePage = false, firstPageSingle = false, spreadGap = 0 },
    ref
  ) {
    const scrollRef = useRef<HTMLDivElement | null>(null)
    const measured = useElementWidth(scrollRef)
    /** 一屏一页：槽位宽度 = 视口宽度 */
    const slotWidth = measured > 0 ? measured : 720

    /**
     * 「首页单排」只在双页模式且不止一页时成立：
     * 第 0 屏 = 第 1 页（封面）独占，之后每屏两页。
     * 槽位（view）仍然是等宽的一屏，核心几何函数无需感知非均匀页组。
     */
    const firstSingleActive = doublePage && firstPageSingle && pageCount > 1

    /**
     * 核心几何只认识「槽位数」，不认识「这本书多少页」。
     * 双页模式把每两页合成一个槽位，其他逻辑（rtl 反序、越界判定、自动翻页）
     * 全部继续复用 core 的纯函数 —— 不需要在每个函数里再判别一次单/双页。
     */
    const viewCount = firstSingleActive
      ? 1 + Math.max(0, Math.ceil((pageCount - 1) / 2))
      : doublePage
        ? Math.max(1, Math.ceil(pageCount / 2))
        : pageCount

    /** 槽位 → 该屏实际渲染的页号（阅读顺序，未按 rtl 反排）。 */
    const pagesOfView = useCallback(
      (view: number): number[] => {
        if (!doublePage) {
          const page = Math.min(Math.max(0, view), Math.max(0, pageCount - 1))
          return pageCount > 0 ? [page] : []
        }
        if (firstSingleActive) {
          if (view <= 0) return [0]
          const first = 1 + (view - 1) * 2
          if (first >= pageCount) return []
          return first + 1 < pageCount ? [first, first + 1] : [first]
        }
        const first = view * 2
        if (first >= pageCount) return []
        return first + 1 < pageCount ? [first, first + 1] : [first]
      },
      [doublePage, firstSingleActive, pageCount]
    )

    /** 页号 → 所在槽位（用于跳页与进度回填）。 */
    const viewOfPage = useCallback(
      (page: number): number => {
        if (!doublePage) return Math.min(Math.max(0, page), Math.max(0, viewCount - 1))
        if (firstSingleActive) {
          return page <= 0 ? 0 : 1 + Math.floor((page - 1) / 2)
        }
        return Math.floor(Math.max(0, page) / 2)
      },
      [doublePage, firstSingleActive, viewCount]
    )

    const layout = useMemo<ComicLayout>(
      () => ({ slotWidth, sentinelPx: SENTINEL_PX, pageCount: viewCount }),
      [slotWidth, viewCount]
    )

    const pageSizes = useComicPageSizes(bookId, fileRevision)
    const load = useComicPageSource(bookId, pageSizes, fileRevision)

    const [current, setCurrent] = useState(() =>
      Math.min(
        Math.max(0, viewOfPage(initialPage)),
        Math.max(0, viewCount - 1)
      )
    )
    const currentRef = useRef(current)
    currentRef.current = current

    /** 翻页动画（设置页 / 阅读器菜单同一份 store 值） */
    const pageTurnAnimation = useAppStore((state) => state.pageTurnAnimation)
    const comicOcrEnabled = useAppStore((state) => state.comicOcrEnabled)
    const [ocrOpen, setOcrOpen] = useState(false)
    /** 滑动动画正在跑：期间不按滚动位置回算页号，避免页码在中间态乱跳 */
    const animatingRef = useRef(false)
    const animRafRef = useRef<number | null>(null)
    /**
     * 跟手拖拽的状态（鼠标 / 触控 / 触控笔统一走 Pointer Events）。
     *
     * 鼠标在横向滚动容器上本来拖不动（原生只认滚轮与触控板），桌面漫画阅读器的
     * 惯例是「按住往左拖 = 翻下一页」。拖动期间直接写 `scrollLeft` 让页面跟手，
     * 松手按「位移够不够 / 甩得快不快」决定翻过去还是弹回（`dragTurnStep`）。
     */
    const dragRef = useRef<{
      pointerId: number
      startX: number
      startScroll: number
      base: number
      /** 松手前最后一次采样的时间：判断「松手前停顿过」（停顿过就不算甩动） */
      lastT: number
      /** 最近一串 `[timeStamp, clientX]`，松手时按窗口取平均速度（见 core 的 `flickVelocity`） */
      samples: Array<[number, number]>
      moved: boolean
    } | null>(null)
    /** 拖拽进行中：滚动事件只做页号回算，不做边缘判定（哨兵带里停久了会触发换书） */
    const draggingRef = useRef(false)
    /** 刚结束了一次拖拽：紧随其后的那一下 click 必须吞掉，不能再当成点击分区 */
    const swallowClickRef = useRef(false)
    /** 挂起中的落位重试帧：用户一旦主动翻页，必须立刻取消，不能把位置抢回锚点 */
    const anchorRaf = useRef<number | null>(null)

    const stopPageAnimation = useCallback((): void => {
      if (animRafRef.current !== null) {
        window.cancelAnimationFrame(animRafRef.current)
        animRafRef.current = null
      }
      animatingRef.current = false
    }, [])

    useEffect(() => stopPageAnimation, [stopPageAnimation])

    useEffect(() => {
      // 双页模式下槽位号是「跨页号」，进度仍按书页落盘：取该屏第一页
      const firstPage = pagesOfView(current)[0] ?? 0
      onPageChange(Math.min(Math.max(0, pageCount - 1), firstPage))
    }, [current, onPageChange, pageCount, pagesOfView])

    /** 可见槽位区间（闭区间） */
    const [visible, setVisible] = useState({ first: 0, last: 0 })

    /*
     * 左右翻页的预取：可见槽位前后各 2 页。
     *
     * 横向阅读是「一屏一页」，没有纵向的上下缓冲，翻页前那次 `getPage → decode`
     * 若等到槽位进入 DOM 才开始，翻页必然先白一下。提前两页把图解码好，
     * 同时只串行取（不并发解码多张大图），避免把一次翻页变成 CPU 峰值。
     */
    const pagerPrefetchQueue = useRef<number[]>([])
    const pagerPrefetching = useRef(false)
    useEffect(() => {
      for (const slot of [visible.first - 1, visible.first, visible.last + 1, visible.last + 2]) {
        if (slot <= 0 || slot >= viewCount + 1) continue
        const view = pageOfSlot(slot, viewCount, direction)
        if (view < 0 || view >= viewCount) continue
        for (const page of pagesOfView(view)) {
          if (pagerPrefetchQueue.current.includes(page)) continue
          pagerPrefetchQueue.current.push(page)
        }
      }
      if (pagerPrefetching.current) return
      pagerPrefetching.current = true
      void (async () => {
        try {
          while (pagerPrefetchQueue.current.length > 0) {
            const page = pagerPrefetchQueue.current.shift()
            if (page === undefined) break
            await load(page).catch(() => undefined)
          }
        } finally {
          pagerPrefetching.current = false
        }
      })()
    }, [visible.first, visible.last, pageCount, viewCount, pagesOfView, direction, load])

    /* ---------------------------- 边缘判定（跨书连续） ---------------------------- */

    const onReachEndRef = useRef(onReachEnd)
    onReachEndRef.current = onReachEnd
    const onReachStartRef = useRef(onReachStart)
    onReachStartRef.current = onReachStart

    /**
     * 边缘状态机，与纵向阅读器同口径：
     * `armed*` = 「用户确实到过这一侧的外面」，用来避免**打开就跳**。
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
     * 定位之前滚动位置还停在 0（物理首端），此时读到的是「还没定位」的中间态，
     * 若据此置 `armed`，就会把「打开在末页」误判成「读完」→ 800ms 后自动跳下一本。
     * 用 ref 而不是 state：轮询回调不在 React 渲染流程里，闭包捕获的 state 可能是上一帧的值。
     */
    const readyRef = useRef(false)
    /**
     * 「离开过边缘外面」的判定依据（规则见 core 的 `edgeAwayCounts`）：
     * 首次定位可能被浏览器夹短再逐帧落位，中途也「不在末尾」；
     * 只有静置过、或用户主动动过，才算用户到过边缘外面。
     */
    const lastScrollAtRef = useRef(0)
    const intentAtRef = useRef<number | null>(null)
    const noteIntent = useCallback((): void => {
      intentAtRef.current = performance.now()
    }, [])
    /** 首次定位是否完成：给顶栏的 data 钩子用，也是「可翻页」的 UI 信号 */
    const [ready, setReady] = useState(false)

    /**
     * 用**滚动度量**而不是提示带元素的 getBoundingClientRect ——
     * 提示带是虚拟项，滚远会被卸载，元素引用随时为 null。
     */
    const computeEdges = useCallback((): { atStart: boolean; atEnd: boolean } | null => {
      const node = scrollRef.current
      if (node === null) return null
      const content = node.scrollWidth
      if (content <= 0) return null
      return edgeState(
        { scroll: node.scrollLeft, viewport: node.clientWidth, content },
        direction,
        SENTINEL_PX
      )
    }, [direction])

    const evaluateEdges = useCallback(() => {
      const node = scrollRef.current
      if (node === null) return
      const content = node.scrollWidth
      if (content <= 0) return
      const edge = edgeRef.current
      const state = edgeState(
        { scroll: node.scrollLeft, viewport: node.clientWidth, content },
        direction,
        SENTINEL_PX
      )

      // 「到过边缘外面」只有静置过 / 用户主动动过才算（首次定位的落位过程不算）
      const away =
        readyRef.current && edgeAwayCounts(false, performance.now(), lastScrollAtRef.current, intentAtRef.current)

      if (!state.atEnd) {
        if (away) edge.armedEnd = true
        edge.firedEnd = false
        if (edge.timerEnd !== null) {
          window.clearTimeout(edge.timerEnd)
          edge.timerEnd = null
        }
      } else if (edge.armedEnd && !edge.firedEnd && edge.timerEnd === null) {
        edge.timerEnd = window.setTimeout(() => {
          edge.timerEnd = null
          // 复核：等待期间可能已经滑开了，而 scroll 事件还没派发到
          const current = computeEdges()
          if (current === null || !current.atEnd) {
            edge.firedEnd = false
            return
          }
          edge.firedEnd = true
          onReachEndRef.current?.()
        }, DWELL_MS)
      }

      if (!state.atStart) {
        if (away) edge.armedStart = true
        edge.firedStart = false
        if (edge.timerStart !== null) {
          window.clearTimeout(edge.timerStart)
          edge.timerStart = null
        }
      } else if (edge.armedStart && !edge.firedStart && edge.timerStart === null) {
        edge.timerStart = window.setTimeout(() => {
          edge.timerStart = null
          // 复核：同上
          const current = computeEdges()
          if (current === null || !current.atStart) {
            edge.firedStart = false
            return
          }
          edge.firedStart = true
          onReachStartRef.current?.()
        }, DWELL_MS)
      }
    }, [computeEdges, direction])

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
     * 边缘判定的兜底轮询：scroll 事件会被主线程阻塞推迟，
     * 只靠事件的话「已经滑开」可能几百毫秒都没被记录（详见纵向阅读器的注释）。
     *
     * ★ 必须等**首次定位完成**（`readyRef`）才参与判定：
     * 定位之前滚动位置还在 0（物理首端），此时读到的是「还没定位」的中间态，
     * 若据此置 `armed`，就会把「打开在末页」误判成「读完」→
     * 800ms 后自动跳到下一本 —— 正是 `armed` 这道闸门要防的事。
     */
    useEffect(() => {
      const timer = window.setInterval(() => {
        if (!readyRef.current) return
        evaluateEdges()
      }, EDGE_POLL_MS)
      return () => window.clearInterval(timer)
    }, [evaluateEdges])

    /** 由滚动位置推出「可见槽位」与「当前页」 */
    const syncFromScroll = useCallback(() => {
      const node = scrollRef.current
      if (node === null) return
      const scroll = node.scrollLeft
      if (readyRef.current) lastScrollAtRef.current = performance.now()
      const next = visibleSlots(scroll, node.clientWidth, layout)
      setVisible((prev) =>
        prev.first === next.first && prev.last === next.last ? prev : next
      )
      // 「滚动到哪就读哪」：页号由**位置**决定，不由调用者的意图决定。
      const page = pageAtScroll(scroll, node.clientWidth, layout, direction)
      if (page !== currentRef.current) {
        currentRef.current = page
        setCurrent(page)
      }
    }, [layout, direction])

    /**
     * 当前页的计算必须**延后一帧**：滚动事件触发的那一刻，
     * DOM 还没按新位置重渲染，读到的可能是上一帧的槽位。
     */
    const scrollRaf = useRef<number | null>(null)
    const handleScroll = useCallback(() => {
      // 拖拽中视口可能压在哨兵带上，那不是「读完了」，等松手后再判边缘
      if (!draggingRef.current) evaluateEdges()
      // 动画自己每帧都在改 scrollLeft：此时回算页号/可见区只会拿到中间态
      if (animatingRef.current) return
      if (scrollRaf.current !== null) return
      scrollRaf.current = window.requestAnimationFrame(() => {
        scrollRaf.current = null
        syncFromScroll()
      })
    }, [evaluateEdges, syncFromScroll])

    useEffect(() => {
      return () => {
        if (scrollRaf.current !== null) {
          window.cancelAnimationFrame(scrollRaf.current)
          scrollRaf.current = null
        }
      }
    }, [])

    const goTo = useCallback(
      (page: number) => {
        if (pageCount <= 0) return
        // 跳页是用户主动操作（键盘 / 点击分区 / 进度条都走这里）：滚离边缘要算数
        noteIntent()
        const targetPage = Math.min(Math.max(0, page), pageCount - 1)
        const target = Math.min(
          Math.max(0, viewOfPage(targetPage)),
          Math.max(0, viewCount - 1)
        )
        const node = scrollRef.current
        stopPageAnimation()
        /*
         * 切方向/首次定位的重试帧可能还没跑完。它每帧都会把 scrollLeft 写回
         * 旧锚点，如果用户在「direction 已变、ready 还没置上」的几十毫秒里
         * 按了一次翻页，那一下会被锚点重试悄悄覆盖回去 —— 表现就是「按键没反应」。
         * 用户主动翻页优先级更高：先掐掉锚点重试。
         */
        if (anchorRaf.current !== null) {
          window.cancelAnimationFrame(anchorRaf.current)
          anchorRaf.current = null
          // 用户已经明确指定了目标页，就不必再等锚点校验；否则边缘判定会被闸住
          readyRef.current = true
          setReady(true)
        }

        if (node === null) {
          currentRef.current = target
          setCurrent(target)
          return
        }

        const targetLeft = slotStart(slotOfPage(target, viewCount, direction), layout)
        // 先把目标槽位铺进渲染窗口：长跳页时目标页可能还没挂载
        const nextWindow = visibleSlots(targetLeft, node.clientWidth, layout)
        setVisible((prev) =>
          prev.first === nextWindow.first && prev.last === nextWindow.last ? prev : nextWindow
        )
        const from = node.scrollLeft
        currentRef.current = target
        setCurrent(target)

        if (pageTurnAnimation === 'slide' || pageTurnAnimation === 'simulate') {
          const duration =
            pageTurnAnimation === 'simulate' ? PAGE_SIMULATE_MS : PAGE_SLIDE_MS
          const delta = targetLeft - from
          if (Math.abs(delta) < 1) {
            node.scrollLeft = targetLeft
            syncFromScroll()
            return
          }
          if (pageTurnAnimation === 'simulate') {
            /*
             * 仿真：先把旧页克隆成一张纸盖在新页上，再瞬切 scrollLeft。
             * 旧页由 pageTurnFx 按弯曲边缘卷走；这里不能再补间 scrollLeft，
             * 否则新页会在纸下面滑动，卷边会跟内容打架。
             */
            playSimulatedTurn(node, delta, duration, () => {
              node.scrollLeft = targetLeft
              syncFromScroll()
            })
            return
          }
          /*
           * 滑动方向 = 物理位移的方向，不做额外「左右」开关：
           * rtl 在数据层已经反转页序，所以「下一页」在物理上就是往左走。
           * 用 CSS `direction` 去反推会在 rtl 下反成相反的方向。
           */
          animatingRef.current = true
          const startedAt = performance.now()
          const step = (now: number): void => {
            const progress = Math.min(1, (now - startedAt) / duration)
            const eased = 1 - Math.pow(1 - progress, 3)
            node.scrollLeft = from + delta * eased
            if (progress < 1) {
              animRafRef.current = window.requestAnimationFrame(step)
              return
            }
            animRafRef.current = null
            animatingRef.current = false
            node.scrollLeft = targetLeft
            syncFromScroll()
          }
          animRafRef.current = window.requestAnimationFrame(step)
          return
        }

        node.scrollLeft = targetLeft
        syncFromScroll()

        if (pageTurnAnimation === 'fade' && typeof node.animate === 'function') {
          /*
           * 淡入：切页本身是瞬时的（不做两页叠化，避免多占一个解码位），
           * 只在新页上叠一层 180ms 的透明度过渡，让「换页」有可感知的节奏。
           */
          node.animate([{ opacity: 0.35 }, { opacity: 1 }], {
            duration: PAGE_FADE_MS,
            easing: 'cubic-bezier(0.32, 0.72, 0, 1)'
          })
        }
      },
      [pageCount, viewCount, viewOfPage, direction, layout, pageTurnAnimation, syncFromScroll, stopPageAnimation, noteIntent]
    )

    /**
     * 从 `base` 这一屏出发翻 `step`。
     *
     * 越界时**不**夹紧，而是触发跨书切换（REQ-06.8「翻过末页继续翻」）：
     * 已在末页还按「下一页」= 想读下一本。
     *
     * `base` 由调用方给而不是直接读 `currentRef`：跟手拖拽期间页号会跟着视口中点
     * 实时变化，松手时若按「当前页」再加一步，拖过半页的那一下就会连翻两页。
     */
    const turnFrom = useCallback(
      (base: number, step: 1 | -1) => {
        const beyond = flipBeyond(base, viewCount, step)
        if (beyond === 'next-book') {
          onReachEndRef.current?.()
          return
        }
        if (beyond === 'prev-book') {
          onReachStartRef.current?.()
          return
        }
        goTo(pagesOfView(base + step)[0] ?? 0)
      },
      [viewCount, goTo, pagesOfView]
    )

    /** 翻一页（从当前屏出发）。 */
    const turn = useCallback(
      (step: 1 | -1) => turnFrom(currentRef.current, step),
      [turnFrom]
    )

    /**
     * 自动阅读用的一步（REQ-21）。
     *
     * ★ 与 `turn(1)` 的区别是**语义**上的：`turn(1)` 在末页会走
     * `flipBeyond` 分支触发 `onReachEnd`（= 翻过末页 → 切下一本）。
     * 自动阅读到末尾必须**停 + 提示**，绝不跳书，所以这里自己判末页。
     *
     * ★ 方向：`nextAutoPage()` 只算**逻辑页号**（页号 +1），
     * 物理方向由 `goTo()` 里的 `slotOfPage()` 映射 ——
     * ltr 往右翻、rtl 往左翻，**读到的页序两者一致**，方向不会反。
     */
    const nextAuto = useCallback((): boolean => {
      const next = nextAutoPage(currentRef.current, viewCount)
      if (next === null) return false
      goTo(pagesOfView(next)[0] ?? 0)
      return true
    }, [viewCount, goTo, pagesOfView])

    useImperativeHandle(
      ref,
      () => ({
        next: () => turn(1),
        prev: () => turn(-1),
        goTo,
        nextAuto
      }),
      [turn, goTo, nextAuto]
    )

    /**
     * 首次定位 + 宽度变化后重新对齐（REQ-06.7「切方向不丢页码」）。
     *
     * 定位点 = 当前页所在槽位的左边缘。rtl 下当前页在槽位 n（最右），
     * 于是 scrollLeft 落在靠右的位置 —— 第一页出现在屏幕右侧，
     * 翻页方向自然变成「往左翻」。
     *
     * ★ 为什么不能「写一次就完事」（这正是切方向丢页的成因）：
     *   横向容器刚挂载时只渲染了首端哨兵，内容宽度还没长出来，此刻写
     *   `scrollLeft = 目标位置` 会被浏览器**夹短**到「内容宽 − 视口宽」；
     *   紧接着 `syncFromScroll()` 用**实际**位置反算页号，就把目标页改写小了
     *   一页，而 `ready` 随即置 true —— 错值定死，之后再没有机制纠正它。
     *
     *   所以改成「先铺渲染窗口 → 写位置 → 校验 → 不成就重试」，
     *   并且**只有校验通过才** `syncFromScroll()` + 置 ready。
     */
    const jumped = useRef(false)
    const anchorKey = useRef('')
    useEffect(() => {
      if (measured <= 0) return
      const node = scrollRef.current
      if (node === null) return

      const key = `${measured}:${viewCount}:${direction}:${doublePage ? '2' : '1'}`
      const anchor = pagerAnchor(currentRef.current, node.clientWidth, layout, direction)
      /*
       * 同一套布局下已经落过位、并且**位置确实还在锚点上** ⇒ 不用重做。
       *
       * ★ 后半句不能省：内容宽度一变（虚拟窗口铺开、提示带出现）浏览器就会把
       *   scrollLeft 夹短，而 `measured` 并没有变 —— 只看 key 就直接返回的话，
       *   夹短之后的错位置再也没人纠正（这正是本缺陷「错了还定死」的那一半）。
       */
      if (
        anchorKey.current === key &&
        landedOnSlot(node.scrollLeft, node.clientWidth, anchor.slot, layout)
      ) {
        return
      }

      const firstTime = !jumped.current
      jumped.current = true

      // ① 先铺渲染窗口：刚挂载时窗口里只有首端哨兵，目标页可能整个在外。
      setVisible((prev) =>
        prev.first === anchor.window.first && prev.last === anchor.window.last
          ? prev
          : anchor.window
      )

      // ② 再写位置，逐帧校验；③ 只有确认落位才回算页号并置 ready。
      let attempts = 0
      const step = (): void => {
        anchorRaf.current = null
        attempts += 1
        // 定位本身算一次「在动」：落位可能被夹短再逐帧重试，静置前不算离开边缘
        lastScrollAtRef.current = performance.now()
        node.scrollLeft = anchor.left
        const landed = landedOnSlot(node.scrollLeft, node.clientWidth, anchor.slot, layout)
        if (!landed && attempts < ANCHOR_MAX_FRAMES) {
          anchorRaf.current = window.requestAnimationFrame(step)
          return
        }
        if (landed) {
          anchorKey.current = key
          evaluateEdges()
          syncFromScroll()
        }
        /*
         * 上限到了仍未落位：**不**回算页号 —— 位置不可信，回算只会把页号改写错，
         * 而错页号会被下一次重新对齐当成「用户就在那一页」继承下去。
         * 但 ready 必须置上：否则阅读器永远停在「未就绪」，边缘判定被闸住。
         */
        readyRef.current = true
        if (firstTime) setReady(true)
      }
      if (anchorRaf.current !== null) window.cancelAnimationFrame(anchorRaf.current)
      anchorRaf.current = window.requestAnimationFrame(step)

      return () => {
        if (anchorRaf.current !== null) {
          window.cancelAnimationFrame(anchorRaf.current)
          anchorRaf.current = null
        }
      }
    }, [measured, layout, viewCount, doublePage, direction, evaluateEdges, syncFromScroll])

    /**
     * 竖向滚轮 → 翻页。
     *
     * 横向模式下容器没有纵向溢出，竖向滚轮本来什么也不做，
     * 正好拿来当「翻页」用（桌面漫画阅读器的惯例）。
     * 触控板横向滑动（deltaX 为主）交给原生滚动，不劫持。
     */
    useEffect(() => {
      const node = scrollRef.current
      if (node === null) return
      function onWheel(event: WheelEvent): void {
        if (event.ctrlKey) return
        if (event.deltaY === 0) return
        noteIntent()
        if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
        event.preventDefault()
        turn(event.deltaY > 0 ? 1 : -1)
      }
      node.addEventListener('wheel', onWheel, { passive: false })
      return () => node.removeEventListener('wheel', onWheel)
    }, [turn, noteIntent])

    /* ---------------------------- 跟手拖拽（鼠标 / 触控 / 触控笔） ---------------------------- */

    const onDragPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
      if (!event.isPrimary || event.button !== 0) return
      // 每次点击都从 pointerdown 开始：上一轮拖拽没等到那次 click（被系统吞了等），
      // 到这里该解除了，免得把这次真正的点击给吞掉
      swallowClickRef.current = false
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startScroll: event.currentTarget.scrollLeft,
        base: currentRef.current,
        lastT: event.timeStamp,
        samples: [[event.timeStamp, event.clientX]],
        moved: false
      }
    }, [])

    const onDragPointerMove = useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current
        if (drag === null || drag.pointerId !== event.pointerId) return
        const dx = event.clientX - drag.startX
        if (!drag.moved) {
          // 还在「点」的范围内：不当成拖，交给 click（点击分区）
          if (Math.abs(dx) < DRAG_SLOP_PX) return
          drag.moved = true
          draggingRef.current = true
          stopPageAnimation()
          // 落位重试帧会把位置写回旧锚点，拖拽中必须让路
          if (anchorRaf.current !== null) {
            window.cancelAnimationFrame(anchorRaf.current)
            anchorRaf.current = null
          }
          event.currentTarget.setPointerCapture(event.pointerId)
          noteIntent()
          event.currentTarget.dataset.lpComicDragging = 'true'
        }
        // 速度留到松手时按窗口取平均（flickVelocity）；这里只记账，丢掉窗口外的旧采样
        drag.samples.push([event.timeStamp, event.clientX])
        while (drag.samples.length > 1 && event.timeStamp - (drag.samples[0]?.[0] ?? event.timeStamp) > DRAG_VELOCITY_WINDOW_MS * 2) {
          drag.samples.shift()
        }
        drag.lastT = event.timeStamp
        event.currentTarget.scrollLeft = drag.startScroll - dx
      },
      [stopPageAnimation, noteIntent]
    )

    const endDrag = useCallback(
      (event: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
        const drag = dragRef.current
        dragRef.current = null
        if (drag === null || drag.pointerId !== event.pointerId) return
        const node = event.currentTarget
        delete node.dataset.lpComicDragging
        if (!drag.moved) return
        draggingRef.current = false
        // 松手前停顿过（80ms 没有新采样）不算甩动，只看位移；取消事件一律弹回
        const idleFor = event.timeStamp - drag.lastT
        // 松手这一下本身也是一帧采样
        drag.samples.push([event.timeStamp, event.clientX])
        const velocity = idleFor > 80 ? 0 : flickVelocity(drag.samples)
        const step = cancelled
          ? 0
          : dragTurnStep(event.clientX - drag.startX, node.clientWidth, velocity, direction === 'rtl' ? -1 : 1)
        // 松手后浏览器紧接着派发的 click 不是点击，不能再翻一页：交给 onClickCapture 吞掉。
        // 解除时机放在下一次 pointerdown（点击必然以它开头），不靠定时器 ——
        // 真机输入下 click 与 setTimeout(0) 的先后顺序并不保证。
        swallowClickRef.current = true
        if (step === 0) {
          goTo(pagesOfView(drag.base)[0] ?? 0)
          return
        }
        if (pageTurnAnimation === 'simulate') {
          // 仿真卷页是从「整页」开始卷的：先把被拖偏的半页瞬时放回槽位，再卷
          node.scrollLeft = drag.startScroll
        }
        turnFrom(drag.base, step)
      },
      [direction, goTo, pageTurnAnimation, pagesOfView, turnFrom]
    )

    const slots: JSX.Element[] = []
    for (let slot = visible.first; slot <= visible.last; slot += 1) {
      const isBand = slot === 0 || slot === viewCount + 1
      const style = {
        transform: `translateX(${slotStart(slot, layout)}px)`,
        height: '100%',
        width: isBand ? layout.sentinelPx : layout.slotWidth
      }
      if (isBand) {
        // rtl 下页序反了，物理首端是「末尾」那一侧。
        const isNext = direction === 'rtl' ? slot === 0 : slot === viewCount + 1
        slots.push(
          <div
            key={slot}
            data-index={slot}
            data-sentinel={slot === 0 ? 'low' : 'high'}
            className="absolute left-0 top-0 flex items-center justify-center"
            style={style}
          >
            <span className="whitespace-nowrap text-caption tracking-[0.18em] text-white/25">
              {isNext ? t('reader.continue-next') : t('reader.continue-prev')}
            </span>
          </div>
        )
        continue
      }
      const view = pageOfSlot(slot, viewCount, direction)
      const indices = pagesOfView(view)
      if (direction === 'rtl') indices.reverse()
      slots.push(
        <div
          key={slot}
          data-index={slot}
          data-page={indices[0] ?? 0}
          data-spread={indices.length > 1 ? 'true' : 'false'}
          className="absolute left-0 top-0 flex items-center justify-center overflow-hidden"
          style={style}
        >
          <PagerPage pages={indices} load={load} zoom={zoom} spreadGap={spreadGap} />
        </div>
      )
    }

    return (
      <>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onPointerDown={onDragPointerDown}
        onPointerMove={onDragPointerMove}
        onPointerUp={(event) => endDrag(event, false)}
        onPointerCancel={(event) => endDrag(event, true)}
        onClickCapture={(event) => {
          // 拖拽松手后浏览器还会补一下 click：那不是点击，不能再翻一页
          if (!swallowClickRef.current) return
          swallowClickRef.current = false
          event.preventDefault()
          event.stopPropagation()
        }}
        data-lp-comic-pager
        data-lp-comic-page={current}
        data-page-count={pageCount}
        data-lp-comic-ready={ready ? 'true' : 'false'}
        data-lp-comic-direction={direction}
        data-lp-page-turn-anim={pageTurnAnimation}
        className="lp-hide-scrollbar h-full w-full cursor-grab select-none overflow-x-auto overflow-y-hidden overscroll-contain bg-reader-canvas active:cursor-grabbing"
        style={{ touchAction: 'none' }}
      >
        <div className="relative h-full" style={{ width: slotExtent(layout) }}>
          {slots}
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
  }
)
