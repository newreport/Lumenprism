/**
 * 主进程 / 预加载 / 渲染进程三方共用的 IPC 契约。
 * 任何一端想加能力，先改这里，再改两侧实现 —— 不允许出现「隐式字段」。
 */
import type {
  AccentId,
  AppTheme,
  BookFormat,
  BookItem,
  BookmarkToggle,
  BookKind,
  BookMetaPatch,
  BookProgress,
  Collection,
  CollectionRule,
  ContinuousScope,
  CoverSizeMode,
  DirectoryLayout,
  ImportEntryResult,
  ImportSummary,
  NovelBlock,
  NovelChapterMeta,
  NovelDirection,
  PageBookmark,
  PageTurnAnimation,
  ReaderDirection,
  RemoteMountConfig,
  RemoteProbeResult,
  ScanProgress,
  ScanResult,
  ShelfSortKey,
  ShelfViewMode,
  SortDirection,
  SourceRecord,
  TagNode
} from '@reader/core'
import type { Locale } from './i18n/types'
import type {
  PluginConfigValue,
  PluginDetail,
  PluginInvokeResult,
  PluginListItem,
  PluginPermission
} from './pluginApi'

/** 批量文件操作里单本失败的原因；title 是给用户看的书名，不是 id。 */
export interface BatchFileOpFailure {
  bookId: string
  title: string
  message: string
}

/** 批量删除结果：磁盘删成功的 id 才进 deletedIds，失败逐本报，不假装全成功。 */
export interface BatchDeleteResult {
  deletedIds: string[]
  failed: BatchFileOpFailure[]
}

/** 批量移动结果：id 会随路径变化，moved 里是重建后的新条目。 */
export interface BatchMoveResult {
  moved: BookItem[]
  /** 本来就已在目标目录、没有产生磁盘操作的书数 */
  skipped: number
  failed: BatchFileOpFailure[]
  destination: string
}

export const IPC = {
  sourcesList: 'sources:list',
  sourcesMountLocal: 'sources:mount-local',
  sourcesMountRemote: 'sources:mount-remote',
  sourcesTestRemote: 'sources:test-remote',
  sourcesTestSource: 'sources:test-source',
  sourcesUpdateRemote: 'sources:update-remote',
  sourcesRemove: 'sources:remove',

  libraryList: 'library:list',
  libraryScan: 'library:scan',
  libraryPauseScan: 'library:pause-scan',
  libraryResumeScan: 'library:resume-scan',
  librarySetKind: 'library:set-kind',
  librarySetKinds: 'library:set-kinds',
  libraryClearKind: 'library:clear-kind',
  librarySetMeta: 'library:set-meta',
  librarySaveProgress: 'library:save-progress',
  libraryGet: 'library:get',
  libraryRescanAll: 'library:rescan-all',
  libraryDeleteBook: 'library:delete-book',
  libraryDeleteBooks: 'library:delete-books',
  libraryRenameBook: 'library:rename-book',
  libraryMoveBook: 'library:move-book',
  libraryMoveBooks: 'library:move-books',
  librarySetFavorite: 'library:set-favorite',
  librarySetFavorites: 'library:set-favorites',

  tagsList: 'tags:list',
  tagsCreate: 'tags:create',
  tagsRename: 'tags:rename',
  tagsDelete: 'tags:delete',

  collectionsList: 'collections:list',
  collectionsCreate: 'collections:create',
  collectionsUpdate: 'collections:update',
  collectionsDelete: 'collections:delete',

  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  cacheInfo: 'cache:info',
  cacheChoose: 'cache:choose',
  cacheMove: 'cache:move',
  cacheClear: 'cache:clear',

  pagesOpen: 'pages:open',
  pagesGet: 'pages:get',
  pagesFile: 'pages:file',
  /** 按书的页书签：读列表 / 切换某一页 */
  bookmarksList: 'bookmarks:list',
  bookmarksToggle: 'bookmarks:toggle',
  coverUrl: 'cover:url',
  coverEnsure: 'cover:ensure',
  coverSave: 'cover:save',
  /** 弹系统图片选择器设为自定义封面；用户取消返回 null */
  coverPickCustom: 'cover:pick-custom',
  /** 恢复原封面（删自定义文件，不碰挂载源） */
  coverResetCustom: 'cover:reset-custom',

  novelOpen: 'novel:open',
  novelChapter: 'novel:chapter',
  novelResource: 'novel:resource',

  dataInfo: 'data:info',
  dataChooseLocation: 'data:choose-location',
  dataMigrate: 'data:migrate',
  dataRelaunch: 'data:relaunch',
  dataMigrationProgress: 'data:migration-progress',
  /** 用系统文件管理器打开一个目录（数据位置 / 缓存目录卡片用） */
  openFolder: 'system:open-folder',
  /** 拖拽导入：把文件 / 文件夹拷进本地书库目录并重扫 */
  libraryImport: 'library:import',
  /** 运行日志：看尾部 / 导出 / 清空 / 渲染进程代写 */
  logTail: 'log:tail',
  logExport: 'log:export',
  logClear: 'log:clear',
  logDir: 'log:dir',
  logWrite: 'log:write',

  scanProgressEvent: 'scan:progress',

  // ── 插件（v6）──
  //
  // 通道值一律 `plugins:` 前缀：渲染层的日志、抓包、错误上报都靠前缀区分是谁在调。
  // 改这里的任何一个字符串都要同时改 main/plugins/ipc.ts 与 preload/index.ts，
  // 少改一处就是"调用无响应"（ipcRenderer.invoke 对未注册通道会一直挂住）。
  plugins: {
    list: 'plugins:list',
    detail: 'plugins:detail',
    setEnabled: 'plugins:set-enabled',
    setSetting: 'plugins:set-setting',
    grant: 'plugins:grant',
    reload: 'plugins:reload',
    acknowledgeTrust: 'plugins:acknowledge-trust',
    invoke: 'plugins:invoke',
    openDir: 'plugins:open-dir'
  },

  windowMinimize: 'window:minimize',
  windowToggleMaximize: 'window:toggle-maximize',
  windowClose: 'window:close',
  windowSetThemeSource: 'window:set-theme-source',
  windowToggleFullScreen: 'window:toggle-fullscreen',
  windowIsFullScreen: 'window:is-fullscreen'
} as const

