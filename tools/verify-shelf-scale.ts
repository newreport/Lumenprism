/**
 * 书架缩放纯函数验收（`packages/core/src/util/shelfLayout.ts`，REQ-17.2）。
 *
 * 独立于 Electron：纯函数，直接 node 跑。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 为什么这个文件必须存在（模块头早就写了它，但一直没被造出来）：
 *
 * 「百分比 → 像素」是**唯一一处**把用户拖动的滑杆换算成真实布局的地方，
 * 而它同时被三个地方消费：书架网格、目录卡网格、滑杆自己的 min/max/step。
 * 三者只要有一处换了算式，界面**不会报错**，只会「看着别扭」：
 *   · 滑杆能拖到 250%，存盘时被夹到 200%  ⇒ 拖到头没反应（死区）
 *   · 书架按 158 算、目录卡按 116 算        ⇒ 两层卡片差一档
 *   · 卡宽缩了、间距没缩                    ⇒ 卡片挤成一坨
 * 所以断言分四组：
 *   A 夹紧与步进   —— 越界夹边界（不是退默认）、向下取整到 5 的倍数
 *   B 基准像素     —— 100% 时必须与改动前的观感**逐像素相等**
 *   C 不变量       —— 单调、窄≤宽、间距与宽同比例、网格样式与像素同源
 *   D 降级阈值     —— 用**合成宽度**验，不靠真实区间（见文件末尾说明）
 *
 * C 组是本文件的价值所在：A/B 全绿但「间距没跟着缩放」这类问题，
 * 单点断言根本发现不了。
 */

import {
  bumpShelfScale,
  canBumpShelfScale,
  clampShelfScale,
  isDegradedCardWidth,
  isReadableCardWidth,
  shelfCardWidthPx,
  shelfColumnCount,
  shelfGridGapPx,
  shelfGridStyle,
  SHELF_CARD_BASE_PX,
  SHELF_CARD_DEGRADE_WIDTH,
  SHELF_CARD_FOLDER_BASE_PX,
  SHELF_CARD_FOLDER_GAP_PX,
  SHELF_CARD_FOLDER_NARROW_BASE_PX,
  SHELF_CARD_FOLDER_NARROW_GAP_PX,
  SHELF_CARD_GAP_PX,
  SHELF_CARD_NARROW_BASE_PX,
  SHELF_CARD_NARROW_GAP_PX,
  SHELF_SCALE_DEFAULT,
  SHELF_SCALE_MAX,
  SHELF_SCALE_MIN,
  SHELF_SCALE_STEP,
  type ShelfCardBase
} from '@reader/core'

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  }
}

function section(title: string): void {
  console.log(`\n── ${title} ──`)
}

const BASES: ShelfCardBase[] = ['book', 'folder']

/* ═══════════════════════ A · 夹紧与步进 ═══════════════════════ */

section('A · 夹紧与步进（clampShelfScale）')

check(
  'A-1 非数字 / NaN / Infinity 一律退回默认值（不是夹到边界）',
  clampShelfScale('120') === SHELF_SCALE_DEFAULT &&
    clampShelfScale(null) === SHELF_SCALE_DEFAULT &&
    clampShelfScale(undefined) === SHELF_SCALE_DEFAULT &&
    clampShelfScale(Number.NaN) === SHELF_SCALE_DEFAULT &&
    clampShelfScale(Number.POSITIVE_INFINITY) === SHELF_SCALE_DEFAULT,
  `默认=${SHELF_SCALE_DEFAULT}`
)

check(
  'A-2 越界夹到边界（不是退默认）—— 用户想更大/更小，不该被打回 100',
  clampShelfScale(-999) === SHELF_SCALE_MIN &&
    clampShelfScale(0) === SHELF_SCALE_MIN &&
    clampShelfScale(999) === SHELF_SCALE_MAX,
  `${clampShelfScale(-999)} / ${clampShelfScale(0)} / ${clampShelfScale(999)}`
)

