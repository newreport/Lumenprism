import { useEffect, useMemo, useState } from 'react'
import type { ReadingAchievementInfo, ReadingGoalInfo, ReadingSessionRow, ReadingStats } from '../../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { formatDate, formatDuration, formatRelative } from '@/lib/format'
import { useThemeStyleValue } from '@/lib/themeStyle'
import { Button, Icon, ProgressRing, Slider } from '@/ui'
import { EmptyPanel, KpiTile, PageCard, PageScaffold, PageSection } from './PageKit'
import {
  StatsTerminalAchievements,
  StatsTerminalGoals,
  StatsTerminalOverview,
  StatsTerminalRecords,
  achievementPercent,
  heatLevel,
  type StatsTerminalModel
} from './StatsTerminal'

const HEAT = ['bg-cream', 'bg-c3/45', 'bg-c3/70', 'bg-c3', 'bg-ink-700']

/** 统计一级页：总览 / 目标 / 成就 / 记录。 */
export function StatsScreen(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const books = useAppStore((state) => state.books)
  const pushToast = useAppStore((state) => state.pushToast)
  const view = route.name === 'stats' ? route.view : 'overview'
  const [stats, setStats] = useState<ReadingStats | null>(null)
  const [goal, setGoal] = useState<ReadingGoalInfo | null>(null)
  const [achievements, setAchievements] = useState<ReadingAchievementInfo[]>([])
  const [sessions, setSessions] = useState<ReadingSessionRow[]>([])
  const [draftMinutes, setDraftMinutes] = useState(30)
  const [loading, setLoading] = useState(true)
  // 主题插件 layout.stats：terminal 时整页换成终端结构；cards / 未写 / 写错都走原卡片路径。
  const statsLayout = useThemeStyleValue('stats')

  const reload = (): void => {
    setLoading(true)
    void Promise.all([
      window.reader.reading.stats(),
      window.reader.reading.goal(),
      window.reader.reading.achievements(),
      window.reader.reading.sessions(240)
    ])
      .then(([nextStats, nextGoal, nextAchievements, nextSessions]) => {
        setStats(nextStats)
        setGoal(nextGoal)
        setDraftMinutes(nextGoal.dailyMinutes)
        setAchievements(nextAchievements)
        setSessions(nextSessions)
      })
      .finally(() => setLoading(false))
  }

  useEffect(reload, [])

  const saveGoal = async (): Promise<void> => {
    try {
      const next = await window.reader.reading.setGoal(draftMinutes)
      setGoal(next)
      pushToast(t('stats.goal.saved'), 'success')
      setStats(await window.reader.reading.stats())
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : t('stats.goal.save-failed'), 'error')
    }
  }

  const last7 = useMemo(() => stats?.days.slice(-7) ?? [], [stats])
  const weekSeconds = last7.reduce((sum, day) => sum + day.seconds, 0)
  const weekDays = last7.filter((day) => day.seconds > 0).length
  const max7 = Math.max(1, ...last7.map((day) => day.seconds))
  const todaySeconds = stats?.todaySeconds ?? 0
  const dailyMinutes = goal?.dailyMinutes ?? 30
  const dailySeconds = dailyMinutes * 60
  const goalPercent = Math.min(100, Math.round((todaySeconds / Math.max(1, dailySeconds)) * 100))
  const remainingMinutes = Math.max(0, Math.ceil((dailySeconds - todaySeconds) / 60))
  const kindCount = useMemo(() => {
    const counts = { comic: 0, novel: 0, other: 0 }
    for (const book of books) {
      if (book.archived === true) continue
      if (book.kind === 'comic') counts.comic += 1
      else if (book.kind === 'novel') counts.novel += 1
      else counts.other += 1
    }
    return counts
  }, [books])

  if (loading || stats === null) {
    return (
      <PageScaffold title={t('stats.title')} subtitle={t('stats.subtitle')} testid="stats-page">
        <p className="py-16 text-center text-callout text-ink-400">{t('common.loading')}</p>
      </PageScaffold>
    )
  }

  // 终端版只消费这里算好的同一份派生值，不另算口径。
  const terminalModel: StatsTerminalModel = {
    stats,
    goal,
    achievements,
    sessions,
    kindCount,
    bookTotal: books.length,
    last7,
    weekSeconds,
    weekDays,
    max7,
    todaySeconds,
    dailyMinutes,
    remainingMinutes,
    goalPercent,
    draftMinutes,
    weekTargetMinutes: draftMinutes * 7,
    onDraftMinutesChange: setDraftMinutes,
    onSaveGoal: saveGoal
  }

  if (view === 'goals') {
    const weekTargetMinutes = draftMinutes * 7
    if (statsLayout === 'terminal') {
      return (
        <PageScaffold title={t('stats.sub.goals')} subtitle={t('p1.stats.goals-desc')} testid="stats-page">
          <StatsTerminalGoals model={terminalModel} />
        </PageScaffold>
      )
    }
    return (
      <PageScaffold title={t('stats.sub.goals')} subtitle={t('p1.stats.goals-desc')} testid="stats-page">
        <div className="grid gap-4 md:grid-cols-3">
          <KpiTile label={t('p1.stats.today')} value={formatDuration(todaySeconds)} hint={t('stats.goal.remaining', { minutes: remainingMinutes })} tone="sun" />
          <KpiTile label={t('p1.stats.week')} value={formatDuration(weekSeconds)} hint={t('p1.stats.week-target', { hours: (weekTargetMinutes / 60).toFixed(1) })} tone="mint" />
          <KpiTile label={t('stats.streak')} value={t('stats.days', { count: stats.streakDays })} hint={t('p1.stats.streak-hint')} tone="coral" />
        </div>
        <PageCard className="mt-5 p-5" testid="stats-goal-editor">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-body font-semibold text-ink-900">{t('stats.goal.title')}</p>
              <p className="mt-1 text-callout text-ink-500">{t('p1.stats.goal-editor-desc')}</p>
            </div>
            <span className="rounded-pill border-2 border-ink-900 bg-c2 px-3 py-1 text-footnote font-semibold tabular-nums text-ink-900">
              {draftMinutes} {t('stats.goal.minutes')}
            </span>
          </div>
          <div className="mt-5">
            <Slider
              label={t('stats.goal.daily')}
              min={10}
              max={180}
              step={5}
              value={draftMinutes}
              onChange={setDraftMinutes}
            />
          </div>
          <div className="mt-2 flex justify-between text-caption text-ink-400">
            <span>10</span>
            <span>180</span>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button variant="primary" size="sm" onClick={() => void saveGoal()}>
              {t('stats.goal.save')}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setDraftMinutes(goal?.dailyMinutes ?? 30)}>
              {t('common.cancel')}
            </Button>
            <span className="text-footnote text-ink-500">
              {t('p1.stats.week-derived', { hours: ((draftMinutes * 7) / 60).toFixed(1) })}
            </span>
          </div>
          <div className="mt-6 grid gap-3 border-t-2 border-dashed border-dash pt-4 md:grid-cols-3">
            <HabitLine label={t('p1.stats.habit.days')} value={t('stats.days', { count: weekDays })} />
            <HabitLine label={t('p1.stats.habit.avg')} value={formatDuration(Math.round(weekSeconds / 7))} />
            <HabitLine label={t('p1.stats.habit.best')} value={formatDuration(Math.max(0, ...last7.map((day) => day.seconds)))} />
          </div>
        </PageCard>
      </PageScaffold>
    )
  }

  if (view === 'achievements') {
    const unlocked = achievements.filter((item) => item.unlocked).length
    if (statsLayout === 'terminal') {
      return (
        <PageScaffold
          title={t('stats.achievements.title')}
          subtitle={t('stats.achievements.count', { unlocked, total: achievements.length })}
          testid="stats-page"
        >
          <StatsTerminalAchievements model={terminalModel} />
        </PageScaffold>
      )
    }
    return (
      <PageScaffold
        title={t('stats.achievements.title')}
        subtitle={t('stats.achievements.count', { unlocked, total: achievements.length })}
        testid="stats-page"
      >
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {achievements.map((item) => {
            const percent = achievementPercent(item)
            return (
              <PageCard key={item.id} className={cn('p-4', item.unlocked ? 'bg-c2' : 'bg-surface')} testid="achievement-card">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-body font-semibold text-ink-900">
                      {t(`stats.achievement.${item.id}.title`)}
                    </p>
                    <p className="mt-1 text-footnote leading-relaxed text-ink-500">
                      {t(`stats.achievement.${item.id}.desc`)}
                    </p>
                  </div>
                  <span
                    className={cn(
                      'flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-ink-900',
                      item.unlocked ? 'bg-ink-900 text-paper-100' : 'bg-cream text-ink-300'
                    )}
                  >
                    <Icon name={item.unlocked ? 'check' : 'minus'} size={16} />
                  </span>
                </div>
                <div className="mt-4 h-2 overflow-hidden rounded-pill border border-ink-900 bg-cream">
                  <div className="h-full bg-c3" style={{ width: `${percent}%` }} />
                </div>
                <p className="mt-1 text-caption tabular-nums text-ink-500">
                  {item.unlocked
                    ? t('p1.stats.unlocked-at', { when: formatDate(item.unlockedAt ?? Date.now()) })
                    : `${item.progress} / ${item.target}`}
                </p>
              </PageCard>
            )
          })}
        </div>
      </PageScaffold>
    )
  }

  if (view === 'records') {
    if (statsLayout === 'terminal') {
      return (
        <PageScaffold title={t('stats.sub.records')} subtitle={t('p1.stats.records-desc', { count: sessions.length })} testid="stats-page">
          <StatsTerminalRecords model={terminalModel} />
        </PageScaffold>
      )
    }
    return (
      <PageScaffold title={t('stats.sub.records')} subtitle={t('p1.stats.records-desc', { count: sessions.length })} testid="stats-page">
        {sessions.length === 0 ? (
          <EmptyPanel title={t('stats.no-data')} body={t('p1.stats.records-empty')} />
        ) : (
          <PageCard className="overflow-hidden p-0">
            <div className="grid grid-cols-[minmax(0,1fr)_88px_72px_72px] gap-3 border-b-2 border-ink-900 bg-cream px-4 py-2 text-caption font-semibold text-ink-500">
              <span>{t('p1.stats.records.book')}</span>
              <span>{t('p1.stats.records.time')}</span>
              <span className="text-right">{t('p1.stats.records.duration')}</span>
              <span className="text-right">{t('p1.stats.records.pages')}</span>
            </div>
            <ol className="divide-y divide-ink-900/10" data-testid="stats-records">
              {sessions.map((session) => (
                <li key={session.id} className="grid grid-cols-[minmax(0,1fr)_88px_72px_72px] items-center gap-3 px-4 py-2.5 text-callout">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-ink-900">
                      {session.bookTitle ?? t('p1.stats.records.remote')}
                    </span>
                    <span className="text-caption text-ink-400">
                      {session.bookKind === 'comic' ? t('shelf.kind.comic') : session.bookKind === 'novel' ? t('shelf.kind.novel') : t('p1.stats.records.unknown')}
                    </span>
                  </span>
                  <span className="text-footnote text-ink-500">{formatRelative(session.startedAt)}</span>
                  <span className="text-right tabular-nums text-ink-700">{formatDuration(session.seconds)}</span>
                  <span className="text-right tabular-nums text-ink-700">{session.pagesRead}</span>
                </li>
              ))}
            </ol>
          </PageCard>
        )}
      </PageScaffold>
    )
  }

  if (statsLayout === 'terminal') {
    return (
      <PageScaffold
        title={t('stats.title')}
        subtitle={t('stats.subtitle')}
        testid="stats-page"
        actions={
          <Button variant="secondary" size="sm" icon="chart" onClick={() => useAppStore.getState().pushRoute({ name: 'stats', view: 'records' })}>
            {t('stats.sub.records')}
          </Button>
        }
      >
        <StatsTerminalOverview model={terminalModel} />
      </PageScaffold>
    )
  }

  return (
    <PageScaffold
      title={t('stats.title')}
      subtitle={t('stats.subtitle')}
      testid="stats-page"
      actions={
        <Button variant="secondary" size="sm" icon="chart" onClick={() => useAppStore.getState().pushRoute({ name: 'stats', view: 'records' })}>
          {t('stats.sub.records')}
        </Button>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile label={t('stats.total')} value={formatDuration(stats.totalSeconds)} hint={t('stats.sessions-value', { sessions: stats.totalSessions, books: stats.readingBooks })} tone="sun" />
        <KpiTile label={t('stats.today')} value={formatDuration(stats.todaySeconds)} hint={t('p1.stats.target-hint', { minutes: dailyMinutes })} tone="coral" />
        <KpiTile label={t('stats.streak')} value={t('stats.days', { count: stats.streakDays })} hint={t('p1.stats.streak-hint')} tone="mint" />
        <KpiTile label={t('stats.finished')} value={t('stats.books', { count: stats.finishedBooks })} hint={t('p1.stats.finished-hint')} tone="sky" />
      </div>

      <div className="mt-5 grid gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(280px,0.9fr)]">
        <PageCard className="p-4" testid="stats-heatmap">
          <PageSection
            title={t('stats.heatmap.title')}
            aside={<span className="text-caption text-ink-400">{t('stats.heatmap.hint', { weeks: 20 })}</span>}
          >
            <Heatmap stats={stats} />
            <div className="mt-2 flex items-center justify-end gap-1 text-caption text-ink-400">
              {t('stats.heatmap.less')}
              {HEAT.map((className) => (
                <span key={className} className={cn('h-3 w-3 rounded-control border-2 border-ink-900', className)} />
              ))}
              {t('stats.heatmap.more')}
            </div>
          </PageSection>
        </PageCard>

        <PageCard className="flex flex-col items-center p-4" testid="stats-goal-ring">
          <ProgressRing value={goalPercent / 100} size={148} strokeWidth={14} showValue label={t('stats.goal.title')} />
          <p className="mt-3 text-body font-semibold text-ink-900">{t('stats.goal.title')}</p>
          <p className="mt-1 text-center text-callout text-ink-500">
            {goalPercent >= 100
              ? t('stats.goal.met', { minutes: dailyMinutes })
              : t('stats.goal.remaining', { minutes: remainingMinutes })}
          </p>
          <Button variant="secondary" size="sm" className="mt-3" onClick={() => useAppStore.getState().pushRoute({ name: 'stats', view: 'goals' })}>
            {t('p1.stats.edit-goal')}
          </Button>
        </PageCard>
      </div>

      <div className="mt-5 grid gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(280px,0.9fr)]">
        <PageCard className="p-4">
          <PageSection title={t('p1.stats.last7')} aside={<span className="text-caption text-ink-400">{formatDuration(weekSeconds)}</span>}>
            <div className="flex h-[150px] items-end gap-2" data-testid="stats-week-bars">
              {last7.map((day) => (
                <div key={day.date} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                  <span className="text-caption tabular-nums text-ink-400">{day.seconds >= 60 ? Math.round(day.seconds / 60) : ''}</span>
                  <div className="flex w-full flex-1 items-end">
                    <div
                      className="w-full rounded-t-sub border-2 border-b-0 border-ink-900 bg-c2"
                      style={{ height: `${Math.max(4, Math.round((day.seconds / max7) * 100))}%` }}
                      title={`${day.date} · ${formatDuration(day.seconds)}`}
                    />
                  </div>
                  <span className="text-caption text-ink-400">{day.date.slice(5)}</span>
                </div>
              ))}
            </div>
          </PageSection>
          <div className="mt-4 grid grid-cols-3 gap-2 border-t-2 border-dashed border-dash pt-3">
            <MiniFact label={t('p1.stats.week-days')} value={t('stats.days', { count: weekDays })} />
            <MiniFact label={t('p1.stats.week-avg')} value={formatDuration(Math.round(weekSeconds / 7))} />
            <MiniFact label={t('p1.stats.week-best')} value={formatDuration(Math.max(0, ...last7.map((day) => day.seconds)))} />
          </div>
        </PageCard>

        <PageCard className="p-4">
          <PageSection title={t('p1.stats.kind')}>
            <div className="space-y-2.5">
              <KindLine label={t('shelf.kind.comic')} value={kindCount.comic} total={books.length} tone="bg-c1" />
              <KindLine label={t('shelf.kind.novel')} value={kindCount.novel} total={books.length} tone="bg-c3" />
              <KindLine label={t('p1.stats.kind-other')} value={kindCount.other} total={books.length} tone="bg-c4" />
            </div>
          </PageSection>
          <div className="mt-4 flex items-center justify-between gap-2 border-t-2 border-dashed border-dash pt-3">
            <span className="text-callout font-semibold text-ink-900">{t('stats.achievements.title')}</span>
            <span className="text-caption text-ink-500">
              {t('stats.achievements.count', { unlocked: achievements.filter((item) => item.unlocked).length, total: achievements.length })}
            </span>
            <Button variant="quiet" size="sm" onClick={() => useAppStore.getState().pushRoute({ name: 'stats', view: 'achievements' })}>
              {t('p1.common.view')}
            </Button>
          </div>
        </PageCard>
      </div>

      <PageCard className="mt-5 p-0" testid="stats-recent">
        <div className="flex items-center justify-between border-b-2 border-ink-900 px-4 py-2.5">
          <span className="text-title-3 text-ink-900">{t('p1.stats.recent')}</span>
          <Button variant="quiet" size="sm" onClick={() => useAppStore.getState().pushRoute({ name: 'stats', view: 'records' })}>
            {t('stats.sub.records')}
          </Button>
        </div>
        {sessions.length === 0 ? (
          <p className="px-4 py-8 text-center text-callout text-ink-400">{t('stats.no-data')}</p>
        ) : (
          <ol className="divide-y divide-ink-900/10">
            {sessions.slice(0, 6).map((session) => (
              <li key={session.id} className="flex items-center gap-3 px-4 py-2 text-callout">
                <Icon name="clock" size={16} className="shrink-0 text-ink-400" />
                <span className="min-w-0 flex-1 truncate font-semibold text-ink-900">{session.bookTitle ?? t('p1.stats.records.remote')}</span>
                <span className="text-footnote text-ink-400">{formatRelative(session.startedAt)}</span>
                <span className="tabular-nums text-ink-700">{formatDuration(session.seconds)}</span>
              </li>
            ))}
          </ol>
        )}
      </PageCard>

      <p className="mt-4 text-footnote leading-relaxed text-ink-400">{t('stats.note')}</p>
    </PageScaffold>
  )
}

