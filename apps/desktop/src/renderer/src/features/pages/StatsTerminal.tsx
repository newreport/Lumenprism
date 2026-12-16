/**
 * 统计页「终端结构」变体（主题插件 layout.stats = 'terminal'）。
 *
 * 与卡片版共用同一份数据与全部派生口径：父组件 StatsScreen 负责取数与计算，
 * 这里只负责把结果排成等宽字体的命令行输出。任何指标都不在本文件里另算一套。
 *
 * 约定：
 * - 分节标题统一是 `> 标题`，纯文本条形用 █ / ░，表格用等宽网格对齐；
 * - 所有 data-testid 与卡片版同名（stats-page 由外层 PageScaffold 携带）；
 * - 不新增文案：全部文字来自既有 i18n key，`>` / `$` / `█` 等只是排版符号。
 */

import type { ReactNode } from 'react'
import type {
  ReadingAchievementInfo,
  ReadingGoalInfo,
  ReadingSessionRow,
  ReadingStats,
  ReadingStatsDay
} from '../../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { formatDate, formatDuration, formatRelative } from '@/lib/format'
import { Button, Icon, Slider } from '@/ui'

/** 父组件算好后传入的全部数据；字段与卡片版使用的派生值一一对应。 */
export interface StatsTerminalModel {
  stats: ReadingStats
  goal: ReadingGoalInfo | null
  achievements: ReadingAchievementInfo[]
  sessions: ReadingSessionRow[]
  kindCount: { comic: number; novel: number; other: number }
  /** 书库总数（含已归档），与卡片版 KindLine 的 total={books.length} 一致。 */
  bookTotal: number
  last7: ReadingStatsDay[]
  weekSeconds: number
  weekDays: number
  max7: number
  todaySeconds: number
  dailyMinutes: number
  remainingMinutes: number
  goalPercent: number
  draftMinutes: number
  weekTargetMinutes: number
  onDraftMinutesChange: (value: number) => void
  onSaveGoal: () => void
}

/** 热力图分级：与卡片版 Heatmap 完全相同的映射（0 秒为 0 级，其余 1–4 级）。 */
export function heatLevel(seconds: number, max: number): number {
  if (seconds === 0) return 0
  return Math.min(4, 1 + Math.floor((seconds / max) * 3.999))
}

/** 成就进度百分比：与卡片版 achievements 列表相同的口径。 */
export function achievementPercent(item: ReadingAchievementInfo): number {
  return Math.min(100, Math.round((item.progress / Math.max(1, item.target)) * 100))
}

const HEAT_GLYPHS = ['·', '░', '▒', '▓', '█'] as const

function goView(view: 'records' | 'goals' | 'achievements'): void {
  useAppStore.getState().pushRoute({ name: 'stats', view })
}

/** 命令行分节：`> 标题`，右侧可放附加说明。 */
function TermSection({
  title,
  aside,
  testid,
  children,
  className
}: {
  title: string
  aside?: ReactNode
  testid?: string
  children: ReactNode
  className?: string
}): JSX.Element {
  return (
    <section data-testid={testid} className={cn('mt-6 first:mt-0', className)}>
      <header className="mb-2 flex items-baseline justify-between gap-3 border-b border-ink-900/30 pb-1">
        <h2 className="flex min-w-0 items-baseline gap-2 font-mono text-body font-semibold text-ink-900">
          <span aria-hidden="true" className="shrink-0 text-ink-500">
            {'>'}
          </span>
          <span className="truncate">{title}</span>
        </h2>
        {aside !== undefined ? (
          <span className="shrink-0 font-mono text-caption text-ink-400">{aside}</span>
        ) : null}
      </header>
      <div className="font-mono text-callout text-ink-700">{children}</div>
    </section>
  )
}

/** 文本进度条：filled 个 █，其余 ░。 */
function TermBar({
  percent,
  width = 20,
  className
}: {
  percent: number
  width?: number
  className?: string
}): JSX.Element {
  const clamped = Math.max(0, Math.min(100, percent))
  const filled = Math.round((clamped / 100) * width)
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block whitespace-pre text-ink-900', className)}
    >
      {'█'.repeat(filled)}
      {'░'.repeat(width - filled)}
    </span>
  )
}

