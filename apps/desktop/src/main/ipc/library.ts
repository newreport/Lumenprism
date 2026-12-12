/**
 * IPC 域：书库（library / 扫描 / 标签 / 合集）。
 */

import type { BookItem, ScanResult } from '@reader/core'
import { buildLibraryHealth } from '@reader/core'
import { createReadStream } from 'node:fs'
import { access } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { shell } from 'electron'
import { IPC } from '../../shared/ipc'
import type { LibraryStore } from '../store/libraryStore'
import type { RemoteCoverWarmup } from '../covers/remoteWarmup'
import {
  requireBookIds,
  requireBookKind,
  requireMetaPatch,
  requireProgress,
  requireRule,
  requireString,
  requireStringArray,
  messageOf,
  type IpcContext,
  type IpcHandle
} from './shared'

/**
 * 书架列表的 IPC 投影：只带卡片与筛选需要的字段。
 *
 * - `evidence` / `review` / `uri` / `syncKey` 不进列表载荷，单本详情走 `library.get`；
 * - `coverPath` 的真实绝对路径只留在主进程，渲染层只需要「有没有封面」，
 *   因此有封面时投影成空串（所有调用点都只判 `!== null`）。
 *
 * 返回类型仍是 `BookItem`，这是给渲染层既有类型用的兼容视图；缺的字段
 * 已在两个真实消费点（详情书评、打不开提示）改成按需取整本。
 */
/** 本地源 id → 绝对根目录（远程源不在其中）。 */
function localRootMap(store: LibraryStore): Map<string, string> {
  return new Map(
    store
      .listSources()
      .filter((source) => source.kind === 'local')
      .map((source) => [source.id, path.resolve(source.uri)] as const)
  )
}

/**
 * 本地书的 uri 是 `lp://local/<encodeURI(relPath)>`，不是文件系统路径。
 * 直接 `access('lp://…')` 必然失败，会把整库误判成「缺文件」。
 * 越界（`..` 跳出根目录）一律返回 null，不把越界路径交给 fs。
 */
function localBookPath(
  book: Pick<BookItem, 'sourceId' | 'uri'>,
  localRoots: ReadonlyMap<string, string>
): string | null {
  const root = localRoots.get(book.sourceId)
  if (root === undefined) return null
  const prefix = 'lp://local/'
  if (!book.uri.startsWith(prefix)) return null
  let rel: string
  try {
    rel = decodeURI(book.uri.slice(prefix.length))
  } catch {
    return null
  }
  const absolute = path.resolve(root, ...rel.split('/'))
  if (absolute !== root && !absolute.startsWith(root + path.sep)) return null
  return absolute
}

function projectBookRow(book: BookItem): BookItem {
  const row: Partial<BookItem> = { ...book }
  delete row.evidence
  delete row.review
  delete row.uri
  delete row.syncKey
  row.coverPath = book.coverPath === null ? null : ''
  return row as BookItem
}

