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

/** 书架「格式」筛选的可选项；与 HomuraReader 的格式筛选对齐（文件夹并入漫画，不单独列） */
export const SHELF_FORMAT_FILTERS: ReadonlyArray<{ key: BookFormat; label: string }> = [
  { key: 'epub', label: 'EPUB' },
  { key: 'zip', label: 'ZIP' },
  { key: 'cbz', label: 'CBZ' },
  { key: 'pdf', label: 'PDF' },
  { key: 'mobi', label: 'MOBI' },
  { key: 'txt', label: 'TXT' },
  { key: 'folder', label: '图片目录' }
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
  /** 只看收藏；与类型 / 格式 / 标签筛选正交，可叠加 */
  onlyFavorites: boolean
  /** 格式筛选；null = 全部格式 */
  formatFilter: BookFormat | null
  /** 打开 / 关闭右侧管理面板 */
  setPanel(panel: PanelMode): void
  /** 设置标签筛选；null = 清除 */
  setActiveTag(tagId: string | null): void
  setOnlyFavorites(enabled: boolean): void
  setFormatFilter(format: BookFormat | null): void
  refreshTags(): Promise<void>
  createTag(name: string, parentId: string | null): Promise<TagNode | null>
  renameTag(tagId: string, name: string, parentId?: string | null): Promise<void>
  deleteTag(tagId: string): Promise<void>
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
  onlyFavorites: false,
  formatFilter: null,

  setPanel(panel) {
    set({ panel })
  },

  setActiveTag(tagId) {
    set({ activeTag: tagId })
  },

  setOnlyFavorites(enabled) {
    set({ onlyFavorites: enabled })
  },

  setFormatFilter(format) {
    set({ formatFilter: format })
  },

  async refreshTags() {
    try {
      const tags = await window.reader.tags.list()
      set({ tags })
    } catch (error) {
      get().pushToast(errorText(error, '读取标签失败'), 'error')
    }
  },

  async createTag(name, parentId) {
    try {
      const tag = await window.reader.tags.create(name, parentId)
      if (tag === null) {
        get().pushToast('标签建不了：名字为空，或层级太深', 'error')
        return null
      }
      await get().refreshTags()
      return tag
    } catch (error) {
      get().pushToast(errorText(error, '创建标签失败'), 'error')
      return null
    }
  },

  async renameTag(tagId, name, parentId) {
    try {
      const tag = await window.reader.tags.rename(tagId, name, parentId)
      if (tag === null) {
        get().pushToast('改名失败：可能是同名，或会造成层级循环', 'error')
        return
      }
      await get().refreshTags()
    } catch (error) {
      get().pushToast(errorText(error, '标签改名失败'), 'error')
    }
  },

  async deleteTag(tagId) {
    try {
      await window.reader.tags.remove(tagId)
      await Promise.all([get().refreshTags(), get().refreshBooks()])
      get().pushToast('标签已删除', 'success')
    } catch (error) {
      get().pushToast(errorText(error, '删除标签失败'), 'error')
    }
  },

  async refreshCollections() {
    try {
      const collections = await window.reader.collections.list()
      set({ collections })
    } catch (error) {
      get().pushToast(errorText(error, '读取合集失败'), 'error')
    }
  },

  async createCollection(name, bookIds, rule, description, parentId) {
    try {
      const collection = await window.reader.collections.create(name, bookIds, rule, description, parentId)
      if (collection === null) {
        get().pushToast(
          parentId ? '子合集建不了：名字为空、父合集不存在或层级太深' : '合集建不了：名字不能为空',
          'error'
        )
        return null
      }
      await get().refreshCollections()
      get().pushToast(`已创建合集「${collection.name}」`, 'success')
      return collection
    } catch (error) {
      get().pushToast(errorText(error, '创建合集失败'), 'error')
      return null
    }
  },

  async updateCollection(collectionId, patch) {
    try {
      const updated = await window.reader.collections.update(collectionId, patch)
      if (updated === null) {
        get().pushToast(
          patch.parentId !== undefined ? '无法移动：会造成循环或超过层级上限' : '合集不存在',
          'error'
        )
        return
      }
      await get().refreshCollections()
    } catch (error) {
      get().pushToast(errorText(error, '更新合集失败'), 'error')
    }
  },

  async deleteCollection(collectionId) {
    try {
      await window.reader.collections.remove(collectionId)
      await get().refreshCollections()
      get().pushToast('合集已删除', 'success')
    } catch (error) {
      get().pushToast(errorText(error, '删除合集失败'), 'error')
    }
  }
})
