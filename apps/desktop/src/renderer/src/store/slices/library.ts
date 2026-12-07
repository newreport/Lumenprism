/**
 * Slice：书库（books）与书目级操作（改判 / 元信息 / 文件操作）+ 首屏 `load()`。
 *
 * `load()` 是唯一一个会写多个 slice 字段的 action（sources / books / tags / collections /
 * 所有偏好）—— 它是「把磁盘状态灌进内存」的总入口，放这里而不是拆成 N 个子调用：
 * 首屏要求「一次 set」，否则会闪一帧半成品状态。
 */

import type { StateCreator, StoreApi } from 'zustand'
import type { BookItem, BookKind, BookMetaPatch } from '@reader/core'
import type { BatchDeleteResult, BatchMoveResult } from '../../../../shared/ipc'
import type { AppState } from '../appStore'
import { errorText } from '../types'
import { ensureScanSubscription } from './scan'
import { migrateLegacyNovelPrefs, settingsIntoStore } from './preferences'
import { t } from '../../../../shared/i18n'

export interface LibrarySlice {
  booted: boolean
  loading: boolean
  books: BookItem[]
  load(): Promise<void>
  refreshBooks(): Promise<void>
  /** 扫描提交后只合并变化批次，不重拉整库 */
  refreshBookRows(bookIds: readonly string[]): Promise<void>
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
  /** 收藏 / 取消收藏 */
  setFavorite(bookId: string, favorite: boolean): Promise<void>
  /** 批量收藏 / 取消收藏 */
  setFavorites(bookIds: readonly string[], favorite: boolean): Promise<void>
  /** B9：归档 / 取消归档 */
  setArchived(bookId: string, archived: boolean): Promise<void>
  setArchivedMany(bookIds: readonly string[], archived: boolean): Promise<void>
  /** B9：批量加 / 减一个标签 */
  setTagOnBooks(bookIds: readonly string[], tagId: string, add: boolean): Promise<void>
  /** B9：拖拽排序，写 manualOrder */
  reorderBooks(bookIds: readonly string[]): Promise<void>
  /** 选本地图片当封面（主进程弹系统对话框）；返回是否设置了 */
  pickCustomCover(bookId: string): Promise<boolean>
  /** 恢复原封面 */
  resetCustomCover(bookId: string): Promise<void>
}

function applyKind(book: BookItem, kind: BookKind): BookItem {
  return {
    ...book,
    kind,
    overridden: true,
    needsConfirm: false,
    confidence: 1,
    evidence: [...(book.evidence ?? []), '用户手动改判'] // i18n:locked 落库证据短语，展示时由 evidence 反查表翻译
  }
}

function kindLabel(kind: BookKind): string {
  return kind === 'comic' ? t('common.comic') : kind === 'novel' ? t('common.novel') : t('format.kind-unsupported')
}

/**
 * 书行指纹：只拼会变的字段，替代整对象 `JSON.stringify`。
 *
 * 逐本 JSON.stringify 一个 30+ 字段、带 evidence/tags 数组的对象，在 4,000 本
 * 规模下每次扫描刷新要生成几 MB 临时字符串。指纹用分隔符拼接，字段少且固定，
 * 仍然覆盖所有会显示 / 参与排序的字段（漏字段会表现为「扫描后不更新」）。
 */
function bookFingerprint(book: BookItem): string {
  return [
    book.id,
    book.sourceId,
    book.relPath,
    book.uri,
    book.title,
    book.format,
    book.kind,
    book.autoKind ?? '',
    book.confidence,
    book.needsConfirm ? 1 : 0,
    book.overridden ? 1 : 0,
    book.evidence.join('\u0001'),
    book.sizeBytes,
    book.mtime,
    book.groupPath,
    book.pageCount,
    book.coverPath ?? '',
    book.coverAspect ?? '',
    book.favorite ? 1 : 0,
    book.coverCustom ?? '',
    book.archived ? 1 : 0,
    book.rating ?? '',
    book.review ?? '',
    book.readingStatus ?? '',
    book.manualOrder ?? '',
    book.userUpdatedAt ?? 0,
    book.progress?.updatedAt ?? 0,
    book.progress?.permille ?? '',
    book.author ?? '',
    book.series ?? '',
    book.seriesIndex ?? '',
    book.tags.join('\u0001'),
    book.tagIds.join('\u0001')
  ].join('\u0002')
}

