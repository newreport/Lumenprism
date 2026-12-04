import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { compareNames, natCompare, sortBooks } from '@reader/core'
import type {
  BookFormat,
  BookItem,
  DirectoryLayout,
  ShelfSortKey,
  ShelfViewMode,
  SortDirection
} from '@reader/core'
import type { AppLockStatus } from '../../shared/ipc'
import { buildDescendants, buildRootAncestors, buildTagPaths } from '@/lib/tagTree'
import {
  buildDirectoryStats,
  buildDrillableDirs,
  buildRootBucketStat,
  firstLevelEntries,
  isInBrowsingDir,
  lastSegmentOf,
  nextLevelKeyOf,
  topLevelDirOf,
  type DirectoryEntry
} from '@/lib/directoryStats'
import { toggleCollapse, toggleFull, type GroupViewState } from '@/lib/groupCollapse'
import { cn } from '@/lib/cn'
import { useNarrowViewport } from '@/lib/useViewport'
import { useThemeApplier } from '@/lib/useTheme'
import { applyLocale, t, useLocale } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { matchesFormatFilter, SHELF_FORMAT_FILTERS } from '@/store/slices/organization'
import { ShelfGrid } from '@/components/ShelfGrid'
import { ContinueReadingRow } from '@/components/ContinueReadingRow'
import { ShelfBreadcrumb, ShelfFolderCards } from '@/components/ShelfFolderCards'
import { SourceSidebar } from '@/components/SourceSidebar'
import { TitleBar } from '@/components/TitleBar'
import { Toolbar, type KindFilter } from '@/components/Toolbar'
import { EmptyState } from '@/components/EmptyState'
import { BookMenu } from '@/components/BookMenu'
import { BookInfoDialog } from '@/components/BookInfoDialog'
import { FileOpsDialog, type FileOpsMode } from '@/components/FileOpsDialog'
import { BatchFileOpsDialog, type BatchFileOpsMode } from '@/components/BatchFileOpsDialog'
import { ScanToast } from '@/components/ScanToast'
import { ToastHost } from '@/components/ToastHost'
import { DropImportZone } from '@/components/DropImportZone'
import { TagPanel } from '@/components/TagPanel'
import { CollectionPanel } from '@/components/CollectionPanel'
import { ReadingStatsDialog } from '@/components/ReadingStatsDialog'
import { LibraryHealthDialog } from '@/components/LibraryHealthDialog'
import { AnnotationsDialog } from '@/components/AnnotationsDialog'
import { GlobalSearchDialog } from '@/components/GlobalSearchDialog'
import { BulkTagDialog } from '@/components/BulkTagDialog'
import { LockScreen } from '@/components/LockScreen'

/*
 * 首帧只解析书架。设置页与阅读器各自 50~75KB（还带 framer-motion / PDF / 小说排版），
 * 改为按需加载后，启动时少解析一大块代码；真正打开时浏览器已缓存 chunk，切换不闪。
 */
const SettingsView = lazy(() =>
  import('@/SettingsView').then((module) => ({ default: module.SettingsView }))
)
const ReaderView = lazy(() =>
  import('@/reader/ReaderView').then((module) => ({ default: module.ReaderView }))
)

interface MenuState {
  book: BookItem
  x: number
  y: number
}

const KIND_LABELS: Record<KindFilter, string> = {
  get all() { return t('common.all') },
  get comic() { return t('common.comic') },
  get novel() { return t('common.novel') },
  get unsupported() { return t('shelf.kind.unsupported') }
}

/**
 * 统一排序：先按分组（视图模式决定分组键），组内按所选口径与方向。
 * 全部在客户端做——4200 本的排序远低于一帧预算，换来「任意排序口径下
 * 分组结构都成立」的简单模型。
 *
 * 比较器本体在 @reader/core（util/shelfSort）：它是纯函数，放内核才能被
 * verify 脚本直接断言 —— 排序方向反了这种事，肉眼几乎看不出来。
 */

const SKELETON_GRID: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(158px, 1fr))',
  gap: '20px'
}

/** 首帧骨架屏：避免 IPC 返回前的白屏。 */
function BootSkeleton(): JSX.Element {
  return (
    <div className="flex h-full min-h-0">
      <aside className="w-[232px] shrink-0 bg-surface/50 px-3 pt-6">
        <div className="mb-4 ml-1 h-2.5 w-16 animate-pulse rounded-full bg-paper-200" />
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            className="mb-1.5 h-11 animate-pulse rounded-lg bg-paper-200/70"
            style={{ animationDelay: `${index * 90}ms` }}
          />
        ))}
      </aside>
      <main className="min-w-0 flex-1 px-6 pt-6">
        <div className="h-6 w-40 animate-pulse rounded-full bg-paper-200" />
        <div className="mt-2.5 h-3 w-24 animate-pulse rounded-full bg-paper-200/70" />
        <div className="mt-5 h-9 w-full animate-pulse rounded-full bg-paper-200/70" />
        <div className="mt-6" style={SKELETON_GRID}>
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="rounded-xl2 border border-ink-900/[0.03] bg-surface p-2 shadow-card">
              <div className="aspect-[2/3] animate-pulse rounded-[14px] bg-paper-200/80" />
              <div className="px-0.5 pb-0.5 pt-2.5">
                <div className="h-3 w-4/5 animate-pulse rounded-full bg-paper-200" />
                <div className="mt-2 h-2 w-2/5 animate-pulse rounded-full bg-paper-200/70" />
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  )
}

