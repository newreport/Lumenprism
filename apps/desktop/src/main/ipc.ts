/**
 * IPC 边界：把 ReaderApi 的每个方法映射成一个 handler。
 *
 * 铁律：
 *  - channel 名一律取 IPC.* 常量，不在两侧硬编码字符串。
 *  - 每个 handler 都包 try/catch，抛出的 message 面向用户可读（中文），
 *    任何异常都不得让主进程崩溃。
 *  - 参数在这里做最后一道校验，业务层假设入参合法。
 */

import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import type {
  BookKind,
  BookMetaPatch,
  BookProgress,
  CollectionRule,
  FileSystemProvider,
  MountKind,
  RemoteMountConfig,
  ScanProgress,
  ScanResult,
  SourceRecord,
  TagNode
} from '@reader/core'
import { IPC } from '../shared/ipc'
import type {
  AppSettingsPayload,
  CacheInfo,
  CacheMoveResult,
  DataLocationInfo,
  MigrationProgress,
  MigrationResult
} from '../shared/ipc'
import type { LibraryStore } from './store/libraryStore'
import { sourceIdFor } from './store/libraryStore'
import type { SettingsStore } from './store/settingsStore'
import type { CacheRootInfo } from './store/cacheRoot'
import { cacheSize } from './store/cacheRoot'
import type { Scanner } from './library/scanner'
import type { ReaderService } from './library/readerService'
import type { NovelService } from './library/novelService'
import type { CoverService } from './covers/coverService'
import type { RemotePageCache } from './covers/remotePageCache'
import type { FileOpsService } from './library/fileOps'
import type { DataRootInfo } from './store/dataRoot'
import { writeRootPointer } from './store/dataRoot'
import { migrateDataRoot } from './store/migrateStore'

const MAX_COVER_BYTES = 12 * 1024 * 1024
/** 统计数据根占用时的最大递归深度（covers 在第二层，够用） */
const SIZE_SCAN_MAX_DEPTH = 3
/** 缓存搬迁时的最大文件数：超过这个量级说明用户指错了目录 */
const CACHE_MOVE_MAX_FILES = 200000

export interface IpcContext {
  store: LibraryStore
  scanner: Scanner
  reader: ReaderService
  novel: NovelService
  covers: CoverService
  /** 远程源的第一页缓存：扫描后后台补，不阻塞扫描 */
  remotePages: RemotePageCache
  dataRoot: DataRootInfo
  settings: SettingsStore
  cacheRoot: CacheRootInfo
  fileOps: FileOpsService
  /** userData 根（窗口状态等宿主文件用它；指针位置由 dataRoot 决定） */
  userDataDir: string
  getProvider: (source: SourceRecord) => FileSystemProvider
  /** 挂载远程源：返回建好的 source 记录 */
  mountRemote: (config: RemoteMountConfig) => Promise<SourceRecord>
  emitProgress: (progress: ScanProgress) => void
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message
  return String(error)
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`参数 ${field} 无效`)
  return value
}

function requireBookKind(value: unknown): BookKind {
  if (value === 'comic' || value === 'novel' || value === 'unsupported') return value
  throw new Error('参数 kind 无效：只能是 comic / novel / unsupported')
}

function requireProgress(value: unknown): Omit<BookProgress, 'updatedAt'> {
  if (typeof value !== 'object' || value === null) throw new Error('参数 progress 无效')
  const raw = value as Record<string, unknown>
  const permille = raw['permille']
  const pageIndex = raw['pageIndex']
  const charOffset = raw['charOffset']
  if (typeof permille !== 'number' || !Number.isFinite(permille)) throw new Error('进度 permille 必须是有限数字')
  return {
    permille,
    pageIndex: typeof pageIndex === 'number' && Number.isFinite(pageIndex) ? pageIndex : 0,
    charOffset: typeof charOffset === 'number' && Number.isFinite(charOffset) ? charOffset : 0,
  }
}

/**
 * 元信息 patch 校验：只收白名单字段，其余忽略。
 * 真正的清洗（去重 / 限长 / 限量）在 store.updateMeta 里做，这里只保证形状正确，
 * 避免把 undefined / 函数 / 嵌套对象放进结构化克隆通道。
 */
