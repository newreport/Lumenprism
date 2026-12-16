/**
 * 主进程 / 预加载 / 渲染进程三方共用的 IPC 契约。
 * 任何一端想加能力，先改这里，再改两侧实现 —— 不允许出现「隐式字段」。
 */
import type {
  AccentId,
  Annotation,
  AnnotationDraft,
  AnnotationExportFormat,
  AnnotationPatch,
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
  ExplodedGroupBy,
  ImportEntryResult,
  ImportSummary,
  LibraryHealthReport,
  NovelBlock,
  NovelChapterMeta,
  NovelDirection,
  NovelOverlayCue,
  OpdsEntry,
  OpdsFeed,
  PageBookmark,
  PageTurnAnimation,
  PdfMark,
  PdfPagePlan,
  ReaderDirection,
  ReaderTextRules,
  RemoteMountConfig,
  RemoteProbeResult,
  ScanProgress,
  ScanResult,
  ShelfFormat,
  ShelfSceneQuality,
  ShelfSortKey,
  SortDirection,
  SourceRecord,
  SyncMergeStats,
  TagNode
} from '@reader/core'
import type { Locale } from './i18n/types'
import type {
  PluginCatalogSource,
  PluginConfigValue,
  PluginDetail,
  PluginInvokeResult,
  PluginListItem,
  PluginPermission
} from './pluginApi'
import type { PluginThemeEntry } from './pluginApi/theme'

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
  /** 按 id 取一批书（扫描增量刷新，不重拉整库） */
  libraryRows: 'library:rows',
  libraryScan: 'library:scan',
  libraryPauseScan: 'library:pause-scan',
  libraryResumeScan: 'library:resume-scan',
  librarySetKind: 'library:set-kind',
  librarySetKinds: 'library:set-kinds',
  libraryClearKind: 'library:clear-kind',
  librarySetMeta: 'library:set-meta',
  librarySaveProgress: 'library:save-progress',
  libraryGet: 'library:get',
  libraryHealth: 'library:health',
  /** 在资源管理器里定位单本书（体检页每行「所在目录」） */
  libraryRevealBook: 'library:reveal-book',
  libraryRescanAll: 'library:rescan-all',
  libraryDeleteBook: 'library:delete-book',
  libraryDeleteBooks: 'library:delete-books',
  libraryRenameBook: 'library:rename-book',
  libraryMoveBook: 'library:move-book',
  libraryMoveBooks: 'library:move-books',
  librarySetFavorite: 'library:set-favorite',
  librarySetFavorites: 'library:set-favorites',
  /** B9：归档 / 评分 / 书评 / 阅读状态 / 手动排序 / 批量打标签 / 标签合并 */
  librarySetArchived: 'library:set-archived',
  librarySetArchivedMany: 'library:set-archived-many',
  librarySetTagOnBooks: 'library:set-tag-on-books',
  libraryReorder: 'library:reorder',
  tagsMerge: 'tags:merge',
  /** B9：全库全文检索 */
  librarySearchAll: 'library:search-all',
  librarySearchCancel: 'library:search-cancel',
  librarySearchProgress: 'library:search-progress',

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
  pagesSizes: 'pages:sizes',
  pagesFile: 'pages:file',
  pdfMarksLoad: 'pdf:marks-load',
  pdfMarksSave: 'pdf:marks-save',
  pdfExportOrganized: 'pdf:export-organized',
  pdfExportAnnotated: 'pdf:export-annotated',
  pdfExportMarkdown: 'pdf:export-markdown',
  pdfOptimize: 'pdf:optimize',
  pdfImageBegin: 'pdf:image-begin',
  pdfImageWrite: 'pdf:image-write',
  pdfImageFinish: 'pdf:image-finish',
  pdfImageAbort: 'pdf:image-abort',
  pdfInsertPick: 'pdf:insert-pick',
  pdfInsertApply: 'pdf:insert-apply',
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
  novelBookText: 'novel:book-text',
  novelResource: 'novel:resource',
  novelSearch: 'novel:search',
  novelSearchCancel: 'novel:search-cancel',
  novelSearchProgress: 'novel:search-progress',

  aiStatus: 'ai:status',
  aiSetKey: 'ai:set-key',
  aiClearKey: 'ai:clear-key',
  aiComplete: 'ai:complete',
  aiCancel: 'ai:cancel',

  translationGet: 'translation:get',
  translationPutChapter: 'translation:put-chapter',
  translationClear: 'translation:clear',

  fontsList: 'fonts:list',
  fontsImport: 'fonts:import',
  fontsRemove: 'fonts:remove',

  comicOcr: 'comic:ocr',

  dictionaryStatus: 'dictionary:status',
  dictionaryChooseDir: 'dictionary:choose-dir',
  dictionaryRefresh: 'dictionary:refresh',
  dictionaryLookup: 'dictionary:lookup',

  appLockStatus: 'app-lock:status',
  appLockSetup: 'app-lock:setup',
  appLockChange: 'app-lock:change',
  appLockDisable: 'app-lock:disable',
  appLockLock: 'app-lock:lock',
  appLockUnlock: 'app-lock:unlock',

  annotationsList: 'annotations:list',
  annotationsAll: 'annotations:all',
  annotationsCreate: 'annotations:create',
  annotationsUpdate: 'annotations:update',
  annotationsRemove: 'annotations:remove',
  annotationsExport: 'annotations:export',

  // ── B12：听书与互操作 ──────────────────────────────────────────────
  audioList: 'audio:list',
  audioAdd: 'audio:add',
  audioRemove: 'audio:remove',
  audioUpdate: 'audio:update',
  ttsStatus: 'tts:status',
  ttsSynthesize: 'tts:synthesize',
  ttsSetKey: 'tts:set-key',
  ttsClearKey: 'tts:clear-key',
  opdsServerStatus: 'opds-server:status',
  opdsServerStart: 'opds-server:start',
  opdsServerStop: 'opds-server:stop',
  opdsServerSetPassword: 'opds-server:set-password',
  opdsServerClearPassword: 'opds-server:clear-password',

  // ── 局域网 Web 访问（浏览器与桌面端同一套界面）────────────────────────
  webServerStatus: 'web-server:status',
  webServerStart: 'web-server:start',
  webServerStop: 'web-server:stop',
  webServerRegenerateToken: 'web-server:regenerate-token',
  notesChooseObsidianDir: 'notes:choose-obsidian-dir',
  notesExportObsidian: 'notes:export-obsidian',
  notesExportNotion: 'notes:export-notion',
  notesSetNotionToken: 'notes:set-notion-token',
  notesClearNotionToken: 'notes:clear-notion-token',

  // ── OPDS / Komga / Kavita 网络书库（B2）──────────────────────────────
  catalogsList: 'catalogs:list',
  catalogsAdd: 'catalogs:add',
  catalogsRemove: 'catalogs:remove',
  catalogsBrowse: 'catalogs:browse',
  catalogsSearch: 'catalogs:search',
  catalogsImage: 'catalogs:image',
  catalogsPrepareRead: 'catalogs:prepare-read',
  catalogsCached: 'catalogs:cached',
  catalogsOpenCached: 'catalogs:open-cached',
  catalogsReadProgressEvent: 'catalogs:read-progress',

  downloadsList: 'downloads:list',
  downloadsEnqueue: 'downloads:enqueue',
  downloadsPause: 'downloads:pause',
  downloadsResume: 'downloads:resume',
  downloadsRetry: 'downloads:retry',
  downloadsCancel: 'downloads:cancel',
  downloadsProgressEvent: 'downloads:progress',

  dataInfo: 'data:info',
  dataChooseLocation: 'data:choose-location',
  dataMigrate: 'data:migrate',
  dataRelaunch: 'data:relaunch',
  dataMigrationProgress: 'data:migration-progress',
  dataBackupCreate: 'data:backup-create',
  dataBackupList: 'data:backup-list',
  dataBackupRestore: 'data:backup-restore',
  dataBackupDelete: 'data:backup-delete',
  dataBackupReveal: 'data:backup-reveal',
  dataSnapshotUpload: 'data:snapshot-upload',
  dataSnapshotRemoteList: 'data:snapshot-remote-list',
  dataSnapshotDownload: 'data:snapshot-download',
  dataSnapshotPrune: 'data:snapshot-prune',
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
  /** 关于与更新：查 GitHub Releases（公开接口）/ 打开发布页 / 读产品版本 */
  appVersion: 'app:version',
  updateCheck: 'update:check',
  updateOpenReleases: 'update:open-releases',

  syncStatus: 'sync:status',
  syncRun: 'sync:run',
  syncTest: 'sync:test',
  syncSaveCredential: 'sync:save-credential',
  syncClearCredential: 'sync:clear-credential',

  readingStats: 'reading:stats',
  readingBookTotals: 'reading:book-totals',
  readingSessions: 'reading:sessions',
  readingRecordSession: 'reading:record-session',
  readingGoal: 'reading:goal',
  readingSetGoal: 'reading:set-goal',
  readingAchievements: 'reading:achievements',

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
    catalogSources: 'plugins:catalog-sources',
    themes: 'plugins:themes',
    openDir: 'plugins:open-dir'
  },

  windowMinimize: 'window:minimize',
  windowToggleMaximize: 'window:toggle-maximize',
  windowClose: 'window:close',
  windowSetThemeSource: 'window:set-theme-source',
  windowToggleFullScreen: 'window:toggle-fullscreen',
  windowIsFullScreen: 'window:is-fullscreen',
  /** 主进程 → 渲染层：托盘菜单「设置…」，窗口已被 show/focus，渲染层跳到设置页 */
  windowOpenSettings: 'window:open-settings'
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

