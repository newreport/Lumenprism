import type { ReaderDirection } from '../types'

/**
 * 漫画翻页方向（REQ-06）。
 *
 * - `ttb` 上下翻页（默认）：竖向无缝滚动，页码自上而下递增
 * - `ltr` 左右翻页：横向翻页，页码自左向右递增
 * - `rtl` 从右往左：横向翻页，**页序在数据层反转**（第 1 页在最右）
 *
 * 「为什么 rtl 要在数据层反转」——
 * CSS 的 `direction: rtl` 只能翻转**文字与内联流**，翻不了虚拟列表的
 * 绝对定位（`translateX` 不受 direction 影响）。所以 rtl 必须把页序
 * 在数据层真的反过来：槽位 1 放最后一页、槽位 n 放第一页。
 * 用 `direction: rtl` 去「凑」的效果只是文字反了、页序没反 —— 那是错的。
 */
export type ComicDirection = ReaderDirection

export interface DirectionSemantics {
  /** 横向排布（ltr / rtl）；ttb 是竖向 */
  horizontal: boolean
  /** 页序在数据层反转（只有 rtl） */
  reversed: boolean
  /**
   * 键盘 `→` / 点击右侧分区（30%）对应的**页号增量**。
   * +1 = 下一页，-1 = 上一页。
   */
  rightStep: 1 | -1
  /**
   * 键盘 `←` / 点击左侧分区（30%）对应的页号增量。
   */
  leftStep: 1 | -1
}

/**
 * 三个方向下的语义差异，全部收在一处。
 *
 * 页号本身永远只增不减（「下一页」永远是 page + 1）；
 * 翻转的是**物理方向**（往左翻还是往右翻）与**键鼠映射**。
 */
export function directionSemantics(dir: ComicDirection): DirectionSemantics {
  if (dir === 'rtl') {
    return { horizontal: true, reversed: true, rightStep: -1, leftStep: 1 }
  }
  if (dir === 'ltr') {
    return { horizontal: true, reversed: false, rightStep: 1, leftStep: -1 }
  }
  return { horizontal: false, reversed: false, rightStep: 1, leftStep: -1 }
}

/**
 * 虚拟槽位（slot）与真实页号（page）的换算。
 *
 * 槽位编号（纵向 ttb 与横向 ltr / rtl 通用）：
 * ```
 *   slot 0        哨兵 A（物理首端）
 *   slot 1..n     真实页面
 *   slot n+1      哨兵 B（物理末端）
 * ```
 * - `ltr` / `ttb`：slot i 放第 i-1 页（页序与槽序同向）
 * - `rtl`       ：slot i 放第 n-i 页（第 1 页落在最右）
 */
export function pageOfSlot(slot: number, pageCount: number, dir: ComicDirection): number {
  if (pageCount <= 0) return 0
  const clamped = Math.min(Math.max(Math.trunc(slot), 1), pageCount)
  return dir === 'rtl' ? pageCount - clamped : clamped - 1
}

/** `pageOfSlot` 的逆运算。 */
export function slotOfPage(page: number, pageCount: number, dir: ComicDirection): number {
  if (pageCount <= 0) return 1
  const clamped = Math.min(Math.max(Math.trunc(page), 0), pageCount - 1)
  return dir === 'rtl' ? pageCount - clamped : clamped + 1
}

/**
 * 两端哨兵分别承担什么语义。
 *
 * 哨兵不是页面，是「越界提示带」：进入它就意味着用户翻过了书的边界。
 * - `ltr` / `ttb`：物理首端 = 开头（往回翻 = 上一本），物理末端 = 末尾（继续 = 下一本）
 * - `rtl`       ：物理首端 = 末尾，物理末端 = 开头（页序反了，边界也跟着反）
 */
export function sentinelSlots(
  pageCount: number,
  dir: ComicDirection
): { start: number; end: number } {
  return dir === 'rtl'
    ? { start: pageCount + 1, end: 0 }
    : { start: 0, end: pageCount + 1 }
}

