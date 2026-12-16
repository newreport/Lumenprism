/**
 * 阅读统计的渲染进程缓存 + 并发去重。
 *
 * 背景：桌面 / 移动 / 平板三端统计屏每次挂载都并行拉 4 路 IPC
 * （stats / goal / achievements / sessions(240)），而统计屏是「切走即卸载、
 * 切回重新挂载」（AppShell 条件渲染、MobileShell 单层 key），导致重复进入时
 * 反复等待同一批聚合查询。
 *
 * 策略（stale-while-revalidate）：
 *  1. 模块级单例缓存 + in-flight Promise 去重：多个统计屏 / StrictMode 双挂载
 *     同时进入只发一轮 IPC；
 *  2. 有缓存时立即渲染（不再闪全屏 loading），后台静默刷新；无缓存（首次）才显示 loading；
 *  3. 失效信号：
 *     - 书库 `books` 引用变化（翻页保存进度会替换命中的那本书，见
 *       store/slices/progress.ts 的 saveProgress；扫描 / 增删书也会换引用）→ 标记 dirty，
 *       下次进入统计屏时后台重拉；
 *     - 阅读会话每 60s / 卸载时上报（reader/shared/useReadingSession.ts），
 *       但它不更新 books，因此再叠加一个较短 TTL 兜底跨天 / 纯时长结算；
 *     - 保存每日目标后由调用方直接 patch 缓存（goal / stats），无需整轮重拉。
 *
 * 只缓存「只读聚合结果」，不缓存草稿（draftMinutes 仍由各屏本地 state 持有）。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  ReadingAchievementInfo,
  ReadingGoalInfo,
  ReadingSessionRow,
  ReadingStats
} from '../../../shared/ipc'
import { useAppStore } from './appStore'

/** 与三端统计屏一致的会话窗口（最近 240 条）。 */
export const READING_SESSION_LIMIT = 240

/** 无 books 变更时的最长新鲜期：超过后下次进入后台重拉（兜底纯会话上报 / 跨天）。 */
const FRESH_MS = 20_000

export interface ReadingStatsBundle {
  stats: ReadingStats
  goal: ReadingGoalInfo
  achievements: ReadingAchievementInfo[]
  sessions: ReadingSessionRow[]
}

interface CacheEntry extends ReadingStatsBundle {
  fetchedAt: number
}

let cache: CacheEntry | null = null
let inflight: Promise<ReadingStatsBundle> | null = null
/** 首次进入必须拉取；books 变化或显式失效后置 true。 */
let dirty = true
let storeSubscriptionStarted = false

/** 书库引用变化即标记统计过期（只置位，不在阅读过程中发 IPC）。 */
function ensureStoreInvalidation(): void {
  if (storeSubscriptionStarted) return
  storeSubscriptionStarted = true
  let prevBooks = useAppStore.getState().books
  useAppStore.subscribe((next) => {
    if (next.books !== prevBooks) {
      prevBooks = next.books
      dirty = true
    }
  })
}

function fetchBundle(): Promise<ReadingStatsBundle> {
  if (inflight) return inflight
  const startBooks = useAppStore.getState().books
  inflight = Promise.all([
    window.reader.reading.stats(),
    window.reader.reading.goal(),
    window.reader.reading.achievements(),
    window.reader.reading.sessions(READING_SESSION_LIMIT)
  ])
    .then(([stats, goal, achievements, sessions]) => {
      const bundle: ReadingStatsBundle = { stats, goal, achievements, sessions }
      cache = { ...bundle, fetchedAt: Date.now() }
      // 请求期间 books 若已变化，保留 dirty，下次进入会再刷新，避免竞态丢失效。
      dirty = useAppStore.getState().books !== startBooks
      return bundle
    })
    .finally(() => {
      inflight = null
    })
  return inflight
}

/** 显式失效（例如外部写入了阅读数据）。下次挂载 / 刷新时重拉。 */
export function invalidateReadingStats(): void {
  dirty = true
}

/** 保存目标后同步更新缓存，避免下一次进入仍显示旧目标。 */
export function patchCachedGoal(goal: ReadingGoalInfo): void {
  if (cache) cache = { ...cache, goal }
}

/** 保存目标后 stats 会变化（今日进度 / 连续天数等），用新结果覆盖。 */
export function patchCachedStats(stats: ReadingStats): void {
  if (cache) cache = { ...cache, stats }
}

export interface UseReadingStatsResult {
  stats: ReadingStats | null
  goal: ReadingGoalInfo | null
  achievements: ReadingAchievementInfo[]
  sessions: ReadingSessionRow[]
  /** 仅在「无任何缓存可展示」的首次加载时为 true。 */
  loading: boolean
  failed: boolean
  /** 强制重拉一轮（忽略 TTL / dirty）。 */
  reload: () => void
  patchGoal: (goal: ReadingGoalInfo) => void
  patchStats: (stats: ReadingStats) => void
}

/**
 * 统计屏共享数据 hook。三端（desktop / mobile / tablet）用法一致：
 * 挂载时优先用缓存立即渲染，需要时后台刷新；失败且无缓存时 failed=true。
 */
export function useReadingStats(): UseReadingStatsResult {
  ensureStoreInvalidation()

  const [entry, setEntry] = useState<CacheEntry | null>(cache)
  const [loading, setLoading] = useState<boolean>(cache === null)
  const [failed, setFailed] = useState<boolean>(false)
  const mountedRef = useRef(true)

  const load = useCallback((force: boolean): void => {
    const fresh =
      !force &&
      cache !== null &&
      !dirty &&
      Date.now() - cache.fetchedAt < FRESH_MS

    if (fresh && cache) {
      setEntry(cache)
      setLoading(false)
      setFailed(false)
      return
    }

    // 有旧缓存：先渲染旧数据（不闪 loading），后台静默刷新。
    if (cache) {
      setEntry(cache)
      setLoading(false)
    } else {
      setLoading(true)
    }

    fetchBundle()
      .then((bundle) => {
        if (!mountedRef.current) return
        setEntry({ ...bundle, fetchedAt: Date.now() })
        setFailed(false)
      })
      .catch(() => {
        if (!mountedRef.current) return
        // 有旧数据时不把整屏打成失败态；仅首次无缓存才显示错误空态。
        if (cache === null) setFailed(true)
      })
      .finally(() => {
        if (mountedRef.current) setLoading(false)
      })
  }, [])

  useEffect(() => {
    mountedRef.current = true
    load(false)
    return () => {
      mountedRef.current = false
    }
  }, [load])

  const reload = useCallback(() => load(true), [load])

  const patchGoal = useCallback((goal: ReadingGoalInfo) => {
    patchCachedGoal(goal)
    setEntry((current) => (current ? { ...current, goal } : current))
  }, [])

  const patchStats = useCallback((stats: ReadingStats) => {
    patchCachedStats(stats)
    setEntry((current) => (current ? { ...current, stats } : current))
  }, [])

  return {
    stats: entry?.stats ?? null,
    goal: entry?.goal ?? null,
    achievements: entry?.achievements ?? [],
    sessions: entry?.sessions ?? [],
    loading,
    failed,
    reload,
    patchGoal,
    patchStats
  }
}
