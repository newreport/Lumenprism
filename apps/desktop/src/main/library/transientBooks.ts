/**
 * 「临时书」解析口。
 *
 * 远程书库在线阅读不写 library 表，但 ReaderService / NovelService 仍要按
 * 普通 BookItem 取文件和 provider。这个接口是两者之间唯一的缝：
 *  - 先查书库；书库里没有时再问 transient；
 *  - 临时书的 provider 由实现方给（远程缓存目录就是一个 LocalProvider）。
 */

import type { BookItem, FileSystemProvider } from '@reader/core'

export interface TransientBookSource {
  /** 书库之外的书；没有返回 null */
  getBook(bookId: string): BookItem | null
  /** 临时书的文件提供者；不是自己的书返回 null */
  providerFor(book: BookItem): FileSystemProvider | null
  /** 打开后拿到真实页数；远程索引用它算进度百分比 / 完成态 */
  notePageCount?(bookId: string, pageCount: number): void
}
