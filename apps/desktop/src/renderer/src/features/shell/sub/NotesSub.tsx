import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import type { NotesView } from '@/store/slices/route'
import { SubGroup, SubRow } from './SubParts'

const VIEWS: Array<{ view: NotesView; label: string; icon: 'note' | 'book' | 'star' | 'download' }> = [
  { view: 'all', label: t('notes.sub.all'), icon: 'note' },
  { view: 'books', label: t('notes.sub.books'), icon: 'book' },
  { view: 'highlights', label: t('notes.sub.highlights'), icon: 'star' },
  { view: 'export', label: t('notes.sub.export'), icon: 'download' }
]

/** 笔记二级栏：P0 只有导航，页面内容在 P1 落地。 */
export function NotesSub(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const current = route.name === 'notes' ? route.view : null

  return (
    <aside className="flex w-sidebar shrink-0 flex-col border-r-2 border-ink-900 bg-surface">
      <div className="flex h-12 shrink-0 items-center border-b-2 border-ink-900 px-3 text-callout font-extrabold text-ink-900">
        {t('shell.rail.notes')}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4 lp-scroll">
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
