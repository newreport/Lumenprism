/**
 * 自动阅读（REQ-21）的定时内核。
 *
 * ── 分层 ────────────────────────────────────────────────────────────────
 * 本文件在 `packages/core`：**零 DOM / 零 Node / 零 Electron**。
 * 它只做一件事：把「每隔 N 毫秒触发一次」这件事做准。
 * 触发之后要干什么（翻页 / 滚动）是渲染层的事，通过 `onTick` 回调进来。
 *
 * ── 为什么不用 `setInterval` ────────────────────────────────────────────
 * 三个原因，缺一不可：
 *  1. **Windows 定时器精度约 15.6ms**：`setInterval(3000)` 实际是 3015ms。
 *     单次偏差不大，但需求要的是 ±0.1s，累积起来就压线。
 *  2. **后台标签页会被节流**：Chromium 会把后台标签页的定时器推迟到 ≥1s，
 *     甚至冻结。纯计数式定时器在恢复后会「补发」一堆过期事件。
 *  3. **纯计数式定时器不认时间戳**：用户改了间隔后，计数式实现要么立刻跳变，
 *     要么等到下一拍才生效。
 *
 * 所以这里的做法是：**基于时间戳的补偿**。
 * 内部维护一条「理想时间网格」`t0 + k * interval`，
 * 每次 tick 用 `now()` 与网格比对：
 *  - 早到了 → 按差值重新排期（提前触发不会累积误差）；
 *  - 迟到了 → **仍然在网格上触发**，并把网格整体前移，
 *    下一拍的延时按「网格时刻 − 现在」算 —— 于是**长期被推迟也不会越走越偏**。
 *
 * 举例（间隔 3s，定时器每次被推迟 200ms）：
 * ```
 *   理想网格   3000  6000  9000  12000
 *   实际触发   3200  6200  9200  12200   ← 相邻间隔 3000 / 3000 / 3000
 * ```
 * 若用「上次触发时刻 + 间隔」朴素重排，实际触发会是
 * `3200 6400 9600 ...` → 间隔 3200ms，**每拍都比设定值慢 200ms**，
 * 十拍下来平均 3.2s，直接违反 ±0.1s 的硬指标。
 *
 * ── 「用户手动操作 ⇒ 立即暂停且不自动恢复」 ─────────────────────────────
 * 由 `notifyUserAction()` 承担：立即停表并清零剩余时间。
 * 判定「手动操作」的事件由渲染层负责（wheel / touchstart / keydown / pointerdown），
 * **绝不能用 `scroll`** —— 程序化滚动也会触发 `scroll`，
 * 那样自动阅读会自己把自己停掉。
 *
 * ── 「改了间隔什么时候生效」 ─────────────────────────────────────────────
 * 内核在**每一拍触发前**重读 `getIntervalMs()`：改了之后，
 * 从**下一拍**起按新间隔走（那一拍本身仍按原定时刻触发）。
 * 想要「改完立刻按新间隔计时」由调用方重启控制器
 * （渲染层在改间隔时 `pause() + start()`，用户体感是立刻生效）。
 */

/* ───────────────────────────── 常量 ───────────────────────────── */

/** 间隔下限：0.1s（用户要求可以调到近乎连续滚动；是否看得清由用户自己负责） */
export const AUTO_READ_MIN_INTERVAL_MS = 100

/** 间隔上限：60.0s */
export const AUTO_READ_MAX_INTERVAL_MS = 60000

/** 漫画翻页间隔默认值：3.0s */
export const AUTO_READ_DEFAULT_COMIC_MS = 3000

/** 小说滚动间隔默认值：5.0s */
export const AUTO_READ_DEFAULT_NOVEL_MS = 5000

/**
 * 精度步进：0.1s。
 *
 * 口径（主理人裁定）：**存储整数毫秒、UI 显示 1 位小数、输入时对齐到 100ms**。
 * 用户明确要求「精度到 0.1s」；界面上能输 3.15 这种值没有意义，
 * 对齐到 0.1s 既满足精度又不制造歧义。
 */
export const AUTO_READ_STEP_MS = 100

/**
 * 小说自动滚动「一屏」的比例：**0.9 × 滚动容器视口高**。
 *
 * PRD §5 Q2 拍板：滚一屏 = 0.9 屏，而不是固定像素。
 * 理由：0.9 屏在字号 / 主题 / 窗口大小变化时都保持节奏稳定；
 * 固定像素在不同窗口 / 字号下观感差异极大。
 *
 * ⚠️ 分母必须是**滚动容器**的 `clientHeight`（小说正文区），
 * 不是 `window.innerHeight` —— 两者不等（顶栏 / 底部工具条占掉了高度），
 * 用 window 的会滚过头。
 */
