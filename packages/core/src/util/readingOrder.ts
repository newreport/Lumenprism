/**
 * 跨书连续阅读的序列运算（REQ-05）。
 *
 * 放 core 而不是渲染层，三个理由和 `shelfSort.ts` 同源：
 *  1. 它是**纯函数**，「下一本是哪一本」这种逻辑错了肉眼看不出来
 *     （跳错一本、跨组跳、边界误判），必须能单测；
 *  2. 序列是纯客户端派生量 —— 主进程没有「当前视图」的概念，
 *     让它重算一遍反而要同步；
 *  3. 渲染层不再藏业务规则。
 *
 * ── 序列是什么 ────────────────────────────────────────────────────────
 *
 * **序列 = 当前视图的排序结果**（`sortBooks(visibleBooks, sortKey, sortDir, groupKeyOf)`
 * 的输出）。也就是说队列口径天然继承书架的排序口径与方向：
 * 用户切到「按名称·升序」，连续阅读就按名称顺序走，无需额外配置（REQ-05.11）。
 *
 * `sortBooks` 的比较器**先比分组键再比组内**，所以同一分组的书在序列里是
 * **连续的一段**。本模块依赖这个性质（`scope='group'` 的「同组下一本」
 * 就是「下一项，且分组键相同」）。
 *
 * ── 范围（scope）──────────────────────────────────────────────────────
 *
 * `group`（默认）：只在当前分组内连续。目录视图是「文件夹浏览器」，
 * 读完跳到另一个目录会打断沉浸 —— 到本组末尾时提示「本目录已读完」，
 * 并给一次「切换到整个队列继续」的入口（不改变用户已做的设置）。
 *
 * `queue`：整个队列内连续。
 *
 * 两种范围都**不跨过分组边界**以外的东西：`group` 连上一组的最后一本都不会给。
 */

import type { BookItem, ContinuousScope } from '../types'

export interface ReadingOrderOptions {
  /**
   * 分组键（与书架的 `groupKeyOf` 同源）。
   *
   * 传函数而不是预先算好的 map：调用方（渲染层）本来就有一个现成的回调，
   * 强行让它先物化一张 map 只会多一次遍历。
   */
  groupKeyOf: (book: BookItem) => string
  /** 范围：group = 只在同分组内；queue = 整个队列 */
  scope: ContinuousScope
}

/**
 * 当前书在序列中的下标；不在序列里返回 -1。
 *
 * 「不在序列里」是**正常状态**，不是错误：
 * 书被删了、筛选条件变了、序列还没算好 —— 都可能发生。
 * 调用方拿到 -1 应当当作「没有下一本」处理，而不是抛错。
 */
export function indexInReadingOrder(sequence: BookItem[], currentId: string): number {
  for (let index = 0; index < sequence.length; index += 1) {
    const book = sequence[index]
    if (book !== undefined && book.id === currentId) return index
  }
  return -1
}

/**
 * 下一本；没有下一本时返回 `null`。
 *
 * `scope='group'` 时，「下一本」= 序列中的下一项**且分组键相同**。
 * 下一项的分组键不同 ⇒ 已经到本组末尾 ⇒ 返回 `null`（由调用方决定
 * 是提示「本目录已读完」还是别的）。
 */
export function nextInReadingOrder(
  sequence: BookItem[],
  currentId: string,
  options: ReadingOrderOptions
): BookItem | null {
  const index = indexInReadingOrder(sequence, currentId)
  if (index < 0) return null
  const next = sequence[index + 1]
  if (next === undefined) return null
  if (options.scope === 'queue') return next
  const current = sequence[index]
  if (current === undefined) return null
  return options.groupKeyOf(next) === options.groupKeyOf(current) ? next : null
}

/**
 * 上一本；没有上一本时返回 `null`。
 *
 * 判据与 `nextInReadingOrder` 完全对称：上一项的分组键不同 ⇒ 本组开头 ⇒ null。
 */
export function prevInReadingOrder(
  sequence: BookItem[],
  currentId: string,
  options: ReadingOrderOptions
): BookItem | null {
  const index = indexInReadingOrder(sequence, currentId)
  if (index <= 0) return null
  const prev = sequence[index - 1]
  if (prev === undefined) return null
  if (options.scope === 'queue') return prev
  const current = sequence[index]
  if (current === undefined) return null
  return options.groupKeyOf(prev) === options.groupKeyOf(current) ? prev : null
}

/**
 * 边界状态：用来决定该显示哪一条提示（REQ-05.5 / 05.8）。
 *
 * 四个维度必须分开，因为**提示文案不同**：
 *  - `atQueueEnd`：整个队列读完了 → 「已是最后一本」
 *  - `atGroupEnd`：本组读完了，但队列里还有 → 「本目录已读完」+「切换到整个队列继续」
 *  - `atGroupStart` / `atQueueStart`：往回走时的对称提示
 */
export interface ReadingBoundary {
  /** 当前书在序列中的下标；不在序列里为 -1 */
  index: number
  /** 队列里没有下一本 */
  atQueueEnd: boolean
  /** 队列里没有上一本 */
  atQueueStart: boolean
  /** 本分组内没有下一本 */
  atGroupEnd: boolean
  /** 本分组内没有上一本 */
  atGroupStart: boolean
  /** 本分组内没有下一本，但队列里还有（= 该提示「切换到整个队列继续」） */
  groupEndButQueueContinues: boolean
}

/** 计算当前书在「队列 / 分组」两个维度上的边界状态。 */
export function readingBoundary(
  sequence: BookItem[],
  currentId: string,
  options: ReadingOrderOptions
): ReadingBoundary {
  const index = indexInReadingOrder(sequence, currentId)
  if (index < 0) {
    return {
      index: -1,
      atQueueEnd: true,
      atQueueStart: true,
      atGroupEnd: true,
      atGroupStart: true,
      groupEndButQueueContinues: false
    }
  }

  const current = sequence[index]
  const key = current === undefined ? '' : options.groupKeyOf(current)
  const next = sequence[index + 1]
  const prev = sequence[index - 1]

  const sameGroupNext = next !== undefined && options.groupKeyOf(next) === key
  const sameGroupPrev = prev !== undefined && options.groupKeyOf(prev) === key

  return {
    index,
    atQueueEnd: next === undefined,
    atQueueStart: prev === undefined,
    atGroupEnd: !sameGroupNext,
    atGroupStart: !sameGroupPrev,
    groupEndButQueueContinues: next !== undefined && !sameGroupNext
  }
}

/**
 * 会话队列上限：只冻结当前书附近的一段 id。
 *
 * 4k 本书时把整库 id 存进 session 没有意义 —— 队列页会一次渲染几千张卡，
 * 而「上一本 / 下一本」实际只会走到邻近几十本。裁剪必须**以当前书为中心**，
 * 否则当前书排在后面时会从队列里消失，跨书切换直接断掉。
 *
 * 返回的 `index` 是新队列里的下标；书不在队列里时退回 0。
 */
export function capReadingQueue(
  queue: readonly string[],
  currentId: string,
  max: number
): { queue: string[]; index: number } {
  if (max < 1) return { queue: [], index: 0 }
  if (queue.length <= max) {
    const index = queue.indexOf(currentId)
    return { queue: [...queue], index: index >= 0 ? index : 0 }
  }
  const at = queue.indexOf(currentId)
  const center = at >= 0 ? at : 0
  const start = Math.max(0, Math.min(queue.length - max, center - Math.floor(max / 2)))
  return {
    queue: queue.slice(start, start + max),
    index: Math.max(0, center - start)
  }
}