/** 漫画页的像素尺寸；只用于排版宽高比，不参与渲染。 */
export interface ComicPageSize {
  width: number
  height: number
}

/** PDF 导出副本的结果；原文件从不改写。 */
export interface PdfExportResult {
  path: string
  fileName: string
  pageCount: number
  sizeBytes: number
}

/** B10：PDF 文本导出 Markdown 的结果。 */
export interface PdfTextExportResult {
  path: string
  fileName: string
  pageCount: number
  charCount: number
  truncated: boolean
  sizeBytes: number
}

/** B10：PDF 保守重写（对象流压缩）的结果。 */
export interface PdfOptimizeResult extends PdfExportResult {
  originalBytes: number
  savedBytes: number
  savedPercent: number
  /** pdf-lib 不做线性化；这里固定 false，避免 UI 把重写说成 linearized。 */
  linearized: false
}

export interface PdfImageExportStart {
  token: string
  /** 本次导出的子目录（只在数据根 exports/ 下） */
  dir: string
}

export interface PdfImageExportFinish {
  dir: string
  files: string[]
  pageCount: number
}

export interface PdfInsertPick {
  token: string
  name: string
  kind: 'pdf' | 'image'
  /** PDF 的总页数；图片为 null */
  pageCount: number | null
}

export interface PdfInsertResult extends PdfExportResult {
  insertedPages: number
  sourceName: string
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
  /** EPUB3 Media Overlays：有可播音频的章节号 */
  overlayChapters?: number[]
}

export interface NovelChapterResult {
  index: number
  title: string
  blocks: NovelBlock[]
  charCount: number
  /** EPUB3 Media Overlays；没有时省略，按纯文本阅读 */
  overlay?: NovelOverlayCue[]
}

/** 全书文本（B6 全书问答）：可能按上限截断，UI 必须在确认框里说明。 */
export interface NovelBookTextResult {
  text: string
  charCount: number
  chapters: number
  totalChapters: number
  truncated: boolean
}

/** 全书搜索命中的一处；offset 是章节扁平文本偏移，与标注锚点同口径。 */
export interface NovelSearchHit {
  chapterIndex: number
  chapterId: string
  chapterTitle: string
  offset: number
  length: number
  snippet: string
}

export interface NovelSearchResult {  query: string
  hits: NovelSearchHit[]
  /** 超过上限被截断时 true；UI 提示用户缩小关键词 */
  truncated: boolean
  /** 超过时间预算提前返回时 true；结果是部分的，UI 要明确提示 */
  timedOut: boolean
  /** 本次实际扫描的章节数 / 全书章节数 */
  scannedChapters: number
  totalChapters: number
  elapsedMs: number
}

/** 搜索进度（主进程 → 发起搜索的 webContents） */
export interface NovelSearchProgress {
  requestId: string
  scanned: number
  total: number
  hits: number
}

/**
 * 全库检索命中（B9）。
 *
 * 与单书 `NovelSearchHit` 的区别：这里带书名/作者，并且小说与 PDF 共用一套结果。
 * `chapterIndex` 对 PDF 是页码；`offset` 是章节扁平文本或 PDF 页文本内的字符偏移。
 */
