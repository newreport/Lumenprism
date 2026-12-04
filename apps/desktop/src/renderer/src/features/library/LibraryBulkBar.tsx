import { t } from '@/lib/i18n'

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

/** 选择操作条：底部浮出的厚材质条（圆角 14）。 */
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
  const action =
    'rounded-full bg-surface px-2.5 py-1 text-caption font-medium text-accent transition-colors hover:bg-paper-100'
  const neutral =
    'rounded-full bg-surface px-2.5 py-1 text-caption font-medium text-ink-700 transition-colors hover:bg-paper-100'
  return (
    <div
      data-testid="bulk-bar"
      className="lp-material-thick fixed bottom-6 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-panel border border-accent/25 px-4 py-2 shadow-l3"
    >
      <span className="text-footnote font-medium tabular-nums text-ink-700">
        {t('collections.selected-count', { count: selectedCount })}
      </span>
      <button type="button" data-testid="bulk-select-all" onClick={selectAll} className="rounded-full bg-surface px-2.5 py-1 text-caption text-ink-500 transition-colors hover:text-ink-900">
        {t('shelf.bulk.select-all', { count: visibleCount })}
      </button>
      <button type="button" data-testid="bulk-kind-comic" onClick={() => setKind('comic')} className={action}>
        {t('shelf.bulk.set-comic')}
      </button>
      <button type="button" data-testid="bulk-kind-novel" onClick={() => setKind('novel')} className={action}>
        {t('shelf.bulk.set-novel')}
      </button>
      <button type="button" data-testid="bulk-favorite" onClick={() => setFavorite(true)} className={action}>
        {t('book.favorite')}
      </button>
      <button type="button" data-testid="bulk-unfavorite" onClick={() => setFavorite(false)} className={action}>
        {t('book.unfavorite')}
      </button>
      <button type="button" data-testid="bulk-archive" onClick={setArchived} className={neutral}>
        {showArchived ? t('book.unarchive') : t('book.archive')}
      </button>
      <button type="button" data-testid="bulk-tag" onClick={openTag} className={neutral}>
        {t('shelf.bulk.tag')}
      </button>
      <button type="button" data-testid="bulk-move" onClick={openMove} className={neutral}>
        {t('shelf.bulk.move')}
      </button>
      <button type="button" data-testid="bulk-delete" onClick={openDelete} className="rounded-full bg-surface px-2.5 py-1 text-caption font-medium text-rose-deep transition-colors hover:bg-rose-soft">
        {t('shelf.bulk.delete')}
      </button>
      <button type="button" onClick={clear} className="ml-auto rounded-full px-2.5 py-1 text-caption text-ink-400 transition-colors hover:text-ink-700">
        {t('shelf.bulk.clear')}
      </button>
      <span className="text-caption text-ink-300">{t('shelf.bulk.hint')}</span>
    </div>
  )
}


