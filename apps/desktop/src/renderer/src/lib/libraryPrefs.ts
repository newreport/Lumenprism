/**
 * 书库的界面偏好：上次所在的书源 / 分类、书源树的开合。
 *
 * 这些不是设置项（不进 settings.json、不走 IPC 五处同改），只影响本机
 * 下次打开书库时停在哪、哪些书源是展开的。读写都吞掉异常：localStorage
 * 被禁用时退化为「第一个书源 › 全部书籍」，不影响书库本身。
 */
export type ShelfCategory = 'all' | 'novel' | 'comic' | 'favorites' | 'archived'

export const SHELF_CATEGORIES: readonly ShelfCategory[] = ['all', 'novel', 'comic', 'favorites', 'archived']

const LAST_SCOPE_KEY = 'lp:library-last-scope'
const TREE_KEY = 'lp:library-source-tree'

export interface LastBooksScope {
  sourceId: string
  category: ShelfCategory
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function isShelfCategory(value: unknown): value is ShelfCategory {
  return typeof value === 'string' && (SHELF_CATEGORIES as readonly string[]).includes(value)
}

export function loadLastBooksScope(): LastBooksScope | null {
  const store = storage()
  if (store === null) return null
  try {
    const raw = JSON.parse(store.getItem(LAST_SCOPE_KEY) ?? 'null') as Partial<LastBooksScope> | null
    if (raw === null || typeof raw.sourceId !== 'string' || !isShelfCategory(raw.category)) return null
    return { sourceId: raw.sourceId, category: raw.category }
  } catch {
    return null
  }
}

export function saveLastBooksScope(scope: LastBooksScope): void {
  const store = storage()
  if (store === null) return
  try {
    store.setItem(LAST_SCOPE_KEY, JSON.stringify(scope))
  } catch {
    /* 存不下就算了，不该让切换书源失败 */
  }
}

export function loadSourceTreeOpen(): Record<string, boolean> {
  const store = storage()
  if (store === null) return {}
  try {
    const raw = JSON.parse(store.getItem(TREE_KEY) ?? '{}') as Record<string, unknown>
    const out: Record<string, boolean> = {}
    for (const [id, open] of Object.entries(raw)) {
      if (typeof open === 'boolean') out[id] = open
    }
    return out
  } catch {
    return {}
  }
}

export function saveSourceTreeOpen(open: Record<string, boolean>): void {
  const store = storage()
  if (store === null) return
  try {
    store.setItem(TREE_KEY, JSON.stringify(open))
  } catch {
    /* 同上 */
  }
}