check(
  'A-3 步进**向下取整**：宁可略小于用户意图，也不超出',
  clampShelfScale(77) === 70 &&
    clampShelfScale(79) === 70 &&
    clampShelfScale(80) === 80 &&
    clampShelfScale(99) === 90 &&
    clampShelfScale(199) === 190 &&
    clampShelfScale(200) === 200,
  `77→${clampShelfScale(77)} 80→${clampShelfScale(80)} 99→${clampShelfScale(99)} 199→${clampShelfScale(199)}`
)

{
  // 全区间扫描：结果必须落在 [MIN, MAX] 且是 STEP 的整数倍（相对 MIN）
  let bad: string[] = []
  for (let raw = -50; raw <= 300; raw += 1) {
    const value = clampShelfScale(raw)
    const inRange = value >= SHELF_SCALE_MIN && value <= SHELF_SCALE_MAX
    const onStep = (value - SHELF_SCALE_MIN) % SHELF_SCALE_STEP === 0
    if (!inRange || !onStep) bad.push(`${raw}→${value}`)
  }
  check(
    `A-4 全区间扫描（-50..300）：结果恒在 [${String(SHELF_SCALE_MIN)},${String(SHELF_SCALE_MAX)}] 且对齐到步长 ${String(SHELF_SCALE_STEP)}`,
    bad.length === 0,
    bad.length === 0 ? '351 个输入全部合规' : bad.slice(0, 6).join(', ')
  )
}

/* ═══════════════════ A2 · −/+ 按钮的档位运算（REQ-24）═══════════════════ */

section('A2 · −/+ 按钮（bumpShelfScale / canBumpShelfScale）')

check(
  `A2-1 点一次 + 走一个步长（${String(SHELF_SCALE_STEP)} 个百分点），不是 1 个百分点`,
  bumpShelfScale(100, 1) === 100 + SHELF_SCALE_STEP &&
    bumpShelfScale(100 + SHELF_SCALE_STEP, -1) === 100,
  `100+1档=${String(bumpShelfScale(100, 1))} 减回来=${String(bumpShelfScale(100 + SHELF_SCALE_STEP, -1))}`
)

check(
  'A2-2 到上限继续 + 不变、到下限继续 − 不变（夹紧，不是回默认）',
  bumpShelfScale(SHELF_SCALE_MAX, 1) === SHELF_SCALE_MAX &&
    bumpShelfScale(SHELF_SCALE_MIN, -1) === SHELF_SCALE_MIN &&
    bumpShelfScale(SHELF_SCALE_MAX, 99) === SHELF_SCALE_MAX,
  `${String(bumpShelfScale(SHELF_SCALE_MAX, 1))} / ${String(bumpShelfScale(SHELF_SCALE_MIN, -1))}`
)

{
  /*
   * A2-3 ★ disabled 判定必须与「按了会不会变」**严格一致**。
   *
   * 这是最容易写歪的一条：直觉写法是 `value > MIN`（说明还能减），
   * 但当前值可能不在档位上（历史数据 / 手改 settings.json）。
   * 逐档扫一遍，要求 canBump 与「bump 结果 ≠ 原值」全等。
   */
  let bad: string[] = []
  for (let scale = SHELF_SCALE_MIN - 10; scale <= SHELF_SCALE_MAX + 10; scale += 1) {
    for (const step of [-1, 1]) {
      const changed = bumpShelfScale(scale, step) !== clampShelfScale(scale)
      if (canBumpShelfScale(scale, step) !== changed) {
        bad.push(`${String(scale)}/${String(step)}`)
      }
    }
  }
  check(
    'A2-3 canBumpShelfScale 与「按了真的会变」逐档全等（不会出现亮着没反应 / 该亮却灰）',
    bad.length === 0,
    bad.length === 0 ? '122 个输入 × 两个方向全等' : bad.slice(0, 5).join(', ')
  )
}