export interface GlobalSearchHit {
  bookId: string
  bookTitle: string
  bookAuthor: string | null
  bookKind: 'novel' | 'pdf'
  /** 小说章节序号；PDF 为页索引 */
  chapterIndex: number
  chapterTitle: string
  offset: number
  length: number
  snippet: string
  highlightStart: number
  highlightEnd: number
}

export interface GlobalSearchResult {
  query: string
  hits: GlobalSearchHit[]
  /** 本次实际检查过的书数 / 参与检索的书总数 */
  booksScanned: number
  booksTotal: number
  /** 命中上限被截断 */
  truncated: boolean
  /** 时间预算用完，结果只是前缀（UI 必须明说） */
  timedOut: boolean
  /** 用户取消 */
  cancelled: boolean
  elapsedMs: number
}

export interface GlobalSearchProgress {
  requestId: string
  booksScanned: number
  booksTotal: number
  hits: number
  currentTitle: string
}

/** 标注 + 书名：全局标注页要跨书展示，单书侧栏可以忽略 bookTitle。 */
export interface AnnotationWithBook extends Annotation {
  bookTitle: string
}

export interface AnnotationExportResult {
  path: string
  count: number
}

/** B12：本地音频协议。track = 用户挂到书上的音轨；epub = EPUB 内嵌 Media Overlays 音频。 */
export const LPAUDIO_SCHEME = 'lpaudio'

export function audioTrackUrl(bookId: string, trackId: string): string {
  return `${LPAUDIO_SCHEME}://track/${encodeURIComponent(bookId)}/${encodeURIComponent(trackId)}`
}

export function epubAudioUrl(bookId: string, resource: string): string {
  return `${LPAUDIO_SCHEME}://epub/${encodeURIComponent(bookId)}/${encodeURIComponent(resource)}`
}

/**
 * B18：漫画页只读协议。
 *
 * 渲染层只拿 bookId + 页号，由主进程用 `ReaderService.getPage` 解析；
 * 磁盘路径、压缩包条目名、远程地址都不进入 URL。协议响应带主进程嗅探出的
 * Content-Type，`<img>` 可以直接加载，避免每次取图都走 IPC 拷一份字节。
 */
export const LPCOMIC_SCHEME = 'lpcomic'

/**
 * 书文件身份（体积 + mtime + 页数）。
 *
 * 只用来做缓存键，不参与取图：文件被替换后身份变化，`lpcomic://` 地址
 * 跟着换一代，渲染层的原图缓存和页尺寸缓存都必须作废。mtime 取整，
 * 避免不同文件系统小数位差异把同一文件算成两代。
 */
export function comicRevision(
  sizeBytes: number,
  mtime: number,
  pageCount: number | null | undefined
): string {
  return `${Math.max(0, Math.trunc(sizeBytes))}-${Math.max(0, Math.trunc(mtime))}-${Math.max(0, Math.trunc(pageCount ?? 0))}`
}

export function comicPageUrl(bookId: string, index: number, revision: string): string {
  return `${LPCOMIC_SCHEME}://page/${encodeURIComponent(bookId)}/${index}?v=${encodeURIComponent(revision)}`
}

/** B12：书籍级本地音轨。绝对路径不下发渲染层，播放走 lpaudio:// 协议。 */
export interface AudioTrack {
  id: string
  bookId: string
  name: string
  mediaType: string
  size: number
  addedAt: number
  /** 渲染层探测后回填的秒数；0 = 未知 */
  duration: number
  /** 直接塞给 <audio src> 的地址 */
  url: string
}

export interface TtsStatus {
  engine: 'system' | 'edge' | 'openai'
  /** 当前引擎是否具备可用条件（系统语音恒 true；edge 需要依赖；openai 需要地址 + key） */
  configured: boolean
  hasOpenAiKey: boolean
  message: string
}

/** 主进程合成结果：小段音频直接给 data URL，避免把文件写到用户目录。 */
export interface TtsSynthesisResult {
  audio: string
  mime: string
  chars: number
}

export interface OpdsServerStatus {
  enabled: boolean
  running: boolean
  bind: '127.0.0.1' | '0.0.0.0'
  port: number
  url: string
  requireAuth: boolean
  hasPassword: boolean
  bookCount: number
  lastError: string | null
}

/**
 * 局域网 Web 访问的状态。
 *
 * `token` 只给本机窗口看：Web 请求到达这条通道时一律返回 null（见 main/ipc/web.ts），
 * 否则任何已登录的浏览器都能把令牌读走、再去冒充别的设备。
 */
export interface WebServerStatus {
  enabled: boolean
  running: boolean
  bind: '127.0.0.1' | '0.0.0.0'
  port: number
  /** 127.0.0.1 时给 http://127.0.0.1:<port>/；0.0.0.0 时给本机所有 IPv4 局域网地址 */
  urls: string[]
  /** 当前令牌；仅本机窗口可读 */
  token: string | null
  lastError: string | null
}

