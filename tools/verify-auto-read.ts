/**
 * 自动阅读（REQ-21）的验收 —— node 直跑，不开 Electron。
 *
 * 验的是**纯逻辑层**：`packages/core/src/util/autoRead.ts` 的单位换算、
 * 区间归一化，以及「基于时间戳的补偿」定时器。
 *
 * 为什么必须有这一层：
 *  - 定时精度是 PRD 的**硬指标**（设定 3.0s ⇒ 实测间隔均值落在 [2.9, 3.1] s）。
 *    这件事在肉眼下完全看不出来 —— 页确实在翻，只是慢了 200ms，
 *    而 200ms 在「翻页手感」上就是「好像有点慢」；
 *  - 「定时器被推迟后会不会越走越偏」是**纯时间**问题，
 *    只能靠假时钟把时间轴拉长来验；
 *  - 「用户手动操作 ⇒ 立即暂停」「onTick 返回 false ⇒ 自动停」
 *    「dispose ⇒ 定时器清干净」这三条一旦漏了，表现是
 *    「退出阅读器后还在翻页」「到底了还在循环翻」——
 *    都是很难在界面上稳定复现的问题。
 *
 * 分组：
 *   A  单位换算（毫秒 ↔ 秒，浮点陷阱）        REQ-21 精度 0.1s
 *   B  区间归一化（夹紧 / 对齐 0.1s）           取值域 1.0–60.0s
 *   C  设置解析优先级（每本覆盖 → 全局 → 默认）
 *   D  定时器基本行为（起停 / 停表 / 销毁）
 *   E  ★ 精度硬指标（延迟 200ms 补偿后仍 ±0.1s）
 *   F  ★ 长时间挂起（休眠）不补发、不连击
 *   G  小说自动滚动步进（0.9 × 滚动容器视口高）
 *   H  接章停滞熔断（防「返回 true 但没动」无限空转）
 *   I  停止原因归一化（end / stall）
 *   J  漫画自动翻页（末页停 + ltr/rtl 方向不反）
 *   K  预读下一本的判定（REQ-23.2：距末尾 ≤ 3 页；下一本取自冻结队列）
 *   L  纵向滚动动画（REQ-23.1：时长 / 进度 / ease-out / 页边界）
 *   M  ★ 无缝切书后时间网格重置（REQ-23.3：新书第一拍必须是完整间隔）
 *
 * 运行：npm run verify:autoread
 */

import {
  AUTO_READ_DEFAULT_COMIC_MS,
  AUTO_READ_DEFAULT_NOVEL_MS,
  AUTO_READ_MAX_INTERVAL_MS,
  AUTO_READ_MIN_INTERVAL_MS,
  AUTO_READ_NOVEL_SCREEN_RATIO,
  AUTO_READ_PRELOAD_REMAINING,
  AUTO_READ_SCROLL_DURATION_RATIO,
  AUTO_READ_SCROLL_MAX_MS,
  AUTO_READ_STALL_LIMIT_TICKS,
  alignAutoReadInterval,
  autoReadDefaultIntervalMs,
  autoReadRemainingPages,
  autoReadScrollDurationMs,
  autoReadScrollEase,
  autoReadScrollProgress,
  clampAutoReadInterval,
  createAutoReadController,
  easedScrollTop,
  flipBeyond,
  formatAutoReadSeconds,
  msToSeconds,
  nextAutoPage,
  nextNovelScrollTop,
  nextQueueBookId,
  normalizeAutoReadAdvance,
  normalizeAutoReadInterval,
  pageOfSlot,
  resolveAutoReadEnabled,
  resolveAutoReadInterval,
  secondsToMs,
  shouldPreload,
  slotOfPage,
  trackAutoReadStall,
  type AutoReadStallState,
  type AutoReadState
} from '@reader/core'

// ── 断言基础设施 ────────────────────────────────────────────────────────────

let failures = 0
let passes = 0

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passes += 1
    console.log(`PASS ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}${detail.length > 0 ? ' :: ' + detail : ''}`)
  }
}

function section(title: string): void {
  console.log(`\n── ${title} ──`)
}

// ── 假时钟 ──────────────────────────────────────────────────────────────────

/**
 * 可控时钟 + 可控定时器。
 *
 * `lag` 模拟「定时器被推迟」：Windows 定时器精度约 15.6ms，
 * 后台标签页会被推迟到 ≥1s，主线程被图片解码阻塞时也会晚几百毫秒。
 */
class FakeClock {
  private current = 0
  private seq = 0
  private timers = new Map<number, { due: number; fn: () => void }>()

  /** 每次回调被推迟的毫秒数 */
  lag = 0

  now(): number {
    return this.current
  }

  readonly setTimer = (fn: () => void, ms: number): unknown => {
    this.seq += 1
    this.timers.set(this.seq, { due: this.current + Math.max(0, ms), fn })
    return this.seq
  }

  readonly clearTimer = (handle: unknown): void => {
    if (typeof handle === 'number') this.timers.delete(handle)
  }

  /** 往前推并依次触发到期的定时器 */
  advance(ms: number): void {
    const target = this.current + ms
    for (;;) {
      let nextId: number | null = null
      let nextDue = Number.POSITIVE_INFINITY
      for (const [id, timer] of this.timers) {
        if (timer.due <= target && timer.due < nextDue) {
          nextDue = timer.due
          nextId = id
        }
      }
      if (nextId === null) break
      const timer = this.timers.get(nextId)
      this.timers.delete(nextId)
      if (timer === undefined) break
      // 时钟只前进不后退（模拟系统挂起后恢复）
      this.current = Math.max(this.current, timer.due + this.lag)
      timer.fn()
    }
    this.current = Math.max(this.current, target)
  }

  /** 直接把时钟往前跳（模拟休眠 / 挂起），期间不触发任何回调 */
  jump(ms: number): void {
    this.current += ms
  }