check(
  'A2-4 非数字 guard（NaN / undefined / 字符串）不炸：先退回默认档位，再走这一档',
  bumpShelfScale(Number.NaN, 1) === SHELF_SCALE_DEFAULT + SHELF_SCALE_STEP &&
    bumpShelfScale(undefined, -1) === SHELF_SCALE_DEFAULT - SHELF_SCALE_STEP &&
    bumpShelfScale('120', 1) === SHELF_SCALE_DEFAULT + SHELF_SCALE_STEP &&
    canBumpShelfScale(Number.NaN, 1) === canBumpShelfScale(SHELF_SCALE_DEFAULT, 1),
  `NaN+1档=${String(bumpShelfScale(Number.NaN, 1))}（= 默认 ${String(SHELF_SCALE_DEFAULT)} 再走一档）`
)

/* ═══════════════════════ B · 基准像素 ═══════════════════════ */

section('B · 基准像素（100% 必须与改动前的观感逐像素相等）')

check(
  'B-1 100% 下四种基准宽度与常量一致（116/158/136/158）',
  shelfCardWidthPx(100, true, 'book') === SHELF_CARD_NARROW_BASE_PX &&
    shelfCardWidthPx(100, false, 'book') === SHELF_CARD_BASE_PX &&
    shelfCardWidthPx(100, true, 'folder') === SHELF_CARD_FOLDER_NARROW_BASE_PX &&
    shelfCardWidthPx(100, false, 'folder') === SHELF_CARD_FOLDER_BASE_PX,
  `窄书卡=${shelfCardWidthPx(100, true, 'book')} 宽书卡=${shelfCardWidthPx(100, false, 'book')} ` +
    `窄目录=${shelfCardWidthPx(100, true, 'folder')} 宽目录=${shelfCardWidthPx(100, false, 'folder')}`
)

check(
  'B-2 100% 下四种基准间距与常量一致（12/20/10/16）',
  shelfGridGapPx(100, true, 'book') === SHELF_CARD_NARROW_GAP_PX &&
    shelfGridGapPx(100, false, 'book') === SHELF_CARD_GAP_PX &&
    shelfGridGapPx(100, true, 'folder') === SHELF_CARD_FOLDER_NARROW_GAP_PX &&
    shelfGridGapPx(100, false, 'folder') === SHELF_CARD_FOLDER_GAP_PX,
  `窄书=${shelfGridGapPx(100, true, 'book')} 宽书=${shelfGridGapPx(100, false, 'book')} ` +
    `窄目录=${shelfGridGapPx(100, true, 'folder')} 宽目录=${shelfGridGapPx(100, false, 'folder')}`
)

/* ═══════════════════════ C · 不变量 ═══════════════════════ */

section('C · 不变量（单点断言发现不了的那一类）')

{
  // C-1 单调：倍率越大，卡宽不减（允许相等，不允许回退）
  let bad: string[] = []
  for (const base of BASES) {
    for (const narrow of [true, false]) {
      let prev = -1
      for (let scale = SHELF_SCALE_MIN; scale <= SHELF_SCALE_MAX; scale += SHELF_SCALE_STEP) {
        const width = shelfCardWidthPx(scale, narrow, base)
        if (width < prev) bad.push(`${base}/${narrow ? '窄' : '宽'}@${scale}=${width} < 前档 ${prev}`)
        prev = width
      }
    }
  }
  check('C-1 单调性：倍率递增时卡宽不减（四种组合全扫）', bad.length === 0, bad.slice(0, 4).join(', '))
}

