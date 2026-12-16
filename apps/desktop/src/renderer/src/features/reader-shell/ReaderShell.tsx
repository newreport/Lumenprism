import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { motionTransition } from '@/lib/motion'
import {
  AUTO_READ_MAX_INTERVAL_MS,
  AUTO_READ_MIN_INTERVAL_MS,
  BOOKMARKS_PER_BOOK_MAX,
  clampZoomPercent,
  directionSemantics,
  doublePageFits,
  formatAutoReadSeconds,
  msToSeconds,
  nextQueueBookId,
  pageLabelOf,
  READER_ZOOM_MAX,
  READER_ZOOM_MIN,
  readingBoundary,
  tapZoneAction,
  zoomPercentOf,
  zoomScaleOf
} from '@reader/core'
import type { Annotation } from '@reader/core'
import { useAppStore, type ReadingSession } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { isWebMode } from '@/lib/webMode'
import {
  BookmarkIcon,
  ChevronLeftIcon,
  GridIcon,
  InfoIcon,
  OutlineIcon,
  EditIcon,
  SearchIcon
} from '@/components/icons'
import { Button, IconButton, SearchField, SegmentedControl, Slider, Toggle } from '@/ui'
import { FavoriteButton } from '@/components/FavoriteButton'
import { ImageEnhanceSettings } from '@/components/ImageEnhanceSettings'
import { PageTurnAnimationControl } from '@/components/PageTurnAnimationControl'
import { ComicScrollReader } from '@/reader/comic/ComicScrollReader'
import { ComicPagerReader } from '@/reader/comic/ComicPagerReader'
import { ReaderTopBar } from './ReaderTopBar'
import {
  ReaderBottomBar,
  ReaderMobileBottomAction,
  ReaderMobileBottomActions,
  ReaderMobileDrawer,
  ReaderMobileSwitch
} from './ReaderBottomBar'
import { ReaderHudBar } from './ReaderHudBar'
import { ReaderPanelHost } from './ReaderPanelHost'
import { ReaderMoreMenu, type ReaderMoreItem } from './ReaderMoreMenu'
import { ComicThumbGrid } from './ComicThumbGrid'
import { PdfReader } from '@/reader/PdfReader'
import { NovelReader } from '@/reader/novel/NovelReader'
import { usePageBookmarks } from '@/reader/pdf/usePageBookmarks'
import { useReadingSession } from '@/reader/shared/useReadingSession'
import { PageNoteDialog } from '@/reader/shared/PageNoteDialog'
import { PdfTabsBar } from '@/reader/pdf/PdfTabsBar'
import type { PdfPanelTab } from '@/reader/pdf/PdfSidePanel'
import { AutoReadControl, useAutoRead } from '@/reader/shared/autoRead'
import { ComicOcrDialog } from '@/reader/shared/ComicOcrDialog'
import { comicRevision, comicPageUrl } from '../../../../shared/ipc'
import { EdgeHintBar, useContinuousReading } from '@/reader/shared/useContinuousReading'
import {
  loadComicPageGap,
  loadComicSpread,
  loadComicSpreadGap,
  loadComicFirstPageSingle,
  loadComicWidthMode,
  loadComicSplitSpreads,
  loadComicPanorama,
  saveComicPageGap,
  saveComicSpread,
  saveComicSpreadGap,
  saveComicFirstPageSingle,
  saveComicSplitSpreads,
  saveComicPanorama,
  type ComicSpread
} from '@/reader/shared/preferences'
import type { ReaderHandle } from '@/reader/shared/types'
import { useElementWidth, readableError } from '@/reader/shared/hooks'
import { useTouchGestures } from '@/reader/shared/useTouchGestures'
import { useTouchLayout } from '@/lib/useLayoutTier'
import { t } from '@/lib/i18n'
import { useThemeStyleValue } from '@/lib/themeStyle'
import {
  CHROME_IDLE_MS,
  DRAG_PX_PER_PERCENT,
  READER_NAV_OPTIONS,
  ZOOM_BUTTON_STEP,
  ZOOM_MAX_PERCENT,
  ZOOM_MIN_PERCENT,
  ZOOM_PERCENT_STEP,
  ZOOM_PERSIST_DEBOUNCE_MS,
  WHEEL_ZOOM_PERCENT_STEP,
  clearSeamlessCut,
  isSeamlessCut,
  markSeamlessCut,
  type ReaderNavTab
} from './readerShellConstants'
import { clampComicGap, nextAutoReadIntervalMs } from './readerShellHelpers'
import { ReaderLeftNavBody } from './ReaderLeftNavBody'
import { ReaderComicRightPanel, comicRightTabs } from './ReaderComicRightPanel'
import { ReaderStageBody } from './ReaderStageBody'
import { ReaderZoomControl } from './ReaderZoomControl'
import { ReaderPageIndicator, ReaderProgressSlider } from './ReaderProgressBar'
import { ReaderMobileToolDrawer } from './ReaderMobileToolDrawer'
import { useReaderKeyboard } from './useReaderKeyboard'
import { useReaderPointerGestures } from './useReaderPointerGestures'
import { ReaderShellView } from './ReaderShellView'



