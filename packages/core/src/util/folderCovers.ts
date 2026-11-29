/**
 * 文件夹卡的随机封面挑选（REQ-20.1）—— **纯计算层**，零 DOM / 零 Node / 零 Electron。
 *
 * 为什么必须确定性（不许用 `Math.random()`）：
 *  - **不闪**：若在渲染函数里直接随机，任何一次 re-render（滚动、hover、
 *    其它 state 变化）都会换一批封面 → 卡片封面疯狂闪烁；
 *  - **可测**：`Math.random()` 让「挑了 N 张、且不重复、且来自组内」这类断言
 *    在 node 里没法稳定复跑，只能靠肉眼；
 *  - **可复现**：同一个「目录 + 进度版本号」必然挑出同一批书。
 *
 * 做法：目录路径 ⊕ 进度版本号 → FNV-1a 哈希 → 确定性序列 → 部分 Fisher-Yates。
 * 全程无外部状态、无全局随机源，同输入必同输出。
 */

/** 一张目录卡上最多叠放的封面张数（REQ-20.1.2：3 本，多于 3 张显得杂乱）。 */
export const FOLDER_COVER_COUNT = 3

/**
 * FNV-1a 32 位哈希。
 *
 * 选它是因为短、无依赖、分布够好，而且**同一个实现跨端一致** ——
 * 桌面端与将来的 Android 端必须挑出同一批封面，否则两端数据对不上。
 *
 * @param input 待哈希的字符串
 * @returns 32 位无符号整数
 */
export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

/**
 * mulberry32：小而稳的确定性伪随机数发生器。
 *
 * @param seed 32 位种子
 * @returns 返回 [0, 1) 浮点数的函数
 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 从候选里确定性地挑出 count 个（不重复）。
 *
 * ★ 返回顺序 = **洗牌后的顺序**，不是候选原顺序。
 *   （这里曾经写着「保持候选原顺序」，与实际行为不符 —— 部分 Fisher-Yates
 *   之后直接 `slice`，挑中的项已经在前 take 个位置上洗过一遍了。
 *   由 `tools/verify-folder-covers.ts` 的 B-1 抓出来。）
 *   这件事对调用方是有意义的：目录卡把这几张按顺序叠放，
 *   顺序变了 = 最上面那张变了 = 用户看到「换了一批」。
 *   同一个种子下顺序依然稳定，所以不会闪。
 *
 * @param groupKey   组键（目录路径）；参与种子，保证不同组挑到不同组合
 * @param candidates 候选（通常是「组内能出图的漫画」）
 * @param count      想要几张
 * @param seed       种子（进度版本号等）
 * @returns 挑中的元素（数量 = min(count, candidates.length)，顺序为洗牌序）
 */
export function pickRandomCovers<T>(
  groupKey: string,
  candidates: readonly T[],
  count: number,
  seed: number
): T[] {
  if (candidates.length === 0 || !Number.isFinite(count) || count <= 0) return []
  const take = Math.min(Math.floor(count), candidates.length)
  const random = mulberry32(fnv1a32(`${groupKey}::${String(seed)}`))
  const pool = [...candidates]
  // 部分 Fisher-Yates：只洗前 take 个位置，其余保持原顺序
  for (let index = 0; index < take; index += 1) {
    const offset = Math.floor(random() * (pool.length - index))
    const swapIndex = index + offset
    const chosen = pool[index]
    const other = pool[swapIndex]
    if (chosen === undefined || other === undefined) break
    pool[index] = other
    pool[swapIndex] = chosen
  }
  return pool.slice(0, take)
}

/**
 * 计算某目录应展示的封面书目（架构 §4.3 的签名）。
 *
 * 种子 = `fnv1a32(目录路径) ⊕ fnv1a32(进度版本号)`：
 *  - 同一进度版本下，无论 re-render 多少次，选中的书**完全相同**（不闪）；
 *  - 进度版本一变（用户读了一页），种子变 → 换一批（满足「每次进度时随机」）。
 *
 * @param folderPath      目录路径（稳定标识）
 * @param progressVersion 进度版本号（单调递增）
 * @param candidates      该目录内「可出图的漫画或小说」候选（需已按稳定顺序排序）
 * @returns 最多 `FOLDER_COVER_COUNT` 个 bookId；无候选返回空数组
 */
export function pickFolderCovers(
  folderPath: string,
  progressVersion: number,
  candidates: readonly string[]
): string[] {
  if (candidates.length === 0) return []
  const seed = (fnv1a32(folderPath) ^ fnv1a32(String(progressVersion))) >>> 0
  return pickRandomCovers(folderPath, candidates, FOLDER_COVER_COUNT, seed)
}