{
  // C-2 同倍率下窄屏不得超过宽屏（否则 420px 窗口会横向溢出）
  let bad: string[] = []
  for (const base of BASES) {
    for (let scale = SHELF_SCALE_MIN; scale <= SHELF_SCALE_MAX; scale += SHELF_SCALE_STEP) {
      const narrow = shelfCardWidthPx(scale, true, base)
      const wide = shelfCardWidthPx(scale, false, base)
      if (narrow > wide) bad.push(`${base}@${scale}: 窄 ${narrow} > 宽 ${wide}`)
    }
  }
  check('C-2 窄屏卡宽恒 ≤ 宽屏卡宽', bad.length === 0, bad.slice(0, 4).join(', '))
}

{
  /*
   * C-3 间距必须与卡宽**同比例**缩放。
   *
   * 只验「间距变小了」是不够的：卡片放大一倍而间距只加 10%，
   * 视觉上就是「卡片挤在一起」——这正是这条需求要防的事。
   * 所以判据是比值相等（容忍四舍五入的 ±1px）。
   */
  let bad: string[] = []
  for (const base of BASES) {
    for (const narrow of [true, false]) {
      const baseWidth = shelfCardWidthPx(100, narrow, base)
      const baseGap = shelfGridGapPx(100, narrow, base)
      for (let scale = SHELF_SCALE_MIN; scale <= SHELF_SCALE_MAX; scale += SHELF_SCALE_STEP) {
        const expectGap = (baseGap * shelfCardWidthPx(scale, narrow, base)) / baseWidth
        const actual = shelfGridGapPx(scale, narrow, base)
        if (Math.abs(actual - expectGap) > 1) {
          bad.push(`${base}/${narrow ? '窄' : '宽'}@${scale}: 间距 ${actual} vs 期望 ${expectGap.toFixed(1)}`)
        }
      }
    }
  }
  check('C-3 间距与卡宽同比例缩放（±1px 容差，防「卡片挤成一坨」）', bad.length === 0, bad.slice(0, 4).join(', '))
}

{
  /*
   * C-4 「网格样式」与「像素换算」必须同源。
   *
   * 这两件事一旦各写一份算式，滑杆拖到的位置和实际渲染的宽度就会差一档，
   * 而界面不会报错 —— 只有用户觉得「拖了好像没反应」。
   */
  let bad: string[] = []
  for (const base of BASES) {
    for (const narrow of [true, false]) {
      for (let scale = SHELF_SCALE_MIN; scale <= SHELF_SCALE_MAX; scale += 25) {
        const style = shelfGridStyle(scale, narrow, base)
        const width = shelfCardWidthPx(scale, narrow, base)
        const gap = shelfGridGapPx(scale, narrow, base)
        const expectCol = `repeat(auto-fill, minmax(${String(width)}px, 1fr))`
        if (style.gridTemplateColumns !== expectCol || style.gap !== `${String(gap)}px`) {
          bad.push(`${base}/${narrow ? '窄' : '宽'}@${scale}: ${JSON.stringify(style)}`)
        }
      }
    }
  }
  check('C-4 shelfGridStyle 的列宽/间距与 shelfCardWidthPx / shelfGridGapPx 逐字相等', bad.length === 0, bad.slice(0, 3).join(', '))
}

{
  /*
   * C-5 ★ 大库虚拟网格的列数必须按**滚动容器可用宽度**算。
   *
   * 用户实测：3504 本的书源、平铺视图，一行只有一本书。
   * 根因是 1200px 窗口里虚拟网格拿自身宽度（被父级网格 / padding 挤成
   * 一列宽）去算列数，`floor((ownWidth + gap) / (card + gap))` 恒等于 1。
   * 这里用 1200px 可用宽度 + 1000 本，钉住平铺（book）与目录（folder）
   * 两种网格的列数下限：都不得少于 4 列。
   */
  const AVAILABLE = 1200
  const BOOKS = 1000
  const rowsOf: string[] = []
  let bad: string[] = []
  for (const base of BASES) {
    const card = shelfCardWidthPx(100, false, base)
    const gap = shelfGridGapPx(100, false, base)
    const columns = shelfColumnCount(AVAILABLE, card, gap)
    const rows = Math.ceil(BOOKS / columns)
    rowsOf.push(`${base}: ${String(columns)} 列 × ${String(rows)} 行`)
    if (columns < 4) bad.push(`${base} 只有 ${String(columns)} 列（卡宽 ${String(card)} 间距 ${String(gap)}）`)
  }
  check(
    'C-5 1200px 可用宽度、1000 本：平铺与目录一行都 ≥ 4 本（大库不再一行一本）',
    bad.length === 0,
    bad.length === 0 ? rowsOf.join('; ') : bad.join('; ')
  )
}

