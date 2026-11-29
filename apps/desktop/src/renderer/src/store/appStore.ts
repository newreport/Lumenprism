import { create } from 'zustand'
import { permilleFromPage } from '@reader/core'
import { SHELF_SCALE_DEFAULT, clampShelfScale } from '@reader/core'
import {
  AUTO_READ_DEFAULT_COMIC_MS,
  AUTO_READ_DEFAULT_NOVEL_MS,
  normalizeAutoReadInterval
} from '@reader/core'
import { nextInReadingOrder, prevInReadingOrder } from '@reader/core'
import type {
  BookItem,
  BookKind,
  BookMetaPatch,
  Collection,
  CollectionRule,
  ContinuousScope,
  CoverSizeMode,
  DirectoryLayout,
  NovelDirection,
  PageTurnAnimation,
  ReaderDirection,
  RemoteMountConfig,
  RemoteProbeResult,
  ScanProgress,
  ShelfSortKey,
  ShelfViewMode,
  SortDirection,
  SourceRecord,
  TagNode
} from '@reader/core'
import type { AppSettingsPayload, BatchDeleteResult, BatchMoveResult, OpenBookResult } from '../../../shared/ipc'
import type {
  PluginConfigValue,
  PluginDetail,
  PluginInvokeResult
} from '../../../shared/pluginApi'
import type { Locale } from '../../../shared/i18n/types'

export type ViewMode = 'shelf' | 'reader' | 'settings'

/** 右侧管理面板：标签树 / 合集。'none' = 不显示。 */
export type PanelMode = 'none' | 'tags' | 'collections'

export interface ToastAction {
  label: string
  onSelect(): void
}

export interface ToastMessage {
  id: number
  text: string
  tone: 'info' | 'success' | 'error'
  /** 可选操作按钮，用于「无法识别」这类需要当场改判的提示 */
  actions?: ToastAction[]
}

export interface ReadingSession {
  book: BookItem
  open: OpenBookResult
  /**
   * 跨书连续阅读队列：书库当前排序结果的书 ID 序列（REQ-05.1）。
   *
   * 长度 === 书架当前可见书数（`visibleBooks.length`），顺序就是排序结果。
   * 注意这是**整个**队列 —— 「只在同分组内连续」是**导航时**的过滤
   * （`continuousScope`），不是队列本身的属性：范围设置随时可改，
   * 序列不必重算。
   */
  queue: string[]
  /** 当前书在队列中的下标；不在队列里（例如书被删了）为 -1 */
  queueIndex: number
  /**
   * 打开时的落点口径（REQ-05.3 / 05.4 / 05.6）。
   *
   * - `progress`（默认）：落在书自己的已存进度，缺省 0；
   * - `last`：落在末尾。**只在「切到上一本」且目标书没有任何进度**时用 ——
   *   刚读完上一本时，它的进度本来就等于末页，两种口径同值；
   *   真正没读过时，落在末尾才是「回上一本的末尾看」的心智。
   *
   * 有一条例外要守住：**绝不用 `last` 覆盖用户已存进度**。
   */
  landing: 'progress' | 'last'
}

/**
 * 阅读器「图像增强」的运行时镜像（由内置插件 waifu2x 提供）。
 *
 * ⚠️ 它**不是** settings.json 的字段，也不该是：增强参数的真值存在**插件自己的
 * config.json**（插件宿主负责落盘与夹紧）。渲染层只持有一份只读镜像，供阅读器
 * 取图时同步读取 —— 所以 `main/store/settingsStore.ts` 与 `AppSettingsPayload`
 * 里都没有它，加进去反而会变成两份互相覆盖的真值。
 */
export interface EnhanceState {
  /** 插件是否存在且已启用（false 时阅读器完全不碰增强） */
  active: boolean
  /** 插件设置里的总开关 */
  enabled: boolean
  /** 增强倍率：1 = 只降噪锐化，2 = 放大一倍 */
  scale: 1 | 2
  /** 降噪强度 0–2 */
  denoise: 0 | 1 | 2
  /** 当前实际生效的后端（插件报什么就是什么，渲染层不猜） */
  backend: 'algorithm' | 'ai'
  /** AI 后端是否真的可用（模型是否就绪） */
  aiReady: boolean
  /**
   * 参数变更计数：每变一次 +1。
   *
   * 阅读器（comicPageSource）把它当缓存世代号：它一变，已渲染页的解码结果
   * 与在途请求全部作废并重取，用户改完倍率/降噪能立刻看到新参数的效果。
   */
  revision: number
}

/** waifu2x 的插件 id（manifest 里写死，三处一致：manifest / 宿主 / 这里）。 */
const ENHANCE_PLUGIN_ID = 'waifu2x'

/** 无插件 / 插件不可用时的中性镜像。 */
function idleEnhance(revision = 0): EnhanceState {
  return {
    active: false,
    enabled: false,
    scale: 2,
    denoise: 1,
    backend: 'algorithm',
    aiReady: false,
    revision
  }
}

/** 从 `detail.settings` 里读一个键的当前值；不存在返回 undefined。 */
function settingValueOf(detail: PluginDetail, key: string): PluginConfigValue | undefined {
  const entry = detail.settings.find((item) => item.schema.key === key)
  return entry?.value ?? undefined
}

/** 布尔设置项：只认真正的 true/false，其它一律用兜底值。 */
function settingBoolean(detail: PluginDetail, key: string, fallback: boolean): boolean {
  const value = settingValueOf(detail, key)
  return typeof value === 'boolean' ? value : fallback
}

/** `scale` 是 select（值是字符串 '1' / '2'），这里统一收敛成数字。 */
function settingScale(detail: PluginDetail, fallback: 1 | 2): 1 | 2 {
  const numeric = Number(settingValueOf(detail, 'scale'))
  if (numeric === 1) return 1
  if (numeric === 2) return 2
  return fallback
}

/** `denoise` 是 number（0–2），非法值一律回到兜底。 */
function settingDenoise(detail: PluginDetail, fallback: 0 | 1 | 2): 0 | 1 | 2 {
  const numeric = Number(settingValueOf(detail, 'denoise'))
  if (numeric === 0) return 0
  if (numeric === 1) return 1
  if (numeric === 2) return 2
  return fallback
}

/** 把 `waifu2x.status` 的 unknown 结果收窄成需要的两个字段；形状不对返回 null。 */
function readEnhanceStatus(
  result: unknown
): { backend: 'algorithm' | 'ai'; modelsDetected: boolean } | null {
  if (result === null || typeof result !== 'object') return null
  const record = result as { backend?: unknown; modelsDetected?: unknown }
  const backend = record.backend === 'ai' ? 'ai' : 'algorithm'
  return { backend, modelsDetected: record.modelsDetected === true }
}