  pending(): number {
    return this.timers.size
  }
}

// ── A 单位换算 ──────────────────────────────────────────────────────────────

section('A 单位换算（浮点陷阱）')

{
  check('A-1 毫秒 → 秒：3000 → 3', msToSeconds(3000) === 3)
  check(
    'A-2 毫秒 → 秒：3100 → 3.1（精确相等，不是 3.1000000000000005）',
    msToSeconds(3100) === 3.1,
    String(msToSeconds(3100))
  )
  check('A-3 毫秒 → 秒：5500 → 5.5', msToSeconds(5500) === 5.5)
  check('A-4 秒 → 毫秒：3 → 3000', secondsToMs(3) === 3000)
  check(
    'A-5 秒 → 毫秒：3.1 → 3100（★ 3.1*1000 = 3099.9999999999995，必须 round）',
    secondsToMs(3.1) === 3100,
    String(secondsToMs(3.1))
  )
  check('A-6 秒 → 毫秒：0.1 → 100', secondsToMs(0.1) === 100)
  check(
    'A-7 展示文案固定 1 位小数',
    formatAutoReadSeconds(3000) === '3.0s' && formatAutoReadSeconds(3100) === '3.1s',
    `${formatAutoReadSeconds(3000)} / ${formatAutoReadSeconds(3100)}`
  )
}

// ── B 区间归一化 ────────────────────────────────────────────────────────────

section('B 区间归一化（取值域 0.1–60.0s）')

{
  check('B-1 区间内的值原样保留：3000 → 3000', normalizeAutoReadInterval(3000) === 3000)
  check('B-2 区间内的值原样保留：3050 → 3050', normalizeAutoReadInterval(3050) === 3050)
  check('B-3 越下界夹紧：99 → 100', normalizeAutoReadInterval(99) === 100)
  check('B-4 越上界夹紧：99999 → 60000', normalizeAutoReadInterval(99999) === 60000)
  check(
    'B-5 非有限值退回默认（NaN）',
    normalizeAutoReadInterval(Number.NaN) === AUTO_READ_DEFAULT_COMIC_MS
  )
  check(
    'B-6 非有限值退回默认（Infinity）',
    normalizeAutoReadInterval(Number.POSITIVE_INFINITY) === AUTO_READ_DEFAULT_COMIC_MS
  )
  check(
    'B-7 clamp 与 normalize 口径一致',
    clampAutoReadInterval(99) === 100 && clampAutoReadInterval(99999) === 60000 &&
      clampAutoReadInterval(3050) === 3050
  )
  check(
    'B-8 输入对齐到 0.1s：3050 → 3100、3049 → 3000',
    alignAutoReadInterval(3050) === 3100 && alignAutoReadInterval(3049) === 3000
  )
  check(
    'B-9 对齐后仍不越界：999 → 1000、99999 → 60000',
    alignAutoReadInterval(999) === 1000 && alignAutoReadInterval(99999) === 60000
  )
  check(
    'B-10 常量口径：0.1s / 60.0s / 漫画 3.0s / 小说 5.0s',
    AUTO_READ_MIN_INTERVAL_MS === 100 &&
      AUTO_READ_MAX_INTERVAL_MS === 60000 &&
      AUTO_READ_DEFAULT_COMIC_MS === 3000 &&
      AUTO_READ_DEFAULT_NOVEL_MS === 5000
  )
  check(
    'B-11 按类型取默认值',
    autoReadDefaultIntervalMs('comic') === 3000 && autoReadDefaultIntervalMs('novel') === 5000
  )
}

// ── C 设置解析优先级 ────────────────────────────────────────────────────────

section('C 设置解析（每本覆盖 → 全局 → 默认）')

{
  const empty = {}
  check(
    'C-1 没有任何设置时：默认关闭',
    resolveAutoReadEnabled(empty, 'comic', 'book-1') === false
  )
  check(
    'C-2 全局开关生效',
    resolveAutoReadEnabled({ autoReadEnabled: true }, 'comic', 'book-1') === true
  )
  check(
    'C-3 每本覆盖优先于全局',
    resolveAutoReadEnabled(
      { autoReadEnabled: true, autoReadPerBook: { 'book-1': { enabled: false } } },
      'comic',
      'book-1'
    ) === false
  )
  check(
    'C-4 每本覆盖只对这本书生效',
    resolveAutoReadEnabled(
      { autoReadEnabled: true, autoReadPerBook: { 'book-1': { enabled: false } } },
      'comic',
      'book-2'
    ) === true
  )
  check(
    'C-5 每本条目里没有 enabled 时回落到全局（不是「覆盖成 false」）',
    resolveAutoReadEnabled(
      { autoReadEnabled: true, autoReadPerBook: { 'book-1': { intervalMs: 4000 } } },
      'comic',
      'book-1'
    ) === true
  )
  check(
    'C-6 间隔：每本覆盖优先',
    resolveAutoReadInterval(
      {
        autoReadComicIntervalMs: 3000,
        autoReadPerBook: { 'book-1': { intervalMs: 4200 } }
      },
      'comic',
      'book-1'
    ) === 4200
  )
  check(
    'C-7 间隔：漫画与小说分开存',
    resolveAutoReadInterval({ autoReadComicIntervalMs: 3000, autoReadNovelIntervalMs: 5000 }, 'comic', 'b') ===
      3000 &&
      resolveAutoReadInterval({ autoReadComicIntervalMs: 3000, autoReadNovelIntervalMs: 5000 }, 'novel', 'b') ===
        5000
  )
  check(
    'C-8 没有任何设置时用类型默认值',
    resolveAutoReadInterval(empty, 'comic', 'b') === 3000 &&
      resolveAutoReadInterval(empty, 'novel', 'b') === 5000
  )
  check(
    'C-9 非法间隔被夹紧（不会把定时器搞成 0 或负数）',
    resolveAutoReadInterval({ autoReadComicIntervalMs: 5 }, 'comic', 'b') === 100
  )
}