export interface NotesExportResult {
  target: 'obsidian' | 'notion'
  count: number
  /** 本地导出为文件路径；Notion 为页面 URL */
  location: string
  message: string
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
  /** 书库文件按类型拆分：漫画 / 小说 / 未识别（unsupported） */
  libraryBytesByKind: { comic: number; novel: number; unsupported: number }
  /** 书库条目数按类型拆分，和上面的字节数同口径 */
  bookCountByKind: { comic: number; novel: number; unsupported: number }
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
/**
 * 跨设备同步（WebDAV）的状态与结果。
 *
 * 只暴露「用户需要知道的东西」：是否配置、上次成功/失败、这次合并了什么。
 * 密码、原始载荷、服务器响应体都不出主进程。
 */
export interface SyncCounts {
  books: number
  progress: number
  bookmarks: number
  annotations: number
  sessions: number
  settings: number
}

export interface SyncStatus {
  /** URL + 用户名 + 密码都齐了才算配置完成 */
  configured: boolean
  hasCredential: boolean
  enabled: boolean
  running: boolean
  deviceId: string
  deviceName: string
  /** 展示用的远端地址（不含密码） */
  remoteUrl: string
  lastSyncAt: number | null
  lastError: string | null
  lastMessage: string | null
  local: SyncCounts
}

export interface SyncRunResult {
  ok: boolean
  /** 远端内容有变化时才会回写（没有变化就不上传，省流量也避免无谓的 etag 变化） */
  uploaded: boolean
  at: number
  stats: SyncMergeStats
  local: SyncCounts
  message: string
}

export interface SyncTestResult {
  ok: boolean
  message: string
  elapsedMs: number
}

export interface ReadingStatsDay {
  /** 本机时区 YYYY-MM-DD */
  date: string
  seconds: number
  sessions: number
}

export interface ReadingStats {
  totalSeconds: number
  totalSessions: number
  todaySeconds: number
  /** 连续阅读天数（今天没读则从昨天往前算） */
  streakDays: number
  /** 最近 365 天，按日升序 */
  days: ReadingStatsDay[]
  finishedBooks: number
  readingBooks: number
}

export interface ReadingSessionRow {
  id: string
  bookId: string | null
  bookTitle: string | null
  bookKind: BookKind | null
  startedAt: number
  endedAt: number
  seconds: number
  pagesRead: number
}

/** 续读页按书聚合的阅读时长；`lastAt` = 最后一次会话结束时间。 */
export interface ReadingBookTotal {
  seconds: number
  lastAt: number
}

export type ReadingBookTotals = Record<string, ReadingBookTotal>

export interface ReadingSessionInput {
  bookId: string
  startedAt: number
  endedAt: number
  seconds: number
  pagesRead?: number
}

export interface ReadingGoalInfo {
  dailyMinutes: number
  updatedAt: number | null
}

export interface ReadingSessionResult {
  recorded: boolean
  /** 本次上报后今日是否达到目标；用于阅读器内的一次性提示。 */
  goalMet: boolean
  todaySeconds: number
  dailyMinutes: number
}

export type ReadingAchievementId =
  | 'first-book'
  | 'streak-7'
  | 'streak-30'
  | 'hours-100'
  | 'annotations-1000'

export interface ReadingAchievementInfo {
  id: ReadingAchievementId
  target: number
  progress: number
  unlocked: boolean
  unlockedAt: number | null
}

/** 备份 ZIP 内的 manifest.json；恢复前先校验它，再校验 db 的 sha256。 */
export interface BackupManifest {
  format: 'lumenprism-backup'
  formatVersion: 1
  schemaVersion: number
  appVersion: string
  createdAt: number
  deviceId: string
  dbSha256: string
  books: number
  sources: number
  annotations: number
  covers: number
}

export interface BackupListItem {
  fileName: string
  path: string
  bytes: number
  createdAt: number
  schemaVersion: number
  deviceId: string
  books: number
  valid: boolean
  error?: string
}

export interface BackupCreateResult {
  item: BackupListItem
  /** 备份过程跳过的封面数量（不存在 / 不是普通文件）。 */
  skippedCovers: number
}

/**
 * 检查更新的结果。
 *
 * `status`：
 * - `up-to-date` 已是最新
 * - `outdated`   有更新的正式版本
 * - `unavailable` 查不到（仓库私有 / 还没有 Release / 网络不通），`message` 里说明原因
 */
export interface UpdateCheckResult {
  status: 'up-to-date' | 'outdated' | 'unavailable'
  currentVersion: string
  latestVersion?: string
  tagName?: string
  publishedAt?: string
  /** 发布说明（Markdown 原文，界面按纯文本截断展示） */
  notes?: string
  /** 发布页地址；渲染层只能经 `update.openReleases()` 打开，不能直接跳任意 URL */
  releasesUrl: string
  /** 查不到时的原因分类，界面按语言包翻译；`message` 放原始细节（如 HTTP 状态） */
  reason?: 'private' | 'http' | 'network'
  message?: string
  checkedAt: string
}

export interface RestoreStageResult {
  /** 已解压并校验通过，等待下次启动替换。 */
  staged: boolean
  manifest: BackupManifest
  /** 当前库的自动备份路径（用于反悔）。 */
  safetyBackup: string
}

export interface WebdavSnapshotItem {
  fileName: string
  href: string
  bytes: number
  modifiedAt: number | null
  etag: string | null
}

export interface WebdavSnapshotResult {
  uploaded: number
  pruned: number
  items: WebdavSnapshotItem[]
}

export interface WebdavDownloadResult {
  downloaded: boolean
  path: string
  bytes: number
}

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
  /** 当前启用中的订阅源声明；目录弹窗用它决定可添加哪些来源。 */
  catalogSources(): Promise<PluginCatalogSource[]>
  /**
   * 当前启用中的主题声明；设置页「外观 → 主题」用它列出可切换的插件主题。
   *
   * 只含 `type === 'theme'` 且状态为 active 的插件：禁用/加载失败的主题不该出现在
   * 选择列表里，否则用户选了它只会落回内置主题，看起来像「选了没反应」。
   */
  themes(): Promise<PluginThemeEntry[]>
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
  summary: ImportSummary  /** 有文件真正拷进去时才会重扫；没拷就是 null */
  scan: ScanResult | null
}

/** 网络书库类型：通用 OPDS / Komga / Kavita / LANraragi / Suwayomi。 */
export type CatalogKind = 'opds' | 'komga' | 'kavita' | 'lanraragi' | 'suwayomi'

/** 已保存的网络书库。密码 / API key 不在这里，只在 CredentialStore。 */
export interface CatalogRecord {
  id: string
  kind: CatalogKind
  label: string
  url: string
  /** 用户名不是秘密，放目录里用于表单回显；密码 / API key 不放 */
  username: string | null
  createdAt: number
}

export interface CatalogInput {
  kind: CatalogKind
  label: string
  url: string
  username?: string
  password?: string
}

/** 一次目录浏览结果：feed + 实际地址（重定向后），UI 用它建面包屑。 */
export interface CatalogPage {
  feed: OpdsFeed
  url: string
  /** OPDS 的 OpenSearch 模板（已解析 `{searchTerms}`）；没有就是 null */
  searchTemplate: string | null
}

/** 远程书库「在线阅读」：只把这一本缓存到本地，不写书库表。 */
export interface RemoteBookRequest {
  catalogId: string
  /** 目录条目 id；Komga / Kavita 的进度回写靠它定位远端对象 */
  entryId: string
  title: string
  url: string
  extension: string
  author?: string | null
  summary?: string | null
  coverUrl?: string | null
}

export interface RemoteBookPrepareResult {
  book: BookItem
  /** 这次是否命中已有缓存（false = 刚下载完） */
  cached: boolean
  /** 网络失败但命中了本地缓存：仍可继续读，UI 需要提示「离线」 */
  offline: boolean
  warning: string | null
}

/** 「已缓存」列表项：断网时也能从这里重新打开。 */
export interface RemoteBookCachedItem {
  book: BookItem
  catalogId: string
  catalogLabel: string
  cachedAt: number | null
  /** 最近一次成功回写服务端进度的时间；null = 没回写过 / 该类型不支持 */
  progressSyncedAt: number | null
  lastError: string | null
}

