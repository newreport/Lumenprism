/** 书库控件共用的类型与常量；从已删除的 Toolbar 里迁出，避免组件间互相引用。 */
import type { ShelfSortKey } from '@reader/core'

export type KindFilter = 'all' | 'comic' | 'novel' | 'unsupported'

/** 排序菜单的唯一顺序来源，页头与「⋯」里的紧凑排序共用。 */
export const SHELF_SORT_ORDER: ShelfSortKey[] = ['recent', 'title', 'author', 'series', 'added', 'size', 'pages', 'manual']