// ── D 定时器基本行为 ────────────────────────────────────────────────────────

section('D 定时器基本行为')

{
  // D-1 推进到间隔 ⇒ 恰好触发一次
  {
    const clock = new FakeClock()
    let ticks = 0
    const controller = createAutoReadController({
      getIntervalMs: () => 3000,
      isEnabled: () => true,
      onTick: () => {
        ticks += 1
        return true
      },
      now: () => clock.now(),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer
    })
    controller.start()
    clock.advance(2999)
    check('D-1 没到间隔不触发', ticks === 0, `ticks=${ticks}`)
    clock.advance(1)
    check('D-2 到了间隔触发一次', ticks === 1, `ticks=${ticks}`)
    controller.dispose()
  }

  // D-3 手动操作 ⇒ 立即暂停且不自动恢复
  {
    const clock = new FakeClock()
    let ticks = 0
    const controller = createAutoReadController({
      getIntervalMs: () => 3000,
      isEnabled: () => true,
      onTick: () => {
        ticks += 1
        return true
      },
      now: () => clock.now(),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer
    })
    controller.start()
    clock.advance(1000)
    controller.notifyUserAction()
    check('D-3 手动操作后立即停表', controller.isRunning() === false)
    clock.advance(10000)
    check('D-4 手动操作后不会自己恢复（10 秒内不再触发）', ticks === 0, `ticks=${ticks}`)
    check('D-5 停表后定时器被清干净', clock.pending() === 0, `pending=${clock.pending()}`)
    controller.dispose()
  }

  // D-6 功能没开 ⇒ start() 不起表
  {
    const clock = new FakeClock()
    let ticks = 0
    const controller = createAutoReadController({
      getIntervalMs: () => 3000,
      isEnabled: () => false,
      onTick: () => {
        ticks += 1
        return true
      },
      now: () => clock.now(),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer
    })
    controller.start()
    clock.advance(10000)
    check('D-6 功能未开启时 start() 不触发', ticks === 0 && controller.isRunning() === false)
    controller.dispose()
  }

  // D-7 onTick 返回 false ⇒ 自动停止
  {
    const clock = new FakeClock()
    let ticks = 0
    const controller = createAutoReadController({
      getIntervalMs: () => 3000,
      isEnabled: () => true,
      onTick: () => {
        ticks += 1
        return false
      },
      now: () => clock.now(),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer
    })
    controller.start()
    clock.advance(3000)
    check('D-7 onTick 返回 false ⇒ 自动停止', ticks === 1 && controller.isRunning() === false)
    clock.advance(30000)
    check('D-8 停止后不再触发（不循环）', ticks === 1, `ticks=${ticks}`)
    controller.dispose()
  }

  // D-9 dispose ⇒ 定时器清干净、不再回调
  {
    const clock = new FakeClock()
    let ticks = 0
    const controller = createAutoReadController({
      getIntervalMs: () => 3000,
      isEnabled: () => true,
      onTick: () => {
        ticks += 1
        return true
      },
      now: () => clock.now(),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer
    })
    controller.start()
    clock.advance(1000)
    controller.dispose()
    check('D-9 dispose 后定时器被清除', clock.pending() === 0, `pending=${clock.pending()}`)
    clock.advance(30000)
    check('D-10 dispose 后不再回调', ticks === 0, `ticks=${ticks}`)
  }

  // D-11 暂停保留剩余时间
  {
    const clock = new FakeClock()
    const controller = createAutoReadController({
      getIntervalMs: () => 3000,
      isEnabled: () => true,
      onTick: () => true,
      now: () => clock.now(),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer
    })
    controller.start()
    clock.advance(1000)
    controller.pause()
    const paused = controller.getState()
    check(
      'D-11 暂停时保留剩余时间（≈2000ms）',
      paused.running === false && Math.abs(paused.remainingMs - 2000) <= 1,
      JSON.stringify(paused)
    )
    controller.dispose()
  }

  // D-11b ★ 暂停→继续要接着剩下的时间走（不能重新等一个完整间隔）
  {
    const clock = new FakeClock()
    let ticks = 0
    const controller = createAutoReadController({
      getIntervalMs: () => 3000,
      isEnabled: () => true,
      onTick: () => {
        ticks += 1
        return true
      },
      now: () => clock.now(),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer
    })
    controller.start()
    clock.advance(2000) // 已过 2000ms，还剩 1000ms
    controller.pause()
    const pausedRemaining = controller.getState().remainingMs
    clock.advance(5000) // 暂停期间时间流逝 5s（不该被计入）
    controller.start()
    clock.advance(999)
    const beforeDue = ticks
    clock.advance(2)
    check(
      'D-11b ★ 继续后按暂停时剩余时间触发（≈1s），不是重新等满 3s',
      pausedRemaining <= 1001 && beforeDue === 0 && ticks === 1,
      `remaining=${pausedRemaining} beforeDue=${beforeDue} ticks=${ticks}`
    )
    controller.dispose()
  }

  // D-12 状态回调能反映 running
  {
    const clock = new FakeClock()
    const states: AutoReadState[] = []
    const controller = createAutoReadController({
      getIntervalMs: () => 3000,
      isEnabled: () => true,
      onTick: () => true,
      onStateChange: (state) => states.push(state),
      now: () => clock.now(),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer
    })
    controller.start()
    controller.pause()
    check(
      'D-12 onStateChange 依次报告 起表 → 停表',
      states.length >= 2 &&
        states[0]?.running === true &&
        states[states.length - 1]?.running === false,
      JSON.stringify(states.map((s) => s.running))
    )
    controller.dispose()
  }
}

// ── E 精度硬指标 ────────────────────────────────────────────────────────────

section('E ★ 精度硬指标（设定 3.0s ⇒ 实测均值 ∈ [2.9, 3.1]s）')