export interface RemoteBookProgress {
  bookId: string
  receivedBytes: number
  totalBytes: number
}

export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'done' | 'failed' | 'cancelled'

export interface DownloadJob {
  id: string
  catalogId: string
  title: string
  url: string
  extension: string
  totalBytes: number
  receivedBytes: number
  status: DownloadStatus
  error: string | null
  filePath: string | null
  bookId: string | null
  targetSourceId: string
  createdAt: number
  updatedAt: number
}

export interface DownloadRequest {
  catalogId: string
  title: string
  url: string
  extension: string
  totalBytes: number
  targetSourceId: string
}

export interface DownloadProgress {
  jobId: string
  status: DownloadStatus
  receivedBytes: number
  totalBytes: number
  error: string | null
  bookId: string | null
}

/** preload 通过 contextBridge 暴露为 window.reader */
/** B6：AI 助手的一次任务类型。B13 增加章节思维导图。 */
export type AiTask = 'translate' | 'summarize' | 'ask' | 'mindmap'

/** B13：三种接口协议。Ollama 不需要 key；Anthropic 与 OpenAI 的请求/响应都不同。 */
export type AiProvider = 'openai' | 'ollama' | 'anthropic'

/**
 * 一次外部 AI 请求。
 *
 * `text` 是**用户确认外发的那段文本**（选区 / 全书 / PDF 全文），由渲染层准备；
 * 主进程不再回读书籍，避免「用户确认的是 A，实际发的是 B」。
 */
export interface AiCompleteRequest {
  requestId: string
  task: AiTask
  text: string
  /** ask 模式的问题；translate / summarize 忽略 */
  question?: string
  /** 展示给模型的书名 / 章节名，帮助指代；可为空 */
  bookTitle?: string
  chapterTitle?: string
  /** 外发范围的人类可读说明（如「全书 12.3 万字」） */
  scopeLabel?: string
}

export type AiCompleteResult =
  | { ok: true; content: string; model: string; usage?: { promptTokens?: number; completionTokens?: number } }
  | { ok: false; error: string; cancelled?: boolean }

/** 只给渲染层「有没有 key」，永不回传 key 本身。 */
export interface AiStatus {
  enabled: boolean
  hasKey: boolean
  configured: boolean
  provider: AiProvider
  baseUrl: string
  model: string
  /** 从 baseUrl 解析出的主机名，用于确认框展示「发到哪里」；非法 URL 为 null */
  providerHost: string | null
}

/** B13-T85：一章译文。原文不在这里 —— 这里只存模型输出。 */
export interface TranslationChapterRecord {
  /** 章节的稳定 key（渲染层用 String(index) / 章节 id 都可以，只要同一本书内稳定） */
  chapterKey: string
  title: string
  text: string
  sourceChars: number
  model: string
  translatedAt: string
}

export interface TranslationBookState {
  bookId: string
  updatedAt: string
  chapters: TranslationChapterRecord[]
  totalChars: number
}

/** B14-T88：自定义字体。url 是只读的 lpfont:// 地址，不是磁盘路径。 */
export interface CustomFontInfo {
  id: string
  name: string
  format: 'ttf' | 'otf' | 'woff2'
  size: number
  url: string
}

/** B13-T86：漫画 OCR。坐标是相对原图像素的矩形。 */
export interface ComicOcrLine {
  text: string
  x: number
  y: number
  width: number
  height: number
}

export interface ComicOcrResult {
  ok: boolean
  engine: 'windows-ocr' | 'none'
  width: number
  height: number
  lines: ComicOcrLine[]
  error?: string
}

export interface DictionaryStatus {
  dir: string
  dictionaries: Array<{
    name: string
    author: string
    description: string
    wordCount: number
    format: 'stardict' | 'mdx'
    file: string
  }>
  totalWords: number
  errors: Array<{ file: string; message: string }>
  loading: boolean
}

export interface DictionaryLookupResult {
  query: string
  entries: Array<{ dictionary: string; word: string; definition: string }>
  suggestions: string[]
}

/**
 * B7：应用锁状态。只回状态，永远不回 PIN 或哈希。
 *
 * `enabled` 是「设置想锁 + 系统安全存储里确实有 PIN」的合取；
 * `needsSetup` 表示设置里开着但凭据丢了（换机器 / 删了 credentials.json），
 * 这时不能把用户锁在门外，按未锁定降级并引导重设。
 */