/** 打开一本书后拿到的容器信息，渲染进程据此选择渲染内核。 */
export interface OpenBookResult {
  bookId: string
  format: BookFormat
  kind: BookKind
  pageCount: number
  /** true 表示渲染进程需要整包取回（PDF），false 表示按页 IPC 取 */
  needsWholeFile: boolean
}

export interface PagePayload {
  data: Uint8Array
  mediaType: string
}

/** 小说打开结果：只带目录与元信息，章节正文按需再取。 */
export interface NovelOpenResult {
  bookId: string
  format: BookFormat
  title: string
  author: string | null
  chapters: NovelChapterMeta[]
  charCount: number | null
  encoding: string | null
}

export interface NovelChapterResult {
  index: number
  title: string
  blocks: NovelBlock[]
  charCount: number
}

/**
 * 数据根是按哪条规则定下来的（与主进程 store/dataRoot.ts 的解析优先级一一对应）：
 *  - env：环境变量 LUMENPRISM_DATA_DIR 强制指定
 *  - portable-pointer：程序目录下的 bootstrap.json 指定
 *  - legacy-pointer：userData 下的旧 bootstrap.json 指定（存量用户）
 *  - portable-default：默认就在程序目录下的 data/
 *  - userdata-default：无程序目录（或程序目录不可写）时用 userData
 */
export type DataRootSource =
  | 'env'
  | 'portable-pointer'
  | 'legacy-pointer'
  | 'portable-default'
  | 'userdata-default'

/** 本地数据位置与占用。设置页据此展示「数据库在哪」。 */
export interface DataLocationInfo {
  /** 当前实际生效的数据根目录 */
  dataDir: string
  /** 当前生效的指针文件路径（迁移时只改它） */
  configPath: string
  /** 未自定义时的默认位置（有程序目录时是 `<程序目录>\data`） */
  defaultDir: string
  /** 是否使用了自定义目录 */
  isCustom: boolean
  /** 当前数据根是怎么定下来的 */
  source: DataRootSource
  /** 便携默认位置 `<程序目录>\data`；无法判定程序目录时为 null */
  portableDir: string | null
  /** 便携指针文件 `<程序目录>\bootstrap.json`；无程序目录时 null */
  portableConfigPath: string | null
  /** library.json 的快照版本 */
  schemaVersion: number
  bookCount: number
  sourceCount: number
  coverCount: number
  coverBytes: number
  /** 数据根目录总占用（含封面、日志） */
  totalBytes: number
  /** 书库文件本体：按书目记录的大小汇总（含远程源的书） */
  libraryBytes: number
  /** SQLite 数据库本体 + WAL */
  databaseBytes: number
  /** backups 目录 */
  backupBytes: number
  /** 上次迁移的来源目录，可提示用户手动清理 */
  migratedFrom: string | null
  /** 旧目录是否真的还存在（已手动清掉就不要再提示） */
  migratedFromExists: boolean
  /** 解析数据根时的异常提示（指针目标不可用、程序目录不可写…）；正常为 null */
  warning: string | null
}

