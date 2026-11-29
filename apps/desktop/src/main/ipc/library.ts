/**
 * IPC 域：书库（library / 扫描 / 标签 / 合集）。
 */

import type { ScanResult } from '@reader/core'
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

export function registerLibraryHandlers(context: IpcContext, ipc: IpcHandle, warmup: RemoteCoverWarmup): void {
  const { store, scanner, fileOps } = context
  const { handle } = ipc
  const startRemoteCoverWarmup = (sourceId: string): void => warmup.start(sourceId)

  // ── library ───────────────────────────────────────────────────────────

  handle(IPC.libraryList, () => store.listBooks())

  handle(IPC.libraryGet, (bookIdArg) => {
    const bookId = requireString(bookIdArg, 'bookId')
    return store.getBook(bookId)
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
    const updated: ReturnType<LibraryStore['setKind']>[] = []
    for (const id of ids) updated.push(store.setKind(id, kind))
    return updated.filter((book): book is NonNullable<typeof book> => book !== null)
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
