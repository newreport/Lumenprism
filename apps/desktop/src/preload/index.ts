/**
 * 预加载：唯一的 IPC 桥。
 *
 * 只暴露 ReaderApi 里的能力，外加两项宿主信息（coverUrl / platform）。
 * 渲染进程永远拿不到 ipcRenderer 本体，也就无法构造任意 channel。
 */

import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type {
  Annotation,
  AnnotationDraft,
  AnnotationExportFormat,
  AnnotationPatch,
  BookItem,
  BookmarkToggle,
  BookKind,
  BookMetaPatch,
  BookProgress,
  Collection,
  CollectionRule,
  PageBookmark,
  PdfMark,
  PdfPagePlan,
  RemoteMountConfig,
  RemoteProbeResult,
  ScanProgress,
  SourceRecord,
  TagNode
} from '@reader/core'
import { IPC } from '../shared/ipc'
import type {
  AiCompleteRequest,
  AiCompleteResult,
  AiStatus,
  TranslationBookState,
  TranslationChapterRecord,
  CustomFontInfo,
  ComicOcrResult,
  AppLockStatus,
  AppSettingsPayload,
  AudioTrack,
  AnnotationExportResult,
  AnnotationWithBook,
  BackupCreateResult,
  BackupListItem,
  CacheInfo,
  CacheMoveResult,
  CatalogInput,
  CatalogPage,
  CatalogRecord,
  ComicPageSize,
  DataLocationInfo,
  DictionaryLookupResult,
  DictionaryStatus,
  UpdateCheckResult,
  DownloadJob,
  DownloadProgress,
  DownloadRequest,
  GlobalSearchProgress,
  GlobalSearchResult,
  ImportResult,
  MigrationProgress,
  MigrationResult,
  NotesExportResult,
  NovelChapterResult,
  NovelBookTextResult,
  NovelOpenResult,
  NovelSearchProgress,
  NovelSearchResult,
  OpenBookResult,
  OpdsServerStatus,
  PagePayload,
  PdfExportResult,
  PdfImageExportFinish,
  PdfImageExportStart,
  PdfInsertPick,
  PdfInsertResult,
  PdfOptimizeResult,
  PdfTextExportResult,
  PluginOpenDirResult,
  ReaderApi,
  ReadingSessionInput,
  ReadingSessionRow,
  ReadingBookTotals,
  ReadingSessionResult,
  RemoteBookCachedItem,
  RemoteBookPrepareResult,
  RemoteBookProgress,
  RemoteBookRequest,
  RestoreStageResult,
  TtsStatus,
  TtsSynthesisResult,
  WebdavDownloadResult,
  WebdavSnapshotItem,
  WebdavSnapshotResult,
  WebServerStatus,
} from '../shared/ipc'
import type {
  PluginCatalogSource,
  PluginConfigValue,
  PluginDetail,
  PluginInvokeResult,
  PluginListItem,
  PluginPermission,
} from '../shared/pluginApi'
import type { PluginThemeEntry } from '../shared/pluginApi/theme'

/** 与主进程约定的私有通道：无边框窗口最大化状态变化（见 main/index.ts） */
const WINDOW_MAXIMIZED_CHANNEL = 'lp:window-maximized'
/** 与主进程约定的私有通道：全屏状态变化（见 main/index.ts） */
const WINDOW_FULLSCREEN_CHANNEL = 'lp:window-fullscreen'

const windowApi: ReaderApi['window'] = {
  minimize(): void {
    ipcRenderer.send(IPC.windowMinimize)
  },
  toggleMaximize(): void {
    ipcRenderer.send(IPC.windowToggleMaximize)
  },
  close(): void {
    ipcRenderer.send(IPC.windowClose)
  },
  setThemeSource(source: 'light' | 'dark' | 'system'): void {
    ipcRenderer.send(IPC.windowSetThemeSource, source)
  },
  toggleFullScreen(): Promise<boolean> {
    return ipcRenderer.invoke(IPC.windowToggleFullScreen) as Promise<boolean>
  },
  isFullScreen(): Promise<boolean> {
    return ipcRenderer.invoke(IPC.windowIsFullScreen) as Promise<boolean>
  },
}

/** 额外的窗口事件（不改变 ReaderApi 契约，只是加法） */
const extraWindowApi = {
  ...windowApi,
  onMaximizedChange(listener: (maximized: boolean) => void): () => void {
    const handler = (_event: IpcRendererEvent, maximized: boolean): void => {
      listener(maximized === true)
    }
    ipcRenderer.on(WINDOW_MAXIMIZED_CHANNEL, handler)
    return () => {
      ipcRenderer.removeListener(WINDOW_MAXIMIZED_CHANNEL, handler)
    }
  },
  onFullScreenChange(listener: (fullScreen: boolean) => void): () => void {
    const handler = (_event: IpcRendererEvent, fullScreen: boolean): void => {
      listener(fullScreen === true)
    }
    ipcRenderer.on(WINDOW_FULLSCREEN_CHANNEL, handler)
    return () => {
      ipcRenderer.removeListener(WINDOW_FULLSCREEN_CHANNEL, handler)
    }
  },
  /**
   * 托盘菜单「设置…」：主进程把窗口 show/focus 后推送，渲染层跳到设置页。
   * 仅桌面主进程会发；Web 桥没有托盘，该监听不会触发。
   */
  onOpenSettings(listener: () => void): () => void {
    const handler = (_event: IpcRendererEvent): void => {
      listener()
    }
    ipcRenderer.on(IPC.windowOpenSettings, handler)
    return () => {
      ipcRenderer.removeListener(IPC.windowOpenSettings, handler)
    }
  },
}

