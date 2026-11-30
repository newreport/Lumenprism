/**
 * 页书签与 PDF 目录的纯数据规则（对标 HomuraReader）。
 *
 * 这里只有「数据长什么样、怎么排序、怎么去重」—— 不碰 DOM、不碰 pdf.js，
 * 主进程的校验和渲染层的 UI 读同一份规则，两端不会各写一套然后对不上。
 */

export interface PageBookmark {
  /** 0 起的页索引，与进度里的 `pageIndex` 同一口径 */
  pageIndex: number
  /** 用户给的名字；空串表示「没起名」，UI 回落到页码 */
  title: string
  createdAt: number
}

export const BOOKMARK_TITLE_MAX = 80
/** 单本书签上限：防误操作把库写爆，正常读者一辈子也到不了 */
export const BOOKMARKS_PER_BOOK_MAX = 500

function normalizeTitle(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim().slice(0, BOOKMARK_TITLE_MAX)
  return trimmed
}

/**
 * 把任意来源（SQLite 行 / IPC 载荷 / 旧快照）的书签整理成规范形态：
 * 非法页码丢弃、同页只留最早的一条、按页升序。
 */
export function normalizeBookmarks(raw: unknown): PageBookmark[] {
  if (!Array.isArray(raw)) return []
  const byPage = new Map<number, PageBookmark>()
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const pageIndex =
      typeof record['pageIndex'] === 'number' && Number.isInteger(record['pageIndex'])
        ? record['pageIndex']
        : typeof record['page_index'] === 'number' && Number.isInteger(record['page_index'])
          ? record['page_index']
          : Number.NaN
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex > 100000) continue
    const createdAt =
      typeof record['createdAt'] === 'number' && Number.isFinite(record['createdAt'])
        ? record['createdAt']
        : typeof record['created_at'] === 'number' && Number.isFinite(record['created_at'])
          ? record['created_at']
          : 0
    const existing = byPage.get(pageIndex)
    if (existing !== undefined && existing.createdAt <= createdAt) continue
    byPage.set(pageIndex, { pageIndex, title: normalizeTitle(record['title']), createdAt })
  }
  return [...byPage.values()].sort((left, right) => left.pageIndex - right.pageIndex)
}

export interface BookmarkToggle {
  list: PageBookmark[]
  /** `true` = 这次是加上；`false` = 这次是移除；`null` = 没变化（到上限了） */
  added: boolean | null
}

/** 在列表上就地切换某一页的书签（纯函数，不改入参）。 */
export function toggleBookmark(
  list: readonly PageBookmark[],
  pageIndex: number,
  now: number,
  title = ''
): BookmarkToggle {
  if (!Number.isInteger(pageIndex) || pageIndex < 0) return { list: [...list], added: null }
  const existing = list.some((item) => item.pageIndex === pageIndex)
  if (existing) {
    return { list: list.filter((item) => item.pageIndex !== pageIndex), added: false }
  }
  if (list.length >= BOOKMARKS_PER_BOOK_MAX) return { list: [...list], added: null }
  const next: PageBookmark = { pageIndex, title: normalizeTitle(title), createdAt: now }
  return { list: [...list, next].sort((left, right) => left.pageIndex - right.pageIndex), added: true }
}

/* ───────────────────────────── PDF 目录（大纲） ───────────────────────────── */

/**
 * 解析后的目录节点：页码已经由 pdf.js 的 `getPageIndex` 解成 0 起索引。
 * `pageIndex === null` 表示这一项没有落页（外链 / 命名目标损坏）。
 */
export interface OutlineNode {
  title: string
  pageIndex: number | null
  children?: OutlineNode[]
}

export interface OutlineRow {
  /** 稳定序号：展开态用 */
  id: number
  depth: number
  title: string
  pageIndex: number | null
  hasChildren: boolean
}

export const OUTLINE_TITLE_MAX = 240
/** 超深大纲只展开到这一层，再深的子项并进父级行（防止几千层的循环引用把 UI 拖死） */
export const OUTLINE_MAX_DEPTH = 12
export const OUTLINE_MAX_ROWS = 5000

/**
 * 目录树 → 带缩进层级的扁平行。
 *
 * 用「迭代 + 显式栈」而不是递归：损坏的 PDF 可能带循环引用的 outline，
 * 递归会爆栈，栈版靠深度上限与行数上限兜底。
 */
export function flattenOutline(roots: readonly OutlineNode[]): OutlineRow[] {
  const rows: OutlineRow[] = []
  let nextId = 0
  const stack: Array<{ node: OutlineNode; depth: number }> = []
  for (let index = roots.length - 1; index >= 0; index -= 1) {
    const node = roots[index]
    if (node !== undefined) stack.push({ node, depth: 0 })
  }
  while (stack.length > 0 && rows.length < OUTLINE_MAX_ROWS) {
    const entry = stack.pop()
    if (entry === undefined) break
    const { node, depth } = entry
    const children = Array.isArray(node.children) ? node.children : []
    rows.push({
      id: nextId++,
      depth,
      title: (node.title ?? '').slice(0, OUTLINE_TITLE_MAX),
      pageIndex: node.pageIndex,
      hasChildren: children.length > 0
    })
    if (depth + 1 > OUTLINE_MAX_DEPTH) continue
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index]
      if (child !== undefined) stack.push({ node: child, depth: depth + 1 })
    }
  }
  return rows
}

/**
 * 目录里「当前阅读位置」是哪一行：最后一个 `pageIndex <= current` 且有落页的行。
 * 没有任何可落页的行时返回 -1。
 */
export function activeOutlineRow(rows: readonly OutlineRow[], current: number): number {
  let active = -1
  for (const row of rows) {
    if (row.pageIndex === null) continue
    if (row.pageIndex > current) break
    active = row.id
  }
  return active
}

/** 页码显示：有 PDF 页标签（i / ii / 1-12 这种）就用它，否则用「索引 + 1」。 */
export function pageLabelOf(labels: readonly string[] | null | undefined, pageIndex: number): string {
  const label = labels?.[pageIndex]
  return typeof label === 'string' && label.length > 0 ? label : String(pageIndex + 1)
}
