/**
 * 分组折叠的**纯计算层**：折叠判定与分批预算分配。
 *
 * 为什么单独抽出来：
 *  1. 折叠判定与预算分配是**纯算式**，埋在 JSX 里就没法断言了；
 *  2. 「折叠的组不占分批预算」是 REQ-04.6 的验收口径（折叠 A 后渲染总数增量
 *     必须等于未折叠组的剩余量）。这个逻辑写在组件里就只能靠肉眼点两下测；
 *  3. 纯函数可以在 node 里直接跑（`tools/verify-v6.ts`），不需要 Electron。
 *
 * 键的命名：`${viewMode}::${groupKey}`。
 * 为什么不带 `browsingDir`：目录视图的 `groupKey` 本身就是完整相对路径
 * （`漫画/单行本`），天然全局唯一；带上 `browsingDir` 反而会让「同一个目录
 * 从不同入口点进来」记不上两套折叠状态。
 *
 * ── REQ-17 的语义变更 ─────────────────────────────────────────────────
 * 原来的三层叠加（**全局默认形态** → 单组记忆 → ⊞ 强制全开）里的
 * 全局那一层已经下线（「全部显示 / 部分显示 / 全折叠」三选一 + 两个
 * 一次性动作被 REQ-17 的书籍大小滑轮取代，设置里也不再有那个键）。
 *
 * 现在的规则只有两条：
 *  - 没有任何单组记忆 → **默认展开**；
 *  - 有单组记忆 → 按记忆走（`true` = 折叠）。
 *
 * 「⊞ 强制全开」这一层保留在数据结构里（它仍是纯内存的一次性状态），
 * 但全局配额下线后它不再改变任何组的渲染条数 —— 见 `allowanceOfGroup`。
 */

import type { ShelfViewMode } from '@reader/core'

/** 折叠状态的输入（缺一不可）。 */
export interface GroupViewState {
  /** 落盘的单组折叠记忆：`${viewMode}::${key}` → true */
  groupCollapse: Record<string, boolean>
  /** 只在内存里的「⊞ 强制全开」集合，元素同样是 `${viewMode}::${key}` */
  groupFull: ReadonlySet<string>
  /** 当前视图模式（参与记忆键的命名空间） */
  viewMode: ShelfViewMode
}

/**
 * 折叠记忆键。
 *
 * @param viewMode 视图模式（命名空间：各视图各记各的）
 * @param groupKey 分组键（目录视图里是完整相对路径）
 * @returns `${viewMode}::${groupKey}`
 */
export function collapseKeyOf(viewMode: ShelfViewMode, groupKey: string): string {
  return `${viewMode}::${groupKey}`
}

/**
 * 某个组当前是否折叠。
 *
 * 叠加顺序**必须**是：强制全开 > 单组记忆。
 * 反过来的话，「⊞ 强制全开」会被单组记忆覆盖，用户点了标题栏「没反应」。
 *
 * 没有单组记忆时**默认展开**（REQ-17 之后不再有「全局默认形态」这一层）。
 *
 * @param state    状态
 * @param groupKey 分组键
 * @returns 折叠返回 true
 */
export function isGroupCollapsed(state: GroupViewState, groupKey: string): boolean {
  const key = collapseKeyOf(state.viewMode, groupKey)
  if (state.groupFull.has(key)) return false
  return state.groupCollapse[key] === true
}

/**
 * 某个组是否被「⊞ 强制全开」。
 *
 * @param state    状态
 * @param groupKey 分组键
 */
export function isGroupFull(state: GroupViewState, groupKey: string): boolean {
  return state.groupFull.has(collapseKeyOf(state.viewMode, groupKey))
}

/**
 * 某个组在一次渲染里最多铺多少条。
 *
 * REQ-17 之后**恒为 Infinity**：单组配额原本来自全局的「部分显示」模式
 * （每组封顶 12 条），那一层下线后就没有单组配额了，只剩全局分批预算
 * （见 `planSections` 的 `limit`）。
 *
 * 保留这个函数而不是就地写死，是为了「配额从哪来」这件事仍然有一个
 * 明确落点 —— 将来若要恢复单组配额（比如「大组只铺 N 条」），改这里即可。
 *
 * @param state    状态
 * @param groupKey 分组键
 */
export function allowanceOfGroup(state: GroupViewState, groupKey: string): number {
  return Number.POSITIVE_INFINITY
}

/** 参与预算分配的最小分组信息（只要键和总数）。 */
export interface SectionSize {
  key: string
  size: number
}