/**
 * 边缘判定用的滚动度量。
 *
 * 只用「滚动位置 / 视口尺寸 / 内容总尺寸」三个数 —— **不看哨兵元素的
 * getBoundingClientRect**。哨兵是虚拟项，滚远会被卸载，元素引用随时为
 * null，用元素判定就会出现「哨兵不在 DOM 里 ⇒ 到底了」的误判。
 */
export interface EdgeMetrics {
  /** 滚动位置：纵向是 scrollTop，横向是 scrollLeft */
  scroll: number
  /** 视口尺寸：纵向是 clientHeight，横向是 clientWidth */
  viewport: number
  /** 内容总尺寸：纵向是 scrollHeight，横向是 scrollWidth */
  content: number
}

export interface EdgeState {
  /** 开头哨兵（第 0 页那一侧）已进入视口 */
  atStart: boolean
  /** 末尾哨兵（第 n-1 页那一侧）已进入视口 */
  atEnd: boolean
}

/**
 * 由滚动度量推出两端的到达状态。
 *
 * `sentinelPx` 是哨兵带的厚度：内容总尺寸里两端各占这么宽，
 * 所以「哨兵进入视口」等价于
 *   物理首端：`scroll < sentinelPx`
 *   物理末端：`scroll + viewport > content - sentinelPx`
 *
 * rtl 下页序反转，两端的语义也跟着对调。
 */
export function edgeState(
  metrics: EdgeMetrics,
  dir: ComicDirection,
  sentinelPx: number
): EdgeState {
  const atLowEnd = metrics.scroll < sentinelPx
  const atHighEnd = metrics.scroll + metrics.viewport > metrics.content - sentinelPx
  if (dir === 'rtl') {
    return { atStart: atHighEnd, atEnd: atLowEnd }
  }
  return { atStart: atLowEnd, atEnd: atHighEnd }
}

/**
 * 翻页越界判定：当前页已经在书的两端时，再翻一次应该触发什么。
 *
 * 翻页器（左右模式）里，越过末页不是「滚进哨兵带」，而是**再翻一次** ——
 * 所以要单独判一下：已经在最后一页还按「下一页」，就是「翻过末页」。
 */
export function flipBeyond(
  page: number,
  pageCount: number,
  step: 1 | -1
): 'next-book' | 'prev-book' | null {
  if (pageCount <= 0) return null
  if (step > 0) return page >= pageCount - 1 ? 'next-book' : null
  return page <= 0 ? 'prev-book' : null
}

/* ───────────────────────── 手势：点击分区 / 跟手拖拽 ───────────────────────── */

/** 点击分区：左右各占 `TAP_EDGE_RATIO`，中间剩下的归「切换工具条」。 */
export const TAP_EDGE_RATIO = 0.3

export type TapZoneAction = 'prev' | 'toggle' | 'next'

/**
 * 点击落点 → 动作。
 *
 * @param ratio    落点在视口内的横向比例（0 = 左缘，1 = 右缘）
 * @param rightStep `directionSemantics().rightStep`：物理右侧对应的页号增量
 *
 * 为什么要 30 / 40 / 30 而不是三等分：中间那条是「叫出工具条」，误触的代价是
 * 多点一下；两侧误触的代价是翻页、丢位置。把中间放宽到 40%，两侧自然收窄。
 */
export function tapZoneAction(ratio: number, rightStep: 1 | -1): TapZoneAction {
  const forward = rightStep > 0 ? 'next' : 'prev'
  const backward = rightStep > 0 ? 'prev' : 'next'
  if (ratio < TAP_EDGE_RATIO) return backward
  if (ratio > 1 - TAP_EDGE_RATIO) return forward
  return 'toggle'
}

/** 拖拽「算翻页」的位移门槛（占视口宽的比例）：拖过这么多就翻，没到就弹回。 */
export const DRAG_COMMIT_RATIO = 0.3
/** 快速甩动也算翻页（px / ms），配合最小位移 `DRAG_FLICK_MIN_PX` 一起判。 */
export const DRAG_FLICK_VELOCITY = 0.45
export const DRAG_FLICK_MIN_PX = 24
/** 位移超过这个值才算「拖」而不是「点」：小于它的抖动仍然按点击处理。 */
export const DRAG_SLOP_PX = 4
/** 甩动速度按这么长的时间窗口取平均（ms）：只看相邻两帧会被采样抖动放大。 */
export const DRAG_VELOCITY_WINDOW_MS = 100

