/**
 * 自动阅读（REQ-21）的渲染层接线。
 *
 * ── 这个文件解决什么 ────────────────────────────────────────────────────
 * core 的 `autoRead.ts` 只管「准不准地每隔 N 毫秒触发一次」；
 * 这里管的是「触发之后翻哪一页」「开关长什么样」「存到哪去」。
 *
 * ── 真值来源 ────────────────────────────────────────────────────────────
 * settings 里的三个字段是**真值**（`main/store/settingsStore.ts` →
 * `shared/ipc.ts` → `main/ipc.ts` 白名单 → `renderer/store/appStore.ts`）：
 * ```
 *   autoReadEnabled          : boolean   默认 false
 *   autoReadComicIntervalMs  : number    默认 3000（1.0–60.0s）
 *   autoReadNovelIntervalMs  : number    默认 5000（1.0–60.0s）
 * ```
 * **每本覆盖（`autoReadPerBook`）不落盘**：settings 的键集合里没有它，
 * 写进去会被主进程白名单静默丢掉。它只作为**会话内临时态**叠在 settings
 * 之上 —— 用户在阅读器里给「这一本」开关 / 改间隔，当场生效，
 * 但不影响下一次启动的默认值。
 *
 * 优先级：会话内每本覆盖 → settings 全局值 → core 的类型默认值。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AUTO_READ_MIN_INTERVAL_MS,
  AUTO_READ_MAX_INTERVAL_MS,
  alignAutoReadInterval,
  autoReadDefaultIntervalMs,
  createAutoReadController,
  formatAutoReadSeconds,
  msToSeconds,
  normalizeAutoReadAdvance,
  resolveAutoReadEnabled,
  resolveAutoReadInterval,
  secondsToMs,
  type AutoReadAdvanceResult,
  type AutoReadController,
  type AutoReadKind,
  type AutoReadPerBookEntry,
  type AutoReadSettingsSnapshot,
  type AutoReadStopReason
} from '@reader/core'
import type { AppSettingsPayload } from '../../../../shared/ipc'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'

/* ───────────────────────── 会话内覆盖表 ───────────────────────── */

/**
 * 字段落地前也要能用的「这一轮」的值。
 *
 * 为什么还需要它：settings 只有**全局**三个字段，没有「每本」的键。
 * 用户在阅读器里给某一本单独开关 / 改间隔时，只有这张表能表达
 * 「就这一本不一样」。它是**会话内临时态**：不落盘、重启即忘，
 * 这是刻意的 —— 每本覆盖若落盘，用户读完一本随手关掉自动阅读，
 * 下次打开那本书会莫名还是关的（而设置里没有任何地方能看出为什么）。
 */
interface SessionOverrides {
  /** 全局开关（设置页写；阅读器只写每本覆盖） */
  globalEnabled?: boolean
  comicIntervalMs?: number
  novelIntervalMs?: number
  perBook: Map<string, AutoReadPerBookEntry>
}

const overrides: SessionOverrides = {
  perBook: new Map()
}

/* ───────────────────────── settings 读写 ───────────────────────── */

/**
 * 从 settings 载荷里抠出自动阅读相关字段。
 *
 * 三个全局字段在 `AppSettingsPayload` 里都是**必有**的（已经不是可选），
 * 这里仍然逐个做类型收窄：渲染进程拿到的对象来自 IPC，运行时不能假定
 * 主进程那份类型就是真的（旧版本主进程 / 手改过的档都会缺字段）。
 * `autoReadPerBook` 永远为空 —— settings 没有这个键（见文件头）。
 */
function extractAutoReadSettings(payload: AppSettingsPayload | null): AutoReadSettingsSnapshot {
  if (payload === null || typeof payload !== 'object') return {}
  return {
    autoReadEnabled: typeof payload.autoReadEnabled === 'boolean' ? payload.autoReadEnabled : undefined,
    autoReadComicIntervalMs:
      typeof payload.autoReadComicIntervalMs === 'number' ? payload.autoReadComicIntervalMs : undefined,
    autoReadNovelIntervalMs:
      typeof payload.autoReadNovelIntervalMs === 'number' ? payload.autoReadNovelIntervalMs : undefined
  }
}

