/**
 * Slice：阅读会话（打开 / 关闭书、跨本连续阅读的队列与上下文）。
 */

import type { StateCreator } from 'zustand'
import { capReadingQueue, nextInReadingOrder, prevInReadingOrder } from '@reader/core'
import type { BookItem } from '@reader/core'
import type { AppState } from '../appStore'
import { errorText } from '../types'
import type { ReadingSession } from '../types'
import { t } from '../../../../shared/i18n'

/** 会话队列上限：只保留当前书附近的一段，避免 4k 本时把整库 id 冻结进会话。 */
export const SESSION_QUEUE_MAX = 200

export interface SessionSlice {
  session: ReadingSession | null
  /**
   * 跨书连续阅读的候选序列（= 书架当前可见且已排序的书）。
   *
   * 由 App.tsx 在 `visibleBooks` 变化时写入。放 store 而不是组件 state：
   * 阅读器（ReaderView）在书架那一层之外，必须能从同一个真值来源取到序列。
   */
  readingSequence: BookItem[]
  /**
   * 序列里每本书的分组键（与书架的 `groupKeyOf` 同源）。
   *
   * 用**函数**而不是预先物化的 map：分组键依赖视图模式与当前钻取目录，
   * App.tsx 本来就有现成的回调，物化成 map 只会多一次遍历 + 一次失效维护。
   */
  readingGroupKeyOf: ((book: BookItem) => string) | null
  /**
   * 发布跨书阅读上下文（序列 + 分组键）。
   * 由 App.tsx 调用；阅读器用它算「下一本 / 上一本」。
   */
  setReadingContext(sequence: BookItem[], groupKeyOf: (book: BookItem) => string): void
  openBook(
    book: BookItem,
    landing?: 'progress' | 'last',
    queueOverride?: string[]
  ): Promise<boolean>
  /**
   * 跨书连续阅读：切到队列里的下一本 / 上一本（REQ-05）。
   *
   * 返回 false 表示**没有**可切的目标（已到队列/分组边界）——
   * 调用方据此显示「已是最后一本」「本目录已读完」之类的提示。
   */
  openNeighbor(direction: 'next' | 'prev'): Promise<boolean>
  /**
   * 当前会话的队列（`BookItem[]`，按**打开那一刻**的顺序）。
   *
   * 为什么顺序要冻结、而数据取实时：
   *  - **顺序冻结**：队列口径 = 打开那一刻的排序结果（REQ-05.11）。
   *    不冻结的话，「最近阅读」排序下读完一本会让它跳到队首 ——
   *    下一本于是变成刚读过的那本，形成回环。
   *    用户在阅读器里改不了排序，所以冻结不影响「切排序后自动跟随」。
   *  - **数据实时**：进度、标题这些要跟着书库更新（比如刚写进去的进度）。
   */
  orderedQueue(): BookItem[]
  closeBook(): void
}

export const createSessionSlice: StateCreator<AppState, [], [], SessionSlice> = (set, get) => ({
  session: null,
  readingSequence: [],
  readingGroupKeyOf: null,

  setReadingContext(sequence, groupKeyOf) {
    set({ readingSequence: sequence, readingGroupKeyOf: groupKeyOf })
  },

  async openBook(book, landing = 'progress', queueOverride) {
    const enterReader = (): void => {
      const route = { name: 'reader' as const, bookId: book.id }
      if (get().route.name === 'reader') get().replaceRoute(route)
      else get().pushRoute(route)
    }
    // 队列顺序**默认**从实时序列捕获；但跨书切换时必须沿用**会话里冻结的那份**
    // —— 否则「最近阅读」排序下读完一本会让它跳到队首，下一本于是变成刚读过的那本，
    // 形成回环（见 orderedQueue 的注释）。
    const { queue, index: queueIndex } = capReadingQueue(
      queueOverride ?? get().readingSequence.map((item) => item.id),
      book.id,
      SESSION_QUEUE_MAX
    )
    // 小说：目录与正文都由 NovelReader 首次挂载时自行 open，这里只建立会话，
    // 避免「打开失败」在书架上弹一次、进阅读器再弹一次。
    if (book.kind === 'novel') {
      set({
        session: {
          book,
          open: {
            bookId: book.id,
            format: book.format,
            kind: 'novel',
            pageCount: 0,
            needsWholeFile: false
          },
          queue,
          queueIndex,
          landing
        }
      })
      enterReader()
      return true
    }
    if (book.kind !== 'comic' && book.format !== 'pdf') {
      get().pushToast(t('reader.toast.no-kernel'), 'error')
      return false
    }
    // 改判过的条目格式仍是 unknown：主进程必然解析失败，这里就地提示，少一次报错日志
    if (book.format === 'unknown') {
      get().pushToast(
        t('reader.toast.parse-failed', { title: book.title }),
        'error'
      )
      return false
    }
    try {
      const open = await window.reader.pages.open(book.id)
      if (open.kind === 'unsupported') {
        get().pushToast(t('reader.toast.unsupported'), 'error')
        return false
      }
      set({ session: { book, open, queue, queueIndex, landing } })
      enterReader()
      return true
    } catch (error) {
      get().pushToast(errorText(error, t('reader.toast.open-failed')), 'error')
      return false
    }
  },

  /**
   * 跨书连续：切到队列里的下一本 / 上一本（REQ-05.3 / 05.4）。
   *
   * 「下一本」的口径由 `continuousScope` 决定：
   *  - `group`（默认）：只在**同一分组**内继续 —— 目录视图的心智是
   *    「我在这个文件夹里」，跳去另一个目录会打断沉浸；
   *  - `queue`：整个队列。
   *
   * 返回 false = 没有可切的目标（到边界了），由调用方显示边界提示。
   */
  async openNeighbor(direction) {
    const state = get()
    const session = state.session
    if (session === null) return false
    const groupKeyOf = state.readingGroupKeyOf
    if (groupKeyOf === null) return false
    const options = { groupKeyOf, scope: state.continuousScope }
    const ordered = get().orderedQueue()
    const target =
      direction === 'next'
        ? nextInReadingOrder(ordered, session.book.id, options)
        : prevInReadingOrder(ordered, session.book.id, options)
    if (target === null) return false
    // 落点：有已存进度就用进度；「切上一本」且目标书没读过 → 落在末尾。
    // 有进度时**绝不**改成末尾 —— 那会把用户读到哪给抹掉。
    const saved = target.progress?.pageIndex
    const hasProgress = saved !== undefined && saved !== null
    const landing = direction === 'prev' && !hasProgress ? 'last' : 'progress'
    return await get().openBook(target, landing, session.queue)
  },

  orderedQueue() {
    const state = get()
    const session = state.session
    if (session === null) return []
    // 用实时 books 而不是 readingSequence 里那份快照：readingSequence 只在
    // 书架视图变化时刷新，读完一本后它仍带着旧进度。跨书回退若读旧快照，
    // 会把「有进度」误判成 0 页，回上一本时直接从开头开始。
    const byId = new Map(state.books.map((book) => [book.id, book]))
    const out: BookItem[] = []
    for (const id of session.queue) {
      const book = byId.get(id) ?? state.readingSequence.find((item) => item.id === id)
      if (book !== undefined) out.push(book)
    }
    return out
  },

  closeBook() {
    set({ session: null })
    if (get().route.name === 'reader') {
      if (!get().goBack()) get().replaceRoute({ name: 'library', scope: { kind: 'all' } })
    }
  }
})