/**
 * 由最近一串横向采样算松手前的速度（px / ms，向右为正）。
 *
 * 为什么不按相邻两帧算：指针事件的到达时间并不均匀，两帧挤进同一毫秒（触控采样合并、
 * 机器卡顿后补发）时 dt 趋近 0，速度瞬间虚高到每毫秒好几像素，一次 40px 的轻拖就被
 * 判成「甩动」而翻页。所以按窗口取平均：取窗口内起点到最新一帧的位移 / 时间。
 *
 * 起点怎么取（两条都有实测依据）：
 *   1. 窗口内最早的一帧 —— 但要把窗口开头「停着不动」的那一段跳过去，只留它最后一帧。
 *      「按住 300ms 再甩 20px」如果不跳过静止段，20px 会被摊成 0.2 px/ms，明明是甩动却
 *      判成没甩；跳过后是 1.0 px/ms。
 *   2. 一次甩动短于窗口、移动帧又被合并成了一帧（两步 8ms 的移动进同一个 rAF）时，
 *      窗口里只剩「按下那一帧 + 终点」，起点自然就是按下那一帧 —— 这正是要的：
 *      按下 → 松手的净位移 / 净时间。
 *
 * @param samples 按时间升序的 `[timeStamp, clientX]`；至少一帧，空数组按 0 处理
 */
export function flickVelocity(samples: readonly (readonly [number, number])[]): number {
  const now = samples[samples.length - 1]
  if (now === undefined) return 0
  // 从最新一帧往回走，停在窗口内最早的那一帧
  let first = samples.length - 1
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const sample = samples[index]
    if (sample === undefined) continue
    if (now[0] - sample[0] > DRAG_VELOCITY_WINDOW_MS) break
    first = index
  }
  const start = samples[first]
  if (start === undefined) return 0
  // 跳过窗口开头的静止段：停在「和窗口第一帧同位置」的最后一帧上
  let base = first
  for (let index = first + 1; index < samples.length; index += 1) {
    const sample = samples[index]
    if (sample === undefined) continue
    if (sample[1] !== start[1]) break
    base = index
  }
  const baseSample = samples[base]
  if (baseSample === undefined) return 0
  const dt = now[0] - baseSample[0]
  if (dt <= 0) return 0
  return (now[1] - baseSample[1]) / dt
}

/**
 * 跟手拖拽松手后的页号增量。
 *
 * @param dx         手指沿屏幕横向的净位移（向右为正）
 * @param viewport   视口宽（px）
 * @param velocity   松手前的横向速度（px / ms，向右为正）
 * @param rightStep  物理右侧对应的页号增量（见 `tapZoneAction`）
 * @returns `1` 下一页 / `-1` 上一页 / `0` 弹回原页
 *
 * 手指向左拖（dx < 0）是在「露出右边的内容」，所以物理方向是向右；
 * 而「物理向右 = 页号 +1」只在 ltr 成立，rtl 由 `rightStep` 反过来。
 * 位移没到门槛、也不是甩动 ⇒ `0`：弹回原页，不该把一次轻轻一碰当成翻页。
 */
export function dragTurnStep(
  dx: number,
  viewport: number,
  velocity: number,
  rightStep: 1 | -1
): 1 | -1 | 0 {
  const distance = Math.abs(dx)
  const committed =
    distance >= Math.max(DRAG_SLOP_PX, viewport * DRAG_COMMIT_RATIO) ||
    (distance >= DRAG_FLICK_MIN_PX && Math.abs(velocity) >= DRAG_FLICK_VELOCITY)
  if (!committed) return 0
  const toPhysicalRight = dx !== 0 ? -Math.sign(dx) : velocity !== 0 ? -Math.sign(velocity) : 0
  if (toPhysicalRight === 0) return 0
  return rightStep > 0 === toPhysicalRight > 0 ? 1 : -1
}

/** 边缘判定：「离开过这一侧」至少要在稳定位置上停留这么久才算数（ms）。 */
export const EDGE_SETTLE_MS = 320
/** 用户主动操作（滚轮 / 指针 / 跳页）之后这么久内的移动都算「用户到过外面」。 */
export const EDGE_INTENT_WINDOW_MS = 1000