interface AppState {
  booted: boolean
  loading: boolean
  scanning: boolean
  sources: SourceRecord[]
  books: BookItem[]
  currentSourceId: string | null
  scanProgress: ScanProgress | null
  /**
   * 每个挂载源的最新扫描进度。
   *
   * 为什么不是单个 scanProgress：挂载多个远程源时可能同时（或先后）在扫，
   * 设置页要按源显示「第 N / M 本」，单个全局进度会把另一个源的数字盖掉。
   */
  scanBySource: Record<string, ScanProgress>
  /** 被用户暂停的源（暂停后仍可阅读已识别书目） */
  pausedSources: string[]
  session: ReadingSession | null
  view: ViewMode
  toasts: ToastMessage[]
  /** 多级标签树 */
  tags: TagNode[]
  /** 合集：手动挑选或按规则自动收集 */
  collections: Collection[]
  /** 书架视图模式（平铺 / 原始目录 / 标签 / 合集） */
  shelfView: ShelfViewMode
  /** 排序口径 */
  sortKey: ShelfSortKey
  /** 排序方向 */
  sortDir: SortDirection
  /** 侧边栏是否折叠 */
  sidebarCollapsed: boolean
  /** 右侧管理面板（标签 / 合集） */
  panel: PanelMode
  /**
   * 标签筛选：null = 不过滤；否则是工具栏胶囊的 id（`tag:<id>` 或 `flat:<name>`）。
   *
   * 放全局而不是 ShelfScreen 的局部 state：标签筛选的「设置」与「清除」
   * 必须走同一条路径，否则切视图时那份残留的筛选就会跟着流进新视图
   * —— 合集视图被标签筛过，分组标题就乱了（见 docs/v6-ARCHITECTURE.md §4.9）。
   */
  activeTag: string | null

  // ── v6 阅读 / 界面偏好（与 settings.json 逐字段对应，扁平） ──
  /** 界面语言。首启由主进程按系统语言检测后落盘（REQ-08.6） */
  locale: Locale
  /** 目录视图内的呈现方式：网格 / 列表 */
  directoryLayout: DirectoryLayout
  /** 漫画缩放倍率 0.6~2.0（与 core 的 READER_ZOOM_MIN/MAX 一致） */
  readerZoom: number
  /** 漫画阅读方向 */
  comicDirection: ReaderDirection
  /** 小说排版方向 */
  novelDirection: NovelDirection
  /** 小说字号（px）12~40（与 core 的 NOVEL_FONT_MIN/MAX 一致） */
  novelFontSize: number
  /** 小说主题 */
  novelTheme: 'light' | 'sepia' | 'dark'
  /** 左右翻页动画；上下滚动不使用 */
  pageTurnAnimation: PageTurnAnimation
  /** 改翻页动画（立即落盘） */
  setPageTurnAnimation(mode: PageTurnAnimation): void
  /** 分组折叠记忆：键 `${viewMode}::${groupKey}` → true（只记折叠态） */
  groupCollapse: Record<string, boolean>
  /** 跨本连续阅读范围：group（仅同分组，默认）/ queue（整个队列） */
  continuousScope: ContinuousScope

  // ── REQ-17 / REQ-18 / REQ-20 / REQ-21 新增（与 settings.json 逐字段对应） ──
  /**
   * 书架卡片大小（百分比，50–200，步长 5，默认 100）。
   * 字段名与落盘键都是 `shelfCardScale`（PRD REQ-17.2.9）——
   * 它与 settings.json、`AppSettingsPayload` 一字不差，改名时五处必须一起改。
   */
  shelfCardScale: number
  /** 封面尺寸模式：uniform（统一大小，默认）/ firstPage（按第一页大小） */
  coverSizeMode: CoverSizeMode
  /** 目录卡是否使用组内随机封面（REQ-20） */
  folderCardCover: boolean
  /** 自动阅读总开关（REQ-21）；每本覆盖只在会话内叠加（见 reader/autoRead.tsx） */
  autoReadEnabled: boolean
  /** 漫画自动翻页间隔（整数毫秒，1000–60000） */
  autoReadComicIntervalMs: number
  /** 小说自动滚动间隔（整数毫秒，1000–60000） */
  autoReadNovelIntervalMs: number
  /** 目录名正则（空串 = 关闭）；扫描时解析状态 / 作者 / 书名 / 合集名 */
  folderNamePattern: string
  /**
   * 文件夹卡随机封面的**重掷序号**（REQ-20）。
   *
   * 每次 `progress.json` 写入、或书库刷新 / 重扫后 +1。
   * 它是 `pickRandomCovers` 的种子之一 —— 所以「重掷」这件事是**确定性**的：
   * 同一个序号必然挑出同一批封面（不会每帧都在换）。
   *
   * 只在内存里：它是「这次会话里第几次重掷」，重启后从头开始没有意义。
   */
  coverRerollEpoch: number

  /**
   * 跨书连续阅读的候选序列（= 书架当前可见且已排序的书）。
   *
   * 由 App.tsx 在 `visibleBooks` 变化时写入。放 store 而不是组件 state：
   * 阅读器（ReaderView）在书架那一层之外，必须能从同一个真值来源取到序列。
   */
  readingSequence: BookItem[]
  /**
   * 序列里每本书的分组键（与书架的 `groupKeyOf` 同源）。
   *
   * 用**函数**而不是预先物化的 map：分组键依赖视图模式与当前钻取目录，
   * App.tsx 本来就有现成的回调，物化成 map 只会多一次遍历 + 一次失效维护。
   */
  readingGroupKeyOf: ((book: BookItem) => string) | null

  /**
   * 发布跨书阅读上下文（序列 + 分组键）。
   * 由 App.tsx 调用；阅读器用它算「下一本 / 上一本」。
   */
  setReadingContext(sequence: BookItem[], groupKeyOf: (book: BookItem) => string): void

  /**
   * 图像增强的运行时镜像（见 `EnhanceState` 的注释：**不落盘**）。
   *
   * 阅读器（comicPageSource）同步读它决定「这张图要不要送去增强」，
   * 设置面板（ImageEnhanceSettings）读写它显示当前档位与后端。
   */
  enhance: EnhanceState
  /**
   * 从插件宿主重建增强镜像（插件是否存在 / 是否启用 / 三个参数 / 后端）。
   *
   * 失败时把 `active` 置 false 并**静默**：插件系统不可用不能拖垮阅读器 ——
   * 用户最多是「增强没生效」，绝不能变成「打不开书」。
   */
  hydrateEnhance(): Promise<void>
  /**
   * 改增强参数：逐项写进插件设置（真值在插件的 config.json），成功后重建镜像。
   *
   * 只传要改的字段。`scale` 落盘前转成字符串（schema 是 select），读回来再转数字。
   */
  setEnhance(patch: Partial<Pick<EnhanceState, 'enabled' | 'scale' | 'denoise'>>): Promise<void>

