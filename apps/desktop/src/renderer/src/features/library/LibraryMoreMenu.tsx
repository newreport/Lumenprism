import type { AnchorPoint } from '@/ui'
import type { ShelfFormat, ShelfSortKey } from '@reader/core'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { Button, Popover, SegmentedControl, Slider } from '@/ui'
import { SHELF_SORT_ORDER } from './shelfControls'

export interface LibraryMoreMenuProps {
  open: boolean
  compact: boolean
  anchor: AnchorPoint
  onClose: () => void
  returnFocus: HTMLElement | null
  onOpenGlobalSearch: () => void
  onOpenAnnotations: () => void
  onRescan: () => void
  onSelect: () => void
}

/** 页头 ⋯：只放低频动作与卡片大小，筛选条件不在这里重复。 */
export function LibraryMoreMenu({
  open,
  compact,
  anchor,
  onClose,
  returnFocus,
  onOpenGlobalSearch,
  onOpenAnnotations,
  onRescan,
  onSelect
}: LibraryMoreMenuProps): JSX.Element {
  const shelfCardScale = useAppStore((state) => state.shelfCardScale)
  const setShelfCardScale = useAppStore((state) => state.setBookCardScale)
  const scanning = useAppStore((state) => state.scanning)
  const setLibraryScope = useAppStore((state) => state.setLibraryScope)
  const sortKey = useAppStore((state) => state.sortKey)
  const setSortKey = useAppStore((state) => state.setSortKey)
  const sortDir = useAppStore((state) => state.sortDir)
  const setSortDir = useAppStore((state) => state.setSortDir)
  const shelfFormat = useAppStore((state) => state.shelfFormat)
  const setShelfFormat = useAppStore((state) => state.setShelfFormat)
  const format = shelfFormat

  const run = (action: () => void): void => {
    onClose()
    action()
  }

  const onFormat = (value: ShelfFormat): void => {
    if (value === 'coverflow' || value === 'exploded') return
    setShelfFormat(value)
  }

  return (
    <Popover open={open} anchor={anchor} label={t('shelf.more')} menuId="libmore" onClose={onClose} returnFocus={returnFocus}>
      <div className="w-[236px] p-2">
        {compact ? (
          <div className="mb-2 border-b-2 border-dashed border-dash pb-2">
            <div className="flex items-center gap-2">
              <label className="min-w-0 flex-1 text-caption font-bold text-ink-500" htmlFor="more-sort">
                {t('shelf.sort.label')}
              </label>
              <Button
                variant="quiet"
                size="sm"
                icon="chevron-down"
                aria-label={sortDir === 'asc' ? t('shelf.sort.desc') : t('shelf.sort.asc')}
                onClick={() => setSortDir(sortDir === 'asc' ? 'desc' : 'asc')}
              >
                {sortDir === 'asc' ? t('shelf.sort.asc') : t('shelf.sort.desc')}
              </Button>
            </div>
            <select
              id="more-sort"
              value={sortKey}
              onChange={(event) => setSortKey(event.currentTarget.value as ShelfSortKey)}
              className="mt-1 h-8 w-full rounded-control border-2 border-ink-900 bg-surface px-2 text-callout font-semibold text-ink-900"
            >
              {SHELF_SORT_ORDER.map((key) => (
                <option key={key} value={key}>
                  {t(`shelf.sort.${key}`)}
                </option>
              ))}
            </select>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-caption font-bold text-ink-500">{t('shelf.view.format-label')}</span>
              <div data-testid="layout-toggle">
                <SegmentedControl
                  value={format}
                  options={[
                    { value: 'flat', label: t('shelf.format.flat') },
                    { value: 'folder', label: t('shelf.format.folder') },
                    { value: 'list', label: t('shelf.format.list') },
                    { value: 'spine', label: t('shelf.format.spine') },
                    { value: 'coverflow', label: t('shelf.format.coverflow'), disabled: true },
                    { value: 'exploded', label: t('shelf.format.exploded'), disabled: true }
                  ]}
                  onChange={onFormat}
                  label={t('shelf.view.format-label')}
                  size="sm"
                  itemData={(value) => ({ 'data-layout': value })}
                />
              </div>
            </div>
          </div>
        ) : null}

        <div className="flex flex-col gap-1">
          <Button variant="quiet" size="sm" icon="check" className="justify-start" onClick={() => run(onSelect)}>
            {t('shelf.more.select')}
          </Button>
          <Button
            variant="quiet"
            size="sm"
            icon="search"
            className="justify-start"
            data-testid="open-global-search"
            onClick={() => run(onOpenGlobalSearch)}
          >
            {t('search.global-open')}
          </Button>
          <Button variant="quiet" size="sm" icon="note" className="justify-start" onClick={() => run(onOpenAnnotations)}>
            {t('annotations.title')}
          </Button>
          <Button
            variant="quiet"
            size="sm"
            icon="refresh"
            className="justify-start"
            disabled={scanning}
            onClick={() => run(onRescan)}
          >
            {t('shelf.more.rescan')}
          </Button>
          <Button
            variant="quiet"
            size="sm"
            icon="warning"
            className="justify-start"
            onClick={() => run(() => setLibraryScope({ kind: 'health' }))}
          >
            {t('health.title')}
          </Button>
        </div>

        <div className="mt-2 border-t-2 border-dashed border-dash pt-3" data-testid="more-card-size">
          <Slider
            label={t('shelf.more.card-size')}
            value={shelfCardScale}
            min={60}
            max={200}
            step={5}
            format={(value) => `${value}%`}
            onChange={(value) => setShelfCardScale(value)}
          />
        </div>
      </div>
    </Popover>
  )
}