function ShelfScreen(): JSX.Element {
  const sources = useAppStore((state) => state.sources)
  const books = useAppStore((state) => state.books)
  const currentSourceId = useAppStore((state) => state.currentSourceId)
  const booted = useAppStore((state) => state.booted)
  const loading = useAppStore((state) => state.loading)
  const scanning = useAppStore((state) => state.scanning)
  const setView = useAppStore((state) => state.setView)
  const mountLocal = useAppStore((state) => state.mountLocal)
  const scanSource = useAppStore((state) => state.scanSource)
  const openBook = useAppStore((state) => state.openBook)
  const markKind = useAppStore((state) => state.setKind)
  const markKinds = useAppStore((state) => state.setKinds)
  const pushToast = useAppStore((state) => state.pushToast)
  const tags = useAppStore((state) => state.tags)
  const collections = useAppStore((state) => state.collections)
  const shelfView = useAppStore((state) => state.shelfView)
  /** 窄屏：侧栏自动收成图标条，内边距也跟着收窄 */
  const narrow = useNarrowViewport()
  const setShelfView = useAppStore((state) => state.setShelfView)
  const sortKey = useAppStore((state) => state.sortKey)
  const setSortKey = useAppStore((state) => state.setSortKey)
  const sortDir = useAppStore((state) => state.sortDir)
  const setSortDir = useAppStore((state) => state.setSortDir)
  const panel = useAppStore((state) => state.panel)
  const setPanel = useAppStore((state) => state.setPanel)
  /** v6：目录视图内的呈现方式（落盘） */
  const directoryLayout = useAppStore((state) => state.directoryLayout)
  /** REQ-17：书架卡片大小（落盘键 `shelfCardScale`，百分比 50–200） */
  const shelfCardScale = useAppStore((state) => state.shelfCardScale)
  /** REQ-18：封面尺寸模式（落盘） */
  const coverSizeMode = useAppStore((state) => state.coverSizeMode)
  /** REQ-20：目录卡随机封面开关（落盘） */
  const folderCardCover = useAppStore((state) => state.folderCardCover)
  /** REQ-20：文件夹卡随机封面的重掷序号（只在内存里） */
  const coverRerollEpoch = useAppStore((state) => state.coverRerollEpoch)
  /** v6：单组折叠记忆（落盘，`${viewMode}::${groupKey}` → true） */
  const groupCollapse = useAppStore((state) => state.groupCollapse)
  /** 通用偏好写入口（浅合并 + IPC 落盘） */
  const updateSettings = useAppStore((state) => state.updateSettings)
  /**
   * 书架卡片大小（REQ-17）：内存立即生效，落盘在 store 里防抖 500ms。
   *
   * store 的 action 名保留 `setBookCardScale`（对外动作名，不是落盘键），
   * 这里按字段名取个别名，免得调用点出现「book / shelf」两套叫法。
   */
  const setShelfCardScale = useAppStore((state) => state.setBookCardScale)
  /** 跨书连续阅读上下文（序列 + 分组键），见下方 visibleBooks 之后 */
  const setReadingContext = useAppStore((state) => state.setReadingContext)
  /**
   * 标签筛选放在全局 store，不放局部 state：
   * 局部 state 切视图时不会重置，标签视图里选中的标签会跟着流进合集视图，
   * 把合集里的书筛掉一半 —— 这就是「标签和合集多次点击互相串」的根因。
   * store 里「设筛选」与「切视图时清筛选」是同一条路径，不会出现两个状态源。
   */
  const activeTag = useAppStore((state) => state.activeTag)
  const setActiveTag = useAppStore((state) => state.setActiveTag)

  /** 收藏 / 格式筛选：同样放全局 store（理由同 activeTag —— 只留一个状态源） */
  const onlyFavorites = useAppStore((state) => state.onlyFavorites)
  const showArchived = useAppStore((state) => state.showArchived)
  const setShowArchived = useAppStore((state) => state.setShowArchived)
  const setOnlyFavorites = useAppStore((state) => state.setOnlyFavorites)
  const formatFilter = useAppStore((state) => state.formatFilter)
  const setFormatFilter = useAppStore((state) => state.setFormatFilter)
  const setFavorites = useAppStore((state) => state.setFavorites)
  const setArchivedMany = useAppStore((state) => state.setArchivedMany)
  const reorderBooks = useAppStore((state) => state.reorderBooks)

  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<KindFilter>('all')
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [infoBook, setInfoBook] = useState<BookItem | null>(null)
  const [mounting, setMounting] = useState(false)
  const [fileOps, setFileOps] = useState<{ book: BookItem; mode: FileOpsMode } | null>(null)
  /** 全库标注页（T13） */
  const [annotationsOpen, setAnnotationsOpen] = useState(false)
  /** B9：全库全文检索弹窗 */
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false)
  /**
   * 当前浏览的目录（相对挂载根，`/` 分隔）。
   *
   * - `null`：第一层，只有目录卡片（PRD §5.1 A2）
   * - `''`：特殊的「根目录桶」—— 只含**直接放在根下**的书
   * - 其它：第二层，显示该目录子树里的书，按下一级子目录分组
   *
   * 放局部 state 而不是 store：它是「临时钻取位置」，不需要跨会话持久化，
   * 也不该被设置同步逻辑碰。但**必须随视图/挂载源重置**，否则切走再切回
   * 会停在上次钻进去的目录里 —— 用户会以为书架结构变了。
   */
  const [browsingDir, setBrowsingDir] = useState<string | null>(null)

  /**
   * 批量改判（多选）。
   *
   * 只存渲染层：选中是一时意图，不该跨重启/跨源保留。
   * 进入选择模式后，点卡片不再打开书，只切换选中。
   */
  const [selectMode, setSelectMode] = useState(false)
  /** B9：批量打标签弹窗 */
  const [bulkTagOpen, setBulkTagOpen] = useState(false)
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set<string>())
  /** 批量文件操作弹窗：删除 / 移动。null = 关闭。 */
  const [batchOps, setBatchOps] = useState<BatchFileOpsMode | null>(null)
  const selectedBooks = useMemo(
    () => books.filter((book) => selectedIds.has(book.id)),
    [books, selectedIds]
  )

  /**
   * ⊞「强制全开」集合（**只存内存，不落盘**）。
   *
   * PRD §5.2 B4 只列了持久化键 `groupCollapse`，
   * 不带它 —— 「我临时把这组全铺开」是一次性意图，重启后没有理由还记得。
   *
   * 必须单独一层，不能并进 `groupCollapse`：后者是"折叠记忆"（只该有 true），
   * 前者是"临时推翻默认形态"。混在一起后「切换展开方式」会顺带清掉折叠记忆，
   * PRD B3 交互表最后一行（切展开方式不影响被 ⊞ 强制全开的组）就永远失效。
   */
  const [groupFull, setGroupFull] = useState<ReadonlySet<string>>(() => new Set<string>())

  const deferredQuery = useDeferredValue(query)
  const sourceLabel = sources.find((source) => source.id === currentSourceId)?.label ?? null

  /*
   * 设置页是独立 chunk（~270KB）。以前第一次点设置要现场下载/解析，
   * 大书库上就会看到「点一下先卡半拍」。首屏画完后尽早预热 chunk：
   * 用 requestIdleCallback 但不给它 5 秒的宽限 —— 用户通常启动后一两秒内
   * 就会点设置，那时再加载已经来不及了。
   */
  useEffect(() => {
    const warm = (): void => {
      void import('@/SettingsView').catch(() => undefined)
    }
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(warm, { timeout: 1200 })
      return () => window.cancelIdleCallback(handle)
    }
    const timer = window.setTimeout(warm, 1500)
    return () => window.clearTimeout(timer)
  }, [])

  // 换源 / 换目录 / 换视图就退出选择模式：跨上下文保留选中会误改到别的书
  useEffect(() => {
    setSelectMode(false)
    setSelectedIds(new Set<string>())
    setBatchOps(null)
  }, [currentSourceId, browsingDir, shelfView])

  const sourceBooks = useMemo(
    () => books.filter((book) => (currentSourceId ? book.sourceId === currentSourceId : true)),
    [books, currentSourceId]
  )

  /**
   * B9：当前书架范围内的书。归档是「收起来」不是「删掉」：
   * 主书架不显示，切到归档视图时只显示归档的那批。
   */
  const libraryBooks = useMemo(
    () => sourceBooks.filter((book) => (showArchived ? book.archived === true : book.archived !== true)),
    [showArchived, sourceBooks]
  )

  const archivedCount = useMemo(
    () => sourceBooks.filter((book) => book.archived === true).length,
    [sourceBooks]
  )

  /**
   * 目录统计：按目录聚合书的数量与总字节。
   *
   * 🔴 **依赖数组只能是 `[sourceBooks]`。**
   * 口径固定为「该目录在当前源下的全部书」——**不受类型/标签/关键词筛选影响**
   * （PRD REQ-03.4 / REQ-03.5）。多写 activeTag / kind / query 会让筛选一变就重算，
   * 「筛选后卡片上的数字仍显示目录真实规模」这条就退化成「数字跟着筛选跳」。
   *
   * 键是完整相对路径，值是**含整棵子树**的统计（详见 lib/directoryStats.ts 的说明）。
   */
  const directoryStats = useMemo(() => buildDirectoryStats(libraryBooks), [libraryBooks])

  /** 根目录直接放着的书（单独一张卡，不能因为「只看目录」就丢掉它们） */
  const rootBucketStat = useMemo(() => buildRootBucketStat(libraryBooks), [libraryBooks])

  /**
   * 目录卡排序：与书架「标题」排序**同一条规则**（`packages/core/src/util/shelfSort.ts`）
   * —— 中文拼音序 + 数字按值比较（`1 卷` 排在 `10 卷` 前面，
   * 且 `第一卷` / `第1卷` 这类写法折叠后等价）。
   * 不另起一套比较器：目录卡换一套顺序，用户会觉得"目录和书是两套系统"。
   */
  const compareFolderNames = useCallback(
    (left: string, right: string): number => compareNames(left, right) || natCompare(left, right),
    []
  )

  /** 第一层的目录卡（直接子目录 + 根目录桶，按名称自然序） */
  const folderCards = useMemo<DirectoryEntry[]>(
    () => firstLevelEntries(directoryStats, rootBucketStat, compareFolderNames),
    [compareFolderNames, directoryStats, rootBucketStat]
  )

  /**
   * 目录卡上的随机封面的候选池（REQ-20）：顶层目录 → 该目录下的书。
   *
   * 键用 `topLevelDirOf`（**唯一实现点**），与 `groupKeyOf` / `directoryStats`
   * 同源 —— 不同源的话会挑到别的目录里的书，卡上的封面就和目录名对不上了。
   *
   * 只聚合**当前源**的书（`sourceBooks`）：跨源的目录卡本来就是分开的。
   */
  const folderCoverBooks = useMemo(() => {
    const map = new Map<string, BookItem[]>()
    for (const book of libraryBooks) {
      const key = topLevelDirOf(book.groupPath)
      const list = map.get(key)
      if (list === undefined) map.set(key, [book])
      else list.push(book)
    }
    return map
  }, [libraryBooks])

  /** 取某个目录下的书（给目录卡挑随机封面用） */
  const coverCandidatesOf = useCallback(
    (dir: string): BookItem[] => folderCoverBooks.get(dir) ?? [],
    [folderCoverBooks]
  )

  /**
   * 当前浏览层能看到哪些书。
   * 第一层不按目录收窄（此时渲染的是目录卡，不走书卡）；第二层取该目录子树。
   */
  const browsedBooks = useMemo(() => {
    if (browsingDir === null) return libraryBooks
    return libraryBooks.filter((book) => isInBrowsingDir(book.groupPath, browsingDir))
  }, [browsingDir, libraryBooks])

  /**
   * 目录视图第二层的组标题统计。
   *
   * 直接放在当前目录下的书归成「当前目录自己」那一组，而 `directoryStats`
   * 里当前目录的数字是**含子树**的 —— 用它当这一组的 N 本会明显偏大
   * （点进去只看到 3 本，标题却写 128 本）。所以这里把当前目录这一项
   * 换成「直接子项」的口径，其余下一级目录继续用递归统计。
   *
   * ⚠️ **全项目唯一一处「同名不同义」的 key**，不要把它"统一"掉：
   * 同一个返回的 map 里，`漫画` 这个键在第一层（`directoryStats`，目录卡用的）
   * 是「含整棵子树的 4 本」，在第二层（这里）被换成「直接放在 `漫画/` 下、
   * 不再往下分的 2 本」。
   *
   * 为什么必须这样：组标题要回答"这一组铺出来几本"，点进去看到几本就该写几本；
   * 目录卡要回答"这个目录一共多大"，点进去之后各子目录的数字加起来必须等于它。
   * 两个问题、两个口径，用一个必然错一个。改这里请同时跑
   * `.tmp/verify-m2.ts` 的键一致性不变量（每一层 × 每一本 的 groupKey 都必须
   * 在 map 里查得到，否则组标题会静默变 0 本）。
   */
  const statsByGroupKey = useMemo(() => {
    if (browsingDir === null) return undefined
    // 根目录桶：整层就是一个组，统计就用桶自己的（只含直接放着的书）
    if (browsingDir === '') return new Map<string, { count: number; bytes: number }>([['', rootBucketStat]])
    let directCount = 0
    let directBytes = 0
    for (const book of browsedBooks) {
      if (book.groupPath !== browsingDir) continue
      directCount += 1
      directBytes += Number.isFinite(book.sizeBytes) ? book.sizeBytes : 0
    }
    const patched = new Map(directoryStats)
    patched.set(browsingDir, { count: directCount, bytes: directBytes })
    return patched
  }, [browsingDir, browsedBooks, directoryStats, rootBucketStat])

  /**
   * 折叠状态打包。
   *
   * `viewMode` 参与记忆键命名：同一个 `groupKey` 在目录视图和标签视图里是两件
   * 不同的事，各记各的，切视图不该把折叠态带过去。
   *
   * REQ-17 之后不再有「全局默认形态」这一层（那个设置键已下线），
   * 没有单组记忆的组一律**默认展开**。
   */
  const groupState = useMemo<GroupViewState>(
    () => ({ groupCollapse, groupFull, viewMode: shelfView }),
    [groupCollapse, groupFull, shelfView]
  )

  /**
   * 点组标题：折叠 / 展开。
   *
   * 折叠记忆落盘，⊞ 集合只留内存 —— 两者由纯函数一次算出，
   * 不会出现"记忆说折叠、⊞ 说全开"的自相矛盾状态（那状态下按钮点了没反应）。
   */
  const handleToggleCollapse = useCallback(
    (groupKey: string) => {
      const next = toggleCollapse(groupState, groupKey)
      setGroupFull(next.groupFull)
      updateSettings({ groupCollapse: next.groupCollapse })
    },
    [groupState, updateSettings]
  )

  /** 点 ⊞ / ⊟：只改内存里的强制全开集合，不落盘、也不等于折叠 */
  const handleToggleFull = useCallback(
    (groupKey: string) => {
      setGroupFull(toggleFull(groupState, groupKey))
    },
    [groupState]
  )

  const handleDirectoryLayoutChange = useCallback(
    (value: DirectoryLayout) => {
      updateSettings({ directoryLayout: value })
    },
    [updateSettings]
  )

  /**
   * 换源 / 换视图时清空 ⊞ 的「强制全开」集合。两条理由都是硬的：
   *
   *  1. **换源**：`groupFull` 的键是相对路径（`漫画`、`colA`），换源后同一个键
   *     指向完全不同的目录 / 合集，留着必然误开一组；
   *  2. **换视图**：`groupFull` 的键**不带** `viewMode`（落盘的 `groupCollapse`
   *     才带 `${viewMode}::` 前缀）。不清的话，合集视图里 ⊞ 开的 `colA`，
   *     切到标签视图后若有同名组会被莫名全开。
   *
   * `groupCollapse` 不在这里清 —— 那是落盘的折叠记忆，D5-3 要求它跨视图存活。
   */
  useEffect(() => {
    setGroupFull(new Set<string>())
  }, [currentSourceId, shelfView])

  /**
   * 可以继续往下钻的分组（REQ-02.4 第 3 级）。
   *
   * 排除**当前所在目录自己**那一组：它代表"直接放在当前目录下的书"，
   * 点 `›` 等于原地重进，用户会以为按钮坏了。
   * 根目录桶（`browsingDir === ''`）没有下级目录，也不给。
   */
  const drillableKeys = useMemo(() => {
    if (shelfView !== 'directory' || browsingDir === null || browsingDir === '') return undefined
    const dirs = buildDrillableDirs(directoryStats)
    dirs.delete(browsingDir)
    return dirs
  }, [browsingDir, directoryStats, shelfView])

  /** 点 `›`：分组键就是完整相对路径，直接当钻取目标，不用另算 */
  const handleDrill = useCallback((groupKey: string) => {
    setBrowsingDir(groupKey)
  }, [])

  // 切视图 = 换一套分组结构：目录钻取位置作废，切回目录视图必须回到第一层
  useEffect(() => {
    if (shelfView !== 'directory') setBrowsingDir(null)
  }, [shelfView])

  // 换挂载源：旧源的相对路径在新源里没有意义
  useEffect(() => {
    setBrowsingDir(null)
  }, [currentSourceId])

  // 重新扫描后当前目录可能已经不存在（目录被删/改名）：退回第一层，不要留在空页面
  useEffect(() => {
    if (browsingDir === null || browsingDir === '') return
    if (!directoryStats.has(browsingDir)) setBrowsingDir(null)
  }, [browsingDir, directoryStats])

  const kindCounts = useMemo(() => {
    const counts: Record<KindFilter, number> = {
      all: libraryBooks.length,
      comic: 0,
      novel: 0,
      unsupported: 0
    }
    for (const book of libraryBooks) {
      if (book.kind === 'comic') counts.comic += 1
      else if (book.kind === 'novel') counts.novel += 1
      else counts.unsupported += 1
    }
    return counts
  }, [libraryBooks])

  /** 标签 id → 完整路径（`父 / 子`），分组标题与筛选都用它 */
  const tagPaths = useMemo(() => buildTagPaths(tags), [tags])

  /** 标签 id → 顶级祖先 id。按标签分组时按根分类落组，层级语义才对。 */
  const tagRoots = useMemo(() => buildRootAncestors(tags), [tags])

  /** 标签 id → 自身及全部后代 id。选中父标签时应连带命中子标签的书。 */
  const tagDescendants = useMemo(() => buildDescendants(tags), [tags])

  /**
   * 当前源出现过的标签（跳过未识别条目），按数量降序展示。
   *
   * 两种来源并存：
   *  - 多级标签树里的节点（id 形如 `tag:<id>`），显示完整路径；
   *  - 早期版本留下的扁平字符串标签（id 形如 `flat:<name>`）。
   */
  const tagChips = useMemo(() => {
    const counts = new Map<string, number>()
    const display = new Map<string, string>()
    for (const book of libraryBooks) {
      if (book.kind === 'unsupported') continue
      for (const id of book.tagIds) {
        const key = `tag:${id}`
        counts.set(key, (counts.get(key) ?? 0) + 1)
        if (!display.has(key)) display.set(key, tagPaths.get(id) ?? id)
      }
      for (const name of book.tags) {
        const key = `flat:${name}`
        counts.set(key, (counts.get(key) ?? 0) + 1)
        if (!display.has(key)) display.set(key, name)
      }
    }
    return [...counts.entries()]
      .map(([id, count]) => ({ id, name: display.get(id) ?? id, count }))
      .sort(
        (a, b) => b.count - a.count || compareNames(a.name, b.name)
      )
  }, [libraryBooks, tagPaths])

  /**
   * 标签筛选：选中多级标签时连带命中它的所有后代标签。
   * 扁平标签走老路径（按名字精确匹配）。
   */
  const matchesTag = useCallback(
    (book: BookItem, chipId: string): boolean => {
      if (chipId.startsWith('flat:')) return book.tags.includes(chipId.slice(5))
      const descendants = tagDescendants.get(chipId.slice(4))
      if (descendants === undefined) return false
      return book.tagIds.some((id) => descendants.has(id))
    },
    [tagDescendants]
  )

  // 筛选切换 / 重新扫描后，选中的标签可能已不存在：自动清掉
  useEffect(() => {
    if (activeTag !== null && !tagChips.some((tag) => tag.id === activeTag)) setActiveTag(null)
  }, [activeTag, tagChips])

  /**
   * 分组键：视图模式决定。
   *  - flat：恒为同一组（不显示组标题）
   *  - directory：第一层按「原始目录的第一段」；钻进某目录后按「相对当前目录的下一级」
   *  - tags：书挂的第一个标签（按标签路径），没标签的进「未分类」
   *  - collections：书所属的第一个合集，没进合集的进「未归入合集」
   */
  const groupKeyOf = useCallback(
    (book: BookItem): string => {
      switch (shelfView) {
        case 'directory': {
          if (browsingDir === null || browsingDir === '') {
            // 第一层（以及根目录桶，那里只有 groupPath === '' 的书）。
            // 必须与 directoryStats 的键同源：都走 topLevelDirOf。
            return topLevelDirOf(book.groupPath)
          }
          // 第二层：分组键是「下一级目录」的完整路径；直接放在当前目录下的书
          // 归入当前目录自己那组（组标题就是当前目录名）。
          return nextLevelKeyOf(book.groupPath, browsingDir)
        }
        case 'tags': {
          if (book.tagIds.length === 0) return ''
          // 按**顶级祖先**分组：多级标签下挂到子标签的书，落在根分类那一组，
          // 分组标题才与层级语义一致（取名字最短只会让分组变成噪音）。
          // 命中多个根分类时取路径最前的一个，保证同一本书稳定落在一组里。
          let bestRoot = ''
          let bestPath = ''
          for (const id of book.tagIds) {
            const root = tagRoots.get(id) ?? id
            const path = tagPaths.get(root) ?? root
            if (bestRoot === '' || path.localeCompare(bestPath, 'zh-Hans-CN') < 0) {
              bestRoot = root
              bestPath = path
            }
          }
          return bestRoot
        }
        case 'collections': {
          for (const collection of collections) {
            if (collection.bookIds.includes(book.id)) return collection.id
          }
          return ''
        }
        case 'flat':
        default:
          return ''
      }
    },
    [collections, shelfView, tagPaths, tagRoots, browsingDir]
  )

  /** 卡片上的标签角标 */
  const tagNamesOf = useCallback(
    (book: BookItem): string[] => {
      if (book.tagIds.length > 0) {
        return book.tagIds.map((id) => tagPaths.get(id) ?? id)
      }
      return book.tags
    },
    [tagPaths]
  )

  /** 标题「共 N 本」只统计真正能读的书 */
  const readableCount = kindCounts.comic + kindCounts.novel

  const visibleBooks = useMemo(() => {
    const keyword = deferredQuery.trim().toLowerCase()
    // 目录钻取后再筛：browsedBooks 已经按当前层收窄过，筛选口径不变
    let scoped =
      kind === 'all' ? browsedBooks : browsedBooks.filter((book) => book.kind === kind)
    // 收藏 / 格式与类型、标签、关键词全部正交：可以「只看收藏的 PDF 漫画」
    if (onlyFavorites) scoped = scoped.filter((book) => book.favorite === true)
    if (formatFilter !== null) {
      scoped = scoped.filter((book) => matchesFormatFilter(book, formatFilter))
    }
    const byTag =
      activeTag === null ? scoped : scoped.filter((book) => matchesTag(book, activeTag))
    const filtered = keyword
      ? byTag.filter(
          (book) =>
            book.title.toLowerCase().includes(keyword) ||
            (book.author !== null && book.author.toLowerCase().includes(keyword)) ||
            (book.series !== null && book.series.toLowerCase().includes(keyword))
        )
      : byTag.slice()
    return sortBooks(filtered, sortKey, sortDir, groupKeyOf)
  }, [
    activeTag,
    browsedBooks,
    deferredQuery,
    formatFilter,
    groupKeyOf,
    kind,
    matchesTag,
    onlyFavorites,
    sortDir,
    sortKey
  ])

  /**
   * B9：拖拽排序。只在「手动排序」下出现拖拽手柄。
   *
   * 先把**全库**按当前 manualOrder 排成一条基准序列（不能只拿 visibleBooks：
   * 筛选/归档隐藏掉的书不在里面，只给子集写 0..n-1 会和它们撞号），
   * 再把拖动项摘出来插到目标项前面，整串 id 交给主进程重写序号。
   */
  const handleShelfReorder = useCallback(
    (draggedId: string, targetId: string): void => {
      const ids = sortBooks(books, 'manual', 'asc', () => '').map((book) => book.id)
      const from = ids.indexOf(draggedId)
      const to = ids.indexOf(targetId)
      if (from < 0 || to < 0 || from === to) return
      const next = [...ids]
      next.splice(from, 1)
      next.splice(to, 0, draggedId)
      void reorderBooks(next)
    },
    [books, reorderBooks]
  )

  /**
   * 胶囊计数（收藏数、各格式数）：口径是「当前源的全部书」，
   * **不受其它筛选影响** —— 胶囊回答的是「库里有多少」，不是「筛完剩多少」。
   */
  const favoriteCount = useMemo(
    () => libraryBooks.filter((book) => book.favorite === true).length,
    [libraryBooks]
  )

  const formatCounts = useMemo(() => {
    const counts: Partial<Record<BookFormat, number>> = {}
    for (const book of libraryBooks) {
      const key = book.format === 'azw3' ? 'mobi' : book.format
      counts[key] = (counts[key] ?? 0) + 1
    }
    return counts
  }, [libraryBooks])

  /**
   * 首页「继续阅读」条：只取读过、且不在搜索/筛选中的书。
   *
   * 排序按最后阅读时间倒序 —— 与 HomuraReader 的「继续阅读」一致，
   * 不是按书名。最多 8 本，避免把首页变成第二个书架。
   */
  const continueBooks = useMemo(() => {
    return visibleBooks
      .filter((book) => {
        const progress = book.progress
        return (
          progress !== undefined &&
          progress !== null &&
          (progress.permille > 0 || (progress.pageIndex ?? 0) > 0)
        )
      })
      .sort((left, right) => (right.progress?.updatedAt ?? 0) - (left.progress?.updatedAt ?? 0))
      .slice(0, 8)
  }, [visibleBooks])

  /**
   * 目录视图的分组标题：优先用书里的 `series`（可由「目录名正则识别」解析成
   * 干净的合集名），没有才退回原始路径的最后一段。
   *
   * 这一步只影响**显示**，分组键仍是 groupPath —— 改名不会把书拆到别的组，
   * 也不会让折叠记忆失效。
   */
  const directorySeriesLabels = useMemo(() => {
    const map = new Map<string, string>()
    if (shelfView !== 'directory') return map
    for (const book of visibleBooks) {
      const key = groupKeyOf(book)
      // 只有「目录名正则真的解析过」的 series 才能当分组标题。
      // 普通书 series 的默认值就是父目录名，拿它覆盖会盖掉下一级目录名。
      if (book.folderNameParsed !== true) continue
      const label = book.series
      if (label !== null && label !== undefined && label !== '' && !map.has(key)) {
        map.set(key, label)
      }
    }
    return map
  }, [shelfView, visibleBooks, groupKeyOf])

  /** 分组键 → 展示标题 */
  const labelOf = useCallback(
    (key: string): string => {
      switch (shelfView) {
        case 'directory':
          // 第二层的键是完整路径（`漫画/单行本`），标题只取最后一段 ——
          // 否则组标题会变成一条又长又重复的路径。
          if (key === '') return browsingDir === '' ? t('common.root') : t('shelf.group.ungrouped')
          return directorySeriesLabels.get(key) ?? lastSegmentOf(key)
        case 'tags':
          return key === '' ? t('shelf.group.uncategorized') : (tagPaths.get(key) ?? key)
        case 'collections': {
          if (key === '') return t('shelf.group.no-collection')
          return collections.find((collection) => collection.id === key)?.name ?? t('common.collection')
        }
        case 'flat':
        default:
          return t('common.all')
      }
    },
    [browsingDir, collections, directorySeriesLabels, shelfView, tagPaths]
  )

  /**
   * 跨书连续阅读的上下文（REQ-05.1 / 05.11）。
   *
   * **队列 = `visibleBooks`**：也就是「当前视图 + 当前筛选 + 当前排序」的输出。
   * 所以用户切排序口径 / 方向 / 视图，连续阅读顺序**自动跟随**，无需额外配置。
   *
   * 为什么放在 effect 里而不是渲染中直接写 store：渲染期写外部状态是副作用，
   * React 18 的 StrictMode 会跑两次渲染 —— 这里虽然幂等，但不该依赖那种巧合。
   */
  useEffect(() => {
    setReadingContext(visibleBooks, groupKeyOf)
  }, [groupKeyOf, setReadingContext, visibleBooks])

  /** 当前层里符合类型筛选的书数（工具栏「显示 X / Y」的 Y） */
  const browsedKindCount = useMemo(
    () =>
      kind === 'all' ? browsedBooks.length : browsedBooks.filter((book) => book.kind === kind).length,
    [browsedBooks, kind]
  )

  const scopeCount =
    kind === 'all' ? browsedBooks.length : activeTag === null ? browsedKindCount : visibleBooks.length

  const pendingCount = libraryBooks.filter(
    (book) => book.needsConfirm && book.kind !== 'unsupported'
  ).length

  const handleMount = useCallback(() => {
    setMounting(true)
    void mountLocal().finally(() => setMounting(false))
  }, [mountLocal])

  const handleMenu = useCallback((book: BookItem, x: number, y: number) => {
    setMenu({ book, x, y })
  }, [])

  const handleOpen = useCallback(
    (book: BookItem) => {
      if (book.kind === 'unsupported') {
        const reason = book.evidence[0] ?? t('book.unreadable-hint')
        pushToast(reason, 'info', [
          { label: t('book.menu.mark-comic'), onSelect: () => void markKind(book.id, 'comic') },
          { label: t('book.menu.mark-novel'), onSelect: () => void markKind(book.id, 'novel') }
        ])
        return
      }
      void openBook(book)
    },
    [markKind, openBook, pushToast]
  )

  /** 体检弹窗里点书名：按 id 取回完整书目再走正常打开流程，避免把精简的健康数据塞给阅读器 */
  const openBookFromHealth = useCallback(
    (bookId: string) => {
      void window.reader.library
        .get(bookId)
        .then((book) => {
          if (book === null) {
            pushToast(t('health.book-missing'), 'error')
            return
          }
          void openBook(book)
        })
        .catch((reason: unknown) => {
          pushToast(reason instanceof Error ? reason.message : String(reason), 'error')
        })
    },
    [openBook, pushToast],
  )

  /** 标注页里点「打开书」：与体检弹窗同一套按 id 取书再打开的流程 */
  const openBookFromAnnotations = useCallback(
    (bookId: string) => {
      void window.reader.library
        .get(bookId)
        .then((book) => {
          if (book === null) {
            pushToast(t('annotations.book-missing'), 'error')
            return
          }
          setAnnotationsOpen(false)
          void openBook(book)
        })
        .catch((reason: unknown) => {
          pushToast(reason instanceof Error ? reason.message : String(reason), 'error')
        })
    },
    [openBook, pushToast]
  )

  const handleRescan = useCallback(() => {    if (currentSourceId) void scanSource(currentSourceId)
  }, [currentSourceId, scanSource])

  /** 选择模式下点卡片只切换选中，不打开阅读器 */
  const handleShelfOpen = useCallback(
    (book: BookItem) => {
      if (!selectMode) {
        handleOpen(book)
        return
      }
      setSelectedIds((previous) => {
        const next = new Set(previous)
        if (next.has(book.id)) next.delete(book.id)
        else next.add(book.id)
        return next
      })
    },
    [handleOpen, selectMode]
  )

  const toggleSelectMode = useCallback(() => {
    setSelectMode((previous) => {
      if (previous) {
        setSelectedIds(new Set<string>())
        setBatchOps(null)
      }
      return !previous
    })
  }, [])

  /** 批量改判：一次 IPC 写全部选中书，成功后退出选择模式 */
  const applyKindToSelection = useCallback(
    async (kind: 'comic' | 'novel') => {
      if (selectedIds.size === 0) {
        pushToast(t('shelf.bulk.select-first-classify'), 'info')
        return
      }
      await markKinds([...selectedIds], kind)
      setSelectMode(false)
      setSelectedIds(new Set<string>())
    },
    [markKinds, pushToast, selectedIds]
  )

  /** 打开批量删除 / 移动弹窗；没选中书时不让进空操作。 */
  const openBatchOps = useCallback(
    (mode: BatchFileOpsMode) => {
      if (selectedBooks.length === 0) {
        pushToast(t('shelf.bulk.select-first-action'), 'info')
        return
      }
      setBatchOps(mode)
    },
    [pushToast, selectedBooks.length]
  )

  /** 当前层统计（面包屑右侧的「N 本 · X GB」）。根目录桶只算直接放着的书。 */
  const browsingStat =
    browsingDir === null
      ? null
      : browsingDir === ''
        ? rootBucketStat
        : (directoryStats.get(browsingDir) ?? { count: 0, bytes: 0 })

  /**
   * 第一层目录卡什么时候接管书架。
   *
   * 条件是「真的存在子目录」：如果全部书都直接挂在根下，只给一张孤零零的
   * 「根目录」卡、还要求用户点一次才看到书，是纯多余的步骤（PRD 的两层导航
   * 是为了解决「目录和书混在一起」，没有目录就没有这个问题）。
   * 加载中交给 ShelfGrid 出骨架屏，避免「先空后满」的闪跳。
   *
   * 收藏 / 格式筛选生效时也让位给书卡：这两类筛选是跨目录的，
   * 目录卡上又没有「这个目录里有几本收藏」的信息 —— 筛选开着却只看到目录卡，
   * 用户会以为筛选没生效。
   */
  const hasSubdirectories = folderCards.some((entry) => entry.path !== '')
  /**
   * 目录卡只在「真的在看目录」时出现。
   *
   * 搜索 / 标签筛选是**跨目录**的：命中结果可能就在某个子目录里，
   * 如果还盖着一层目录卡，用户只会看到一排文件夹、看不到任何一本书，
   * 明明标题写着「1 / 10 本」却像搜索失灵。筛选一开就让位给书卡。
   *
   * 类型（漫画 / 小说）筛选不隐藏目录卡：它只是缩小每层目录里的书，
   * 目录结构和统计仍然有效，用户还要靠目录卡继续往下钻。
   */
  const showFolderLayer =
    shelfView === 'directory' &&
    browsingDir === null &&
    hasSubdirectories &&
    !loading &&
    deferredQuery.trim() === '' &&
    activeTag === null &&
    !onlyFavorites &&
    formatFilter === null

  if (!booted) {
    return <BootSkeleton />
  }

  return (
    <div className="flex h-full min-h-0">
      <SourceSidebar />

      <main className="flex min-w-0 flex-1 flex-col">
        {sources.length === 0 ? (
          <div className="min-h-0 flex-1">
            <EmptyState onMount={handleMount} mounting={mounting} />
          </div>
        ) : (
          <>
            <div className={cn('shrink-0 pt-5', narrow ? 'px-3' : 'px-6')}>
              <div className="flex items-end justify-between gap-4">
                <div className="min-w-0">
                  <h1 className="truncate text-[22px] font-bold leading-tight tracking-tight text-ink-700">
                    {sourceLabel ?? t('shelf.title')}
                  </h1>
                  <p className="mt-1 text-[12px] text-ink-400">
                    {t('shelf.header.total', { count: readableCount })}{pendingCount > 0 ? (
                      <span className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-amber-soft px-2 py-[2px] text-[10.5px] font-medium text-amber-DEFAULT">
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-DEFAULT" />
                        {t('shelf.header.pending', { count: pendingCount })}</span>
                    ) : null}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2 pb-0.5">
                  <button
                    type="button"
                    data-testid="bulk-toggle"
                    onClick={toggleSelectMode}
                    className={cn(
                      'flex h-8 items-center rounded-full px-3 text-[12px] transition-colors',
                      selectMode
                        ? 'bg-accent text-accent-contrast hover:opacity-90'
                        : 'border border-ink-900/[0.06] bg-surface text-ink-500 hover:bg-paper-100 hover:text-ink-900'
                    )}
                  >
                    {selectMode ? t('shelf.bulk.exit') : t('shelf.bulk.title')}
                  </button>
                </div>
              </div>

              {selectMode ? (
                <div
                  data-testid="bulk-bar"
                  className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-accent/25 bg-accent-soft/40 px-3 py-2"
                >
                  <span className="text-[12px] font-medium tabular-nums text-ink-700">
                    {t('collections.selected-count', { count: selectedIds.size })}</span>
                  <button
                    type="button"
                    data-testid="bulk-select-all"
                    onClick={() =>
                      setSelectedIds(new Set(visibleBooks.map((book) => book.id)))
                    }
                    className="rounded-full bg-surface px-2.5 py-1 text-[11.5px] text-ink-500 transition-colors hover:text-ink-900"
                  >
                    {t('shelf.bulk.select-all', { count: visibleBooks.length })}</button>
                  <button
                    type="button"
                    data-testid="bulk-kind-comic"
                    onClick={() => void applyKindToSelection('comic')}
                    className="rounded-full bg-surface px-2.5 py-1 text-[11.5px] font-medium text-accent transition-colors hover:bg-paper-100"
                  >
                    {t('shelf.bulk.set-comic')}</button>
                  <button
                    type="button"
                    data-testid="bulk-kind-novel"
                    onClick={() => void applyKindToSelection('novel')}
                    className="rounded-full bg-surface px-2.5 py-1 text-[11.5px] font-medium text-accent transition-colors hover:bg-paper-100"
                  >
                    {t('shelf.bulk.set-novel')}</button>
                  <button
                    type="button"
                    data-testid="bulk-favorite"
                    onClick={() => {
                      void setFavorites([...selectedIds], true)
                      setSelectMode(false)
                      setSelectedIds(new Set<string>())
                    }}
                    className="rounded-full bg-surface px-2.5 py-1 text-[11.5px] font-medium text-accent transition-colors hover:bg-paper-100"
                  >
                    {t('book.favorite')}</button>
                  <button
                    type="button"
                    data-testid="bulk-unfavorite"
                    onClick={() => {
                      void setFavorites([...selectedIds], false)
                      setSelectMode(false)
                      setSelectedIds(new Set<string>())
                    }}
                    className="rounded-full bg-surface px-2.5 py-1 text-[11.5px] font-medium text-accent transition-colors hover:bg-paper-100"
                  >
                    {t('book.unfavorite')}</button>
                  <button
                    type="button"
                    data-testid="bulk-archive"
                    onClick={() => {
                      void setArchivedMany([...selectedIds], !showArchived)
                      setSelectMode(false)
                      setSelectedIds(new Set<string>())
                    }}
                    className="rounded-full bg-surface px-2.5 py-1 text-[11.5px] font-medium text-ink-700 transition-colors hover:bg-paper-100"
                  >
                    {showArchived ? t('book.unarchive') : t('book.archive')}</button>
                  <button
                    type="button"
                    data-testid="bulk-tag"
                    onClick={() => setBulkTagOpen(true)}
                    className="rounded-full bg-surface px-2.5 py-1 text-[11.5px] font-medium text-ink-700 transition-colors hover:bg-paper-100"
                  >
                    {t('shelf.bulk.tag')}</button>
                  <button
                    type="button"
                    data-testid="bulk-move"
                    onClick={() => openBatchOps('move')}
                    className="rounded-full bg-surface px-2.5 py-1 text-[11.5px] font-medium text-ink-700 transition-colors hover:bg-paper-100"
                  >
                    {t('shelf.bulk.move')}</button>
                  <button
                    type="button"
                    data-testid="bulk-delete"
                    onClick={() => openBatchOps('delete')}
                    className="rounded-full bg-surface px-2.5 py-1 text-[11.5px] font-medium text-rose-deep transition-colors hover:bg-rose-soft"
                  >
                    {t('shelf.bulk.delete')}</button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set<string>())}
                    className="ml-auto rounded-full px-2.5 py-1 text-[11.5px] text-ink-400 transition-colors hover:text-ink-700"
                  >
                    {t('shelf.bulk.clear')}</button>
                  <span className="text-[10.5px] text-ink-300">{t('shelf.bulk.hint')}</span>
                </div>
              ) : null}

              {bulkTagOpen ? (
                <BulkTagDialog
                  bookIds={[...selectedIds]}
                  onClose={() => setBulkTagOpen(false)}
                />
              ) : null}

              <div className="mt-3.5">
                <Toolbar
                  query={query}
                  onQueryChange={setQuery}
                  sort={sortKey}
                  onSortChange={setSortKey}
                  sortDir={sortDir}
                  onSortDirChange={setSortDir}
                  viewMode={shelfView}
                  onViewModeChange={setShelfView}
                  kind={kind}
                  onKindChange={setKind}
                  kindCounts={kindCounts}
                  tags={tagChips}
                  showTagFilters={shelfView !== 'collections'}
                  activeTag={activeTag}
                  onTagChange={setActiveTag}
                  onlyFavorites={onlyFavorites}
                  onOnlyFavoritesChange={setOnlyFavorites}
                  favoriteCount={favoriteCount}
                  formatFilter={formatFilter}
                  onFormatFilterChange={setFormatFilter}
                  formatCounts={formatCounts}
                  onRescan={handleRescan}
                  scanning={scanning}
                  total={scopeCount}
                  shown={visibleBooks.length}
                  directoryLayout={directoryLayout}
                  onDirectoryLayoutChange={handleDirectoryLayoutChange}
                  showLayoutToggle
                  shelfCardScale={shelfCardScale}
                  onShelfCardScaleChange={setShelfCardScale}
                  onOpenStats={() => setView('stats')}
                  onOpenHealth={() => setView('health')}
                  onOpenAnnotations={() => setAnnotationsOpen(true)}
                  onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
                  showArchived={showArchived}
                  onShowArchivedChange={(enabled) => {
                    setShowArchived(enabled)
                    setBrowsingDir(null)
                  }}
                  archivedCount={archivedCount}
                />
              </div>
            </div>

            <div
              data-testid="shelf-scroller"
              className={cn(
                'min-h-0 flex-1 overflow-y-auto pt-4',
                narrow ? 'px-3 pb-8' : 'px-6 pb-12'
              )}
            >
              {shelfView === 'directory' && browsingDir !== null && browsingStat !== null ? (
                <ShelfBreadcrumb
                  sourceLabel={sourceLabel ?? t('shelf.title')}
                  dir={browsingDir}
                  stat={browsingStat}
                  onNavigate={setBrowsingDir}
                />
              ) : null}

              {shelfView === 'directory' &&
              browsingDir === null &&
              deferredQuery.trim() === '' &&
              activeTag === null &&
              kind === 'all' &&
              formatFilter === null &&
              !selectMode ? (
                <ContinueReadingRow
                  books={continueBooks}
                  tagNamesOf={tagNamesOf}
                  onOpen={handleShelfOpen}
                  onMenu={handleMenu}
                />
              ) : null}

              {showFolderLayer ? (
                <ShelfFolderCards
                  folders={folderCards}
                  layout={directoryLayout}
                  shelfCardScale={shelfCardScale}
                  showCover={folderCardCover}
                  coverCandidatesOf={coverCandidatesOf}
                  coverRerollSeed={coverRerollEpoch}
                  onOpenDir={setBrowsingDir}
                />
              ) : (
                <ShelfGrid
                  books={visibleBooks}
                  loading={loading}
                  totalCount={scopeCount}
                  query={query}
                  resetKey={`${currentSourceId ?? 'all'}|${deferredQuery.trim().toLowerCase()}|${kind}|${sortKey}|${sortDir}|${shelfView}|${activeTag ?? ''}|${formatFilter ?? ''}|${onlyFavorites ? '★' : ''}|${showArchived ? '▣' : ''}|${browsingDir === null ? '∅' : browsingDir}`}
                  groupKeyOf={groupKeyOf}
                  labelOf={labelOf}
                  showSectionHeaders={shelfView !== 'flat'}
                  tagNamesOf={tagNamesOf}
                  statsByGroupKey={statsByGroupKey}
                  layout={directoryLayout}
                  shelfCardScale={shelfCardScale}
                  coverSizeMode={coverSizeMode}
                  groupState={groupState}
                  onToggleCollapse={handleToggleCollapse}
                  onToggleFull={handleToggleFull}
                  drillableKeys={drillableKeys}
                  onDrill={handleDrill}
                  emptyTitle={
                    // 空态文案按「最可能是原因」的那个筛选取，一句说清为什么空
                    showArchived
                      ? t('shelf.empty.archived')
                      : onlyFavorites && favoriteCount === 0
                        ? t('shelf.empty.favorites')
                        : kind !== 'all'
                          ? t('shelf.empty.kind', { kind: KIND_LABELS[kind] })
                          : activeTag !== null
                            ? t('shelf.empty.tag')
                            : formatFilter !== null
                              ? t('shelf.empty.format', { find: SHELF_FORMAT_FILTERS.find((item) => item.key === formatFilter)?.label ?? formatFilter })
                              : onlyFavorites
                                ? t('shelf.empty.favorites-filtered')
                                : undefined
                  }
                  onOpen={handleShelfOpen}
                  onMenu={handleMenu}
                  onClearQuery={() => setQuery('')}
                  selectMode={selectMode}
                  selectedIds={selectedIds}
                  reorderable={sortKey === 'manual' && !selectMode}
                  onReorder={handleShelfReorder}
                />
              )}
            </div>
          </>
        )}
      </main>

      {panel === 'tags' ? <TagPanel onClose={() => setPanel('none')} /> : null}
      {panel === 'collections' ? <CollectionPanel onClose={() => setPanel('none')} /> : null}

      {menu ? (
        <BookMenu
          book={menu.book}
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          onEditInfo={(book) => {
            setMenu(null)
            setInfoBook(book)
          }}
          onFileOps={(book, mode) => {
            setMenu(null)
            setFileOps({ book, mode })
          }}
        />
      ) : null}
      {infoBook ? <BookInfoDialog book={infoBook} onClose={() => setInfoBook(null)} /> : null}
      {fileOps ? (
        <FileOpsDialog
          book={fileOps.book}
          mode={fileOps.mode}
          onClose={() => setFileOps(null)}
        />
      ) : null}
      {batchOps !== null ? (
        <BatchFileOpsDialog
          mode={batchOps}
          books={selectedBooks}
          onClose={() => setBatchOps(null)}
          onSettled={(failedIds) => {
            setSelectedIds(new Set(failedIds))
            if (failedIds.length === 0) {
              setSelectMode(false)
              setBatchOps(null)
            }
          }}
        />
      ) : null}
      {annotationsOpen ? (
        <AnnotationsDialog
          onClose={() => setAnnotationsOpen(false)}
          onOpenBook={openBookFromAnnotations}
        />
      ) : null}
      {globalSearchOpen ? (
        <GlobalSearchDialog
          onClose={() => setGlobalSearchOpen(false)}
          onOpenBook={(bookId) => {
            const book = books.find((item) => item.id === bookId)
            if (book === undefined) return
            setGlobalSearchOpen(false)
            void openBook(book)
          }}
        />
      ) : null}
    </div>
  )
}

