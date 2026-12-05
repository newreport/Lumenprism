/**
 * 书架布局参数（REQ-17.2）—— **纯计算层**，零 DOM / 零 Node / 零 Electron。
 *
 * 为什么单独抽到这里：
 *  1. **区间常量只能定义一次**。UI（滑杆的 min/max/step）与存盘
 *     （`settings.json` 的 `shelfCardScale`）必须用同一份来源 ——
 *     否则会出现「界面能拖到 250%，但存盘时被夹到 200%」这种死区，
 *     用户看到的和实际生效的不是一回事。
 *  2. 「百分比 → 像素」的换算散在两个组件里（书架网格 + 目录卡网格），
 *     改一边忘了另一边，两层卡片就会差一档 —— 而界面不会报错，只是"看着别扭"。
 *  3. 纯函数可以在 node 里直接断言（`tools/verify-shelf-scale.ts`），
 *     不需要起 Electron，也不需要 jsdom。
 *
 * ⚠️ 这里的百分比是**相对基准宽度**的缩放，不是像素值：
 * 基准卡宽（书架 158/116、目录卡 158/136）由各组件按「宽屏 / 窄屏」选，
 * 本模块只负责把百分比换算成最终像素。
 */

/** 滑轮下限（百分比）。 */
export const SHELF_SCALE_MIN = 50
/** 滑轮上限（百分比）。 */
export const SHELF_SCALE_MAX = 200
/** 滑轮步长（百分点）。键盘 ←/→、以及工具栏上的 −/+ 按钮都走这个步长。 */
export const SHELF_SCALE_STEP = 10
/** 滑轮默认值（百分比）。100 = 保持现有观感。 */
export const SHELF_SCALE_DEFAULT = 100

/** 书架书卡基准宽度（px，宽屏）。 */
export const SHELF_CARD_BASE_PX = 158
/** 书架书卡基准宽度（px，窄屏）。 */
export const SHELF_CARD_NARROW_BASE_PX = 116
/** 目录卡基准宽度（px，宽屏）。 */
export const SHELF_CARD_FOLDER_BASE_PX = 158
/** 目录卡基准宽度（px，窄屏）。 */
export const SHELF_CARD_FOLDER_NARROW_BASE_PX = 136

/** 书架网格基准间距（px，宽屏 / 窄屏）。 */
export const SHELF_CARD_GAP_PX = 20
export const SHELF_CARD_NARROW_GAP_PX = 12
/** 目录卡网格基准间距（px，宽屏 / 窄屏）。 */
export const SHELF_CARD_FOLDER_GAP_PX = 16
export const SHELF_CARD_FOLDER_NARROW_GAP_PX = 10

/**
 * 极小卡宽降级阈值（px，REQ-17.2.8）。
 *
 * ★ 先把话说清楚：**在现行的可调区间 [50, 200] 里，这条降级永远不会触发。**
 *
 * 最小卡宽 = `SHELF_SCALE_MIN` × 最小基准（窄屏书卡 116px）= **58px**，
 * 而阈值是 56px ⇒ `isDegradedCardWidth()` 恒为 false，
 * `BookCard` 上的 `data-lp-bookcard-degraded` 也就恒为 false。
 *
 * 这是**刻意的**，不是漏了：58px 的卡片还认得出封面，此时把封面换成
 * 「纯色块 + 书名首字」是净损失（用户拖到最小就是想一屏看更多封面）。
 * 它是一道**给将来留的护栏** —— 若把下限降到 40%（= 46px），
 * 这条路径立刻变活，那时再补 GUI 断言（窄屏 + 最小倍率 ⇒ 至少一张卡降级）。
 *
 * 口径由 `tools/verify-shelf-scale.ts` 的 D 组钉住：
 * 阈值边界用**合成宽度**验（55 降级 / 56 不降级），
 * 「区间内不触发」用 D-5 显式断言 —— 谁想让降级生效，得先改那条断言，
 * 也就绕不过「这是产品决策」这句话。
 */
export const SHELF_CARD_DEGRADE_WIDTH = 56

