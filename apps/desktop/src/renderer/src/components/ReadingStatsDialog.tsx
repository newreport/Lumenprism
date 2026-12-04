import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ReadingAchievementInfo, ReadingGoalInfo, ReadingStats } from '../../../shared/ipc'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { formatRelative } from '@/lib/format'
import { useAppStore } from '@/store/appStore'
import { readableError } from '../reader/shared/hooks'

interface ReadingStatsDialogProps {
  onClose(): void
  /** page = 独立页面（不再套遮罩和 portal）；dialog = 旧弹窗 */
  variant?: 'dialog' | 'page'
}

/** 秒 → 「x 小时 y 分」；不足 1 分钟显示「不到 1 分钟」。 */
function formatDuration(seconds: number): string {
  if (seconds < 60) return seconds > 0 ? t('stats.duration.under-minute') : '0'
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.round((seconds % 3600) / 60)
  if (hours === 0) return t('stats.duration.minutes', { minutes })
  if (minutes === 0) return t('stats.duration.hours', { hours })
  return t('stats.duration.hours-minutes', { hours, minutes })
}

/** 热力等级：0 = 没读，1–4 按分钟数分级（对标 GitHub 的贡献图，但按阅读时长）。 */
function levelOf(seconds: number): number {
  if (seconds <= 0) return 0
  if (seconds < 15 * 60) return 1
  if (seconds < 30 * 60) return 2
  if (seconds < 60 * 60) return 3
  return 4
}

const LEVEL_CLASS: Record<number, string> = {
  0: 'bg-ink-900/[0.055]',
  1: 'bg-accent/25',
  2: 'bg-accent/45',
  3: 'bg-accent/70',
  4: 'bg-accent'
}

/**
 * 阅读统计弹窗（对标 Kavita / Koodo 的 reading activity）。
 *
 * 数据来自 `reading_sessions`：桌面端按有效阅读秒数记录，跨设备同步后
 * 这里看到的是所有设备加起来的量。热力图只展示最近 26 周（182 天），
 * 再长的历史对「最近读得怎么样」没有帮助，还会把格子挤到看不清。
 */
