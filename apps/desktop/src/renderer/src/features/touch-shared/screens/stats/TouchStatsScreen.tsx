import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReadingAchievementId, ReadingAchievementInfo } from '../../../../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { useReadingStats } from '@/store/readingStatsCache'
import { useT } from '@/lib/i18n'
import { formatDate, formatDuration, formatRelative } from '@/lib/format'
import { Button, Icon, Slider } from '@/ui'
import type {
  TouchHeaderComponent,
  TouchSubTabsComponent,
  TouchScrollMemory
} from '../../types'


type StatsView = 'overview' | 'goals' | 'achievements' | 'records'

const STATS_VIEWS: readonly StatsView[] = [
  'overview',
  'goals',
  'achievements',
  'records'
]

const ACHIEVEMENT_IDS: readonly ReadingAchievementId[] = [
  'first-book',
  'hours-100',
  'streak-7',
  'streak-30',
  'annotations-1000'
]

function achievementPercent(item: ReadingAchievementInfo): number {
  return Math.min(100, Math.round((item.progress / Math.max(1, item.target)) * 100))
}

/**
 * 统计屏（第十七批从零重建，不再共用桌面 StatsScreen）。
 *
 * overview：KPI 大数字 + 最近 7 天横条 + 书库构成；
 * goals：今日进度 + 每日目标滑杆（window.reader.reading.goal/setGoal）；
 * achievements：成就 / 里程碑手机行；
 * records：阅读会话手机行。
 * 数据失败或为空时给空态，不阻塞整屏。
 */


export function useTouchStatsModel(view: string, useScrollMemory: TouchScrollMemory) {
  const t = useT()
  const pushRoute = useAppStore((state) => state.pushRoute)
  const books = useAppStore((state) => state.books)
  const pushToast = useAppStore((state) => state.pushToast)

  const current: StatsView = STATS_VIEWS.includes(view as StatsView)
    ? (view as StatsView)
    : 'overview'

  // 三端共享统计缓存：二次进入立即渲染，books 变化 / TTL 到期后后台静默刷新。
  const { stats, goal, achievements, sessions, loading, failed, patchGoal, patchStats } =
    useReadingStats()
  const [draftMinutes, setDraftMinutes] = useState(() => goal?.dailyMinutes ?? 30)
  const draftInitRef = useRef(false)
  // 仅首次拿到目标时同步草稿；之后不覆盖用户正在编辑的滑杆值。
  useEffect(() => {
    if (!draftInitRef.current && goal) {
      draftInitRef.current = true
      setDraftMinutes(goal.dailyMinutes)
    }
  }, [goal])
  const [saving, setSaving] = useState(false)
  /* 记录列表先渲染 20 条（页面高度上限 3000px），点「全部显示」再加 40 条。 */
  const [recordLimit, setRecordLimit] = useState(20)

  const scrollRef = useScrollMemory<HTMLDivElement>(`stats:${current}`)

  const saveGoal = async (): Promise<void> => {
    setSaving(true)
    try {
      const next = await window.reader.reading.setGoal(draftMinutes)
      patchGoal(next)
      pushToast(t('stats.goal.saved'), 'success')
      patchStats(await window.reader.reading.stats())
    } catch (cause) {
      pushToast(
        cause instanceof Error ? cause.message : t('stats.goal.save-failed'),
        'error'
      )
    } finally {
      setSaving(false)
    }
  }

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

  const last7 = useMemo(() => stats?.days.slice(-7) ?? [], [stats])
  const weekSeconds = useMemo(
    () => last7.reduce((sum, day) => sum + day.seconds, 0),
    [last7]
  )
  const weekDays = useMemo(() => last7.filter((day) => day.seconds > 0).length, [last7])
  const max7 = Math.max(60, ...last7.map((day) => day.seconds))

  const dailyMinutes = goal?.dailyMinutes ?? 30
  const todaySeconds = stats?.todaySeconds ?? 0
  const dailySeconds = dailyMinutes * 60
  const goalPercent = Math.min(
    100,
    Math.round((todaySeconds / Math.max(1, dailySeconds)) * 100)
  )
  const remainingMinutes = Math.max(0, Math.ceil((dailySeconds - todaySeconds) / 60))

  const achievementText = useMemo(() => {
    const map: Record<ReadingAchievementId, { title: string; desc: string }> = {
      'first-book': {
        title: t('stats.achievement.first-book.title'),
        desc: t('stats.achievement.first-book.desc')
      },
      'hours-100': {
        title: t('stats.achievement.hours-100.title'),
        desc: t('stats.achievement.hours-100.desc')
      },
      'streak-7': {
        title: t('stats.achievement.streak-7.title'),
        desc: t('stats.achievement.streak-7.desc')
      },
      'streak-30': {
        title: t('stats.achievement.streak-30.title'),
        desc: t('stats.achievement.streak-30.desc')
      },
      'annotations-1000': {
        title: t('stats.achievement.annotations-1000.title'),
        desc: t('stats.achievement.annotations-1000.desc')
      }
    }
    return map
  }, [t])

  const kpis = stats
    ? [
        {
          label: t('stats.total'),
          value: formatDuration(stats.totalSeconds),
          hint: t('stats.sessions-value', {
            sessions: stats.totalSessions,
            books: stats.readingBooks
          })
        },
        {
          label: t('stats.today'),
          value: formatDuration(stats.todaySeconds),
          hint: t('p1.stats.target-hint', { minutes: dailyMinutes })
        },
        {
          label: t('stats.streak'),
          value: t('stats.days', { count: stats.streakDays }),
          hint: t('p1.stats.streak-hint')
        },
        {
          label: t('stats.finished'),
          value: t('stats.books', { count: stats.finishedBooks }),
          hint: t('p1.stats.finished-hint')
        }
      ]
    : []

  const kinds = [
    { label: t('shelf.kind.comic'), count: kindCount.comic, tone: 'bg-c1' },
    { label: t('shelf.kind.novel'), count: kindCount.novel, tone: 'bg-c3' },
    { label: t('p1.stats.kind-other'), count: kindCount.other, tone: 'bg-c4' }
  ]
  const kindMax = Math.max(1, kindCount.comic, kindCount.novel, kindCount.other)

  const unlockedCount = achievements.filter((item) => item.unlocked).length


  return {
    stats,
    goal,
    achievements,
    sessions,
    loading,
    failed,
    patchGoal,
    patchStats,
    draftMinutes,
    setDraftMinutes,
    saving,
    setSaving,
    recordLimit,
    setRecordLimit,
    t,
    pushRoute,
    books,
    pushToast,
    current,
    draftInitRef,
    scrollRef,
    saveGoal,
    kindCount,
    last7,
    weekSeconds,
    weekDays,
    max7,
    dailyMinutes,
    todaySeconds,
    dailySeconds,
    goalPercent,
    remainingMinutes,
    achievementText,
    kpis,
    kinds,
    kindMax,
    unlockedCount,
    view,
  }
}