/**
 * 与 {@link SHELF_CARD_DEGRADE_WIDTH} 同值的别名（正向表述）。
 *
 * 同一个阈值有两种说法：「降级阈值」与「可读下限」。留两个名字是刻意的 ——
 * 调用方按语义选，读代码的人不用先想「可读」的反面是不是「降级」。
 */
export const SHELF_CARD_MIN_READABLE_PX = SHELF_CARD_DEGRADE_WIDTH

/** 基准种类：书架书卡 / 目录卡（两者的基准宽度不同，不能合并成一个常量）。 */
export type ShelfCardBase = 'book' | 'folder'

/**
 * 夹紧 + 对齐到步进。
 *
 * 语义与 `settingsStore.clampNumber` 一致：**越界夹到边界**，不是退回默认值。
 * （枚举才用 `oneOf` 退回默认 —— 数值不是枚举，越界只说明用户想更大/更小。）
 *
 * 步进对齐取**向下取整**：宁可略小于用户意图，也不要超出。
 *
 * @param value 原始值（可能是任何东西；非有限数退默认）
 * @returns 落在 [50, 200] 且是 {@link SHELF_SCALE_STEP}（10）的整数倍的整数
 */
export function clampShelfScale(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return SHELF_SCALE_DEFAULT
  const clamped = Math.min(SHELF_SCALE_MAX, Math.max(SHELF_SCALE_MIN, value))
  const steps = Math.floor((clamped - SHELF_SCALE_MIN) / SHELF_SCALE_STEP)
  const stepped = SHELF_SCALE_MIN + steps * SHELF_SCALE_STEP
  return Math.min(SHELF_SCALE_MAX, Math.max(SHELF_SCALE_MIN, stepped))
}

/**
 * 按步长档位加减（工具栏 −/+ 按钮用，REQ-24）。
 *
 * 为什么单独抽出来而不是在组件里写 `value ± 10`：
 *  ① 步长只能有一份来源。按钮写死 10、滑杆读 `SHELF_SCALE_STEP`，
 *     哪天步长改成 5 就会出现「按一下按钮跳 10%，拖一格只跳 5%」；
 *  ② 边界处理必须和夹紧同一套：`199 + 10 = 209` 要夹到 200，
 *     而不是停在 209 或退默认值；
 *  ③ 按钮的 `disabled` 判定（{@link canBumpShelfScale}）必须与「按了会变」严格一致 ——
 *     否则会出现「按钮是亮的但按了没反应」或「还能再大却被禁用」。
 *
 * `steps` 是**档位数**不是百分点：`+1` = 加一个 `SHELF_SCALE_STEP`。
 *
 * @param value 当前百分比（任何东西，越界/非数会被夹到合法档位）
 * @param steps 档位增量（负数 = 减小；非整数按截断处理）
 * @returns 新百分比（一定落在 [50, 200] 且对齐到步长）
 */
export function bumpShelfScale(value: unknown, steps: number): number {
  const base = clampShelfScale(value)
  if (typeof steps !== 'number' || !Number.isFinite(steps)) return base
  return clampShelfScale(base + Math.trunc(steps) * SHELF_SCALE_STEP)
}

/**
 * 按这个方向再走一档会不会真的变化（决定按钮是否 `disabled`）。
 *
 * 必须用「算一遍再比」而不是「和 MIN/MAX 比大小」：
 * 当前值可能不在合法档位上（历史数据 / 手改 settings.json），
 * 此时 `value < MAX` 成立但 `bump` 的结果可能仍等于原夹紧值。
 */
export function canBumpShelfScale(value: unknown, steps: number): boolean {
  const base = clampShelfScale(value)
  return bumpShelfScale(base, steps) !== base
}

/**
 * 缩放后的卡片宽度（px）。
 *
 * @param scalePercent 缩放百分比（50–200；越界会被夹紧）
 * @param narrow       是否窄屏
 * @param base         基准种类（书架书卡 / 目录卡）
 * @returns 最终宽度（四舍五入到整数像素）
 */