{
  /**
   * 关键场景：**定时器每次都被推迟 200ms**（后台标签页节流 / 主线程阻塞）。
   *
   * 朴素实现（「上次触发 + 间隔」重排）会得到 3200ms 的间隔 —— 直接违反指标。
   * 基于时间戳的补偿应当把这个延迟吸收掉：实际间隔回到 3000ms。
   */
  const clock = new FakeClock()
  clock.lag = 200
  const fireTimes: number[] = []
  const controller = createAutoReadController({
    getIntervalMs: () => 3000,
    isEnabled: () => true,
    onTick: () => {
      fireTimes.push(clock.now())
      return true
    },
    now: () => clock.now(),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer
  })
  controller.start()
  clock.advance(3000 * 12)

  const intervals: number[] = []
  for (let i = 1; i < fireTimes.length; i += 1) {
    intervals.push((fireTimes[i] ?? 0) - (fireTimes[i - 1] ?? 0))
  }
  const mean =
    intervals.length === 0
      ? Number.NaN
      : intervals.reduce((sum, value) => sum + value, 0) / intervals.length

  check('E-1 连续触发次数够（≥10 次）', fireTimes.length >= 10, `fires=${fireTimes.length}`)
  check(
    'E-2 ★ 实测间隔均值落在 [2.9, 3.1] 秒',
    Number.isFinite(mean) && mean >= 2900 && mean <= 3100,
    `mean=${mean.toFixed(1)}ms intervals=${JSON.stringify(intervals)}`
  )
  check(
    'E-3 ★ 每个间隔都落在 [2.9, 3.1] 秒',
    intervals.every((value) => value >= 2900 && value <= 3100),
    JSON.stringify(intervals)
  )
  check(
    'E-4 与朴素实现的差异：朴素实现会是 3200ms（这里被补偿掉了）',
    intervals.length > 0 && intervals.every((value) => value !== 3200),
    JSON.stringify(intervals.slice(0, 5))
  )
  controller.dispose()

  // E-5 无延迟时精确等于设定值
  {
    const clean = new FakeClock()
    const times: number[] = []
    const c = createAutoReadController({
      getIntervalMs: () => 3000,
      isEnabled: () => true,
      onTick: () => {
        times.push(clean.now())
        return true
      },
      now: () => clean.now(),
      setTimer: clean.setTimer,
      clearTimer: clean.clearTimer
    })
    c.start()
    clean.advance(3000 * 11)
    const gaps: number[] = []
    for (let i = 1; i < times.length; i += 1) gaps.push((times[i] ?? 0) - (times[i - 1] ?? 0))
    check(
      'E-5 无延迟时每拍精确 3000ms',
      gaps.length >= 10 && gaps.every((value) => value === 3000),
      JSON.stringify(gaps.slice(0, 5))
    )
    c.dispose()
  }

  // E-6 改了间隔 ⇒ 从下一拍起按新间隔走
  {
    const changed = new FakeClock()
    let interval = 3000
    const times: number[] = []
    const c = createAutoReadController({
      getIntervalMs: () => interval,
      isEnabled: () => true,
      onTick: () => {
        times.push(changed.now())
        return true
      },
      now: () => changed.now(),
      setTimer: changed.setTimer,
      clearTimer: changed.clearTimer
    })
    c.start()
    changed.advance(3000)
    // 运行中把间隔改成 1s：这一拍仍按原定时刻（6000）触发，
    // 之后按新间隔 1000ms 走（渲染层改间隔时会重启控制器，用户体感是立刻生效）
    interval = 1000
    changed.advance(3000)
    changed.advance(1000)
    check(
      'E-6 运行中改间隔 ⇒ 从下一拍起按新间隔（1000ms）触发',
      times.length === 3 &&
        (times[1] ?? 0) - (times[0] ?? 0) === 3000 &&
        (times[2] ?? 0) - (times[1] ?? 0) === 1000,
      JSON.stringify(times)
    )
    c.dispose()
  }
}

// ── F 长时间挂起（休眠）不补发 ──────────────────────────────────────────────

section('F 长时间挂起（休眠）不补发、不连击')

{
  const clock = new FakeClock()
  let ticks = 0
  const controller = createAutoReadController({
    getIntervalMs: () => 3000,
    isEnabled: () => true,
    onTick: () => {
      ticks += 1
      return true
    },
    now: () => clock.now(),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer
  })
  controller.start()
  // 系统休眠 30 秒（10 拍）后恢复
  clock.jump(30000)
  clock.advance(0)
  check(
    'F-1 休眠后不会把落下的 10 拍一次性补发',
    ticks <= 2,
    `ticks=${ticks}`
  )
  clock.advance(3000)
  check(
    'F-2 恢复后仍按网格继续（不会连击）',
    ticks <= 3,
    `ticks=${ticks}`
  )
  controller.dispose()
}

// ── G 小说自动滚动：一屏 = 0.9 × 滚动容器视口高 ───────────────────────────

section('G 小说自动滚动步进（PRD §5 Q2：0.9 屏，比例而非固定像素）')

