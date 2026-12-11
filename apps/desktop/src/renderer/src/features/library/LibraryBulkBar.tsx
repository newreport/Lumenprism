import { t } from '@/lib/i18n'
import { Button } from '@/ui'

interface LibraryBulkBarProps {
  selectedCount: number
  visibleCount: number
  showArchived: boolean
  selectAll(): void
  setKind(kind: 'comic' | 'novel'): void
  setFavorite(favorite: boolean): void
  setArchived(): void
  openTag(): void
  openMove(): void
  openDelete(): void
  clear(): void
}

/**
 * 选择操作条：底部浮出的浮层条。
 *
 * 浮层用软阴影（L3），但**按钮全部是同一种次按钮** —— 一屏只有一个主按钮的规则
 * 在这里体现为「批量条里没有主按钮」：九个动作平权，危险动作单独用 danger 变体。
 */
export function LibraryBulkBar({
  selectedCount,
  visibleCount,
  showArchived,
  selectAll,
  setKind,
  setFavorite,
  setArchived,
  openTag,
  openMove,
  openDelete,
  clear
}: LibraryBulkBarProps): JSX.Element {
  return (
    <div
      data-testid="bulk-bar"
      className="fixed bottom-6 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-panel border-2 border-ink-900 bg-surface px-4 py-2 shadow-l3"
    >
      <span className="text-footnote font-semibold tabular-nums text-ink-700">
        {t('collections.selected-count', { count: selectedCount })}
      </span>
      <Button variant="secondary" size="sm" data-testid="bulk-select-all" onClick={selectAll}>
        {t('shelf.bulk.select-all', { count: visibleCount })}
      </Button>
      <Button variant="secondary" size="sm" data-testid="bulk-kind-comic" onClick={() => setKind('comic')}>
        {t('shelf.bulk.set-comic')}
      </Button>
      <Button variant="secondary" size="sm" data-testid="bulk-kind-novel" onClick={() => setKind('novel')}>
        {t('shelf.bulk.set-novel')}
      </Button>
      <Button variant="secondary" size="sm" data-testid="bulk-favorite" onClick={() => setFavorite(true)}>
        {t('book.favorite')}
      </Button>
      <Button variant="secondary" size="sm" data-testid="bulk-unfavorite" onClick={() => setFavorite(false)}>
        {t('book.unfavorite')}
      </Button>
      <Button variant="secondary" size="sm" data-testid="bulk-archive" onClick={setArchived}>
        {showArchived ? t('book.unarchive') : t('book.archive')}
      </Button>
      <Button variant="secondary" size="sm" data-testid="bulk-tag" onClick={openTag}>
        {t('shelf.bulk.tag')}
      </Button>
      <Button variant="secondary" size="sm" data-testid="bulk-move" onClick={openMove}>
        {t('shelf.bulk.move')}
      </Button>
      <Button variant="danger" size="sm" data-testid="bulk-delete" onClick={openDelete}>
        {t('shelf.bulk.delete')}
      </Button>
      <Button variant="quiet" size="sm" className="ml-auto" onClick={clear}>
        {t('shelf.bulk.clear')}
      </Button>
      <span className="text-caption text-ink-400">{t('shelf.bulk.hint')}</span>
    </div>
  )
}