async function loadAutoReadSettings(): Promise<AutoReadSettingsSnapshot> {
  try {
    return extractAutoReadSettings(await window.reader.settings.get())
  } catch {
    // 读不到就用默认值：自动阅读是增强功能，不该因为读设置失败就把阅读器搞挂
    return {}
  }
}

/**
 * 写 settings（尽力而为）。
 *
 * 传进来的 patch 必须是 `AppSettingsPayload` 里**真实存在**的键：
 * 主进程 `settingsSet` 是逐字段白名单搬运，未知键被静默丢弃 ——
 * 没有报错、没有日志，只是"改了不生效"。所以这里不做任何类型擦除。
 */
async function persistAutoReadSettings(patch: Partial<AppSettingsPayload>): Promise<void> {
  try {
    await window.reader.settings.set(patch)
  } catch {
    // 落盘失败不打断阅读：会话内覆盖表已经保证这一轮可用
  }
}

/* ───────────────────────── 有效值解析 ───────────────────────── */

function effectiveEnabled(
  settings: AutoReadSettingsSnapshot,
  kind: AutoReadKind,
  bookId: string
): boolean {
  const perBook = overrides.perBook.get(bookId)
  if (perBook?.enabled !== undefined) return perBook.enabled
  if (overrides.globalEnabled !== undefined) return overrides.globalEnabled
  return resolveAutoReadEnabled(settings, kind, bookId)
}

function effectiveInterval(
  settings: AutoReadSettingsSnapshot,
  kind: AutoReadKind,
  bookId: string
): number {
  const fallback = autoReadDefaultIntervalMs(kind)
  const perBook = overrides.perBook.get(bookId)
  if (perBook?.intervalMs !== undefined) {
    return alignAutoReadInterval(perBook.intervalMs, fallback)
  }
  const kindOverride = kind === 'novel' ? overrides.novelIntervalMs : overrides.comicIntervalMs
  if (kindOverride !== undefined) return kindOverride
  return resolveAutoReadInterval(settings, kind, bookId)
}

/* ───────────────────────── Hook ───────────────────────── */

export interface UseAutoReadOptions {
  /** 当前书 id（每本覆盖的 key） */
  bookId: string
  /** 漫画翻页 / 小说滚动 */
  kind: AutoReadKind
  /**
   * 前进一格。
   *
   * @returns `false`（或 `{ ok: false }`）= 已到末尾（自动阅读停止并提示，**不循环**）。
   *   小说侧用 `{ ok: false, reason: 'stall' }` 区分「接章失败熔断」。
   */
  advance(): boolean | AutoReadAdvanceResult
  /** 已到末尾时的回调（UI 用来出提示） */
  onStop?(reason: AutoReadStopReason): void
}

export interface AutoReadApi {
  /** 功能开关（来自 settings / 每本覆盖） */
  enabled: boolean
  /** 定时器在跑 */
  running: boolean
  /** 当前间隔（毫秒） */
  intervalMs: number
  /** 被用户操作 / 失焦暂停（可以点「恢复」） */
  paused: boolean
  /** 已到末尾自动停止 */
  stopped: boolean
  /** 停止原因（`null` = 没停） */
  stopReason: AutoReadStopReason | null
  /**
   * 外部驱动停止（连续滚动到末尾 / 接章失败）。
   *
   * 连续滚动的推进不经过定时器，所以「到末尾」也不是 `advance()` 返回 false
   * 触发的 —— 阅读内核直接调这里，行为与定时器停表保持一致：
   * 暂停控制器、置 `stopped`、记录原因、通知 UI。
   */
  finish(reason?: AutoReadStopReason): void
  /** 开关 */
  toggle(): void
  /** 恢复（用户手动操作导致暂停后） */
  resume(): void
  /**
   * 重建时间网格（下一拍 = 现在 + 一个完整间隔）。
   *
   * **无缝切书**（REQ-23.3）时必须调：切书要花几十到几百毫秒，
   * 旧网格若在此期间到期，会拿旧书的进度再推进一拍 ——
   * 表现就是新书第一拍只隔了几十毫秒，或直接连跳两页。
   */
  resync(): void
  /**
   * 把当前的自动阅读状态**显式带到**另一本书（无缝切书用，REQ-23.3）。
   *
   * 为什么需要它：每本覆盖表是**会话内**的。切到下一本时，新书在表里没有条目，
   * 于是回落到全局设置 —— 而全局设置未必是开着的（用户可能只在这一本上开了）。
   * 结果就是「书接上了、读没接上」：自动阅读在新书上不跑，用户看到的是
   * 滚到底换了一本然后停住。
   *
   * 间隔也要一起带：新书若用默认间隔（漫画 3s / 小说 5s）而不是用户刚设的 1s，
   * 第一拍的时间就不对 —— 而「第一拍 = 一个完整间隔」正是无缝切书的契约。
   *
   * ⚠️ **只许在「无缝衔接」这条路径上调用**：手动切书 / 从书架点开另一本时
   * 不能顺手把自动阅读也打开 —— 那是「我打开一本书，它自己开始翻页」，
   * 是惊吓不是惊喜。
   */
  carryTo(targetBookId: string): void
  /** 改间隔（毫秒，内部会归一化） */
  changeInterval(ms: number): void
  /** 用户手动操作 ⇒ 立即暂停且不自动恢复 */
  notifyUserAction(): void
}