export const AUTO_READ_NOVEL_SCREEN_RATIO = 0.9

/**
 * 预读下一本的阈值：**距末尾还剩几页就开始预读**（REQ-23.2）。
 *
 * 取 3：3 拍（最短 1s/拍 = 3s）足够让主进程把下一本的页源建好
 * （zip 目录解析 + 首图读出），本地源通常 1 拍就够，远程源才需要 3 拍。
 *
 * 只在 **ttb 纵向滚动** 下参与（左右翻页不预读，见 `ReaderShell`）。
 */
export const AUTO_READ_PRELOAD_REMAINING = 3

/* ───────────────────── 滚动动画（REQ-23.1） ───────────────────── */

/**
 * 滚动动画时长上限：450ms。
 *
 * 为什么封顶：间隔最短 1.0s，若动画时长跟着间隔线性长下去（1s 间隔 → 600ms），
 * 用户几乎一半的时间都在「看页面滑」，反而没有「停留阅读」的实感。
 * 450ms 是「明显是滑过去的，但又快到不打断」的量级。
 */
export const AUTO_READ_SCROLL_MAX_MS = 450

/**
 * 动画时长占间隔的比例：0.6。
 *
 * 留 40% 的静止时间：滚动动画若紧贴下一拍开始，观感就是「永不停歇地滑」。
 * 实际时长 = `min(interval × 0.6, AUTO_READ_SCROLL_MAX_MS)`。
 */
export const AUTO_READ_SCROLL_DURATION_RATIO = 0.6

/**
 * 接章停滞的判定阈值：**连续多少拍内容高度没长** ⇒ 判定「接章失败」。
 *
 * 背景：小说滚到本章末尾时会 `ensureNext()` 把下一章接上来，
 * 而接章是**异步**的（IPC → 解析 → setState → DOM 重新布局）。
 * 于是「请求接章」的那一拍**内容还没长出来** —— 那一拍返回 `true`
 * 但实际没动，这是**预期**的（下一拍内容就长出来了）。
 *
 * 但如果接章**一直失败**（章节解析不出来、网络挂了、文件损坏），
 * 内容永远不会长 ⇒ 每拍都返回 `true` 却永远不动 ⇒ 定时器空转到天荒地老。
 * 这个阈值就是**空转熔断**：连续 3 拍没长出内容就停下并提示。
 *
 * 取 3 而不是 1：给慢加载留 2 拍余量（1 拍 = 一个间隔，最短 1.0s）。
 */
export const AUTO_READ_STALL_LIMIT_TICKS = 3

/** 内容类型：漫画翻页 / 小说滚动 */
export type AutoReadKind = 'comic' | 'novel'

/** 两种内容的默认间隔 */
export function autoReadDefaultIntervalMs(kind: AutoReadKind): number {
  return kind === 'novel' ? AUTO_READ_DEFAULT_NOVEL_MS : AUTO_READ_DEFAULT_COMIC_MS
}

/* ───────────────────────────── 单位换算 ───────────────────────────── */

/**
 * 毫秒 → 秒（保留 1 位小数）。
 *
 * 先按 100ms 取整再除 10：`3100 / 1000 = 3.1` 在 IEEE 下是精确相等，
 * 但 `3050 / 1000 = 3.05` 会带出二进制小数尾巴；取整后再除更稳。
 */
export function msToSeconds(ms: number): number {
  if (!Number.isFinite(ms)) return 0
  return Math.round(ms / AUTO_READ_STEP_MS) / 10
}

/**
 * 秒 → 毫秒（整数）。
 *
 * ★ 必须 `Math.round`：`3.1 * 1000 === 3099.9999999999995`，
 * 直接存进去会变成 3099ms，UI 显示 3.1s 而实际间隔 3.099s。
 */
export function secondsToMs(seconds: number): number {
  if (!Number.isFinite(seconds)) return AUTO_READ_DEFAULT_COMIC_MS
  return Math.round(seconds * 1000)
}

/** 毫秒 → 「3.0s」这样的展示文案 */
export function formatAutoReadSeconds(ms: number): string {
  return `${msToSeconds(ms).toFixed(1)}s`
}

/* ───────────────────────────── 区间 ───────────────────────────── */