export interface MigrationProgress {
  phase: 'preparing' | 'copying' | 'verifying' | 'switching' | 'done' | 'failed'
  copiedFiles: number
  totalFiles: number
  copiedBytes: number
  totalBytes: number
  currentFile: string
  message?: string
}

export interface MigrationResult {
  ok: boolean
  /** 迁移后新的数据根目录 */
  dataDir: string
  copiedFiles: number
  copiedBytes: number
  /** 旧的 library.json 备份位置（迁移前自动留档） */
  backupFile: string | null
  warnings: string[]
}

/**
 * 插件子系统的渲染层入口（PRD REQ-11 / REQ-13）。
 *
 * 为什么 `invoke` 单独设计成「返回结果对象」而不是「抛异常」：调用方是阅读器，
 * 它要根据失败原因决定是"回落原图（插件炸了）"还是"提示去授权（没权限）"还是
 * "把开关关掉（插件被禁用）"。异常穿过 IPC 只剩一条字符串，判断不了。
 *
 * ⚠️ `payload` 可能是 `Uint8Array`（整页图片字节），preload 必须**原样透传** ——
 * 一旦 JSON 化就会变成 `{"0":137,...}` 这种对象，插件侧再也解不出图。
 */
export interface PluginsApi {
  list(): Promise<PluginListItem[]>
  detail(id: string): Promise<PluginDetail | null>
  setEnabled(id: string, enabled: boolean): Promise<PluginDetail | null>
  setSetting(id: string, key: string, value: PluginConfigValue): Promise<PluginDetail | null>
  grant(
    id: string,
    permission: PluginPermission,
    decision: 'allow' | 'deny'
  ): Promise<PluginDetail | null>
  reload(): Promise<PluginListItem[]>
  acknowledgeTrust(id: string): Promise<PluginDetail | null>
  invoke(id: string, command: string, payload: unknown): Promise<PluginInvokeResult>
  /**
   * 在系统文件管理器里打开插件根目录（`<数据目录>/plugins`）。
   *
   * **不接受任何参数**，这是刻意的：路径由主进程自己算，调用方连"指定一个目录"的能力都没有。
   * 一旦这里能传参，这条通道就变成"任意目录打开"能力 —— 那比"用户找不到插件目录"危险得多。
   */
  openDir(): Promise<PluginOpenDirResult>
}

/**
 * 「打开插件目录」的结果。
 *
 * 为什么要把绝对路径带回来（而不是只返回成功/失败）：打不开时（Linux 缺 xdg-open、
 * 文件管理器被策略禁掉）用户手里得有一条**可走的路**，直接告诉他路径比让他去翻
 * 「数据与缓存」栏强。这与 DataSection 已经把数据目录路径展示给用户是同一口径 ——
 * 渲染层持有绝对路径本身不是问题，问题只是**不能**把它当作可以传播给别的进程的输入。
 */
export interface PluginOpenDirResult {
  /** 系统是否真的把目录打开了。false 时界面应显示 `path` 让用户手动前往。 */
  ok: boolean
  /** 插件根目录的绝对路径（已确保存在）。 */
  path: string
}

/** 一次拖拽导入的结果。 */
export interface ImportResult {
  sourceId: string
  targetDir: string
  entries: ImportEntryResult[]
  summary: ImportSummary
  /** 有文件真正拷进去时才会重扫；没拷就是 null */
  scan: ScanResult | null
}