/** 一个分组的本次渲染计划。 */
export interface SectionPlan {
  key: string
  /** 本次实际渲染多少条（折叠组为 0） */
  take: number
  /** 是否折叠（折叠 = 不渲染条目，不是 display:none —— 要真的卸载省内存） */
  collapsed: boolean
  /** 是否被 ⊞ 强制全开 */
  full: boolean
}

/**
 * 按「折叠后的预算」给每个组分配渲染条数。
 *
 * 规则（与 REQ-04.6 / 04.9 一一对应）：
 *  1. **折叠组不消费预算** —— 所以折叠一组之后，省下的额度会自动流向后面的组，
 *     这就是「折叠 A 后 limit 增加 N，N === 未折叠组剩余数」的成立原因；
 *  2. 每组的单组配额恒为无限（REQ-17 之后没有「部分显示」了），
 *     所以实际条数只受**全局预算** `limit` 约束 ——
 *     「折叠 N 万本的一组再展开」不会一次性渲染上万张卡（REQ-04.9）；
 *  3. 预算用尽后，后面的展开组 `take = 0`（只出组标题，滚动到底会继续加载）。
 *
 * @param state    状态
 * @param sections 全部分组（按已排好的顺序，含每组总数）
 * @param limit    全局分批预算（滚动加载时递增）
 * @returns 与 `sections` 等长的渲染计划
 */
export function planSections(
  state: GroupViewState,
  sections: ReadonlyArray<SectionSize>,
  limit: number
): SectionPlan[] {
  let remaining = Math.max(0, limit)
  const plans: SectionPlan[] = []
  for (const section of sections) {
    const collapsed = isGroupCollapsed(state, section.key)
    const full = isGroupFull(state, section.key)
    if (collapsed) {
      plans.push({ key: section.key, take: 0, collapsed: true, full })
      continue
    }
    const allowance = allowanceOfGroup(state, section.key)
    const take = Math.min(section.size, allowance, remaining)
    remaining -= take
    plans.push({ key: section.key, take, collapsed: false, full })
  }
  return plans
}

/** 一次折叠切换的完整结果（折叠记忆 + 强制全开集合）。 */
export interface GroupToggleResult {
  groupCollapse: Record<string, boolean>
  groupFull: Set<string>
}

/**
 * 切换某个组的折叠状态，返回新的两层状态（纯函数，调用方负责落盘）。
 *
 * 两种情况，每种都有具体的坑：
 *  1. **该组正被 ⊞ 强制全开**：先取消强制全开再折叠。只改 `groupCollapse` 的话，
 *     `groupFull` 会继续压住折叠判定，用户点了标题栏「没反应」（最典型的假死感）。
 *  2. 其余情况：折叠写 `true`；展开**删键**（回到「默认展开」）。
 *     删键而不是写显式 `false`：全局默认形态已经下线，「显式 false」和「没这条记忆」
 *     语义完全一样，留着只会让 `settings.json` 无限膨胀（点一次存一条，永远删不掉）。
 *
 * @param state    状态
 * @param groupKey 分组键
 * @returns 新的 `groupCollapse` 与 `groupFull`（都不修改入参）
 */
export function toggleCollapse(state: GroupViewState, groupKey: string): GroupToggleResult {
  const key = collapseKeyOf(state.viewMode, groupKey)
  const nextCollapse: Record<string, boolean> = { ...state.groupCollapse }
  const nextFull = new Set(state.groupFull)

  if (nextFull.has(key)) {
    nextFull.delete(key)
    nextCollapse[key] = true
    return { groupCollapse: nextCollapse, groupFull: nextFull }
  }

  if (isGroupCollapsed(state, groupKey)) {
    delete nextCollapse[key]
  } else {
    nextCollapse[key] = true
  }
  return { groupCollapse: nextCollapse, groupFull: nextFull }
}

/**
 * 切换某个组的「⊞ 强制全开」标记（只在内存里，不落盘）。
 *
 * 关掉 ⊞ **不等于折叠**：它只是把该组从「强制全开」标记里摘出来。
 * 「收起这一组」是标题栏那条 `aria-expanded` 的职责，两个按钮各管一件事。
 *
 * @param state    状态
 * @param groupKey 分组键
 * @returns 新的 `groupFull`（不修改入参）
 */
export function toggleFull(state: GroupViewState, groupKey: string): Set<string> {
  const key = collapseKeyOf(state.viewMode, groupKey)
  const next = new Set(state.groupFull)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  return next
}