function Heatmap({ stats }: { stats: ReadingStats }): JSX.Element {
  const days = stats.days.slice(-140)
  const max = Math.max(1, ...days.map((day) => day.seconds))
  return (
    <div className="grid grid-flow-col grid-rows-7 gap-1" role="img" aria-label={t('stats.heatmap.title')}>
      {days.map((day) => {
        const level = heatLevel(day.seconds, max)
        return (
          <span
            key={day.date}
            className={cn('h-3.5 w-3.5 rounded-control border-2 border-ink-900', HEAT[level])}
            title={`${day.date} · ${formatDuration(day.seconds)}`}
          />
        )
      })}
    </div>
  )
}

function KindLine({ label, value, total, tone }: { label: string; value: number; total: number; tone: string }): JSX.Element {
  const percent = total === 0 ? 0 : Math.round((value / total) * 100)
  return (
    <div>
      <div className="flex items-center justify-between text-callout">
        <span className="font-semibold text-ink-700">{label}</span>
        <span className="tabular-nums text-ink-500">
          {value} · {percent}%
        </span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-pill border border-ink-900 bg-cream">
        <div className={cn('h-full', tone)} style={{ width: `${percent}%` }} />
      </div>
    </div>
  )
}

function HabitLine({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div>
      <p className="text-caption font-semibold text-ink-400">{label}</p>
      <p className="mt-0.5 text-title-2 tabular-nums text-ink-900">{value}</p>
    </div>
  )
}

function MiniFact({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="text-center">
      <p className="text-caption text-ink-400">{label}</p>
      <p className="text-callout font-semibold tabular-nums text-ink-900">{value}</p>
    </div>
  )
}


