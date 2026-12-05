/**
 * 书库范围（Library scope）：二级栏、页头筛选、历史记录共用的唯一描述。
 *
 * v2.2 起书库只有「书源 › 分类」一个范围，不再有跨书源的总览：
 * 分类五档固定为 全部书籍 / 小说 / 漫画 / 收藏 / 已归档。
 * 标签 / 合集只是筛选条上的条件，不再进 scope。
 *
 * 旧 scope（all / comic / tag / source…）保留在类型里只为接住历史记录与
 * 尚未改完的调用点；`normalizeLibraryScope` 会把它们折叠成 books。
 */
import type { StateCreator } from 'zustand'
import type { AppState } from '../appStore'
import {
  isShelfCategory,
  loadLastBooksScope,
  loadSourceTreeOpen,
  saveLastBooksScope,
  saveSourceTreeOpen,
  SHELF_CATEGORIES,
  type ShelfCategory
} from '../../lib/libraryPrefs'

export type { ShelfCategory }

export type LibraryScope =
  | { kind: 'books'; sourceId: string; category: ShelfCategory }
  | { kind: 'all' }
  | { kind: 'comic' }
  | { kind: 'novel' }
  | { kind: 'favorites' }
  | { kind: 'archived' }
  | { kind: 'tag'; id: string }
  | { kind: 'collection'; id: string }
  | { kind: 'source'; id: string }
  | { kind: 'sources' }
  | { kind: 'network' }
  | { kind: 'health' }

/** 旧调用点（初始路由 / 兼容镜像）仍会用到；AppShell 会尽快折叠成 books。 */
export const LIBRARY_ALL: LibraryScope = { kind: 'all' }

export function isBooksScope(scope: LibraryScope): scope is { kind: 'books'; sourceId: string; category: ShelfCategory } {
  return scope.kind === 'books'
}

export function scopeKey(scope: LibraryScope): string {
  if (scope.kind === 'books') return `books:${scope.sourceId}:${scope.category}`
  if (scope.kind === 'tag' || scope.kind === 'collection' || scope.kind === 'source') {
    return `${scope.kind}:${scope.id}`
  }
  return scope.kind
}

/** 首个可用书源：优先上次所在、其次列表第一；都没有时返回空串（空态由页面处理）。 */
export function resolveSourceId(sources: ReadonlyArray<{ id: string }>): string {
  const last = loadLastBooksScope()
  if (last !== null && sources.some((source) => source.id === last.sourceId)) return last.sourceId
  return sources[0]?.id ?? ''
}

/** 进入书库一级 / 首次启动时的落点：上次范围 › 没有则第一个书源的全部书籍。 */
export function initialBooksScope(sources: ReadonlyArray<{ id: string }>): LibraryScope {
  const last = loadLastBooksScope()
  const sourceId = resolveSourceId(sources)
  const category = last !== null && isShelfCategory(last.category) ? last.category : 'all'
  return { kind: 'books', sourceId, category }
}

/**
 * 把旧范围折叠成 books。
 * 标签 / 合集不在这里处理筛选预置 —— 调用方先写 filter，再调本函数。
 */
export function normalizeLibraryScope(
  scope: LibraryScope,
  sources: ReadonlyArray<{ id: string }>
): LibraryScope {
  const sourceId = resolveSourceId(sources)
  if (scope.kind === 'books') {
    const validSource = sources.some((source) => source.id === scope.sourceId) ? scope.sourceId : sourceId
    const category = isShelfCategory(scope.category) ? scope.category : 'all'
    if (validSource === scope.sourceId && category === scope.category) return scope
    return { kind: 'books', sourceId: validSource, category }
  }
  switch (scope.kind) {
    case 'all':
    case 'comic':
    case 'novel':
    case 'favorites':
    case 'archived':
      return { kind: 'books', sourceId, category: scope.kind }
    case 'source':
      return {
        kind: 'books',
        sourceId: sources.some((source) => source.id === scope.id) ? scope.id : sourceId,
        category: 'all'
      }
    case 'tag':
    case 'collection':
      // 整理页「去书库看」：上次所在书源 › 全部书籍，筛选由调用方预置。
      return { kind: 'books', sourceId, category: 'all' }
    default:
      return scope
  }
}