export function ReadingStatsDialog({ onClose, variant = 'dialog' }: ReadingStatsDialogProps): JSX.Element {
  const pushToast = useAppStore((state) => state.pushToast)
  const [stats, setStats] = useState<ReadingStats | null>(null)
  const [goal, setGoal] = useState<ReadingGoalInfo | null>(null)
  const [achievements, setAchievements] = useState<ReadingAchievementInfo[]>([])
  const [goalDraft, setGoalDraft] = useState('30')
  const [savingGoal, setSavingGoal] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void Promise.all([
      window.reader.reading.stats(),
      window.reader.reading.goal(),
      window.reader.reading.achievements()
    ])
      .then(([nextStats, nextGoal, nextAchievements]) => {
        if (cancelled) return
        setStats(nextStats)
        setGoal(nextGoal)
        setGoalDraft(String(nextGoal.dailyMinutes))
        setAchievements(nextAchievements)
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason))
      })
    return () => {
      cancelled = true
    }
  }, [])

  const saveGoal = async (): Promise<void> => {
    const minutes = Number(goalDraft)
    if (!Number.isFinite(minutes) || minutes < 1) {
      pushToast(t('stats.goal.invalid'), 'error')
      return
    }
    setSavingGoal(true)
    try {
      const next = await window.reader.reading.setGoal(Math.round(minutes))
      setGoal(next)
      setGoalDraft(String(next.dailyMinutes))
      pushToast(t('stats.goal.saved'), 'success')
    } catch (reason) {
      pushToast(readableError(reason, t('stats.goal.save-failed')), 'error')
    } finally {
      setSavingGoal(false)
    }
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose])

  const heatmap = useMemo(() => {
    const days = stats?.days.slice(-182) ?? []
    if (days.length === 0) return []
    const leading = new Date(`${days[0]?.date ?? ''}T00:00:00`).getDay()
    const cells: Array<{ date: string; seconds: number; sessions: number } | null> = []
    for (let index = 0; index < leading; index += 1) cells.push(null)
    for (const day of days) cells.push(day)
    return cells
  }, [stats])

  const maxDay = useMemo(() => {
    if (stats === null) return null
    return stats.days.reduce(
      (best, day) => (day.seconds > best.seconds ? day : best),
      { date: '', seconds: 0, sessions: 0 }
    )
  }, [stats])

  const goalTargetSeconds = Math.max(60, (goal?.dailyMinutes ?? 30) * 60)
  const goalPercent =
    stats === null ? 0 : Math.min(100, Math.floor((stats.todaySeconds / goalTargetSeconds) * 100))
  const goalMet = stats !== null && stats.todaySeconds >= goalTargetSeconds
  const ringCircumference = 2 * Math.PI * 26

  const isPage = variant === 'page'

  const panel = (
    <div
      role="dialog"
      aria-modal={isPage ? undefined : true}
      aria-label={t('stats.title')}
      data-testid={isPage ? 'reading-stats-page' : 'reading-stats-dialog'}
      className={cn(
        'w-full overflow-hidden rounded-2xl border border-surface/80 bg-surface/95 shadow-lift backdrop-blur-xl',
        isPage ? 'max-w-none shadow-card' : 'max-w-[640px]'
      )}
    >
        <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold tracking-tight text-ink-900">
              {t('stats.title')}
            </h2>
            <p className="mt-0.5 text-[11.5px] text-ink-400">{t('stats.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="lp-pressable h-8 rounded-lg px-3 text-[12.5px] text-ink-500 transition-colors hover:bg-ink-900/[0.05] hover:text-ink-900"
          >
            {isPage ? t('common.back') : t('common.close')}
          </button>
        </div>

        <div className={cn('overflow-y-auto px-5 py-4', isPage ? '' : 'max-h-[70vh]')}>

          {error !== null ? (
            <p className="py-8 text-center text-[12.5px] text-rose">{error}</p>
          ) : stats === null ? (
            <p className="py-8 text-center text-[12.5px] text-ink-400">{t('common.loading')}</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <StatTile label={t('stats.total')} value={formatDuration(stats.totalSeconds)} />
                <StatTile label={t('stats.today')} value={formatDuration(stats.todaySeconds)} />
                <StatTile
                  label={t('stats.streak')}
                  value={t('stats.days', { count: stats.streakDays })}
                />
                <StatTile
                  label={t('stats.finished')}
                  value={t('stats.books', { count: stats.finishedBooks })}
                />
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-4 rounded-xl border border-ink-900/[0.05] bg-paper-100/50 px-4 py-3">
                <div
                  className="relative h-[68px] w-[68px] shrink-0"
                  data-testid="reading-goal-ring"
                  data-goal-percent={goalPercent}
                  data-goal-met={goalMet ? 'true' : 'false'}
                >
                  <svg viewBox="0 0 64 64" className="h-full w-full -rotate-90">
                    <circle cx="32" cy="32" r="26" fill="none" stroke="rgb(var(--ink-900) / 0.07)" strokeWidth="6" />
                    <circle
                      cx="32"
                      cy="32"
                      r="26"
                      fill="none"
                      stroke="rgb(var(--accent))"
                      strokeWidth="6"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringCircumference * (1 - goalPercent / 100)}
                      className="transition-[stroke-dashoffset] duration-500"
                    />
                  </svg>
                  <span className="absolute inset-0 flex items-center justify-center text-[12px] font-semibold text-ink-900">
                    {goalMet ? t('stats.goal.done') : `${goalPercent}%`}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-medium text-ink-600">{t('stats.goal.title')}</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-ink-400">
                    {goalMet
                      ? t('stats.goal.met', { minutes: goal?.dailyMinutes ?? 30 })
                      : t('stats.goal.remaining', {
                          minutes: Math.ceil(Math.max(0, goalTargetSeconds - (stats.todaySeconds ?? 0)) / 60)
                        })}
                  </p>
                </div>
                <label className="flex items-center gap-1 text-[10.5px] text-ink-400">
                  {t('stats.goal.daily')}
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    value={goalDraft}
                    onChange={(event) => setGoalDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void saveGoal()
                    }}
                    className="h-7 w-16 rounded-md border border-ink-900/[0.10] bg-surface px-2 text-[11.5px] text-ink-800 outline-none focus:border-accent/60"
                  />
                  <span>{t('stats.goal.minutes')}</span>
                </label>
                <button
                  type="button"
                  onClick={() => void saveGoal()}
                  disabled={savingGoal}
                  className="rounded-lg bg-accent px-2.5 py-1.5 text-[11px] font-medium text-accent-contrast disabled:opacity-50"
                >
                  {t('stats.goal.save')}
                </button>
              </div>

              <div className="mt-5">
                <div className="flex items-baseline justify-between">
                  <h3 className="text-[12.5px] font-semibold text-ink-700">{t('stats.achievements.title')}</h3>
                  <span className="text-[10.5px] text-ink-300">
                    {t('stats.achievements.count', {
                      unlocked: achievements.filter((item) => item.unlocked).length,
                      total: achievements.length
                    })}
                  </span>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2" data-testid="achievement-list">
                  {achievements.map((item) => (
                    <div
                      key={item.id}
                      data-achievement={item.id}
                      data-unlocked={item.unlocked ? '1' : '0'}
                      className={cn(
                        'flex items-center gap-3 rounded-xl border px-3 py-2.5',
                        item.unlocked
                          ? 'border-accent/25 bg-accent-soft/60'
                          : 'border-ink-900/[0.05] bg-paper-100/40'
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[13px]',
                          item.unlocked ? 'bg-accent text-accent-contrast' : 'bg-ink-900/[0.06] text-ink-300'
                        )}
                      >
                        {item.unlocked ? '✓' : '·'}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[11.5px] font-medium text-ink-800">
                          {t(`stats.achievement.${item.id}.title`)}
                        </p>
                        <p className="mt-0.5 text-[10px] leading-relaxed text-ink-400">
                          {t(`stats.achievement.${item.id}.desc`)}
                        </p>
                        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-ink-900/[0.07]">
                          <div
                            className="h-full rounded-full bg-accent transition-[width] duration-500"
                            style={{ width: `${Math.min(100, Math.floor((item.progress / item.target) * 100))}%` }}
                          />
                        </div>
                      </div>
                      {item.unlockedAt !== null ? (
                        <span className="shrink-0 text-[9.5px] text-ink-300">
                          {new Date(item.unlockedAt).toLocaleDateString()}
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-5">
                <div className="flex items-baseline justify-between">
                  <h3 className="text-[12.5px] font-semibold text-ink-700">
                    {t('stats.heatmap.title')}
                  </h3>
                  <span className="text-[10.5px] text-ink-300">
                    {t('stats.heatmap.hint', { weeks: 26 })}
                  </span>
                </div>
                <div className="mt-2 overflow-x-auto pb-1">
                  <div className="grid w-max grid-flow-col grid-rows-7 gap-[3px]">
                    {heatmap.map((cell, index) => (
                      <span
                        key={cell?.date ?? `blank-${index}`}
                        title={
                          cell === null
                            ? undefined
                            : `${cell.date} · ${formatDuration(cell.seconds)}`
                        }
                        className={cn(
                          'h-[11px] w-[11px] rounded-[3px]',
                          cell === null ? 'bg-transparent' : LEVEL_CLASS[levelOf(cell.seconds)]
                        )}
                      />
                    ))}
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-1.5 text-[10px] text-ink-300">
                  <span>{t('stats.heatmap.less')}</span>
                  {[0, 1, 2, 3, 4].map((level) => (
                    <span
                      key={level}
                      className={cn('h-[10px] w-[10px] rounded-[2px]', LEVEL_CLASS[level])}
                    />
                  ))}
                  <span>{t('stats.heatmap.more')}</span>
                </div>
              </div>

              <div className="mt-5 grid gap-2 sm:grid-cols-2">
                <div className="rounded-xl bg-paper-100/60 px-3.5 py-3">
                  <p className="text-[10.5px] uppercase tracking-[0.08em] text-ink-300">
                    {t('stats.best-day')}
                  </p>
                  <p className="mt-1 text-[13px] font-medium text-ink-800">
                    {maxDay !== null && maxDay.seconds > 0
                      ? `${maxDay.date} · ${formatDuration(maxDay.seconds)}`
                      : t('stats.no-data')}
                  </p>
                </div>
                <div className="rounded-xl bg-paper-100/60 px-3.5 py-3">
                  <p className="text-[10.5px] uppercase tracking-[0.08em] text-ink-300">
                    {t('stats.sessions')}
                  </p>
                  <p className="mt-1 text-[13px] font-medium text-ink-800">
                    {t('stats.sessions-value', {
                      sessions: stats.totalSessions,
                      books: stats.readingBooks
                    })}
                  </p>
                </div>
              </div>

              <p className="mt-4 text-[10.5px] leading-relaxed text-ink-300">
                {t('stats.note')}
              </p>
            </>
          )}
        </div>
    </div>
  )

  if (isPage) {
    return (
      <div className="h-full overflow-y-auto bg-paper-50">
        <div className="mx-auto w-full max-w-[900px] px-8 py-8">{panel}</div>
      </div>
    )
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-scrim/25 px-6 backdrop-blur-[2px]"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {panel}
    </div>,
    document.body
  )
}

function StatTile({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="rounded-xl border border-ink-900/[0.05] bg-paper-100/50 px-3 py-2.5">
      <p className="text-[10.5px] text-ink-400">{label}</p>
      <p className="mt-0.5 text-[15px] font-semibold tracking-tight text-ink-900">{value}</p>
    </div>
  )
}

/** 让「上次同步」之类的相对时间复用同一套格式化。 */
export function formatSyncTime(timestamp: number | null): string {
  return timestamp === null ? t('sync.never') : formatRelative(timestamp)
}