/** preload 通过 contextBridge 暴露为 window.reader */
export interface ReaderApi {
  sources: {
    list(): Promise<SourceRecord[]>
    /** 弹系统目录选择器；用户取消返回 null */
    mountLocal(): Promise<SourceRecord | null>
    /** 挂载 SMB / FTP / WebDAV；连接失败时抛可读的中文错误 */
    mountRemote(config: RemoteMountConfig): Promise<SourceRecord>
    /** 挂载前自检：列一次根目录，验证地址、凭据与权限 */
    testRemote(config: RemoteMountConfig): Promise<RemoteProbeResult>
    /** 挂载后自检：用已保存的凭据重连并列出根目录 */
    testSource(sourceId: string): Promise<RemoteProbeResult>
    /**
     * 修改已挂载的远程源（地址 / 主机 / 端口 / 路径 / 显示名）。
     * 协议不可改；成功后该源旧索引会被清空并自动重扫。留空用户名/密码 = 沿用已存凭据。
     */
    updateRemote(sourceId: string, config: RemoteMountConfig): Promise<SourceRecord>
    remove(sourceId: string): Promise<void>
  }
  library: {
    list(): Promise<BookItem[]>
    scan(sourceId: string): Promise<ScanResult>
    /** 暂停扫描：已识别书目已落库，可立即阅读；不重新遍历目录树即可恢复 */
    pauseScan(sourceId: string): Promise<boolean>
    resumeScan(sourceId: string): Promise<boolean>
    rescanAll(): Promise<ScanResult[]>
    get(bookId: string): Promise<BookItem | null>
    /** 人工改判，写入覆盖表，此后自动判定不再覆盖 */
    setKind(bookId: string, kind: BookKind): Promise<BookItem | null>
    /** 批量改判：书架多选后一次写成，避免 N 本发 N 次 IPC */
    setKinds(bookIds: string[], kind: BookKind): Promise<BookItem[]>
    /** 撤销人工改判，回到自动判定结果 */
    clearKind(bookId: string): Promise<BookItem | null>
    /** 编辑标签 / 作者 / 系列 / 卷号；写进 meta 覆盖表，扫描不冲掉 */
    setMeta(bookId: string, patch: BookMetaPatch): Promise<BookItem | null>
    saveProgress(bookId: string, progress: Omit<BookProgress, 'updatedAt'>): Promise<void>
    /** 删除磁盘文件并从书库移除 */
    deleteBook(bookId: string): Promise<BookItem | null>
    /** 批量删除：逐本删磁盘文件，部分失败如实返回 */
    deleteBooks(bookIds: string[]): Promise<BatchDeleteResult>
    /** 同一层内改名，保留进度与元信息 */
    renameBook(bookId: string, newName: string): Promise<BookItem | null>
    /** 移到同一挂载点的另一个目录（空串 = 挂载根） */
    moveBook(bookId: string, destRelPath: string): Promise<BookItem | null>
    /** 批量移动：只允许同一挂载源，跨源在动手前就拒绝 */
    moveBooks(bookIds: string[], destRelPath: string): Promise<BatchMoveResult>
    /** 收藏 / 取消收藏；返回更新后的书 */
    setFavorite(bookId: string, favorite: boolean): Promise<BookItem | null>
    /** 批量收藏 / 取消收藏；返回实际变更的书 */
    setFavorites(bookIds: string[], favorite: boolean): Promise<BookItem[]>
    /**
     * 拖拽导入：把一组绝对路径拷进本地书库目录并重扫。
     * `targetSourceId` 不传就用第一个本地源；没有本地源时抛可读的中文错误。
     */
    importPaths(paths: string[], targetSourceId?: string): Promise<ImportResult>
    onScanProgress(listener: (progress: ScanProgress) => void): () => void
  }
  tags: {
    list(): Promise<TagNode[]>
    /**
     * 建标签；parentId 为 null 建顶级。
     * 同父同名时**返回已存在的那个节点**（幂等），null 只表示名字为空或层级太深。
     */
    create(name: string, parentId: string | null): Promise<TagNode | null>
    /** 改名 / 改层级；会造成同名或环时返回 null */
    rename(tagId: string, name: string, parentId?: string | null): Promise<TagNode | null>
    /** 删标签；子标签提升到被删标签的父级 */
    remove(tagId: string): Promise<boolean>
  }
  collections: {
    list(): Promise<Collection[]>
    /** 建合集；bookIds 可跨源、可混搭漫画与小说；parentId 为 null 建顶级 */
    create(
      name: string,
      bookIds: string[],
      rule?: CollectionRule | null,
      description?: string | null,
      parentId?: string | null
    ): Promise<Collection | null>
    update(
      collectionId: string,
      patch: {
        name?: string
        description?: string | null
        bookIds?: string[]
        rule?: CollectionRule | null
        /** 改层级；null = 提到顶级。成环 / 超深时返回 null */
        parentId?: string | null
      }
    ): Promise<Collection | null>
    remove(collectionId: string): Promise<boolean>
  }
  settings: {
    get(): Promise<AppSettingsPayload>
    /** 局部更新；cacheDir 变更后需要调用 cache.move 搬迁已有缓存 */
    set(patch: Partial<AppSettingsPayload>): Promise<AppSettingsPayload>
  }
  cache: {
    /** 缓存目录的占用情况 */
    info(): Promise<CacheInfo>
    /** 选择新的缓存目录；用户取消返回 null */
    choose(): Promise<string | null>
    /** 搬迁缓存到新目录（复制 + 校验 + 切换） */
    move(targetDir: string): Promise<CacheMoveResult>
    /** 清空缓存（书库不受影响） */
    clear(): Promise<CacheInfo>
  }
  pages: {
    open(bookId: string): Promise<OpenBookResult>
    getPage(bookId: string, index: number): Promise<PagePayload>
    /** 仅 needsWholeFile 时调用（PDF） */
    getFile(bookId: string): Promise<Uint8Array>
  }
  /**
   * 页书签（PDF 先用，按书持久化到 SQLite，与进度同一口径的 0 起页索引）。
   * 一页最多一条：同一页再切一次就是移除。
   */
  bookmarks: {
    /** 某本书的全部书签（按页升序）；书不存在返回空数组 */
    list(bookId: string): Promise<PageBookmark[]>
    /**
     * 切换某一页的书签，返回切换后的完整列表。
     * `added === null` 表示到了单本上限没加上。
     */
    toggle(bookId: string, pageIndex: number, title?: string): Promise<BookmarkToggle>
  }
  novel: {
    open(bookId: string): Promise<NovelOpenResult>
    chapter(bookId: string, index: number): Promise<NovelChapterResult>
    /** 章节内嵌图片；不存在返回 null */
    resource(bookId: string, name: string): Promise<PagePayload | null>
  }
  covers: {
    /** 书架上卡片进入视口时调用：缺封面才抽取并落盘，返回是否已有封面 */
    ensure(bookId: string): Promise<boolean>
    /** 渲染进程渲染出的封面（PDF 首页）回存，主进程统一转成缩略图 */
    save(bookId: string, data: Uint8Array, mediaType: string): Promise<void>
    /** 选一张本地图片当封面；用户取消返回 null */
    pickCustom(bookId: string): Promise<BookItem | null>
    /** 恢复原封面；返回更新后的书 */
    resetCustom(bookId: string): Promise<BookItem | null>
  }
  data: {
    info(): Promise<DataLocationInfo>
    /** 选择新的数据目录；用户取消返回 null */
    chooseLocation(): Promise<string | null>
    /** 把书库与封面迁移到新目录；成功后需要重启生效 */
    migrate(targetDir: string): Promise<MigrationResult>
    relaunch(): Promise<void>
    onMigrationProgress(listener: (progress: MigrationProgress) => void): () => void
  }
  /** 封面图 URL：注册的 lpcover:// 协议，直接塞 <img src> */
  coverUrl(bookId: string): string
  system: {
    /** 用系统文件管理器打开目录；路径必须是已存在的目录 */
    openFolder(path: string): Promise<void>
  }
  /**
   * 拖进窗口的 File → 磁盘上的绝对路径。
   * Electron 32 起 `File.path` 被移除，只能经 preload 的 webUtils 取；渲染进程自己拿不到。
   */
  pathForFile(file: File): string
  /** 运行日志（主进程落盘，渲染进程的报错也汇进去） */
  logs: {
    /** 最近 n 行（最多 500），新的在后面 */
    tail(lines: number): Promise<string[]>
    /** 把当前日志文件另存到用户选的位置；用户取消返回 null */
    exportToFile(): Promise<string | null>
    clear(): Promise<void>
    /** 日志目录（「打开目录」用） */
    dir(): Promise<string>
    /** 渲染进程代写一条：console.error / 未捕获异常 / 未处理的 Promise 拒绝 */
    write(level: 'info' | 'warn' | 'error', message: string): void
  }
  /** 插件：清单 / 启停 / 设置 / 授权 / 命令调用 */
  plugins: PluginsApi
  window: {
    minimize(): void
    toggleMaximize(): void
    close(): void
    /**
     * 把明暗同步给 Electron 的 `nativeTheme.themeSource`：窗口边框、系统滚动条、
     * 以及渲染层里的 `prefers-color-scheme` 媒体查询才会跟着应用外观走，
     * 否则纯黑界面配一条系统浅色滚动条。跟随系统时传 `system`，
     * 媒体查询才会回到真实系统值（之前手动选过深色的话它会被钉在 dark）。
     */
    setThemeSource(source: 'light' | 'dark' | 'system'): void
    /** 切换全屏，返回切换后的全屏状态 */
    toggleFullScreen(): Promise<boolean>
    isFullScreen(): Promise<boolean>
  }
  platform: NodeJS.Platform | 'web'
}