export interface AppLockStatus {
  enabled: boolean
  configured: boolean
  locked: boolean
  needsSetup: boolean
  /** 当前这轮还剩几次尝试；锁定期为 0 */
  remainingAttempts: number
  /** 还要等多久才能再试；0 = 可以立即尝试 */
  retryAfterMs: number
}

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
  catalogs: {
    list(): Promise<CatalogRecord[]>
    /** 添加时先拉一次根目录，连不上就不落库；密码 / API key 只进 CredentialStore */
    add(input: CatalogInput): Promise<CatalogRecord>
    remove(id: string): Promise<void>
    browse(id: string, url?: string): Promise<CatalogPage>
    search(id: string, template: string, query: string): Promise<CatalogPage>
    /** 受保护的封面经主进程取回，转成 data URL；不把凭据交给渲染层 */
    image(id: string, url: string): Promise<string | null>
    /** 在线阅读：首次缓存整本到本地临时目录，不加入书库；网络失败时命中缓存也能打开 */
    prepareRead(request: RemoteBookRequest): Promise<RemoteBookPrepareResult>
    /** 已缓存的远程书（断网时从这里重开） */
    cached(): Promise<RemoteBookCachedItem[]>
    /** 从缓存列表打开；缓存文件已被清理时抛可读错误，由 UI 引导重新联网打开 */
    openCached(bookId: string): Promise<BookItem>
    onReadProgress(listener: (progress: RemoteBookProgress) => void): () => void
  }
  downloads: {
    list(): Promise<DownloadJob[]>
    enqueue(request: DownloadRequest): Promise<DownloadJob>
    pause(id: string): Promise<DownloadJob | null>
    resume(id: string): Promise<DownloadJob | null>
    retry(id: string): Promise<DownloadJob | null>
    cancel(id: string): Promise<DownloadJob | null>
    onProgress(listener: (progress: DownloadProgress) => void): () => void
  }
  library: {
    list(): Promise<BookItem[]>
    /** 按 id 取投影后的书行；扫描提交只拉变化批次 */
    rows(bookIds: string[]): Promise<BookItem[]>
    scan(sourceId: string): Promise<ScanResult>
    /** 暂停扫描：已识别书目已落库，可立即阅读；不重新遍历目录树即可恢复 */
    pauseScan(sourceId: string): Promise<boolean>
    resumeScan(sourceId: string): Promise<boolean>
    rescanAll(): Promise<ScanResult[]>
    get(bookId: string): Promise<BookItem | null>
    /** 书库体检：重复 / 缺文件 / 元数据缺口 / 空文件 / 不支持项；只报告不删除 */
    health(): Promise<LibraryHealthReport>
    /** 在资源管理器里定位单本本地书（远程书没有本地目录，会明确报错） */
    revealBook(bookId: string): Promise<string>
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
    /** B9：归档 / 取消归档（从主书架隐藏，不动文件） */
    setArchived(bookId: string, archived: boolean): Promise<BookItem | null>
    setArchivedMany(bookIds: string[], archived: boolean): Promise<BookItem[]>
    /** B9：批量加 / 减一个标签（多级标签树节点） */
    setTagOnBooks(bookIds: string[], tagId: string, add: boolean): Promise<BookItem[]>
    /** B9：拖拽排序；按给定顺序写 manualOrder */
    reorder(bookIds: string[]): Promise<BookItem[]>
    /** B9：全库全文检索（小说章节 + PDF 页文本）；结果带进度事件 */
    searchAll(
      query: string,
      requestId?: string,
      limit?: number,
      timeBudgetMs?: number
    ): Promise<GlobalSearchResult>
    cancelSearchAll(requestId: string): Promise<boolean>
    onSearchAllProgress(listener: (progress: GlobalSearchProgress) => void): () => void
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
    /** B9：把 source 合并进 target（书改挂、子标签改挂、删除 source） */
    merge(sourceId: string, targetId: string): Promise<{ books: number; children: number }>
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
    /**
     * 整本书的页尺寸数组，下标即 0 起页号；没算完的项为 null。
     * 同时触发后台懒算（优先当前进度前后十几页），下次打开直接命中 SQLite。
     */
    sizes(bookId: string): Promise<Array<ComicPageSize | null>>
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
    /** B6：取全书文本（按上限截断），供全书问答确认框展示与发送。 */
    bookText(bookId: string, maxChars?: number): Promise<NovelBookTextResult>
    /** 章节内嵌图片；不存在返回 null */
    resource(bookId: string, name: string): Promise<PagePayload | null>
    /** 全书搜索：章节文本在服务端缓存，按命中上限截断 */
    search(
      bookId: string,
      query: string,
      limit?: number,
      requestId?: string,
      timeBudgetMs?: number
    ): Promise<NovelSearchResult>
    /** 取消进行中的搜索；requestId 必须与发起时一致。 */
    cancelSearch(requestId: string): Promise<boolean>
    /** 搜索进度订阅；返回取消订阅函数。 */
    onSearchProgress(listener: (progress: NovelSearchProgress) => void): () => void
  }
  /** PDF 专项：矢量标注持久化与副本导出（原文件永不改写）。 */
  pdf: {
    marks(bookId: string): Promise<PdfMark[]>
    saveMarks(bookId: string, marks: PdfMark[]): Promise<void>
    exportOrganized(bookId: string, plan: PdfPagePlan): Promise<PdfExportResult>
    exportAnnotated(bookId: string, marks: PdfMark[]): Promise<PdfExportResult>
    /** B10：按页导出 Markdown；pages 为 0 起索引，省略表示全部。 */
    exportMarkdown(bookId: string, pages?: number[]): Promise<PdfTextExportResult>
    /** B10：保守重写，返回体积变化。 */
    optimize(bookId: string): Promise<PdfOptimizeResult>
    /** B10：流式图片导出会话。 */
    beginImageExport(bookId: string, format: 'png' | 'jpg'): Promise<PdfImageExportStart>
    writeImageExport(token: string, pageIndex: number, dataBase64: string): Promise<void>
    finishImageExport(token: string): Promise<PdfImageExportFinish>
    abortImageExport(token: string): Promise<void>
    /** B10：选择要插入的图片 / PDF，返回一次性 token（不把本地路径给渲染层）。 */
    pickInsertFile(): Promise<PdfInsertPick | null>
    insertFile(bookId: string, afterIndex: number, token: string): Promise<PdfInsertResult>
  }
  /** B6：可选 AI（OpenAI 兼容接口）。默认关闭；key 只写不读。 */
  ai: {
    status(): Promise<AiStatus>
    /** 保存 / 替换 key；空串等价于清除。 */
    setKey(key: string): Promise<AiStatus>
    clearKey(): Promise<AiStatus>
    /** 真正发请求；调用前渲染层必须已完成「发送到外部」确认。 */
    complete(request: AiCompleteRequest): Promise<AiCompleteResult>
    /** 取消进行中的请求；requestId 必须与发起时一致。 */
    cancel(requestId: string): Promise<boolean>
  }
  /** B13-T85：批量翻译的译文仓库。只存译文，原文仍由 novel 接口读取。 */
  translations: {
    get(bookId: string): Promise<TranslationBookState>
    putChapter(
      bookId: string,
      entry: Omit<TranslationChapterRecord, 'translatedAt'> & { translatedAt?: string }
    ): Promise<TranslationBookState>
    clear(bookId: string): Promise<TranslationBookState>
  }
  /** B14-T88：自定义字体。导入后复制到数据目录，渲染层只拿 lpfont:// URL。 */
  fonts: {
    list(): Promise<CustomFontInfo[]>
    import(): Promise<CustomFontInfo[]>
    remove(id: string): Promise<CustomFontInfo[]>
  }
  /** B13-T86：Windows 内置 OCR，按页调用；不可用时返回 ok:false 与原因。 */
  comic: {
    ocr(data: ArrayBuffer, language: 'zh-Hans' | 'zh-Hant' | 'en' | 'ja'): Promise<ComicOcrResult>
  }
  /** B6：本地 StarDict / MDX 词典。查词完全离线。 */
  dictionary: {
    status(): Promise<DictionaryStatus>
    /** 选择词典目录；用户取消返回 null。 */
    chooseDir(): Promise<string | null>
    /** 清掉缓存并重新扫描当前词典目录。 */
    refresh(): Promise<DictionaryStatus>
    lookup(query: string, limit?: number): Promise<DictionaryLookupResult>
  }
  /**
   * B7：应用锁。PIN 只写不读，主进程只回状态。
   * 这是界面锁而非磁盘加密；锁状态在进程内存里，退出应用后下次启动必然重新锁定。
   */
  appLock: {
    status(): Promise<AppLockStatus>
    /** 首次设置 PIN 并启用；已设置时抛错，必须走 change。 */
    setup(pin: string): Promise<AppLockStatus>
    change(currentPin: string, nextPin: string): Promise<AppLockStatus>
    disable(currentPin: string): Promise<AppLockStatus>
    /** 手动锁定；渲染层随后刷新页面回到锁屏。 */
    lock(): Promise<AppLockStatus>
    unlock(pin: string): Promise<AppLockStatus>
  }
  /**
   * 标注（v8）：小说按章节字符偏移，PDF / 漫画按页码。
   * 删除是逻辑删除，同步靠墓碑；list 默认不返回已删除项。
   */
  annotations: {
    list(bookId: string): Promise<Annotation[]>
    all(): Promise<AnnotationWithBook[]>
    create(input: AnnotationDraft & { bookId: string }): Promise<Annotation>
    update(id: string, patch: AnnotationPatch): Promise<Annotation>
    remove(id: string): Promise<void>
    /** 导出单书或全库；ids 非空时只导出这些标注（筛选后的结果）；用户取消返回 null */
    export(
      format: AnnotationExportFormat,
      bookId?: string,
      ids?: string[]
    ): Promise<AnnotationExportResult | null>
  }
  /** B12：本地音轨（元数据侧车，不把音频塞进 SQLite BLOB） */
  audio: {
    list(bookId: string): Promise<AudioTrack[]>
    /** 弹系统文件选择器；用户取消返回当前列表 */
    add(bookId: string): Promise<AudioTrack[]>
    /** 只移除书里的轨道记录，不删用户磁盘上的音频文件 */
    remove(bookId: string, trackId: string): Promise<AudioTrack[]>
    /** 渲染层拿到 duration 后回填 */
    update(bookId: string, trackId: string, patch: { duration?: number; name?: string }): Promise<AudioTrack[]>
  }
  /** B12：朗读引擎（Edge / OpenAI 兼容）。key 只进 credentialStore。 */
  tts: {
    status(): Promise<TtsStatus>
    synthesize(text: string, engine?: 'system' | 'edge' | 'openai'): Promise<TtsSynthesisResult>
    setOpenAiKey(key: string): Promise<TtsStatus>
    clearOpenAiKey(): Promise<TtsStatus>
  }
  /** B12：只读 OPDS 服务端 */
  opdsServer: {
    status(): Promise<OpdsServerStatus>
    start(): Promise<OpdsServerStatus>
    stop(): Promise<OpdsServerStatus>
    savePassword(password: string): Promise<OpdsServerStatus>
    clearPassword(): Promise<OpdsServerStatus>
  }
  /**
   * 局域网 Web 访问。浏览器里调 `status()` 拿到的 token 恒为 null，
   * 启停 / 重新生成令牌在 Web 侧显式失败（只归本机窗口）。
   */
  webServer: {
    status(): Promise<WebServerStatus>
    start(): Promise<WebServerStatus>
    stop(): Promise<WebServerStatus>
    regenerateToken(): Promise<WebServerStatus>
  }
  /** B12：笔记导出到 Obsidian / Notion；失败不删源标注 */
  notes: {
    chooseObsidianDir(): Promise<string | null>
    exportToObsidian(bookId?: string, ids?: string[]): Promise<NotesExportResult>
    exportToNotion(bookId?: string, ids?: string[]): Promise<NotesExportResult>
    setNotionToken(token: string): Promise<boolean>
    clearNotionToken(): Promise<boolean>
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
    /** 立即生成一份全库备份 ZIP，返回可展示的元信息 */
    backupCreate(): Promise<BackupCreateResult>
    backupList(): Promise<BackupListItem[]>
    /** 校验并暂存一份备份；下次启动时先自动备份当前库，再原子替换 */
    backupRestore(filePath: string): Promise<RestoreStageResult>
    backupDelete(filePath: string): Promise<void>
    backupReveal(filePath: string): Promise<void>
    /** 上传当前库快照到 WebDAV，并保留最近 N 份 */
    snapshotUpload(keep: number): Promise<WebdavSnapshotResult>
    snapshotRemoteList(): Promise<WebdavSnapshotItem[]>
    /** 从 WebDAV 下载一份快照到本地备份目录（不直接恢复） */
    snapshotDownload(item: WebdavSnapshotItem): Promise<WebdavDownloadResult>
    snapshotPrune(keep: number): Promise<WebdavSnapshotResult>
    relaunch(): Promise<void>
    onMigrationProgress(listener: (progress: MigrationProgress) => void): () => void
  }
  /** 关于与更新：查 GitHub Releases（公开接口，私有仓库会明确说明查不到） */
  update: {
    check(): Promise<UpdateCheckResult>
    /** 在默认浏览器里打开发布页（URL 由主进程固定，渲染层不传） */
    openReleases(): Promise<void>
    /** 产品版本号（`0.1.0`）；渲染层不自己写死，dev 下也不会串成 Electron 版本 */
    version(): Promise<string>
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
  /** 跨设备同步（WebDAV）：状态、测试、立即同步、保存/清除密码 */
  sync: {
    status(): Promise<SyncStatus>
    /** 立即同步：下载远端 → 合并 → 落本地 → 必要时上传 */
    run(): Promise<SyncRunResult>
    /** 只测连通与写权限（会创建一个临时文件再删掉） */
    test(): Promise<SyncTestResult>
    /** 保存 WebDAV 密码（只进系统安全存储）。空串等同清除。 */
    saveCredential(password: string): Promise<SyncStatus>
    clearCredential(): Promise<SyncStatus>
  }
  /** 阅读统计与会话记录（v7） */
  reading: {
    stats(): Promise<ReadingStats>
    /** 按书聚合累计时长；续读页一次取全库，避免每卡一次 IPC。 */
    bookTotals(): Promise<ReadingBookTotals>
    sessions(limit?: number): Promise<ReadingSessionRow[]>
    recordSession(input: ReadingSessionInput): Promise<ReadingSessionResult>
    goal(): Promise<ReadingGoalInfo>
    setGoal(dailyMinutes: number): Promise<ReadingGoalInfo>
    achievements(): Promise<ReadingAchievementInfo[]>
  }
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
export type ShelfPageSize = 20 | 50 | 100

export interface AppSettingsPayload {
  /** 缓存目录绝对路径；null = 用默认位置 */
  cacheDir: string | null
  sortKey: ShelfSortKey
  sortDir: SortDirection
  sidebarCollapsed: boolean

  // ── v6 新增：必须与主进程 AppSettings **逐字段一致** ──
  //
  // 这是三方契约（main / preload / renderer）：漏一个字段，IPC 那一侧就会
  // 静默丢掉这个值 —— 没有报错、没有日志，只是「改了不生效」。
  /** 界面语言 */
  locale: Locale
  /** 书架显示格式（六档） */
  shelfFormat: ShelfFormat
  /**
   * 书库每页数量：平铺 / 列表 / 书脊按「本」，目录按「分组」。
   * 当前页码不落盘，筛选或排序变化回第 1 页。
   */
  shelfPageSize: ShelfPageSize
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
  /** 分组折叠记忆：键 `${shelfFormat}::${groupKey}` → true */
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
  /** 3D 书库画质：low / medium（默认）/ high，只影响纹理尺寸与每帧加载数 */
  shelfSceneQuality: ShelfSceneQuality
  /** 爆炸书库聚合维度：auto（默认）跟随当前筛选，其余显式指定 */
  explodedGroupBy: ExplodedGroupBy
  /** 目录卡是否使用组内随机封面（REQ-20）；false = 只画文件夹图标 */
  folderCardCover: boolean
  /** 应用内「减弱动效」；与系统 prefers-reduced-motion 取或 */
  reduceMotion: boolean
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
  /** 阅读文本规则：TXT 目录正则 + 替换净化（B4）。 */
  readerTextRules: ReaderTextRules

  // ── 主题：同样必须与主进程 AppSettings 逐字段一致 ──
  /** 应用外观：light / dark / black（OLED 纯黑）/ system（跟随系统） */
  appTheme: AppTheme
  /**
   * 主题色：`'theme'` = 跟随当前主题默认强调色（默认）；
   * 其余为 core 的 ACCENTS 预设 id（共 10 套），显式选择会覆盖主题默认。
   */
  accentColor: AccentId | 'theme'
  /**
   * 主题插件引用 `pluginId::themeId`；空串 = 内置主题（跟随 appTheme）。
   * 插件被禁用/卸载后指不到时，渲染层回落内置主题，不改写这个值。
   */
  themePlugin: string
  /** 漫画暖色滤镜强度 0–100；0 = 不滤镜 */
  comicWarmth: number
  /** 漫画亮度百分比 60–100 */
  comicBrightness: number

  // ── v7：跨设备同步（WebDAV）。同样必须与主进程 AppSettings 逐字段一致 ──
  /** 自动同步总开关（关掉仍可手动同步） */
  syncEnabled: boolean
  /** WebDAV 根地址 */
  syncUrl: string
  /** 同步目录（相对根地址） */
  syncDir: string
  /** WebDAV 用户名；密码只走 credentialStore，不出现在设置载荷里 */
  syncUser: string
  /** 本机设备名；空 = 主机名 */
  syncDeviceName: string
  /** 自动同步间隔分钟；0 = 只手动 */
  syncIntervalMinutes: number
  /** 启动后自动同步一次 */
  syncOnStart: boolean

  // ── B6：可选 AI 与本地词典。AI 默认关闭，key 只在 credentialStore ──
  /** AI 助手总开关；关闭时阅读器不显示 AI 入口 */
  aiEnabled: boolean
  /** B13：接口协议；OpenAI 兼容 / 本地 Ollama / Anthropic */
  aiProvider: AiProvider
  /** OpenAI 兼容接口根地址（如 https://api.openai.com/v1） */
  aiBaseUrl: string
  /** 模型名（如 gpt-4o-mini） */
  aiModel: string
  /** B13：批量翻译的原文字符预算上限；0 = 不限制 */
  translationBudgetChars: number
  /** B13-T86：漫画 OCR 开关（默认关闭，按页手动识别） */
  comicOcrEnabled: boolean
  /** B13-T86：OCR 语言；系统缺语言包时返回明确错误 */
  comicOcrLanguage: 'zh-Hans' | 'zh-Hant' | 'en' | 'ja'
  /** 本地词典根目录；空串 = 未配置 */
  dictionaryDir: string

  // ── B7：应用锁 ──
  /** 是否启用启动 PIN 锁；PIN 哈希只在 CredentialStore，不在设置载荷里 */
  appLockEnabled: boolean

  // ── B12：听书与互操作 ──

  /** 朗读引擎：system = 系统 Web Speech；edge / openai = 主进程合成 */
  ttsEngine: 'system' | 'edge' | 'openai'
  /** Edge TTS 音色（如 zh-CN-XiaoxiaoNeural） */
  ttsEdgeVoice: string
  /** OpenAI 兼容 TTS 根地址（如 https://api.openai.com/v1） */
  ttsOpenAiBaseUrl: string
  /** OpenAI 兼容 TTS 模型名（如 tts-1 / gpt-4o-mini-tts） */
  ttsOpenAiModel: string
  /** OpenAI 兼容 TTS 音色（如 alloy / nova / shimmer） */
  ttsOpenAiVoice: string

  /** 只读 OPDS 服务端总开关；默认关 */
  opdsServerEnabled: boolean
  /** 监听端口（1024–65535） */
  opdsPort: number
  /** 监听地址：127.0.0.1 仅本机；0.0.0.0 局域网（必须设口令） */
  opdsBind: '127.0.0.1' | '0.0.0.0'
  /** 是否要求 HTTP Basic 口令 */
  opdsRequireAuth: boolean
  /** OPDS Basic 用户名；密码只走 credentialStore */
  opdsUser: string

  /** Obsidian 库目录；空串 = 未配置 */
  notesObsidianDir: string
  /** 启用 Notion 导出（token 只在 credentialStore） */
  notesNotionEnabled: boolean
  /** Notion 目标父页面 id */
  notesNotionParentId: string

  // ── 局域网 Web 访问 ──
  /** 局域网 Web 访问总开关；默认关 */
  webServerEnabled: boolean
  /** 监听端口（1024–65535） */
  webPort: number
  /** 监听地址：127.0.0.1 仅本机；0.0.0.0 局域网（必须有令牌） */
  webBind: '127.0.0.1' | '0.0.0.0'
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
  /** 搬迁成功但运行期缓存根仍指向旧目录，需重启后完全生效（调用方据此提示/重启） */
  restarting?: boolean
}