/** 分类 → 旧字段镜像。标签 / 合集 / 格式筛选不在这里重置，它们是正交条件。 */
function categoryPatch(category: ShelfCategory, sourceId: string): Record<string, unknown> {
  return {
    currentSourceId: sourceId === '' ? null : sourceId,
    shelfKind: category === 'novel' || category === 'comic' ? category : 'all',
    onlyFavorites: category === 'favorites',
    showArchived: category === 'archived'
  }
}

/** scope → 旧字段镜像。只做字段映射，不碰扫描与持久化。 */
export function scopePatch(scope: LibraryScope): Record<string, unknown> {
  if (scope.kind === 'books') return categoryPatch(scope.category, scope.sourceId)
  switch (scope.kind) {
    case 'comic':
    case 'novel':
    case 'favorites':
    case 'archived':
      return categoryPatch(scope.kind, '')
    case 'tag':
      return {
        ...categoryPatch('all', ''),
        activeTag: `tag:${scope.id}`
      }
    case 'collection':
      return {
        ...categoryPatch('all', ''),
        shelfView: 'flat'
      }
    case 'source':
      return categoryPatch('all', scope.id)
    case 'health':
      return {}
    default:
      return categoryPatch('all', '')
  }
}

export interface ScopeSlice {
  /** 每个书源各自的展开状态；本地界面偏好，不进设置项。 */
  sourceTreeOpen: Record<string, boolean>
  /** 写 scope：旧的跨书源 / 标签 / 合集范围会被折叠成「书源 › 分类」。 */
  setLibraryScope(scope: LibraryScope, options?: { replace?: boolean }): void
  /** 只同步镜像，不动历史。供返回 / 前进恢复现场。 */
  applyLibraryScope(scope: LibraryScope): void
  setSourceTreeOpen(sourceId: string, open: boolean): void
}

export const createScopeSlice: StateCreator<AppState, [], [], ScopeSlice> = (set, get) => ({
  sourceTreeOpen: loadSourceTreeOpen(),

  setLibraryScope(scope, options) {
    // 标签 / 合集从整理页跳来时只预置筛选，不改变书源范围。
    if (scope.kind === 'tag') set({ activeTag: `tag:${scope.id}` })
    if (scope.kind === 'collection') set({ activeCollection: scope.id })

    const normalized = normalizeLibraryScope(scope, get().sources)
    set(scopePatch(normalized))

    if (normalized.kind === 'books') {
      saveLastBooksScope({ sourceId: normalized.sourceId, category: normalized.category })
      if (normalized.sourceId !== '') {
        const nextOpen = { ...get().sourceTreeOpen, [normalized.sourceId]: true }
        set({ sourceTreeOpen: nextOpen })
        saveSourceTreeOpen(nextOpen)
      }
    }

    const route = { name: 'library', scope: normalized } as const
    if (options?.replace === true && get().route.name === 'library') get().replaceRoute(route)
    else get().pushRoute(route)
  },

  applyLibraryScope(scope) {
    const normalized = normalizeLibraryScope(scope, get().sources)
    set(scopePatch(normalized))
    if (normalized.kind === 'books' && normalized.sourceId !== '') {
      saveLastBooksScope({ sourceId: normalized.sourceId, category: normalized.category })
    }
  },

  setSourceTreeOpen(sourceId, open) {
    const nextOpen = { ...get().sourceTreeOpen, [sourceId]: open }
    set({ sourceTreeOpen: nextOpen })
    saveSourceTreeOpen(nextOpen)
  }
})

export { SHELF_CATEGORIES }
