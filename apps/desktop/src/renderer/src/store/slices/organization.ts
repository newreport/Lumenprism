/**
 * Slice：组织结构 —— 标签树、合集、右侧面板、标签筛选。
 *
 * `activeTag` 放全局而不是 ShelfScreen 的局部 state：标签筛选的「设置」与「清除」
 * 必须走同一条路径，否则切视图时那份残留的筛选就会跟着流进新视图
 * —— 合集视图被标签筛过，分组标题就乱了（见 docs/v6-ARCHITECTURE.md §4.9）。
 */

import type { StateCreator } from 'zustand'
import type { BookFormat, Collection, CollectionRule, TagNode } from '@reader/core'
import type { AppState } from '../appStore'
import type { PanelMode } from '../types'
import { errorText } from '../types'
import { t } from '../../../../shared/i18n'

/** 书架「格式」筛选的可选项；与 HomuraReader 的格式筛选对齐（文件夹并入漫画，不单独列） */
export const SHELF_FORMAT_FILTERS: ReadonlyArray<{ key: BookFormat; label: string }> = [
  { key: 'epub', label: 'EPUB' },
  { key: 'zip', label: 'ZIP' },
  { key: 'cbz', label: 'CBZ' },
  { key: 'pdf', label: 'PDF' },
  { key: 'mobi', label: 'MOBI' },
  { key: 'txt', label: 'TXT' },
  { key: 'folder', get label() { return t('shelf.format.folder-images') } }
]

/** 格式筛选是否命中一本书（mobi 系列归为一类；azw3 也算 MOBI）。 */
export function matchesFormatFilter(book: { format: BookFormat }, filter: BookFormat | null): boolean {
  if (filter === null) return true
  if (filter === 'mobi') return book.format === 'mobi' || book.format === 'azw3'
  return book.format === filter
}

export interface OrganizationSlice {
  /** 多级标签树 */
  tags: TagNode[]
  /** 合集：手动挑选或按规则自动收集 */
  collections: Collection[]
  /** 右侧管理面板（标签 / 合集） */
  panel: PanelMode
  /** 标签筛选：null = 不过滤；否则是工具栏胶囊的 id（`tag:<id>` 或 `flat:<name>`） */
  activeTag: string | null
  /** 合集筛选：null = 不过滤；v2.2 起合集只是筛选条件，不再是书库范围 */
  activeCollection: string | null
  /** 只看收藏；与类型 / 格式 / 标签筛选正交，可叠加 */
  onlyFavorites: boolean
  /** B9：只看已归档（与 onlyFavorites 一样是书架范围开关） */
  showArchived: boolean
  /** 格式筛选；null = 全部格式 */
  formatFilter: BookFormat | null
  /** 离开书库前的搜索词 / 类型 / 滚动位置：去掉 hidden 保留 DOM 后靠它恢复现场 */
  shelfQuery: string
  shelfKind: 'all' | 'comic' | 'novel' | 'unsupported'
  shelfScrollTop: number
  setShelfQuery(query: string): void
  setShelfKind(kind: 'all' | 'comic' | 'novel' | 'unsupported'): void
  setShelfScrollTop(top: number): void
  /** 打开 / 关闭右侧管理面板 */
  setPanel(panel: PanelMode): void
  /** 设置标签筛选；null = 清除 */
  setActiveTag(tagId: string | null): void
  setActiveCollection(collectionId: string | null): void
  setOnlyFavorites(enabled: boolean): void
  setShowArchived(enabled: boolean): void
  setFormatFilter(format: BookFormat | null): void
  refreshTags(): Promise<void>
  createTag(name: string, parentId: string | null): Promise<TagNode | null>
  renameTag(tagId: string, name: string, parentId?: string | null): Promise<void>
  deleteTag(tagId: string): Promise<void>
  /** B9：合并标签（source → target） */
  mergeTags(sourceId: string, targetId: string): Promise<void>
  refreshCollections(): Promise<void>
  createCollection(
    name: string,
    bookIds: string[],
    rule?: CollectionRule | null,
    description?: string | null,
    parentId?: string | null
  ): Promise<Collection | null>
  updateCollection(
    collectionId: string,
    patch: {
      name?: string
      description?: string | null
      bookIds?: string[]
      rule?: CollectionRule | null
      parentId?: string | null
    }
  ): Promise<void>
  deleteCollection(collectionId: string): Promise<void>
}

