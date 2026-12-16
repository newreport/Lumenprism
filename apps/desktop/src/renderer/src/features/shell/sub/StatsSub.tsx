import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import type { StatsView } from '@/store/slices/route'
import { SubGroup, SubRow, useSubScrollMemory } from './SubParts'

// getter：模块级求值会冻结加载时的语言（见 P0-4）。
const VIEWS: Array<{ view: StatsView; label: string; icon: 'chart' | 'star' | 'check' | 'list' }> = [
  { view: 'overview', get label() { return t('stats.sub.overview') }, icon: 'chart' },
  { view: 'goals', get label() { return t('stats.sub.goals') }, icon: 'star' },
  { view: 'achievements', get label() { return t('stats.sub.achievements') }, icon: 'check' },
  { view: 'records', get label() { return t('stats.sub.records') }, icon: 'list' }
]

/** 统计二级栏：总览 / 目标 / 成就 / 记录。 */
export function StatsSub(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const current = route.name === 'stats' ? route.view : null
  const scrollRef = useSubScrollMemory('stats')

  return (
    <aside
      data-lp-subnav="stats"
      className="lp-sub-sidebar flex w-sidebar shrink-0 flex-col border-r-2 border-ink-900 bg-surface"
    >
      <div className="lp-sub-header flex h-12 shrink-0 items-center border-b-2 border-ink-900 px-3 text-callout font-semibold text-ink-900">
        {t('shell.rail.stats')}
      </div>
      <div ref={scrollRef} data-lp-scroll className="lp-sub-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-4 lp-scroll">
        <SubGroup title={t('stats.group.shelf')}>
          {VIEWS.map((item) => (
            <SubRow
              key={item.view}
              icon={item.icon}
              label={item.label}
              active={current === item.view}
              onClick={() => pushRoute({ name: 'stats', view: item.view })}
            />
          ))}
        </SubGroup>
      </div>
    </aside>
  )
}