  load(): Promise<void>
  setView(view: ViewMode): void
  selectSource(sourceId: string | null): void
  mountLocal(): Promise<void>
  mountRemote(config: RemoteMountConfig): Promise<void>
  testRemote(config: RemoteMountConfig): Promise<RemoteProbeResult>
  testSource(sourceId: string): Promise<RemoteProbeResult>
  /** 修改远程源的地址/路径；成功后主进程会清空旧索引并自动重扫 */
  updateRemote(sourceId: string, config: RemoteMountConfig): Promise<SourceRecord>
  scanSource(sourceId: string): Promise<void>
  pauseScan(sourceId: string): Promise<void>
  resumeScan(sourceId: string): Promise<void>
  rescanAll(): Promise<void>
  removeSource(sourceId: string): Promise<void>
  refreshBooks(): Promise<void>
  openBook(
    book: BookItem,
    landing?: 'progress' | 'last',
    queueOverride?: string[]
  ): Promise<boolean>
  /**
   * 跨书连续阅读：切到队列里的下一本 / 上一本（REQ-05）。
   *
   * 返回 false 表示**没有**可切的目标（已到队列/分组边界）——
   * 调用方据此显示「已是最后一本」「本目录已读完」之类的提示。
   */
  openNeighbor(direction: 'next' | 'prev'): Promise<boolean>
  /**
   * 当前会话的队列（`BookItem[]`，按**打开那一刻**的顺序）。
   *
   * 为什么顺序要冻结、而数据取实时：
   *  - **顺序冻结**：队列口径 = 打开那一刻的排序结果（REQ-05.11）。
   *    不冻结的话，「最近阅读」排序下读完一本会让它跳到队首 ——
   *    下一本于是变成刚读过的那本，形成回环。
   *    用户在阅读器里改不了排序，所以冻结不影响「切排序后自动跟随」。
   *  - **数据实时**：进度、标题这些要跟着书库更新（比如刚写进去的进度）。
   */
  orderedQueue(): BookItem[]
  closeBook(): void
  setKind(bookId: string, kind: BookKind): Promise<void>
  /** 批量改判：书架上多选后一次性写入 */
  setKinds(bookIds: readonly string[], kind: BookKind): Promise<void>
  /** 撤销改判，回到自动判定 */
  clearKind(bookId: string): Promise<void>
  /** 编辑标签 / 作者 / 系列 / 卷号（写进覆盖表，扫描不冲掉） */
  setMeta(bookId: string, patch: BookMetaPatch): Promise<BookItem | null>
  /** 删除磁盘文件并从书库移除 */
  deleteBook(bookId: string): Promise<void>
  /** 批量删除磁盘文件；部分失败要原样返回给弹窗显示 */
  deleteBooks(bookIds: readonly string[]): Promise<BatchDeleteResult>
  /** 同一层内改名 */
  renameBook(bookId: string, newName: string): Promise<void>
  /** 移到同一挂载点的另一个目录 */
  moveBook(bookId: string, destRelPath: string): Promise<void>
  /** 批量移动（只允许同源），成功后重拉书库因为 id 会变 */
  moveBooks(bookIds: readonly string[], destRelPath: string): Promise<BatchMoveResult>
  /** 切视图模式（持久化到 settings.json） */
  setShelfView(mode: ShelfViewMode): void
  /** 切排序口径 */
  setSortKey(key: ShelfSortKey): void
  /** 切排序方向 */
  setSortDir(dir: SortDirection): void
  /** 折叠 / 展开侧边栏 */
  setSidebarCollapsed(collapsed: boolean): void
  /**
   * 更新并持久化阅读 / 界面偏好。
   *
   * 一个通用入口，而不是给 7 个新字段各写一个 setter —— 那会是 7 段
   * 「set + IPC」的复制粘贴，以后每加一个偏好就要再抄一遍。
   * patch 是**浅合并**：调用方只传要改的字段。
   * （旧的 setShelfView / setSortKey / setSortDir / setSidebarCollapsed 保持原样，
   * 它们已在用且各自带了额外语义 —— 比如 setShelfView 还要顺手清标签筛选。）
   */
  updateSettings(patch: Partial<AppSettingsPayload>): Promise<void>
  /**
   * 书架卡片大小（REQ-17）：拖动滑杆时调用。
   *
   * **内存立即生效、写盘防抖 500ms** —— 拖一次滑杆会产生几十个 change 事件，
   * 每个都写一次 settings.json 纯属浪费（还会把 IPC 队列塞满）。
   * 画面必须立刻跟着变（否则拖起来是「一顿一顿」的），所以只有落盘是延迟的。
   *
   * 名字保留 `setBookCardScale`：它是对外的 action 名，改了会波及 App / Toolbar 的
   * 调用点却没有任何语义收益；**落盘的键**才是 PRD 硬约束（`shelfCardScale`）。
   */
  setBookCardScale(scale: number): void
  /** 封面尺寸模式（REQ-18）：统一大小 / 按第一页大小 */
  setCoverSizeMode(mode: CoverSizeMode): void
  /** 目录卡随机封面开关（REQ-20） */
  setFolderCardCover(enabled: boolean): void
  /** 自动阅读总开关（REQ-21） */
  setAutoReadEnabled(enabled: boolean): void
  /** 漫画自动翻页间隔（毫秒，内部按 core 的 1.0–60.0s 归一化） */
  setAutoReadComicInterval(ms: number): void
  /** 小说自动滚动间隔（毫秒） */
  setAutoReadNovelInterval(ms: number): void
  /** 打开 / 关闭右侧管理面板 */
  setPanel(panel: PanelMode): void
  /** 设置标签筛选；null = 清除 */
  setActiveTag(tagId: string | null): void
  refreshTags(): Promise<void>
  createTag(name: string, parentId: string | null): Promise<TagNode | null>
  renameTag(tagId: string, name: string, parentId?: string | null): Promise<void>
  deleteTag(tagId: string): Promise<void>
  refreshCollections(): Promise<void>
  createCollection(
    name: string,
    bookIds: string[],
    rule?: CollectionRule | null,
    description?: string | null
  ): Promise<Collection | null>
  updateCollection(
    collectionId: string,
    patch: {
      name?: string
      description?: string | null
      bookIds?: string[]
      rule?: CollectionRule | null
    }
  ): Promise<void>
  deleteCollection(collectionId: string): Promise<void>
  saveProgress(bookId: string, pageIndex: number, pageCount: number): Promise<void>
  /** 小说按「章 + 章内比例」写进度，permille 由调用方换算好 */
  saveNovelProgress(
    bookId: string,
    progress: { permille: number; pageIndex: number; charOffset: number }
  ): Promise<void>
  pushToast(text: string, tone?: ToastMessage['tone'], actions?: ToastAction[]): void
  dismissToast(id: number): void
}

let toastSeed = 0
let scanUnsub: (() => void) | null = null
let scanToken = 0
const SCAN_DONE_LINGER_MS = 1200
/** 扫描期间书架「活更新」的节奏：太频繁会把整库列表反复传过 IPC */
const SCAN_LIVE_REFRESH_MS = 2500
let lastLiveRefreshAt = 0

/**
 * 还有源在「真的往 NAS 发请求」→ 工具栏转圈 / 「重新扫描」禁用。
 *
 * 暂停中的源要排除：它的扫描协程虽然还挂着（promise 未结束），
 * 但已经不读网络了。把暂停也算成「正在扫描」会让顶部刷新按钮永远转圈、
 * 而且别的源想重扫也点不动 —— 与「暂停后照常看书/干别的」相违背。
 */
function hasActiveScan(
  scanBySource: Record<string, ScanProgress>,
  pausedSources: readonly string[] = []
): boolean {
  return Object.values(scanBySource).some(
    (progress) =>
      progress.phase !== 'done' &&
      progress.phase !== 'failed' &&
      !pausedSources.includes(progress.sourceId)
  )
}

/**
 * 书籍大小的写盘防抖（REQ-17）。
 *
 * 拖滑杆时内存里的值**立即**变（画面必须跟手），但落盘延迟 500ms ——
 * 一次拖动会产生几十个 change 事件，逐个写盘既浪费也会把 IPC 队列塞满。
 *
 * 500ms 是「用户松手后基本不会再动」的量级：早一点会写得太勤，晚一点会让
 * 「拖完立刻退出应用」丢掉最后一次修改。
 */
const BOOK_CARD_SCALE_PERSIST_DEBOUNCE_MS = 500
let bookCardScaleTimer: number | null = null
let pendingBookCardScale: number | null = null
let bookCardScaleUnloadHooked = false