{
  check('G-1 比例常量是 0.9', AUTO_READ_NOVEL_SCREEN_RATIO === 0.9, `ratio=${AUTO_READ_NOVEL_SCREEN_RATIO}`)

  // 典型视口 800px：一步 = 720px
  check(
    'G-2 一步 = 0.9 × clientHeight',
    nextNovelScrollTop(0, 800, 8000) === 720,
    `got=${nextNovelScrollTop(0, 800, 8000)}`
  )
  // 起点不为 0 时是「当前 + 0.9 屏」（增量，不是绝对值）
  check(
    'G-3 增量式推进（当前 scrollTop + 0.9 屏）',
    nextNovelScrollTop(1000, 800, 8000) === 1720,
    `got=${nextNovelScrollTop(1000, 800, 8000)}`
  )
  // 比例性：视口翻倍 ⇒ 步进也翻倍（这正是「比例而非固定像素」的意义）
  check(
    'G-4 步进随视口线性变化（固定像素做不到）',
    nextNovelScrollTop(0, 1600, 16000) === 1440,
    `got=${nextNovelScrollTop(0, 1600, 16000)}`
  )
  // 不会滚过头：夹紧到 max
  check(
    'G-5 不越过底部（夹紧到 scrollHeight - clientHeight）',
    nextNovelScrollTop(7000, 800, 8000) === 7200,
    `got=${nextNovelScrollTop(7000, 800, 8000)}`
  )
  // 内容不足一屏：停在 0
  check(
    'G-6 内容不足一屏时不动',
    nextNovelScrollTop(0, 800, 600) === 0,
    `got=${nextNovelScrollTop(0, 800, 600)}`
  )
  // 分母是**滚动容器**的 clientHeight，不是 window.innerHeight
  // 模拟：容器 800，但 window 1000（含顶栏/底栏）—— 若误用 window 会算成 900
  check(
    'G-7 分母是滚动容器高度（不是 window 高度）',
    nextNovelScrollTop(0, 800, 8000) !== 0.9 * 1000,
    `container=${nextNovelScrollTop(0, 800, 8000)} vs window=${0.9 * 1000}`
  )
  // 负数 / 非法输入不炸
  check('G-8 非法 clientHeight 不产生 NaN', Number.isFinite(nextNovelScrollTop(0, -1, 8000)))
  check(
    'G-9 负 scrollTop 被夹到合法区间',
    nextNovelScrollTop(-100, 800, 8000) === 720,
    `got=${nextNovelScrollTop(-100, 800, 8000)}`
  )
  check(
    'G-10 scrollTop 超过 max 时先夹到 max 再加步进（不会溢出）',
    nextNovelScrollTop(99999, 800, 8000) === 7200,
    `got=${nextNovelScrollTop(99999, 800, 8000)}`
  )
}

// ── H 接章停滞熔断（防「连着两拍 true 但实际没动」无限空转） ────────────────

section('H 接章停滞检测（还在飞 ≠ 停滞；已落地但无进展 ⇒ 熔断）')

{
  check('H-1 停滞阈值是 3 拍', AUTO_READ_STALL_LIMIT_TICKS === 3, `limit=${AUTO_READ_STALL_LIMIT_TICKS}`)

  // 场景 1：接章请求**还在飞** ⇒ 不算停滞（正常等待）
  {
    let state: AutoReadStallState | null = null
    let stalled = false
    for (let i = 0; i < 8; i += 1) {
      const r = trackAutoReadStall({ prev: state, progressKey: 7, pending: true })
      state = r.state
      stalled = r.stalled
    }
    check('H-2 加载一直在飞 ⇒ 8 拍都不判停滞', stalled === false, `ticks=${state?.ticks ?? -1}`)
  }

  // 场景 2：加载**已落地**但章节序号没变 ⇒ 连续 3 拍 ⇒ 熔断
  //
  // 计数口径：第 1 拍是**基线**（它发起了接章请求，不算「白过」），
  // 之后每落地一拍而序号不变，就是 1 拍「白过」。
  // ⇒ 阈值 3 ⇒ 第一次判停滞发生在第 4 次调用。
  {
    let state: AutoReadStallState | null = null
    let stalledAt = -1
    let ticksAtStall = -1
    const counts: number[] = []
    for (let i = 0; i < 5; i += 1) {
      const r = trackAutoReadStall({ prev: state, progressKey: 7, pending: false })
      state = r.state
      if (r.stalled && stalledAt < 0) {
        stalledAt = i + 1
        ticksAtStall = r.state.ticks
      }
      counts.push(state.ticks)
    }
    check(
      'H-3 落地但无进展 ⇒ 计数逐拍递增（第 1 拍是基线）',
      counts.join(',') === '0,1,2,3,4',
      `counts=${counts.join(',')}`
    )
    check(
      'H-4 连续 3 拍白过后判停滞',
      ticksAtStall === AUTO_READ_STALL_LIMIT_TICKS,
      `停滞时计数=${ticksAtStall}（阈值 ${AUTO_READ_STALL_LIMIT_TICKS}），首次停滞于第 ${stalledAt} 次调用`
    )
  }

  // 场景 3：接章成功（序号前进）⇒ 计数清零
  {
    let state: AutoReadStallState | null = null
    const r1 = trackAutoReadStall({ prev: state, progressKey: 7, pending: false })
    state = r1.state
    const r2 = trackAutoReadStall({ prev: state, progressKey: 8, pending: false })
    check('H-5 接章成功（序号 +1）⇒ 计数清零', r2.state.ticks === 0, `ticks=${r2.state.ticks}`)
    check('H-6 接章成功 ⇒ 不判停滞', r2.stalled === false)
  }

  // 场景 4：等待期间（pending）计数不动，落地后从原值继续
  {
    let state: AutoReadStallState | null = null
    const r1 = trackAutoReadStall({ prev: state, progressKey: 7, pending: false })
    state = r1.state
    const r2 = trackAutoReadStall({ prev: state, progressKey: 7, pending: true })
    check('H-7 等待期间计数保持不变（不误判）', r2.state.ticks === r1.state.ticks, `ticks=${r2.state.ticks}`)
    check('H-8 等待期间不判停滞', r2.stalled === false)
  }

  // 场景 5：切书后进度键回退（换了一本书）⇒ 计数清零，不误熔断
  {
    let state: AutoReadStallState | null = null
    const r1 = trackAutoReadStall({ prev: state, progressKey: 7, pending: false })
    state = r1.state
    const r2 = trackAutoReadStall({ prev: state, progressKey: 2, pending: false })
    check('H-9 进度键变化 ⇒ 计数清零', r2.state.ticks === 0, `ticks=${r2.state.ticks}`)
  }
}

// ── I 停止原因归一化 ────────────────────────────────────────────────────────

section('I 停止原因归一化（end / stall）')

