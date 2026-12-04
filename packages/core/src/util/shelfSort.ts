/**
 * 书架排序：统一的比较器。
 *
 * 放在 core 而不是渲染层，有三个理由：
 *  1. 它是纯函数，可以被 verify 脚本直接断言 —— 排序方向这种「反了但看起来
 *     还挺整齐」的 bug，肉眼几乎发现不了，单测一断言就现形；
 *  2. S1/S2 端要做同样的书架排序时可以直接复用；
 *  3. 渲染层不再藏业务规则。
 *
 * 方向约定（这一条最容易写错）：
 *
 * **所有口径都用「升序」做基准，再乘 sign 翻向。**
 *
 * 文字口径的基准天然是 localeCompare（a 在前）；
 * 数值口径如果顺手写成 `b - a`（b 在前），两者基准方向就反了 ——
 * 结果是「大小·升序」给出从大到小，「最近阅读·降序」给出最久没读的在前。
 * 所以数值口径一律写成 `a - b`。
 *
 * 分组顺序固定（不随方向翻转）：分组是结构，方向只作用于组内。
 */

import type { BookItem, ShelfSortKey, SortDirection } from '../types'
import { compareNames, natCompare } from './natural'

/**
 * 生成比较器。
 *
 * @param sort 排序口径
 * @param dir 方向：asc 升序 / desc 降序
 * @param groupKeyOf 分组键（由视图模式决定）；返回相同键视为同一组
 */
export function compareBooks(
  sort: ShelfSortKey,
  dir: SortDirection,
  groupKeyOf: (book: BookItem) => string,
): (left: BookItem, right: BookItem) => number {
  const sign = dir === 'desc' ? -1 : 1
  /**
   * 文字口径用 `compareNames` 而不是裸 `localeCompare`。
   *
   * `localeCompare('zh-Hans-CN')` 排的是**拼音**：汉字数字的拼音是乱的
   * （二 èr < 一 yī），于是「第2卷」会排到「第10卷」前面、
   * 「第二卷」会排到「第一卷」前面 —— 对一个中文漫画库是硬伤。
   * `compareNames` 先把中文数词折叠成阿拉伯数字再比，
   * 数字按值走、文字走拼音序，两者兼得。
   */
  const byTitle = (a: BookItem, b: BookItem): number =>
    compareNames(a.title, b.title) || natCompare(a.relPath, b.relPath)

  return (a, b) => {
    const groupA = groupKeyOf(a)
    const groupB = groupKeyOf(b)
    // 分组顺序固定：分组是结构，方向只作用于组内
    if (groupA !== groupB) {
      if (groupA === '') return -1
      if (groupB === '') return 1
      return natCompare(groupA, groupB)
    }
    switch (sort) {
      case 'recent': {
        const left = a.progress?.updatedAt ?? -1
        const right = b.progress?.updatedAt ?? -1
        return (left - right || natCompare(a.relPath, b.relPath)) * sign
      }
      case 'title':
        return byTitle(a, b) * sign
      case 'added':
        return (a.addedAt - b.addedAt || natCompare(a.relPath, b.relPath)) * sign
      case 'author':
        return (
          (compareNames(a.author ?? '\uFFFF', b.author ?? '\uFFFF') || byTitle(a, b)) * sign
        )
      case 'series':
        return (
          (compareNames(a.series ?? '\uFFFF', b.series ?? '\uFFFF') ||
            (a.seriesIndex ?? Number.MAX_SAFE_INTEGER) -
              (b.seriesIndex ?? Number.MAX_SAFE_INTEGER) ||
            natCompare(a.relPath, b.relPath)) * sign
        )
      case 'manual':
        /*
         * 手动顺序：只有 `manual` 口径忽略方向。
         * 拖拽排出来的位置就是用户要的顺序，再按 asc/desc 翻一次会变成
         * 「拖动后整架倒过来」——这不是排序方向，是把用户刚做的事撤销了。
         */
        return (
          (a.manualOrder ?? Number.MAX_SAFE_INTEGER) -
            (b.manualOrder ?? Number.MAX_SAFE_INTEGER) || natCompare(a.relPath, b.relPath)
        )
      case 'size':
        return (a.sizeBytes - b.sizeBytes || natCompare(a.relPath, b.relPath)) * sign
      case 'pages':
        return ((a.pageCount ?? -1) - (b.pageCount ?? -1) || natCompare(a.relPath, b.relPath)) * sign
      default:
        return 0
    }
  }
}

/**
 * 按口径与方向排书架，返回新数组（不改入参）。
 *
 * 分批渲染依赖顺序稳定，所以相同口径下必须有全序 —— 比较器里的
 * `natCompare(relPath)` 兜底就是干这个的。
 */
export function sortBooks(
  books: BookItem[],
  sort: ShelfSortKey,
  dir: SortDirection,
  groupKeyOf: (book: BookItem) => string,
): BookItem[] {
  return [...books].sort(compareBooks(sort, dir, groupKeyOf))
}
