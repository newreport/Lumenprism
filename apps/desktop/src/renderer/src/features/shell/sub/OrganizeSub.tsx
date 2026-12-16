import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import type { IconName } from '@/ui'
import type { OrganizeView } from '@/store/slices/route'
import { SubGroup, SubRow } from './SubParts'

// getter：模块级求值会冻结加载时的语言（见 P0-4）。
const VIEWS: Array<{ view: OrganizeView; label: string; icon: IconName }> = [
  { view: 'tags', get label() { return t('organize.sub.tags') }, icon: 'tag' },
  { view: 'collections', get label() { return t('organize.sub.collections') }, icon: 'collection' },
  // 书库体检从「书库 → 维护」搬来这里：它是一次整理动作，不是书库筛选
  { view: 'health', get label() { return t('health.title') }, icon: 'warning' }
]

/** 整理二级栏：标签 / 合集 / 书库体检。 */
export function OrganizeSub(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const current = route.name === 'organize' ? route.view : null

  return (
    <aside
      data-lp-subnav="organize"
      className="lp-sub-sidebar flex w-sidebar shrink-0 flex-col border-r-2 border-ink-900 bg-surface"
    >
      <div className="lp-sub-header flex h-12 shrink-0 items-center border-b-2 border-ink-900 px-3 text-callout font-semibold text-ink-900">
        {t('shell.rail.organize')}
      </div>
      <div data-lp-scroll className="lp-sub-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-4 lp-scroll">
        <SubGroup title={t('organize.group')}>
          {VIEWS.map((item) => (
            <SubRow
              key={item.view}
              icon={item.icon}
              label={item.label}
              active={current === item.view}
              onClick={() => pushRoute({ name: 'organize', view: item.view })}
            />
          ))}
        </SubGroup>
      </div>
    </aside>
  )
}