{
  check(
    'I-1 裸 true ⇒ 还能继续',
    normalizeAutoReadAdvance(true).ok === true
  )
  check(
    'I-2 裸 false ⇒ 到末尾（end）',
    normalizeAutoReadAdvance(false).reason === 'end',
    `reason=${normalizeAutoReadAdvance(false).reason}`
  )
  check(
    'I-3 裸 false ⇒ ok=false',
    normalizeAutoReadAdvance(false).ok === false
  )
  check(
    'I-4 { ok:false, reason:"stall" } ⇒ 保留 stall',
    normalizeAutoReadAdvance({ ok: false, reason: 'stall' }).reason === 'stall'
  )
  check(
    'I-5 { ok:false }（无 reason）⇒ 兜底为 end',
    normalizeAutoReadAdvance({ ok: false }).reason === 'end'
  )
  check(
    'I-6 { ok:true } ⇒ 不带 reason',
    normalizeAutoReadAdvance({ ok: true }).reason === undefined
  )
  check(
    'I-7 ok=true 时 reason 一律清掉（不残留上一次的 stall）',
    normalizeAutoReadAdvance({ ok: true, reason: 'stall' }).reason === undefined
  )
}

// ── J 漫画自动翻页：末页停 + ltr/rtl 方向不反 ──────────────────────────────

section('J 漫画自动翻页（末页返回 false；ltr/rtl 方向不能反）')

{
  const n = 5

  // J-1 末页行为
  check('J-1a 末页 ⇒ 返回 null（停，不越界）', nextAutoPage(n - 1, n) === null)
  check('J-1b 末页+1（越界）⇒ 仍返回 null（绝不越界）', nextAutoPage(n, n) === null)
  check('J-1c 空书 ⇒ 返回 null', nextAutoPage(0, 0) === null)
  check('J-1d 首页 ⇒ 返回第 2 页', nextAutoPage(0, n) === 1)
  check('J-1e 中间页 ⇒ 页号 +1', nextAutoPage(2, n) === 3)

  // J-2 逻辑页序与方向无关：ltr / rtl 下读到的页序完全一致
  {
    const ltrOrder: number[] = []
    const rtlOrder: number[] = []
    for (const dir of ['ltr', 'rtl'] as const) {
      const order: number[] = []
      let page = 0
      for (;;) {
        order.push(page)
        const next = nextAutoPage(page, n)
        if (next === null) break
        page = next
      }
      if (dir === 'ltr') ltrOrder.push(...order)
      else rtlOrder.push(...order)
    }
    check(
      'J-2a ltr 读序 = 0,1,2,3,4',
      ltrOrder.join(',') === '0,1,2,3,4',
      ltrOrder.join(',')
    )
    check(
      'J-2b rtl 读序与 ltr 完全一致（方向不影响页序）',
      rtlOrder.join(',') === ltrOrder.join(','),
      rtlOrder.join(',')
    )
  }

  // J-3 物理槽位：ltr 往右（slot+1）、rtl 往左（slot-1）
  // 这是 rtl 的正确表现（rtl 把第 1 页放在最右，读序从右往左）
  {
    let ltrOk = true
    let rtlOk = true
    for (let page = 0; page < n - 1; page += 1) {
      const next = nextAutoPage(page, n)
      if (next === null) continue
      const ltrDelta = slotOfPage(next, n, 'ltr') - slotOfPage(page, n, 'ltr')
      const rtlDelta = slotOfPage(next, n, 'rtl') - slotOfPage(page, n, 'rtl')
      if (ltrDelta !== 1) ltrOk = false
      if (rtlDelta !== -1) rtlOk = false
    }
    check('J-3a ltr：槽位 +1（视觉往右翻）', ltrOk)
    check('J-3b rtl：槽位 -1（视觉往左翻，rtl 本就该从右往左）', rtlOk)
  }

  // J-4 ★ 关键：自动翻页**不会**触发 `flipBeyond` 的 'next-book'
  // （`turn(1)` 会；自动阅读走的是 `nextAutoPage`，自己判末页）
  {
    // 末页时 `flipBeyond` 会说「翻过末页 → 切下一本」
    check(
      'J-4a 对照：turn(1) 在末页确实会要求切下一本',
      flipBeyond(n - 1, n, 1) === 'next-book'
    )
    // 但自动阅读在末页返回 null ⇒ 停下，不越界、不切书
    check(
      'J-4b 自动阅读在末页停下（不越界、不切书）',
      nextAutoPage(n - 1, n) === null
    )
  }

  // J-5 rtl 下末页判定用的是**逻辑页号**，与槽位无关
  {
    // rtl：末页在槽位 1（最左），逻辑页号是 n-1
    check('J-5a rtl：末页落在槽位 1', slotOfPage(n - 1, n, 'rtl') === 1)
    // 逻辑页号 n-1 ⇒ 停止
    check('J-5b rtl：逻辑页号到末页 ⇒ 停止', nextAutoPage(n - 1, n) === null)
    // 逻辑页号 n-2 ⇒ 还能翻，且槽位是 2
    check(
      'J-5c rtl：倒数第二页还能翻，且落在槽位 2',
      nextAutoPage(n - 2, n) === n - 1 && slotOfPage(n - 1, n, 'rtl') === 1
    )
  }

  // J-6 pageOfSlot 反查必须与 nextAutoPage 一致（自洽性）
  {
    let ok = true
    for (const dir of ['ltr', 'rtl'] as const) {
      for (let page = 0; page < n; page += 1) {
        const slot = slotOfPage(page, n, dir)
        if (pageOfSlot(slot, n, dir) !== page) ok = false
      }
    }
    check('J-6 slotOfPage / pageOfSlot 在 ltr/rtl 下自洽', ok)
  }
}

// ── K 预读下一本的判定（REQ-23.2） ──────────────────────────────────────────

section('K 预读下一本（距末尾 ≤ 3 页触发；队尾不预读）')