const api: ReaderApi = {
  sources: {
    list(): Promise<SourceRecord[]> {
      return ipcRenderer.invoke(IPC.sourcesList) as Promise<SourceRecord[]>
    },
    mountLocal(): Promise<SourceRecord | null> {
      return ipcRenderer.invoke(IPC.sourcesMountLocal) as Promise<SourceRecord | null>
    },
    mountRemote(config: RemoteMountConfig): Promise<SourceRecord> {
      return ipcRenderer.invoke(IPC.sourcesMountRemote, config) as Promise<SourceRecord>
    },
    testRemote(config: RemoteMountConfig): Promise<RemoteProbeResult> {
      return ipcRenderer.invoke(IPC.sourcesTestRemote, config) as Promise<RemoteProbeResult>
    },
    testSource(sourceId: string): Promise<RemoteProbeResult> {
      return ipcRenderer.invoke(IPC.sourcesTestSource, sourceId) as Promise<RemoteProbeResult>
    },
    updateRemote(sourceId: string, config: RemoteMountConfig): Promise<SourceRecord> {
      return ipcRenderer.invoke(IPC.sourcesUpdateRemote, sourceId, config) as Promise<SourceRecord>
    },
    remove(sourceId: string): Promise<void> {
      return ipcRenderer.invoke(IPC.sourcesRemove, sourceId) as Promise<void>
    },
  },

  catalogs: {
    list(): Promise<CatalogRecord[]> {
      return ipcRenderer.invoke(IPC.catalogsList) as Promise<CatalogRecord[]>
    },
    add(input: CatalogInput): Promise<CatalogRecord> {
      return ipcRenderer.invoke(IPC.catalogsAdd, input) as Promise<CatalogRecord>
    },
    remove(id: string): Promise<void> {
      return ipcRenderer.invoke(IPC.catalogsRemove, id) as Promise<void>
    },
    browse(id: string, url?: string): Promise<CatalogPage> {
      return ipcRenderer.invoke(IPC.catalogsBrowse, id, url) as Promise<CatalogPage>
    },
    search(id: string, template: string, query: string): Promise<CatalogPage> {
      return ipcRenderer.invoke(IPC.catalogsSearch, id, template, query) as Promise<CatalogPage>
    },
    image(id: string, url: string): Promise<string | null> {
      return ipcRenderer.invoke(IPC.catalogsImage, id, url) as Promise<string | null>
    },
    prepareRead(request: RemoteBookRequest): Promise<RemoteBookPrepareResult> {
      return ipcRenderer.invoke(IPC.catalogsPrepareRead, request) as Promise<RemoteBookPrepareResult>
    },
    cached(): Promise<RemoteBookCachedItem[]> {
      return ipcRenderer.invoke(IPC.catalogsCached) as Promise<RemoteBookCachedItem[]>
    },
    openCached(bookId: string): Promise<BookItem> {
      return ipcRenderer.invoke(IPC.catalogsOpenCached, bookId) as Promise<BookItem>
    },
    onReadProgress(listener: (progress: RemoteBookProgress) => void): () => void {
      const wrapped = (_event: IpcRendererEvent, progress: RemoteBookProgress): void => listener(progress)
      ipcRenderer.on(IPC.catalogsReadProgressEvent, wrapped)
      return () => ipcRenderer.removeListener(IPC.catalogsReadProgressEvent, wrapped)
    },
  },

  downloads: {
    list(): Promise<DownloadJob[]> {
      return ipcRenderer.invoke(IPC.downloadsList) as Promise<DownloadJob[]>
    },
    enqueue(request: DownloadRequest): Promise<DownloadJob> {
      return ipcRenderer.invoke(IPC.downloadsEnqueue, request) as Promise<DownloadJob>
    },
    pause(id: string): Promise<DownloadJob | null> {
      return ipcRenderer.invoke(IPC.downloadsPause, id) as Promise<DownloadJob | null>
    },
    resume(id: string): Promise<DownloadJob | null> {
      return ipcRenderer.invoke(IPC.downloadsResume, id) as Promise<DownloadJob | null>
    },
    retry(id: string): Promise<DownloadJob | null> {
      return ipcRenderer.invoke(IPC.downloadsRetry, id) as Promise<DownloadJob | null>
    },
    cancel(id: string): Promise<DownloadJob | null> {
      return ipcRenderer.invoke(IPC.downloadsCancel, id) as Promise<DownloadJob | null>
    },
    onProgress(listener: (progress: DownloadProgress) => void): () => void {
      const handler = (_event: IpcRendererEvent, progress: DownloadProgress): void => {
        listener(progress)
      }
      ipcRenderer.on(IPC.downloadsProgressEvent, handler)
      return () => {
        ipcRenderer.removeListener(IPC.downloadsProgressEvent, handler)
      }
    },
  },

  library: {
    list() {
      return ipcRenderer.invoke(IPC.libraryList)
    },
    rows(bookIds: string[]) {
      return ipcRenderer.invoke(IPC.libraryRows, bookIds)
    },
    scan(sourceId: string) {
      return ipcRenderer.invoke(IPC.libraryScan, sourceId)
    },
    pauseScan(sourceId: string) {
      return ipcRenderer.invoke(IPC.libraryPauseScan, sourceId) as Promise<boolean>
    },
    resumeScan(sourceId: string) {
      return ipcRenderer.invoke(IPC.libraryResumeScan, sourceId) as Promise<boolean>
    },
    rescanAll() {
      return ipcRenderer.invoke(IPC.libraryRescanAll)
    },
    get(bookId: string) {
      return ipcRenderer.invoke(IPC.libraryGet, bookId)
    },
    health() {
      return ipcRenderer.invoke(IPC.libraryHealth)
    },
    revealBook(bookId: string) {
      return ipcRenderer.invoke(IPC.libraryRevealBook, bookId) as Promise<string>
    },
    setKind(bookId: string, kind: BookKind) {
      return ipcRenderer.invoke(IPC.librarySetKind, bookId, kind)
    },
    setKinds(bookIds: string[], kind: BookKind) {
      return ipcRenderer.invoke(IPC.librarySetKinds, bookIds, kind)
    },
    clearKind(bookId: string) {
      return ipcRenderer.invoke(IPC.libraryClearKind, bookId)
    },
    setMeta(bookId: string, patch: BookMetaPatch) {
      return ipcRenderer.invoke(IPC.librarySetMeta, bookId, patch)
    },
    saveProgress(bookId: string, progress: Omit<BookProgress, 'updatedAt'>) {
      return ipcRenderer.invoke(IPC.librarySaveProgress, bookId, progress)
    },
    deleteBook(bookId: string) {
      return ipcRenderer.invoke(IPC.libraryDeleteBook, bookId)
    },
    deleteBooks(bookIds: string[]) {
      return ipcRenderer.invoke(IPC.libraryDeleteBooks, bookIds)
    },
    renameBook(bookId: string, newName: string) {
      return ipcRenderer.invoke(IPC.libraryRenameBook, bookId, newName)
    },
    moveBook(bookId: string, destRelPath: string) {
      return ipcRenderer.invoke(IPC.libraryMoveBook, bookId, destRelPath)
    },
    moveBooks(bookIds: string[], destRelPath: string) {
      return ipcRenderer.invoke(IPC.libraryMoveBooks, bookIds, destRelPath)
    },
    setFavorite(bookId: string, favorite: boolean) {
      return ipcRenderer.invoke(IPC.librarySetFavorite, bookId, favorite)
    },
    setFavorites(bookIds: string[], favorite: boolean) {
      return ipcRenderer.invoke(IPC.librarySetFavorites, bookIds, favorite)
    },
    setArchived(bookId: string, archived: boolean): Promise<BookItem | null> {
      return ipcRenderer.invoke(IPC.librarySetArchived, bookId, archived) as Promise<BookItem | null>
    },
    setArchivedMany(bookIds: string[], archived: boolean): Promise<BookItem[]> {
      return ipcRenderer.invoke(IPC.librarySetArchivedMany, bookIds, archived) as Promise<
        BookItem[]
      >
    },
    setTagOnBooks(bookIds: string[], tagId: string, add: boolean): Promise<BookItem[]> {
      return ipcRenderer.invoke(IPC.librarySetTagOnBooks, bookIds, tagId, add) as Promise<
        BookItem[]
      >
    },
    reorder(bookIds: string[]): Promise<BookItem[]> {
      return ipcRenderer.invoke(IPC.libraryReorder, bookIds) as Promise<BookItem[]>
    },
    searchAll(
      query: string,
      requestId?: string,
      limit?: number,
      timeBudgetMs?: number
    ): Promise<GlobalSearchResult> {
      return ipcRenderer.invoke(
        IPC.librarySearchAll,
        query,
        requestId,
        limit,
        timeBudgetMs
      ) as Promise<GlobalSearchResult>
    },
    cancelSearchAll(requestId: string): Promise<boolean> {
      return ipcRenderer.invoke(IPC.librarySearchCancel, requestId) as Promise<boolean>
    },
    onSearchAllProgress(listener: (progress: GlobalSearchProgress) => void): () => void {
      const handler = (_event: IpcRendererEvent, progress: GlobalSearchProgress): void => {
        listener(progress)
      }
      ipcRenderer.on(IPC.librarySearchProgress, handler)
      return () => {
        ipcRenderer.removeListener(IPC.librarySearchProgress, handler)
      }
    },
    importPaths(paths: string[], targetSourceId?: string): Promise<ImportResult> {
      return ipcRenderer.invoke(IPC.libraryImport, paths, targetSourceId) as Promise<ImportResult>
    },
    onScanProgress(listener: (progress: ScanProgress) => void): () => void {
      const handler = (_event: IpcRendererEvent, progress: ScanProgress): void => {
        listener(progress)
      }
      ipcRenderer.on(IPC.scanProgressEvent, handler)
      // 必须返回取消订阅：组件卸载时不移除会累积监听并泄漏
      return () => {
        ipcRenderer.removeListener(IPC.scanProgressEvent, handler)
      }
    },
  },

  tags: {
    list(): Promise<TagNode[]> {
      return ipcRenderer.invoke(IPC.tagsList) as Promise<TagNode[]>
    },
    create(name: string, parentId: string | null): Promise<TagNode | null> {
      return ipcRenderer.invoke(IPC.tagsCreate, name, parentId) as Promise<TagNode | null>
    },
    rename(tagId: string, name: string, parentId?: string | null): Promise<TagNode | null> {
      return ipcRenderer.invoke(IPC.tagsRename, tagId, name, parentId) as Promise<TagNode | null>
    },
    remove(tagId: string): Promise<boolean> {
      return ipcRenderer.invoke(IPC.tagsDelete, tagId) as Promise<boolean>
    },
    merge(sourceId: string, targetId: string): Promise<{ books: number; children: number }> {
      return ipcRenderer.invoke(IPC.tagsMerge, sourceId, targetId) as Promise<{
        books: number
        children: number
      }>
    },
  },

  collections: {
    list(): Promise<Collection[]> {
      return ipcRenderer.invoke(IPC.collectionsList) as Promise<Collection[]>
    },
    create(
      name: string,
      bookIds: string[],
      rule?: CollectionRule | null,
      description?: string | null,
      parentId?: string | null
    ): Promise<Collection | null> {
      return ipcRenderer.invoke(
        IPC.collectionsCreate,
        name,
        bookIds,
        rule ?? null,
        description ?? null,
        parentId ?? null
      ) as Promise<Collection | null>
    },
    update(
      collectionId: string,
      patch: {
        name?: string
        description?: string | null
        bookIds?: string[]
        rule?: CollectionRule | null
        parentId?: string | null
      }
    ): Promise<Collection | null> {
      return ipcRenderer.invoke(IPC.collectionsUpdate, collectionId, patch) as Promise<Collection | null>
    },
    remove(collectionId: string): Promise<boolean> {
      return ipcRenderer.invoke(IPC.collectionsDelete, collectionId) as Promise<boolean>
    },
  },

  settings: {
    get(): Promise<AppSettingsPayload> {
      return ipcRenderer.invoke(IPC.settingsGet) as Promise<AppSettingsPayload>
    },
    set(patch: Partial<AppSettingsPayload>): Promise<AppSettingsPayload> {
      return ipcRenderer.invoke(IPC.settingsSet, patch) as Promise<AppSettingsPayload>
    },
  },

  cache: {
    info(): Promise<CacheInfo> {
      return ipcRenderer.invoke(IPC.cacheInfo) as Promise<CacheInfo>
    },
    choose(): Promise<string | null> {
      return ipcRenderer.invoke(IPC.cacheChoose) as Promise<string | null>
    },
    move(targetDir: string): Promise<CacheMoveResult> {
      return ipcRenderer.invoke(IPC.cacheMove, targetDir) as Promise<CacheMoveResult>
    },
    clear(): Promise<CacheInfo> {
      return ipcRenderer.invoke(IPC.cacheClear) as Promise<CacheInfo>
    },
  },

  pages: {
    open(bookId: string): Promise<OpenBookResult> {
      return ipcRenderer.invoke(IPC.pagesOpen, bookId) as Promise<OpenBookResult>
    },
    getPage(bookId: string, index: number): Promise<PagePayload> {
      return ipcRenderer.invoke(IPC.pagesGet, bookId, index) as Promise<PagePayload>
    },
    sizes(bookId: string): Promise<Array<ComicPageSize | null>> {
      return ipcRenderer.invoke(IPC.pagesSizes, bookId) as Promise<Array<ComicPageSize | null>>
    },
    getFile(bookId: string): Promise<Uint8Array> {
      return ipcRenderer.invoke(IPC.pagesFile, bookId) as Promise<Uint8Array>
    },
  },

  pdf: {
    marks(bookId: string): Promise<PdfMark[]> {
      return ipcRenderer.invoke(IPC.pdfMarksLoad, bookId) as Promise<PdfMark[]>
    },
    saveMarks(bookId: string, marks: PdfMark[]): Promise<void> {
      return ipcRenderer.invoke(IPC.pdfMarksSave, bookId, marks) as Promise<void>
    },
    exportOrganized(bookId: string, plan: PdfPagePlan): Promise<PdfExportResult> {
      return ipcRenderer.invoke(IPC.pdfExportOrganized, bookId, plan) as Promise<PdfExportResult>
    },
    exportAnnotated(bookId: string, marks: PdfMark[]): Promise<PdfExportResult> {
      return ipcRenderer.invoke(IPC.pdfExportAnnotated, bookId, marks) as Promise<PdfExportResult>
    },
    exportMarkdown(bookId: string, pages?: number[]): Promise<PdfTextExportResult> {
      return ipcRenderer.invoke(IPC.pdfExportMarkdown, bookId, pages) as Promise<PdfTextExportResult>
    },
    optimize(bookId: string): Promise<PdfOptimizeResult> {
      return ipcRenderer.invoke(IPC.pdfOptimize, bookId) as Promise<PdfOptimizeResult>
    },
    beginImageExport(bookId: string, format: 'png' | 'jpg'): Promise<PdfImageExportStart> {
      return ipcRenderer.invoke(IPC.pdfImageBegin, bookId, format) as Promise<PdfImageExportStart>
    },
    writeImageExport(token: string, pageIndex: number, dataBase64: string): Promise<void> {
      return ipcRenderer.invoke(IPC.pdfImageWrite, token, pageIndex, dataBase64) as Promise<void>
    },
    finishImageExport(token: string): Promise<PdfImageExportFinish> {
      return ipcRenderer.invoke(IPC.pdfImageFinish, token) as Promise<PdfImageExportFinish>
    },
    abortImageExport(token: string): Promise<void> {
      return ipcRenderer.invoke(IPC.pdfImageAbort, token) as Promise<void>
    },
    pickInsertFile(): Promise<PdfInsertPick | null> {
      return ipcRenderer.invoke(IPC.pdfInsertPick) as Promise<PdfInsertPick | null>
    },
    insertFile(bookId: string, afterIndex: number, token: string): Promise<PdfInsertResult> {
      return ipcRenderer.invoke(IPC.pdfInsertApply, bookId, afterIndex, token) as Promise<PdfInsertResult>
    }
  },

  ai: {
    status(): Promise<AiStatus> {
      return ipcRenderer.invoke(IPC.aiStatus) as Promise<AiStatus>
    },
    setKey(key: string): Promise<AiStatus> {
      return ipcRenderer.invoke(IPC.aiSetKey, key) as Promise<AiStatus>
    },
    clearKey(): Promise<AiStatus> {
      return ipcRenderer.invoke(IPC.aiClearKey) as Promise<AiStatus>
    },
    complete(request: AiCompleteRequest): Promise<AiCompleteResult> {
      return ipcRenderer.invoke(IPC.aiComplete, request) as Promise<AiCompleteResult>
    },
    cancel(requestId: string): Promise<boolean> {
      return ipcRenderer.invoke(IPC.aiCancel, requestId) as Promise<boolean>
    }
  },

  translations: {
    get(bookId: string): Promise<TranslationBookState> {
      return ipcRenderer.invoke(IPC.translationGet, bookId) as Promise<TranslationBookState>
    },
    putChapter(
      bookId: string,
      entry: Omit<TranslationChapterRecord, 'translatedAt'> & { translatedAt?: string }
    ): Promise<TranslationBookState> {
      return ipcRenderer.invoke(IPC.translationPutChapter, bookId, entry) as Promise<TranslationBookState>
    },
    clear(bookId: string): Promise<TranslationBookState> {
      return ipcRenderer.invoke(IPC.translationClear, bookId) as Promise<TranslationBookState>
    }
  },

  fonts: {
    list(): Promise<CustomFontInfo[]> {
      return ipcRenderer.invoke(IPC.fontsList) as Promise<CustomFontInfo[]>
    },
    import(): Promise<CustomFontInfo[]> {
      return ipcRenderer.invoke(IPC.fontsImport) as Promise<CustomFontInfo[]>
    },
    remove(id: string): Promise<CustomFontInfo[]> {
      return ipcRenderer.invoke(IPC.fontsRemove, id) as Promise<CustomFontInfo[]>
    }
  },

  comic: {
    ocr(
      data: ArrayBuffer,
      language: 'zh-Hans' | 'zh-Hant' | 'en' | 'ja'
    ): Promise<ComicOcrResult> {
      return ipcRenderer.invoke(IPC.comicOcr, data, language) as Promise<ComicOcrResult>
    }
  },

  dictionary: {
    status(): Promise<DictionaryStatus> {      return ipcRenderer.invoke(IPC.dictionaryStatus) as Promise<DictionaryStatus>
    },
    chooseDir(): Promise<string | null> {
      return ipcRenderer.invoke(IPC.dictionaryChooseDir) as Promise<string | null>
    },
    refresh(): Promise<DictionaryStatus> {
      return ipcRenderer.invoke(IPC.dictionaryRefresh) as Promise<DictionaryStatus>
    },
    lookup(query: string, limit?: number): Promise<DictionaryLookupResult> {
      return ipcRenderer.invoke(IPC.dictionaryLookup, query, limit) as Promise<DictionaryLookupResult>
    }
  },

  appLock: {
    status(): Promise<AppLockStatus> {
      return ipcRenderer.invoke(IPC.appLockStatus) as Promise<AppLockStatus>
    },
    setup(pin: string): Promise<AppLockStatus> {
      return ipcRenderer.invoke(IPC.appLockSetup, pin) as Promise<AppLockStatus>
    },
    change(currentPin: string, nextPin: string): Promise<AppLockStatus> {
      return ipcRenderer.invoke(IPC.appLockChange, currentPin, nextPin) as Promise<AppLockStatus>
    },
    disable(currentPin: string): Promise<AppLockStatus> {
      return ipcRenderer.invoke(IPC.appLockDisable, currentPin) as Promise<AppLockStatus>
    },
    lock(): Promise<AppLockStatus> {
      return ipcRenderer.invoke(IPC.appLockLock) as Promise<AppLockStatus>
    },
    unlock(pin: string): Promise<AppLockStatus> {
      return ipcRenderer.invoke(IPC.appLockUnlock, pin) as Promise<AppLockStatus>
    }
  },

  bookmarks: {
    list(bookId: string): Promise<PageBookmark[]> {
      return ipcRenderer.invoke(IPC.bookmarksList, bookId) as Promise<PageBookmark[]>
    },
    toggle(bookId: string, pageIndex: number, title?: string): Promise<BookmarkToggle> {
      return ipcRenderer.invoke(IPC.bookmarksToggle, bookId, pageIndex, title) as Promise<BookmarkToggle>
    },
  },

  novel: {
    open(bookId: string): Promise<NovelOpenResult> {
      return ipcRenderer.invoke(IPC.novelOpen, bookId) as Promise<NovelOpenResult>
    },
    chapter(bookId: string, index: number): Promise<NovelChapterResult> {
      return ipcRenderer.invoke(IPC.novelChapter, bookId, index) as Promise<NovelChapterResult>
    },
    bookText(bookId: string, maxChars?: number): Promise<NovelBookTextResult> {
      return ipcRenderer.invoke(IPC.novelBookText, bookId, maxChars) as Promise<NovelBookTextResult>
    },
    resource(bookId: string, name: string): Promise<PagePayload | null> {
      return ipcRenderer.invoke(IPC.novelResource, bookId, name) as Promise<PagePayload | null>
    },
    search(
      bookId: string,
      query: string,
      limit?: number,
      requestId?: string,
      timeBudgetMs?: number
    ): Promise<NovelSearchResult> {
      return ipcRenderer.invoke(IPC.novelSearch, bookId, query, limit, requestId, timeBudgetMs) as Promise<NovelSearchResult>
    },
    cancelSearch(requestId: string): Promise<boolean> {
      return ipcRenderer.invoke(IPC.novelSearchCancel, requestId) as Promise<boolean>
    },
    onSearchProgress(listener: (progress: NovelSearchProgress) => void): () => void {
      const handler = (_event: IpcRendererEvent, progress: NovelSearchProgress): void => listener(progress)
      ipcRenderer.on(IPC.novelSearchProgress, handler)
      return () => {
        ipcRenderer.removeListener(IPC.novelSearchProgress, handler)
      }
    },
  },

  annotations: {
    list(bookId: string): Promise<Annotation[]> {
      return ipcRenderer.invoke(IPC.annotationsList, bookId) as Promise<Annotation[]>
    },
    all(): Promise<AnnotationWithBook[]> {
      return ipcRenderer.invoke(IPC.annotationsAll) as Promise<AnnotationWithBook[]>
    },
    create(input: AnnotationDraft & { bookId: string }): Promise<Annotation> {
      return ipcRenderer.invoke(IPC.annotationsCreate, input) as Promise<Annotation>
    },
    update(id: string, patch: AnnotationPatch): Promise<Annotation> {
      return ipcRenderer.invoke(IPC.annotationsUpdate, id, patch) as Promise<Annotation>
    },
    remove(id: string): Promise<void> {
      return ipcRenderer.invoke(IPC.annotationsRemove, id) as Promise<void>
    },
    export(
      format: AnnotationExportFormat,
      bookId?: string,
      ids?: string[]
    ): Promise<AnnotationExportResult | null> {
      return ipcRenderer.invoke(IPC.annotationsExport, format, bookId, ids) as Promise<AnnotationExportResult | null>
    },
  },

  audio: {
    list(bookId: string): Promise<AudioTrack[]> {
      return ipcRenderer.invoke(IPC.audioList, bookId) as Promise<AudioTrack[]>
    },
    add(bookId: string): Promise<AudioTrack[]> {
      return ipcRenderer.invoke(IPC.audioAdd, bookId) as Promise<AudioTrack[]>
    },
    remove(bookId: string, trackId: string): Promise<AudioTrack[]> {
      return ipcRenderer.invoke(IPC.audioRemove, bookId, trackId) as Promise<AudioTrack[]>
    },
    update(
      bookId: string,
      trackId: string,
      patch: { duration?: number; name?: string }
    ): Promise<AudioTrack[]> {
      return ipcRenderer.invoke(IPC.audioUpdate, bookId, trackId, patch) as Promise<AudioTrack[]>
    },
  },

  tts: {
    status(): Promise<TtsStatus> {
      return ipcRenderer.invoke(IPC.ttsStatus) as Promise<TtsStatus>
    },
    synthesize(text: string, engine?: 'system' | 'edge' | 'openai'): Promise<TtsSynthesisResult> {
      return ipcRenderer.invoke(IPC.ttsSynthesize, text, engine) as Promise<TtsSynthesisResult>
    },
    setOpenAiKey(key: string): Promise<TtsStatus> {
      return ipcRenderer.invoke(IPC.ttsSetKey, key) as Promise<TtsStatus>
    },
    clearOpenAiKey(): Promise<TtsStatus> {
      return ipcRenderer.invoke(IPC.ttsClearKey) as Promise<TtsStatus>
    },
  },

  opdsServer: {
    status(): Promise<OpdsServerStatus> {
      return ipcRenderer.invoke(IPC.opdsServerStatus) as Promise<OpdsServerStatus>
    },
    start(): Promise<OpdsServerStatus> {
      return ipcRenderer.invoke(IPC.opdsServerStart) as Promise<OpdsServerStatus>
    },
    stop(): Promise<OpdsServerStatus> {
      return ipcRenderer.invoke(IPC.opdsServerStop) as Promise<OpdsServerStatus>
    },
    savePassword(password: string): Promise<OpdsServerStatus> {
      return ipcRenderer.invoke(IPC.opdsServerSetPassword, password) as Promise<OpdsServerStatus>
    },
    clearPassword(): Promise<OpdsServerStatus> {
      return ipcRenderer.invoke(IPC.opdsServerClearPassword) as Promise<OpdsServerStatus>
    },
  },

  /**
   * 局域网 Web 访问。Electron 与 Web 共用同一份 preload，桥只是把 `invoke`
   * 换成同源 HTTP：Web 侧 `status()` 拿到的 token 恒为 null，启停 / 重新生成令牌
   * 由主进程显式拒绝（只归本机窗口，见 main/ipc/web.ts）。
   */
  webServer: {
    status(): Promise<WebServerStatus> {
      return ipcRenderer.invoke(IPC.webServerStatus) as Promise<WebServerStatus>
    },
    start(): Promise<WebServerStatus> {
      return ipcRenderer.invoke(IPC.webServerStart) as Promise<WebServerStatus>
    },
    stop(): Promise<WebServerStatus> {
      return ipcRenderer.invoke(IPC.webServerStop) as Promise<WebServerStatus>
    },
    regenerateToken(): Promise<WebServerStatus> {
      return ipcRenderer.invoke(IPC.webServerRegenerateToken) as Promise<WebServerStatus>
    },
  },

  notes: {
    chooseObsidianDir(): Promise<string | null> {
      return ipcRenderer.invoke(IPC.notesChooseObsidianDir) as Promise<string | null>
    },
    exportToObsidian(bookId?: string, ids?: string[]): Promise<NotesExportResult> {
      return ipcRenderer.invoke(IPC.notesExportObsidian, bookId, ids) as Promise<NotesExportResult>
    },
    exportToNotion(bookId?: string, ids?: string[]): Promise<NotesExportResult> {
      return ipcRenderer.invoke(IPC.notesExportNotion, bookId, ids) as Promise<NotesExportResult>
    },
    setNotionToken(token: string): Promise<boolean> {
      return ipcRenderer.invoke(IPC.notesSetNotionToken, token) as Promise<boolean>
    },
    clearNotionToken(): Promise<boolean> {
      return ipcRenderer.invoke(IPC.notesClearNotionToken) as Promise<boolean>
    },
  },

  covers: {
    ensure(bookId: string): Promise<boolean> {
      return ipcRenderer.invoke(IPC.coverEnsure, bookId) as Promise<boolean>
    },
    save(bookId: string, data: Uint8Array, mediaType: string): Promise<void> {
      return ipcRenderer.invoke(IPC.coverSave, bookId, data, mediaType) as Promise<void>
    },
    pickCustom(bookId: string) {
      return ipcRenderer.invoke(IPC.coverPickCustom, bookId)
    },
    resetCustom(bookId: string) {
      return ipcRenderer.invoke(IPC.coverResetCustom, bookId)
    },
  },

  data: {
    info(): Promise<DataLocationInfo> {
      return ipcRenderer.invoke(IPC.dataInfo) as Promise<DataLocationInfo>
    },
    chooseLocation(): Promise<string | null> {
      return ipcRenderer.invoke(IPC.dataChooseLocation) as Promise<string | null>
    },
    migrate(targetDir: string): Promise<MigrationResult> {
      return ipcRenderer.invoke(IPC.dataMigrate, targetDir) as Promise<MigrationResult>
    },
    backupCreate(): Promise<BackupCreateResult> {
      return ipcRenderer.invoke(IPC.dataBackupCreate) as Promise<BackupCreateResult>
    },
    backupList(): Promise<BackupListItem[]> {
      return ipcRenderer.invoke(IPC.dataBackupList) as Promise<BackupListItem[]>
    },
    backupRestore(filePath: string): Promise<RestoreStageResult> {
      return ipcRenderer.invoke(IPC.dataBackupRestore, filePath) as Promise<RestoreStageResult>
    },
    backupDelete(filePath: string): Promise<void> {
      return ipcRenderer.invoke(IPC.dataBackupDelete, filePath) as Promise<void>
    },
    backupReveal(filePath: string): Promise<void> {
      return ipcRenderer.invoke(IPC.dataBackupReveal, filePath) as Promise<void>
    },
    snapshotUpload(keep: number): Promise<WebdavSnapshotResult> {
      return ipcRenderer.invoke(IPC.dataSnapshotUpload, keep) as Promise<WebdavSnapshotResult>
    },
    snapshotRemoteList(): Promise<WebdavSnapshotItem[]> {
      return ipcRenderer.invoke(IPC.dataSnapshotRemoteList) as Promise<WebdavSnapshotItem[]>
    },
    snapshotDownload(item: WebdavSnapshotItem): Promise<WebdavDownloadResult> {
      return ipcRenderer.invoke(IPC.dataSnapshotDownload, item) as Promise<WebdavDownloadResult>
    },
    snapshotPrune(keep: number): Promise<WebdavSnapshotResult> {
      return ipcRenderer.invoke(IPC.dataSnapshotPrune, keep) as Promise<WebdavSnapshotResult>
    },
    relaunch(): Promise<void> {
      return ipcRenderer.invoke(IPC.dataRelaunch) as Promise<void>
    },
    onMigrationProgress(listener: (progress: MigrationProgress) => void): () => void {
      const handler = (_event: IpcRendererEvent, progress: MigrationProgress): void => {
        listener(progress)
      }
      ipcRenderer.on(IPC.dataMigrationProgress, handler)
      return () => {
        ipcRenderer.removeListener(IPC.dataMigrationProgress, handler)
      }
    },
  },

  coverUrl(bookId: string): string {
    return `lpcover://cover/${encodeURIComponent(bookId)}`
  },

  update: {
    check() {
      return ipcRenderer.invoke(IPC.updateCheck) as Promise<UpdateCheckResult>
    },
    openReleases() {
      return ipcRenderer.invoke(IPC.updateOpenReleases) as Promise<void>
    },
    version() {
      return ipcRenderer.invoke(IPC.appVersion) as Promise<string>
    },
  },

  system: {
    openFolder(path: string): Promise<void> {
      return ipcRenderer.invoke(IPC.openFolder, path) as Promise<void>
    },
  },

  pathForFile(file: File): string {
    return webUtils.getPathForFile(file)
  },

  logs: {
    tail(lines: number): Promise<string[]> {
      return ipcRenderer.invoke(IPC.logTail, lines) as Promise<string[]>
    },
    exportToFile(): Promise<string | null> {
      return ipcRenderer.invoke(IPC.logExport) as Promise<string | null>
    },
    clear(): Promise<void> {
      return ipcRenderer.invoke(IPC.logClear) as Promise<void>
    },
    dir(): Promise<string> {
      return ipcRenderer.invoke(IPC.logDir) as Promise<string>
    },
    write(level: 'info' | 'warn' | 'error', message: string): void {
      void ipcRenderer.invoke(IPC.logWrite, level, message).catch(() => undefined)
    },
  },

  reading: {
    stats() {
      return ipcRenderer.invoke(IPC.readingStats)
    },
    bookTotals(): Promise<ReadingBookTotals> {
      return ipcRenderer.invoke(IPC.readingBookTotals) as Promise<ReadingBookTotals>
    },
    sessions(limit = 300): Promise<ReadingSessionRow[]> {
      return ipcRenderer.invoke(IPC.readingSessions, limit) as Promise<ReadingSessionRow[]>
    },
    recordSession(input: ReadingSessionInput): Promise<ReadingSessionResult> {
      return ipcRenderer.invoke(IPC.readingRecordSession, input) as Promise<ReadingSessionResult>
    },
    goal() {
      return ipcRenderer.invoke(IPC.readingGoal)
    },
    setGoal(dailyMinutes: number) {
      return ipcRenderer.invoke(IPC.readingSetGoal, dailyMinutes)
    },
    achievements() {
      return ipcRenderer.invoke(IPC.readingAchievements)
    },
  },

  sync: {
    status() {
      return ipcRenderer.invoke(IPC.syncStatus)
    },
    run() {
      return ipcRenderer.invoke(IPC.syncRun)
    },
    test() {
      return ipcRenderer.invoke(IPC.syncTest)
    },
    saveCredential(password: string) {
      return ipcRenderer.invoke(IPC.syncSaveCredential, password)
    },
    clearCredential() {
      return ipcRenderer.invoke(IPC.syncClearCredential)
    },
  },

  plugins: {
    list(): Promise<PluginListItem[]> {      return ipcRenderer.invoke(IPC.plugins.list) as Promise<PluginListItem[]>
    },
    detail(id: string): Promise<PluginDetail | null> {
      return ipcRenderer.invoke(IPC.plugins.detail, id) as Promise<PluginDetail | null>
    },
    setEnabled(id: string, enabled: boolean): Promise<PluginDetail | null> {
      return ipcRenderer.invoke(IPC.plugins.setEnabled, id, enabled) as Promise<PluginDetail | null>
    },
    setSetting(id: string, key: string, value: PluginConfigValue): Promise<PluginDetail | null> {
      // 不经 JSON 化：值可能是数字 / 布尔 / 字符串，结构化克隆本来就能原样传
      return ipcRenderer.invoke(IPC.plugins.setSetting, id, key, value) as Promise<PluginDetail | null>
    },
    grant(
      id: string,
      permission: PluginPermission,
      decision: 'allow' | 'deny'
    ): Promise<PluginDetail | null> {
      return ipcRenderer.invoke(IPC.plugins.grant, id, permission, decision) as Promise<PluginDetail | null>
    },
    reload(): Promise<PluginListItem[]> {
      return ipcRenderer.invoke(IPC.plugins.reload) as Promise<PluginListItem[]>
    },
    acknowledgeTrust(id: string): Promise<PluginDetail | null> {
      return ipcRenderer.invoke(IPC.plugins.acknowledgeTrust, id) as Promise<PluginDetail | null>
    },
    invoke(id: string, command: string, payload: unknown): Promise<PluginInvokeResult> {
      // ⚠️ payload 必须原样透传：整页图片字节是 Uint8Array，JSON 化之后插件就解不出图了
      return ipcRenderer.invoke(IPC.plugins.invoke, id, command, payload) as Promise<PluginInvokeResult>
    },
    catalogSources(): Promise<PluginCatalogSource[]> {
      return ipcRenderer.invoke(IPC.plugins.catalogSources) as Promise<PluginCatalogSource[]>
    },
    themes(): Promise<PluginThemeEntry[]> {
      // 只返回启用中的 theme 插件声明；渲染层负责把它们渲染成「外观 → 主题」里的选项
      return ipcRenderer.invoke(IPC.plugins.themes) as Promise<PluginThemeEntry[]>
    },
    openDir(): Promise<PluginOpenDirResult> {
      // 不带任何参数：目录由主进程自己决定，渲染层没有"指定一个目录"的能力（见 shared/ipc.ts）
      return ipcRenderer.invoke(IPC.plugins.openDir) as Promise<PluginOpenDirResult>
    },
  },

  window: extraWindowApi,

  platform: process.platform,
}

contextBridge.exposeInMainWorld('reader', api)