/**
 * 夹紧到合法区间（1.0–60.0s），**不对齐步进**。
 *
 * 非有限值（NaN / Infinity / undefined 混进来）退回 `fallback`。
 * 越界是**夹紧**而不是退默认 —— 与 `readingLimits` 的口径一致。
 *
 * ⚠️ 区间内的毫秒数**原样保留**（3050 → 3050）：
 * 存储口径是「整数毫秒」，对齐 0.1s 是**输入时**的事（见 `alignAutoReadInterval`）。
 */
export function clampAutoReadInterval(
  ms: number,
  fallback: number = AUTO_READ_DEFAULT_COMIC_MS
): number {
  if (!Number.isFinite(ms)) return fallback
  return Math.min(AUTO_READ_MAX_INTERVAL_MS, Math.max(AUTO_READ_MIN_INTERVAL_MS, Math.round(ms)))
}

/**
 * 归一化：夹紧到合法区间（整数毫秒）。
 *
 * 与 `clampAutoReadInterval` 同义，保留两个名字是因为：
 *  - `clamp*` 表达「夹紧」；
 *  - `normalize*` 表达「把这个值变成合法的、可以存盘的间隔」。
 *
 * 区间内的值**不改动**（3050ms 仍是 3050ms）：存储口径是整数毫秒，
 * 0.1s 的对齐发生在**用户输入**那一刻（`alignAutoReadInterval`）。
 */
export function normalizeAutoReadInterval(
  ms: number,
  fallback: number = AUTO_READ_DEFAULT_COMIC_MS
): number {
  return clampAutoReadInterval(ms, fallback)
}

/**
 * 对齐到 0.1s（100ms）刻度。
 *
 * 用在两处：
 *  - **用户输入**：输入框提交时对齐（主理人裁定「输入时对齐到 100ms」——
 *    界面上能输 3.15 这种值没有意义，对齐到 0.1s 既满足精度又不制造歧义）；
 *  - **运行时取值**：定时器实际使用的间隔，保证「显示 3.1s ⇒ 实际 3.1s」。
 *
 * 取整用 `Math.round`（就近），不是 `floor`：
 * 用户输 3.16s 期望落在 3.2s 附近，而不是 3.1s。
 */
export function alignAutoReadInterval(
  ms: number,
  fallback: number = AUTO_READ_DEFAULT_COMIC_MS
): number {
  const clamped = clampAutoReadInterval(ms, fallback)
  return Math.round(clamped / AUTO_READ_STEP_MS) * AUTO_READ_STEP_MS
}

/* ───────────────────────── 前进一格（纯计算） ───────────────────────── */

/**
 * 小说自动滚动：算「下一拍该滚到哪个 scrollTop」。
 *
 * 口径（PRD §5 Q2）：**滚一屏 = 0.9 × 滚动容器的视口高**。
 * ⚠️ 分母是**滚动容器**的 `clientHeight`（小说正文区），
 * 不是 `window.innerHeight` —— 顶栏 / 底部工具条占掉了高度，用 window 的会滚过头。
 *
 * 「一屏」取比例而不是固定像素：字号 / 主题 / 窗口大小变了，节奏依然稳定。
 *
 * 纯函数（不碰 DOM）⇒ 可以在 verify 脚本里直接断言。
 */
export function nextNovelScrollTop(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number
): number {
  const viewport = Math.max(0, clientHeight)
  const max = Math.max(0, scrollHeight - viewport)
  const step = viewport * AUTO_READ_NOVEL_SCREEN_RATIO
  // 起点先夹到合法区间（scrollTop 理论上不会为负，但夹一下更稳）
  const from = Math.min(max, Math.max(0, scrollTop))
  return Math.min(max, from + step)
}

/* ────────────────── 漫画 ttb 自动滚动动画（REQ-23.1） ────────────────── */

/**
 * 一次自动滚动的动画时长（毫秒）= `min(interval × 0.6, 450)`。
 *
 * 非有限 / 非正的间隔退回上限值：宁可「滑 450ms」也不要
 * 「NaN 毫秒」→ 进度恒为 NaN → 页面卡在半路。
 *
 * 纯函数 ⇒ verify 脚本可以直接断言。
 */
export function autoReadScrollDurationMs(intervalMs: number): number {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) return AUTO_READ_SCROLL_MAX_MS
  const raw = intervalMs * AUTO_READ_SCROLL_DURATION_RATIO
  return Math.max(0, Math.round(Math.min(AUTO_READ_SCROLL_MAX_MS, raw)))
}