/**
 * 扫描刷新时按 id 增量合并：没变化的书保留原对象引用，避免 `set({ books })`
 * 让整棵书架树（3,500+ 卡片）全部重渲染。
 */
function mergeBookRows(previous: BookItem[], next: BookItem[]): BookItem[] {
  const previousById = new Map(previous.map((book) => [book.id, book]))
  let changed = previous.length !== next.length
  const merged = next.map((book) => {
    const old = previousById.get(book.id)
    if (old !== undefined && bookFingerprint(old) === bookFingerprint(book)) return old
    changed = true
    return book
  })
  return changed ? merged : previous
}

/**
 * 增量补丁：扫描只带回变化的书行。
 *
 * 原地替换已有对象、新书追加到末尾；书架各视图本来就会按 compareForShelf
 * 重新排序，这里不为 20 行变化做一次 4,132 本的全量排序。
 * 返回 `null` 表示这批行与本地逐字相同，调用方不必 set。
 */
function mergeBookPatch(previous: BookItem[], rows: BookItem[]): BookItem[] | null {
  const indexById = new Map(previous.map((book, index) => [book.id, index]))
  let next: BookItem[] | null = null
  for (const row of rows) {
    const index = indexById.get(row.id)
    if (index === undefined) {
      if (next === null) next = [...previous]
      indexById.set(row.id, next.length)
      next.push(row)
      continue
    }
    const current = (next ?? previous)[index]
    if (current !== undefined && bookFingerprint(current) === bookFingerprint(row)) continue
    if (next === null) next = [...previous]
    next[index] = row
  }
  return next
}

/** 把更新后的书同步进 books 与（若正开着）session。 */
function syncBook(set: StoreApi<AppState>['setState'], get: StoreApi<AppState>['getState'], updated: BookItem): void {
  set({ books: get().books.map((item) => (item.id === updated.id ? updated : item)) })
  const session = get().session
  if (session && session.book.id === updated.id) {
    set({ session: { ...session, book: updated } })
  }
}

