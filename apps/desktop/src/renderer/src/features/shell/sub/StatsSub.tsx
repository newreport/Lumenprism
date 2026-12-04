import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import type { StatsView } from '@/store/slices/route'
import { SubGroup, SubRow } from './SubParts'

const VIEWS: Array<{ view: StatsView; label: string; icon: 'chart' | 'grid' | 'star' | 'check' | 'download' }> = [
  { view: 'overview', label: t('stats.sub.overview'), icon: 'chart' },
  { view: 'heatmap', label: t('stats.sub.heatmap'), icon: 'grid' },
  { view: 'goals', label: t('stats.sub.goals'), icon: 'star' },
  { view: 'achievements', label: t('stats.sub.achievements'), icon: 'check' },
  { view: 'export', label: t('stats.sub.export'), icon: 'download' }
]

/** 统计二级栏：P0 概览用现有统计页，其余分组给出入口，内容随 P1 补齐。 */
export function StatsSub(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const current = route.name === 'stats' ? route.view : null

  return (
    <aside className="flex w-sidebar shrink-0 flex-col border-r-2 border-ink-900 bg-surface">
      <div className="flex h-12 shrink-0 items-center border-b-2 border-ink-900 px-3 text-callout font-extrabold text-ink-900">
        {t('shell.rail.stats')}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4 lp-scroll">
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