/**
 * 动画进度 = 已过时间 / 总时长，夹到 `[0, 1]`。
 *
 * `duration <= 0` 一律视为「已经结束」（返回 1）：这保证
 * 「时长为 0 ⇒ 一帧到位」，而不是「永远停在 0」。
 */
export function autoReadScrollProgress(elapsedMs: number, durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 1
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0
  return Math.min(1, elapsedMs / durationMs)
}

/**
 * 缓动曲线：ease-out cubic（`1 - (1-t)³`）。
 *
 * 为什么用 ease-out 而不是线性：自动滚动是**程序发起**的位移，
 * 线性看起来像「机器在拖」，ease-out（起步快、收尾慢）才有「滑到位」的手感；
 * 也正因为收尾慢，用户手动接管时中断的位置是「几乎停住」的，不会突兀。
 *
 * 入参先夹到 `[0, 1]`，非法值按「已完成」处理。
 */
export function autoReadScrollEase(t: number): number {
  const clamped = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 1
  const inverted = 1 - clamped
  return 1 - inverted * inverted * inverted
}

/**
 * 当前帧该把 `scrollTop` 写到多少。
 *
 * 先算缓动再插值（而不是插值后再缓动）：两者数学上等价，
 * 但这里把「进度 → 缓动 → 位置」三步摊成三个纯函数，
 * 每一步都能单独断言 —— 滚动动画是**只跑 UI 才能看出来**的东西，
 * 把算术全部下沉到 core，是它唯一可被自动验证的方式。
 */
export function easedScrollTop(from: number, to: number, progress: number): number {
  const start = Number.isFinite(from) ? from : 0
  const end = Number.isFinite(to) ? to : 0
  return start + (end - start) * autoReadScrollEase(progress)
}

/**
 * 接章停滞检测（纯计算）。
 *
 * ── 它要解决什么 ────────────────────────────────────────────────────────
 * 小说滚到本章末尾时会 `ensureNext()` 把下一章接上来，而接章是**异步**的
 * （IPC → 解析 → setState → DOM 重新布局）。于是：
 *
 * ```
 *   拍 N   到底 ⇒ 发起接章 ⇒ 这一拍返回 true，但**实际没动**
 *   拍 N+1 章节还没加载完 ⇒ 仍然返回 true，**还是没动**
 *   拍 N+2 章节加载完了 ⇒ 内容长高 ⇒ 这一拍真的滚动了
 * ```
 *
 * ⇒ 「连着两拍返回 true 但实际没动」**确实会发生**（正常情况下 1–2 拍）。
 * 这本身不是 bug，但必须区分两种「没动」：
 *  - **还在飞**（加载请求没回来）⇒ 正常等待，**不能**判停滞；
 *  - **已落地但没进展**（加载回来了、章节序号却没变）⇒ 接章**失败**
 *    （章节解析不出来 / 文件损坏），此时若不熔断，定时器会**永远空转**。
 *
 * ── 进度键为什么用「章节序号」而不是 `scrollHeight` ──────────────────────
 * `scrollHeight` 会被 `trimWindow()` **裁头**（删掉窗口头部的章节元素）弄**变小**，
 * 用它当进度键会把「有进展」误判成「变了」从而永远不熔断；
 * 而且空白章节接上来时 `scrollHeight` 也不变，会误判成停滞。
 * 章节序号是**单调递增**的，语义干净。
 *
 * 纯函数 ⇒ 可以在 verify 脚本里直接断言。
 */
export interface AutoReadStallState {
  /** 上一次观察到的进度键（已加载的最后一章序号） */
  progressKey: number
  /** 连续「加载已落地、但进度键没变」的拍数 */
  ticks: number
}

export interface AutoReadStallInput {
  /** 上一次的状态（`null` = 第一次到底） */
  prev: AutoReadStallState | null
  /** 当前的进度键 */
  progressKey: number
  /** 接章请求是否**还在飞行中**（true ⇒ 还在等，不算停滞） */
  pending: boolean
}

export interface AutoReadStallResult {
  /** 新的状态（回填给下一拍） */
  state: AutoReadStallState
  /** 是否已判定停滞（应当熔断、停止自动阅读） */
  stalled: boolean
}

export function trackAutoReadStall(input: AutoReadStallInput): AutoReadStallResult {
  const { prev, progressKey, pending } = input
  const sameKey = prev !== null && prev.progressKey === progressKey
  // 还在飞 ⇒ 计数不动（还在等，不是失败）
  // 已落地 ⇒ 进度键没变就是「白过了一拍」，计数 +1
  const ticks = pending ? (sameKey ? prev.ticks : 0) : sameKey ? prev.ticks + 1 : 0
  return {
    state: { progressKey, ticks },
    stalled: ticks >= AUTO_READ_STALL_LIMIT_TICKS
  }
}