export const createOrganizationSlice: StateCreator<AppState, [], [], OrganizationSlice> = (set, get) => ({
  tags: [],
  collections: [],
  panel: 'none',
  activeTag: null,
  activeCollection: null,
  onlyFavorites: false,
  showArchived: false,
  formatFilter: null,
  shelfQuery: '',
  shelfKind: 'all',
  shelfScrollTop: 0,

  setPanel(panel) {
    set({ panel })
  },

  setActiveTag(tagId) {
    set({ activeTag: tagId })
  },

  setActiveCollection(collectionId) {
    set({ activeCollection: collectionId })
  },

  setOnlyFavorites(enabled) {
    set({ onlyFavorites: enabled })
  },

  setShowArchived(enabled) {
    set({ showArchived: enabled })
  },

  setFormatFilter(format) {
    set({ formatFilter: format })
  },

  setShelfQuery(query) {
    set({ shelfQuery: query })
  },

  setShelfKind(kind) {
    set({ shelfKind: kind })
  },

  setShelfScrollTop(top) {
    set({ shelfScrollTop: Math.max(0, top) })
  },

  async refreshTags() {
    try {
      const tags = await window.reader.tags.list()
      set({ tags })
    } catch (error) {
      get().pushToast(errorText(error, t('tags.toast.load-failed')), 'error')
    }
  },

  async createTag(name, parentId) {
    try {
      const tag = await window.reader.tags.create(name, parentId)
      if (tag === null) {
        get().pushToast(t('tags.toast.create-invalid'), 'error')
        return null
      }
      await get().refreshTags()
      return tag
    } catch (error) {
      get().pushToast(errorText(error, t('tags.toast.create-failed')), 'error')
      return null
    }
  },

  async renameTag(tagId, name, parentId) {
    try {
      const tag = await window.reader.tags.rename(tagId, name, parentId)
      if (tag === null) {
        get().pushToast(t('tags.toast.rename-invalid'), 'error')
        return
      }
      await get().refreshTags()
    } catch (error) {
      get().pushToast(errorText(error, t('tags.toast.rename-failed')), 'error')
    }
  },

  async deleteTag(tagId) {
    try {
      await window.reader.tags.remove(tagId)
      await Promise.all([get().refreshTags(), get().refreshBooks()])
      get().pushToast(t('tags.toast.deleted'), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('tags.toast.delete-failed')), 'error')
    }
  },

  async mergeTags(sourceId, targetId) {
    try {
      const result = await window.reader.tags.merge(sourceId, targetId)
      await Promise.all([get().refreshTags(), get().refreshBooks()])
      get().pushToast(t('tags.toast.merged', { books: result.books }), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('tags.toast.merge-failed')), 'error')
    }
  },

  async refreshCollections() {
    try {
      const collections = await window.reader.collections.list()
      set({ collections })
    } catch (error) {
      get().pushToast(errorText(error, t('collections.toast.load-failed')), 'error')
    }
  },

  async createCollection(name, bookIds, rule, description, parentId) {
    try {
      const collection = await window.reader.collections.create(name, bookIds, rule, description, parentId)
      if (collection === null) {
        get().pushToast(
          parentId ? t('collections.toast.create-child-invalid') : t('collections.toast.create-empty'),
          'error'
        )
        return null
      }
      await get().refreshCollections()
      get().pushToast(t('collections.toast.created', { name: collection.name }), 'success')
      return collection
    } catch (error) {
      get().pushToast(errorText(error, t('collections.toast.create-failed')), 'error')
      return null
    }
  },

  async updateCollection(collectionId, patch) {
    try {
      const updated = await window.reader.collections.update(collectionId, patch)
      if (updated === null) {
        get().pushToast(
          patch.parentId !== undefined ? t('collections.toast.move-invalid') : t('collections.toast.not-found'),
          'error'
        )
        return
      }
      await get().refreshCollections()
    } catch (error) {
      get().pushToast(errorText(error, t('collections.toast.update-failed')), 'error')
    }
  },

  async deleteCollection(collectionId) {
    try {
      await window.reader.collections.remove(collectionId)
      await get().refreshCollections()
      get().pushToast(t('collections.toast.deleted'), 'success')
    } catch (error) {
      get().pushToast(errorText(error, t('collections.toast.delete-failed')), 'error')
    }
  }
})