/**
 * 「视口此刻不在边缘」要不要算成「用户到过这一侧的外面」（即 `armed`）。
 *
 * 为什么不能一看到「不在边缘」就置 armed —— 首次定位本身就会经过「不在边缘」：
 * 虚拟列表先按估算行高落到目标页，图片逐张解码、行高换成真实值，位置被一步步
 * 顶到位（实测每 250ms 一步，持续 0.6 ~ 2.4s）。这期间每一次都「不在末尾」，
 * armed 被置上；等真正落位到末页，800ms 停留计时立刻起算，一本「打开在末页」的
 * 书就被判成读完，自动跳进下一本 —— 而且下一本若也停在末页，会一路连锁跳下去。
 *
 * 所以只有两种情况算数：
 *   1. 位置已经**静置** ≥ `EDGE_SETTLE_MS`（落地过程结束了）；
 *   2. 最近 `EDGE_INTENT_WINDOW_MS` 内有用户主动操作（滚轮 / 指针 / 跳页），
 *      哪怕还在动也算 —— 用户自己滚离边缘不该被「还没静置」吞掉。
 *
 * @param atEdge       此刻是否就在这一侧边缘上（在边缘上永远不算离开）
 * @param now          `performance.now()`
 * @param lastMoveAt   最近一次滚动位置变化的时间；首次定位时由调用方设为定位时刻
 * @param lastIntentAt 最近一次用户主动操作的时间；没有过传 `null`
 */
export function edgeAwayCounts(atEdge: boolean, now: number, lastMoveAt: number, lastIntentAt: number | null): boolean {
  if (atEdge) return false
  if (lastIntentAt !== null && now - lastIntentAt <= EDGE_INTENT_WINDOW_MS) return true
  return now - lastMoveAt >= EDGE_SETTLE_MS
}

/** 窄窗口下双页展开的最低视口宽（px）：不到这个宽度一律按单页。 */
export const DOUBLE_PAGE_MIN_WIDTH = 768

/** 当前视口宽是否够宽、可以把双页展开。 */
export function doublePageFits(viewport: number): boolean {
  return viewport >= DOUBLE_PAGE_MIN_WIDTH
}

/* ───────────────────────── 横向翻页器的槽位几何 ───────────────────────── */

/**
 * 横向翻页器的槽位布局。
 *
 * 槽位编号与纵向滚动阅读器**完全一致**（0 = 物理首端哨兵，1..n = 页，
 * n+1 = 物理末端哨兵），只有摆放方向随 `direction` 变化。
 * 两端各有一条 `sentinelPx` 宽的越界提示带。
 */
export interface ComicLayout {
  /** 槽位宽度 = 视口宽度（一屏一页） */
  slotWidth: number
  /** 哨兵带厚度 */
  sentinelPx: number
  /** 总页数 */
  pageCount: number
}

/** 槽位在滚动轴上的起始偏移。 */
export function slotStart(slot: number, layout: ComicLayout): number {
  const { slotWidth, sentinelPx, pageCount } = layout
  if (slot <= 0) return 0
  if (slot > pageCount) return sentinelPx + pageCount * slotWidth
  return sentinelPx + (slot - 1) * slotWidth
}

/** 内容总长度（滚动轴上的 scrollWidth）。 */
export function slotExtent(layout: ComicLayout): number {
  return layout.sentinelPx * 2 + layout.pageCount * layout.slotWidth
}

/** 某个偏移落在哪个槽位上。 */
export function slotAtOffset(offset: number, layout: ComicLayout): number {
  const { slotWidth, sentinelPx, pageCount } = layout
  if (offset < sentinelPx) return 0
  const past = offset - sentinelPx
  if (past >= pageCount * slotWidth) return pageCount + 1
  return Math.floor(past / slotWidth) + 1
}

/**
 * 与视口相交的槽位区间（含左右各一格的预渲染余量）。
 *
 * 返回的是**闭区间** `[first, last]`。
 */