/**
 * 自动阅读的渲染层接线。
 *
 * 生命周期：
 *  - 挂载时读一次 settings（字段没落地就全走默认值）；
 *  - 卸载时 `dispose()`（切书 / 退出阅读器）；
 *  - `enabled` 由 false 变 true 时自动起表，变 false 时停表；
 *  - 用户手动操作（wheel / touchstart / keydown / pointerdown）⇒ `notifyUserAction()`。
 */
export function useAutoRead(options: UseAutoReadOptions): AutoReadApi {
  const { bookId, kind } = options

  const [settings, setSettings] = useState<AutoReadSettingsSnapshot>({})
  /**
   * 初值走**同步**的覆盖表，而不是写死 `false`。
   *
   * 为什么不能等异步的 settings 读回来：无缝切书时新书在**挂载的那一帧**
   * 就该是「开着的」（状态是上一本带过来的），而 settings 读回是 IPC 往返，
   * 要几十毫秒。这段窗口里界面显示「关」，用户点一下开关就会把它反着切。
   *
   * 覆盖表是模块级的、同步可读 ⇒ 首帧就能给对答案；异步读回只是**确认**，
   * 而 `effectiveEnabled` 里覆盖表优先于 settings，所以两者不会打架。
   */
  const [enabled, setEnabled] = useState(() => effectiveEnabled({}, kind, bookId))
  const [running, setRunning] = useState(false)
  const [paused, setPaused] = useState(false)
  const [stopped, setStopped] = useState(false)
  const [stopReason, setStopReason] = useState<AutoReadStopReason | null>(null)
  /**
   * 间隔同理：初值也从覆盖表取（每本覆盖 → 类型默认）。
   *
   * 写死默认值会让「无缝切书后第一拍」用错间隔 —— 而第一拍必须是
   * 「用户刚设的那个间隔」，不是 3s/5s 的出厂值。
   */
  const [intervalMs, setIntervalMs] = useState(() => effectiveInterval({}, kind, bookId))

  const controllerRef = useRef<AutoReadController | null>(null)
  const settingsRef = useRef<AutoReadSettingsSnapshot>(settings)
  settingsRef.current = settings
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  const intervalRef = useRef(intervalMs)
  intervalRef.current = intervalMs

  const advanceRef = useRef(options.advance)
  advanceRef.current = options.advance
  const onStopRef = useRef(options.onStop)
  onStopRef.current = options.onStop

  /**
   * 用户是否已经动过开关 / 间隔。
   *
   * 用来防一个竞态：settings 是**异步**读的，若用户在读回来之前就点了开关，
   * 读回来的结果会把用户的操作**覆盖掉**（界面自己弹回关闭状态）。
   * 用户动过 ⇒ 以用户为准，不再用读回来的值覆盖。
   */
  const touchedRef = useRef(false)

  // 读一次 settings：字段落地前是空对象（走默认值），落地后是真值
  useEffect(() => {
    let cancelled = false
    void loadAutoReadSettings().then((loaded) => {
      if (cancelled) return
      setSettings(loaded)
      if (touchedRef.current) return
      setEnabled(effectiveEnabled(loaded, kind, bookId))
      setIntervalMs(effectiveInterval(loaded, kind, bookId))
    })
    return () => {
      cancelled = true
    }
  }, [bookId, kind])

  // 控制器：整个会话只建一次
  useEffect(() => {
    const controller = createAutoReadController({
      getIntervalMs: () => intervalRef.current,
      isEnabled: () => enabledRef.current,
      onTick: () => {
        const result = normalizeAutoReadAdvance(advanceRef.current())
        if (!result.ok) {
          setStopped(true)
          const reason = result.reason ?? 'end'
          setStopReason(reason)
          onStopRef.current?.(reason)
        }
        return result.ok
      },
      onStateChange: (state) => {
        setRunning(state.running)
      }
    })
    controllerRef.current = controller
    return () => {
      controller.dispose()
      controllerRef.current = null
    }
  }, [])

  // 开关变化 → 起表 / 停表
  useEffect(() => {
    const controller = controllerRef.current
    if (controller === null) return
    if (enabled) {
      setPaused(false)
      setStopped(false)
      setStopReason(null)
      controller.start()
    } else {
      controller.pause()
      setPaused(false)
    }
  }, [enabled])

  const toggle = useCallback(() => {
    touchedRef.current = true
    const next = !enabledRef.current
    setEnabled(next)
    // ① 会话内每本覆盖：这是「就这一本」的那一层，立刻生效
    const perBook = overrides.perBook.get(bookId) ?? {}
    overrides.perBook.set(bookId, { ...perBook, enabled: next })
    // ② 落盘写**全局默认**：settings 里没有每本键（ARCH §5.1 的键集合）。
    //    写 `autoReadPerBook` 会被主进程白名单静默丢弃，等于什么都没发生。
    void persistAutoReadSettings({ autoReadEnabled: next })
  }, [bookId])

  const resume = useCallback(() => {
    const controller = controllerRef.current
    if (controller === null) return
    setPaused(false)
    setStopped(false)
    setStopReason(null)
    controller.start()
  }, [])

  const resync = useCallback(() => {
    controllerRef.current?.resync()
  }, [])

  /**
   * 把当前状态写进目标书的每本覆盖（见 `AutoReadApi.carryTo` 的说明）。
   *
   * 只写覆盖表，**不落盘**：settings 里没有每本键，写 `autoReadPerBook`
   * 会被主进程白名单静默丢弃（等于什么都没发生）。
   */
  const carryTo = useCallback((targetBookId: string) => {
    const perBook = overrides.perBook.get(targetBookId) ?? {}
    overrides.perBook.set(targetBookId, {
      ...perBook,
      enabled: enabledRef.current,
      intervalMs: intervalRef.current
    })
  }, [])

  const changeInterval = useCallback(
    (ms: number) => {
      touchedRef.current = true
      // 输入对齐到 0.1s（主理人裁定：存储整数毫秒、输入时对齐 100ms）
      const normalized = alignAutoReadInterval(ms, autoReadDefaultIntervalMs(kind))
      setIntervalMs(normalized)
      intervalRef.current = normalized
      const perBook = overrides.perBook.get(bookId) ?? {}
      overrides.perBook.set(bookId, { ...perBook, intervalMs: normalized })
      // 落盘按内容类型写各自的全局间隔（settings 没有每本键）
      void persistAutoReadSettings(
        kind === 'novel'
          ? { autoReadNovelIntervalMs: normalized }
          : { autoReadComicIntervalMs: normalized }
      )
      // 立刻按新间隔重排：否则用户改完还要等旧间隔走完一拍才生效
      const controller = controllerRef.current
      if (controller !== null && controller.isRunning()) {
        controller.pause()
        controller.start()
      }
    },
    [bookId, kind]
  )

  const notifyUserAction = useCallback(() => {
    const controller = controllerRef.current
    if (controller === null) return
    if (!controller.isRunning()) return
    controller.notifyUserAction()
    /*
     * 手动滚动 = 用户不想再自动走：把**开关本身**关掉，而不是留一个
     * 「已暂停 / 恢复」的中间态。下次打开这本书也不会自己重新开跑。
     */
    touchedRef.current = true
    setPaused(false)
    setEnabled(false)
    const perBook = overrides.perBook.get(bookId) ?? {}
    overrides.perBook.set(bookId, { ...perBook, enabled: false })
    void persistAutoReadSettings({ autoReadEnabled: false })
  }, [bookId])

  const finish = useCallback((reason: AutoReadStopReason = 'end') => {
    controllerRef.current?.pause()
    setStopped(true)
    setStopReason(reason)
    onStopRef.current?.(reason)
  }, [])

  return {
    enabled,
    running,
    intervalMs,
    paused,
    stopped,
    stopReason,
    toggle,
    resume,
    resync,
    carryTo,
    changeInterval,
    notifyUserAction,
    finish
  }
}