/** 把待写盘的书籍大小立刻落盘（退出前 / 卸载前调用）。 */
function flushBookCardScale(): void {
  if (bookCardScaleTimer !== null) {
    window.clearTimeout(bookCardScaleTimer)
    bookCardScaleTimer = null
  }
  if (pendingBookCardScale === null) return
  const value = pendingBookCardScale
  pendingBookCardScale = null
  // 落盘键是 PRD 硬约束的 `shelfCardScale`（验收直接读 settings.json）
  void window.reader.settings.set({ shelfCardScale: value })
}

/**
 * 记住「卸载前要把待写值冲掉」。
 *
 * 没有它的话，用户拖完滑杆 100ms 就关掉应用，这次修改就丢了 ——
 * 而用户下次打开会发现滑杆回到了旧值，完全想不通发生了什么。
 */
function ensureBookCardScaleUnloadHook(): void {
  if (bookCardScaleUnloadHooked) return
  bookCardScaleUnloadHooked = true
  window.addEventListener('beforeunload', () => {
    flushBookCardScale()
  })
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message
  if (typeof error === 'string' && error.trim()) return error
  return fallback
}

/**
 * v5 → v6 一次性迁移：把存在 localStorage 里的小说字号 / 主题搬进 settings.json。
 *
 * 为什么必须在 renderer 做：只有渲染进程能读 localStorage；
 * 主进程启动时还没渲染上下文。
 *
 * 为什么必须写 `migrated` 标记：不写的话每次启动都会重跑一遍，
 * 用户后来在设置里改过字号，下次启动就会被旧的 localStorage 值盖回去。
 *
 * 注意：`renderer/src/reader/novelTheme.ts` 的读写路径**这次不动**。
 * M3.2（小说字号连续可调）才会把它切到 settings.json。
 *
 * @returns 需要写进 settings 的补丁；没有可迁移内容时返回 null
 */
const LEGACY_MIGRATED_KEY = 'lp.novelPrefs.migrated'
const LEGACY_NOVEL_FONT_KEY = 'lp.novel.fontSize'
const LEGACY_NOVEL_THEME_KEY = 'lp.novel.theme'
const NOVEL_FONT_MIN = 14
const NOVEL_FONT_MAX = 28

function migrateLegacyNovelPrefs(): Partial<AppSettingsPayload> | null {
  let storage: Storage
  try {
    storage = window.localStorage
    if (storage.getItem(LEGACY_MIGRATED_KEY) === '1') return null
  } catch {
    // localStorage 不可用（隐私模式 / 被策略禁用）：偏好丢了不影响阅读。
    // 这种情况连标记都写不进去，但下次启动同样读不到旧值，等于无事发生。
    return null
  }

  const patch: Partial<AppSettingsPayload> = {}
  try {
    const rawFont = storage.getItem(LEGACY_NOVEL_FONT_KEY)
    if (rawFont !== null) {
      const size = Number.parseInt(rawFont, 10)
      // 只接受 14~28 的整数：这是 **v5 的旧值域**（当时只有 17/19/21/23 四档），
      // 不是 v6 的可用区间（v6 是 12–40，见 core 的 readingLimits）——迁移只搬旧值，
      // 用旧值域做闸门能把手改过的脏值挡在外面；
      // 手改过的脏值（'abc' / 999）不搬，免得把非法值带进 settings.json。
      if (Number.isFinite(size) && size >= NOVEL_FONT_MIN && size <= NOVEL_FONT_MAX) {
        patch.novelFontSize = size
      }
    }
    const rawTheme = storage.getItem(LEGACY_NOVEL_THEME_KEY)
    if (rawTheme === 'light' || rawTheme === 'sepia' || rawTheme === 'dark') {
      patch.novelTheme = rawTheme
    }
  } catch {
    // 读失败就当没有旧偏好
  }

  // 标记必须写：即使上面读失败也要写，否则每次启动都会重试。
  try {
    storage.setItem(LEGACY_MIGRATED_KEY, '1')
  } catch {
    // 写不进去也不影响本次迁移结果
  }

  return Object.keys(patch).length > 0 ? patch : null
}

function applyKind(book: BookItem, kind: BookKind): BookItem {
  return {
    ...book,
    kind,
    overridden: true,
    needsConfirm: false,
    confidence: 1,
    evidence: [...book.evidence, '用户手动改判']
  }
}

