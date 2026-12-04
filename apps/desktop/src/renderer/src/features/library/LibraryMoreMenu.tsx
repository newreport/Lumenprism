import type { AnchorPoint } from '@/ui'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { Button, Popover, Slider } from '@/ui'

export interface LibraryMoreMenuProps {
  open: boolean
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

  const run = (action: () => void): void => {
    onClose()
    action()
  }

  return (
    <Popover open={open} anchor={anchor} label={t('shelf.more')} onClose={onClose} returnFocus={returnFocus}>
      <div className="w-[236px] p-2">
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
