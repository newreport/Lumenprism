import { initialBooksScope } from '@/store/slices/scope'
import type { Route } from '@/store/slices/route'

export type RailKey = 'library' | 'continue' | 'notes' | 'organize' | 'stats' | 'network' | 'settings'

export const RAIL_ORDER: readonly RailKey[] = [
  'library',
  'continue',
  'notes',
  'organize',
  'stats',
  'network',
  'settings'
]

/**
 * 一级栏的唯一落点规则。导航按钮与 Alt+1…7 共用，避免两边各写一份默认子页。
 * 书库会保留当前书源 / 分类；其余一级始终回到各自的首个视图。
 */
export function railRouteFor(
  key: RailKey,
  route: Route,
  sources: ReadonlyArray<{ id: string }>
): Route {
  switch (key) {
    case 'library':
      return {
        name: 'library',
        scope:
          route.name === 'library' && route.scope.kind === 'books'
            ? route.scope
            : initialBooksScope(sources)
      }
    case 'continue':
      return { name: 'continue', view: 'reading' }
    case 'notes':
      return { name: 'notes', view: 'all' }
    case 'organize':
      return { name: 'organize', view: 'tags' }
    case 'stats':
      return { name: 'stats', view: 'overview' }
    case 'network':
      return { name: 'network' }
    case 'settings':
      return { name: 'settings', section: 'reading' }
  }
}