export const useAppStore = create<AppState>()((set, get) => {
  function scheduleScanClear(): void {
    const token = ++scanToken
    window.setTimeout(() => {
      if (token !== scanToken) return
      // 只收掉悬浮提示，不动 scanning：可能还有另一个源在扫
      set({ scanProgress: null })
    }, SCAN_DONE_LINGER_MS)
  }

  function ensureScanSubscription(): void {
    if (scanUnsub) return
    scanUnsub = window.reader.library.onScanProgress((progress) => {
      const now = Date.now()
      set((state) => {
        const scanBySource = { ...state.scanBySource, [progress.sourceId]: progress }
        // 扫完 / 中断的源自动取消「已暂停」标记
        const pausedSources =
          progress.phase === 'done' || progress.phase === 'failed'
            ? state.pausedSources.filter((id) => id !== progress.sourceId)
            : state.pausedSources
        return {
          scanProgress: progress,
          scanBySource,
          pausedSources,
          scanning: hasActiveScan(scanBySource, pausedSources)
        }
      })

      if (progress.phase === 'done') {
        void get().refreshBooks()
        scheduleScanClear()
      } else if (progress.phase === 'failed') {
        get().pushToast('扫描中断，请检查源目录是否可读', 'error')
        scheduleScanClear()
      } else if (now - lastLiveRefreshAt >= SCAN_LIVE_REFRESH_MS && progress.scanned > 0) {
        /*
         * 扫描期间也刷新书架。
         *
         * 100GB 的共享要扫很久，如果只在 done 时刷新，用户扫到一半打开目录
         * 只会看到「空的」—— 而扫描器已经分批落库了，书架却不知道。
         */
        lastLiveRefreshAt = now
        void get().refreshBooks()
      }
    })
  }

  return {
    booted: false,
    loading: false,
    scanning: false,
    sources: [],
    books: [],
    currentSourceId: null,
    scanProgress: null,
    scanBySource: {},
    pausedSources: [],
    session: null,
    view: 'shelf',
    toasts: [],
    tags: [],
    collections: [],
    shelfView: 'directory',
    sortKey: 'recent',
    sortDir: 'desc',
    sidebarCollapsed: false,
    panel: 'none',
    activeTag: null,
    // 与 main/store/settingsStore.ts 的 defaultSettings() 一致。
    // 这些只是「IPC 回来之前的初值」，load() 会用真实设置覆盖。
    locale: 'zh-Hans',
    directoryLayout: 'grid',
    readerZoom: 1,
    comicDirection: 'ttb',
    novelDirection: 'ltr',
    novelFontSize: 19,
    novelTheme: 'light',
    pageTurnAnimation: 'slide',
    groupCollapse: {},
    continuousScope: 'group',
    shelfCardScale: SHELF_SCALE_DEFAULT,
    coverSizeMode: 'uniform',
    folderCardCover: true,
    autoReadEnabled: false,
    autoReadComicIntervalMs: AUTO_READ_DEFAULT_COMIC_MS,
    autoReadNovelIntervalMs: AUTO_READ_DEFAULT_NOVEL_MS,
    folderNamePattern: '',
    coverRerollEpoch: 0,
    readingSequence: [],
    readingGroupKeyOf: null,
    // 插件清单要等 App.tsx 挂载后的 hydrateEnhance() 才拿到，先给中性值：
    // active=false 时阅读器完全不碰增强，取图路径与「没有这个插件」时一模一样。
    enhance: idleEnhance(),

    async load() {
      set({ loading: true })
      try {
        ensureScanSubscription()
        const [sources, books, tags, collections, storedSettings] = await Promise.all([
          window.reader.sources.list(),
          window.reader.library.list(),
          window.reader.tags.list(),
          window.reader.collections.list(),
          window.reader.settings.get()
        ])
        // 一次性迁移放在「读到设置之后、写 store 之前」：
        // 这样首帧渲染出来的就是迁移后的字号/主题，不会先闪一下默认值。
        const legacyPatch = migrateLegacyNovelPrefs()
        const settings = legacyPatch === null ? storedSettings : { ...storedSettings, ...legacyPatch }
        if (legacyPatch !== null) void window.reader.settings.set(legacyPatch)
        const current = get().currentSourceId
        const stillExists = current !== null && sources.some((source) => source.id === current)
        set({
          sources,
          books,
          tags,
          collections,
          shelfView: settings.viewMode,
          sortKey: settings.sortKey,
          sortDir: settings.sortDir,
          sidebarCollapsed: settings.sidebarCollapsed,
          locale: settings.locale,
          directoryLayout: settings.directoryLayout,
          readerZoom: settings.readerZoom,
          comicDirection: settings.comicDirection,
          novelDirection: settings.novelDirection,
          novelFontSize: settings.novelFontSize,
          novelTheme: settings.novelTheme,
          pageTurnAnimation: settings.pageTurnAnimation,
          groupCollapse: settings.groupCollapse,
          continuousScope: settings.continuousScope,
          shelfCardScale: settings.shelfCardScale,
          coverSizeMode: settings.coverSizeMode,
          folderCardCover: settings.folderCardCover,
          autoReadEnabled: settings.autoReadEnabled,
          autoReadComicIntervalMs: settings.autoReadComicIntervalMs,
          autoReadNovelIntervalMs: settings.autoReadNovelIntervalMs,
          folderNamePattern: settings.folderNamePattern,
          currentSourceId: stillExists ? current : (sources[0]?.id ?? null)
        })
      } catch (error) {
        get().pushToast(errorText(error, '读取资料库失败'), 'error')
      } finally {
        set({ loading: false, booted: true })
      }
    },

    setView(view) {
      set({ view })
    },

    selectSource(sourceId) {
      set({ currentSourceId: sourceId })
    },

    async mountLocal() {
      try {
        const source = await window.reader.sources.mountLocal()
        if (!source) return
        const exists = get().sources.some((item) => item.id === source.id)
        const sources = exists
          ? get().sources.map((item) => (item.id === source.id ? source : item))
          : [...get().sources, source]
        set({ sources, currentSourceId: source.id, view: 'shelf' })
        get().pushToast(`已挂载「${source.label}」，开始扫描`, 'success')
        // 扫描在后台跑：挂载对话框/书架的响应不能被整库扫描拖住
        void get().scanSource(source.id)
      } catch (error) {
        get().pushToast(errorText(error, '挂载目录失败'), 'error')
      }
    },

    async mountRemote(config) {
      try {
        const source = await window.reader.sources.mountRemote(config)
        const exists = get().sources.some((item) => item.id === source.id)
        const sources = exists
          ? get().sources.map((item) => (item.id === source.id ? source : item))
          : [...get().sources, source]
        set({ sources, currentSourceId: source.id, view: 'shelf' })
        get().pushToast(`已连接「${source.label}」，后台开始扫描`, 'success')
        // ★ 这里绝不能 await 扫描：100GB 的共享要扫几十分钟，
        //   await 会把对话框一直卡在「连接中」，用户以为挂载失败。
        //   进度走 scanProgress 事件，在挂载源列表里看，可暂停。
        void get().scanSource(source.id)
      } catch (error) {
        get().pushToast(errorText(error, '连接远程目录失败'), 'error')
        // 对话框要靠这个 error 留在原地显示原因；不能吞掉。
        throw error
      }
    },

    async testRemote(config) {
      return window.reader.sources.testRemote(config)
    },

    async testSource(sourceId) {
      return window.reader.sources.testSource(sourceId)
    },

    async updateRemote(sourceId, config) {
      // 不包 try/catch：编辑对话框要拿到原始错误留在原地显示（密码错、路径不存在）
      const source = await window.reader.sources.updateRemote(sourceId, config)
      set({
        sources: get().sources.map((item) => (item.id === source.id ? source : item)),
      })
      get().pushToast(`已更新「${source.label}」，正在重新扫描`, 'success')
      // 主进程已自动开始重扫，这里不再触发第二轮；进度靠 onScanProgress
      return source
    },

    async scanSource(sourceId) {
      set({ scanning: true })
      try {
        const result = await window.reader.library.scan(sourceId)
        await get().refreshBooks()
        const source = get().sources.find((item) => item.id === sourceId)
        if (source) {
          set({
            sources: get().sources.map((item) =>
              item.id === sourceId ? { ...item, lastScanAt: Date.now() } : item
            )
          })
        }
        if (result.warnings.length > 0) {
          get().pushToast(`${result.warnings[0]}`, 'info')
        } else {
          get().pushToast(
            `扫描完成：漫画 ${result.comic} · 小说 ${result.novel} · 待确认 ${result.pending}`,
            'success'
          )
        }
      } catch (error) {
        get().pushToast(errorText(error, '扫描失败'), 'error')
      } finally {
        set((state) => ({ scanning: hasActiveScan(state.scanBySource, state.pausedSources) }))
      }
    },

    async pauseScan(sourceId) {
      try {
        await window.reader.library.pauseScan(sourceId)
        set((state) => {
          const pausedSources = [...new Set([...state.pausedSources, sourceId])]
          return {
            pausedSources,
            // 暂停 = 不再读网络：顶部「重新扫描」要恢复可点
            scanning: hasActiveScan(state.scanBySource, pausedSources)
          }
        })
        // 暂停前最后一批可能刚落库：刷新一次，让用户马上能挑书看
        await get().refreshBooks()
        get().pushToast('已暂停扫描，已识别书目可以直接阅读', 'info')
      } catch (error) {
        get().pushToast(errorText(error, '暂停扫描失败'), 'error')
      }
    },

    async resumeScan(sourceId) {
      try {
        await window.reader.library.resumeScan(sourceId)
        set((state) => {
          const pausedSources = state.pausedSources.filter((id) => id !== sourceId)
          return {
            pausedSources,
            scanning: hasActiveScan(state.scanBySource, pausedSources)
          }
        })
        get().pushToast('已继续扫描', 'success')
      } catch (error) {
        get().pushToast(errorText(error, '继续扫描失败'), 'error')
      }
    },

    async rescanAll() {
      set({ scanning: true })
      try {
        const results = await window.reader.library.rescanAll()
        await get().refreshBooks()
        const pending = results.reduce((sum, item) => sum + item.pending, 0)
        get().pushToast(`全部源已重新扫描，待确认 ${pending} 本`, 'success')
      } catch (error) {
        get().pushToast(errorText(error, '重新扫描失败'), 'error')
      } finally {
        set((state) => ({ scanning: hasActiveScan(state.scanBySource, state.pausedSources) }))
      }
    },

    async removeSource(sourceId) {
      try {
        await window.reader.sources.remove(sourceId)
        const sources = get().sources.filter((item) => item.id !== sourceId)
        const books = get().books.filter((item) => item.sourceId !== sourceId)
        const current = get().currentSourceId
        const scanBySource = { ...get().scanBySource }
        delete scanBySource[sourceId]
        const pausedSources = get().pausedSources.filter((id) => id !== sourceId)
        set({
          sources,
          books,
          scanBySource,
          pausedSources,
          scanning: hasActiveScan(scanBySource, pausedSources),
          currentSourceId:
            current === sourceId || current === null ? (sources[0]?.id ?? null) : current
        })
        get().pushToast('已移除该源，本地文件未被删除', 'info')
      } catch (error) {
        get().pushToast(errorText(error, '移除源失败'), 'error')
      }
    },

    async refreshBooks() {
      try {
        const books = await window.reader.library.list()
        // REQ-20：书库刷新（扫描 / 重扫 / 换源）后重掷文件夹卡的随机封面
        set({ books, coverRerollEpoch: get().coverRerollEpoch + 1 })
      } catch (error) {
        get().pushToast(errorText(error, '刷新书架失败'), 'error')
      }
    },

    async openBook(book, landing = 'progress', queueOverride?: string[]) {
      // 队列顺序**默认**从实时序列捕获；但跨书切换时必须沿用**会话里冻结的那份**
      // —— 否则「最近阅读」排序下读完一本会让它跳到队首，下一本于是变成刚读过的那本，
      // 形成回环（见 orderedQueue 的注释）。
      const queue = queueOverride ?? get().readingSequence.map((item) => item.id)
      const queueIndex = queue.indexOf(book.id)
      // 小说：目录与正文都由 NovelReader 首次挂载时自行 open，这里只建立会话，
      // 避免「打开失败」在书架上弹一次、进阅读器再弹一次。
      if (book.kind === 'novel') {
        set({
          session: {
            book,
            open: {
              bookId: book.id,
              format: book.format,
              kind: 'novel',
              pageCount: 0,
              needsWholeFile: false
            },
            queue,
            queueIndex,
            landing
          },
          view: 'reader'
        })
        return true
      }
      if (book.kind !== 'comic' && book.format !== 'pdf') {
        get().pushToast('这本书暂时没有对应的渲染内核，可改判为漫画或小说', 'error')
        return false
      }
      // 改判过的条目格式仍是 unknown：主进程必然解析失败，这里就地提示，少一次报错日志
      if (book.format === 'unknown') {
        get().pushToast(
          `「${book.title}」的内容无法解析，可能是损坏文件或并非漫画格式；可检查文件完整性后重新扫描`,
          'error'
        )
        return false
      }
      try {
        const open = await window.reader.pages.open(book.id)
        if (open.kind === 'unsupported') {
          get().pushToast('这本书被判定为不支持的内容，可在书架上右键改判', 'error')
          return false
        }
        set({ session: { book, open, queue, queueIndex, landing }, view: 'reader' })
        return true
      } catch (error) {
        get().pushToast(errorText(error, '打开失败'), 'error')
        return false
      }
    },

    /**
     * 跨书连续：切到队列里的下一本 / 上一本（REQ-05.3 / 05.4）。
     *
     * 「下一本」的口径由 `continuousScope` 决定：
     *  - `group`（默认）：只在**同一分组**内继续 —— 目录视图的心智是
     *    「我在这个文件夹里」，跳去另一个目录会打断沉浸；
     *  - `queue`：整个队列。
     *
     * 返回 false = 没有可切的目标（到边界了），由调用方显示边界提示。
     */
    async openNeighbor(direction) {
      const state = get()
      const session = state.session
      if (session === null) return false
      const groupKeyOf = state.readingGroupKeyOf
      if (groupKeyOf === null) return false
      const options = { groupKeyOf, scope: state.continuousScope }
      const ordered = get().orderedQueue()
      const target =
        direction === 'next'
          ? nextInReadingOrder(ordered, session.book.id, options)
          : prevInReadingOrder(ordered, session.book.id, options)
      if (target === null) return false
      // 落点：有已存进度就用进度；「切上一本」且目标书没读过 → 落在末尾。
      // 有进度时**绝不**改成末尾 —— 那会把用户读到哪给抹掉。
      const saved = target.progress?.pageIndex
      const hasProgress = saved !== undefined && saved !== null
      const landing = direction === 'prev' && !hasProgress ? 'last' : 'progress'
      return await get().openBook(target, landing, session.queue)
    },

    /**
     * 会话队列（按打开那一刻的顺序）+ 实时数据。
     *
     * 队列里若有书已被删除，就跳过它（顺序仍然按冻结的来）。
     */
    orderedQueue() {
      const state = get()
      const session = state.session
      if (session === null) return []
      const byId = new Map(state.readingSequence.map((book) => [book.id, book]))
      const out: BookItem[] = []
      for (const id of session.queue) {
        const book = byId.get(id)
        if (book !== undefined) out.push(book)
      }
      return out
    },

    setReadingContext(sequence, groupKeyOf) {
      set({ readingSequence: sequence, readingGroupKeyOf: groupKeyOf })
    },

    async hydrateEnhance() {
      /**
       * 写回镜像时决定 `revision` 是否 +1。
       *
       * 只有**影响渲染结果**的字段（active / enabled / scale / denoise / backend）
       * 变化才作废已渲染页的缓存；仅 `aiReady` 变化（模型装上或删掉）不该让
       * 整个阅读区重新取一遍图 —— 那是白屏一下换不来任何画面差异。
       */
      const commit = (next: Omit<EnhanceState, 'revision'>): void => {
        const current = get().enhance
        const changed =
          current.active !== next.active ||
          current.enabled !== next.enabled ||
          current.scale !== next.scale ||
          current.denoise !== next.denoise ||
          current.backend !== next.backend
        set({
          enhance: { ...next, revision: changed ? current.revision + 1 : current.revision }
        })
      }

      try {
        const list = await window.reader.plugins.list()
        const item = list.find((plugin) => plugin.id === ENHANCE_PLUGIN_ID)
        // 不存在 / 被停用 / 加载失败：都是「增强不可用」，镜像回到中性值。
        if (!item || item.status !== 'active') {
          commit(idleEnhance())
          return
        }
        const detail = await window.reader.plugins.detail(ENHANCE_PLUGIN_ID)
        if (detail === null) {
          commit(idleEnhance())
          return
        }
        const enabled = settingBoolean(detail, 'enabled', false)
        const scale = settingScale(detail, 2)
        const denoise = settingDenoise(detail, 1)

        // status 只是「体检」：它失败不该把插件判成不可用，按算法后端显示即可。
        let backend: EnhanceState['backend'] = 'algorithm'
        let aiReady = false
        try {
          const result: PluginInvokeResult = await window.reader.plugins.invoke(
            ENHANCE_PLUGIN_ID,
            'waifu2x.status',
            null
          )
          if (result.ok) {
            const status = readEnhanceStatus(result.result)
            if (status !== null) {
              backend = status.backend
              aiReady = status.modelsDetected && status.backend === 'ai'
            }
          }
        } catch {
          // 体检失败：保持「算法增强」。真实失败原因在设置页里看得见。
          backend = 'algorithm'
          aiReady = false
        }

        commit({ active: true, enabled, scale, denoise, backend, aiReady })
      } catch {
        // 插件系统整个不可用（主进程还没起 / IPC 未注册）：静默降级，
        // 阅读器照常按原图渲染。这里**不能** pushToast —— 每进一次阅读器弹一次错太吵。
        commit(idleEnhance())
      }
    },

    async setEnhance(patch) {
      try {
        // 逐项写：只写用户真的改了的键，避免每次改倍率都顺手把 denoise 重写一遍
        // （插件宿主会把每次写入记进日志，无谓写入会让日志被噪声淹掉）。
        if (patch.enabled !== undefined) {
          await window.reader.plugins.setSetting(ENHANCE_PLUGIN_ID, 'enabled', patch.enabled)
        }
        if (patch.scale !== undefined) {
          // schema 是 select：值域是字符串 '1' / '2'。传数字会被宿主的类型校验收紧成
          // 默认值 —— 用户点 2x 却存成 1x 这种 bug 只在改一处忘记 String() 时出现。
          await window.reader.plugins.setSetting(ENHANCE_PLUGIN_ID, 'scale', String(patch.scale))
        }
        if (patch.denoise !== undefined) {
          await window.reader.plugins.setSetting(ENHANCE_PLUGIN_ID, 'denoise', patch.denoise)
        }
        // 用宿主返回值重建镜像：宿主会夹紧数值，本地乐观更新会让滑杆「弹回去」。
        await get().hydrateEnhance()
      } catch (error) {
        get().pushToast(errorText(error, '保存增强参数失败'), 'error')
      }
    },

    closeBook() {
      set({ session: null, view: 'shelf' })
    },

    async setKind(bookId, kind) {
      try {
        const updated = await window.reader.library.setKind(bookId, kind)
        const books = get().books.map((item) => {
          if (item.id !== bookId) return item
          return updated ?? applyKind(item, kind)
        })
        set({ books })
        const session = get().session
        if (session && session.book.id === bookId) {
          const next = books.find((item) => item.id === bookId) ?? session.book
          set({ session: { ...session, book: next } })
        }
        const label = kind === 'comic' ? '漫画' : kind === 'novel' ? '小说' : '不支持'
        get().pushToast(`已标记为${label}`, 'success')
      } catch (error) {
        get().pushToast(errorText(error, '改判失败'), 'error')
      }
    },

    async setKinds(bookIds, kind) {
      const ids = [...new Set(bookIds)]
      if (ids.length === 0) return
      try {
        const updated = await window.reader.library.setKinds(ids, kind)
        const byId = new Map(updated.map((item) => [item.id, item]))
        set({ books: get().books.map((item) => byId.get(item.id) ?? item) })
        const session = get().session
        if (session) {
          const next = byId.get(session.book.id)
          if (next !== undefined) set({ session: { ...session, book: next } })
        }
        const label = kind === 'comic' ? '漫画' : kind === 'novel' ? '小说' : '不支持'
        get().pushToast(`已把 ${updated.length} 本标记为${label}`, 'success')
      } catch (error) {
        get().pushToast(errorText(error, '批量改判失败'), 'error')
      }
    },

    async clearKind(bookId) {
      try {
        const updated = await window.reader.library.clearKind(bookId)
        if (updated === null) return
        const books = get().books.map((item) => (item.id === bookId ? updated : item))
        set({ books })
        const session = get().session
        if (session && session.book.id === bookId) {
          set({ session: { ...session, book: updated } })
        }
        get().pushToast('已恢复自动判定', 'success')
      } catch (error) {
        get().pushToast(errorText(error, '恢复失败'), 'error')
      }
    },

    async setMeta(bookId, patch) {
      try {
        const updated = await window.reader.library.setMeta(bookId, patch)
        if (updated !== null) {
          set({ books: get().books.map((item) => (item.id === bookId ? updated : item)) })
          const session = get().session
          if (session && session.book.id === bookId) {
            set({ session: { ...session, book: updated } })
          }
        }
        return updated
      } catch (error) {
        get().pushToast(errorText(error, '保存信息失败'), 'error')
        return null
      }
    },

    async deleteBook(bookId) {
      const book = get().books.find((item) => item.id === bookId)
      try {
        await window.reader.library.deleteBook(bookId)
        set({ books: get().books.filter((item) => item.id !== bookId) })
        const session = get().session
        if (session && session.book.id === bookId) {
          set({ session: null, view: 'shelf' })
        }
        // 合集里的成员引用也要清
        const collections = await window.reader.collections.list()
        set({ collections })
        get().pushToast(`已删除「${book?.title ?? '这本书'}」`, 'success')
      } catch (error) {
        get().pushToast(errorText(error, '删除失败'), 'error')
      }
    },

    async deleteBooks(bookIds) {
      const ids = [...new Set(bookIds)]
      if (ids.length === 0) return { deletedIds: [], failed: [] }
      try {
        const result = await window.reader.library.deleteBooks(ids)
        if (result.deletedIds.length > 0) {
          const removed = new Set(result.deletedIds)
          set({ books: get().books.filter((item) => !removed.has(item.id)) })
          const session = get().session
          if (session && removed.has(session.book.id)) {
            set({ session: null, view: 'shelf' })
          }
          const collections = await window.reader.collections.list()
          set({ collections })
        }
        return result
      } catch (error) {
        return {
          deletedIds: [],
          failed: ids.map((bookId) => ({
            bookId,
            title: get().books.find((item) => item.id === bookId)?.title ?? bookId,
            message: errorText(error, '批量删除失败')
          }))
        }
      }
    },

    async renameBook(bookId, newName) {
      try {
        const updated = await window.reader.library.renameBook(bookId, newName)
        if (updated !== null) {
          set({ books: get().books.map((item) => (item.id === bookId ? updated : item)) })
        }
        await get().refreshBooks()
        get().pushToast(`已重命名为「${newName}」`, 'success')
      } catch (error) {
        get().pushToast(errorText(error, '重命名失败'), 'error')
      }
    },

    async moveBook(bookId, destRelPath) {
      try {
        const updated = await window.reader.library.moveBook(bookId, destRelPath)
        if (updated !== null) {
          set({ books: get().books.map((item) => (item.id === bookId ? updated : item)) })
        }
        await get().refreshBooks()
        const label = destRelPath === '' ? '挂载根目录' : destRelPath
        get().pushToast(`已移动到「${label}」`, 'success')
      } catch (error) {
        get().pushToast(errorText(error, '移动失败'), 'error')
      }
    },

    async moveBooks(bookIds, destRelPath) {
      const ids = [...new Set(bookIds)]
      if (ids.length === 0) {
        return { moved: [], skipped: 0, failed: [], destination: destRelPath }
      }
      try {
        const result = await window.reader.library.moveBooks(ids, destRelPath)
        if (result.moved.length > 0) {
          // 路径变了 id 也变，局部替换对不上，直接重拉书库
          await get().refreshBooks()
          const collections = await window.reader.collections.list()
          set({ collections })
        }
        return result
      } catch (error) {
        const message = errorText(error, '批量移动失败')
        return {
          moved: [],
          skipped: 0,
          destination: destRelPath,
          failed: ids.map((bookId) => ({
            bookId,
            title: get().books.find((item) => item.id === bookId)?.title ?? bookId,
            message
          }))
        }
      }
    },

    setShelfView(mode) {
      // 切视图 = 换一套分组结构。标签筛选只在它自己的视图里有意义，
      // 跨视图留着它，下一个视图的书就被上一视图的筛选悄悄砍掉 ——
      // 合集视图最明显：合集成员被标签筛走，分组标题的计数就错了
      // （这正是「标签和合集多次点击互相串」的根因，见 docs/v6-ARCHITECTURE.md §4.9）。
      //
      // 同一次 set 里改两个字段：先改视图再清筛选的话，React 会多渲染一帧
      // 「新视图 + 旧筛选」的中间态，那一帧里分组标题就是错的。
      const changed = get().shelfView !== mode
      set(changed ? { shelfView: mode, activeTag: null } : { shelfView: mode })
      void window.reader.settings.set({ viewMode: mode })
    },

    setSortKey(key) {
      set({ sortKey: key })
      void window.reader.settings.set({ sortKey: key })
    },

    setSortDir(dir) {
      set({ sortDir: dir })
      void window.reader.settings.set({ sortDir: dir })
    },

    setSidebarCollapsed(collapsed) {
      set({ sidebarCollapsed: collapsed })
      void window.reader.settings.set({ sidebarCollapsed: collapsed })
    },

    updateSettings(patch) {
      // 先改内存再落盘：拖缩放滑杆这类高频操作，等 IPC 往返再渲染会明显掉帧。
      // 返回 Promise 只给「改完必须立刻重扫」这类顺序敏感操作（目录名正则）；
      // 其它调用方照旧不 await，落盘失败也不弹错 —— 偏好不是数据。
      set((state) => ({ ...state, ...patch }))
      return window.reader.settings.set(patch).then(() => undefined).catch(() => undefined)
    },

    setBookCardScale(scale) {
      // 归一化在 store 里做一次：滑杆给的已经是 5 的倍数，但设置文件可能被手改。
      // 用 core 的 clampShelfScale（夹紧 + 吸附步进），保证「存进去的一定是滑杆能拖出来的值」。
      const next = clampShelfScale(scale)
      set({ shelfCardScale: next })
      ensureBookCardScaleUnloadHook()
      pendingBookCardScale = next
      if (bookCardScaleTimer !== null) window.clearTimeout(bookCardScaleTimer)
      bookCardScaleTimer = window.setTimeout(() => {
        bookCardScaleTimer = null
        flushBookCardScale()
      }, BOOK_CARD_SCALE_PERSIST_DEBOUNCE_MS)
    },

    setCoverSizeMode(mode) {
      set({ coverSizeMode: mode })
      void window.reader.settings.set({ coverSizeMode: mode })
    },

    setPageTurnAnimation(mode) {
      set({ pageTurnAnimation: mode })
      void window.reader.settings.set({ pageTurnAnimation: mode })
    },

    setFolderCardCover(enabled) {
      set({ folderCardCover: enabled })
      void window.reader.settings.set({ folderCardCover: enabled })
    },

    setAutoReadEnabled(enabled) {
      set({ autoReadEnabled: enabled })
      void window.reader.settings.set({ autoReadEnabled: enabled })
    },

    setAutoReadComicInterval(ms) {
      // 归一化放在这里而不是调用方：输入框、滑杆、手改 settings.json 三条路径
      // 最终都要经过这里，保证内存与盘上是同一个值。
      const next = normalizeAutoReadInterval(ms, AUTO_READ_DEFAULT_COMIC_MS)
      set({ autoReadComicIntervalMs: next })
      void window.reader.settings.set({ autoReadComicIntervalMs: next })
    },

    setAutoReadNovelInterval(ms) {
      const next = normalizeAutoReadInterval(ms, AUTO_READ_DEFAULT_NOVEL_MS)
      set({ autoReadNovelIntervalMs: next })
      void window.reader.settings.set({ autoReadNovelIntervalMs: next })
    },

    setPanel(panel) {
      set({ panel })
    },

    setActiveTag(tagId) {
      set({ activeTag: tagId })
    },

    async refreshTags() {
      try {
        const tags = await window.reader.tags.list()
        set({ tags })
      } catch (error) {
        get().pushToast(errorText(error, '读取标签失败'), 'error')
      }
    },

    async createTag(name, parentId) {
      try {
        const tag = await window.reader.tags.create(name, parentId)
        if (tag === null) {
          get().pushToast('标签建不了：名字为空，或层级太深', 'error')
          return null
        }
        await get().refreshTags()
        return tag
      } catch (error) {
        get().pushToast(errorText(error, '创建标签失败'), 'error')
        return null
      }
    },

    async renameTag(tagId, name, parentId) {
      try {
        const tag = await window.reader.tags.rename(tagId, name, parentId)
        if (tag === null) {
          get().pushToast('改名失败：可能是同名，或会造成层级循环', 'error')
          return
        }
        await get().refreshTags()
      } catch (error) {
        get().pushToast(errorText(error, '标签改名失败'), 'error')
      }
    },

    async deleteTag(tagId) {
      try {
        await window.reader.tags.remove(tagId)
        await Promise.all([get().refreshTags(), get().refreshBooks()])
        get().pushToast('标签已删除', 'success')
      } catch (error) {
        get().pushToast(errorText(error, '删除标签失败'), 'error')
      }
    },

    async refreshCollections() {
      try {
        const collections = await window.reader.collections.list()
        set({ collections })
      } catch (error) {
        get().pushToast(errorText(error, '读取合集失败'), 'error')
      }
    },

    async createCollection(name, bookIds, rule, description) {
      try {
        const collection = await window.reader.collections.create(name, bookIds, rule, description)
        if (collection === null) {
          get().pushToast('合集建不了：名字不能为空', 'error')
          return null
        }
        await get().refreshCollections()
        get().pushToast(`已创建合集「${collection.name}」`, 'success')
        return collection
      } catch (error) {
        get().pushToast(errorText(error, '创建合集失败'), 'error')
        return null
      }
    },

    async updateCollection(collectionId, patch) {
      try {
        const updated = await window.reader.collections.update(collectionId, patch)
        if (updated === null) {
          get().pushToast('合集不存在', 'error')
          return
        }
        await get().refreshCollections()
      } catch (error) {
        get().pushToast(errorText(error, '更新合集失败'), 'error')
      }
    },

    async deleteCollection(collectionId) {
      try {
        await window.reader.collections.remove(collectionId)
        await get().refreshCollections()
        get().pushToast('合集已删除', 'success')
      } catch (error) {
        get().pushToast(errorText(error, '删除合集失败'), 'error')
      }
    },

    async saveProgress(bookId, pageIndex, pageCount) {
      const permille = permilleFromPage(pageIndex, pageCount)
      const progress = { permille, pageIndex, charOffset: 0, updatedAt: Date.now() }
      set({
        books: get().books.map((item) => (item.id === bookId ? { ...item, progress } : item)),
        // REQ-20：每次 progress.json 写入都重掷一次文件夹卡的随机封面
        coverRerollEpoch: get().coverRerollEpoch + 1
      })
      try {
        await window.reader.library.saveProgress(bookId, {
          permille,
          pageIndex,
          charOffset: 0
        })
      } catch {
        // 阅读进度属于「可丢」数据，静默失败，不打断阅读
      }
    },

    async saveNovelProgress(bookId, progress) {
      const next = { ...progress, updatedAt: Date.now() }
      set({
        books: get().books.map((item) => (item.id === bookId ? { ...item, progress: next } : item)),
        // REQ-20：小说进度同样写 progress.json，重掷口径一致
        coverRerollEpoch: get().coverRerollEpoch + 1
      })
      try {
        await window.reader.library.saveProgress(bookId, progress)
      } catch {
        // 阅读进度属于「可丢」数据，静默失败，不打断阅读
      }
    },

    pushToast(text, tone = 'info', actions) {
      toastSeed += 1
      const id = toastSeed
      set({ toasts: [...get().toasts, { id, text, tone, actions }] })
      window.setTimeout(() => {
        get().dismissToast(id)
      }, actions && actions.length > 0 ? 6000 : 3200)
    },

    dismissToast(id) {
      set({ toasts: get().toasts.filter((item) => item.id !== id) })
    }
  }
})