/** 设置项（与主进程 settingsStore 的 AppSettings 对应） */
export interface AppSettingsPayload {
  /** 缓存目录绝对路径；null = 用默认位置 */
  cacheDir: string | null
  viewMode: ShelfViewMode
  sortKey: ShelfSortKey
  sortDir: SortDirection
  sidebarCollapsed: boolean

  // ── v6 新增：必须与主进程 AppSettings **逐字段一致** ──
  //
  // 这是三方契约（main / preload / renderer）：漏一个字段，IPC 那一侧就会
  // 静默丢掉这个值 —— 没有报错、没有日志，只是「改了不生效」。
  /** 界面语言 */
  locale: Locale
  /** 目录视图内的呈现方式 */
  directoryLayout: DirectoryLayout
  /** 漫画缩放倍率 0.6~2.0（与主进程 AppSettings 一致） */
  readerZoom: number
  /** 漫画阅读方向 */
  comicDirection: ReaderDirection
  /** 小说排版方向 */
  novelDirection: NovelDirection
  /** 小说字号（px）12~40（与主进程 AppSettings 一致） */
  novelFontSize: number
  /** 小说主题 */
  novelTheme: 'light' | 'sepia' | 'dark'
  /** 左右翻页动画；ttb 上下滚动不使用 */
  pageTurnAnimation: PageTurnAnimation

