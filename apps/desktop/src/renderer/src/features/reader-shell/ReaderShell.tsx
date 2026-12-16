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

/*
 * ── 缩放为什么用「整数百分比」而不是「倍率」 ──────────────────────────
 *
 * 倍率是 0.6~2.0 的浮点数，步进 0.01 时会撞浮点误差：
 *   `1.37 * 100 === 137.00000000000003`
 * 而 REQ-10.5 要求「任意路径调节后 `Number.isInteger(zoom * 100) === true`」。
 * 用 `Math.round` 在每条路径上打补丁是最差的解法 —— 漏一处就是一条红，
 * 而且新的路径（拖拽 / 滚轮 / 输入 / 方向键 / 双击重置）都要记得补。
 *
 * 所以内部 state 直接存**整数百分比** `zoomPercent ∈ [60, 200]`，
 * 只在渲染时 `/100` 交给阅读内核。整数状态从结构上消灭浮点，
 * 不需要任何补丁，也不可能出现 `136.99999999`。
 *
 * 唯一来源仍是 `@reader/core` 的 `readingLimits`（与 settings.json 的
 * 存储夹紧共用同一组数字，避免「UI 允许 200%、存盘只到 150%」的死区）。
 */
const ZOOM_MIN_PERCENT = READER_ZOOM_MIN * 100
const ZOOM_MAX_PERCENT = READER_ZOOM_MAX * 100

/** 方向键 / 控件上滚轮：每次 1%（REQ-10.5 / 10.1 / 10.7） */
const ZOOM_PERCENT_STEP = 1

/**
 * 顶栏 +/− 按钮：每次 10%（2026-11-22 用户口径「加号和减号点一次是 10%」）。
 *
 * 只给**按钮**用，不改方向键与滚轮：细调仍走 1% 与拖动，
 * 否则键盘微调会变成「一按跳一大格」，想停在被夹紧的边界值上永远做不到。
 */
const ZOOM_BUTTON_STEP = 10

/** Ctrl + 滚轮保留 v5 的粗粒度手感：每格 10%（现状 ZOOM_STEP = 0.1 的等价物） */
const WHEEL_ZOOM_PERCENT_STEP = 10

/** PDF 侧栏三个页签（顶栏分段按钮与侧栏共用一份定义） */
const PDF_PANEL_OPTIONS: ReadonlyArray<{ key: PdfPanelTab; label: string; testId: string }> = [
  { key: 'outline', get label() { return t('reader.panel.toc') }, testId: 'pdf-panel-toggle-outline' },
  { key: 'grid', get label() { return t('reader.panel.thumbnails') }, testId: 'pdf-panel-toggle-grid' },
  { key: 'bookmarks', get label() { return t('reader.panel.bookmarks') }, testId: 'pdf-panel-toggle-bookmarks' },
  { key: 'notes', get label() { return t('pdf.notes.tab') }, testId: 'pdf-panel-toggle-notes' },
  { key: 'search', get label() { return t('pdf.search.tab') }, testId: 'pdf-panel-toggle-search' }
]

/** 左面板固定五页签（漫画 / PDF 共用同一顺序；小说由 NovelReader 自己渲染同序页签）。 */
type ReaderNavTab = 'toc' | 'thumbs' | 'bookmarks' | 'notes' | 'search'
const READER_NAV_OPTIONS: ReadonlyArray<{ key: ReaderNavTab; label: string; testId: string }> = [
  { key: 'toc', get label() { return t('reader.panel.toc') }, testId: 'reader-nav-tab-toc' },
  { key: 'thumbs', get label() { return t('reader.panel.thumbnails') }, testId: 'reader-nav-tab-thumbs' },
  { key: 'bookmarks', get label() { return t('reader.panel.bookmarks') }, testId: 'reader-nav-tab-bookmarks' },
  { key: 'notes', get label() { return t('reader.panel.notes') }, testId: 'reader-nav-tab-notes' },
  { key: 'search', get label() { return t('reader.panel.search') }, testId: 'reader-nav-tab-search' }
]

/** 拖动灵敏度：水平 4px = 1%，向右变大（REQ-10.2） */
const DRAG_PX_PER_PERCENT = 4

/**
 * 页批注颜色 → 顶栏按钮上的小圆点配色。
 *
 * 用六色令牌而不是批注纸色本身：顶栏是纸白底，纸色小点（低饱和的黄绿）
 * 压在 2px 墨线上会糊成一片；令牌色在明暗两套主题下都能读出来。
 */
const NOTE_DOT_CLASS: Record<string, string> = {
  yellow: 'bg-c2',
  green: 'bg-c3',
  blue: 'bg-c4',
  pink: 'bg-c1',
  purple: 'bg-c5'
}

/** 写盘防抖：拖动时每 4px 就会改一次状态，直接写会每帧打一次 IPC（REQ-10.4） */
const ZOOM_PERSIST_DEBOUNCE_MS = 200

const CHROME_IDLE_MS = 3200

/* ────────────── 无缝衔接的「上一次切书」标记（REQ-23.3 / 23.4） ────────────── */

/**
 * 「无缝衔接切书」标记的存活时间。
 *
 * 为什么要 TTL：这个标记必须能跨组件重挂载存活（切书会让 ReaderShell
 * 整体重建，组件内 state 会归零），所以只能放模块级。但模块级变量会一直
 * 留在内存里 —— 用户从书架手动点开同一本书时，就不该再显示「这是自动阅读
 * 切过来的」。GUI 断言都在切书后一瞬间读，8 秒足够，过期的标记直接失效。
 */
const SEAMLESS_CUT_TTL_MS = 8000

let seamlessCutMark: { bookId: string; at: number } | null = null

/** 记下「这本书是被自动阅读无缝切进来的」 */
function markSeamlessCut(bookId: string): void {
  seamlessCutMark = { bookId, at: Date.now() }
}

/** 撤销标记（切书失败 / 用户接管时必须撤，否则 DOM 钩子会撒谎） */
function clearSeamlessCut(): void {
  seamlessCutMark = null
}

/** 这本书是不是「上一次自动阅读无缝衔接」的目标 */
function isSeamlessCut(bookId: string): boolean {
  if (seamlessCutMark === null) return false
  if (seamlessCutMark.bookId !== bookId) return false
  return Date.now() - seamlessCutMark.at <= SEAMLESS_CUT_TTL_MS
}

