import type { BookFormat } from '@reader/core'
import { EmptyState } from '@/components/EmptyState'
import { t } from '@/lib/i18n'
import { SHELF_FORMAT_FILTERS } from '@/store/slices/organization'
import type { KindFilter } from '@/components/Toolbar'

export interface ShelfEmptyInput {
  showArchived: boolean
  onlyFavorites: boolean
  favoriteCount: number
  kind: KindFilter
  activeTag: string | null
  formatFilter: BookFormat | null
}

/** 空态文案按「最可能是原因」的那个筛选取，一句说清为什么空。 */
export function shelfEmptyTitle(input: ShelfEmptyInput): string | undefined {
  if (input.showArchived) return t('shelf.empty.archived')
  if (input.onlyFavorites && input.favoriteCount === 0) return t('shelf.empty.favorites')
  if (input.kind !== 'all') return t('shelf.empty.kind', { kind: input.kind })
  if (input.activeTag !== null) return t('shelf.empty.tag')
  if (input.formatFilter !== null) {
    const label =
      SHELF_FORMAT_FILTERS.find((item) => item.key === input.formatFilter)?.label ?? input.formatFilter
    return t('shelf.empty.format', { find: label })
  }
  if (input.onlyFavorites) return t('shelf.empty.favorites-filtered')
  return undefined
}

export function LibraryNoSources({
  onMount,
  mounting
}: {
  onMount(): void
  mounting: boolean
}): JSX.Element {
  return <EmptyState onMount={onMount} mounting={mounting} />
}