export type useTouchStatsModelType = ReturnType<typeof useTouchStatsModel>


interface TouchStatsHeaderProps {
  model: useTouchStatsModelType
  Header: TouchHeaderComponent
  SubTabs: TouchSubTabsComponent
  tabsTestId: string
}

export function TouchStatsHeader({ model, Header, SubTabs, tabsTestId }: TouchStatsHeaderProps): JSX.Element {
  const { t, stats, current, pushRoute, view, achievements } = model
  return (
    <>
      <Header title={t('stats.title')} testid="mobile-stats-header" />
      <SubTabs
        label={t('stats.title')}
        testId={tabsTestId}
        value={current}
        onChange={(next) => pushRoute({ name: 'stats', view: next })}
        options={[
          { value: 'overview', label: t('stats.sub.overview') },
          { value: 'goals', label: t('stats.sub.goals') },
          { value: 'achievements', label: t('stats.sub.achievements') },
          { value: 'records', label: t('stats.sub.records') }
        ]}
      />
    </>
  )
}


interface TouchStatsBodyProps {
  model: useTouchStatsModelType
}

export function TouchStatsBody({ model }: TouchStatsBodyProps): JSX.Element {
  const { loading, stats, t, failed, current, kpis, last7, weekSeconds, max7, kinds, kindMax, goal, draftMinutes, goalPercent, dailyMinutes, remainingMinutes, setDraftMinutes, saving, saveGoal, weekDays, achievements, unlockedCount, achievementText, sessions, recordLimit, setRecordLimit } = model
  return (
    <>
        {loading ? (
          <p className="lp-v17-empty" data-testid="stats-loading">
            {t('common.loading')}
          </p>
        ) : failed || stats === null ? (
          <div className="lp-v17-empty" data-testid="stats-error">
            <p className="lp-v17-stats-empty-title">{t('stats.no-data')}</p>
            <p className="lp-v17-stats-empty-body">{t('p1.stats.records-empty')}</p>
          </div>
        ) : current === 'overview' ? (
          <div className="lp-v17-stats-overview" data-testid="stats-overview">
            <div className="lp-v17-stats-kpi-grid">
              {kpis.map((kpi) => (
                <div key={kpi.label} className="lp-v17-stats-kpi">
                  <span className="lp-v17-stats-kpi-label">{kpi.label}</span>
                  <span className="lp-v17-stats-kpi-value">{kpi.value}</span>
                  <span className="lp-v17-stats-kpi-hint">{kpi.hint}</span>
                </div>
              ))}
            </div>

            <section className="lp-v17-stats-card">
              <header className="lp-v17-stats-card-head">
                <h2>{t('p1.stats.last7')}</h2>
                <span className="lp-v17-stats-card-aside">{formatDuration(weekSeconds)}</span>
              </header>
              <div className="lp-v17-stats-week">
                {last7.map((day) => {
                  const widthPct =
                    day.seconds > 0
                      ? Math.max(4, Math.round((day.seconds / max7) * 100))
                      : 0
                  return (
                    <div key={day.date} className="lp-v17-stats-week-row">
                      <span className="lp-v17-stats-week-date">{day.date.slice(5)}</span>
                      <span className="lp-v17-stats-week-track">
                        <span
                          className="lp-v17-stats-week-fill"
                          style={{ width: `${widthPct}%` }}
                        />
                      </span>
                      <span className="lp-v17-stats-week-value">
                        {day.seconds >= 60 ? Math.round(day.seconds / 60) : ''}
                      </span>
                    </div>
                  )
                })}
              </div>
            </section>

            <section className="lp-v17-stats-card">
              <header className="lp-v17-stats-card-head">
                <h2>{t('p1.stats.kind')}</h2>
              </header>
              <div className="lp-v17-stats-kind">
                {kinds.map((kind) => (
                  <div key={kind.label} className="lp-v17-stats-kind-row">
                    <span className="lp-v17-stats-kind-label">{kind.label}</span>
                    <span className="lp-v17-stats-kind-track">
                      <span
                        className={`lp-v17-stats-kind-fill ${kind.tone}`}
                        style={{ width: `${Math.round((kind.count / kindMax) * 100)}%` }}
                      />
                    </span>
                    <span className="lp-v17-stats-kind-value">{kind.count}</span>
                  </div>
                ))}
              </div>
            </section>

            <p className="lp-v17-stats-note">{t('stats.note')}</p>
          </div>
        ) : current === 'goals' ? (
          <div className="lp-v17-stats-goals" data-testid="stats-goals">
            <section className="lp-v17-stats-card">
              <header className="lp-v17-stats-card-head">
                <h2>{t('stats.goal.title')}</h2>
                <span className="lp-v17-stats-goal-pill">
                  {draftMinutes} {t('stats.goal.minutes')}
                </span>
              </header>
              <div className="lp-v17-stats-goal-progress">
                <span className="lp-v17-stats-goal-percent">{goalPercent}%</span>
                <span className="lp-v17-stats-goal-track">
                  <span
                    className="lp-v17-stats-goal-fill"
                    style={{ width: `${goalPercent}%` }}
                  />
                </span>
                <p className="lp-v17-stats-goal-hint">
                  {goalPercent >= 100
                    ? t('stats.goal.met', { minutes: dailyMinutes })
                    : t('stats.goal.remaining', { minutes: remainingMinutes })}
                </p>
              </div>
            </section>

            <section className="lp-v17-stats-card" data-testid="stats-goal-editor">
              <p className="lp-v17-stats-editor-desc">{t('p1.stats.goal-editor-desc')}</p>
              <Slider
                label={t('stats.goal.daily')}
                min={10}
                max={180}
                step={5}
                value={draftMinutes}
                onChange={setDraftMinutes}
                format={(value) => `${value} ${t('stats.goal.minutes')}`}
              />
              <div className="lp-v17-stats-slider-scale">
                <span>10</span>
                <span>180</span>
              </div>
              <div className="lp-v17-stats-goal-actions">
                <Button
                  variant="primary"
                  size="primary"
                  fullWidth
                  loading={saving}
                  onClick={() => void saveGoal()}
                >
                  {t('stats.goal.save')}
                </Button>
                <Button
                  variant="secondary"
                  size="secondary"
                  fullWidth
                  onClick={() => setDraftMinutes(goal?.dailyMinutes ?? 30)}
                >
                  {t('common.cancel')}
                </Button>
              </div>
              <p className="lp-v17-stats-week-derived">
                {t('p1.stats.week-derived', {
                  hours: ((draftMinutes * 7) / 60).toFixed(1)
                })}
              </p>
            </section>

            <section className="lp-v17-stats-card">
              <div className="lp-v17-stats-habits">
                <div className="lp-v17-stats-habit">
                  <span className="lp-v17-stats-habit-label">{t('p1.stats.habit.days')}</span>
                  <span className="lp-v17-stats-habit-value">
                    {t('stats.days', { count: weekDays })}
                  </span>
                </div>
                <div className="lp-v17-stats-habit">
                  <span className="lp-v17-stats-habit-label">{t('p1.stats.habit.avg')}</span>
                  <span className="lp-v17-stats-habit-value">
                    {formatDuration(Math.round(weekSeconds / 7))}
                  </span>
                </div>
                <div className="lp-v17-stats-habit">
                  <span className="lp-v17-stats-habit-label">{t('p1.stats.habit.best')}</span>
                  <span className="lp-v17-stats-habit-value">
                    {formatDuration(Math.max(0, ...last7.map((day) => day.seconds)))}
                  </span>
                </div>
              </div>
            </section>
          </div>
        ) : current === 'achievements' ? (
          <div className="lp-v17-stats-achievements" data-testid="stats-achievements">
            <p className="lp-v17-stats-count-line">
              {t('stats.achievements.count', {
                unlocked: unlockedCount,
                total: achievements.length
              })}
            </p>
            {achievements.length === 0 ? (
              <div className="lp-v17-empty">{t('stats.no-data')}</div>
            ) : (
              achievements.map((item) => {
                const text = achievementText[item.id]
                const percent = achievementPercent(item)
                return (
                  <section
                    key={item.id}
                    className={`lp-v17-stats-achievement${item.unlocked ? ' is-unlocked' : ''}`}
                    data-testid="achievement-card"
                    data-achievement={item.id}
                  >
                    <span
                      className={`lp-v17-stats-achievement-icon${item.unlocked ? ' is-on' : ''}`}
                      aria-hidden="true"
                    >
                      <Icon name={item.unlocked ? 'check' : 'minus'} size={20} />
                    </span>
                    <span className="lp-v17-stats-achievement-main">
                      <span className="lp-v17-stats-achievement-title">
                        {text?.title ?? item.id}
                      </span>
                      <span className="lp-v17-stats-achievement-desc">
                        {text?.desc ?? ''}
                      </span>
                      <span className="lp-v17-stats-achievement-track">
                        <span
                          className="lp-v17-stats-achievement-fill"
                          style={{ width: `${percent}%` }}
                        />
                      </span>
                      <span className="lp-v17-stats-achievement-meta">
                        {item.unlocked
                          ? t('p1.stats.unlocked-at', {
                              when: formatDate(item.unlockedAt ?? Date.now())
                            })
                          : `${item.progress} / ${item.target}`}
                      </span>
                    </span>
                  </section>
                )
              })
            )}
          </div>
        ) : (
          <div className="lp-v17-stats-records" data-testid="stats-records">
            <p className="lp-v17-stats-count-line">
              {t('p1.stats.records-desc', { count: sessions.length })}
            </p>
            {sessions.length === 0 ? (
              <div className="lp-v17-empty">
                <p className="lp-v17-stats-empty-title">{t('stats.no-data')}</p>
                <p className="lp-v17-stats-empty-body">{t('p1.stats.records-empty')}</p>
              </div>
            ) : (
              <ol className="lp-v17-stats-record-list">
                {sessions.slice(0, recordLimit).map((session) => {
                  const kindLabel =
                    session.bookKind === 'comic'
                      ? t('shelf.kind.comic')
                      : session.bookKind === 'novel'
                        ? t('shelf.kind.novel')
                        : t('p1.stats.records.unknown')
                  return (
                    <li key={session.id} className="lp-v17-stats-record-row">
                      <span className="lp-v17-stats-record-main">
                        <span className="lp-v17-stats-record-title">
                          {session.bookTitle ?? t('p1.stats.records.remote')}
                        </span>
                        <span className="lp-v17-stats-record-meta">
                          {kindLabel} · {formatRelative(session.startedAt)}
                        </span>
                      </span>
                      <span className="lp-v17-stats-record-duration">
                        {formatDuration(session.seconds)}
                      </span>
                      <span
                        className="lp-v17-stats-record-pages"
                        aria-label={t('p1.stats.records.pages')}
                      >
                        {t('common.pages', { count: session.pagesRead })}
                      </span>
                    </li>
                  )
                })}
              </ol>
            )}
            {sessions.length > recordLimit ? (
              <Button
                variant="secondary"
                size="secondary"
                fullWidth
                className="lp-v17-stats-records-more"
                onClick={() => setRecordLimit((current) => current + 40)}
              >
                {t('common.show-all')}
              </Button>
            ) : null}
          </div>
        )}
    </>
  )
}

