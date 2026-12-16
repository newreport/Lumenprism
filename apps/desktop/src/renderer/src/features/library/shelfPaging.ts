import type { BookItem, ShelfFormat } from '@reader/core'

/* 12 是**手机树**专用档：390 宽双列 20 本实测 3238px，606 高屏上光渲染就 5 屏起，
   触碰不到任何一本书的详情；手机默认 12 本 ≈ 1.9k px。桌面仍用 20/50/100。 */
export type ShelfPageSize = 12 | 20 | 50 | 100

export interface ShelfPageGroup {
  /** 分组键（目录树里的目录路径） */
  key: string
  /** 当前切片是这一组的第几片（1 基） */
  part: number
  /** 这一组在当前页宽下被切成了几片 */
  parts: number
  /** 这一组的总本数，不代表当前页只铺了这么多 */
  count: number
}

export interface ShelfPageResult {
  /** 只包含当前页要渲染的书；封面流 / 爆炸返回全量。 */
  books: BookItem[]
  /** 当前页分组切片的元数据；平铺 / 列表 / 书脊 / 封面流 / 爆炸为空数组。 */
  groups: ShelfPageGroup[]
  /** 夹紧后的当前页（0 基） */
  page: number
  pageCount: number
  /** 当前页的书数（目录按分组时 = 这一页所有分组的书数之和） */
  pageBookCount: number
  /** 筛选后的全量书数 */
  total: number
  /** 四个列表型视图才分页；封面流 / 爆炸不分页。 */
  paginated: boolean
}


/**
 * 书库分页。
 *
 * 平铺 / 列表 / 书脊按「本」切；目录按「分组」装页：一个分组整个放进同一页。
 * 只有分组本身超过每页本数时才按页宽切开（仍然连续、不重排）——否则一组
 * 2500 本只能挤在一页里，分页条给不出第二页，用户没有入口看到剩下的书。
 * 目录分组顺序完全沿用上游 `sortBooks` 的比较结果，这里只识别边界，
 * 不重新排序 —— 否则会与 `compareForShelf` 的严格全序打架。
 */
export function paginateShelfBooks(input: {
  books: BookItem[]
  page: number
  pageSize: ShelfPageSize
  format: ShelfFormat
  groupKeyOf(book: BookItem): string
}): ShelfPageResult {
  const total = input.books.length
  const pageSize = Math.max(1, input.pageSize)
  if (input.format === 'coverflow' || input.format === 'exploded') {
    return {
      books: input.books,
      groups: [],
      page: 0,
      pageCount: 1,
      pageBookCount: total,
      total,
      paginated: false
    }
  }

  if (input.format === 'folder') {
    const groups: Array<{ key: string; books: BookItem[] }> = []
    let lastKey: string | null = null
    let hasGroup = false
    for (const book of input.books) {
      const key = input.groupKeyOf(book)
      if (!hasGroup || key !== lastKey) {
        groups.push({ key, books: [] })
        lastKey = key
        hasGroup = true
      }
      groups[groups.length - 1]?.books.push(book)
    }
    const pages: Array<{ books: BookItem[]; groups: ShelfPageGroup[] }> = []
    for (const group of groups) {
      if (group.books.length > pageSize) {
        const partCount = Math.ceil(group.books.length / pageSize)
        for (let part = 1; part <= partCount; part += 1) {
          const start = (part - 1) * pageSize
          pages.push({
            books: group.books.slice(start, start + pageSize),
            groups: [
              { key: group.key, part, parts: partCount, count: group.books.length }
            ]
          })
        }
        continue
      }
      const current = pages[pages.length - 1]
      const meta: ShelfPageGroup = {
        key: group.key,
        part: 1,
        parts: 1,
        count: group.books.length
      }
      if (current === undefined || current.books.length + group.books.length > pageSize) {
        pages.push({ books: [...group.books], groups: [meta] })
      } else {
        current.books.push(...group.books)
        current.groups.push(meta)
      }
    }
    const pageCount = Math.max(1, pages.length)
    const page = Math.min(Math.max(0, input.page), pageCount - 1)
    const currentPage = pages[page]
    return {
      books: currentPage?.books ?? [],
      groups: currentPage?.groups ?? [],
      page,
      pageCount,
      pageBookCount: currentPage?.books.length ?? 0,
      total,
      paginated: true
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(0, input.page), pageCount - 1)
  const start = page * pageSize
  const books = input.books.slice(start, start + pageSize)
  return {
    books,
    groups: [],
    page,
    pageCount,
    pageBookCount: books.length,
    total,
    paginated: true
  }
}