export default function App(): JSX.Element {
  const view = useAppStore((state) => state.view)
  const session = useAppStore((state) => state.session)
  const load = useAppStore((state) => state.load)
  const openBook = useAppStore((state) => state.openBook)
  const pushGlobalToast = useAppStore((state) => state.pushToast)
  const setView = useAppStore((state) => state.setView)
  const hydrateEnhance = useAppStore((state) => state.hydrateEnhance)
  const locale = useAppStore((state) => state.locale)
  /** B7：应用锁状态。null = 还在问主进程；查询失败按未锁定降级，不能把人挡在门外。 */
  const [lockStatus, setLockStatus] = useState<AppLockStatus | null>(null)
  const [lockChecked, setLockChecked] = useState(false)
  /*
   * 订阅 i18n 运行时本身（而不只是 store 里的 locale）：
   * 组件里的 `t()` 是普通函数、不会自己订阅；根组件挂一个订阅后，任何一次
   * setLocale（启动、切换、外部同步）都会让整棵树重渲染，子组件读到的就是新语言。
   * 当前组件树没有 React.memo 节点，根订阅足够；以后给某个子树加 memo 时，
   * 那棵子树里的组件要改用 useT() 自己订阅。
   */
  useLocale()
  /** 外观 → 根元素 data-theme 与主题色变量（整页生效，不触发组件重渲染） */
  useThemeApplier()

  /*
   * 语言：store 里的 locale 是唯一真相（来自 settings.json），这里把它推给 i18n 运行时。
   *
   * 为什么必须有一个 effect 兜底，而不是只在设置页的 onChange 里推：
   *  - 启动时语言是从 IPC 异步读回来的，读回来之前运行时用的是 navigator 检测值；
   *  - 设置页之外还有别的路径会改它（比如以后的手动改配置文件 / 插件）。
   * 这个 effect 是幂等的：同值不通知订阅者，所以多跑几次没有成本。
   */
  useEffect(() => {
    applyLocale(locale)
  }, [locale])

  /*
   * 应用锁状态必须在首屏内容之前问一次：
   * 锁屏只挡住 UI，load() 仍然可以并行跑（数据留在内存里不渲染，不会露出书名）。
   * IPC 失败时按未锁定处理 —— 凭据/服务异常不能演变成「用户永远进不去」。
   */
  useEffect(() => {
    let alive = true
    void window.reader.appLock
      .status()
      .then((status) => {
        if (alive) setLockStatus(status)
      })
      .catch(() => {
        if (alive) setLockStatus(null)
      })
      .finally(() => {
        if (alive) setLockChecked(true)
      })
    return () => {
      alive = false
    }
  }, [])

  /*
   * 启动时一次拿齐两样东西：
   *  - 书库 / 设置（load）；
   *  - 增强镜像（hydrateEnhance）—— 它不是 settings.json 的字段，而是插件宿主那边
   *    的配置，只能通过 plugins IPC 读。放同一个 effect 里，是因为它是「启动期
   *    一次性初始化」的一部分；晚点再补也没有意义（用户可能第一件事就是打开漫画）。
   *
   * hydrateEnhance 内部对失败是静默降级的：插件系统没起来时阅读器照常按原图渲染。
   */
  useEffect(() => {
    void load()
    void hydrateEnhance()
  }, [load, hydrateEnhance])

  const openBookFromHealthPage = useCallback(
    (bookId: string) => {
      void window.reader.library
        .get(bookId)
        .then((book) => {
          if (book === null) {
            pushGlobalToast(t('health.book-missing'), 'error')
            return
          }
          void openBook(book)
        })
        .catch((reason: unknown) => {
          pushGlobalToast(reason instanceof Error ? reason.message : String(reason), 'error')
        })
    },
    [openBook, pushGlobalToast]
  )

  // 锁屏检查完成前不渲染书架内容，避免应用锁开启时首帧闪出书名。
  if (!lockChecked) {
    return (
      <div className="flex h-full flex-col overflow-hidden bg-paper-50 text-ink-900">
        <TitleBar />
        <div className="min-h-0 flex-1">
          <BootSkeleton />
        </div>
      </div>
    )
  }

  if (lockStatus?.locked === true) {
    return (
      <div className="flex h-full flex-col overflow-hidden bg-paper-50 text-ink-900">
        <TitleBar />
        <div className="min-h-0 flex-1">
          <LockScreen initialStatus={lockStatus} onUnlocked={setLockStatus} />
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-paper-50 text-ink-900">
      <TitleBar />
      {/*
        书架常驻、只切显隐：从阅读器返回时不丢搜索词/筛选/滚动位置。
        3500 本书的库重新筛一遍再找回刚才那本，是很具体的体验损失。
      */}
      <div className="relative min-h-0 flex-1">
        <div className={view === 'shelf' ? 'h-full' : 'hidden'}>
          <ShelfScreen />
        </div>
        <Suspense
          fallback={
            <div className="grid h-full place-items-center bg-paper-50 text-sm text-ink-400">
              {t('common.loading')}
            </div>
          }
        >
          {view === 'settings' ? (
            <div className="lp-view-enter h-full">
              <SettingsView />
            </div>
          ) : null}
          {view === 'stats' ? (
            <div className="lp-view-enter h-full">
              <ReadingStatsDialog variant="page" onClose={() => setView('shelf')} />
            </div>
          ) : null}
          {view === 'health' ? (
            <div className="lp-view-enter h-full">
              <LibraryHealthDialog
                variant="page"
                onClose={() => setView('shelf')}
                onOpenBook={openBookFromHealthPage}
              />
            </div>
          ) : null}
          {view === 'reader' && session ? (
            <div className="lp-view-enter h-full">
              <ReaderView />
            </div>
          ) : null}
        </Suspense>
      </div>
      <ToastHost />
      {view !== 'reader' ? <ScanToast /> : null}
      {/* 拖文件到窗口任何位置都能导入：挂在最外层，阅读器里也生效 */}
      <DropImportZone />
    </div>
  )
}
