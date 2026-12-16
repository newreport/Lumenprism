import type { BookItem, ShelfFormat, ShelfSortKey } from '@reader/core'
import type { ShelfPageSize } from '@/features/library/shelfPaging'
import type { KindFilter } from '@/features/library/shelfControls'
import type { ShelfCategory } from '@/store/slices/scope'

/**
 * 第十七批 · 手机书库屏（从零重建）。
 *
 * 数据模型与桌面 LibraryWorkspace 共用同一套纯函数（scope/directory/counts/tags/
 * visible/分页/多选 hook），呈现按手机触控重做：
 * - 页头：书库小字 + 可见数 + 搜索主操作；选择 / 筛选落在分类行下方的统计行；
 * - 分类（全部 / 小说 / 漫画 / 收藏 / 已归档）横向滚动 + scroll-snap，完整显示不省略；
 * - 封面只画封面本身，书名只在封面下方出现一次；手机树不渲染首字兜底；
 * - 四档：flat 双列大卡（medium 三列）/ folder 目录磁贴 + 下钻分组 / list 单列行 /
 *   spine 横向书脊；容器带 data-lp-shelf-format；
 * - 每页默认 12 本；筛选 / 排序 / 书源 / 标签 / 合集 / 格式 / 视图全部进底部 Sheet；
 * - 长按 500ms 出 BookMenu，头部勾选钮进多选；多选批量条在正常流底部；
 * - 滚动记忆 key 恒为 `library`。
 */

export const CATEGORIES: readonly ShelfCategory[] = ['all', 'novel', 'comic', 'favorites', 'archived']

/** 分类值 → 旧 QA 钉住的 testid（收藏是单数 favorite）。 */
export const CATEGORY_TESTID: Record<ShelfCategory, string> = {
  all: 'shelf-category-all',
  novel: 'shelf-category-novel',
  comic: 'shelf-category-comic',
  favorites: 'shelf-category-favorite',
  archived: 'shelf-category-archived'
}

/** 分类 / 类型 / 排序的 i18n 字面量映射（禁止模板拼 key）。 */
export const CATEGORY_LABEL_KEY: Record<ShelfCategory, string> = {
  all: 'shelf.category.all',
  novel: 'shelf.category.novel',
  comic: 'shelf.category.comic',
  favorites: 'shelf.category.favorites',
  archived: 'shelf.category.archived'
}

export const KIND_LABEL_KEY: Record<KindFilter, string> = {
  all: 'shelf.kind.all',
  comic: 'shelf.kind.comic',
  novel: 'shelf.kind.novel',
  unsupported: 'shelf.kind.unsupported'
}

export const SORT_LABEL_KEY: Record<ShelfSortKey, string> = {
  recent: 'shelf.sort.recent',
  title: 'shelf.sort.title',
  author: 'shelf.sort.author',
  series: 'shelf.sort.series',
  added: 'shelf.sort.added',
  size: 'shelf.sort.size',
  pages: 'shelf.sort.pages',
  manual: 'shelf.sort.manual'
}

export const ALL_LAYOUT_OPTIONS: ReadonlyArray<{ key: ShelfFormat; labelKey: string }> = [
  { key: 'flat', labelKey: 'shelf.format.flat' },
  { key: 'folder', labelKey: 'shelf.format.folder' },
  { key: 'list', labelKey: 'shelf.format.list' },
  { key: 'spine', labelKey: 'shelf.format.spine' },
  { key: 'coverflow', labelKey: 'shelf.format.coverflow' },
  { key: 'exploded', labelKey: 'shelf.format.exploded' }
]

/** 触控树只保留四档；coverflow / exploded 是桌面 three.js 场景。 */
export const LAYOUT_OPTIONS = ALL_LAYOUT_OPTIONS.filter(
  (option) => option.key !== 'coverflow' && option.key !== 'exploded'
)

export const PAGE_SIZE_OPTIONS: readonly ShelfPageSize[] = [12, 20]

/** 手机树默认平铺；不写回全局 shelfFormat，避免改桌面树的持久偏好。 */
export const DEFAULT_MOBILE_FORMAT: ShelfFormat = 'flat'

export interface MenuState {
  book: BookItem
  x: number
  y: number
}