/* ───────────────────────── 停止原因 ───────────────────────── */

/** 自动阅读停止的原因 */
export type AutoReadStopReason = 'end' | 'stall'

/**
 * 「前进一格」的结果。
 *
 * `ok === false` ⇒ 自动阅读停止（控制器会自动停表）。
 * `reason` 用来区分两种停止：
 *  - `end`   = 真的到末尾了（最后一页 / 最后一章）；
 *  - `stall` = 接章一直失败，熔断停止（内容没长出来）。
 */
export interface AutoReadAdvanceResult {
  ok: boolean
  reason?: AutoReadStopReason
}

/**
 * 把「前进一格」的返回值归一化成 `{ ok, reason }`。
 *
 * 允许传裸 `boolean`（`true` = 还能继续，`false` = 到末尾）：
 * 漫画侧的 `nextAuto()` 就是这个形状。
 */
export function normalizeAutoReadAdvance(
  result: boolean | AutoReadAdvanceResult
): AutoReadAdvanceResult {
  if (typeof result === 'boolean') {
    return result ? { ok: true } : { ok: false, reason: 'end' }
  }
  if (result.ok) return { ok: true }
  return { ok: false, reason: result.reason ?? 'end' }
}

/**
 * 自动阅读的前进决策：算出下一个**逻辑页号**。
 *
 * @returns 下一个逻辑页号；**已到末尾**（或这本书没页）时返回 `null`。
 *
 * ★ 为什么它只看逻辑页号、不看方向：
 * 「下一页」在 `ltr` / `rtl` 下**都是页号 +1**（页号只增不减，见
 * `readerDirection.ts` 的注释）。翻转的是**物理方向**（往左翻还是往右翻），
 * 而物理方向由 `slotOfPage()` 在渲染层负责映射。
 *
 * 于是这个函数**天然与方向无关** ⇒ 自动翻页的方向**不可能反**：
 *  - `ltr`：slot 递增 ⇒ 视觉上往右翻；
 *  - `rtl`：slot 递减 ⇒ 视觉上往左翻（因为 rtl 把第 1 页放在最右，
 *    读序本来就是从右往左）。
 *
 * 两种方向下**读到的页序完全一致**（1 → 2 → 3 → …），只是翻页的
 * 手势方向相反 —— 这正是 rtl 漫画该有的表现。
 *
 * ★ 末页返回 `null`（而不是夹紧到末页）—— 自动阅读到末尾要**停 + 提示**，
 * 绝不越界、绝不切下一本。
 */
export function nextAutoPage(page: number, pageCount: number): number | null {
  // 非有限值按 0 起算：NaN 会一路穿过夹紧运算，最后把 NaN 当成页号传出去
  if (!Number.isFinite(pageCount) || pageCount <= 0) return null
  const safePage = Number.isFinite(page) ? page : 0
  const current = Math.min(Math.max(0, Math.trunc(safePage)), pageCount - 1)
  if (current >= pageCount - 1) return null
  return current + 1
}

/* ─────────────────── 预读下一本的判定（REQ-23.2） ─────────────────── */

/**
 * 当前页之后**还剩几页**（不含当前页）。
 *
 * ```
 *   pageCount = 10, page = 9  ⇒ 0   （正在最后一页）
 *   pageCount = 10, page = 6  ⇒ 3   （还有 7 / 8 / 9 三页）
 * ```
 *
 * 口径与 `nextAutoPage` 完全一致（负数 / 越界都先夹到 `[0, pageCount-1]`）：
 * 两个函数对「当前在第几页」的假设若不一致，预读就会比翻页早/晚一拍。
 */
export function autoReadRemainingPages(page: number, pageCount: number): number {
  if (!Number.isFinite(pageCount) || pageCount <= 0) return 0
  const safePage = Number.isFinite(page) ? page : 0
  const current = Math.min(Math.max(0, Math.trunc(safePage)), pageCount - 1)
  return Math.max(0, pageCount - 1 - current)
}

