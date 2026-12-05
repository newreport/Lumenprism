/**
 * 书库范围（Library scope）：二级栏、页头筛选、历史记录共用的唯一描述。
 *
 * 历史包袱：早期把「当前书源 / 标签 / 收藏 / 归档 / 类型」拆在三个 slice 里，
 * 书库视图直接读这些字段。P0 不搬状态（会牵动扫描与持久化），而是让
 * `setLibraryScope` 成为唯一写入口：它先写 route，再把旧字段同步成镜像。
 * 读侧仍读旧字段，行为不变；P1 再把读侧切到 scope。
 */
import type { StateCreator } from 'zustand'
import type { AppState } from '../appStore'

export type LibraryScope =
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

export const LIBRARY_ALL: LibraryScope = { kind: 'all' }

export function scopeKey(scope: LibraryScope): string {
  if (scope.kind === 'tag' || scope.kind === 'collection' || scope.kind === 'source') {
    return `${scope.kind}:${scope.id}`
  }
  return scope.kind
}

/** scope → 旧字段镜像。只做字段映射，不碰扫描与持久化。 */
export function scopePatch(scope: LibraryScope): Record<string, unknown> {
  switch (scope.kind) {
    case 'comic':
    case 'novel':
      return {
        shelfKind: scope.kind,
        currentSourceId: null,
        formatFilter: null,
        onlyFavorites: false,
        showArchived: false,
        activeTag: null
      }
    case 'favorites':
      return {
        shelfKind: 'all',
        currentSourceId: null,
        formatFilter: null,
        onlyFavorites: true,
        showArchived: false,
        activeTag: null
      }
    case 'archived':
      return {
        shelfKind: 'all',
        currentSourceId: null,
        formatFilter: null,
        onlyFavorites: false,
        showArchived: true,
        activeTag: null
      }
    case 'tag':
      return {
        shelfKind: 'all',
        currentSourceId: null,
        formatFilter: null,
        onlyFavorites: false,
        showArchived: false,
        activeTag: `tag:${scope.id}`
      }
    case 'collection':
      return {
        shelfKind: 'all',
        currentSourceId: null,
        formatFilter: null,
        onlyFavorites: false,
        showArchived: false,
        activeTag: null,
        shelfView: 'collections'
      }
    case 'source':
      return {
        shelfKind: 'all',
        formatFilter: null,
        onlyFavorites: false,
        showArchived: false,
        activeTag: null,
        currentSourceId: scope.id
      }
    case 'health':
      return {}
    default:
      return {
        shelfKind: 'all',
        currentSourceId: null,
        formatFilter: null,
        onlyFavorites: false,
        showArchived: false,
        activeTag: null
      }
  }
}

export interface ScopeSlice {
  /** 写 scope：同步旧字段镜像，并把 route 推到书库（replace 用于页头筛选，不污染后退栈）。 */
  setLibraryScope(scope: LibraryScope, options?: { replace?: boolean }): void
  /** 只同步镜像，不动历史。供返回 / 前进恢复现场。 */
  applyLibraryScope(scope: LibraryScope): void
}

export const createScopeSlice: StateCreator<AppState, [], [], ScopeSlice> = (set, get) => ({
  setLibraryScope(scope, options) {
    set(scopePatch(scope))
    const route = { name: 'library', scope } as const
    if (options?.replace === true && get().route.name === 'library') get().replaceRoute(route)
    else get().pushRoute(route)
  },

  applyLibraryScope(scope) {
    set(scopePatch(scope))
  }
})



