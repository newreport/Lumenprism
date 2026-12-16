import type { BookKind } from '@reader/core'

export interface ReadingStatsDay {
  /** 本机时区 YYYY-MM-DD */
  date: string
  seconds: number
  sessions: number
}

export interface ReadingStats {
  totalSeconds: number
  totalSessions: number
  todaySeconds: number
  /** 连续阅读天数（今天没读则从昨天往前算） */
  streakDays: number
  /** 最近 365 天，按日升序 */
  days: ReadingStatsDay[]
  finishedBooks: number
  readingBooks: number
}

export interface ReadingSessionRow {
  id: string
  bookId: string | null
  bookTitle: string | null
  bookKind: BookKind | null
  startedAt: number
  endedAt: number
  seconds: number
  pagesRead: number
}

/** 续读页按书聚合的阅读时长；`lastAt` = 最后一次会话结束时间。 */
export interface ReadingBookTotal {
  seconds: number
  lastAt: number
}

export type ReadingBookTotals = Record<string, ReadingBookTotal>

export interface ReadingSessionInput {
  bookId: string
  startedAt: number
  endedAt: number
  seconds: number
  pagesRead?: number
}

export interface ReadingGoalInfo {
  dailyMinutes: number
  updatedAt: number | null
}

export interface ReadingSessionResult {
  recorded: boolean
  /** 本次上报后今日是否达到目标；用于阅读器内的一次性提示。 */
  goalMet: boolean
  todaySeconds: number
  dailyMinutes: number
}

export type ReadingAchievementId =
  | 'first-book'
  | 'streak-7'
  | 'streak-30'
  | 'hours-100'
  | 'annotations-1000'

export interface ReadingAchievementInfo {
  id: ReadingAchievementId
  target: number
  progress: number
  unlocked: boolean
  unlockedAt: number | null
}