export function shelfCardWidthPx(
  scalePercent: number,
  narrow: boolean,
  base: ShelfCardBase = 'book'
): number {
  const baseWidth =
    base === 'folder'
      ? narrow
        ? SHELF_CARD_FOLDER_NARROW_BASE_PX
        : SHELF_CARD_FOLDER_BASE_PX
      : narrow
        ? SHELF_CARD_NARROW_BASE_PX
        : SHELF_CARD_BASE_PX
  const scale = clampShelfScale(scalePercent)
  return Math.round((baseWidth * scale) / 100)
}

/**
 * 缩放后的网格间距（px）。
 *
 * 间距跟着卡片一起缩放：卡片放大一倍而间距不动，卡片之间会挤成一坨。
 *
 * @param scalePercent 缩放百分比（50–200）
 * @param narrow       是否窄屏
 * @param base         基准种类（书架书卡 / 目录卡）
 * @returns 最终间距（四舍五入到整数像素）
 */
export function shelfGridGapPx(
  scalePercent: number,
  narrow: boolean,
  base: ShelfCardBase = 'book'
): number {
  const baseGap =
    base === 'folder'
      ? narrow
        ? SHELF_CARD_FOLDER_NARROW_GAP_PX
        : SHELF_CARD_FOLDER_GAP_PX
      : narrow
        ? SHELF_CARD_NARROW_GAP_PX
        : SHELF_CARD_GAP_PX
  const scale = clampShelfScale(scalePercent)
  return Math.round((baseGap * scale) / 100)
}

/**
 * 卡宽是否**退化**到不可读（REQ-17.2.8）。
 *
 * 退化 = 书卡降级为「纯色块 + 书名首字」：不渲染封面图、不显示完整书名。
 *
 * @param widthPx 换算后的卡宽（px）
 */
export function isDegradedCardWidth(widthPx: number): boolean {
  return !Number.isFinite(widthPx) || widthPx < SHELF_CARD_DEGRADE_WIDTH
}

/**
 * 卡宽是否还在「可读」区间内（{@link isDegradedCardWidth} 的反面）。
 *
 * @param widthPx 换算后的卡宽（px）
 */
export function isReadableCardWidth(widthPx: number): boolean {
  return Number.isFinite(widthPx) && widthPx >= SHELF_CARD_MIN_READABLE_PX
}

/**
 * 网格容器样式（**普通对象**，不是 React.CSSProperties —— core 不依赖 React）。
 *
 * 算式只有这一份：书架网格与目录卡网格的差别只有「基准宽度 / 基准间距」，
 * 由 `base` 参数区分。
 *
 * @param scalePercent 缩放百分比（50–200）
 * @param narrow       是否窄屏
 * @param base         基准种类（书架书卡 / 目录卡）
 * @returns 可直接展开给 `style` 的普通对象
 */
export function shelfGridStyle(
  scalePercent: number,
  narrow: boolean,
  base: ShelfCardBase = 'book'
): { gridTemplateColumns: string; gap: string } {
  const width = shelfCardWidthPx(scalePercent, narrow, base)
  const gap = shelfGridGapPx(scalePercent, narrow, base)
  return {
    gridTemplateColumns: `repeat(auto-fill, minmax(${String(width)}px, 1fr))`,
    gap: `${String(gap)}px`
  }
}

/**
 * 虚拟网格一行能摆几本（按**滚动容器可用宽度**算，不按网格自身宽度）。
 *
 * 大库（>300 本）走 `ShelfVirtualGrid`：外层在父级网格里跨满整行，
 * 但自身宽度会被 padding / 滚动条吃掉一截。列数若按自身宽度算，
 * 1200px 窗口里可能只剩 1 列 —— 正是「平铺一行只有一本书」的成因。
 * 这里把「可用宽度 → 列数」收成唯一算式，组件与断言同源。
 */
export function shelfColumnCount(
  availableWidthPx: number,
  cardBoxWidthPx: number,
  columnGapPx = 20
): number {
  if (!Number.isFinite(availableWidthPx) || !Number.isFinite(cardBoxWidthPx)) return 1
  if (availableWidthPx <= 0 || cardBoxWidthPx <= 0) return 1
  const gap = Number.isFinite(columnGapPx) && columnGapPx >= 0 ? columnGapPx : 0
  return Math.max(1, Math.floor((availableWidthPx + gap) / (cardBoxWidthPx + gap)))
}

