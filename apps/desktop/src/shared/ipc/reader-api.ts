import type { Annotation, AnnotationDraft, AnnotationExportFormat, AnnotationPatch, BookItem, BookmarkToggle, BookKind, BookMetaPatch, BookProgress, Collection, CollectionRule, LibraryHealthReport, PageBookmark, PdfMark, PdfPagePlan, RemoteMountConfig, RemoteProbeResult, ScanProgress, ScanResult, SourceRecord, TagNode } from '@reader/core'
import type { BatchDeleteResult, BatchMoveResult } from './batch'
import { IPC } from './channels'
import type { OpenBookResult, PagePayload, ComicPageSize, PdfExportResult, PdfTextExportResult, PdfOptimizeResult, PdfImageExportStart, PdfImageExportFinish, PdfInsertPick, PdfInsertResult } from './book'
import type { NovelOpenResult, NovelChapterResult, NovelBookTextResult, NovelSearchResult, NovelSearchProgress } from './novel'
import type { GlobalSearchResult, GlobalSearchProgress } from './search'
import type { AnnotationWithBook, AnnotationExportResult } from './annotation'
import type { AudioTrack, TtsStatus, TtsSynthesisResult } from './media'
import type { OpdsServerStatus, WebServerStatus } from './network'
import type { NotesExportResult } from './notes'
import type { DataLocationInfo, MigrationProgress, MigrationResult } from './data'
import type { SyncStatus, SyncRunResult, SyncTestResult } from './sync'
import type { ReadingStats, ReadingSessionRow, ReadingBookTotals, ReadingSessionInput, ReadingGoalInfo, ReadingSessionResult, ReadingAchievementInfo } from './stats'
import type { BackupListItem, BackupCreateResult, UpdateCheckResult, RestoreStageResult, WebdavSnapshotItem, WebdavSnapshotResult, WebdavDownloadResult } from './backup'
import type { PluginsApi, ImportResult } from './plugins'
import type { CatalogRecord, CatalogInput, CatalogPage, RemoteBookRequest, RemoteBookPrepareResult, RemoteBookCachedItem, RemoteBookProgress, DownloadJob, DownloadRequest, DownloadProgress } from './catalog'
import type { AiCompleteRequest, AiCompleteResult, AiStatus } from './ai'
import type { TranslationChapterRecord, TranslationBookState } from './translation'
import type { CustomFontInfo } from './fonts'
import type { ComicOcrResult } from './ocr'
import type { DictionaryStatus, DictionaryLookupResult } from './dictionary'
import type { AppLockStatus } from './lock'
import type { AppSettingsPayload } from './settings'
import type { CacheInfo, CacheMoveResult } from './cache'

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