/** 一行「标签 值 提示」，对应卡片版 KpiTile 的三行内容。 */
function TermKpiLine({
  label,
  value,
  hint
}: {
  label: string
  value: string
  hint?: string
}): JSX.Element {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-0.5">
      <span aria-hidden="true" className="shrink-0 text-ink-500">
        {'>'}
      </span>
      <span className="text-ink-500">{label}</span>
      <span className="tabular-nums font-semibold text-ink-900">{value}</span>
      {hint !== undefined ? <span className="text-caption text-ink-400">{hint}</span> : null}
    </div>
  )
}

/** 键值对行（目标编辑器里的习惯统计等）。 */
function TermFact({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="py-0.5">
      <p className="text-caption text-ink-400">{label}</p>
      <p className="tabular-nums text-body font-semibold text-ink-900">{value}</p>
    </div>
  )
}

/** 最近半年热力图的字符矩阵：按周分列、每列 7 天，顺序与卡片版 grid-flow-col 一致。 */
function TermHeatmap({ stats }: { stats: ReadingStats }): JSX.Element {
  const days = stats.days.slice(-140)
  const max = Math.max(1, ...days.map((day) => day.seconds))
  const weeks: ReadingStatsDay[][] = []
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7))
  }
  return (
    <div role="img" aria-label={t('stats.heatmap.title')} className="lp-term-heatmap overflow-x-auto" data-lp-scroll>
      {[0, 1, 2, 3, 4, 5, 6].map((row) => (
        <div key={row} className="whitespace-pre leading-5">
          {weeks.map((week, weekIndex) => {
            const day = week[row]
            if (!day) return <span key={weekIndex}> </span>
            const level = heatLevel(day.seconds, max)
            return (
              <span key={day.date} title={`${day.date} · ${formatDuration(day.seconds)}`}>
                {HEAT_GLYPHS[level]}
              </span>
            )
          })}
        </div>
      ))}
    </div>
  )
}

/** 书库构成单行：标签 + 数量/百分比 + 文本条。 */
function TermKindLine({
  label,
  value,
  total
}: {
  label: string
  value: number
  total: number
}): JSX.Element {
  const percent = total === 0 ? 0 : Math.round((value / total) * 100)
  return (
    <div className="py-1">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-semibold text-ink-700">{label}</span>
        <span className="tabular-nums text-ink-500">
          {value} · {percent}%
        </span>
      </div>
      <TermBar percent={percent} width={24} className="mt-1" />
    </div>
  )
}