export function visibleSlots(
  scroll: number,
  viewport: number,
  layout: ComicLayout
): { first: number; last: number } {
  const lastSlot = layout.pageCount + 1
  const start = Math.max(scroll, 0)
  const first = Math.max(0, slotAtOffset(start, layout) - 1)
  const end = Math.min(
    lastSlot,
    slotAtOffset(start + Math.max(viewport, 1) - 1, layout) + 1
  )
  return { first, last: Math.max(first, end) }
}

/* ─────────────────── 横向翻页器的「落位」与落位校验（REQ-06.7） ─────────────────── */

/**
 * 由滚动位置反算页号：看**视口中点**落在哪个槽位。
 *
 * 为什么用中点而不是 `scrollLeft` 本身：槽宽 = 视口宽时两者等价，但宽度还在
 * 测量中时两者会差几十像素，而 `scrollLeft` 恰好紧贴槽位边界 —— 差 1px 就跨槽。
 * 中点永远落在槽位内部，稳。
 *
 * 横向翻页器「滚动到哪就读哪」就是这一条，切方向后「页号不丢」也由它回头验。
 */
export function pageAtScroll(
  scroll: number,
  viewport: number,
  layout: ComicLayout,
  dir: ComicDirection
): number {
  const { pageCount } = layout
  if (pageCount <= 0) return 0
  const slot = slotAtOffset(scroll + Math.max(viewport, 1) / 2, layout)
  return Math.min(Math.max(0, pageOfSlot(slot, pageCount, dir)), pageCount - 1)
}

/** 「目标页该落在哪」—— 要写进 `scrollLeft` 的位置，以及必须先铺出来的可见槽位。 */
export interface PagerAnchor {
  /** 目标页所在的槽位 */
  slot: number
  /** 该槽位的起始偏移（`scrollLeft` 的目标值） */
  left: number
  /**
   * 落位前必须先渲染的槽位区间（闭区间）。
   *
   * 目标槽位不在已渲染窗口里时内容宽度不够，写入会被浏览器夹短。
   */
  window: { first: number; last: number }
}

/**
 * 目标页的落位锚点（REQ-06.7「切方向不丢页码」）。
 *
 * ★ 为什么「窗口」和「位置」必须一起给出来：
 * 横向容器首次挂载时只渲染了首端哨兵，内容宽度还没长出来。此时写
 * `scrollLeft = left` 会被浏览器**夹短**到「内容宽 - 视口宽」，落点就跑到
 * 别的槽位上；再按实际位置反算页号，页号就被改写小一页（切方向丢页的成因）。
 * 所以调用方必须「先按 `window` 铺开渲染窗口，再写 `left`」。
 *
 * rtl 的页序在数据层反转（`slotOfPage` 已处理），这里不再翻一次。
 */
export function pagerAnchor(
  page: number,
  viewport: number,
  layout: ComicLayout,
  dir: ComicDirection
): PagerAnchor {
  const slot = slotOfPage(page, layout.pageCount, dir)
  const left = slotStart(slot, layout)
  return { slot, left, window: visibleSlots(left, Math.max(viewport, 1), layout) }
}

/** 落位校验的默认容差（px）：吸收亚像素与舍入抖动。 */
export const LAND_TOLERANCE_PX = 2

/**
 * 落位校验：`scroll` 是否已经停在**目标槽位**上。
 *
 * 两个判据任一成立即算落位：
 *  1. 位置与目标一致（正常情况，容差 2px）；
 *  2. 视口中点反算出的槽位就是目标槽位（位置够不到、但视野确实对着目标页）。
 *
 * 为什么要有第 2 条：`slotWidth` 与真实视口宽不完全相等时（宽度还在测量中），
 * `slotStart` 可能略微超出可达范围，此时硬要求「精确相等」会永远验不过 ——
 * 阅读器会一直卡在「未就绪」。而视野其实已经对着目标页了。
 */
export function landedOnSlot(
  scroll: number,
  viewport: number,
  slot: number,
  layout: ComicLayout,
  tolerance: number = LAND_TOLERANCE_PX
): boolean {
  if (Math.abs(scroll - slotStart(slot, layout)) <= tolerance) return true
  return slotAtOffset(scroll + Math.max(viewport, 1) / 2, layout) === slot
}
