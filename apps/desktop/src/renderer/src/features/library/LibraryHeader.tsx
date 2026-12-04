import type { ShelfViewMode } from '@reader/core'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { SearchField, SegmentedControl } from '@/ui'

const VIEW_OPTIONS: Array<{ value: ShelfViewMode; label: string; hint: string }> = [
  { value: 'flat', get label() { return t('shelf.view.flat') }, get hint() { return t('shelf.view.flat-hint') } },
  { value: 'directory', get label() { return t('shelf.view.directory') }, get hint() { return t('shelf.view.directory-hint') } },
  { value: 'tags', get label() { return t('shelf.view.tags') }, get hint() { return t('shelf.view.tags-hint') } },
  { value: 'collections', get label() { return t('shelf.view.collections') }, get hint() { return t('shelf.view.collections-hint') } }
]

interface LibraryHeaderProps {
  title: string
  readableCount: number
  pendingCount: number
  narrow: boolean
  scrollTop: number
  query: string
  onQueryChange(value: string): void
  viewMode: ShelfViewMode
  onViewModeChange(value: ShelfViewMode): void
  selectMode: boolean
  onToggleSelectMode(): void
}

/** 书架顶栏：展开 96px，向下滚动连续收缩到 52px；视图与搜索走基础组件。 */
export function LibraryHeader({
  title,
  readableCount,
  pendingCount,
  narrow,
  scrollTop,
  query,
  onQueryChange,
  viewMode,
  onViewModeChange,
  selectMode,
  onToggleSelectMode
}: LibraryHeaderProps): JSX.Element {
  const collapsed = Math.max(0, Math.min(1, scrollTop / 72))
  const height = Math.round(96 - 44 * collapsed)
  return (
    <div
      data-testid="library-header"
      data-height={height}
      className={cn('shrink-0 transition-[height] duration-150', narrow ? 'px-3' : 'px-6')}
      style={{ height, paddingTop: 12 + 8 * (1 - collapsed) }}
    >
      <div className="flex h-full items-start justify-between gap-4 overflow-hidden">
        <div className="min-w-0">
          <h1
            className={cn(
              'truncate font-bold leading-tight tracking-tight text-ink-700 transition-all duration-150',
              collapsed > 0.5 ? 'text-title-3' : 'text-title-1'
            )}
          >
            {title}
          </h1>
          <p className={cn('mt-1 text-footnote text-ink-400 transition-opacity', collapsed > 0.5 && 'opacity-0')}>
            {t('shelf.header.total', { count: readableCount })}
            {pendingCount > 0 ? (
              <span className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-amber-soft px-2 py-0.5 text-caption font-medium text-amber-DEFAULT">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-DEFAULT" />
                {t('shelf.header.pending', { count: pendingCount })}
              </span>
            ) : null}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 pb-0.5">
          <SegmentedControl
            value={viewMode}
            options={VIEW_OPTIONS}
            onChange={onViewModeChange}
            label={t('shelf.view.label')}
            size="sm"
          />
          <SearchField
            value={query}
            onChange={onQueryChange}
            label={t('shelf.search.placeholder')}
            clearLabel={t('shelf.search.clear')}
            placeholder={t('shelf.search.placeholder')}
            containerClassName="w-44"
          />
          <button
            type="button"
            data-testid="bulk-toggle"
            onClick={onToggleSelectMode}
            className={cn(
              'flex h-8 items-center rounded-full px-3 text-footnote transition-colors',
              selectMode
                ? 'bg-accent text-accent-contrast hover:opacity-90'
                : 'border border-ink-900/[0.06] bg-surface text-ink-500 hover:bg-paper-100 hover:text-ink-900'
            )}
          >
            {selectMode ? t('shelf.bulk.exit') : t('shelf.bulk.title')}
          </button>
        </div>
      </div>
    </div>
  )
}
