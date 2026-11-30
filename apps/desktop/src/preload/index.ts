/**
 * 预加载：唯一的 IPC 桥。
 *
 * 只暴露 ReaderApi 里的能力，外加两项宿主信息（coverUrl / platform）。
 * 渲染进程永远拿不到 ipcRenderer 本体，也就无法构造任意 channel。
 */

import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type {
  BookmarkToggle,
  BookKind,
  BookMetaPatch,
  BookProgress,
  Collection,
  CollectionRule,
  PageBookmark,
  RemoteMountConfig,
  RemoteProbeResult,
  ScanProgress,
  SourceRecord,
  TagNode
} from '@reader/core'
import { IPC } from '../shared/ipc'
import type {
  AppSettingsPayload,
  CacheInfo,
  CacheMoveResult,
  DataLocationInfo,
  ImportResult,
  MigrationProgress,
  MigrationResult,
  NovelChapterResult,
  NovelOpenResult,
  OpenBookResult,
  PagePayload,
  PluginOpenDirResult,
  ReaderApi,
} from '../shared/ipc'
import type {
  PluginConfigValue,
  PluginDetail,
  PluginInvokeResult,
  PluginListItem,
  PluginPermission,
} from '../shared/pluginApi'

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

  library: {
    list() {
      return ipcRenderer.invoke(IPC.libraryList)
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
    getFile(bookId: string): Promise<Uint8Array> {
      return ipcRenderer.invoke(IPC.pagesFile, bookId) as Promise<Uint8Array>
    },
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
    resource(bookId: string, name: string): Promise<PagePayload | null> {
      return ipcRenderer.invoke(IPC.novelResource, bookId, name) as Promise<PagePayload | null>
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

  plugins: {
    list(): Promise<PluginListItem[]> {
      return ipcRenderer.invoke(IPC.plugins.list) as Promise<PluginListItem[]>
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
    openDir(): Promise<PluginOpenDirResult> {
      // 不带任何参数：目录由主进程自己决定，渲染层没有"指定一个目录"的能力（见 shared/ipc.ts）
      return ipcRenderer.invoke(IPC.plugins.openDir) as Promise<PluginOpenDirResult>
    },
  },

  window: extraWindowApi,

  platform: process.platform,
}

contextBridge.exposeInMainWorld('reader', api)