/**
 * 该不该开始预读下一本（纯函数，便于单测）。
 *
 * `remaining` 用 `autoReadRemainingPages()` 算。阈值默认 3：
 * `remaining = 3/2/1/0` ⇒ 预读；`4/5` ⇒ 还早，不预读。
 *
 * 非有限值 / 负阈值一律 **不预读**：这是增强路径，
 * 「判定不出来」时什么都不做比「乱预读」安全（预读会打 IPC、建页源）。
 */
export function shouldPreload(
  remaining: number,
  threshold: number = AUTO_READ_PRELOAD_REMAINING
): boolean {
  if (!Number.isFinite(remaining) || !Number.isFinite(threshold)) return false
  if (threshold < 0) return false
  return Math.trunc(remaining) <= Math.trunc(threshold)
}

/**
 * 会话队列里的**下一本**（纯函数）。
 *
 * 为什么不是「实时书架顺序里的下一本」：队列在**打开那一刻**就冻结了
 * （`ReadingSession.queue`）。用实时顺序的话，「最近阅读」排序下读完一本
 * 会让它跳到队首，于是「下一本」变成刚读完的这本 —— 形成回环。
 *
 * 返回 `null` 表示：队尾（没有下一本）或当前书不在队列里（无法判断顺序）。
 * 后者返回 `null` 而不是「队列第一个」：乱猜会切到一本毫不相干的书。
 */
export function nextQueueBookId(queue: readonly string[], currentId: string): string | null {
  if (queue.length === 0) return null
  const index = queue.indexOf(currentId)
  if (index < 0) return null
  return queue[index + 1] ?? null
}

/* ───────────────────────── 设置解析（兜底） ───────────────────────── */

/**
 * settings.json 里与自动阅读有关的字段（**全部可选**）。
 *
 * 为什么全部可选：这四个字段的落点（settingsStore / shared ipc / main ipc /
 * appStore）由 UI 侧独占，自动阅读先落地、字段后补。
 * 读取一律走可选链 + 默认值兜底 ⇒ **字段没落地也能跑，落地后自动生效**。
 */
export interface AutoReadPerBookEntry {
  /** 这本书是否启用自动阅读 */
  enabled?: boolean
  /** 这本书的间隔（毫秒） */
  intervalMs?: number
}

export interface AutoReadSettingsSnapshot {
  /** 全局默认开关 */
  autoReadEnabled?: boolean
  /** 漫画翻页间隔（毫秒） */
  autoReadComicIntervalMs?: number
  /** 小说滚动间隔（毫秒） */
  autoReadNovelIntervalMs?: number
  /** 每本覆盖：key = bookId */
  autoReadPerBook?: Record<string, AutoReadPerBookEntry>
}

/**
 * 这本书要不要开自动阅读。
 *
 * 优先级：**每本覆盖 → 全局开关 → false**。
 * 每本条目里只有 `enabled` 是布尔时才生效（`undefined` 视为「没覆盖」，
 * 于是回落到全局，而不是「覆盖成 false」）。
 */
export function resolveAutoReadEnabled(
  settings: AutoReadSettingsSnapshot | null | undefined,
  kind: AutoReadKind,
  bookId: string | null
): boolean {
  void kind
  const perBook = settings?.autoReadPerBook
  if (bookId !== null && perBook !== undefined) {
    const entry = perBook[bookId]
    if (entry !== undefined && typeof entry.enabled === 'boolean') return entry.enabled
  }
  const global = settings?.autoReadEnabled
  if (typeof global === 'boolean') return global
  return false
}

/**
 * 这本书的自动阅读间隔（毫秒）。
 *
 * 优先级：**每本覆盖 → 对应类型的全局值 → 类型默认值**。
 */
export function resolveAutoReadInterval(
  settings: AutoReadSettingsSnapshot | null | undefined,
  kind: AutoReadKind,
  bookId: string | null
): number {
  const fallback = autoReadDefaultIntervalMs(kind)
  const perBook = settings?.autoReadPerBook
  if (bookId !== null && perBook !== undefined) {
    const entry = perBook[bookId]
    if (entry !== undefined && typeof entry.intervalMs === 'number') {
      return alignAutoReadInterval(entry.intervalMs, fallback)
    }
  }
  const kindValue =
    kind === 'novel' ? settings?.autoReadNovelIntervalMs : settings?.autoReadComicIntervalMs
  if (typeof kindValue === 'number') {
    return alignAutoReadInterval(kindValue, fallback)
  }
  return fallback
}

/* ───────────────────────────── 控制器 ───────────────────────────── */