function UnsupportedPanel({ onBack }: { onBack(): void }): JSX.Element {
  return (
    <div className="flex h-full items-center justify-center bg-paper-50 px-6">
      <div className="max-w-[340px] rounded-card border-2 border-ink-900 bg-surface p-6 text-center shadow-hard">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-pill bg-cream text-ink-700">
          <InfoIcon size={22} />
        </div>
        <h2 className="mt-3 text-headline text-ink-900">{t('reader.error.title')}</h2>
        <p className="mt-1.5 text-footnote leading-relaxed text-ink-500">
          {t('reader.error.no-kernel')}</p>
        <Button variant="primary" size="md" icon="chevron-left" className="mt-4" onClick={onBack}>
          {t('reader.back-to-shelf')}
        </Button>
      </div>
    </div>
  )
}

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
  const barRef = useRef<HTMLDivElement | null>(null)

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
    const clamped = Math.min(40, Math.max(-40, Math.round(next)))
    setComicSpreadGap(clamped)
    saveComicSpreadGap(clamped)
  }, [])
  /**
   * 上下滚动模式的页间距：与双页中缝同一套 -40–40 档位。
   * 只在 ttb 生效，横向翻页器不读这个值。
   */
  const [comicPageGap, setComicPageGap] = useState(loadComicPageGap)
  const applyComicPageGap = useCallback((next: number) => {
    const clamped = Math.min(40, Math.max(-40, Math.round(next)))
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
  const [scrubbing, setScrubbing] = useState(false)
  const [hintVisible, setHintVisible] = useState(true)
  const scrubbingRef = useRef(false)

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

  /* ---------- 键盘：Esc 逐层退出（PDF 面板 → 全屏 → 阅读器），←/→/空格 翻页，F 全屏，B 书签 ---------- */
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault()
        // 逐层退出（规格 4.11.1）：更多菜单 → 面板 → 全屏 → 工具态 → 沉浸态 → 书架
        if (moreOpen) {
          setMoreOpen(false)
          return
        }
        if (leftPanelOpen || rightPanelOpen) {
          setLeftPanelOpen(false)
          setRightPanelOpen(false)
          return
        }
        if (pdfPanelRef.current !== null) {
          setPdfPanel(null)
          bumpChrome()
          return
        }
        // 全屏下 Esc 只退全屏：读者想先回到窗口，而不是被直接踢回书架。
        // macOS 自己就把 Esc 绑成了退全屏，这里再切一次反而会重新进全屏。
        if (fullScreenRef.current) {
          if (isWebMode()) {
            // 浏览器里 Esc 退全屏由 fullscreenchange 推回来；这里只发退出指令。
            if (document.fullscreenElement !== null) void document.exitFullscreen().catch(() => undefined)
          } else if (window.reader.platform !== 'darwin') {
            void window.reader.window.toggleFullScreen().then(setFullScreen).catch(() => undefined)
          }
          return
        }
        if (chrome) {
          setChrome(false)
          return
        }
        exit()
        return
      }
      if (event.target instanceof HTMLInputElement) return
      if (event.key === 'f' || event.key === 'F') {
        if (event.ctrlKey || event.metaKey || event.altKey) return
        event.preventDefault()
        toggleFullScreen()
        return
      }
      // B：PDF 当前页加 / 移书签（对标 HomuraReader）
      if ((event.key === 'b' || event.key === 'B') && isPdf) {
        if (event.ctrlKey || event.metaKey || event.altKey) return
        event.preventDefault()
        toggleBookmarkAt(pageIndexRef.current)
        return
      }
      // 规格 7.7：T 左面板目录、A 右面板显示；再按一次收起
      if ((event.key === 't' || event.key === 'T') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        setMoreOpen(false)
        setChrome(true)
        if (isPdf) {
          setPdfPanel((current) => (current === 'outline' ? null : 'outline'))
        } else {
          setRightPanelOpen(false)
          setLeftTab('toc')
          setLeftPanelOpen((value) => (leftTab === 'toc' ? !value : true))
        }
        return
      }
      if ((event.key === 'a' || event.key === 'A') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        setMoreOpen(false)
        setChrome(true)
        if (isPdf) {
          readerRef.current?.togglePanel?.('right')
        } else {
          setLeftPanelOpen(false)
          setRightTab('display')
          setRightPanelOpen((value) => (rightTab === 'display' ? !value : true))
        }
        return
      }
      // rtl 下语义整体反转：→ 是「上一页」（REQ-06.5）。
      // 翻页内核的 next/prev 永远按**阅读顺序**定义，所以这里做一次映射。
      if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.code === 'Space') {
        event.preventDefault()
        // 手动翻页 ⇒ 自动阅读立即暂停（且不自动恢复）
        autoRead.notifyUserAction()
        if (semanticsRef.current.rightStep > 0) readerRef.current?.next()
        else readerRef.current?.prev()
        bumpChrome()
        return
      }
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault()
        autoRead.notifyUserAction()
        if (semanticsRef.current.leftStep > 0) readerRef.current?.next()
        else readerRef.current?.prev()
        bumpChrome()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    autoRead.notifyUserAction,
    bumpChrome,
    exit,
    isPdf,
    setFullScreen,
    toggleBookmarkAt,
    toggleFullScreen,
    chrome,
    moreOpen,
    leftPanelOpen,
    rightPanelOpen,
    leftTab,
    rightTab
  ])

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

  /* ---------- 点击分区：左右翻页，中间切换工具条 ---------- */
  /**
   * 坐标版点击分区：鼠标 click 与触控手势的延迟单击共用同一份判定。
   * target 用于识别面板 / PDF 浮层内的点击（它们冒泡到正文容器）。
   */
  const handleTapAt = useCallback(
    (clientX: number, clientY: number, target: EventTarget | null) => {
      const selection = window.getSelection()?.toString() ?? ''
      if (selection.length > 0) return
      /*
       * 从左右停靠面板里冒上来的点击不算「点了正文」。
       *
       * 面板 DOM 挂在正文容器里面（它需要拿到文档对象），点目录项 / 缩略图
       * 会一路冒到这里；按坐标算它落在左缘 → 被当成「上一页」，结果点一下
       * 目录先跳目标页、紧接着又被翻回去一页。凡是面板内的点击都直接忽略。
       */
      if (
        target instanceof Element &&
        (target.closest('[data-lp-reader-panel]') !== null ||
          target.closest('[data-pdf-overlay]') !== null)
      ) {
        return
      }
      /*
       * 面板 / 更多菜单开着时，点正文只负责收起它们。
       * 规格 4.11.1：有面板时点画面不翻页，避免「关面板顺手翻一页」。
       * 触控档面板是底部抽屉（不挤压正文），图钉不再决定是否保留右面板：
       * 抽屉关闭即收起；桌面 expanded 仍由 pinnedRight 决定。
       */
      if (leftPanelOpen || rightPanelOpen || moreOpen) {
        setLeftPanelOpen(false)
        if (!pinnedRight || touchLayout) setRightPanelOpen(false)
        setMoreOpen(false)
        bumpChrome()
        return
      }
      // PDF 侧栏开着时，点正文中间只收面板（同上：不要顺手翻页）
      if (pdfPanelRef.current !== null) {
        const rectForPanel = contentRef.current?.getBoundingClientRect()
        if (rectForPanel) {
          const ratioForPanel = (clientX - rectForPanel.left) / Math.max(1, rectForPanel.width)
          if (tapZoneAction(ratioForPanel, semantics.rightStep) === 'toggle') {
            setPdfPanel(null)
            bumpChrome()
            return
          }
        }
      }
      const rect = contentRef.current?.getBoundingClientRect()
      if (!rect || rect.width <= 0) return
      const ratio = (clientX - rect.left) / rect.width
      // 左右各 30% 翻页、中间 40% 叫出工具条（规则在 core 的 tapZoneAction）；
      // rtl 下左右分区语义反转（REQ-06.5）由 rightStep 体现。
      const action = tapZoneAction(ratio, semantics.rightStep)
      if (action === 'next' || action === 'prev') {
        if (action === 'next') readerRef.current?.next()
        else readerRef.current?.prev()
        autoRead.notifyUserAction()
        bumpChrome()
      } else {
        setChrome((value) => {
          const next = !value
          if (next) bumpChrome()
          return next
        })
      }
    },
    [
      autoRead.notifyUserAction,
      bumpChrome,
      semantics,
      leftPanelOpen,
      rightPanelOpen,
      moreOpen,
      pinnedRight,
      touchLayout
    ]
  )

  /* ---------- 触控手势（compact/medium；expanded 下 hook 内部全部 no-op） ---------- */
  const pinchStartZoomRef = useRef<number | null>(null)

  /*
   * 左缘侧滑退出阅读器（手机外壳契约）：
   * 从屏幕左缘 ≤24px 起手、水平位移 >80px 且横向占优（|dx| > |dy|）才触发。
   * 阈值比 useTouchGestures 的 24px/48px 更严格，所以单独用 capture 指针事件
   * 记账；触发后用 edgeBackConsumedRef 吞掉同一次抬手可能补发的翻页 swipe。
   * 面板打开时遮罩盖住正文，指针事件到不了这里，天然满足「先关面板不翻页」。
   */
  const edgeBackTrackRef = useRef<{
    id: number
    startX: number
    startY: number
    fired: boolean
  } | null>(null)
  const edgeBackConsumedRef = useRef(false)

  const handleEdgeBackPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!touchLayout) return
      edgeBackConsumedRef.current = false
      // 落在按钮 / 输入 / 面板 / PDF 浮层上的起手不参与退出手势，
      // 与 useTouchGestures 的忽略选择器保持一致。
      const target = event.target instanceof Element ? event.target : null
      if (
        target?.closest(
          'button, a, input, textarea, select, [data-lp-reader-panel], [data-pdf-overlay]'
        ) !== null
      ) {
        return
      }
      const rect = contentRef.current?.getBoundingClientRect()
      if (!rect) return
      // 左缘 ≤24px 起手（内容区在手机树吃满宽度，rect.left 即屏幕左缘）。
      if (event.clientX - rect.left > 24) return
      edgeBackTrackRef.current = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        fired: false
      }
    },
    [touchLayout]
  )

  const handleEdgeBackPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const track = edgeBackTrackRef.current
      if (track === null || track.id !== event.pointerId || track.fired) return
      const dx = event.clientX - track.startX
      const dy = event.clientY - track.startY
      // 水平位移 >80px 且横向占优（|dx| > |dy|），纵向滚动不误触退出。
      if (dx > 80 && Math.abs(dx) > Math.abs(dy)) {
        track.fired = true
        edgeBackConsumedRef.current = true
        // 阻止同一次 move 继续进手势 hook 的方向锁定 / 边缘判定。
        event.stopPropagation()
        exit()
      }
    },
    [exit]
  )

  const handleEdgeBackPointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (edgeBackTrackRef.current?.id === event.pointerId) {
      edgeBackTrackRef.current = null
    }
  }, [])

  const touchGestures = useTouchGestures({
    horizontal: semantics.horizontal,
    doubleTap: true,
    edgeSwipe: true,
    onSwipeLeft: (x, y) => {
      // 左缘退出已在 move 阶段触发：吞掉抬手补发的翻页。
      if (edgeBackConsumedRef.current) return
      // 横向翻页器自带跟手拖拽（位移 / 甩动 / 回弹），这里不重复翻页。
      const target = document.elementFromPoint(x, y)
      if (target?.closest('[data-lp-comic-pager]')) return
      // 缩放态下横滑交给阅读器自身平移，不触发翻页。
      if (zoomPercentRef.current > 100) return
      autoRead.notifyUserAction()
      // rtl 下物理滑动方向与阅读顺序相反（与点击分区同一套 rightStep 语义）。
      if (semantics.rightStep > 0) readerRef.current?.next()
      else readerRef.current?.prev()
      bumpChrome()
    },
    onSwipeRight: (x, y) => {
      if (edgeBackConsumedRef.current) return
      const target = document.elementFromPoint(x, y)
      if (target?.closest('[data-lp-comic-pager]')) return
      if (zoomPercentRef.current > 100) return
      autoRead.notifyUserAction()
      if (semantics.rightStep > 0) readerRef.current?.prev()
      else readerRef.current?.next()
      bumpChrome()
    },
    onTap: (x, y) => {
      handleTapAt(x, y, document.elementFromPoint(x, y))
    },
    onDoubleTap: () => {
      // 双击放大到 200%，再双击还原 100%（与底栏缩放同一套整数百分比状态）。
      const current = zoomPercentRef.current
      applyZoomPercent(current >= 150 ? 100 : ZOOM_MAX_PERCENT)
      persistZoomNow()
      bumpChrome()
    },
    onPinchStart: () => {
      pinchStartZoomRef.current = zoomPercentRef.current
    },
    onPinch: (scale) => {
      const start = pinchStartZoomRef.current ?? zoomPercentRef.current
      applyZoomPercent(Math.round(start * scale))
    },
    onPinchEnd: () => {
      pinchStartZoomRef.current = null
      persistZoomNow()
    },
    onEdgeSwipeLeft: () => {
      // 左缘侧滑已改为「退出阅读器」（见 handleEdgeBackPointerMove，
      // 仅最左 12% + 120px 位移）。目录 / 标注改由顶栏「⋯」菜单直达。
    },
    onEdgeSwipeRight: () => {
      // 右缘左滑：开右面板（漫画显示 / PDF 显示）。
      setMoreOpen(false)
      setLeftPanelOpen(false)
      setChrome(true)
      if (open.format === 'pdf') readerRef.current?.togglePanel?.('right')
      else setRightPanelOpen(true)
    }
  })

  /* 记住最近展开的 side：触控档图钉降级为「记住上次展开的面板」。 */
  useEffect(() => {
    if (leftPanelOpen) setRememberedSide('left')
    else if (rightPanelOpen) setRememberedSide('right')
    else if (pdfPanel !== null) setRememberedSide(pdfPanel === 'outline' ? 'left' : 'right')
  }, [leftPanelOpen, rightPanelOpen, pdfPanel])

  const handleContentClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      // 触控档的单击由 useTouchGestures 延迟派发；浏览器补发的 click 在这里吞掉，
      // 避免「延迟 onTap + 原生 click」翻两页。expanded 下 consumeClick 恒为 false。
      if (touchGestures.consumeClick()) return
      handleTapAt(event.clientX, event.clientY, event.target)
    },
    [handleTapAt, touchGestures]
  )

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

  /* ---------- 底部进度条拖拽跳页 ---------- */
  const seek = useCallback(
    (clientX: number) => {
      const node = barRef.current
      if (!node || pageCount <= 1) return
      const rect = node.getBoundingClientRect()
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
      readerRef.current?.goTo(Math.round(ratio * (pageCount - 1)))
    },
    [pageCount]
  )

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
      const currentSeconds = msToSeconds(autoRead.intervalMs)
      const nextSeconds = Math.min(
        AUTO_READ_MAX_INTERVAL_MS / 1000,
        Math.max(
          AUTO_READ_MIN_INTERVAL_MS / 1000,
          Math.round((currentSeconds + deltaSeconds) * 10) / 10
        )
      )
      autoRead.changeInterval(nextSeconds * 1000)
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

  const body =
    open.format === 'pdf' ? (
      <PdfReader
        ref={readerRef}
        bookId={book.id}
        pageCount={pageCount}
        initialPage={initialPage}
        zoom={zoomScale}
        onPageChange={handlePageChange}
        onPageCount={setPageCount}
        panel={pdfPanel}
        onPanelChange={setPdfPanel}
        zoomPercent={zoomPercent}
        onZoomPercent={applyZoomPercent}
        bookmarks={pageBookmarks.list}
        bookmarksLoaded={pageBookmarks.loaded}
        onToggleBookmark={toggleBookmarkAt}
        onLabels={setPdfLabels}
        bookTitle={book.title}
        direction={comicDirection}
      />
    ) : open.kind === 'comic' ? (
      /*
       * 两条渲染路径（REQ-06.13）：
       *  - ttb：纵向无极滚动（ComicScrollReader）
       *  - ltr / rtl：横向翻页器（ComicPagerReader），rtl 的页序在数据层反转
       *
       * `initialPage` 传的是**当前页**而不是会话起点 —— 切换方向时组件会重挂载，
       * 只有传当前页才能做到「切方向不丢页码」（REQ-06.7）。
       */
      semantics.horizontal ? (
        <ComicPagerReader
          ref={readerRef}
          bookId={book.id}
          fileRevision={comicFileRevision}
          pageCount={pageCount}
          initialPage={pageIndex}
          zoom={zoomScale}
          onPageChange={handlePageChange}
          onReachEnd={autoReadBlocksBoundary ? undefined : continuous.handleReachEnd}
          onReachStart={autoReadBlocksBoundary ? undefined : continuous.handleReachStart}
          direction={semantics.reversed ? 'rtl' : 'ltr'}
          doublePage={doubleActive}
          firstPageSingle={comicFirstPageSingle}
          spreadGap={comicSpreadGap}
        />
      ) : (
        <ComicScrollReader
          ref={readerRef}
          bookId={book.id}
          fileRevision={comicFileRevision}
          pageCount={pageCount}
          initialPage={pageIndex}
          zoom={zoomScale}
          pageGap={comicPageGap}
          widthMode={comicWidthMode}
          splitSpreads={comicSplitSpreads}
          panorama={comicPanorama}
          onPageChange={handlePageChange}
          onReachEnd={autoReadBlocksBoundary ? undefined : continuous.handleReachEnd}
          onReachStart={autoReadBlocksBoundary ? undefined : continuous.handleReachStart}
          /*
           * 自动阅读（REQ-23.1）：滚动动画时长要用「这一拍的间隔」算，
           * 动画状态又要回抛给顶栏的胶囊 —— 两个都是纯 UI 通道。
           */
          autoReadIntervalMs={autoRead.intervalMs}
          autoScrollActive={autoScrollActive}
          onAutoScrollEnd={handleAutoScrollEnd}
          onAutoScrollAnimating={setAutoAnimating}
        />
      )
    ) : (
      <UnsupportedPanel onBack={exit} />
    )

  const comicLayoutBody = (
    <>
      {!semantics.horizontal ? (
        <>
          <Toggle
            label={t('reader.comic.split-spreads')}
            description={t('reader.comic.split-spreads-hint')}
            checked={comicSplitSpreads}
            testId="comic-split-toggle"
            buttonData={{ 'data-active': comicSplitSpreads ? 'true' : 'false' }}
            onChange={(next) => {
              applyComicSplitSpreads(next)
              bumpChrome()
            }}
          />
          <Toggle
            label={t('reader.comic.panorama')}
            description={t('reader.comic.panorama-hint')}
            checked={comicPanorama}
            testId="comic-panorama-toggle"
            buttonData={{ 'data-active': comicPanorama ? 'true' : 'false' }}
            onChange={(next) => {
              applyComicPanorama(next)
              if (!next) setChrome(true)
            }}
          />
          <div
            data-testid="comic-page-gap"
            data-gap={comicPageGap}
            title={t('reader.comic.gap-reset-hint')}
            onDoubleClick={() => {
              applyComicPageGap(0)
              bumpChrome()
            }}
            className="rounded-sub border-2 border-dash px-3 py-2.5"
          >
            <Slider
              label={t('reader.comic.gap')}
              value={comicPageGap}
              min={-40}
              max={40}
              step={1}
              format={(value) => `${value}px`}
              onChange={(next) => {
                applyComicPageGap(next)
                bumpChrome()
              }}
            />
          </div>
        </>
      ) : (
        <>
          <div>
            <p className="mb-1.5 text-footnote font-semibold text-ink-700">{t('reader.comic.spread')}</p>
            <SegmentedControl
              label={t('reader.comic.spread')}
              testId="comic-page-mode"
              value={comicSpread}
              size="sm"
              className="w-full [&>button]:flex-1"
              containerData={{ 'data-page-mode': comicSpread }}
              options={[
                { value: 'single', label: t('reader.comic.single') },
                { value: 'double', label: t('reader.comic.double') }
              ]}
              itemData={(value) => ({ 'data-testid': `comic-page-mode-${value}` })}
              onChange={(next) => {
                applyComicSpread(next)
                bumpChrome()
              }}
            />
          </div>
          {comicSpread === 'double' ? (
            <div
              data-testid="comic-spread-gap"
              data-gap={comicSpreadGap}
              data-narrow={doubleActive ? 'false' : 'true'}
              className="rounded-sub border-2 border-dash px-3 py-2.5"
            >
              <Slider
                label={t('reader.comic.gutter')}
                value={comicSpreadGap}
                min={-40}
                max={40}
                step={1}
                disabled={!doubleActive}
                format={(value) => `${value}px`}
                onChange={(next) => {
                  applyComicSpreadGap(next)
                  bumpChrome()
                }}
              />
              {!doubleActive ? (
                <p data-testid="comic-spread-narrow-hint" className="mt-1 text-caption text-ink-400">
                  {t('reader.comic.narrow-single')}
                </p>
              ) : null}
            </div>
          ) : null}
          {comicSpread === 'double' ? (
            <Toggle
              label={t('reader.comic.first-single')}
              checked={comicFirstPageSingle}
              disabled={!doubleActive}
              testId="comic-first-page-single"
              buttonData={{ 'data-active': comicFirstPageSingle ? 'true' : 'false' }}
              onChange={(next) => {
                applyComicFirstPageSingle(next)
                bumpChrome()
              }}
            />
          ) : null}
        </>
      )}
    </>
  )

  /*
   * 漫画没有章节元数据，目录按 100 页一卷分组：这是**真实页范围**的派生，
   * 不伪造卷名；当前页所在卷默认展开并标成 accent。
   */
  const comicVolumes = useMemo(() => {
    const size = 100
    const total = Math.max(0, pageCount)
    const groups: Array<{ start: number; end: number }> = []
    for (let start = 0; start < total; start += size) {
      groups.push({ start, end: Math.min(total, start + size) - 1 })
    }
    return groups
  }, [pageCount])

  const navHits = useMemo(() => {
    const q = leftQuery.trim()
    if (q.length === 0) return []
    const lower = q.toLowerCase()
    const hits: Array<{ pageIndex: number; snippet: string }> = []
    for (const note of pageNotes) {
      const text = (note.note ?? note.quote ?? '').trim()
      if (note.pageIndex !== null && text.toLowerCase().includes(lower)) {
        hits.push({ pageIndex: note.pageIndex, snippet: text })
      }
    }
    for (const mark of pageBookmarks.list) {
      const text = mark.title.trim()
      if (text.toLowerCase().includes(lower) || String(mark.pageIndex + 1).includes(q)) {
        hits.push({ pageIndex: mark.pageIndex, snippet: text.length > 0 ? text : t('pdf.bookmark.page', { pageIndex: mark.pageIndex + 1 }) })
      }
    }
    return hits.sort((a, b) => a.pageIndex - b.pageIndex)
  }, [leftQuery, pageNotes, pageBookmarks.list])

  const comicNavBody =
    leftTab === 'toc' ? (
      <div data-testid="reader-nav-toc" className="space-y-1">
        {comicVolumes.length === 0 ? (
          <p className="px-2 py-6 text-callout text-ink-400">{t('reader.panel.empty')}</p>
        ) : (
          comicVolumes.map((group) => {
            const active = pageIndex >= group.start && pageIndex <= group.end
            return (
              <details key={group.start} open={active || group.start === 0} className="rounded-sub">
                <summary
                  className={cn(
                    'flex cursor-pointer list-none items-center justify-between rounded-sub border-2 px-2 py-1.5 text-caption font-semibold',
                    active ? 'border-ink-900 bg-accent text-accent-contrast' : 'border-transparent bg-cream text-ink-700'
                  )}
                >
                  <span>{t('reader.panel.volume-range', { FROM: group.start + 1, TO: group.end + 1 })}</span>
                  <span className="tabular-nums">{group.end - group.start + 1}</span>
                </summary>
                <ul className="mt-1 space-y-0.5 pl-2">
                  {Array.from({ length: Math.min(20, group.end - group.start + 1) }).map((_, offset) => {
                    const index = group.start + offset
                    return (
                      <li key={index}>
                        <button
                          type="button"
                          onClick={() => readerRef.current?.goTo(index)}
                          data-page={index}
                          className={cn(
                            'flex w-full items-center justify-between rounded-sub px-2 py-1 text-left text-caption',
                            index === pageIndex ? 'bg-accent/15 font-semibold text-ink-900' : 'text-ink-700 hover:bg-cream'
                          )}
                        >
                          <span>{t('reader.panel.page-number', { PAGE: index + 1 })}</span>
                          <span className="tabular-nums text-ink-400">{index + 1}</span>
                        </button>
                      </li>
                    )
                  })}
                  {group.end - group.start + 1 > 20 ? (
                    <li>
                      <button
                        type="button"
                        onClick={() => setLeftTab('thumbs')}
                        className="w-full rounded-sub px-2 py-1 text-left text-caption font-semibold text-ink-500 hover:bg-cream"
                      >
                        {t('reader.panel.view-all-thumbs')}
                      </button>
                    </li>
                  ) : null}
                </ul>
              </details>
            )
          })
        )}
      </div>
    ) : leftTab === 'thumbs' ? (
      <ComicThumbGrid
        pageCount={pageCount}
        current={pageIndex}
        pageUrl={(index) => comicPageUrl(book.id, index, comicFileRevision)}
        goTo={(index) => readerRef.current?.goTo(index)}
      />
    ) : leftTab === 'bookmarks' ? (
      <div data-testid="reader-nav-bookmarks">
        {pageBookmarks.list.length === 0 ? (
          <p className="px-2 py-6 text-callout text-ink-400">{t('reader.panel.no-bookmarks')}</p>
        ) : (
          <ul className="space-y-1">
            {pageBookmarks.list.map((mark) => (
              <li key={mark.pageIndex} className="group flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => readerRef.current?.goTo(mark.pageIndex)}
                  className={cn(
                    'flex min-w-0 flex-1 flex-col rounded-sub border-2 px-2 py-1.5 text-left',
                    mark.pageIndex === pageIndex ? 'border-ink-900 bg-cream' : 'border-transparent hover:border-ink-900'
                  )}
                >
                  <span className="text-caption font-semibold tabular-nums">
                    {t('pdf.bookmark.page', { pageIndex: mark.pageIndex + 1 })}
                  </span>
                  {mark.title.trim().length > 0 ? (
                    <span className="truncate text-caption text-ink-400">{mark.title}</span>
                  ) : null}
                </button>
                <IconButton
                  icon="close"
                  label={t('pdf.bookmark.remove-index', { pageIndex: mark.pageIndex + 1 })}
                  size="sm"
                  variant="quiet"
                  onClick={() => toggleBookmarkAt(mark.pageIndex)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    ) : leftTab === 'notes' ? (
      <div data-testid="reader-nav-notes">
        {pageNotes.length === 0 ? (
          <p className="px-2 py-6 text-callout text-ink-400">{t('reader.panel.no-notes')}</p>
        ) : (
          <ul className="space-y-1">
            {pageNotes
              .filter((note): note is typeof note & { pageIndex: number } => note.pageIndex !== null)
              .map((note) => (
              <li key={note.id}>
                <button
                  type="button"
                  onClick={() => readerRef.current?.goTo(note.pageIndex)}
                  className={cn(
                    'w-full rounded-sub border-2 px-2 py-1.5 text-left',
                    note.pageIndex === pageIndex ? 'border-ink-900 bg-cream' : 'border-transparent hover:border-ink-900'
                  )}
                >
                  <span className="text-caption font-semibold tabular-nums">
                    {t('pdf.bookmark.page', { pageIndex: note.pageIndex + 1 })}
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-footnote leading-5 text-ink-700">
                    {note.note ?? note.quote}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    ) : (
      <div data-testid="reader-nav-search" className="flex min-h-full flex-col">
        <SearchField
          value={leftQuery}
          onChange={setLeftQuery}
          label={t('reader.panel.search')}
          clearLabel={t('common.clear')}
          placeholder={t('reader.panel.search-placeholder')}
          onSubmit={() => {
            if (navHits[0] !== undefined) readerRef.current?.goTo(navHits[0].pageIndex)
          }}
        />
        <p className="mt-2 px-1 text-caption tabular-nums text-ink-400" data-testid="reader-nav-hit-count">
          {t('reader.panel.search-hits', { COUNT: navHits.length })}
        </p>
        <ul className="mt-1 space-y-1">
          {navHits.map((hit) => (
            <li key={`${hit.pageIndex}-${hit.snippet}`}>
              <button
                type="button"
                onClick={() => readerRef.current?.goTo(hit.pageIndex)}
                className="w-full rounded-sub px-2 py-1.5 text-left hover:bg-cream"
              >
                <span className="text-caption font-semibold tabular-nums">
                  {t('pdf.bookmark.page', { pageIndex: hit.pageIndex + 1 })}
                </span>
                <span className="mt-0.5 line-clamp-2 block text-footnote leading-5 text-ink-700">{hit.snippet}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    )

  /*
   * 显示页签直接把布局控件摊开。
   *
   * 2026-12 用户口径：「显示里不需要『布局』这个菜单，单页 / 双页应该直接能调」。
   * 之前这里套了一层可折叠的「布局」按钮，点开才能碰到单双页、中缝、页间距 ——
   * 多一次点击换来的信息节省并不存在，反而让最常用的单双页藏起来了。
   */
  const comicPanelBody = (
    <>
      <div data-testid="comic-panel-layout" className="flex flex-col gap-3">
        {comicLayoutBody}
      </div>

      <div className="mt-3 border-t-2 border-ink-900/15 pt-3">
        <PageTurnAnimationControl compact horizontal={open.format !== 'pdf'} />
      </div>
    </>
  )
  const comicEnhanceBody = enhanceActive ? (
    <ImageEnhanceSettings previewBookId={book.id} previewPageIndex={pageIndex} />
  ) : (
    <p className="px-1 text-callout text-ink-400">{t('reader.panel.enhance-unavailable')}</p>
  )
  const comicOcrBody = (
    <div data-testid="comic-ocr-entry" className="space-y-3">
      <p className="text-callout text-ink-700">{t('reader.panel.ocr-hint')}</p>
      <Button variant="secondary" size="sm" fullWidth onClick={() => setOcrOpen(true)}>
        {t('reader.panel.ocr-open')}
      </Button>
      {ocrOpen ? (
        <ComicOcrDialog
          bookId={book.id}
          fileRevision={comicFileRevision}
          pageIndex={pageIndex}
          pageLabel={t('reader.panel.page-number', { PAGE: pageIndex + 1 })}
          onClose={() => setOcrOpen(false)}
        />
      ) : null}
    </div>
  )
  const comicRightTabs: ReadonlyArray<{ key: 'display' | 'ocr' | 'enhance'; label: string; testId: string }> = [
    { key: 'display', get label() { return t('reader.panel.display') }, testId: 'comic-right-tab-display' },
    { key: 'ocr', get label() { return t('reader.panel.ocr') }, testId: 'comic-right-tab-ocr' },
    { key: 'enhance', get label() { return t('reader.panel.enhance') }, testId: 'comic-right-tab-enhance' }
  ]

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
    <>
      <div
        data-lp-reader-slot="page"
        className="lp-reader-page-indicator lp-hud-page-label flex shrink-0 flex-col items-center justify-center leading-none"
        title={t('reader.page-progress', { pageIndex: pageIndex + 1, pageCount: pageCount })}
      >
        <span className="text-callout font-semibold tabular-nums text-ink-900">
          {pageIndex + 1}
        </span>
        <span className="mt-0.5 text-caption tabular-nums text-ink-400">/ {pageCount}</span>
      </div>
      <span className="lp-reader-page-percent w-9 shrink-0 text-caption font-semibold tabular-nums text-ink-500">
        {percent}%
      </span>
    </>
  )

  const progressSlider = (
    <div
      ref={barRef}
      role="slider"
      aria-label={t('reader.progress')}
      aria-valuemin={1}
      aria-valuemax={pageCount}
      aria-valuenow={pageIndex + 1}
      tabIndex={0}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        scrubbingRef.current = true
        setScrubbing(true)
        seek(event.clientX)
      }}
      onPointerMove={(event) => {
        if (scrubbingRef.current) seek(event.clientX)
      }}
      onPointerUp={() => {
        scrubbingRef.current = false
        setScrubbing(false)
      }}
      onPointerCancel={() => {
        scrubbingRef.current = false
        setScrubbing(false)
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight') readerRef.current?.next()
        if (event.key === 'ArrowLeft') readerRef.current?.prev()
      }}
      className="group relative h-9 flex-1 cursor-pointer touch-none select-none"
    >
      <span
        data-lp-reader-progress-track
        className="absolute inset-x-0 top-1/2 h-[5px] -translate-y-1/2 rounded-pill bg-cream"
      />
      <span
        data-lp-reader-progress-fill
        className="absolute left-0 top-1/2 h-[5px] -translate-y-1/2 rounded-pill bg-accent transition-[width] duration-150"
        style={{ width: `${pageCount > 1 ? Math.max(1.5, percent) : 100}%` }}
      />
      <span
        className={cn(
          'lp-hover-reveal absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-pill border-2 border-ink-900 bg-surface transition-[opacity,transform] duration-150',
          scrubbing ? 'scale-110 opacity-100' : 'opacity-0 group-hover:opacity-100'
        )}
        style={{ left: `${pageCount > 1 ? percent : 100}%` }}
      />
    </div>
  )

  const zoomControl = (
    <div
      ref={(node) => {
        zoomControlRef.current = node
        setZoomControlMounted((previous) =>
          previous === (node !== null) ? previous : node !== null
        )
      }}
      role="slider"
      data-testid="zoom-slider"
      data-zoom={zoomPercent}
      aria-label={t('reader.zoom')}
      aria-valuemin={ZOOM_MIN_PERCENT}
      aria-valuemax={ZOOM_MAX_PERCENT}
      aria-valuenow={zoomPercent}
      aria-valuetext={`${zoomPercent}%`}
      tabIndex={0}
      title={t('reader.zoom.hint')}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
          event.preventDefault()
          // 阻止冒泡：ReaderShell 的 window 监听器会把 ← / → 当成翻页
          event.stopPropagation()
          applyZoomPercent(zoomPercentRef.current - ZOOM_PERCENT_STEP)
          persistZoomNow()
          return
        }
        if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
          event.preventDefault()
          event.stopPropagation()
          applyZoomPercent(zoomPercentRef.current + ZOOM_PERCENT_STEP)
          persistZoomNow()
          return
        }
        if (event.key === 'Home') {
          event.preventDefault()
          event.stopPropagation()
          applyZoomPercent(ZOOM_MIN_PERCENT)
          persistZoomNow()
          return
        }
        if (event.key === 'End') {
          event.preventDefault()
          event.stopPropagation()
          applyZoomPercent(ZOOM_MAX_PERCENT)
          persistZoomNow()
        }
      }}
      className="relative flex h-9 shrink-0 items-center gap-1 rounded-pill border-2 border-ink-900 bg-surface px-1 text-ink-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <IconButton
        icon="minus"
        label={t('reader.zoom.out')}
        size="md"
        variant="solid"
        className="border-transparent"
        data-testid="reader-zoom-decrease"
        disabled={zoomPercent <= ZOOM_MIN_PERCENT}
        onClick={() => {
          applyZoomPercent(zoomPercentRef.current - ZOOM_BUTTON_STEP)
          persistZoomNow()
          bumpChrome()
        }}
      />

      {zoomEditing ? (
        <input
          ref={zoomInputRef}
          data-testid="zoom-input"
          type="text"
          inputMode="numeric"
          aria-label={t('reader.zoom.percent')}
          value={zoomDraft}
          onChange={(event) => setZoomDraft(event.target.value)}
          onBlur={commitZoomDraft}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              commitZoomDraft()
              return
            }
            if (event.key === 'Escape') {
              // Esc = 取消，还原到编辑前的值（REQ-10.3）
              event.preventDefault()
              event.stopPropagation()
              setZoomEditing(false)
            }
          }}
          className="w-[44px] rounded-pill border-2 border-ink-900 bg-cream px-1 text-center text-caption font-semibold tabular-nums text-ink-900 outline-none"
        />
      ) : (
        <span
          data-testid="zoom-value"
          onPointerDown={handleZoomPointerDown}
          onPointerMove={handleZoomPointerMove}
          onPointerUp={endZoomDrag}
          onPointerCancel={endZoomDrag}
          onDoubleClick={() => {
            applyZoomPercent(100)
            persistZoomNow()
          }}
          className={cn(
            'min-w-[44px] cursor-ew-resize touch-none select-none text-center text-caption font-semibold tabular-nums text-ink-700 transition-colors hover:text-ink-900',
            zoomDragging && 'text-ink-900'
          )}
        >
          {zoomPercent}%
        </span>
      )}

      {zoomDragging ? (
        <span className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 rounded-pill border-2 border-ink-900 bg-surface px-2 py-0.5 text-caption font-semibold tabular-nums text-ink-900 shadow-hard-sm">
          {zoomPercent}%
        </span>
      ) : null}

      <IconButton
        icon="plus"
        label={t('reader.zoom.in')}
        size="md"
        variant="solid"
        className="border-transparent"
        data-testid="reader-zoom-increase"
        disabled={zoomPercent >= ZOOM_MAX_PERCENT}
        onClick={() => {
          applyZoomPercent(zoomPercentRef.current + ZOOM_BUTTON_STEP)
          persistZoomNow()
          bumpChrome()
        }}
      />
    </div>
  )

  const autoReadActive = autoRead.enabled && !autoRead.paused && !autoRead.stopped
  const autoReadSeconds = msToSeconds(autoRead.intervalMs)

  const mobileDrawer = (
    <ReaderMobileDrawer
      open={toolSheetOpen}
      label={t('reader.panel.collapse')}
      onClose={() => setToolSheetOpen(false)}
    >
      {directionControl ? (
        <section data-lp-drawer-group="direction" className="lp-drawer-group">
          <h3 className="lp-drawer-group-title">{t('reader.comic.direction')}</h3>
          {directionControl}
        </section>
      ) : null}

      <section data-lp-drawer-group="reading" className="lp-drawer-group">
        <div className="lp-drawer-row">
          <span className="lp-drawer-row-label">{t('reader.volume-key-page-turn')}</span>
          <ReaderMobileSwitch
            checked={volumeKeyPageTurn}
            onChange={setVolumeKeyPageTurn}
            label={t('reader.volume-key-page-turn')}
            testId="reader-volume-key-toggle"
            buttonData={{ 'data-lp-volume-key-page-turn': volumeKeyPageTurn ? 'true' : 'false' }}
          />
        </div>

        <div
          className="lp-drawer-row"
          data-lp-auto-read="true"
          data-auto-read-enabled={autoRead.enabled ? 'true' : 'false'}
        >
          <span className="lp-drawer-row-label">{t('auto-read.title')}</span>
          <ReaderMobileSwitch
            checked={autoReadActive}
            onChange={handleAutoReadToggle}
            label={t('auto-read.title')}
            testId="auto-read-toggle"
            buttonData={{ 'data-auto-read-enabled': autoRead.enabled ? 'true' : 'false' }}
          />
          <div
            data-testid="auto-read-interval"
            data-lp-auto-read-interval="true"
            data-interval-ms={autoRead.intervalMs}
            data-interval-seconds={autoReadSeconds}
            className="lp-drawer-stepper"
          >
            <IconButton
              icon="minus"
              label={t('auto-read.slower')}
              size="md"
              variant="quiet"
              data-testid="auto-read-interval-decrease"
              disabled={autoReadSeconds <= AUTO_READ_MIN_INTERVAL_MS / 1000}
              onClick={() => stepAutoReadInterval(-1)}
            />
            <span
              data-testid="auto-read-interval-value"
              role="slider"
              aria-label={t('auto-read.interval')}
              aria-valuemin={AUTO_READ_MIN_INTERVAL_MS / 1000}
              aria-valuemax={AUTO_READ_MAX_INTERVAL_MS / 1000}
              aria-valuenow={autoReadSeconds}
              aria-valuetext={formatAutoReadSeconds(autoRead.intervalMs)}
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
                  event.preventDefault()
                  stepAutoReadInterval(-1)
                } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  stepAutoReadInterval(1)
                }
              }}
              className="lp-drawer-stepper-value"
            >
              {formatAutoReadSeconds(autoRead.intervalMs)}
            </span>
            <IconButton
              icon="plus"
              label={t('auto-read.faster')}
              size="md"
              variant="quiet"
              data-testid="auto-read-interval-increase"
              disabled={autoReadSeconds >= AUTO_READ_MAX_INTERVAL_MS / 1000}
              onClick={() => stepAutoReadInterval(1)}
            />
          </div>
        </div>
      </section>

      <section data-lp-drawer-group="zoom" className="lp-drawer-group">
        <h3 className="lp-drawer-group-title">{t('reader.zoom')}</h3>
        {zoomControl}
      </section>

      <section data-lp-drawer-group="immersive" className="lp-drawer-group">
        <div className="lp-drawer-row">
          <span className="lp-drawer-row-label">{t('reader.immersive')}</span>
          <ReaderMobileSwitch
            checked={!chrome}
            onChange={handleImmersiveToggle}
            label={t('reader.immersive')}
            testId="reader-immersive-toggle"
            buttonData={{ 'data-lp-immersive': chrome ? 'false' : 'true' }}
          />
        </div>
      </section>
    </ReaderMobileDrawer>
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
      {readerMenu === 'hud' ? null : (
      <ReaderTopBar
        className={cn(!chrome && !touchLayout && 'hidden')}
        title={book.title}
        subtitle={
          pageCount > 0
            ? `${pageIndex + 1} / ${pageCount} · ${percent}%`
            : t('reader.loading')
        }
        onBack={exit}
        backLabel={t('shelf.title')}
        bookId={book.id}
        leftLabel={open.format === 'pdf' ? t('reader.panel.toc') : t('reader.panel.thumbnails')}
        rightLabel={open.format === 'pdf' ? t('reader.panel.display') : t('reader.settings')}
        leftActive={open.format === 'pdf' ? pdfPanel !== null : leftPanelOpen}
        rightActive={open.format === 'pdf' ? false : rightPanelOpen}
        onToggleLeft={() => {
          setMoreOpen(false)
          setRightPanelOpen(false)
          setChrome(true)
          if (open.format === 'pdf') {
            setPdfPanel((current) => (current === 'outline' ? null : 'outline'))
          } else {
            setLeftPanelOpen((value) => !value)
          }
        }}
        onToggleRight={() => {
          setMoreOpen(false)
          setLeftPanelOpen(false)
          setChrome(true)
          if (open.format === 'pdf') {
            readerRef.current?.togglePanel?.('right')
          } else {
            setRightPanelOpen((value) => !value)
          }
        }}
        moreOpen={moreOpen}
        moreLabel={t('reader.more')}
        onToggleMore={
          /*
           * 第十四批：触控档**任何格式都没有「⋯」**（用户：所有界面右上角的更多操作都删掉）。
           * 原来菜单里的目录 / 显示 / 标注 / 方向 / 自动阅读 / 缩放，改由底栏第一行的
           * `ReaderTouchToolRow` 常驻渲染，所以顶栏这个锚点只在桌面档存在。
           */
          touchLayout
            ? undefined
            : open.kind === 'comic'
              ? undefined
              : () => {
                  setLeftPanelOpen(false)
                  setRightPanelOpen(false)
                  setChrome(true)
                  setMoreOpen((value) => !value)
                }
        }
        extra={topExtra}
        more={moreMenu}
      />
      )}


      {open.format === 'pdf' ? (
        <PdfTabsBar bookId={book.id} chrome={chrome} saveNow={saveNow} onExit={exit} />
      ) : null}

      <div className="flex min-h-0 flex-1">
        {open.kind === 'comic' && leftPanelOpen ? (
          <ReaderPanelHost<ReaderNavTab>
            side="left"
            title={t('reader.panel.toc')}
            closeLabel={t('reader.panel.collapse')}
            onClose={() => setLeftPanelOpen(false)}
            testId="reader-left-panel"
            tabs={READER_NAV_OPTIONS}
            activeTab={leftTab}
            onTabChange={(key) => {
              setLeftTab(key)
              bumpChrome()
            }}
            scroll={leftTab !== 'thumbs'}
            footer={
              <span data-testid="reader-left-footer">
                {t('reader.panel.progress', { PERCENT: Math.round(((pageIndex + 1) / Math.max(1, pageCount)) * 100), READ: pageIndex + 1, TOTAL: pageCount })}
              </span>
            }
          >
            {comicNavBody}
          </ReaderPanelHost>
        ) : null}

        <div
          ref={contentRef}
          data-lp-reader-content
          onClick={handleContentClick}
          {...(touchLayout ? touchGestures.bind : {})}
          {...(touchLayout
            ? {
                onPointerDownCapture: handleEdgeBackPointerDown,
                onPointerMoveCapture: handleEdgeBackPointerMove,
                onPointerUpCapture: handleEdgeBackPointerUp,
                onPointerCancelCapture: handleEdgeBackPointerUp
              }
            : {})}
          style={
            touchLayout
              ? { touchAction: semantics.horizontal ? 'none' : 'pan-y' }
              : undefined
          }
          className={cn(
            'relative min-h-0 flex-1 overflow-hidden',
          )}
        >
          {body}
        </div>

        {open.kind === 'comic' && rightPanelOpen ? (
          <ReaderPanelHost<'display' | 'ocr' | 'enhance'>
            side="right"
            title={t('reader.settings')}
            closeLabel={t('reader.panel.collapse')}
            onClose={() => setRightPanelOpen(false)}
            testId="reader-right-panel"
            tabs={comicRightTabs}
            activeTab={rightTab}
            onTabChange={setRightTab}
            pinned={pinnedRight}
            pinLabel={pinnedRight ? t('reader.panel.unpin') : t('reader.panel.pin')}
            onTogglePin={() => setPinnedRight((value) => !value)}
          >
            {rightTab === 'display' ? comicPanelBody : rightTab === 'ocr' ? comicOcrBody : comicEnhanceBody}
          </ReaderPanelHost>
        ) : null}
      </div>

      {readerMenu === 'hud' ? (
        <ReaderHudBar
          className={cn(!chrome && !touchLayout && 'hidden')}
          title={book.title}
          subtitle={
            pageCount > 0
              ? `${pageIndex + 1} / ${pageCount} · ${percent}%`
              : t('reader.loading')
          }
          onBack={exit}
          backLabel={t('shelf.title')}
          bookId={book.id}
          leftLabel={open.format === 'pdf' ? t('reader.panel.toc') : t('reader.panel.thumbnails')}
          rightLabel={open.format === 'pdf' ? t('reader.panel.display') : t('reader.settings')}
          leftActive={open.format === 'pdf' ? pdfPanel !== null : leftPanelOpen}
          rightActive={open.format === 'pdf' ? false : rightPanelOpen}
          onToggleLeft={() => {
            setMoreOpen(false)
            setRightPanelOpen(false)
            setChrome(true)
            if (open.format === 'pdf') {
              setPdfPanel((current) => (current === 'outline' ? null : 'outline'))
            } else {
              setLeftPanelOpen((value) => !value)
            }
          }}
          onToggleRight={() => {
            setMoreOpen(false)
            setLeftPanelOpen(false)
            setChrome(true)
            if (open.format === 'pdf') {
              readerRef.current?.togglePanel?.('right')
            } else {
              setRightPanelOpen((value) => !value)
            }
          }}
          moreOpen={moreOpen}
          moreLabel={t('reader.more')}
          onToggleMore={
            // 第十四批：触控档无「⋯」；桌面 HUD 档保留（漫画本来就没有）。
            touchLayout || open.kind === 'comic'
              ? undefined
              : () => {
                  setLeftPanelOpen(false)
                  setRightPanelOpen(false)
                  setChrome(true)
                  setMoreOpen((value) => !value)
                }
          }
          more={moreMenu}
          extra={topExtra}
          autoRead={autoReadControl}
          pageIndicator={pageIndicator}
          progressSlider={progressSlider}
          zoomControl={zoomControl}
          onPrevPage={() => turnPage('prev')}
          onNextPage={() => turnPage('next')}
          reversed={semantics.reversed}
        />
      ) : (
      <ReaderBottomBar
        className={cn(!chrome && !touchLayout && 'hidden')}
        stacked={touchLayout}
      >
          {/* 桌面档：自动阅读 + 页码 + 进度 + 缩放，顺序与 DOM 都不变。
              触控档：第一行是目录 / 显示 / 标注 / 更多，更多打开底部抽屉；
              第二行只保留进度条，页码由顶栏副标题唯一展示。 */}
          {touchLayout ? (
            <>
              <ReaderMobileBottomActions>
                <ReaderMobileBottomAction
                  testId="reader-compact-toc"
                  label={t('reader.panel.toc')}
                  icon="list"
                  active={leftPanelOpen && leftTab === 'toc'}
                  onClick={handleBottomToc}
                />
                <ReaderMobileBottomAction
                  testId="reader-compact-display"
                  label={t('reader.panel.display')}
                  icon="sliders"
                  active={rightPanelOpen}
                  onClick={handleBottomDisplay}
                />
                <ReaderMobileBottomAction
                  testId="reader-compact-annotations"
                  label={t('reader.panel.notes')}
                  icon="note"
                  active={leftPanelOpen && leftTab === 'notes'}
                  onClick={handleBottomAnnotations}
                />
                <IconButton
                  icon="more"
                  label={t('reader.more')}
                  title={t('reader.more')}
                  variant="solid"
                  active={toolSheetOpen}
                  aria-expanded={toolSheetOpen}
                  aria-controls="reader-mobile-drawer"
                  data-testid="reader-tool-sheet-toggle"
                  data-lp-reader-drawer-toggle="true"
                  onClick={() => setToolSheetOpen((value) => !value)}
                />
              </ReaderMobileBottomActions>
              {mobileDrawer}
            </>
          ) : (
            autoReadControl
          )}
          {touchLayout ? (
            progressSlider
          ) : (
            <>
              {pageIndicator}
              {progressSlider}
              {zoomControl}
            </>
          )}
      </ReaderBottomBar>
      )}


      <div
        data-lp-reader-hint={touchLayout ? 'touch' : 'desktop'}
        className={cn(
          'pointer-events-none absolute inset-x-0 z-20 flex justify-center px-6',
          touchLayout ? 'lp-v17-reader-hint-touch' : readerMenu === 'hud' ? 'bottom-16' : 'bottom-14',
          'lp-reader-toolbar-fade transition-opacity',
          hintVisible ? 'opacity-100' : 'opacity-0'
        )}
        aria-hidden={!hintVisible}
      >
        <p className="rounded-pill border-2 border-ink-900 bg-surface px-3 py-1 text-caption font-semibold leading-none text-ink-700 shadow-hard-sm">
          {touchLayout
            ? semantics.horizontal
              ? t('reader.hint.touch')
              : t('reader.hint.touch-ttb')
            : open.format === 'pdf'
              ? t('reader.hint.ttb')
              : semantics.reversed
                ? t('reader.hint.rtl')
                : semantics.horizontal
                  ? t('reader.hint.ltr')
                  : t('reader.hint.ttb-short')}
        </p>
      </div>

      {/* 跨书连续的边界提示（REQ-05.5 / 05.8） */}
      <EdgeHintBar
        hint={continuous.edgeHint}
        onContinue={(direction) => continuous.continueWholeQueue(direction)}
      />

      {pageNoteOpen && open.kind === 'comic' ? (
        <PageNoteDialog
          bookId={book.id}
          pageIndex={pageIndex}
          pageLabel={String(pageIndex + 1)}
          existing={pageNotes.find((item) => item.pageIndex === pageIndex)}
          onClose={() => setPageNoteOpen(false)}
          onSaved={(saved) =>
            setPageNotes((previous) => [
              ...previous.filter((item) => item.id !== saved.id),
              saved
            ])
          }
        />
      ) : null}
    </div>
  )
}



