import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import type { NotesView } from '@/store/slices/route'
import { SubGroup, SubRow, useSubScrollMemory } from './SubParts'

// getter：模块级求值会冻结加载时的语言（见 P0-4）。
const VIEWS: Array<{ view: NotesView; label: string; icon: 'note' | 'grid' | 'download' }> = [
  { view: 'all', get label() { return t('notes.sub.all') }, icon: 'note' },
  { view: 'card', get label() { return t('notes.sub.card') }, icon: 'grid' },
  { view: 'export', get label() { return t('notes.sub.export') }, icon: 'download' }
]

/** 笔记二级栏：全部 / 摘录卡 / 导出到。 */
export function NotesSub(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const current = route.name === 'notes' ? route.view : null
  const scrollRef = useSubScrollMemory('notes')

  return (
    <aside
      data-lp-subnav="notes"
      className="lp-sub-sidebar flex w-sidebar shrink-0 flex-col border-r-2 border-ink-900 bg-surface"
    >
      <div className="lp-sub-header flex h-12 shrink-0 items-center border-b-2 border-ink-900 px-3 text-callout font-semibold text-ink-900">
        {t('shell.rail.notes')}
      </div>
      <div ref={scrollRef} data-lp-scroll className="lp-sub-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-4 lp-scroll">
        <SubGroup title={t('notes.group.shelf')}>
          {VIEWS.map((item) => (
            <SubRow
              key={item.view}
              icon={item.icon}
              label={item.label}
              active={current === item.view}
              onClick={() => pushRoute({ name: 'notes', view: item.view })}
            />
          ))}
        </SubGroup>
      </div>
    </aside>
  )
}
