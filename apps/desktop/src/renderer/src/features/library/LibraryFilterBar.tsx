import { useMemo, useState } from 'react'
import type { BookFormat } from '@reader/core'
import type { AnchorPoint, MenuItem } from '@/ui'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { SHELF_FORMAT_FILTERS, matchesFormatFilter } from '@/store/slices/organization'
import { Chip, Menu, Token } from '@/ui'
import type { KindFilter } from './shelfControls'

export interface LibraryFilterBarProps {
  kindCounts: Record<KindFilter, number>
  tags: Array<{ id: string; name: string; count: number }>
  formatCounts: Partial<Record<BookFormat, number>>
  favoriteCount: number
  archivedCount: number
  total: number
  shown: number
}

type MenuKey = 'kind' | 'tag' | 'collection' | 'source' | 'format' | 'more'

const KINDS: Array<{ key: KindFilter; label: string }> = [
  { key: 'all', label: t('shelf.kind.all') },
  { key: 'comic', label: t('shelf.kind.comic') },
  { key: 'novel', label: t('shelf.kind.novel') },
  { key: 'unsupported', label: t('shelf.kind.unsupported') }
]

/** 筛选条：五个胶囊 + 已选 token + 更多筛选。入口不重复，选中条件只保留一处展示。 */
export function LibraryFilterBar({
  kindCounts,
  tags,
  formatCounts,
  favoriteCount,
  archivedCount,
  total,
  shown
}: LibraryFilterBarProps): JSX.Element {
  const kind = useAppStore((state) => state.shelfKind) as KindFilter
  const setKind = useAppStore((state) => state.setShelfKind)
  const activeTag = useAppStore((state) => state.activeTag)
  const setActiveTag = useAppStore((state) => state.setActiveTag)
  const formatFilter = useAppStore((state) => state.formatFilter)
  const setFormatFilter = useAppStore((state) => state.setFormatFilter)
  const collections = useAppStore((state) => state.collections)
  const sources = useAppStore((state) => state.sources)
  const currentSourceId = useAppStore((state) => state.currentSourceId)
  const selectSource = useAppStore((state) => state.selectSource)
  const onlyFavorites = useAppStore((state) => state.onlyFavorites)
  const setOnlyFavorites = useAppStore((state) => state.setOnlyFavorites)
  const showArchived = useAppStore((state) => state.showArchived)
  const setShowArchived = useAppStore((state) => state.setShowArchived)
  const setLibraryScope = useAppStore((state) => state.setLibraryScope)
  const shelfView = useAppStore((state) => state.shelfView)

  const [open, setOpen] = useState<{ key: MenuKey; anchor: AnchorPoint } | null>(null)

  const currentTagName = activeTag?.startsWith('tag:')
    ? tags.find((tag) => tag.id === activeTag)?.name
    : null
  const currentSource = sources.find((source) => source.id === currentSourceId) ?? null
  const formatLabel = formatFilter === null
    ? null
    : SHELF_FORMAT_FILTERS.find((item) => item.key === formatFilter)?.label ?? formatFilter

  const menus = useMemo<Record<MenuKey, MenuItem[]>>(
    () => ({
      kind: KINDS.map((item) => ({
        id: item.key,
        label: `${item.label} · ${kindCounts[item.key]}`,
        checked: kind === item.key,
        onSelect: () => setKind(item.key)
      })),
      tag: tags.length
        ? tags.map((tag) => ({
            id: tag.id,
            label: `${tag.name} · ${tag.count}`,
            checked: activeTag === tag.id,
            onSelect: () => setActiveTag(tag.id)
          }))
        : [{ id: 'none', label: t('filter.tag.empty'), disabled: true }],
      collection: collections.length
        ? collections.map((collection) => ({
            id: collection.id,
            label: `${collection.name} · ${collection.bookIds.length}`,
            onSelect: () => setLibraryScope({ kind: 'collection', id: collection.id })
          }))
        : [{ id: 'none', label: t('filter.collection.empty'), disabled: true }],
      source: [
        {
          id: 'all',
          label: t('filter.source.all'),
          checked: currentSourceId === null,
          onSelect: () => selectSource(null)
        },
        ...sources.map((source) => ({
          id: source.id,
          label: source.label,
          checked: source.id === currentSourceId,
          onSelect: () => selectSource(source.id)
        }))
      ],
      format: [
        { id: 'all', label: t('filter.format.all'), checked: formatFilter === null, onSelect: () => setFormatFilter(null) },
        ...SHELF_FORMAT_FILTERS.map((item) => ({
          id: item.key,
          label: `${item.label} · ${formatCounts[item.key] ?? 0}`,
          checked: formatFilter === item.key,
          onSelect: () => setFormatFilter(item.key)
        }))
      ],
      more: [
        {
          id: 'favorites',
          label: `${t('shell.favorites')} · ${favoriteCount}`,
          checked: onlyFavorites,
          onSelect: () => setOnlyFavorites(!onlyFavorites)
        },
        {
          id: 'archived',
          label: `${t('shelf.scope.archived')} · ${archivedCount}`,
          checked: showArchived,
          onSelect: () => setShowArchived(!showArchived)
        }
      ]
    }),
    [
      activeTag,
      archivedCount,
      collections,
      currentSourceId,
      favoriteCount,
      formatCounts,
      formatFilter,
      kind,
      kindCounts,
      onlyFavorites,
      setActiveTag,
      setFormatFilter,
      setKind,
      setLibraryScope,
      setOnlyFavorites,
      setShowArchived,
      sources,
      tags,
      showArchived
    ]
  )

  const openMenu = (key: MenuKey, event: React.MouseEvent<HTMLButtonElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    setOpen({ key, anchor: { x: rect.left, y: rect.bottom + 6, width: rect.width, height: rect.height } })
  }

  return (
    <div className="shrink-0 border-b-2 border-ink-900 bg-surface px-5 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Chip
          data-filter="kind"
          active={kind !== 'all'}
          trailingIcon="chevron-down"
          onClick={(event) => openMenu('kind', event)}
        >
          {KINDS.find((item) => item.key === kind)?.label ?? t('shelf.kind.all')}
          <span className="text-caption text-ink-500">{kindCounts[kind]}</span>
        </Chip>
        <Chip active={activeTag !== null} trailingIcon="chevron-down" onClick={(event) => openMenu('tag', event)}>
          {currentTagName ?? t('filter.tag')}
        </Chip>
        <Chip trailingIcon="chevron-down" onClick={(event) => openMenu('collection', event)}>
          {t('filter.collection')}
        </Chip>
        <Chip trailingIcon="chevron-down" onClick={(event) => openMenu('source', event)}>
          {currentSource?.label ?? t('filter.source')}
        </Chip>
        <Chip active={formatFilter !== null} trailingIcon="chevron-down" onClick={(event) => openMenu('format', event)}>
          {formatLabel ?? t('filter.format')}
        </Chip>
        <Chip
          active={onlyFavorites || showArchived}
          icon="more"
          onClick={(event) => openMenu('more', event)}
        >
          {t('filter.more')}
        </Chip>

        <span className="ml-auto text-footnote text-ink-500">
          <span className="lp-tnum font-bold text-ink-900">{shown}</span> / {total}
        </span>
      </div>

      {(onlyFavorites || showArchived || activeTag !== null || formatFilter !== null) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {onlyFavorites ? (
            <Token removeLabel={t('filter.remove')} onRemove={() => setOnlyFavorites(false)}>
              {t('shell.favorites')}
            </Token>
          ) : null}
          {showArchived ? (
            <Token removeLabel={t('filter.remove')} onRemove={() => setShowArchived(false)}>
              {t('shelf.scope.archived')}
            </Token>
          ) : null}
          {activeTag !== null ? (
            <Token removeLabel={t('filter.remove')} onRemove={() => setActiveTag(null)}>
              {currentTagName ?? activeTag}
            </Token>
          ) : null}
          {formatFilter !== null ? (
            <Token removeLabel={t('filter.remove')} onRemove={() => setFormatFilter(null)}>
              {formatLabel}
            </Token>
          ) : null}
        </div>
      )}

      {shelfView === 'tags' && tags.length > 0 ? (
        <div data-testid="tag-chips" className="mt-2 flex flex-wrap items-center gap-1.5">
          {tags.map((tag) => {
            const id = tag.id
            return (
              <Chip
                key={tag.id}
                active={activeTag === id}
                onClick={() => setActiveTag(activeTag === id ? null : id)}
              >
                {tag.name}
                <span className="text-caption text-ink-500">{tag.count}</span>
              </Chip>
            )
          })}
        </div>
      ) : null}

      <Menu
        open={open !== null}
        anchor={open?.anchor ?? { x: 0, y: 0 }}
        items={open ? menus[open.key] : []}
        onClose={() => setOpen(null)}
        label={t('filter.menu-label')}
        menuId={open ? `filter-${open.key}` : 'filter'}
      />
    </div>
  )
}

/** 供静态断言与空态复用：当前格式筛选是否命中。 */
export { matchesFormatFilter }