/* ═══════════════════════ D · 降级阈值 ═══════════════════════ */
section('D · 降级阈值（用合成宽度验，不靠真实可调区间）')

/*
 * ★ 这一段刻意**不**用 `shelfCardWidthPx` 的真实输出。
 *
 * 真实可调区间 [50, 200] × 最小基准（窄屏书卡 116px）⇒ 最小卡宽 = 58px，
 * 而阈值是 56px ⇒ **在现有区间内这条降级永远不会触发**。
 *
 * 换个说法：`BookCard` 里 `data-lp-bookcard-degraded` 恒为 false。
 * 这不是 bug，是刻意留的护栏 —— 58px 还认得出封面，没必要退化。
 * 但也正因为它是「区间外才成立的逻辑」，**不能用真实区间去验**
 * （那样只能写出「0 张降级」这种空集假绿），只能用合成宽度验边界。
 *
 * 如果将来把下限降到 40%（= 46px），这条路径立刻变成活的 ——
 * 那时再补一条 GUI 断言（窄屏 + 最小倍率 ⇒ 至少一张卡 degraded=true）。
 */
check(
  'D-1 低于阈值必须降级（55）',
  isDegradedCardWidth(SHELF_CARD_DEGRADE_WIDTH - 1) === true,
  `${String(SHELF_CARD_DEGRADE_WIDTH - 1)} → degraded`
)
check(
  'D-2 等于阈值**不**降级（>= 即可读，边界归可读一侧）',
  isDegradedCardWidth(SHELF_CARD_DEGRADE_WIDTH) === false,
  `${String(SHELF_CARD_DEGRADE_WIDTH)} → 不降级`
)
check(
  'D-3 非有限宽度视为不可读（宁可降级也不要渲染 NaN 宽度的卡片）',
  isDegradedCardWidth(Number.NaN) === true && isDegradedCardWidth(Number.POSITIVE_INFINITY) === true
)
check(
  'D-4 isReadableCardWidth 与 isDegradedCardWidth 严格互补（同一阈值两种说法）',
  [1, 55, 56, 57, 158, 316, Number.NaN].every((w) => isReadableCardWidth(w) === !isDegradedCardWidth(w))
)

{
  /*
   * D-5 把「降级在真实区间内不触发」这件事**显式钉住**。
   *
   * 写成断言而不是注释：将来有人为了让降级生效去偷偷改大阈值，
   * 这条会立刻变红并提醒他「这是产品决策，不是随手可调的常数」。
   */
  const minRealWidth = Math.min(
    ...BASES.flatMap((base) =>
      [true, false].map((narrow) => shelfCardWidthPx(SHELF_SCALE_MIN, narrow, base))
    )
  )
  check(
    'D-5 现行区间内最小卡宽（58px）> 阈值（56px）⇒ 降级路径在 [50,200] 内不触发',
    minRealWidth > SHELF_CARD_DEGRADE_WIDTH,
    `最小卡宽=${minRealWidth} 阈值=${SHELF_CARD_DEGRADE_WIDTH}（差 ${minRealWidth - SHELF_CARD_DEGRADE_WIDTH}px）`
  )
}

/* ═══════════════════════ 汇总 ═══════════════════════ */

console.log(`\n${failures === 0 ? 'RESULT 全部通过' : `RESULT ${failures} 项失败`}`)
process.exit(failures === 0 ? 0 : 1)