/* ───────────────────────── 控件 ───────────────────────── */

export interface AutoReadControlProps {
  enabled: boolean
  running: boolean
  paused: boolean
  stopped: boolean
  /** 停止原因（`end` = 到末尾；`stall` = 接章失败熔断） */
  stopReason: AutoReadStopReason | null
  intervalMs: number
  /** pill = 漫画顶栏的深色胶囊；bar = 小说顶栏的浅/深色胶囊；panel = 小说设置浮层 */
  variant: 'pill' | 'bar' | 'panel'
  /** bar 变体的底色：浅色顶栏用 light，深色主题用 dark */
  tone?: 'light' | 'dark'
  /**
   * 纵向滚动动画是否正在进行（REQ-23.3 / 23.4）。
   *
   * 只用于 DOM 钩子 `data-auto-read-animating`，**不参与任何逻辑**：
   * 真正的「动画中不要重复发起下一拍」在 `ComicScrollReader` 的 ref 里。
   * 小说没有滚动动画 ⇒ 不传 ⇒ 恒为 `false`。
   */
  animating?: boolean
  onToggle(): void
  onResume(): void
  onIntervalChange(ms: number): void
}

/**
 * 自动阅读控件。
 *
 * DOM 钩子（QA 断言只读**原始数值**，不解析中文文案）：
 *  - `data-testid="auto-read-toggle"` + `data-auto-read-enabled="true|false"`
 *  - `data-testid="auto-read-interval"` + `data-interval-ms="3000"`
 *  - `data-testid="auto-read-interval-input"`（数值输入，秒，步进 0.1）
 *  - `data-testid="auto-read-resume"`（暂停后的恢复按钮）
 *  - 根节点 `data-auto-read-animating="true|false"`（纵向滚动动画进行中，REQ-23.4）
 */