export interface AutoReadState {
  /** 功能开关（来自 settings / 每本覆盖） */
  enabled: boolean
  /** 当前间隔（毫秒） */
  intervalMs: number
  /** 距离下一次触发还有多少毫秒；暂停时保留暂停瞬间的值 */
  remainingMs: number
  /** 定时器是否在跑 */
  running: boolean
}

export type AutoReadListener = (state: AutoReadState) => void

export interface AutoReadControllerOptions {
  /** 取当前间隔（毫秒）；每次触发前都会重读，用户改间隔能立刻生效 */
  getIntervalMs(): number
  /** 功能是否开启；关着的时候 `start()` 不会起表 */
  isEnabled(): boolean
  /**
   * 触发回调。
   *
   * @returns `false` 表示「已到末尾」—— 控制器会自动停止。
   */
  onTick(): boolean
  /** 状态变化回调（UI 用来刷新倒计时 / 按钮态） */
  onStateChange?(state: AutoReadState): void
  /** 注入时钟（测试用） */
  now?(): number
  /** 注入定时器（测试用） */
  setTimer?(fn: () => void, ms: number): unknown
  /** 注入定时器清理（测试用） */
  clearTimer?(handle: unknown): void
}

export interface AutoReadController {
  /** 起表（已开启才有效） */
  start(): void
  /** 停表，保留剩余时间 */
  pause(): void
  /** 起表 / 停表 */
  toggle(): void
  /**
   * **重建时间网格**：把下一拍改成「现在 + 一个完整间隔」。
   *
   * 用在两处，都是「不能让旧网格继续走」的场合：
   *  - **无缝切书**（REQ-23.3）：切书要花几十到几百毫秒，
   *    旧网格若在此期间到期，会拿**旧书**的进度再推进一拍
   *    ⇒ 新书第一拍只隔了几十毫秒，甚至直接连跳两页；
   *  - 任何「外部状态整体换了」的时刻（切换内容源等）。
   *
   * 与 `pause() + start()` 的区别：它不改变 `running`，
   * 不会让 UI 闪一下「已暂停」，也不要求功能处于开启状态。
   */
  resync(): void
  /** 用户手动操作 ⇒ 立即停表并清零剩余时间（**不会自动恢复**） */
  notifyUserAction(): void
  /** 定时器是否在跑 */
  isRunning(): boolean
  /** 当前状态快照 */
  getState(): AutoReadState
  /** 彻底销毁（切书 / 退出阅读器 / 失焦 / 休眠） */
  dispose(): void
}

/**
 * 定时器宿主。
 *
 * core 是零 DOM / 零 Node 的，`setTimeout` 在两边都是「全局函数」而不是
 * 某个命名空间的成员 —— 所以这里用结构化类型接，不直接引用 DOM 类型。
 * 运行时用的是 `globalThis` 上真实存在的那个（浏览器 / Node 都有）。
 */
