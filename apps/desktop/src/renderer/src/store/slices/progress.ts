/**
 * Slice：阅读进度回写。
 *
 * 进度属于「可丢」数据：内存立即更新（书架「继续阅读」条要马上跟上），
 * 落盘失败静默 —— 读到一半弹「保存进度失败」只会打断阅读。
 */

import type { StateCreator } from 'zustand'
import { permilleFromPage } from '@reader/core'
import type { AppState } from '../appStore'

export interface ProgressSlice {
  /**
   * 文件夹卡随机封面的**重掷序号**（REQ-20）。
   *
   * 每次 `progress.json` 写入、或书库刷新 / 重扫后 +1。
   * 它是 `pickRandomCovers` 的种子之一 —— 所以「重掷」这件事是**确定性**的：
   * 同一个序号必然挑出同一批封面（不会每帧都在换）。
   *
   * 只在内存里：它是「这次会话里第几次重掷」，重启后从头开始没有意义。
   */
  coverRerollEpoch: number
  saveProgress(bookId: string, pageIndex: number, pageCount: number): Promise<void>
  /** 小说按「章 + 章内比例」写进度，permille 由调用方换算好 */
  saveNovelProgress(
    bookId: string,
    progress: { permille: number; pageIndex: number; charOffset: number }
  ): Promise<void>
}

export const createProgressSlice: StateCreator<AppState, [], [], ProgressSlice> = (set, get) => ({
  coverRerollEpoch: 0,

  async saveProgress(bookId, pageIndex, pageCount) {
    const permille = permilleFromPage(pageIndex, pageCount)
    const progress = { permille, pageIndex, charOffset: 0, updatedAt: Date.now() }
    // 只替换命中的那一本：slice 复制数组后改一个槽位，其余书保持原对象引用；
    // 未命中（如书已被删除）时沿用原数组，不制造无意义的新数组引用。
    const books = get().books
    const index = books.findIndex((item) => item.id === bookId)
    let nextBooks = books
    if (index !== -1) {
      const target = books[index]
      if (target !== undefined) {
        nextBooks = books.slice()
        nextBooks[index] = { ...target, progress }
      }
    }
    set({
      books: nextBooks,
      // REQ-20：每次 progress.json 写入都重掷一次文件夹卡的随机封面
      coverRerollEpoch: get().coverRerollEpoch + 1
    })
    try {
      await window.reader.library.saveProgress(bookId, {
        permille,
        pageIndex,
        charOffset: 0
      })
    } catch {
      // 阅读进度属于「可丢」数据，静默失败，不打断阅读
    }
  },

  async saveNovelProgress(bookId, progress) {
    const next = { ...progress, updatedAt: Date.now() }
    set({
      books: get().books.map((item) => (item.id === bookId ? { ...item, progress: next } : item)),
      // REQ-20：小说进度同样写 progress.json，重掷口径一致
      coverRerollEpoch: get().coverRerollEpoch + 1
    })
    try {
      await window.reader.library.saveProgress(bookId, progress)
    } catch {
      // 阅读进度属于「可丢」数据，静默失败，不打断阅读
    }
  }
})