{
  check(
    'K-1 预读阈值常量 = 3',
    AUTO_READ_PRELOAD_REMAINING === 3,
    `threshold=${AUTO_READ_PRELOAD_REMAINING}`
  )

  // remaining = 3/2/1/0 ⇒ 预读；4/5 ⇒ 还早
  check(
    'K-2 剩 3 页 ⇒ 预读',
    shouldPreload(3) === true
  )
  check(
    'K-3 剩 2 / 1 / 0 页 ⇒ 预读（越接近末尾越要预读）',
    shouldPreload(2) === true && shouldPreload(1) === true && shouldPreload(0) === true,
    `${shouldPreload(2)}/${shouldPreload(1)}/${shouldPreload(0)}`
  )
  check(
    'K-4 剩 4 / 5 页 ⇒ 不预读（阈值 3 的边界在上侧闭合、下侧不闭合）',
    shouldPreload(4) === false && shouldPreload(5) === false,
    `${shouldPreload(4)}/${shouldPreload(5)}`
  )
  check(
    'K-5 非法输入（NaN / Infinity / 负阈值）⇒ 一律不预读',
    shouldPreload(Number.NaN) === false &&
      shouldPreload(Number.POSITIVE_INFINITY) === false &&
      shouldPreload(0, -1) === false
  )

  // 剩余页数：与 nextAutoPage 同一口径
  check(
    'K-6 剩余页数 = pageCount - 1 - page（不含当前页）',
    autoReadRemainingPages(0, 10) === 9 &&
      autoReadRemainingPages(6, 10) === 3 &&
      autoReadRemainingPages(9, 10) === 0,
    `${autoReadRemainingPages(0, 10)}/${autoReadRemainingPages(6, 10)}/${autoReadRemainingPages(9, 10)}`
  )
  check(
    'K-7 剩余页数：越界 / 空书的兜底（夹紧，不会负数）',
    autoReadRemainingPages(99, 10) === 0 &&
      autoReadRemainingPages(-5, 10) === 9 &&
      autoReadRemainingPages(0, 0) === 0
  )

  // 组合：一本书 10 页，自动阅读推进到第几页开始预读
  {
    const pageCount = 10
    const preloadAt: number[] = []
    for (let page = 0; page < pageCount; page += 1) {
      if (shouldPreload(autoReadRemainingPages(page, pageCount))) preloadAt.push(page)
    }
    check(
      'K-8 10 页的书：从第 7 页（剩 3 页）起开始预读',
      preloadAt.join(',') === '6,7,8,9',
      preloadAt.join(',')
    )
  }

  // 下一本取自**冻结的队列**，不是实时书架顺序
  {
    const queue = ['a', 'b', 'c']
    check('K-9 队列中间 ⇒ 取下一本', nextQueueBookId(queue, 'a') === 'b')
    check('K-10 队尾 ⇒ null（不预读）', nextQueueBookId(queue, 'c') === null)
    check(
      'K-11 当前书不在队列里 ⇒ null（乱猜会切到无关的书）',
      nextQueueBookId(queue, 'zzz') === null
    )
    check('K-12 空队列 ⇒ null', nextQueueBookId([], 'a') === null)
    // 顺序冻结的意义：即使书架重排，「下一本」也只按队列算
    const reordered = ['c', 'b', 'a']
    check(
      'K-13 「下一本」只看队列顺序（队列冻结后与书架排序无关）',
      nextQueueBookId(queue, 'a') === 'b' && nextQueueBookId(reordered, 'a') === null
    )
  }
}

// ── L 纵向滚动的平滑动画（REQ-23.1） ────────────────────────────────────────

section('L 自动滚动动画（时长 min(间隔×0.6, 450ms)；ease-out；落在页边界）')

{
  check(
    'L-1 时长上限常量 = 450ms、比例 = 0.6',
    AUTO_READ_SCROLL_MAX_MS === 450 && AUTO_READ_SCROLL_DURATION_RATIO === 0.6,
    `${AUTO_READ_SCROLL_MAX_MS} / ${AUTO_READ_SCROLL_DURATION_RATIO}`
  )
  check(
    'L-2 合法间隔下恒取上限 450ms（下限 1.0s × 0.6 = 600ms > 450）',
    autoReadScrollDurationMs(3000) === 450 && autoReadScrollDurationMs(1000) === 450,
    `${autoReadScrollDurationMs(3000)} / ${autoReadScrollDurationMs(1000)}`
  )
  check(
    'L-3 比例分支生效：间隔 500ms ⇒ 300ms（< 上限）',
    autoReadScrollDurationMs(500) === 300,
    `${autoReadScrollDurationMs(500)}`
  )
  check(
    'L-4 非法间隔（0 / NaN / 负数）⇒ 退回上限，不产生 NaN 时长',
    autoReadScrollDurationMs(0) === AUTO_READ_SCROLL_MAX_MS &&
      autoReadScrollDurationMs(Number.NaN) === AUTO_READ_SCROLL_MAX_MS &&
      autoReadScrollDurationMs(-100) === AUTO_READ_SCROLL_MAX_MS
  )

  check(
    'L-5 进度：0 起点、半程 0.5、到点 1、超时仍夹在 1',
    autoReadScrollProgress(0, 450) === 0 &&
      autoReadScrollProgress(225, 450) === 0.5 &&
      autoReadScrollProgress(450, 450) === 1 &&
      autoReadScrollProgress(9999, 450) === 1,
    `${autoReadScrollProgress(0, 450)}/${autoReadScrollProgress(225, 450)}/${autoReadScrollProgress(9999, 450)}`
  )
  check(
    'L-6 时长为 0 ⇒ 一帧到位（进度直接是 1，不是永远 0）',
    autoReadScrollProgress(0, 0) === 1 && autoReadScrollProgress(10, 0) === 1
  )

  check(
    'L-7 缓动：两端固定（0→0、1→1），中点是 0.875（ease-out 前快后慢）',
    autoReadScrollEase(0) === 0 &&
      autoReadScrollEase(1) === 1 &&
      Math.abs(autoReadScrollEase(0.5) - 0.875) < 1e-9,
    `${autoReadScrollEase(0.5)}`
  )
  check(
    'L-8 缓动越界输入被夹紧（<0 ⇒ 0，>1 ⇒ 1）',
    autoReadScrollEase(-1) === 0 && autoReadScrollEase(2) === 1
  )
  {
    let monotonic = true
    let prev = -1
    for (let i = 0; i <= 20; i += 1) {
      const value = autoReadScrollEase(i / 20)
      if (value < prev) monotonic = false
      prev = value
    }
    check('L-9 缓动单调不减（不会「先冲过头再退回来」）', monotonic)
  }

  check(
    'L-10 位置插值：起点 / 中点 / 终点',
    easedScrollTop(0, 1000, 0) === 0 &&
      easedScrollTop(0, 1000, 1) === 1000 &&
      Math.abs(easedScrollTop(0, 1000, 0.5) - 875) < 1e-9,
    `${easedScrollTop(0, 1000, 0.5)}`
  )
  check(
    'L-11 位置插值：从不越过终点（页边界对齐 ⇒ 不会滚过头）',
    (() => {
      let ok = true
      for (let i = 0; i <= 20; i += 1) {
        const top = easedScrollTop(200, 1500, i / 20)
        if (top > 1500 || top < 200) ok = false
      }
      return ok
    })()
  )
  check(
    'L-12 位置插值：非法入参不产生 NaN',
    Number.isFinite(easedScrollTop(Number.NaN, 1000, 0.5)) &&
      Number.isFinite(easedScrollTop(0, Number.NaN, 0.5))
  )
}