/** 总览：先一段命令行摘要，再逐项列表。 */
export function StatsTerminalOverview({ model }: { model: StatsTerminalModel }): JSX.Element {
  const {
    stats,
    goal,
    achievements,
    sessions,
    kindCount,
    bookTotal,
    last7,
    weekSeconds,
    weekDays,
    max7,
    todaySeconds,
    dailyMinutes,
    remainingMinutes,
    goalPercent
  } = model

  const unlockedCount = achievements.filter((item) => item.unlocked).length
  const goalMet = goalPercent >= 100
  const goalStatus = goalMet
    ? t('stats.goal.met', { minutes: goal?.dailyMinutes ?? dailyMinutes })
    : t('stats.goal.remaining', { minutes: remainingMinutes })

  return (
    <div className="lp-term font-mono">
      {/* 总览命令行摘要：四张 KPI 的标签 / 数值 / 提示原样保留 */}
      <div className="border border-ink-900/40 bg-surface/50 p-4">
        <TermKpiLine
          label={t('stats.total')}
          value={formatDuration(stats.totalSeconds)}
          hint={t('stats.sessions-value', {
            sessions: stats.totalSessions,
            books: stats.readingBooks
          })}
        />
        <TermKpiLine
          label={t('stats.today')}
          value={formatDuration(todaySeconds)}
          hint={t('p1.stats.target-hint', { minutes: goal?.dailyMinutes ?? dailyMinutes })}
        />
        <TermKpiLine
          label={t('stats.streak')}
          value={t('stats.days', { count: stats.streakDays })}
          hint={t('p1.stats.streak-hint')}
        />
        <TermKpiLine
          label={t('stats.finished')}
          value={t('stats.books', { count: stats.finishedBooks })}
          hint={t('p1.stats.finished-hint')}
        />
      </div>

      <TermSection
        title={t('stats.heatmap.title')}
        aside={t('stats.heatmap.hint', { weeks: 20 })}
        testid="stats-heatmap"
      >
        <TermHeatmap stats={stats} />
        <div className="mt-2 flex items-center gap-2 text-caption text-ink-400">
          <span>{t('stats.heatmap.less')}</span>
          {HEAT_GLYPHS.map((glyph, index) => (
            <span key={index} aria-hidden="true">
              {glyph}
            </span>
          ))}
          <span>{t('stats.heatmap.more')}</span>
        </div>
      </TermSection>

      <TermSection title={t('stats.goal.title')} testid="stats-goal-ring">
        <div
          role="progressbar"
          aria-label={t('stats.goal.title')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={goalPercent}
          className="flex flex-wrap items-center gap-x-4 gap-y-2"
        >
          <TermBar percent={goalPercent} width={24} />
          <span className="tabular-nums font-semibold text-ink-900">{goalPercent}%</span>
        </div>
        <p className="mt-2 text-callout text-ink-500">{goalStatus}</p>
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => goView('goals')}
        >
          {t('p1.stats.edit-goal')}
        </Button>
      </TermSection>

      <TermSection
        title={t('p1.stats.last7')}
        aside={formatDuration(weekSeconds)}
      >
        <div className="space-y-1" data-testid="stats-week-bars">
          {last7.map((day) => {
            // 与卡片版一致：零秒也保留最小 4% 的视觉高度；分钟数仅在 >=60 时显示。
            const heightPercent = Math.max(
              4,
              Math.round((day.seconds / max7) * 100)
            )
            const filled = Math.max(1, Math.round((heightPercent / 100) * 18))
            return (
              <div
                key={day.date}
                className="flex items-center gap-2"
                title={`${day.date} · ${formatDuration(day.seconds)}`}
              >
                <span className="w-12 shrink-0 text-caption text-ink-400">
                  {day.date.slice(5)}
                </span>
                <span aria-hidden="true" className="inline-block whitespace-pre text-ink-900">
                  {'█'.repeat(filled)}
                  {'░'.repeat(18 - filled)}
                </span>
                <span className="w-10 shrink-0 text-right text-caption tabular-nums text-ink-500">
                  {day.seconds >= 60 ? Math.round(day.seconds / 60) : ''}
                </span>
              </div>
            )
          })}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 border-t border-dashed border-ink-900/30 pt-3">
          <TermFact label={t('p1.stats.week-days')} value={t('stats.days', { count: weekDays })} />
          <TermFact
            label={t('p1.stats.week-avg')}
            value={formatDuration(Math.round(weekSeconds / 7))}
          />
          <TermFact
            label={t('p1.stats.week-best')}
            value={formatDuration(Math.max(0, ...last7.map((day) => day.seconds)))}
          />
        </div>
      </TermSection>

      <TermSection title={t('p1.stats.kind')}>
        <TermKindLine label={t('shelf.kind.comic')} value={kindCount.comic} total={bookTotal} />
        <TermKindLine label={t('shelf.kind.novel')} value={kindCount.novel} total={bookTotal} />
        <TermKindLine
          label={t('p1.stats.kind-other')}
          value={kindCount.other}
          total={bookTotal}
        />
      </TermSection>

      <TermSection title={t('stats.achievements.title')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-callout text-ink-500">
            {t('stats.achievements.count', {
              unlocked: unlockedCount,
              total: achievements.length
            })}
          </span>
          <Button variant="quiet" size="sm" onClick={() => goView('achievements')}>
            {t('p1.common.view')}
          </Button>
        </div>
      </TermSection>

      <TermSection
        title={t('p1.stats.recent')}
        testid="stats-recent"
        aside={
          <Button variant="quiet" size="sm" onClick={() => goView('records')}>
            {t('stats.sub.records')}
          </Button>
        }
      >
        {sessions.length === 0 ? (
          <p className="py-6 text-center text-callout text-ink-400">
            <span aria-hidden="true">{'>'} </span>
            {t('stats.no-data')}
          </p>
        ) : (
          <ul className="divide-y divide-ink-900/10">
            {sessions.slice(0, 6).map((session) => (
              <li key={session.id} className="flex items-baseline gap-3 py-1.5 text-callout">
                <span aria-hidden="true" className="shrink-0 text-ink-400">
                  ›
                </span>
                <span className="min-w-0 flex-1 truncate font-semibold text-ink-900">
                  {session.bookTitle ?? t('p1.stats.records.remote')}
                </span>
                <span className="shrink-0 text-footnote text-ink-400">
                  {formatRelative(session.startedAt)}
                </span>
                <span className="shrink-0 tabular-nums text-ink-700">
                  {formatDuration(session.seconds)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </TermSection>

      <p className="mt-6 text-footnote leading-relaxed text-ink-400">{t('stats.note')}</p>
    </div>
  )
}

/** 目标页：三项本周摘要 + 可编辑目标 + 本周习惯。 */
export function StatsTerminalGoals({ model }: { model: StatsTerminalModel }): JSX.Element {
  const {
    todaySeconds,
    weekSeconds,
    weekTargetMinutes,
    stats,
    remainingMinutes,
    draftMinutes,
    onDraftMinutesChange,
    onSaveGoal,
    goal,
    weekDays,
    last7
  } = model

  return (
    <div className="lp-term font-mono">
      <div className="border border-ink-900/40 bg-surface/50 p-4">
        <TermKpiLine
          label={t('p1.stats.today')}
          value={formatDuration(todaySeconds)}
          hint={t('stats.goal.remaining', { minutes: remainingMinutes })}
        />
        <TermKpiLine
          label={t('p1.stats.week')}
          value={formatDuration(weekSeconds)}
          hint={t('p1.stats.week-target', { hours: (weekTargetMinutes / 60).toFixed(1) })}
        />
        <TermKpiLine
          label={t('stats.streak')}
          value={t('stats.days', { count: stats.streakDays })}
          hint={t('p1.stats.streak-hint')}
        />
      </div>

      <section data-testid="stats-goal-editor" className="mt-5 border border-ink-900/40 p-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-body font-semibold text-ink-900">{t('stats.goal.title')}</p>
            <p className="mt-1 text-callout text-ink-500">{t('p1.stats.goal-editor-desc')}</p>
          </div>
          <span className="shrink-0 border border-ink-900 px-3 py-1 text-footnote font-semibold tabular-nums text-ink-900">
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
            onChange={onDraftMinutesChange}
          />
        </div>
        <div className="mt-2 flex justify-between text-caption text-ink-400">
          <span>10</span>
          <span>180</span>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button variant="primary" size="sm" onClick={() => void onSaveGoal()}>
            {t('stats.goal.save')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onDraftMinutesChange(goal?.dailyMinutes ?? 30)}
          >
            {t('common.cancel')}
          </Button>
          <span className="text-footnote text-ink-500">
            {t('p1.stats.week-derived', {
              hours: ((draftMinutes * 7) / 60).toFixed(1)
            })}
          </span>
        </div>

        <div className="mt-6 grid gap-3 border-t border-dashed border-ink-900/30 pt-4 md:grid-cols-3">
          <TermFact label={t('p1.stats.habit.days')} value={t('stats.days', { count: weekDays })} />
          <TermFact
            label={t('p1.stats.habit.avg')}
            value={formatDuration(Math.round(weekSeconds / 7))}
          />
          <TermFact
            label={t('p1.stats.habit.best')}
            value={formatDuration(Math.max(0, ...last7.map((day) => day.seconds)))}
          />
        </div>
      </section>
    </div>
  )
}

/** 成就页：逐条文本进度。 */
export function StatsTerminalAchievements({
  model
}: {
  model: StatsTerminalModel
}): JSX.Element {
  const { achievements } = model
  return (
    <div className="lp-term space-y-3 font-mono">
      {achievements.map((item) => {
        const percent = achievementPercent(item)
        return (
          <section
            key={item.id}
            data-testid="achievement-card"
            className={cn(
              'border border-ink-900/40 p-4',
              item.unlocked ? 'bg-c2/30' : 'bg-surface/50'
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-body font-semibold text-ink-900">
                  {t(`stats.achievement.${item.id}.title`)}
                </p>
                <p className="mt-1 text-footnote leading-relaxed text-ink-500">
                  {t(`stats.achievement.${item.id}.desc`)}
                </p>
              </div>
              <span
                className={cn(
                  'flex h-9 w-9 shrink-0 items-center justify-center border border-ink-900',
                  item.unlocked ? 'bg-ink-900 text-paper-100' : 'bg-cream text-ink-300'
                )}
              >
                <Icon name={item.unlocked ? 'check' : 'minus'} size={16} />
              </span>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <TermBar percent={percent} width={24} />
              <span className="shrink-0 text-caption tabular-nums text-ink-500">
                {item.unlocked
                  ? t('p1.stats.unlocked-at', {
                      when: formatDate(item.unlockedAt ?? Date.now())
                    })
                  : `${item.progress} / ${item.target}`}
              </span>
            </div>
          </section>
        )
      })}
    </div>
  )
}

/** 记录页：纯文本表格，列模板与卡片版一致。 */
export function StatsTerminalRecords({ model }: { model: StatsTerminalModel }): JSX.Element {
  const { sessions } = model
  if (sessions.length === 0) {
    return (
      <div className="border border-dashed border-ink-900/40 p-8 text-center font-mono">
        <p className="text-body font-semibold text-ink-900">{t('stats.no-data')}</p>
        <p className="mt-1 text-callout text-ink-500">{t('p1.stats.records-empty')}</p>
      </div>
    )
  }

  return (
    <div className="lp-term-records overflow-x-auto border border-ink-900/40 font-mono">
      <div className="lp-term-records-head grid grid-cols-[minmax(0,1fr)_88px_72px_72px] gap-3 border-b border-ink-900/40 bg-cream/60 px-4 py-2 text-caption font-semibold text-ink-500">
        <span>{t('p1.stats.records.book')}</span>
        <span>{t('p1.stats.records.time')}</span>
        <span className="text-right">{t('p1.stats.records.duration')}</span>
        <span className="text-right">{t('p1.stats.records.pages')}</span>
      </div>
      <ol className="lp-term-records-list" data-testid="stats-records">
        {sessions.map((session) => (
          <li
            key={session.id}
            className="grid grid-cols-[minmax(0,1fr)_88px_72px_72px] items-center gap-3 border-b border-ink-900/10 px-4 py-2.5 text-callout last:border-b-0"
          >
            <span className="min-w-0">
              <span className="block truncate font-semibold text-ink-900">
                {session.bookTitle ?? t('p1.stats.records.remote')}
              </span>
              <span className="text-caption text-ink-400">
                {session.bookKind === 'comic'
                  ? t('shelf.kind.comic')
                  : session.bookKind === 'novel'
                    ? t('shelf.kind.novel')
                    : t('p1.stats.records.unknown')}
              </span>
            </span>
            <span className="text-footnote text-ink-500">
              {formatRelative(session.startedAt)}
            </span>
            <span className="text-right tabular-nums text-ink-700">
              {formatDuration(session.seconds)}
            </span>
            <span className="text-right tabular-nums text-ink-700">
              {session.pagesRead}
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}