export function ReaderShell({
  session,
  onExit
}: {
  session: ReadingSession
  onExit(): void
}): JSX.Element {
  const { book, open } = session
  // 主题插件 v2：hud 时用一条 HUD 指令条取代顶栏 + 底部工具条；
  // 未写 / 写错 / classic 一律走原结构。
  const readerMenu = useThemeStyleValue('readerMenu')
  // 文件身份进 lpcomic 地址：书被替换后地址换一代，原图缓存与页尺寸都能立刻失效。
  const comicFileRevision = comicRevision(book.sizeBytes, book.mtime, book.pageCount)
  // PDF 的真实页数要等文档解析完才知道；open.pageCount 只是扫描估算（可能为 0），
  // 因此这里用可变页数，并由 PdfReader 通过 onPageCount 回填。
  const [pageCount, setPageCount] = useState(() => Math.max(1, open.pageCount))
  /**
   * 挂载瞬间的页码镜像（同进程切档不丢页）。
   *
   * 进度落库是 800ms 防抖 + 异步 saveProgress：窗口在 390↔1440 间切档时整棵
   * React 树卸载重挂，新树若只读 `book.progress` 可能拿到旧值。镜像由每次翻页
   * 同步写入（见 handlePageChange），这里在**首次渲染前**同步读一次。
   * 只有 mirror.bookId 与当前书一致才算「切档恢复」；书不同（新开 / 换书）时
   * 一律回落数据库进度，避免把上一本书的页码套到新书上。
   */
  const mirrorOnMount = useAppStore.getState().readerMirror
  /**
   * 起始页（REQ-05.3 / 05.4 / 05.6）。
   *
   * - `landing === 'last'`：落在末页 —— 只在「切到上一本」且那本**没读过**时
   *   才会出现（刚读完上一本时，它的进度本来就等于末页）；
   * - 同书切档恢复：优先内存镜像（比防抖落库的 progress 新）；
   * - 其余（新开书 / 换书）：用书自己的已存进度，缺省 0。
   */
  const initialPage =
    session.landing === 'last'
      ? Math.max(0, pageCount - 1)
      : mirrorOnMount !== null && mirrorOnMount.bookId === book.id
        ? Math.max(0, mirrorOnMount.pageIndex)
        : Math.max(0, book.progress?.pageIndex ?? 0)

  const readerRef = useRef<ReaderHandle | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)

  /* ---------- 翻页方向（REQ-06） ---------- */
  const comicDirection = useAppStore((state) => state.comicDirection)
  const enhanceActive = useAppStore((state) => state.enhance.active)
  const updateSettings = useAppStore((state) => state.updateSettings)
  /**
   * 方向的语义差异全部收在 core 的 `directionSemantics` 里：
   * - `horizontal`：左右模式走**另一条渲染路径**（横向翻页器）
   * - `rightStep / leftStep`：rtl 下键鼠语义整体反转（→ 变成上一页）
   */
  const semantics = useMemo(() => directionSemantics(comicDirection), [comicDirection])
  /**
   * 键盘监听器只挂一次：方向切换时若整条 effect 重挂，中间会有一个
   * 「旧监听已移除、新监听尚未挂上」的空窗 —— 用户在阅读器里刚点完
   * 「从左向右」立刻按方向键，那一下就会被吞掉（QA 里表现为翻页原地不动）。
   * 所以把方向语义放进 ref，effect 依赖里不再包含它。
   */
  const semanticsRef = useRef(semantics)
  semanticsRef.current = semantics

  const [pageIndex, setPageIndex] = useState(initialPage)
  /**
   * 漫画单页 / 双页。只对横向翻页（ltr / rtl）有意义；上下滚动是连续流，
   * 不存在「一屏两页」这个概念。
   *
   * 放 localStorage 而不是全局 settings：这是「这本漫画怎么看」的阅读偏好，
   * 与小说设置、以及同页的其他漫画设置互不覆盖（用户要求小说/漫画设置隔离）。
   */
  const [comicSpread, setComicSpread] = useState<ComicSpread>(() => loadComicSpread(book.id))
  const applyComicSpread = useCallback(
    (next: ComicSpread) => {
      setComicSpread(next)
      saveComicSpread(next, book.id)
    },
    [book.id]
  )
  /**
   * 双页漫画的「首页单排」：封面单独一屏，避免封面被右页顶掉一半。
   * 按书保存，只影响横向翻页的双页模式。
   */
  const [comicFirstPageSingle, setComicFirstPageSingle] = useState<boolean>(() =>
    loadComicFirstPageSingle(book.id)
  )
  const applyComicFirstPageSingle = useCallback(
    (next: boolean) => {
      setComicFirstPageSingle(next)
      saveComicFirstPageSingle(next, book.id)
    },
    [book.id]
  )
  /**
   * 双页中缝：-40–40px，负值让两页重叠。与单/双页共用 localStorage 的纯视图偏好，
   * 设置页改同一个键，进阅读器读到的就是同一个值。
   */
  const [comicSpreadGap, setComicSpreadGap] = useState(loadComicSpreadGap)
  const applyComicSpreadGap = useCallback((next: number) => {
    const clamped = clampComicGap(next)
    setComicSpreadGap(clamped)
    saveComicSpreadGap(clamped)
  }, [])
  /**
   * 上下滚动模式的页间距：与双页中缝同一套 -40–40 档位。
   * 只在 ttb 生效，横向翻页器不读这个值。
   */
  const [comicPageGap, setComicPageGap] = useState(loadComicPageGap)
  const applyComicPageGap = useCallback((next: number) => {
    const clamped = clampComicGap(next)
    setComicPageGap(clamped)
    saveComicPageGap(clamped)
  }, [])
  /** T47 跨页拆分：宽幅双页扫描 → 上下两屏（左半 / 右半），按书记忆 */
  const [comicSplitSpreads, setComicSplitSpreads] = useState(() => loadComicSplitSpreads(book.id))
  const applyComicSplitSpreads = useCallback(
    (next: boolean) => {
      setComicSplitSpreads(next)
      saveComicSplitSpreads(next, book.id)
    },
    [book.id]
  )
  /** T47 全景沉浸：铺满宽度、页间无缝；开启时自动收起外壳，点画面可再唤出 */
  const [comicPanorama, setComicPanorama] = useState(() => loadComicPanorama(book.id))
  const applyComicPanorama = useCallback(
    (next: boolean) => {
      setComicPanorama(next)
      saveComicPanorama(next, book.id)
    },
    [book.id]
  )
  /**
   * 纵向漫画单页宽度。
   *
   * 2026-12 用户明确不要「完整 / 适中 / 满屏」三档按钮：三档都试过仍不满意，
   * 顶栏还因此多一排会随方向增删的控件。这里继续读旧偏好（避免已有用户
   * 打开书突然变成另一种宽度），但不再提供切换入口；控件只剩一个稳定的
   * 「布局」菜单。
   */
  const [comicWidthMode] = useState(() => loadComicWidthMode(book.id))
  /**
   * 缩放状态：**整数百分比**，60–200。
   * 初值从 settings.json 读（倍率 ×100 取整），见文件头的浮点说明。
   */
  const [zoomPercent, setZoomPercent] = useState(() =>
    zoomPercentOf(useAppStore.getState().readerZoom)
  )
  /** 单击百分比 → 变成输入框（REQ-10.3） */
  const [zoomEditing, setZoomEditing] = useState(false)
  const [zoomDraft, setZoomDraft] = useState('')
  /** 拖动中：显示 tooltip（REQ-10.2），并让手柄常亮 */
  const [zoomDragging, setZoomDragging] = useState(false)
  // 手机树沉浸优先：进入阅读器时顶/底栏默认隐藏（根上 data-lp-hud="hidden"），
  // 点画面中部或打开面板才唤出；expanded 桌面仍默认显示，DOM 与行为逐像素不变。
  const touchLayout = useTouchLayout()
  const [chrome, setChrome] = useState(() => !touchLayout)
  useEffect(() => {
    // 只在「打开全景」这一拍收起外壳；用户点画面唤出后不再自动抢回去。
    if (comicPanorama) setChrome(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comicPanorama])
  /** 「更多」菜单；与左右面板互斥，避免同时叠三层浮层。 */
  const [moreOpen, setMoreOpen] = useState(false)
  /**
   * 触控档工具行的「⋯」面板（第十五批）。
   *
   * 第十四批把顶栏「⋯」拆成一行横向滚动的工具行，实测（390×844）9 个条目里
   * 只有 4 个在首屏可见、其余要滑三屏才找得到，用户的原话是「阅读器菜单崩了」。
   * 现在底栏只留三个直达项 + 一个「⋯」，方向 / 自动阅读 / 缩放 / 其余菜单项
   * 全部收进这个下边弹出的面板：一屏看全、每项 44 高、点完即收。
   */
  const [toolSheetOpen, setToolSheetOpen] = useState(false)
  /**
   * 音量键翻页的会话内开关。Web/Android 浏览器不向页面暴露硬件音量键，
   * 这里只在 Electron/键盘事件可达时做 best-effort 翻页；不写入持久化设置。
   */
  const [volumeKeyPageTurn, setVolumeKeyPageTurn] = useState(false)
  /** 左面板（漫画缩略图 / 页批注；PDF 由 PdfReader 自己的侧栏承担）。 */
  const [leftPanelOpen, setLeftPanelOpen] = useState(false)
  const [leftTab, setLeftTab] = useState<ReaderNavTab>('toc')
  const [leftQuery, setLeftQuery] = useState('')
  const [pinnedRight, setPinnedRight] = useState(false)
  /**
   * 触控档图钉降级：不再「停靠挤压」，只记住最近展开的是哪一侧。
   * 桌面 expanded 仍用 pinnedRight 决定点正文时是否保留右面板。
   */
  const [rememberedSide, setRememberedSide] = useState<'left' | 'right' | null>(null)
  const [rightTab, setRightTab] = useState<'display' | 'ocr' | 'enhance'>('display')
  const [ocrOpen, setOcrOpen] = useState(false)
  /** 右面板（布局 / 自动阅读 / 翻页动画 / 增强）。 */
  const [rightPanelOpen, setRightPanelOpen] = useState(false)
  /* 「⋯」面板与 HUD / 左右面板互斥：外壳一收或面板一开就自己关掉。 */
  useEffect(() => {
    if (!chrome || leftPanelOpen || rightPanelOpen) setToolSheetOpen(false)
  }, [chrome, leftPanelOpen, rightPanelOpen])
  const [hintVisible, setHintVisible] = useState(true)

  const pageIndexRef = useRef(pageIndex)
  pageIndexRef.current = pageIndex

  /* ---------- 常驻提示只在进入后 3 秒内出现，随后 400ms 淡出 ---------- */
  useEffect(() => {
    const timer = window.setTimeout(() => setHintVisible(false), 3000)
    return () => window.clearTimeout(timer)
  }, [])

  /* ---------- 进度保存：800ms 节流 + 退出强制保存 ---------- */
  const saveTimer = useRef<number | null>(null)
  const dirty = useRef(false)

  /**
   * 立刻把当前进度写出去。
   *
   * 返回 Promise 是为了**跨书切换时能等它**（REQ-05.6）：
   * 不等这一步，切书瞬间「上一本读到第几页」就丢了。
   */
  const saveNow = useCallback((): Promise<void> => {
    if (!dirty.current) return Promise.resolve()
    dirty.current = false
    return useAppStore.getState().saveProgress(book.id, pageIndexRef.current, pageCount)
  }, [book.id, pageCount])

  const handlePageChange = useCallback(
    (index: number) => {
      // 页码没变就不算「脏」。
      // 切换翻页方向时新内核会重新上报同一页（REQ-06.7：切方向不丢页码），
      // 若照旧置脏就会把 progress.json 白写一遍 —— 而需求要求切方向**不改写**进度。
      if (index === pageIndexRef.current) return
      pageIndexRef.current = index
      dirty.current = true
      setPageIndex(index)
      // 同步写内存镜像：横滑翻页、点击跳页、连续阅读换书等所有页码变化都走这里，
      // 切档卸载前镜像一定是最新值（真落库仍由下面的防抖 / unmount saveNow 负责）。
      useAppStore.getState().setReaderMirror(book.id, index)
      if (saveTimer.current === null) {
        saveTimer.current = window.setTimeout(() => {
          saveTimer.current = null
          saveNow()
        }, 800)
      }
    },
    [book.id, saveNow]
  )

  const exit = useCallback(() => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    saveNow()
    // 回到书架 ⇒ 撤掉「无缝衔接」标记：用户之后手动点开这本书时，
    // 挂在这个 bookId 上的 `data-lp-seamless-cut` 不该还是 "1"
    clearSeamlessCut()
    onExit()
  }, [onExit, saveNow])

  useEffect(() => {
    return () => {
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current)
        saveTimer.current = null
      }
      void saveNow()
    }
  }, [saveNow])

  /*
   * 换书 / 切档重挂载时对齐镜像。
   *
   * ReaderView 用 `key={book.id}` 挂载 ReaderShell：换书是「旧实例卸载 + 新实例
   * 挂载」，所以这个 effect 每次挂载都会跑。
   * - 镜像属于别的书（新开书 / 连续阅读切到下一本）：先 clear，再把新书起始页
   *   写进去，避免旧书页码残留；
   * - 镜像就是当前书（同进程切档恢复）：setReaderMirror 内部同值 no-op，
   *   不会把切档前的页码改坏。
   * 注意：这里只写内存镜像，不替代 unmount 时的 saveNow 真落库。
   */
  useEffect(() => {
    const store = useAppStore.getState()
    if (store.readerMirror?.bookId !== book.id) {
      store.clearReaderMirror()
    }
    store.setReaderMirror(book.id, pageIndexRef.current)
  }, [book.id])

  /* ---------- 跨书连续阅读（REQ-05） ---------- */
  const continuous = useContinuousReading(book.id, saveNow)

  /* ---------- 自动阅读（REQ-21 + REQ-23） ---------- */

  /**
   * 「预读下一本 + 无缝衔接」是否适用（REQ-23.2 / 23.3）。
   *
   * 三条硬边界：
   *  - **只有 ttb 纵向滚动**：左右翻页（ltr / rtl）用户明确要求
   *    「就正常一页一页翻」，到末页停住 + 提示，不预读也不跨书；
   *  - **PDF 不参与**：它没有 `nextAuto()`，本来就不在自动阅读范围内；
   *  - **小说不在这儿**：小说走 NovelReader 自己的章节级内核。
   */
  const autoContinueEnabled =
    open.kind === 'comic' && open.format !== 'pdf' && !semantics.horizontal

  /**
   * 无缝切书是否在飞：一拍里只允许发起一次
   */
  const seamlessRef = useRef(false)
  /** 已经失败过的无缝目标：不再反复重试，让自动阅读按「到末尾」停住 */
  const seamlessFailedRef = useRef<string | null>(null)

  /**
   * 不再常驻预读下一本（用户 2026-11-22 明确要求）。
   *
   * 旧实现一旦剩余 10% 就把下一本的 `pages.open` + 第 0 页整页解码拉起来。
   * 对 2400×3390 的扫描书，这一步和当前本的滚动解码抢主线程，正是
   * 「快翻很卡」的来源。现在只在真正切书（`openBook`）时加载。
   */

  /**
   * `useAutoRead` 拿到的 `advance` 走这一层间接：`advanceAuto` 需要
   * `autoRead.resync()`，而 autoRead 又是 `useAutoRead` 的返回值 ——
   * 直接互相引用会成环（`const` 的 TDZ 会直接抛）。
   * 用一个 ref 转发：`advance` 是稳定引用，两边都能拿到最新实现。
   */
  const advanceAutoRef = useRef<() => boolean>(() => false)
  const autoRead = useAutoRead({
    bookId: book.id,
    kind: 'comic',
    advance: () => advanceAutoRef.current()
  })

  /**
   * 自动阅读「前进一格」的实现（REQ-21 + REQ-23.1 / 23.2 / 23.3）。
   *
   * 走阅读内核的 `nextAuto()`（而不是 `next()`）：`next()` 在末页会触发
   * 「翻过末页 → 切下一本」这条**用户手势**语义的路，而自动阅读要自己
   * 决定「到末尾之后干什么」。
   *
   * @returns `true` = 还能继续（控制器保持运行）；
   *   `false` = 停住（控制器自动停表，UI 出「已到末尾」提示）。
   */
  /** 连续滚动是否已经到底（由 ComicScrollReader 的 `onAutoScrollEnd` 置位） */
  const autoScrollEndRef = useRef(false)

  const advanceAuto = useCallback((): boolean => {
    /**
     * ttb 连续滚动模式（2026-11-22）：
     * 推进由阅读内核的 rAF 负责，定时器**不翻页**，只做两件事——
     * ① 距末尾 ≤3 页时预读下一本；② 等内核报「到底」后切书 / 停住。
     *
     * 旧实现每个间隔调一次 `nextAuto()` 滚一页，观感是「几秒跳一下」，
     * 与用户要的「一直连续滚动」不符。
     */
    if (autoContinueEnabled) {
      if (!autoScrollEndRef.current) {
        // 连续滚动由内核每帧推进；这里不再预读下一本，只在真正到底后切书。
        return true
      }
      autoScrollEndRef.current = false
    } else {
      const handle = readerRef.current
      const moved = handle !== null && typeof handle.nextAuto === 'function' ? handle.nextAuto() : false
      // 左右翻页：一页一页翻，到末页停住（用户口径），不预读也不跨书
      return moved
    }

    // ── 走不动了：当前这本已经在末页 ──
    // 上一次无缝切书还没落地：保持运行、等它；不要在同一次切换里再发起一次
    if (seamlessRef.current) return true

    const queue = continuous.queue
    const nextId = nextQueueBookId(queue, book.id)
    // 队尾没有下一本 ⇒ 正常停住 + 提示（不静默停）
    if (nextId === null) return false
    // 这本已经切失败过 ⇒ 别再重试，直接停住（否则每拍都会去开一次坏书）
    if (seamlessFailedRef.current === nextId) return false

    // 目标书对象从 `orderedQueue()` 取：它按**冻结的队列**顺序拼，
    // 并自动跳过已被删除的书。
    const target = useAppStore.getState().orderedQueue().find((item) => item.id === nextId)
    if (target === undefined) return false

    seamlessRef.current = true
    void (async () => {
      try {
        /**
         * ★ 把自动阅读状态**显式带到**下一本（必须早于 `openBook`）。
         *
         * 为什么：每本覆盖表是会话内的，新书在表里没有条目 ⇒ 回落到全局设置。
         * 而全局设置未必是开着的（用户可能只在这一本上开了）⇒ 新书自动阅读是关的，
         * 表现就是「书接上了、读没接上」：滚到底换了一本然后停住，用户得再点一次开关。
         *
         * 顺序不能换：写在 `openBook` 之后，新组件已经挂载读到了「关」，
         * 再写覆盖表也不会重新生效 —— 覆盖表只在**挂载那一刻**参与初值计算。
         */
        autoRead.carryTo(nextId)
        // 切书前必须把旧书进度写出去（REQ-05.6），否则「上一本读到第几页」会丢
        await saveNow()
        /**
         * ★ 重建时间网格（REQ-23.3），**必须在 await 之后**。
         *
         * 为什么不能在上面同步调：`advanceAuto` 此刻正跑在控制器的 `onTick`
         * 里，而 `onTimer` 拿到返回值后还会用 `nextDueAt + interval` 再排一次期 ——
         * 同步 `resync()` 会被它覆盖成「2 倍间隔」。
         * 跨过一次 await 就已经脱离那一帧，`resync()` 才真正生效：
         * 切书这几十到几百毫秒里，旧网格不会再冒出一拍去推进**旧书**。
         *
         * 新书那边本身就是**另一个控制器**（`key={book.id}` 让 ReaderShell
         * 整体重建），它的 `start()` 把 t0 定在挂载时刻 ⇒ 新书第一拍一定是
         * 一个完整间隔，绝不会出现「切书耗时 300ms + 旧网格 ⇒ 只隔 700ms」。
         */
        autoRead.resync()
        markSeamlessCut(nextId)
        /**
         * 落点 = 下一本**第 0 页**。
         *
         * `ReadingSession.landing` 只有 `progress` / `last` 两档（本轮改动的
         * 文件白名单不含 appStore），所以这里传一份「进度为 null」的副本：
         * `ReaderShell` 的 `initialPage` 读的是 `book.progress?.pageIndex ?? 0`
         * ⇒ 落在第 0 页。这只影响会话里的这一个对象，**不回写书库**，
         * 真进度由后续的 `saveProgress` 覆盖。
         */
        const opened = await useAppStore
          .getState()
          .openBook({ ...target, progress: null }, 'progress', queue)
        if (!opened) {
          clearSeamlessCut()
          seamlessFailedRef.current = nextId
          // 切书失败：停在末尾并如实说「已到末尾」，不要让定时器空转到天荒地老
          autoRead.finish('end')
        }
      } catch {
        clearSeamlessCut()
        seamlessFailedRef.current = nextId
        autoRead.finish('end')
      } finally {
        seamlessRef.current = false
      }
    })()
    return true
  }, [
    autoContinueEnabled,
    autoRead,
    book.id,
    continuous.queue,
    pageCount,
    saveNow
  ])

  // advance 的转发必须每次渲染都刷新：控制器是按「上一拍」的闭包调它的
  advanceAutoRef.current = advanceAuto

  /**
   * 滚动动画是否在进行中（REQ-23.4，只用于 DOM 钩子 `data-auto-read-animating`）。
   * 真正的「动画中不要重复发起下一拍」在 `ComicScrollReader` 的 ref 里。
   */
  const [autoAnimating, setAutoAnimating] = useState(false)

  /**
   * 连续滚动是否应当运行：功能开着 + 控制器在跑 + 没有被用户操作暂停 + 没停在末尾。
   * 左右翻页路径不看这个值（它继续走 `nextAuto()` 的逐页推进）。
   */
  const autoScrollActive =
    autoContinueEnabled &&
    autoRead.enabled &&
    autoRead.running &&
    !autoRead.paused &&
    !autoRead.stopped

  /** 内核报「连续滚动到底」：立刻发起无缝切书；没有下一本就按「已到末尾」停住。 */
  const handleAutoScrollEnd = useCallback((): void => {
    autoScrollEndRef.current = true
    const keepRunning = advanceAutoRef.current()
    if (!keepRunning) autoRead.finish('end')
  }, [autoRead.finish])

  /**
   * ★ 自动阅读开启期间**屏蔽跨书切换**。
   *
   * 为什么必须屏蔽：自动阅读会把末页滚进视口 → 触发「读完」判定
   * （哨兵进入视口 + 停留 800ms）→ `onReachEnd` → **切到下一本**。
   * 用户开的是「自动阅读这一本」，不是「自动读下一本」——
   * 自动翻页绝不能被判定成「用户读完」。
   *
   * 传 `undefined` 而不是包一层函数：阅读内核把回调存进 ref
   * （`onReachEndRef.current = onReachEnd`），换成 undefined 就等于关掉这条路。
   */
  const autoReadBlocksBoundary = autoRead.enabled

  /**
   * 「用户手动操作 ⇒ 立即暂停且不自动恢复」。
   *
   * ★ 判定事件**绝不能用 `scroll`**：程序化滚动（自动阅读自己滚的）
   * 也会触发 scroll，用它会让自动阅读自己把自己停掉。
   * 鼠标**只认 click**：指针在画面上移动、悬停、按下但没完成点击，都不算接管，
   * 否则自动阅读会在用户只是碰一下鼠标时被静默暂停。
   * wheel / touchstart 仍算主动操作（滚轮真的滚了、手指真的点了屏）。
   */
  useEffect(() => {
    const node = contentRef.current
    if (node === null) return
    function onUserIntent(event: Event): void {
      const target = event.target
      // 自动阅读控件自身的操作不算「用户接管正文」
      if (target instanceof Element && target.closest('[data-lp-auto-read]') !== null) return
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
   * 窗口失焦 ⇒ 暂停。
   *
   * 后台窗口里的定时器会被节流（Chromium 直接推到 ≥1s），
   * 自动阅读在用户看不到的窗口里乱翻毫无意义 —— 暂停并等用户回来点「恢复」。
   */
  useEffect(() => {
    function onBlur(): void {
      autoRead.notifyUserAction()
    }
    window.addEventListener('blur', onBlur)
    return () => window.removeEventListener('blur', onBlur)
  }, [autoRead.notifyUserAction])

  /* ---------- 工具条自动隐藏 ---------- */
  const hideTimer = useRef<number | undefined>(undefined)
  const panelOpenRef = useRef(false)
  const bumpChrome = useCallback(() => {
    setChrome(true)
    if (hideTimer.current !== undefined) window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => {
      // 面板 / 菜单开着时不自动收工具条：否则 320px 列还在，顶栏先没了。
      if (!panelOpenRef.current) setChrome(false)
    }, CHROME_IDLE_MS)
  }, [])

  useEffect(() => {
    if (touchLayout) {
      // 手机树首帧即沉浸：不执行桌面那套「进入即唤出 + CHROME_IDLE_MS 后自动隐藏」。
      // 翻页 / 点中部 / 开面板时，各 handler 仍会 bumpChrome / setChrome 唤出。
      setChrome(false)
      return () => {
        if (hideTimer.current !== undefined) window.clearTimeout(hideTimer.current)
      }
    }
    bumpChrome()
    return () => {
      if (hideTimer.current !== undefined) window.clearTimeout(hideTimer.current)
    }
  }, [bumpChrome, touchLayout])

  /* ---------- PDF 侧栏（目录 / 缩略图 / 书签）与页书签（按书持久化） ---------- */
  const isPdf = open.format === 'pdf'
  const [pdfPanel, setPdfPanel] = useState<PdfPanelTab | null>(null)
  panelOpenRef.current = leftPanelOpen || rightPanelOpen || moreOpen || pdfPanel !== null
  const pdfPanelRef = useRef<PdfPanelTab | null>(null)
  pdfPanelRef.current = pdfPanel
  /** PDF 的印刷页码（i / ii / 1…），没有就回落到索引 + 1 */
  const [pdfLabels, setPdfLabels] = useState<string[] | null>(null)
  const pdfLabelsRef = useRef(pdfLabels)
  pdfLabelsRef.current = pdfLabels
  const pageBookmarks = usePageBookmarks(book.id, isPdf)
  const togglePageBookmark = pageBookmarks.toggle
  /** 漫画页批注：只用于顶栏按钮与「当前页是否已有批注」判断。 */
  const [pageNotes, setPageNotes] = useState<Annotation[]>([])
  const [pageNoteOpen, setPageNoteOpen] = useState(false)

  useEffect(() => {
    if (open.kind !== 'comic') {
      setPageNotes([])
      return
    }
    let cancelled = false
    void window.reader.annotations
      .list(book.id)
      .then((rows) => {
        if (!cancelled) setPageNotes(rows.filter((item) => item.kind === 'page-note'))
      })
      .catch(() => {
        // 标注读取失败不阻塞漫画阅读
      })
    return () => {
      cancelled = true
    }
  }, [book.id, open.kind])

  const togglePdfPanel = useCallback(
    (tab: PdfPanelTab) => {
      setPdfPanel((current) => (current === tab ? null : tab))
      bumpChrome()
    },
    [bumpChrome]
  )

  const toggleBookmarkAt = useCallback(
    (pageIndex: number) => {
      void togglePageBookmark(pageIndex).then(
        (added) => {
          const label = pageLabelOf(pdfLabelsRef.current, pageIndex)
          const toast = useAppStore.getState().pushToast
          if (added === true) toast(t('reader.bookmark.added', { label: label }), 'success')
          else if (added === false) toast(t('reader.bookmark.removed', { label: label }), 'info')
          else toast(t('reader.bookmark.full', { BOOKMARKS_PER_BOOK_MAX: BOOKMARKS_PER_BOOK_MAX }), 'error')
        },
        (error: unknown) => {
          useAppStore.getState().pushToast(readableError(error, t('reader.bookmark.save-failed')), 'error')
        }
      )
      bumpChrome()
    },
    [togglePageBookmark, bumpChrome]
  )

  /* ---------- 全屏（F / F11）：Esc 先退全屏，再退阅读器 ---------- */
  const [fullScreen, setFullScreen] = useState(false)
  const fullScreenRef = useRef(false)
  fullScreenRef.current = fullScreen

  /* ---------- 漫画显示面板：布局控件直接摊开，不再有折叠菜单 ---------- */

  useEffect(() => {
    // Web 模式没有 Electron 窗口：全屏走浏览器 Fullscreen API，状态跟 fullscreenchange。
    if (isWebMode()) {
      const onChange = (): void => setFullScreen(document.fullscreenElement !== null)
      onChange()
      document.addEventListener('fullscreenchange', onChange)
      return () => document.removeEventListener('fullscreenchange', onChange)
    }
    const api = window.reader.window as typeof window.reader.window & {
      onFullScreenChange?: (listener: (next: boolean) => void) => () => void
    }
    if (typeof api.onFullScreenChange !== 'function') return undefined
    return api.onFullScreenChange(setFullScreen)
  }, [])
  const toggleFullScreen = useCallback(() => {
    if (isWebMode()) {
      if (document.fullscreenElement !== null) void document.exitFullscreen().catch(() => undefined)
      else void document.documentElement.requestFullscreen().catch(() => undefined)
      bumpChrome()
      return
    }
    void window.reader.window
      .toggleFullScreen()
      .then(setFullScreen)
      .catch(() => undefined)
    bumpChrome()
  }, [bumpChrome])

  /**
   * 双页展开要求视口够宽：窄窗口里两页各摊到三四百像素，字都糊成一团，
   * 不如老老实实单页。宽度从内容区量（不含边框），`< 768` 一律单页。
   */
  const contentWidth = useElementWidth(contentRef)
  const doubleActive = comicSpread === 'double' && doublePageFits(contentWidth)

  /* ---------------------------- 缩放：状态与持久化 ---------------------------- */

  const zoomControlRef = useRef<HTMLDivElement | null>(null)
  /**
   * 缩放胶囊在触控档会从底栏移进「⋯」菜单（菜单关闭时不挂载）。
   * 滚轮监听 effect 依赖这个挂载态：节点卸载 / 重挂后重新绑定，
   * 否则菜单里的缩放胶囊首次挂载后滚轮监听不会补上。
   */
  const [zoomControlMounted, setZoomControlMounted] = useState(false)
  const zoomInputRef = useRef<HTMLInputElement | null>(null)
  /** 同步镜像，供原生事件回调与防抖定时器读最新值（闭包里的 state 会过期） */
  const zoomPercentRef = useRef(zoomPercent)
  zoomPercentRef.current = zoomPercent

  const zoomPersistTimer = useRef<number | null>(null)
  /** 只有真的改过才落盘：否则每次退出阅读器都白打一次 IPC */
  const zoomDirty = useRef(false)

  /** 立即落盘（pointerup / 卸载 / 输入提交 / 双击重置时调用，REQ-10.4） */
  const persistZoomNow = useCallback(() => {
    if (zoomPersistTimer.current !== null) {
      window.clearTimeout(zoomPersistTimer.current)
      zoomPersistTimer.current = null
    }
    if (!zoomDirty.current) return
    zoomDirty.current = false
    // 存盘写倍率：settings 侧 sanitizeSettings 已 `roundTo(..., 2)`
    useAppStore.getState().updateSettings({ readerZoom: zoomPercentRef.current / 100 })
  }, [])

  /** 200ms 防抖落盘：拖动时每 4px 一次状态变化，直接写会每帧打一次 IPC */
  const scheduleZoomPersist = useCallback(() => {
    if (zoomPersistTimer.current !== null) window.clearTimeout(zoomPersistTimer.current)
    zoomPersistTimer.current = window.setTimeout(() => {
      zoomPersistTimer.current = null
      persistZoomNow()
    }, ZOOM_PERSIST_DEBOUNCE_MS)
  }, [persistZoomNow])

  /**
   * 唯一的缩放写入入口。
   *
   * 所有交互（± 按钮 / 滚轮 / 拖动 / 输入 / 方向键 / 双击）都走这里，
   * 保证「夹紧 + 取整 + 落盘调度」只有一份实现 —— 这是不让浮点溜进来的关键。
   */
  const applyZoomPercent = useCallback(
    (next: number) => {
      const clamped = clampZoomPercent(next)
      // 先写 ref 再 setState：同一次事件里连续调用时，第二次读到的必须是最新值
      zoomPercentRef.current = clamped
      setZoomPercent(clamped)
      zoomDirty.current = true
      scheduleZoomPersist()
    },
    [scheduleZoomPersist]
  )

  /** 卸载兜底：未落盘的改动补一次（拖动中途 Esc 退出就是这个路径） */
  useEffect(() => {
    return () => {
      persistZoomNow()
    }
  }, [persistZoomNow])

  /**
   * 控件上的无修饰键滚轮（REQ-10.1）：每次 ±1%，必须 preventDefault。
   *
   * 为什么用原生 addEventListener 而不是 React 的 onWheel：
   * React 17+ 把 `wheel` 挂在根容器上并且是 **passive** 的，
   * 在 onWheel 里 preventDefault 不生效（浏览器直接忽略），
   * 结果「缩放控件的同时阅读区跟着滚走」——正是 REQ-10.1 要防的那件事。
   * 这里显式 `{ passive: false }`。
   */
  useEffect(() => {
    const node = zoomControlRef.current
    if (node === null) return
    function onWheel(event: WheelEvent): void {
      if (event.deltaY === 0) return
      event.preventDefault()
      bumpChrome()
      applyZoomPercent(zoomPercentRef.current - Math.sign(event.deltaY) * ZOOM_PERCENT_STEP)
      persistZoomNow()
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [applyZoomPercent, bumpChrome, persistZoomNow, zoomControlMounted])

  /** 单击 → 输入框，并全选当前值（REQ-10.3） */
  const beginZoomEdit = useCallback(() => {
    setZoomDraft(String(zoomPercentRef.current))
    setZoomEditing(true)
  }, [])

  // 输入框一出现就聚焦并全选：用户要么直接打 `137`，要么看到当前值再改
  useEffect(() => {
    if (!zoomEditing) return
    const input = zoomInputRef.current
    if (input === null) return
    input.focus()
    input.select()
  }, [zoomEditing])

  /** 提交输入；非数字（空 / "abc" / "1e3"）视作取消，还原而不是报错 */
  const commitZoomDraft = useCallback(() => {
    const raw = zoomDraft.trim()
    const parsed = raw === '' ? Number.NaN : Number(raw)
    if (Number.isFinite(parsed)) applyZoomPercent(parsed)
    setZoomEditing(false)
    persistZoomNow()
  }, [applyZoomPercent, persistZoomNow, zoomDraft])

  /* ---------------------------- 缩放：拖动（REQ-10.2） ---------------------------- */

  interface ZoomDragState {
    pointerId: number
    startX: number
    startPercent: number
    /** 位移是否已超过 4px：用来区分「单击」和「拖动」 */
    moved: boolean
  }
  const zoomDragRef = useRef<ZoomDragState | null>(null)

  const handleZoomPointerDown = useCallback((event: React.PointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0) return
    // 捕获指针：拖出控件（甚至拖到窗口外）也能继续收到 pointermove。
    // try/catch 是必要的：`setPointerCapture` 对「非活动 pointerId」会抛
    // NotFoundError（自动化脚本合成的 PointerEvent 就属于这一类），
    // 不兜住会让整次 pointerdown 中断，拖动从此失效。
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 拿不到捕获只是少了「拖出控件仍跟随」，不影响正常拖动
    }
    zoomDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startPercent: zoomPercentRef.current,
      moved: false
    }
    setZoomDragging(true)
  }, [])

  const handleZoomPointerMove = useCallback(
    (event: React.PointerEvent<HTMLSpanElement>) => {
      const drag = zoomDragRef.current
      if (drag === null || drag.pointerId !== event.pointerId) return
      const offsetX = event.clientX - drag.startX
      if (Math.abs(offsetX) >= DRAG_PX_PER_PERCENT) drag.moved = true
      applyZoomPercent(drag.startPercent + Math.round(offsetX / DRAG_PX_PER_PERCENT))
      bumpChrome()
    },
    [applyZoomPercent, bumpChrome]
  )

  const endZoomDrag = useCallback(
    (event: React.PointerEvent<HTMLSpanElement>) => {
      const drag = zoomDragRef.current
      zoomDragRef.current = null
      setZoomDragging(false)
      persistZoomNow()
      // 没移动过 = 单击 → 进入编辑（REQ-10.3）
      if (drag !== null && !drag.moved && drag.pointerId === event.pointerId) beginZoomEdit()
    },
    [beginZoomEdit, persistZoomNow]
  )

  useReaderKeyboard({
    moreOpen,
    setMoreOpen,
    leftPanelOpen,
    rightPanelOpen,
    setLeftPanelOpen,
    setRightPanelOpen,
    pdfPanelRef,
    setPdfPanel,
    bumpChrome,
    fullScreenRef,
    setFullScreen,
    exit,
    chrome,
    setChrome,
    isPdf,
    toggleBookmarkAt,
    pageIndexRef,
    toggleFullScreen,
    readerRef,
    semanticsRef,
    notifyUserAction: autoRead.notifyUserAction,
    setLeftTab,
    setRightTab,
    leftTab,
    rightTab
  })

  /* ---------- Ctrl + 滚轮缩放（保留 v5 行为，与控件上的滚轮互不冲突） ---------- */
  useEffect(() => {
    const node = contentRef.current
    if (!node) return
    function onWheel(event: WheelEvent): void {
      if (!event.ctrlKey) return
      event.preventDefault()
      applyZoomPercent(zoomPercentRef.current - Math.sign(event.deltaY) * WHEEL_ZOOM_PERCENT_STEP)
      persistZoomNow()
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [applyZoomPercent, persistZoomNow])

  const {
    handleContentClick,
    touchGestures,
    handleEdgeBackPointerDown,
    handleEdgeBackPointerMove,
    handleEdgeBackPointerUp
  } = useReaderPointerGestures({
    touchLayout,
    semantics,
    readerRef,
    contentRef,
    zoomPercentRef,
    notifyUserAction: autoRead.notifyUserAction,
    bumpChrome,
    exit,
    openFormat: open.format,
    leftPanelOpen,
    rightPanelOpen,
    moreOpen,
    pinnedRight,
    setLeftPanelOpen,
    setRightPanelOpen,
    setMoreOpen,
    setChrome,
    pdfPanelRef,
    setPdfPanel,
    applyZoomPercent,
    persistZoomNow
  })

  /* 记住最近展开的 side：触控档图钉降级为「记住上次展开的面板」。 */
  useEffect(() => {
    if (leftPanelOpen) setRememberedSide('left')
    else if (rightPanelOpen) setRememberedSide('right')
    else if (pdfPanel !== null) setRememberedSide(pdfPanel === 'outline' ? 'left' : 'right')
  }, [leftPanelOpen, rightPanelOpen, pdfPanel])


  /* ---------- HUD 指令条上的显式上一页 / 下一页（阅读顺序，rtl 由内核处理） ---------- */
  const turnPage = useCallback(
    (direction: 'prev' | 'next') => {
      // 与键盘翻页一致：手动翻页立即暂停自动阅读，并不再自动恢复。
      autoRead.notifyUserAction()
      if (direction === 'next') readerRef.current?.next()
      else readerRef.current?.prev()
      bumpChrome()
    },
    [autoRead.notifyUserAction, bumpChrome]
  )

  useEffect(() => {
    if (!touchLayout || !volumeKeyPageTurn) return
    const handleVolumeKey = (event: KeyboardEvent): void => {
      const isVolumeUp = event.key === 'AudioVolumeUp' || event.code === 'VolumeUp'
      const isVolumeDown = event.key === 'AudioVolumeDown' || event.code === 'VolumeDown'
      if (!isVolumeUp && !isVolumeDown) return
      event.preventDefault()
      turnPage(isVolumeUp ? 'next' : 'prev')
    }
    window.addEventListener('keydown', handleVolumeKey)
    return () => window.removeEventListener('keydown', handleVolumeKey)
  }, [touchLayout, volumeKeyPageTurn, turnPage])


  /*
   * 触控「⋯」菜单的三个直达项：目录 / 显示 / 标注。
   * 桌面顶栏仍走 onToggleLeft / onToggleRight 的原逻辑，这里只服务手机抽屉菜单。
   */
  const openToc = useCallback(() => {
    setMoreOpen(false)
    setRightPanelOpen(false)
    setChrome(true)
    if (open.format === 'pdf') {
      setPdfPanel('outline')
    } else {
      setLeftTab('toc')
      setLeftPanelOpen(true)
    }
  }, [open.format])

  const openDisplay = useCallback(() => {
    setMoreOpen(false)
    setLeftPanelOpen(false)
    setChrome(true)
    if (open.format === 'pdf') {
      readerRef.current?.togglePanel?.('right')
    } else {
      setRightTab('display')
      setRightPanelOpen(true)
    }
  }, [open.format])

  const openAnnotations = useCallback(() => {
    setMoreOpen(false)
    setRightPanelOpen(false)
    setChrome(true)
    if (open.format === 'pdf') {
      setPdfPanel('notes')
    } else {
      setLeftTab('notes')
      setLeftPanelOpen(true)
    }
  }, [open.format])

  const stepAutoReadInterval = useCallback(
    (deltaSeconds: number) => {
      autoRead.changeInterval(nextAutoReadIntervalMs(autoRead.intervalMs, deltaSeconds))
    },
    [autoRead]
  )

  const handleAutoReadToggle = useCallback(() => {
    if (autoRead.paused || autoRead.stopped) autoRead.resume()
    else autoRead.toggle()
  }, [autoRead])

  const handleImmersiveToggle = useCallback((next: boolean) => {
    setToolSheetOpen(false)
    setChrome(!next)
  }, [])

  const handleBottomToc = useCallback(() => {
    setToolSheetOpen(false)
    openToc()
  }, [openToc])

  const handleBottomDisplay = useCallback(() => {
    setToolSheetOpen(false)
    openDisplay()
  }, [openDisplay])

  const handleBottomAnnotations = useCallback(() => {
    setToolSheetOpen(false)
    openAnnotations()
  }, [openAnnotations])

  const percent = pageCount > 1 ? Math.round((pageIndex / (pageCount - 1)) * 100) : 0

  /**
   * 上一次切书是不是「自动阅读无缝衔接」进来的（REQ-23.4 的 DOM 钩子）。
   *
   * 标记在模块级（跨重挂载存活），所以这里只是读一下；
   * 读的是「这本书 + 8 秒内」，避免用户后来从书架手动点开同一本时还在撒谎。
   */
  const seamlessCut = isSeamlessCut(book.id)

  /**
   * 传给阅读内核的倍率。
   *
   * 状态是整数百分比，这里才是唯一一处 `/100`：`zoomScaleOf` 会再夹紧一次，
   * 保证「状态 → 内核」这一步也不可能出现 0.5999999 这种值。
   */
  const zoomScale = zoomScaleOf(zoomPercent)

  const body = (
    <ReaderStageBody
      session={session}
      readerRef={readerRef}
      pageCount={pageCount}
      initialPage={initialPage}
      zoomScale={zoomScale}
      handlePageChange={handlePageChange}
      setPageCount={setPageCount}
      pdfPanel={pdfPanel}
      setPdfPanel={setPdfPanel}
      zoomPercent={zoomPercent}
      applyZoomPercent={applyZoomPercent}
      pageBookmarks={pageBookmarks}
      toggleBookmarkAt={toggleBookmarkAt}
      setPdfLabels={setPdfLabels}
      comicDirection={comicDirection}
      semantics={semantics}
      comicFileRevision={comicFileRevision}
      pageIndex={pageIndex}
      doubleActive={doubleActive}
      comicFirstPageSingle={comicFirstPageSingle}
      comicSpreadGap={comicSpreadGap}
      comicPageGap={comicPageGap}
      comicWidthMode={comicWidthMode}
      comicSplitSpreads={comicSplitSpreads}
      comicPanorama={comicPanorama}
      autoReadBlocksBoundary={autoReadBlocksBoundary}
      continuous={continuous}
      autoRead={autoRead}
      autoScrollActive={autoScrollActive}
      handleAutoScrollEnd={handleAutoScrollEnd}
      setAutoAnimating={setAutoAnimating}
      exit={exit}
    />
  )



  const comicNavBody = (
    <ReaderLeftNavBody
      pageCount={pageCount}
      pageIndex={pageIndex}
      leftTab={leftTab}
      leftQuery={leftQuery}
      setLeftQuery={setLeftQuery}
      pageNotes={pageNotes}
      pageBookmarks={pageBookmarks}
      readerRef={readerRef}
      toggleBookmarkAt={toggleBookmarkAt}
      setLeftTab={setLeftTab}
      bookId={book.id}
      fileRevision={comicFileRevision}
    />
  )

  const comicRightBody = (
    <ReaderComicRightPanel
      tab={rightTab}
      horizontal={open.format !== 'pdf'}
      semantics={semantics}
      comicSplitSpreads={comicSplitSpreads}
      applyComicSplitSpreads={applyComicSplitSpreads}
      comicPanorama={comicPanorama}
      applyComicPanorama={applyComicPanorama}
      setChrome={setChrome}
      comicPageGap={comicPageGap}
      applyComicPageGap={applyComicPageGap}
      comicSpread={comicSpread}
      applyComicSpread={applyComicSpread}
      comicSpreadGap={comicSpreadGap}
      applyComicSpreadGap={applyComicSpreadGap}
      doubleActive={doubleActive}
      comicFirstPageSingle={comicFirstPageSingle}
      applyComicFirstPageSingle={applyComicFirstPageSingle}
      enhanceActive={enhanceActive}
      bookId={book.id}
      pageIndex={pageIndex}
      fileRevision={comicFileRevision}
      ocrOpen={ocrOpen}
      setOcrOpen={setOcrOpen}
      bumpChrome={bumpChrome}
    />
  )

  /*
   * 顶栏 / 底栏与 HUD 指令条共用的节点。
   * 抽成变量只是为了让 classic 与 hud 两条渲染分支复用同一份 JSX、
   * 同一批 ref / handler / state；classic 分支的 DOM 与行为不变。
   */
  const directionControl = open.kind === 'comic' ? (
    <SegmentedControl
      label={t('reader.comic.direction')}
      testId="comic-direction-inline"
      value={comicDirection}
      size="sm"
      className="shrink-0"
      options={[
        { value: 'ttb', label: t('reader.comic.direction-ttb'), title: t('reader.comic.direction-ttb-hint') },
        { value: 'ltr', label: t('reader.comic.direction-ltr'), title: t('reader.comic.direction-ltr-hint') },
        { value: 'rtl', label: t('reader.comic.direction-rtl'), title: t('reader.comic.direction-rtl-hint') }
      ]}
      itemData={(value) => ({ 'data-testid': `comic-direction-inline-${value}` })}
      onChange={(next) => {
        updateSettings({ comicDirection: next })
        bumpChrome()
      }}
    />
  ) : null

  const topExtra = (
    <span className="flex items-center gap-1">
      {directionControl}
      {open.kind === 'comic' ? (
        /* 写页批注：从「更多」菜单提到顶栏，漫画里随手记一句不用再点两层 */
        <IconButton
          icon="edit"
          label={t('page-note.open')}
          title={t('page-note.open')}
          variant="solid"
          active={pageNoteOpen}
          data-testid="reader-page-note"
          onClick={() => {
            setLeftPanelOpen(false)
            setRightPanelOpen(false)
            setMoreOpen(false)
            setChrome(true)
            setPageNoteOpen(true)
          }}
        />
      ) : null}
      <IconButton
        icon={fullScreen ? 'fullscreen-exit' : 'fullscreen'}
        label={fullScreen ? t('reader.fullscreen.exit') : t('reader.fullscreen.enter')}
        title={fullScreen ? t('reader.fullscreen.exit-hint') : t('reader.fullscreen.enter-hint')}
        aria-pressed={fullScreen}
        data-testid="reader-fullscreen-toggle"
        data-fullscreen={fullScreen ? 'true' : 'false'}
        active={fullScreen}
        variant="solid"
        onClick={toggleFullScreen}
      />
    </span>
  )

  const moreMenu = (
    <ReaderMoreMenu
      items={[
        {
          key: 'immersive',
          label: t('reader.immersive'),
          icon: 'immersive' as const,
          onSelect: () => {
            setMoreOpen(false)
            setChrome(false)
          }
        }
      ]}
    />
  )

  const autoReadControl = open.kind === 'comic' ? (
    <AutoReadControl
      variant="bar"
      enabled={autoRead.enabled}
      running={autoRead.running}
      paused={autoRead.paused}
      stopped={autoRead.stopped}
      stopReason={autoRead.stopReason}
      intervalMs={autoRead.intervalMs}
      animating={autoAnimating}
      onToggle={autoRead.toggle}
      onResume={autoRead.resume}
      onIntervalChange={autoRead.changeInterval}
    />
  ) : null

  const pageIndicator = (
    <ReaderPageIndicator pageIndex={pageIndex} pageCount={pageCount} percent={percent} />
  )

  const progressSlider = (
    <ReaderProgressSlider
      pageCount={pageCount}
      pageIndex={pageIndex}
      percent={percent}
      readerRef={readerRef}
    />
  )

  const zoomControl = (
    <ReaderZoomControl
      zoomPercent={zoomPercent}
      zoomEditing={zoomEditing}
      zoomDraft={zoomDraft}
      zoomDragging={zoomDragging}
      zoomControlRef={zoomControlRef}
      zoomInputRef={zoomInputRef}
      zoomPercentRef={zoomPercentRef}
      setZoomControlMounted={setZoomControlMounted}
      setZoomDraft={setZoomDraft}
      setZoomEditing={setZoomEditing}
      commitZoomDraft={commitZoomDraft}
      handleZoomPointerDown={handleZoomPointerDown}
      handleZoomPointerMove={handleZoomPointerMove}
      endZoomDrag={endZoomDrag}
      applyZoomPercent={applyZoomPercent}
      persistZoomNow={persistZoomNow}
      bumpChrome={bumpChrome}
    />
  )


  const mobileDrawer = (
    <ReaderMobileToolDrawer
      open={toolSheetOpen}
      onClose={() => setToolSheetOpen(false)}
      directionControl={directionControl}
      volumeKeyPageTurn={volumeKeyPageTurn}
      onVolumeChange={setVolumeKeyPageTurn}
      autoRead={autoRead}
      onAutoReadToggle={handleAutoReadToggle}
      onIntervalStep={stepAutoReadInterval}
      zoomControl={zoomControl}
      chrome={chrome}
      onImmersiveChange={handleImmersiveToggle}
    />
  )

  return (
    <div
      className="relative flex h-full flex-col overflow-hidden bg-ink-900"
      data-lp-reader-stage
      data-lp-reader-book={book.id}
      data-lp-reader-kind="comic"
      data-lp-touch={touchLayout ? 'true' : 'false'}
      data-lp-panel-remembered={rememberedSide ?? 'none'}
      data-lp-reader-page={pageIndex}
      data-lp-reader-pages={pageCount}
      data-lp-reader-chrome={
        leftPanelOpen || rightPanelOpen || pdfPanel !== null ? 'panel' : chrome ? 'tools' : 'immersive'
      }
      /* 手机沉浸显隐状态：mobile-reader.css 据此做顶/底栏透明度 + 位移 + 高度过渡。
         桌面 expanded 不输出该属性（仍走 Tailwind hidden），DOM 与像素不变。 */
      data-lp-hud={touchLayout ? (chrome ? 'shown' : 'hidden') : undefined}
      /*
       * 自动阅读的三个只读钩子（REQ-23.4，**契约，不能改名**）：
       *  - data-lp-auto-preload：正在预读哪一本（`none` = 没在预读）
       *  - data-lp-seamless-cut：这本书是不是「自动阅读无缝切进来的」
       * 三者都只用于断言，绝不反过来驱动逻辑。
       */
      data-lp-auto-preload="none"
      data-lp-seamless-cut={seamlessCut ? '1' : '0'}
    >
      <ReaderShellView
        session={session}
        readerMenu={readerMenu}
        chrome={chrome}
        touchLayout={touchLayout}
        pageCount={pageCount}
        pageIndex={pageIndex}
        percent={percent}
        pdfPanel={pdfPanel}
        leftPanelOpen={leftPanelOpen}
        rightPanelOpen={rightPanelOpen}
        moreOpen={moreOpen}
        pinnedRight={pinnedRight}
        toolSheetOpen={toolSheetOpen}
        hintVisible={hintVisible}
        pageNoteOpen={pageNoteOpen}
        leftTab={leftTab}
        rightTab={rightTab}
        readerRef={readerRef}
        contentRef={contentRef}
        semantics={semantics}
        continuous={continuous}
        pageNotes={pageNotes}
        body={body}
        comicNavBody={comicNavBody}
        comicRightBody={comicRightBody}
        topExtra={topExtra}
        moreMenu={moreMenu}
        autoReadControl={autoReadControl}
        pageIndicator={pageIndicator}
        progressSlider={progressSlider}
        zoomControl={zoomControl}
        mobileDrawer={mobileDrawer}
        handleContentClick={handleContentClick}
        touchGestures={touchGestures}
        handleEdgeBackPointerDown={handleEdgeBackPointerDown}
        handleEdgeBackPointerMove={handleEdgeBackPointerMove}
        handleEdgeBackPointerUp={handleEdgeBackPointerUp}
        bumpChrome={bumpChrome}
        exit={exit}
        saveNow={saveNow}
        turnPage={turnPage}
        handleBottomToc={handleBottomToc}
        handleBottomDisplay={handleBottomDisplay}
        handleBottomAnnotations={handleBottomAnnotations}
        setMoreOpen={setMoreOpen}
        setRightPanelOpen={setRightPanelOpen}
        setLeftPanelOpen={setLeftPanelOpen}
        setChrome={setChrome}
        setPdfPanel={setPdfPanel}
        setLeftTab={setLeftTab}
        setRightTab={setRightTab}
        setPinnedRight={setPinnedRight}
        setToolSheetOpen={setToolSheetOpen}
        setPageNoteOpen={setPageNoteOpen}
        setPageNotes={setPageNotes}
      />
    </div>
  )
}