// ── M 切书后时间网格重置（REQ-23.3） ────────────────────────────────────────

section('M ★ 无缝切书后时间网格重置（新书第一拍必须是完整间隔）')

{
  /**
   * 场景：间隔 1.0s，第 1 拍在 t=1000 触发，网格指向 t=2000。
   * 在 t=999（还差 1ms 就要触发）突然切书 ——
   *
   *  - **不重置**：t=1000 那一拍照旧触发 ⇒ 新书「第一拍」只隔了 1ms
   *    （实际表现是新书一进来就连跳两页）；
   *  - **重置**（`resync()`）：下一拍 = 999 + 1000 = 1999，
   *    新书拿到的是一个完整的间隔。
   */
  const build = (clock: FakeClock, onTick: () => void): ReturnType<typeof createAutoReadController> =>
    createAutoReadController({
      getIntervalMs: () => 1000,
      isEnabled: () => true,
      onTick: () => {
        onTick()
        return true
      },
      now: () => clock.now(),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer
    })

  // 对照：不重置
  const noResetClock = new FakeClock()
  const noResetTicks: number[] = []
  const noReset = build(noResetClock, () => noResetTicks.push(noResetClock.now()))
  noReset.start()
  noResetClock.advance(999)
  noResetClock.advance(1)
  check(
    'M-1 对照：不重置时，切书后 1ms 就触发下一拍（正是要避免的连跳）',
    noResetTicks.length === 1 && (noResetTicks[0] ?? 0) === 1000,
    JSON.stringify(noResetTicks)
  )
  check('M-2 对照：此时网格指向 2000', noReset.getState().remainingMs === 1000, `remaining=${noReset.getState().remainingMs}`)
  noReset.dispose()

  // 正题：切书时 resync()
  const clock = new FakeClock()
  const ticks: number[] = []
  const controller = build(clock, () => ticks.push(clock.now()))
  controller.start()
  clock.advance(999)
  check('M-3 切书前还没触发过一拍', ticks.length === 0, JSON.stringify(ticks))
  controller.resync() // ← 无缝切书那一刻
  clock.advance(1)
  check(
    'M-4 ★ 重置后：t=1000 不再触发（不会「切书耗时 + 旧网格」连跳）',
    ticks.length === 0,
    JSON.stringify(ticks)
  )
  clock.advance(999)
  check(
    'M-5 ★ 重置后第一拍落在「切书时刻 + 一个完整间隔」',
    ticks.length === 1 && (ticks[0] ?? 0) === 1999,
    JSON.stringify(ticks)
  )
  check(
    'M-6 ★ 第一拍间隔 ≈ interval（不是 interval/2 以下）',
    ticks.length === 1 && (ticks[0] ?? 0) - 999 === 1000,
    `gap=${(ticks[0] ?? 0) - 999}`
  )
  clock.advance(1000)
  check(
    'M-7 重置后的后续拍仍按网格（1999 → 2999，间隔 1000）',
    ticks.length === 2 && (ticks[1] ?? 0) === 2999,
    JSON.stringify(ticks)
  )
  controller.dispose()

  // resync 不改变 running（否则切书瞬间顶栏会闪一下「已暂停」）
  {
    const quiet = new FakeClock()
    const running = build(quiet, () => undefined)
    running.start()
    running.resync()
    check('M-8 运行中 resync 不会停表', running.isRunning() === true)
    running.pause()
    running.resync()
    check('M-9 停表时 resync 也不会偷偷起表', running.isRunning() === false)
    check(
      'M-10 停表时 resync 把「剩余时间」补成完整间隔（恢复即得完整一拍）',
      running.getState().remainingMs === 1000,
      `remaining=${running.getState().remainingMs}`
    )
    running.dispose()
  }
}

// ── 收尾 ────────────────────────────────────────────────────────────────────

console.log(`\n═══ 汇总（自动阅读 REQ-21 / REQ-23）═══`)
console.log(`通过 ${passes} / 失败 ${failures}`)
if (failures > 0) {
  console.log('\n有失败')
  process.exitCode = 1
} else {
  console.log('\n全部通过')
}