interface TimerHost {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

function resolveTimerHost(): TimerHost {
  const host = globalThis as unknown as Partial<TimerHost>
  // 先取成 const：typeof 收窄对 const 有效，闭包里也能保持（对属性不成立）
  const set = host.setTimeout
  const clear = host.clearTimeout
  return {
    setTimeout: typeof set === 'function' ? (fn, ms) => set(fn, ms) : () => -1,
    clearTimeout: typeof clear === 'function' ? (handle) => clear(handle) : () => undefined
  }
}

/**
 * 创建自动阅读控制器。
 *
 * 时间模型（见文件头）：
 * - `nextDueAt` = 理想触发时刻（时间戳网格）；
 * - 每次 tick 用 `now()` 与网格比对，早到就重排、迟到就沿网格前移；
 * - 因此「定时器被推迟」不会让实际间隔越走越偏。
 */
export function createAutoReadController(options: AutoReadControllerOptions): AutoReadController {
  const host = resolveTimerHost()
  const now = options.now ?? ((): number => Date.now())
  const setTimer = options.setTimer ?? host.setTimeout
  const clearTimer = options.clearTimer ?? host.clearTimeout

  let running = false
  let disposed = false
  let timer: unknown = null
  /** 当前间隔（毫秒），已归一化 */
  let intervalMs = alignAutoReadInterval(options.getIntervalMs())
  /** 理想触发时刻 */
  let nextDueAt = 0
  /** 暂停瞬间的剩余毫秒 */
  let pausedRemainingMs = 0

  function clearTimerHandle(): void {
    if (timer !== null) {
      clearTimer(timer)
      timer = null
    }
  }

  function snapshot(): AutoReadState {
    return {
      enabled: options.isEnabled(),
      intervalMs,
      remainingMs: running ? Math.max(0, nextDueAt - now()) : pausedRemainingMs,
      running
    }
  }

  function emit(): void {
    options.onStateChange?.(snapshot())
  }

  function schedule(delayMs: number): void {
    clearTimerHandle()
    timer = setTimer(
      () => {
        timer = null
        onTimer()
      },
      Math.max(0, Math.round(delayMs))
    )
  }

  function onTimer(): void {
    if (disposed || !running) return
    const t = now()

    // 早到：按差值重排（提前触发不累积误差）
    if (t < nextDueAt - 1) {
      schedule(nextDueAt - t)
      return
    }

    // 用户可能在运行期间改了间隔：改了就在**这一拍**生效，
    // 网格从「现在」重新排（下一拍 = 现在 + 新间隔）。
    const requested = alignAutoReadInterval(options.getIntervalMs(), intervalMs)
    if (requested !== intervalMs) {
      intervalMs = requested
      nextDueAt = t
    }

    const keepGoing = options.onTick()

    if (!keepGoing) {
      running = false
      pausedRemainingMs = 0
      emit()
      return
    }

    // 下一拍 = 网格 + 间隔。
    // 若系统时间落后太多（休眠 / 长时间节流），**跳过漏掉的拍**而不是补发 ——
    // 补发会在恢复瞬间连翻好几页。
    let due = nextDueAt + intervalMs
    if (due <= t) {
      const missed = Math.floor((t - nextDueAt) / intervalMs) + 1
      due = nextDueAt + missed * intervalMs
    }
    nextDueAt = due
    schedule(Math.max(0, due - now()))
    emit()
  }

  function start(): void {
    if (disposed) return
    // 功能没开就不起表（UI 的开关状态是唯一的真相来源）
    if (!options.isEnabled()) return
    if (running) return
    running = true
    // 非有限值退回**上一次**的间隔（而不是漫画默认值）——
    // 小说用 5.0s 起步，退回 3.0s 会静默改掉用户的设定。
    intervalMs = alignAutoReadInterval(options.getIntervalMs(), intervalMs)
    const t = now()
    /*
     * 暂停→继续要接着剩下的时间走。
     *
     * `pause()` 把「离下一拍还有多久」存进 `pausedRemainingMs`，状态契约里
     * `remainingMs` 也写着「暂停时保留暂停瞬间的值」；以前 `start()` 直接排
     * 一个完整间隔，用户暂停 4.9s 再点继续就得重新等 5s —— 与契约相反。
     * 只有剩余值落在 (0, intervalMs] 才采信（首次起表 / resync 后是 intervalMs，
     * 停太久导致剩余 > 新间隔时按新间隔起）。
     */
    const resumeMs =
      pausedRemainingMs > 0 && pausedRemainingMs <= intervalMs ? pausedRemainingMs : intervalMs
    nextDueAt = t + resumeMs
    pausedRemainingMs = resumeMs
    schedule(resumeMs)
    emit()
  }

  function pause(): void {
    if (!running) return
    pausedRemainingMs = Math.max(0, nextDueAt - now())
    running = false
    clearTimerHandle()
    emit()
  }

  function toggle(): void {
    if (running) pause()
    else start()
  }

  /**
   * 重建时间网格：下一拍 = 现在 + 一个完整间隔。
   *
   * 不改变 `running`，因此不会让 UI 闪一下「已暂停」；
   * 也不看 `isEnabled()` —— 它是「把表对准」，不是「起表」。
   * 停表状态下顺手把「暂停剩余时间」也补成完整间隔：
   * 之后若用户点「恢复」，得到的是完整的一拍，而不是切书前剩下的零头。
   */
  function resync(): void {
    if (disposed) return
    intervalMs = alignAutoReadInterval(options.getIntervalMs(), intervalMs)
    pausedRemainingMs = intervalMs
    if (!running) {
      emit()
      return
    }
    const t = now()
    nextDueAt = t + intervalMs
    schedule(intervalMs)
    emit()
  }

  function notifyUserAction(): void {
    // 用户接管 ⇒ 立即停表，且**不自动恢复**（必须显式点「恢复」）
    if (running) {
      running = false
      clearTimerHandle()
    }
    pausedRemainingMs = 0
    emit()
  }

  function dispose(): void {
    disposed = true
    running = false
    clearTimerHandle()
  }

  return {
    start,
    pause,
    toggle,
    resync,
    notifyUserAction,
    isRunning: () => running,
    getState: snapshot,
    dispose
  }
}
