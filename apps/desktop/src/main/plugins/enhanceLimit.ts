/**
 * 增强的输出像素上限与「2x → 1x」降级决策。
 *
 * 为什么需要它：`enhanceImage` 是纯 JS 像素运算，而且跑在**主进程**里 ——
 * 它一慢，所有 IPC 都得排队。
 *
 * 与 REQ-12.16 的关系要说准：那条需求的原话是「算图期间宿主主进程仍能响应其它 IPC」，
 * 而它的**条文对象是 wasm 推理**（`backend: 'ai'`，目前未启用）—— 算法版严格说只欠这条
 * 需求的**精神**，不欠条文。所以这里不做「排队等空闲线程」这类重工程，只做两件成本极低的事：
 * 给输出像素设上限，并且把降级**如实告知**用户。等真的启用 AI 推理时，那条需求才需要
 * 用 utilityProcess / worker 从结构上满足（见 enhance.ts 顶部对瓶颈的结论）。
 *
 * 实测（1200×1800 源图、Windows / Node 22、跨 5 轮取最小、机器上还有并行任务）：
 *
 *   scale=1 denoise=0      2 ms        scale=2 denoise=0   347 ms
 *   scale=1 denoise=1     96 ms        scale=2 denoise=1   441 ms
 *   scale=1 denoise=2     96 ms        scale=2 denoise=2   474 ms
 *
 * 折算约 **50 ms / 百万输出像素**（优化前是 ~118 ms/M：同口径下 scale=2 denoise=1
 * 从 1018ms 降到 441ms，见 packages/core/src/image/enhance.ts 顶部）。
 *
 * `MAX_ENHANCE_PIXELS` 取 12_000_000 的依据：
 *  - 12M 输出像素 × 50ms/M ≈ **600ms** 最坏阻塞（实测 12.0M 的 `scale=2 denoise=1`
 *    是 616ms）。这是「一次性、有缓存、每页只发生一次」的开销 —— 首次翻到该页会慢，
 *    之后命中 `plugin-cache` 直接返回。再往上（例如 4000×6000 的 2x = 96M）就是秒级，
 *    绝对不能放行。
 *  - 它把「输入 ≤ 3M 像素」的常见漫画页留在 2x：1200×1800 @2x = 8.64M、
 *    1500×2000 @2x = 12.0M 都在线上；1600×2000 @2x = 12.8M 才降级。
 *  - 边界是「含」的闭区间（`>` 不是 `>=`）：正好 12M 的页不降级。
 *
 * 为什么单独成一个文件（不写在 apiBridge.ts 里）：apiBridge 要 import electron
 * （nativeImage），而验收脚本 `--external:electron` 跑不了它。把纯策略抽出来之后，
 * 上限与边界行为都能被 `tools/verify-plugins.ts` 直接断言 —— 这类「差一点点就降级」
 * 的边界逻辑，最值得机器盯着。
 */

/**
 * 单次增强允许的**输出**像素数上限（含）。
 * 超过时自动降到 `scale = 1`，并把 `degraded: true` 一路带回渲染层。
 */
export const MAX_ENHANCE_PIXELS = 12_000_000

export interface EnhancePlanInput {
  /** 原图宽（像素） */
  width: number
  /** 原图高（像素） */
  height: number
  /** 用户/插件请求的倍率 */
  scale: 1 | 2
}

export interface EnhancePlan {
  /** 实际执行的倍率（可能被降级） */
  scale: 1 | 2
  /** 实际输出宽高。与 `enhanceImage` 产出的宽高一致。 */
  width: number
  height: number
  /**
   * 是否发生了降级。为 true 时界面必须能说明「这张图太大，已按 1x 处理」——
   * 静默降级就是「设置不生效」的经典赖账（用户选了 2x 却得到 1x 且毫不知情）。
   */
  degraded: boolean
}

/**
 * 决定这次增强实际跑几倍。
 *
 * 只降档、不升档；`scale = 1` 永远不会被改（再降就只能是「不处理」，那是另一个功能，
 * 而且不处理还照样要编码一次 JPEG，纯亏）。
 */
export function planEnhanceScale(input: EnhancePlanInput): EnhancePlan {
  const sourceWidth = Math.max(1, Math.round(input.width))
  const sourceHeight = Math.max(1, Math.round(input.height))

  if (input.scale !== 2) {
    return { scale: 1, width: sourceWidth, height: sourceHeight, degraded: false }
  }

  const scaledWidth = Math.max(1, Math.round(input.width * 2))
  const scaledHeight = Math.max(1, Math.round(input.height * 2))
  if (scaledWidth * scaledHeight > MAX_ENHANCE_PIXELS) {
    return { scale: 1, width: sourceWidth, height: sourceHeight, degraded: true }
  }
  return { scale: 2, width: scaledWidth, height: scaledHeight, degraded: false }
}