/** 拖动灵敏度：每 6px = 0.1s（与缩放百分比那颗「值即手柄」同一套交互） */
const AUTO_DRAG_PX_PER_TENTH = 6

export function AutoReadControl(props: AutoReadControlProps): JSX.Element {
  const {
    enabled,
    running,
    paused,
    stopped,
    stopReason,
    intervalMs,
    variant,
    tone = 'dark',
    animating = false,
    onToggle,
    onResume,
    onIntervalChange
  } = props

  const seconds = msToSeconds(intervalMs)
  const pill = variant === 'pill'
  const bar = variant === 'bar'
  const dark = variant === 'pill' || (bar && tone === 'dark')
  /**
   * 开关视觉表达「正在自动阅读」而不是「用户曾经开过」：
   * 被手动滚动暂停、或到末尾停止后，轨道自动回到关闭态。
   * 用户再点一下不是重复开启，而是从暂停点恢复 —— 这也是本控件不再放
   * 「已暂停 / 恢复」两个文字控件的替代交互。
   */
  const active = enabled && !paused && !stopped

  /** 单击数字 → 变输入框；输入 / 拖动 / ± 都走 applySeconds，精度在这里收口 */
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [dragging, setDragging] = useState(false)
  const secondsRef = useRef(seconds)
  secondsRef.current = seconds
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startSeconds: number
    moved: boolean
  } | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  /** Esc 取消：输入框卸载会触发 blur，不能让 onBlur 把已经取消的值又提交一次 */
  const cancelEditRef = useRef(false)

  useEffect(() => {
    if (!editing) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [editing])

  const applySeconds = useCallback(
    (value: number) => {
      const clamped = Math.min(
        AUTO_READ_MAX_INTERVAL_MS / 1000,
        Math.max(AUTO_READ_MIN_INTERVAL_MS / 1000, Math.round(value * 10) / 10)
      )
      /*
       * 先写 ref 再抛给宿主：宿主回传新 intervalMs 之前还会重渲染，
       * 这中间连点两次 `−`（同一帧里两次 click）原本都读到旧值，
       * 3.0 → 2.0 → 2.0，四连点也只掉 1s。ref 是同步的，连点才会真按 1s 累减。
       */
      secondsRef.current = clamped
      onIntervalChange(secondsToMs(clamped))
    },
    [onIntervalChange]
  )

  const beginEdit = useCallback(() => {
    cancelEditRef.current = false
    setDraft(secondsRef.current.toFixed(1))
    setEditing(true)
  }, [])

  const commitDraft = useCallback(() => {
    if (cancelEditRef.current) {
      cancelEditRef.current = false
      setEditing(false)
      return
    }
    const parsed = Number(draft.trim())
    if (Number.isFinite(parsed)) applySeconds(parsed)
    setEditing(false)
  }, [applySeconds, draft])

  /*
   * 兜底：输入框已经不在焦点上（脚本 / 触摸抬起后焦点被别处拿走）时，
   * blur 事件可能永远不来。250ms 后复核一次，避免永远停在输入态 ——
   * 那会让秒值手柄消失，也让自动阅读停在暂停状态。
   */
  useEffect(() => {
    if (!editing) return
    const timer = window.setTimeout(() => {
      if (document.activeElement !== inputRef.current) commitDraft()
    }, 250)
    return () => window.clearTimeout(timer)
  }, [commitDraft, editing])

  const handlePointerDown = useCallback((event: React.PointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0) return
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 合成 PointerEvent 没有活动 pointerId，拿不到捕获不影响拖动
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startSeconds: secondsRef.current,
      moved: false
    }
    setDragging(true)
  }, [])

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLSpanElement>) => {
      const drag = dragRef.current
      if (drag === null || drag.pointerId !== event.pointerId) return
      const offsetX = event.clientX - drag.startX
      if (Math.abs(offsetX) >= AUTO_DRAG_PX_PER_TENTH) drag.moved = true
      const tenths = Math.round(offsetX / AUTO_DRAG_PX_PER_TENTH)
      applySeconds(drag.startSeconds + tenths / 10)
    },
    [applySeconds]
  )

  const endDrag = useCallback(
    (event: React.PointerEvent<HTMLSpanElement>) => {
      const drag = dragRef.current
      dragRef.current = null
      setDragging(false)
      if (drag !== null && !drag.moved && drag.pointerId === event.pointerId) beginEdit()
    },
    [beginEdit]
  )

  const stepBy = useCallback(
    (deltaSeconds: number) => {
      // 加减按钮精度 = 1s；结果仍收敛到 0.1 网格，避免出现 2.0000000001
      applySeconds(secondsRef.current + deltaSeconds)
    },
    [applySeconds]
  )

  return (
    <div
      data-lp-auto-read
      data-auto-read-enabled={enabled ? 'true' : 'false'}
      data-auto-read-running={running ? 'true' : 'false'}
      data-auto-read-paused={paused ? 'true' : 'false'}
      data-auto-read-stopped={stopped ? 'true' : 'false'}
      data-auto-read-stop-reason={stopReason ?? ''}
      data-auto-read-animating={animating ? 'true' : 'false'}
      className={cn(
        'flex items-center gap-1.5',
        pill
          ? 'h-9 shrink-0 rounded-full border border-white/10 bg-white/10 p-1'
          : bar
            ? cn(
                'h-9 shrink-0 rounded-full border p-0.5',
                dark ? 'border-white/10 bg-white/10' : 'border-black/5 bg-black/[0.04]'
              )
            : 'mt-2 flex-wrap items-center gap-2'
      )}
    >
      <span
        className={cn(
          'shrink-0 whitespace-nowrap text-[11px] font-medium',
          dark ? 'text-white/60' : 'opacity-70'
        )}
      >
        {t('auto-read.title')}</span>
      {/*
        开关必须固定尺寸：以前是「自动 / 自动读」文字按钮，开启态改文案会改宽度，
        右侧控件整体位移，用户在原地再点一下就会点错。现在只有轨道 + 滑块，
        开/关都占同样的 36×18，颜色变化表达状态。
      */}
      <button
        type="button"
        data-testid="auto-read-toggle"
        data-auto-read-enabled={enabled ? 'true' : 'false'}
        aria-pressed={active}
        aria-label={active ? t('auto-read.disable') : t('auto-read.enable')}
        title={active ? t('auto-read.on') : paused ? t('auto-read.paused') : t('auto-read.off')}
        onClick={() => {
          if (paused || stopped) {
            onResume()
            return
          }
          onToggle()
        }}
        className={cn(
          'relative flex h-[18px] w-9 shrink-0 items-center rounded-full transition-colors',
          dark ? 'ring-1 ring-white/10' : 'ring-1 ring-black/10',
          active ? 'bg-emerald-400/90' : dark ? 'bg-white/20' : 'bg-ink-200'
        )}
      >
        <span
          aria-hidden
          className={cn(
            'absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow-sm transition-transform',
            active ? 'translate-x-[20px]' : 'translate-x-[2px]'
          )}
        />
      </button>

      {/*
        值即手柄：单击输入、左右拖动调 0.1s、两侧 ± 按钮调 1s。
        与底部缩放的百分比控件同一套交互，不再额外放一根 range 滑杆
        （滑杆的拇指和数值输入并排时，两个数会互相打架）。
      */}
      <div
        data-testid="auto-read-interval"
        data-interval-ms={intervalMs}
        data-interval-seconds={seconds}
        className={cn(
          'flex shrink-0 items-center rounded-full',
          dark ? 'h-7 bg-white/5 px-0.5' : 'h-8 bg-black/[0.04] px-1'
        )}
      >
        <button
          type="button"
          data-testid="auto-read-interval-decrease"
          aria-label={t('auto-read.slower')}
          onClick={() => stepBy(-1)}
          disabled={seconds <= AUTO_READ_MIN_INTERVAL_MS / 1000}
          className={cn(
            'flex h-6 w-6 items-center justify-center rounded-full text-[13px] leading-none transition-colors disabled:opacity-30',
            dark ? 'text-white/65 hover:bg-white/15 hover:text-white' : 'text-ink-500 hover:bg-black/5'
          )}
        >
          −
        </button>

        {editing ? (
          <input
            ref={inputRef}
            data-testid="auto-read-interval-input"
            type="text"
            inputMode="decimal"
            aria-label={t('auto-read.interval')}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitDraft}
            onKeyDown={(event) => {
              // 阅读器有全局 ←/→ 翻页；输入数字时方向键必须留给光标
              event.stopPropagation()
              if (event.key === 'Enter') {
                event.preventDefault()
                commitDraft()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                cancelEditRef.current = true
                setEditing(false)
              }
            }}
            className={cn(
              'w-[42px] rounded-full px-1 text-center text-[11.5px] font-medium tabular-nums outline-none',
              dark ? 'bg-white/15 text-white' : 'bg-white text-ink-800 ring-1 ring-black/10'
            )}
          />
        ) : (
          <span
            role="slider"
            tabIndex={0}
            aria-label={t('auto-read.interval')}
            aria-valuemin={AUTO_READ_MIN_INTERVAL_MS / 1000}
            aria-valuemax={AUTO_READ_MAX_INTERVAL_MS / 1000}
            aria-valuenow={seconds}
            aria-valuetext={formatAutoReadSeconds(intervalMs)}
            title={t('auto-read.interval-hint')}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={(event) => {
              event.stopPropagation()
              if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
                event.preventDefault()
                stepBy(-1)
              } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
                event.preventDefault()
                stepBy(1)
              } else if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                beginEdit()
              }
            }}
            className={cn(
              'min-w-[42px] cursor-ew-resize touch-none select-none text-center text-[11.5px] font-medium tabular-nums transition-colors',
              dark ? 'text-white/80 hover:text-white' : 'text-ink-700',
              dragging && (dark ? 'text-white' : 'text-accent')
            )}
          >
            {seconds.toFixed(1)}s
          </span>
        )}

        <button
          type="button"
          data-testid="auto-read-interval-increase"
          aria-label={t('auto-read.faster')}
          onClick={() => stepBy(1)}
          disabled={seconds >= AUTO_READ_MAX_INTERVAL_MS / 1000}
          className={cn(
            'flex h-6 w-6 items-center justify-center rounded-full text-[13px] leading-none transition-colors disabled:opacity-30',
            dark ? 'text-white/65 hover:bg-white/15 hover:text-white' : 'text-ink-500 hover:bg-black/5'
          )}
        >
          +
        </button>
      </div>
    </div>
  )
}
