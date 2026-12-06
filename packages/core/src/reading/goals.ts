/**
 * 阅读目标与成就的纯函数。
 *
 * 为什么放在 core：主进程与渲染层共用同一套判定（每日目标、连续天数、100 小时、1000 条标注）。
 * 时间比较只认「已经聚合好的秒数」，这里不碰 Date/时区，避免调用方对“今天”理解不一致。
 */

export const DEFAULT_DAILY_GOAL_MINUTES = 30
export const MAX_DAILY_GOAL_MINUTES = 1440

export interface DailyGoalProgress {
  dailyMinutes: number
  targetSeconds: number
  todaySeconds: number
  /** 0–100，向下取整；达成时固定 100。 */
  percent: number
  remainingSeconds: number
  met: boolean
}

export function sanitizeDailyGoalMinutes(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) return DEFAULT_DAILY_GOAL_MINUTES
  return Math.min(MAX_DAILY_GOAL_MINUTES, Math.max(1, Math.round(numeric)))
}

export function dailyGoalProgress(todaySeconds: number, dailyMinutes: number): DailyGoalProgress {
  const minutes = sanitizeDailyGoalMinutes(dailyMinutes)
  const targetSeconds = minutes * 60
  const seconds = Number.isFinite(todaySeconds) ? Math.max(0, Math.floor(todaySeconds)) : 0
  const met = seconds >= targetSeconds
  const percent = targetSeconds <= 0 ? 100 : Math.min(100, Math.floor((seconds / targetSeconds) * 100))
  return {
    dailyMinutes: minutes,
    targetSeconds,
    todaySeconds: seconds,
    percent: met ? 100 : percent,
    remainingSeconds: Math.max(0, targetSeconds - seconds),
    met
  }
}

export type ReadingAchievementId =
  | 'first-book'
  | 'streak-7'
  | 'streak-30'
  | 'hours-100'
  | 'annotations-1000'

export interface ReadingAchievementDef {
  id: ReadingAchievementId
  target: number
}

/** 顺序即界面展示顺序：先“读完第一本”，再连续天数，最后累计量。 */
export const READING_ACHIEVEMENTS: readonly ReadingAchievementDef[] = [
  { id: 'first-book', target: 1 },
  { id: 'streak-7', target: 7 },
  { id: 'streak-30', target: 30 },
  { id: 'hours-100', target: 100 * 3600 },
  { id: 'annotations-1000', target: 1000 }
]

export interface ReadingAchievementInput {
  finishedBooks: number
  streakDays: number
  totalSeconds: number
  annotationCount: number
}

export interface ReadingAchievementProgress {
  id: ReadingAchievementId
  target: number
  /** 当前进度，已夹在 0..target；单位随成就不同（本 / 天 / 秒 / 条）。 */
  progress: number
  unlocked: boolean
}

function achievementProgress(id: ReadingAchievementId, input: ReadingAchievementInput): number {
  if (id === 'first-book') return input.finishedBooks
  if (id === 'streak-7' || id === 'streak-30') return input.streakDays
  if (id === 'hours-100') return input.totalSeconds
  return input.annotationCount
}

/**
 * 只按累计数据判定，不读库。
 *
 * 注意：`unlocked` 是“当前是否达到条件”，**不是**“是否曾经解锁”。成就是一次性的，
 * 历史解锁时间由 LibraryStore 持久化；某天连续天数断了不能让已经拿到的成就消失。
 */
export function evaluateAchievements(input: ReadingAchievementInput): ReadingAchievementProgress[] {
  return READING_ACHIEVEMENTS.map((def) => {
    const raw = achievementProgress(def.id, input)
    const progress = Math.min(def.target, Math.max(0, Math.floor(Number.isFinite(raw) ? raw : 0)))
    return { id: def.id, target: def.target, progress, unlocked: progress >= def.target }
  })
}