export const createLibrarySlice: StateCreator<AppState, [], [], LibrarySlice> = (set, get) => ({
  booted: false,
  loading: false,
  books: [],

  async load() {
    set({ loading: true })
    try {
      ensureScanSubscription(set, get)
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
        ...settingsIntoStore(settings),
        currentSourceId: stillExists ? current : (sources[0]?.id ?? null)
      })
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.load-failed')), 'error')
    } finally {
      set({ loading: false, booted: true })
    }
  },

  async refreshBooks() {
    try {
      const next = await window.reader.library.list()
      const previous = get().books
      const previousIds = new Set(previous.map((book) => book.id))
      const structural = next.length !== previous.length || next.some((book) => !previousIds.has(book.id))
      const books = mergeBookRows(previous, next)
      // 只有书增删（目录结构变了）才重掷文件夹卡随机封面；纯字段更新不触发整树重渲染。
      if (books === previous) return
      set({ books, ...(structural ? { coverRerollEpoch: get().coverRerollEpoch + 1 } : {}) })
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.refresh-failed')), 'error')
    }
  },

  async refreshBookRows(bookIds) {
    const ids = [...new Set(bookIds)]
    if (ids.length === 0) return
    try {
      const rows = await window.reader.library.rows(ids)
      const previous = get().books
      const previousIds = new Set(previous.map((book) => book.id))
      const structural = rows.some((book) => !previousIds.has(book.id))
      const books = mergeBookPatch(previous, rows)
      if (books === null) return
      set({ books, ...(structural ? { coverRerollEpoch: get().coverRerollEpoch + 1 } : {}) })
      const session = get().session
      if (session !== null) {
        const updated = rows.find((book) => book.id === session.book.id)
        if (updated !== undefined) set({ session: { ...session, book: updated } })
      }
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.refresh-failed')), 'error')
    }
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
      get().pushToast(t('book.toast.classified', { kind: kindLabel(kind) }), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.classify-failed')), 'error')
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
      get().pushToast(t('book.toast.classified-many', { updatedCount: updated.length, kind: kindLabel(kind) }), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.classify-many-failed')), 'error')
    }
  },

  async clearKind(bookId) {
    try {
      const updated = await window.reader.library.clearKind(bookId)
      if (updated === null) return
      syncBook(set, get, updated)
      get().pushToast(t('book.toast.auto-restored'), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.restore-failed')), 'error')
    }
  },

  async setMeta(bookId, patch) {
    try {
      const updated = await window.reader.library.setMeta(bookId, patch)
      if (updated !== null) syncBook(set, get, updated)
      return updated
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.meta-save-failed')), 'error')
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
      get().pushToast(t('book.toast.deleted', { title: book?.title ?? t('book.this-book') }), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.delete-failed')), 'error')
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
          message: errorText(error, t('book.toast.delete-many-failed'))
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
      get().pushToast(t('book.toast.renamed', { newName: newName }), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.rename-failed')), 'error')
    }
  },

  async moveBook(bookId, destRelPath) {
    try {
      const updated = await window.reader.library.moveBook(bookId, destRelPath)
      if (updated !== null) {
        set({ books: get().books.map((item) => (item.id === bookId ? updated : item)) })
      }
      await get().refreshBooks()
      const label = destRelPath === '' ? t('book.move.mount-root') : destRelPath
      get().pushToast(t('book.toast.moved', { label: label }), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.move-failed')), 'error')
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
      const message = errorText(error, t('book.toast.move-many-failed'))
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

  async setFavorite(bookId, favorite) {
    try {
      const updated = await window.reader.library.setFavorite(bookId, favorite)
      if (updated === null) return
      syncBook(set, get, updated)
      get().pushToast(favorite ? t('book.toast.favorited') : t('book.toast.unfavorited'), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.favorite-failed')), 'error')
    }
  },

  async setFavorites(bookIds, favorite) {
    const ids = [...new Set(bookIds)]
    if (ids.length === 0) return
    try {
      const updated = await window.reader.library.setFavorites(ids, favorite)
      if (updated.length === 0) return
      const byId = new Map(updated.map((item) => [item.id, item]))
      set({ books: get().books.map((item) => byId.get(item.id) ?? item) })
      const session = get().session
      const next = session ? byId.get(session.book.id) : undefined
      if (session && next !== undefined) set({ session: { ...session, book: next } })
      get().pushToast(favorite ? t('book.toast.favorited-many', { count: updated.length }) : t('book.toast.unfavorited-many', { count: updated.length }), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.favorite-many-failed')), 'error')
    }
  },

  async setArchived(bookId, archived) {
    try {
      const updated = await window.reader.library.setArchived(bookId, archived)
      if (updated === null) return
      syncBook(set, get, updated)
      get().pushToast(archived ? t('book.toast.archived') : t('book.toast.unarchived'), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.archive-failed')), 'error')
    }
  },

  async setArchivedMany(bookIds, archived) {
    const ids = [...new Set(bookIds)]
    if (ids.length === 0) return
    try {
      const updated = await window.reader.library.setArchivedMany(ids, archived)
      if (updated.length === 0) return
      const byId = new Map(updated.map((item) => [item.id, item]))
      set({ books: get().books.map((item) => byId.get(item.id) ?? item) })
      get().pushToast(
        t(archived ? 'book.toast.archived-many' : 'book.toast.unarchived-many', {
          count: updated.length
        }),
        'success'
      )
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.archive-many-failed')), 'error')
    }
  },

  async setTagOnBooks(bookIds, tagId, add) {
    const ids = [...new Set(bookIds)]
    if (ids.length === 0) return
    try {
      const updated = await window.reader.library.setTagOnBooks(ids, tagId, add)
      if (updated.length === 0) return
      const byId = new Map(updated.map((item) => [item.id, item]))
      set({ books: get().books.map((item) => byId.get(item.id) ?? item) })
      get().pushToast(t('book.toast.tagged-many', { count: updated.length }), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.tag-many-failed')), 'error')
    }
  },

  async reorderBooks(bookIds) {
    const ids = [...new Set(bookIds)]
    if (ids.length === 0) return
    try {
      const updated = await window.reader.library.reorder(ids)
      if (updated.length === 0) return
      const byId = new Map(updated.map((item) => [item.id, item]))
      set({ books: get().books.map((item) => byId.get(item.id) ?? item) })
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.reorder-failed')), 'error')
    }
  },

  async pickCustomCover(bookId) {
    try {
      const updated = await window.reader.covers.pickCustom(bookId)
      if (updated === null) return false
      syncBook(set, get, updated)
      get().pushToast(t('book.toast.cover-set'), 'success')
      return true
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.cover-set-failed')), 'error')
      return false
    }
  },

  async resetCustomCover(bookId) {
    try {
      const updated = await window.reader.covers.resetCustom(bookId)
      if (updated === null) return
      syncBook(set, get, updated)
      get().pushToast(t('book.toast.cover-reset'), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('book.toast.cover-reset-failed')), 'error')
    }
  }
})