function requireMetaPatch(value: unknown): BookMetaPatch {
  if (typeof value !== 'object' || value === null) throw new Error('参数 patch 无效')
  const raw = value as Record<string, unknown>
  const patch: BookMetaPatch = {}
  if ('tags' in raw) {
    if (!Array.isArray(raw['tags'])) throw new Error('标签必须是字符串数组')
    patch.tags = (raw['tags'] as unknown[]).filter((tag): tag is string => typeof tag === 'string')
  }
  if ('tagIds' in raw) {
    if (!Array.isArray(raw['tagIds'])) throw new Error('标签 ID 必须是字符串数组')
    patch.tagIds = (raw['tagIds'] as unknown[]).filter((id): id is string => typeof id === 'string')
  }
  if ('author' in raw) {
    if (raw['author'] !== null && typeof raw['author'] !== 'string') throw new Error('作者必须是字符串或 null')
    patch.author = raw['author'] as string | null
  }
  if ('series' in raw) {
    if (raw['series'] !== null && typeof raw['series'] !== 'string') throw new Error('系列必须是字符串或 null')
    patch.series = raw['series'] as string | null
  }
  if ('seriesIndex' in raw) {
    const index = raw['seriesIndex']
    if (index !== null && (typeof index !== 'number' || !Number.isFinite(index))) {
      throw new Error('卷号必须是数字或 null')
    }
    patch.seriesIndex = index as number | null
  }
  if (Object.keys(patch).length === 0) throw new Error('patch 里没有任何可更新的字段')
  return patch
}

/** 远程挂载配置校验：scheme 必须是三种受支持的协议。 */
function requireRemoteConfig(value: unknown): RemoteMountConfig {
  if (typeof value !== 'object' || value === null) throw new Error('参数 config 无效')
  const raw = value as Record<string, unknown>
  const uri = raw['uri']
  if (typeof uri !== 'string' || uri.trim().length === 0) throw new Error('请填写挂载地址')
  const scheme = /^([a-z0-9+.-]+):\/\//i.exec(uri.trim())?.[1]?.toLowerCase() ?? ''
  if (scheme !== 'smb' && scheme !== 'ftp' && scheme !== 'webdav') {
    throw new Error('暂只支持 smb://、ftp://、webdav:// 三种地址')
  }
  const config: RemoteMountConfig = { kind: scheme, uri: uri.trim() }
  if (typeof raw['username'] === 'string' && raw['username'].length > 0) {
    config.username = raw['username']
  }
  if (typeof raw['password'] === 'string' && raw['password'].length > 0) {
    config.password = raw['password']
  }
  if (typeof raw['domain'] === 'string' && raw['domain'].length > 0) {
    config.domain = raw['domain']
  }
  if (raw['secure'] === true) config.secure = true
  if (typeof raw['port'] === 'number' && Number.isFinite(raw['port'])) {
    config.port = Math.trunc(raw['port'])
  }
  if (typeof raw['label'] === 'string' && raw['label'].trim().length > 0) {
    config.label = raw['label'].trim().slice(0, 60)
  }
  return config
}

/** 合集规则校验：kind 走白名单，避免把任意对象塞进结构化克隆通道。 */
function requireRule(value: unknown): CollectionRule | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object') throw new Error('参数 rule 无效')
  const raw = value as Record<string, unknown>
  const kind = raw['kind']
  const ruleValue = raw['value']
  if (typeof ruleValue !== 'string') throw new Error('参数 rule 无效')
  if (kind === 'kind') {
    if (ruleValue !== 'comic' && ruleValue !== 'novel' && ruleValue !== 'unsupported') {
      throw new Error('参数 rule 无效')
    }
    return { kind: 'kind', value: ruleValue }
  }
  if (kind === 'tag' || kind === 'source' || kind === 'series') {
    return { kind, value: ruleValue }
  }
  throw new Error('参数 rule 无效')
}

function requireStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) throw new Error(`参数 ${field} 必须是字符串数组`)
  return (value as unknown[]).filter((item): item is string => typeof item === 'string')
}

function windowOf(event: IpcMainEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

/** 封面字节：renderer 传过来的是 Uint8Array（结构化克隆后仍是），其余一律拒绝。 */
function requireBytes(value: unknown, field: string): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
  }
  throw new Error(`参数 ${field} 无效：需要二进制数据`)
}

const MEDIA_TYPE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

/** mediaType 只用于推断扩展名；推断不出就按 jpg 交给 nativeImage 重新编码。 */
function extensionForMediaType(mediaType: string): string {
  return MEDIA_TYPE_EXTENSIONS[mediaType.toLowerCase()] ?? 'jpg'
}