export function registerLibraryHandlers(context: IpcContext, ipc: IpcHandle, warmup: RemoteCoverWarmup): void {
  const { store, scanner, fileOps } = context
  const { handle, handleWithEvent } = ipc
  const startRemoteCoverWarmup = (sourceId: string): void => warmup.start(sourceId)
  /** B9：进行中的全库搜索，按 requestId 取消 */
  const activeSearches = new Map<string, AbortController>()

  // ── library ───────────────────────────────────────────────────────────

  handle(IPC.libraryList, () => store.listBooks().map(projectBookRow))

  handle(IPC.libraryRows, (bookIdsArg) => {
    const bookIds = requireBookIds(bookIdsArg, '读取', 500)
    // getBookRefs 返回内存活引用（不 clone）；projectBookRow 只浅拷贝一次并删字段，
    // 避免「store clone 一遍 + 投影展开一遍」的双重整对象复制。
    return store.getBookRefs(bookIds).map(projectBookRow)
  })

  handle(IPC.libraryGet, (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return store.getBook(bookId)
  })

  /**
   * 书库体检。远程源不做逐文件 stat：SMB / WebDAV 上一万本书逐个探测会把
   * 「点一下体检」变成几分钟的网络风暴；它们只统计「未检查」，并在界面上说明。
   */
  handle(IPC.libraryHealth, async () => {
    const books = store.listBooks()
    const localRoots = localRootMap(store)
    const localSourceIds = new Set(localRoots.keys())
    const fsPathOf = (book: (typeof books)[number]): string | null => localBookPath(book, localRoots)
    const localBooks = books.filter((book) => localSourceIds.has(book.sourceId))
    const remoteSkipped = books.length - localBooks.length
    const missingIds = new Set<string>()
    const CONCURRENCY = 32
    for (let start = 0; start < localBooks.length; start += CONCURRENCY) {
      const slice = localBooks.slice(start, start + CONCURRENCY)
      await Promise.all(
        slice.map(async (book) => {
          const fsPath = fsPathOf(book)
          if (fsPath === null) {
            missingIds.add(book.id)
            return
          }
          try {
            await access(fsPath)
          } catch {
            missingIds.add(book.id)
          }
        }),
      )
    }

    /**
     * MD5 只算「体积完全相同」的候选：同体积才可能是字节级重复，避免一开体检
     * 就把 200GB 书库全读一遍。总预算 8GB / 500 个文件，超出的组直接跳过；
     * 书名重复仍由 core 的规则兜底。
     */
    const HASH_MAX_FILES = 500
    const HASH_MAX_BYTES = 8 * 1024 * 1024 * 1024
    const bySize = new Map<number, typeof localBooks>()
    for (const book of localBooks) {
      if (book.sizeBytes <= 0 || missingIds.has(book.id)) continue
      const list = bySize.get(book.sizeBytes)
      if (list === undefined) bySize.set(book.sizeBytes, [book])
      else list.push(book)
    }
    const candidates = [...bySize.values()]
      .filter((group) => group.length > 1)
      .flat()
      .slice(0, HASH_MAX_FILES)
    const fileHashes = new Map<string, string>()
    let hashedBytes = 0
    const hashOne = async (book: (typeof localBooks)[number]): Promise<void> => {
      if (hashedBytes + book.sizeBytes > HASH_MAX_BYTES) return
      const fsPath = fsPathOf(book)
      if (fsPath === null) return
      hashedBytes += book.sizeBytes
      try {
        const hash = createHash('md5')
        for await (const chunk of createReadStream(fsPath)) hash.update(chunk as Buffer)
        fileHashes.set(book.id, hash.digest('hex'))
      } catch {
        // 读失败就当没算过，不影响其他检测项
      }
    }
    for (let start = 0; start < candidates.length; start += 4) {
      await Promise.all(candidates.slice(start, start + 4).map(hashOne))
    }

    return buildLibraryHealth(localBooks, missingIds, remoteSkipped, fileHashes)
  })

  /**
   * 在资源管理器里定位「这一本书所在的目录」。
   *
   * 用户口径：体检的时候要能直接进到那本书的父目录，而不是笼统打开书库根目录
   * —— 重复本往往散在不同作者 / 系列子目录里，只看根目录等于没帮上忙。
   * 远程书没有本地目录，明确报错而不是静默失败。
   */
  handle(IPC.libraryRevealBook, async (bookIdArg): Promise<string> => {
    const bookId = requireString(bookIdArg, 'bookId')
    const book = store.getBook(bookId)
    if (book === null) throw new Error('这本书已经不在书库里了')
    const source = store.getSource(book.sourceId)
    if (source === null) throw new Error('这本书所属的挂载源已被移除')
    if (source.kind !== 'local') throw new Error('远程书没有本地目录；远程源不参与书库体检')
    const absolute = localBookPath(book, localRootMap(store))
    if (absolute === null) throw new Error('这本书的路径不在本地书库目录之内')
    shell.showItemInFolder(absolute)
    return absolute
  })

  handle(IPC.libraryScan, async (sourceIdArg) => {
    const sourceId = requireString(sourceIdArg, 'sourceId')
    if (store.getSource(sourceId) === null) throw new Error('这个挂载源已经不存在了，请重新挂载')
    // 封面缓存跟着扫描一起跑（扫描器内部是单飞的，重复调用不会开第二轮）
    startRemoteCoverWarmup(sourceId)
    return scanner.scan(sourceId)
  })

  handle(IPC.libraryPauseScan, (sourceIdArg) => {
    const sourceId = requireString(sourceIdArg, 'sourceId')
    if (!scanner.pause(sourceId)) throw new Error('这个源当前没有在扫描')
    return true
  })

  handle(IPC.libraryResumeScan, (sourceIdArg) => {
    const sourceId = requireString(sourceIdArg, 'sourceId')
    if (!scanner.resume(sourceId)) throw new Error('这个源当前没有暂停中的扫描')
    return true
  })

  handle(IPC.libraryRescanAll, async (): Promise<ScanResult[]> => {
    const results: ScanResult[] = []
    for (const source of store.listSources()) {
      // 暂停中的源：`scanner.scan()` 会返回那一轮挂起的 promise，await 会把
      // 「重新扫描全部」永远卡住。跳过它，用户点「继续」时自然会接着扫。
      if (scanner.isPaused(source.id)) continue
      const startedAt = Date.now()
      try {
        startRemoteCoverWarmup(source.id)
        results.push(await scanner.scan(source.id))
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

  handle(IPC.librarySetKinds, (bookIdsArg, kindArg) => {
    if (!Array.isArray(bookIdsArg)) throw new Error('批量改判需要书目 id 数组')
    const ids = bookIdsArg
      .map((item) => requireString(item, 'bookId'))
      .filter((item, index, list) => list.indexOf(item) === index)
    if (ids.length === 0) throw new Error('没有选中任何书')
    if (ids.length > 5000) throw new Error('一次最多批量改判 5000 本')
    const kind = requireBookKind(kindArg)
    // 一本一次 setKind 会触发 N 次落盘调度；批量方法只调度一次
    return store.setKinds(ids, kind)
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
    // 远程书不在 library 表里：进度写独立索引，并异步回写 Komga / Kavita；
    // 回写失败只记录，不能反过来让本地翻页报错。
    if (context.remoteBooks.isRemote(bookId)) {
      context.remoteBooks.saveProgress(bookId, progress)
      return undefined
    }
    store.saveProgress(bookId, progress)
    return undefined
  })

  handle(IPC.libraryDeleteBook, async (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const result = await fileOps.deleteBook(bookId)
    return result.book
  })

  handle(IPC.libraryDeleteBooks, async (bookIdsArg) => {
    const ids = requireBookIds(bookIdsArg, '批量删除')
    return fileOps.deleteBooks(ids)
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

  handle(IPC.libraryMoveBooks, async (bookIdsArg, destArg) => {
    const ids = requireBookIds(bookIdsArg, '批量移动')
    const dest = typeof destArg === 'string' ? destArg : ''
    return fileOps.moveBooks(ids, dest)
  })

  handle(IPC.librarySetFavorite, (bookIdArg, favoriteArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const favorite = favoriteArg === true
    const updated = store.setFavorite(bookId, favorite)
    if (updated === null) throw new Error('书库中找不到这本书，请重新扫描')
    return updated
  })

  handle(IPC.librarySetFavorites, (bookIdsArg, favoriteArg) => {
    if (!Array.isArray(bookIdsArg)) throw new Error('批量收藏需要书目 id 数组')
    const ids = bookIdsArg
      .map((item) => requireString(item, 'bookId'))
      .filter((item, index, list) => list.indexOf(item) === index)
    if (ids.length === 0) throw new Error('没有选中任何书')
    if (ids.length > 5000) throw new Error('一次最多批量收藏 5000 本')
    return store.setFavorites(ids, favoriteArg === true)
  })

  handle(IPC.librarySetArchived, (bookIdArg, archivedArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    const updated = store.setArchived(bookId, archivedArg === true)
    if (updated === null) throw new Error('书库中找不到这本书，请重新扫描')
    return updated
  })

  handle(IPC.librarySetArchivedMany, (bookIdsArg, archivedArg) => {
    const ids = requireBookIds(bookIdsArg, '归档')
    return store.setArchivedMany(ids, archivedArg === true)
  })

  handle(IPC.librarySetTagOnBooks, (bookIdsArg, tagIdArg, addArg) => {
    const ids = requireBookIds(bookIdsArg, '批量打标签')
    const tagId = requireString(tagIdArg, 'tagId')
    return store.setTagOnBooks(ids, tagId, addArg === true)
  })

  handle(IPC.libraryReorder, (bookIdsArg) => {
    /*
     * 拖拽排序提交的是「当前书架完整顺序」，不是只提交被拖的那两张。
     * 一万本的书库会超过批量删除/收藏的 5000 上限，但排序只是写 manualOrder，
     * 不碰文件和封面，单独放宽到 20000；其余批量操作仍保持 5000 的护栏。
     */
    const ids = requireBookIds(bookIdsArg, '排序', 20_000)
    return store.reorderBooks(ids)
  })

  handleWithEvent(IPC.librarySearchAll, async (event, queryArg, requestIdArg, limitArg, budgetArg) => {
    const query = requireString(queryArg, 'query').slice(0, 80)
    const requestId =
      typeof requestIdArg === 'string' && requestIdArg.length > 0
        ? requestIdArg.slice(0, 80)
        : `search-${Date.now()}`
    const limit =
      typeof limitArg === 'number' && Number.isFinite(limitArg) ? Math.trunc(limitArg) : undefined
    const timeBudgetMs =
      typeof budgetArg === 'number' && Number.isFinite(budgetArg) ? Math.trunc(budgetArg) : undefined
    // 同 requestId 重入：先取消上一轮，避免两个扫描同时写同一本索引
    activeSearches.get(requestId)?.abort()
    const controller = new AbortController()
    activeSearches.set(requestId, controller)
    try {
      return await context.globalSearch.search(query, {
        requestId,
        limit,
        timeBudgetMs,
        signal: controller.signal,
        onProgress: (progress) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send(IPC.librarySearchProgress, progress)
          }
        }
      })
    } finally {
      if (activeSearches.get(requestId) === controller) activeSearches.delete(requestId)
    }
  })

  handle(IPC.librarySearchCancel, (requestIdArg) => {
    const requestId = requireString(requestIdArg, 'requestId')
    const controller = activeSearches.get(requestId)
    if (controller === undefined) return false
    controller.abort()
    return true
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

  handle(IPC.tagsMerge, (sourceIdArg, targetIdArg) => {
    const sourceId = requireString(sourceIdArg, 'sourceId')
    const targetId = requireString(targetIdArg, 'targetId')
    return store.mergeTags(sourceId, targetId)
  })

  // ── collections（合集）──────────────────────────────────────────────────

  handle(IPC.collectionsList, () => store.listCollections())

  handle(IPC.collectionsCreate, (nameArg, bookIdsArg, ruleArg, descriptionArg, parentArg) => {
    const name = requireString(nameArg, 'name')
    const bookIds = requireStringArray(bookIdsArg, 'bookIds')
    const rule = requireRule(ruleArg)
    const description = typeof descriptionArg === 'string' ? descriptionArg : null
    const parentId = typeof parentArg === 'string' && parentArg.length > 0 ? parentArg : null
    return store.createCollection(name, bookIds, rule, description, parentId)
  })

  handle(IPC.collectionsUpdate, (collectionIdArg, patchArg) => {
    const collectionId = requireString(collectionIdArg, 'collectionId')
    if (typeof patchArg !== 'object' || patchArg === null) throw new Error('参数 patch 无效')
    const raw = patchArg as Record<string, unknown>
    const patch: {
      name?: string
      description?: string | null
      bookIds?: string[]
      rule?: ReturnType<typeof requireRule>
      parentId?: string | null
    } = {}
    if ('name' in raw) patch.name = requireString(raw['name'], 'name')
    if ('description' in raw) {
      patch.description = typeof raw['description'] === 'string' ? raw['description'] : null
    }
    if ('bookIds' in raw) patch.bookIds = requireStringArray(raw['bookIds'], 'bookIds')
    if ('rule' in raw) patch.rule = requireRule(raw['rule'])
    if ('parentId' in raw) {
      patch.parentId = typeof raw['parentId'] === 'string' && raw['parentId'].length > 0 ? raw['parentId'] : null
    }
    return store.updateCollection(collectionId, patch)
  })

  handle(IPC.collectionsDelete, (collectionIdArg) => {
    const collectionId = requireString(collectionIdArg, 'collectionId')
    return store.deleteCollection(collectionId)
  })
}
