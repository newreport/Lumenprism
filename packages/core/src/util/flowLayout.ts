/**
 * 一维「流式页面」的几何：每页一个高度、上下留白、首尾相接。
 *
 * PDF / 纵向漫画这类「虚拟列表 + 按需测量」的阅读器，页码判定如果只看
 * **当前渲染出来的那几项**，程序化滚动（跳页 / 打开定位）时就会算错：
 * scroll 事件先于重渲染到达，那一刻虚拟列表里还是上一屏的项，
 * 拿视口中点去比它们的中心，只能硬选一个边缘项 —— 页码瞬间跳到隔壁页。
 *
 * 正确做法是按**全部页**的几何算：量到过真实高度的页用真实值，没量过的用
 * 最近一次量到的值（同一份文档通常页面等大），而不是只看屏幕上那几项。
 * 这里只做纯数学，渲染层把「高度从哪来」交给回调。
 */

export interface FlowLayout {
  /** 每一项的起始纵坐标（含顶部留白） */
  offsets: Float64Array
  /** 每一项的高度（含项间距） */
  sizes: Float64Array
  /** 整份内容的总高度（含上下留白） */
  totalSize: number
}

export function buildFlowLayout(
  count: number,
  sizeAt: (index: number) => number,
  paddingTop: number,
  paddingBottom: number
): FlowLayout {
  const length = Math.max(0, Math.trunc(count))
  const offsets = new Float64Array(length)
  const sizes = new Float64Array(length)
  let cursor = Math.max(0, paddingTop)
  for (let index = 0; index < length; index += 1) {
    const size = Math.max(1, sizeAt(index))
    offsets[index] = cursor
    sizes[index] = size
    cursor += size
  }
  return { offsets, sizes, totalSize: cursor + Math.max(0, paddingBottom) }
}

/**
 * 某个纵坐标落在哪一项（[start, start + size) 左闭右开）。
 * 超出两端时夹到首 / 末项；没有任何项返回 -1。
 */
export function indexAtOffset(layout: FlowLayout, offset: number): number {
  const length = layout.offsets.length
  if (length === 0) return -1
  if (!(offset >= layout.offsets[0]!)) return 0
  if (offset >= layout.offsets[length - 1]! + layout.sizes[length - 1]!) return length - 1
  let low = 0
  let high = length - 1
  while (low <= high) {
    const mid = (low + high) >> 1
    const start = layout.offsets[mid]!
    if (offset < start) high = mid - 1
    else if (offset >= start + layout.sizes[mid]!) low = mid + 1
    else return mid
  }
  return Math.min(Math.max(high, 0), length - 1)
}

/**
 * 离某个纵坐标最近的那一项（按中心距离算）。
 * 与 `indexAtOffset` 的区别：落在项内时两者一致；落在留白里时取更近的那一项。
 */
export function nearestIndexAtOffset(layout: FlowLayout, offset: number): number {
  const length = layout.offsets.length
  if (length === 0) return -1
  if (!(offset >= layout.offsets[0]!)) return 0
  const last = length - 1
  if (offset >= layout.offsets[last]! + layout.sizes[last]!) return last
  const index = indexAtOffset(layout, offset)
  const current = layout.offsets[index]! + layout.sizes[index]! / 2
  const distance = Math.abs(current - offset)
  let best = index
  // 只需要再看左右邻项：中心是单调递增的
  const neighbors = [index - 1, index + 1]
  for (const neighbor of neighbors) {
    if (neighbor < 0 || neighbor > last) continue
    const center = layout.offsets[neighbor]! + layout.sizes[neighbor]! / 2
    if (Math.abs(center - offset) < distance) best = neighbor
  }
  return best
}