/** 数据根占用：限深递归，跳过符号链接（防环）。 */
async function directorySize(dir: string, depth: number): Promise<number> {
  if (depth > SIZE_SCAN_MAX_DEPTH) return 0
  let dirents
  try {
    dirents = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  let total = 0
  for (const dirent of dirents) {
    if (dirent.isSymbolicLink()) continue
    const full = path.join(dir, dirent.name)
    if (dirent.isDirectory()) {
      total += await directorySize(full, depth + 1)
      continue
    }
    if (!dirent.isFile()) continue
    try {
      total += (await fsp.stat(full)).size
    } catch {
      // 统计失败不影响设置页展示
    }
  }
  return total
}

export function registerIpcHandlers(context: IpcContext): void {
  const {
    store,
    scanner,
    reader,
    novel,
    covers,
    remotePages,
    dataRoot,
    settings,
    cacheRoot,
    fileOps,
    getProvider,
    mountRemote,
    emitProgress,
  } = context

  /** 统一包装：保证异常变成「一条可读的中文 message」，而不是堆栈。 */
  const handle = (channel: string, fn: (...args: unknown[]) => unknown): void => {
    ipcMain.handle(channel, async (_event, ...args: unknown[]) => {
      try {
        return await fn(...args)
      } catch (error) {
        throw new Error(messageOf(error))
      }
    })
  }

  /** 需要向发起方 webContents 推事件的通道（迁移进度） */
  const handleWithEvent = (
    channel: string,
    fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
  ): void => {
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      try {
        return await fn(event, ...args)
      } catch (error) {
        throw new Error(messageOf(error))
      }
    })
  }

  const sendMigrationProgress = (event: IpcMainInvokeEvent, progress: MigrationProgress): void => {
    if (event.sender.isDestroyed()) return
    try {
      event.sender.send(IPC.dataMigrationProgress, progress)
    } catch {
      // 窗口在迁移过程中被关掉：进度没人收，迁移本身继续
    }
  }

  // ── sources ───────────────────────────────────────────────────────────

  handle(IPC.sourcesList, () => store.listSources())

  handle(IPC.sourcesMountLocal, async () => {
    const result = await dialog.showOpenDialog({
      title: '选择要挂载的文件夹',
      buttonLabel: '挂载',
      properties: ['openDirectory'],
    })
    if (result.canceled) return null
    const picked = result.filePaths[0]
    if (picked === undefined || picked.length === 0) return null

    const absolute = path.resolve(picked)
    const duplicated = store
      .listSources()
      .find(
        (source) =>
          source.kind === 'local' && path.resolve(source.uri).toLowerCase() === absolute.toLowerCase(),
      )
    if (duplicated !== undefined) return duplicated

    const source: SourceRecord = {
      id: sourceIdFor('local', absolute),
      kind: 'local',
      label: path.basename(absolute) || absolute,
      uri: absolute,
      createdAt: Date.now(),
    }
    store.addSource(source)

    // 先返回 source 让书架先渲染，扫描通过进度事件推进
    void scanner.scan(source.id).catch((error: unknown) => {
      console.error('[scan] 首次扫描失败：', error)
      emitProgress({
        sourceId: source.id,
        phase: 'failed',
        scanned: 0,
        total: 0,
        currentPath: '',
        counts: { comic: 0, novel: 0, unsupported: 0, pending: 0 },
      })
    })

    return source
  })

  handle(IPC.sourcesRemove, async (sourceIdArg) => {
    const sourceId = requireString(sourceIdArg, 'sourceId')
    if (store.getSource(sourceId) === null) throw new Error('这个挂载源已经不存在了')

    await reader.closeSource(sourceId)
    await novel.closeSource(sourceId)
    const removed = store.removeSource(sourceId)

    // 顺手清掉这批书的封面缓存，避免 covers 目录无限增长
    await Promise.all(removed.map((book) => covers.remove(book.id)))
  })

  handle(IPC.sourcesMountRemote, async (configArg) => {
    const config = requireRemoteConfig(configArg)
    const source = await mountRemote(config)
    // 扫描通过进度事件推进：远程源可能很慢，不能让 IPC 调用一直挂着
    void scanner.scan(source.id).catch((error: unknown) => {
      console.error('[scan] 远程源首次扫描失败：', error)
      emitProgress({
        sourceId: source.id,
        phase: 'failed',
        scanned: 0,
        total: 0,
        currentPath: '',
        counts: { comic: 0, novel: 0, unsupported: 0, pending: 0 },
      })
    })
    return source
  })

  // ── library ───────────────────────────────────────────────────────────

  handle(IPC.libraryList, () => store.listBooks())

  handle(IPC.libraryGet, (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return store.getBook(bookId)
  })

  handle(IPC.libraryScan, async (sourceIdArg) => {
    const sourceId = requireString(sourceIdArg, 'sourceId')
    if (store.getSource(sourceId) === null) throw new Error('这个挂载源已经不存在了，请重新挂载')
    const result = await scanner.scan(sourceId)
    // 远程源：扫描完成后在后台补第一页缓存。
    // 不 await —— 远程抽图要过网络，等它会让「扫描完成」这条提示迟迟不来。
    void warmRemotePages(sourceId)
    return result
  })

  /**
   * 补远程源的第一页缓存（后台）。
   *
   * 只有远程源才做：本地源抽封面是读本地文件，扫描时顺手就抽完了。
   */
  async function warmRemotePages(sourceId: string): Promise<void> {
    const source = store.getSource(sourceId)
    if (source === null || source.kind === 'local') return
    try {
      const books = store.listBooksOfSource(sourceId)
      if (books.length === 0) return
      const stats = await remotePages.warm(sourceId, books, getProvider(source))
      if (stats.added > 0) {
        console.info(`[remote-cache] 「${source.label}」缓存了 ${stats.added} 本第一页`)
      }
    } catch (error) {
      console.warn('[remote-cache] 补第一页缓存失败：', error)
    }
  }

  handle(IPC.libraryRescanAll, async (): Promise<ScanResult[]> => {
    const results: ScanResult[] = []
    for (const source of store.listSources()) {
      const startedAt = Date.now()
      try {
        results.push(await scanner.scan(source.id))
        // 远程源同样在扫描后后台补第一页
        void warmRemotePages(source.id)
      } catch (error) {
        results.push({
          sourceId: source.id,
          scanned: 0,
          comic: 0,
          novel: 0,
          unsupported: 0,
          pending: 0,
          elapsedMs: Date.now() - startedAt,
          warnings: [`「${source.label}」扫描失败：${messageOf(error)}`],
        })
      }
    }
    return results
  })

  handle(IPC.librarySetKind, (bookIdArg, kindArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const kind = requireBookKind(kindArg)
    const updated = store.setKind(bookId, kind)
    if (updated === null) throw new Error('书库中找不到这本书，请重新扫描')
    return updated
  })

  handle(IPC.libraryClearKind, (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const updated = store.clearKind(bookId)
    if (updated === null) throw new Error('书库中找不到这本书，请重新扫描')
    return updated
  })

  handle(IPC.librarySetMeta, (bookIdArg, patchArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const patch = requireMetaPatch(patchArg)
    const updated = store.updateMeta(bookId, patch)
    if (updated === null) throw new Error('书库中找不到这本书，请重新扫描')
    return updated
  })

  handle(IPC.librarySaveProgress, (bookIdArg, progressArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const progress = requireProgress(progressArg)
    store.saveProgress(bookId, progress)
    return undefined
  })

  handle(IPC.libraryDeleteBook, async (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const result = await fileOps.deleteBook(bookId)
    return result.book
  })

  handle(IPC.libraryRenameBook, async (bookIdArg, nameArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const newName = requireString(nameArg, 'newName')
    const result = await fileOps.renameBook(bookId, newName)
    return result.book
  })

  handle(IPC.libraryMoveBook, async (bookIdArg, destArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const dest = typeof destArg === 'string' ? destArg : ''
    const result = await fileOps.moveBook(bookId, dest)
    return result.book
  })

  // ── tags（多级标签树）──────────────────────────────────────────────────

  handle(IPC.tagsList, () => store.listTags())

  handle(IPC.tagsCreate, (nameArg, parentArg) => {
    const name = requireString(nameArg, 'name')
    const parentId = typeof parentArg === 'string' && parentArg.length > 0 ? parentArg : null
    return store.createTag(name, parentId)
  })

  handle(IPC.tagsRename, (tagIdArg, nameArg, parentArg) => {
    const tagId = requireString(tagIdArg, 'tagId')
    const name = requireString(nameArg, 'name')
    const patch: { name: string; parentId?: string | null } = { name }
    if (parentArg === null) patch.parentId = null
    else if (typeof parentArg === 'string' && parentArg.length > 0) patch.parentId = parentArg
    return store.renameTag(tagId, name, patch.parentId)
  })

  handle(IPC.tagsDelete, (tagIdArg) => {
    const tagId = requireString(tagIdArg, 'tagId')
    return store.deleteTag(tagId)
  })

  // ── collections（合集）──────────────────────────────────────────────────

  handle(IPC.collectionsList, () => store.listCollections())

  handle(IPC.collectionsCreate, (nameArg, bookIdsArg, ruleArg, descriptionArg) => {
    const name = requireString(nameArg, 'name')
    const bookIds = requireStringArray(bookIdsArg, 'bookIds')
    const rule = requireRule(ruleArg)
    const description = typeof descriptionArg === 'string' ? descriptionArg : null
    return store.createCollection(name, bookIds, rule, description)
  })

  handle(IPC.collectionsUpdate, (collectionIdArg, patchArg) => {
    const collectionId = requireString(collectionIdArg, 'collectionId')
    if (typeof patchArg !== 'object' || patchArg === null) throw new Error('参数 patch 无效')
    const raw = patchArg as Record<string, unknown>
    const patch: {
      name?: string
      description?: string | null
      bookIds?: string[]
      rule?: CollectionRule | null
    } = {}
    if ('name' in raw) patch.name = requireString(raw['name'], 'name')
    if ('description' in raw) {
      patch.description = typeof raw['description'] === 'string' ? raw['description'] : null
    }
    if ('bookIds' in raw) patch.bookIds = requireStringArray(raw['bookIds'], 'bookIds')
    if ('rule' in raw) patch.rule = requireRule(raw['rule'])
    return store.updateCollection(collectionId, patch)
  })

  handle(IPC.collectionsDelete, (collectionIdArg) => {
    const collectionId = requireString(collectionIdArg, 'collectionId')
    return store.deleteCollection(collectionId)
  })

  // ── settings & cache ───────────────────────────────────────────────────

  handle(IPC.settingsGet, (): AppSettingsPayload => settings.get())

  handle(IPC.settingsSet, (patchArg): AppSettingsPayload => {
    if (typeof patchArg !== 'object' || patchArg === null) throw new Error('参数 patch 无效')
    const raw = patchArg as Record<string, unknown>
    const patch: Partial<AppSettingsPayload> = {}
    if ('cacheDir' in raw) {
      patch.cacheDir = typeof raw['cacheDir'] === 'string' && raw['cacheDir'].length > 0 ? raw['cacheDir'] : null
    }
    if ('viewMode' in raw) patch.viewMode = raw['viewMode'] as AppSettingsPayload['viewMode']
    if ('sortKey' in raw) patch.sortKey = raw['sortKey'] as AppSettingsPayload['sortKey']
    if ('sortDir' in raw) patch.sortDir = raw['sortDir'] as AppSettingsPayload['sortDir']
    if ('sidebarCollapsed' in raw) patch.sidebarCollapsed = raw['sidebarCollapsed'] === true
    // v6 七个扁平字段。这里只搬值、不校验 —— 校验统一在 SettingsStore.sanitizeSettings：
    // 渲染层传来的脏值（枚举 / 越界数字）会被白名单过滤或夹紧，不会落盘。
    // 但如果**这里**漏掉一个字段，渲染层的写入会被静默丢弃（改了不生效），
    // 所以新增字段时这份白名单必须同步。
    if ('locale' in raw) patch.locale = raw['locale'] as AppSettingsPayload['locale']
    if ('directoryLayout' in raw) {
      patch.directoryLayout = raw['directoryLayout'] as AppSettingsPayload['directoryLayout']
    }
    if ('readerZoom' in raw) patch.readerZoom = raw['readerZoom'] as AppSettingsPayload['readerZoom']
    if ('comicDirection' in raw) {
      patch.comicDirection = raw['comicDirection'] as AppSettingsPayload['comicDirection']
    }
    if ('novelDirection' in raw) {
      patch.novelDirection = raw['novelDirection'] as AppSettingsPayload['novelDirection']
    }
    if ('novelFontSize' in raw) {
      patch.novelFontSize = raw['novelFontSize'] as AppSettingsPayload['novelFontSize']
    }
    if ('novelTheme' in raw) patch.novelTheme = raw['novelTheme'] as AppSettingsPayload['novelTheme']
    if ('pageTurnAnimation' in raw) {
      patch.pageTurnAnimation = raw['pageTurnAnimation'] as AppSettingsPayload['pageTurnAnimation']
    }
    // M2 两字段：groupCollapse 是整个对象一起搬（浅合并语义下"改一个键"＝传一张新表），
    // 值校验交给 SettingsStore.sanitizeCollapseMap（非 boolean / 空键 / 超 500 键都在那里处理）。
    if ('groupCollapse' in raw) {
      patch.groupCollapse = raw['groupCollapse'] as AppSettingsPayload['groupCollapse']
    }
    if ('continuousScope' in raw) {
      patch.continuousScope = raw['continuousScope'] as AppSettingsPayload['continuousScope']
    }
    // REQ-17 / REQ-18 / REQ-20 / REQ-21 六个新字段，同样必须进白名单 ——
    // 漏掉的表现是「改了不生效」：没有报错、没有日志，只是滑杆拖了白拖。
    if ('shelfCardScale' in raw) {
      patch.shelfCardScale = raw['shelfCardScale'] as AppSettingsPayload['shelfCardScale']
    }
    if ('coverSizeMode' in raw) {
      patch.coverSizeMode = raw['coverSizeMode'] as AppSettingsPayload['coverSizeMode']
    }
    // 布尔字段就地收窄：渲染层传来字符串 'false' 时 `=== true` 得 false，
    // 与 SettingsStore 的清洗同口径（那里再做一次，两侧都错才会落盘脏值）。
    if ('folderCardCover' in raw) {
      patch.folderCardCover = raw['folderCardCover'] === true
    }
    if ('autoReadEnabled' in raw) {
      patch.autoReadEnabled = raw['autoReadEnabled'] === true
    }
    if ('autoReadComicIntervalMs' in raw) {
      patch.autoReadComicIntervalMs =
        raw['autoReadComicIntervalMs'] as AppSettingsPayload['autoReadComicIntervalMs']
    }
    if ('autoReadNovelIntervalMs' in raw) {
      patch.autoReadNovelIntervalMs =
        raw['autoReadNovelIntervalMs'] as AppSettingsPayload['autoReadNovelIntervalMs']
    }
    return settings.patch(patch)
  })

  handle(IPC.cacheInfo, async (): Promise<CacheInfo> => {
    const stat = await cacheSize(cacheRoot.cacheDir, 3)
    return {
      cacheDir: cacheRoot.cacheDir,
      coversDir: cacheRoot.coversDir,
      remoteDir: cacheRoot.remoteDir,
      isCustom: cacheRoot.isCustom,
      source: cacheRoot.source,
      fileCount: stat.count,
      totalBytes: stat.bytes,
      warning: cacheRoot.warning,
    }
  })

  handle(IPC.cacheChoose, async () => {
    const result = await dialog.showOpenDialog({
      title: '选择缓存目录',
      buttonLabel: '使用此目录',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled) return null
    const picked = result.filePaths[0]
    if (picked === undefined || picked.length === 0) return null
    return path.resolve(picked)
  })

  /**
   * 搬迁缓存到新目录。
   *
   * 缓存是可再生数据，所以搬迁失败**不影响书库**：
   * 最坏情况是新目录没拷全，封面下次重新抽一遍就行。
   * 因此这里走「复制 → 校验文件数 → 切设置」，而不是「移动」（移动失败会丢缓存）。
   */
  handle(IPC.cacheMove, async (targetArg): Promise<CacheMoveResult> => {
    const target = requireString(targetArg, 'targetDir')
    const targetDir = path.resolve(target)
    const sourceDir = cacheRoot.cacheDir
    if (targetDir === sourceDir) {
      return { ok: true, cacheDir: sourceDir, copiedFiles: 0, copiedBytes: 0, warnings: [] }
    }

    const warnings: string[] = []
    let copiedFiles = 0
    let copiedBytes = 0
    try {
      await fsp.mkdir(targetDir, { recursive: true })
      const entries = await fsp.readdir(sourceDir, { withFileTypes: true })
      if (entries.length > CACHE_MOVE_MAX_FILES) {
        warnings.push(`源缓存文件过多（${entries.length}），已跳过搬迁`)
      } else {
        for (const entry of entries) {
          const from = path.join(sourceDir, entry.name)
          const to = path.join(targetDir, entry.name)
          try {
            await fsp.cp(from, to, { recursive: true, force: true })
            copiedFiles += 1
          } catch (error) {
            warnings.push(`复制 ${entry.name} 失败：${messageOf(error)}`)
          }
        }
        // 统计体积只用于回报给用户，不作为成功判据
        const stat = await cacheSize(targetDir, 3)
        copiedBytes = stat.bytes
      }
    } catch (error) {
      warnings.push(`缓存搬迁失败：${messageOf(error)}`)
    }

    // 设置先切：新目录成为缓存根。旧目录保留（不删用户数据）
    settings.patch({ cacheDir: targetDir })
    return { ok: warnings.length === 0, cacheDir: targetDir, copiedFiles, copiedBytes, warnings }
  })

  handle(IPC.cacheClear, async (): Promise<CacheInfo> => {
    // 只清 caches 与 remote 两个子目录，保留根目录本身
    for (const dir of [cacheRoot.coversDir, cacheRoot.remoteDir]) {
      try {
        await fsp.rm(dir, { recursive: true, force: true })
      } catch (error) {
        console.warn('[cache] 清理失败：', error)
      }
    }
    const stat = await cacheSize(cacheRoot.cacheDir, 3)
    return {
      cacheDir: cacheRoot.cacheDir,
      coversDir: cacheRoot.coversDir,
      remoteDir: cacheRoot.remoteDir,
      isCustom: cacheRoot.isCustom,
      source: cacheRoot.source,
      fileCount: stat.count,
      totalBytes: stat.bytes,
      warning: null,
    }
  })

  // ── pages ─────────────────────────────────────────────────────────────

  handle(IPC.pagesOpen, (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return reader.open(bookId)
  })

  handle(IPC.pagesGet, (bookIdArg, indexArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    if (typeof indexArg !== 'number' || !Number.isFinite(indexArg)) throw new Error('参数 index 无效')
    return reader.getPage(bookId, Math.trunc(indexArg))
  })

  handle(IPC.pagesFile, (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return reader.getFile(bookId)
  })

  // ── novel ─────────────────────────────────────────────────────────────

  handle(IPC.novelOpen, (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return novel.open(bookId)
  })

  handle(IPC.novelChapter, (bookIdArg, indexArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    if (typeof indexArg !== 'number' || !Number.isFinite(indexArg)) throw new Error('参数 index 无效')
    return novel.chapter(bookId, Math.trunc(indexArg))
  })

  handle(IPC.novelResource, (bookIdArg, nameArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const name = requireString(nameArg, 'name')
    return novel.resource(bookId, name)
  })

  // ── covers ────────────────────────────────────────────────────────────

  handle(IPC.coverEnsure, async (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const book = store.getBook(bookId)
    if (book === null) throw new Error('书库中找不到这本书，请重新扫描')

    const source = store.getSource(book.sourceId)
    if (source === null) throw new Error('这本书所属的挂载源已被移除，请重新挂载目录')

    const ok = await covers.ensure(book, getProvider(source))
    if (ok) {
      const coverPath = await covers.pathOf(bookId)
      if (coverPath !== null) store.updateBookCover(bookId, coverPath)
      // REQ-18：封面宽高比一并算出来落进 library.json。
      //
      // 为什么在这里算而不是在 coverService 里直接写库：coverService 不该知道
      // 书库的存在（那是 store 的职责），一写就成循环依赖。这里是**唯一**同时
      // 持有两者的层，由它接线 —— coverService 只负责「算出比例」。
      //
      // 存量书（封面早就在盘上、这次只是被「看见」）也会在这里补算一次：
      // `covers.aspectOf` 会去读封面文件反推尺寸，所以不需要重扫整库。
      const aspect = await covers.aspectOf(bookId)
      if (aspect !== null) store.updateBookCoverAspect(bookId, aspect)
      return true
    }
    return false
  })

  handle(IPC.coverSave, async (bookIdArg, dataArg, mediaTypeArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    if (store.getBook(bookId) === null) throw new Error('书库中找不到这本书，请重新扫描')
    const data = requireBytes(dataArg, 'data')
    if (data.length === 0) throw new Error('封面数据为空')
    if (data.length > MAX_COVER_BYTES) throw new Error('封面数据超过 12MB，已拒绝保存')
    const mediaType = typeof mediaTypeArg === 'string' ? mediaTypeArg : 'image/jpeg'

    const saved = await covers.ingest(bookId, data, `cover.${extensionForMediaType(mediaType)}`)
    if (saved === null) throw new Error('封面保存失败：图片无法解析')
    store.updateBookCover(bookId, saved)
    // REQ-18：PDF 首页回存时同样记下宽高比
    const aspect = await covers.aspectOf(bookId)
    if (aspect !== null) store.updateBookCoverAspect(bookId, aspect)
  })

  // ── data（位置与迁移）─────────────────────────────────────────────────

  handleWithEvent(IPC.openFolder, async (event, folderArg): Promise<void> => {
    if (typeof folderArg !== 'string' || folderArg.trim() === '') throw new Error('目录路径无效')
    const resolved = path.resolve(folderArg)
    const stat = await fsp.stat(resolved).catch(() => null)
    if (stat === null || !stat.isDirectory()) throw new Error('目录不存在或不是文件夹')
    // 只允许从本窗口触发，避免别的 webContents 借这个通道乱开目录
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win === null) throw new Error('窗口无效')
    const failure = await shell.openPath(resolved)
    if (failure !== '') throw new Error(failure)
  })

  handle(IPC.dataInfo, async (): Promise<DataLocationInfo> => {
    const { bookCount, sourceCount } = store.stats()
    const coverStats = await covers.stats()
    // 只统计书库自身的占用：把 Electron 的 Cache/GPUCache 算进来会让设置页卡住，
    // 而且那个体积和「我的数据在哪」没有关系。
    const snapshotBytes = await fsp
      .stat(path.join(dataRoot.dataDir, 'library.json'))
      .then((stats) => stats.size)
      .catch(() => 0)
    const backupBytes = await directorySize(path.join(dataRoot.dataDir, 'backups'), 0).catch(() => 0)
    const totalBytes = snapshotBytes + backupBytes + coverStats.bytes
    return {
      dataDir: dataRoot.dataDir,
      configPath: dataRoot.configPath,
      defaultDir: dataRoot.defaultDir,
      isCustom: dataRoot.isCustom,
      source: dataRoot.source,
      portableDir: dataRoot.portableDir,
      portableConfigPath: dataRoot.portableConfigPath,
      schemaVersion: store.schemaVersion,
      bookCount,
      sourceCount,
      coverCount: coverStats.count,
      coverBytes: coverStats.bytes,
      totalBytes,
      migratedFrom: dataRoot.migratedFrom,
      warning: dataRoot.warning,
    }
  })

  handle(IPC.dataChooseLocation, async () => {
    const result = await dialog.showOpenDialog({
      title: '选择数据目录',
      buttonLabel: '使用此目录',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled) return null
    const picked = result.filePaths[0]
    if (picked === undefined || picked.length === 0) return null
    return path.resolve(picked)
  })

  handleWithEvent(IPC.dataMigrate, async (event, targetArg): Promise<MigrationResult> => {
    const targetDir = requireString(targetArg, 'targetDir')
    const fromDir = dataRoot.dataDir
    // 环境变量优先级最高，迁移后写了指针也压不过它；与其让用户对着「重启还在老地方」发呆，不如直接说清
    if (dataRoot.source === 'env') {
      throw new Error('当前数据位置由环境变量 LUMENPRISM_DATA_DIR 指定，清掉这个变量后才能迁移')
    }

    try {
      // 先落盘：拷贝的必须是最新快照，而不是 150ms 防抖窗口里的旧状态
      store.flush()

      const result = await migrateDataRoot({
        fromDir,
        toDir: targetDir,
        onProgress: (progress) => sendMigrationProgress(event, progress),
      })

      sendMigrationProgress(event, {
        phase: 'switching',
        copiedFiles: result.copiedFiles,
        totalFiles: result.copiedFiles,
        copiedBytes: result.copiedBytes,
        totalBytes: result.copiedBytes,
        currentFile: '',
        message: '正在切换数据目录指针',
      })

      // 指针写到哪由数据根策略决定（便携 / 旧指针 / 环境变量覆盖不写）
      writeRootPointer(dataRoot, { dataDir: result.dataDir, migratedFrom: fromDir, reason: 'migrate' })

      sendMigrationProgress(event, {
        phase: 'done',
        copiedFiles: result.copiedFiles,
        totalFiles: result.copiedFiles,
        copiedBytes: result.copiedBytes,
        totalBytes: result.copiedBytes,
        currentFile: '',
        message: '迁移完成，重启后生效',
      })

      return result
    } catch (error) {
      sendMigrationProgress(event, {
        phase: 'failed',
        copiedFiles: 0,
        totalFiles: 0,
        copiedBytes: 0,
        totalBytes: 0,
        currentFile: '',
        message: messageOf(error),
      })
      throw error
    }
  })

  handle(IPC.dataRelaunch, () => {
    app.relaunch()
    setTimeout(() => app.exit(0), 120)
  })

  // ── window（无返回值，走 send） ───────────────────────────────────────

  ipcMain.on(IPC.windowMinimize, (event) => {
    windowOf(event)?.minimize()
  })
  ipcMain.on(IPC.windowToggleMaximize, (event) => {
    const win = windowOf(event)
    if (win === null) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.on(IPC.windowClose, (event) => {
    windowOf(event)?.close()
  })
}
