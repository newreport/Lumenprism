import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import type { ContinueView } from '@/store/slices/route'
import { SubGroup, SubRow, useSubScrollMemory } from './SubParts'

// getter：模块级求值会冻结加载时的语言（见 P0-4）。
const VIEWS: Array<{ view: ContinueView; label: string; icon: 'play' | 'clock' | 'check' }> = [
  { view: 'reading', get label() { return t('continue.sub.reading') }, icon: 'play' },
  { view: 'queue', get label() { return t('continue.sub.queue') }, icon: 'clock' },
  { view: 'finished', get label() { return t('continue.sub.finished') }, icon: 'check' }
]

/** 续读二级栏：P0 只有导航，页面内容在 P1 落地。 */
export function ContinueSub(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const current = route.name === 'continue' ? route.view : null
  const scrollRef = useSubScrollMemory('continue')

  return (
    <aside
      data-lp-subnav="continue"
      className="lp-sub-sidebar flex w-sidebar shrink-0 flex-col border-r-2 border-ink-900 bg-surface"
    >
      <div className="lp-sub-header flex h-12 shrink-0 items-center border-b-2 border-ink-900 px-3 text-callout font-semibold text-ink-900">
        {t('shell.rail.continue')}
      </div>
      <div ref={scrollRef} data-lp-scroll className="lp-sub-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-4 lp-scroll">
        <SubGroup title={t('continue.group.shelf')}>
          {VIEWS.map((item) => (
            <SubRow
              key={item.view}
              icon={item.icon}
              label={item.label}
              active={current === item.view}
              onClick={() => pushRoute({ name: 'continue', view: item.view })}
            />
          ))}
        </SubGroup>
      </div>
    </aside>
  )
}
