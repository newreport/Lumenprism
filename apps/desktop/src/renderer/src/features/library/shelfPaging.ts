import type { BookItem, ShelfFormat } from '@reader/core'

export type ShelfPageSize = 20 | 50 | 100

export interface ShelfPageResult {
  /** 只包含当前页要渲染的书；封面流 / 爆炸返回全量。 */
  books: BookItem[]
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
      page: 0,
      pageCount: 1,
      pageBookCount: total,
      total,
      paginated: false
    }
  }

  if (input.format === 'folder') {
    const groups: BookItem[][] = []
    let lastKey: string | null = null
    let hasGroup = false
    for (const book of input.books) {
      const key = input.groupKeyOf(book)
      if (!hasGroup || key !== lastKey) {
        groups.push([])
        lastKey = key
        hasGroup = true
      }
      groups[groups.length - 1]?.push(book)
    }
    const pages: BookItem[][] = []
    for (const group of groups) {
      if (group.length > pageSize) {
        for (let start = 0; start < group.length; start += pageSize) {
          pages.push(group.slice(start, start + pageSize))
        }
        continue
      }
      const current = pages[pages.length - 1]
      if (current === undefined || current.length + group.length > pageSize) {
        pages.push([...group])
      } else {
        current.push(...group)
      }
    }
    const pageCount = Math.max(1, pages.length)
    const page = Math.min(Math.max(0, input.page), pageCount - 1)
    const pageBooks = pages[page] ?? []
    return {
      books: pageBooks,
      page,
      pageCount,
      pageBookCount: pageBooks.length,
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
    page,
    pageCount,
    pageBookCount: books.length,
    total,
    paginated: true
  }
}