  // ── M2 新增：同样必须与主进程 AppSettings 逐字段一致 ──
  /** 分组折叠记忆：键 `${viewMode}::${groupKey}` → true */
  groupCollapse: Record<string, boolean>
  /** 跨本连续阅读范围：group（仅同分组，默认）/ queue（整个队列） */
  continuousScope: ContinuousScope

  // ── REQ-17 / REQ-18 / REQ-20 / REQ-21 新增：同样必须与主进程 AppSettings 逐字段一致 ──
  /**
   * 书架卡片大小（百分比，50–200，步长 5，默认 100）。
   * 键名是 `shelfCardScale`（PRD REQ-17.2.9 / §7 A6），不是早期的 `bookCardScale`。
   */
  shelfCardScale: number
  /** 封面尺寸模式：uniform（统一大小，默认）/ firstPage（按第一页大小） */
  coverSizeMode: CoverSizeMode
  /** 目录卡是否使用组内随机封面（REQ-20）；false = 只画文件夹图标 */
  folderCardCover: boolean
  /** 自动阅读总开关（REQ-21）；每本覆盖只在会话内叠加，不落盘 */
  autoReadEnabled: boolean
  /** 漫画自动翻页间隔（整数毫秒，1000–60000） */
  autoReadComicIntervalMs: number
  /** 小说自动滚动间隔（整数毫秒，1000–60000） */
  autoReadNovelIntervalMs: number
  /**
   * 目录名正则（用户自定义）。空串 = 关闭识别。
   *
   * 命名捕获组见 core 的 `parseFolderName`：status / author1…author9 /
   * title / series / seriesIndex。扫描时从「书的原始目录名」解析，
   * 结果落到 BookItem 的 status / author / series / title。
   */
  folderNamePattern: string

  // ── 主题：同样必须与主进程 AppSettings 逐字段一致 ──
  /** 应用外观：light / dark / black（OLED 纯黑）/ system（跟随系统） */
  appTheme: AppTheme
  /** 主题色预设 id（core 的 ACCENTS，共 10 套） */
  accentColor: AccentId
  /** 漫画暖色滤镜强度 0–100；0 = 不滤镜 */
  comicWarmth: number
  /** 漫画亮度百分比 60–100 */
  comicBrightness: number
}

/** 缓存目录的占用情况 */
export interface CacheInfo {
  cacheDir: string
  coversDir: string
  remoteDir: string
  isCustom: boolean
  source: 'env' | 'settings' | 'default'
  fileCount: number
  totalBytes: number
  warning: string | null
}

/** 缓存搬迁结果 */
export interface CacheMoveResult {
  ok: boolean
  cacheDir: string
  copiedFiles: number
  copiedBytes: number
  warnings: string[]
}
