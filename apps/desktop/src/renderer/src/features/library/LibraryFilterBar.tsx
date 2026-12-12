import { memo, useMemo, useState } from 'react'
import type { BookFormat } from '@reader/core'
import type { AnchorPoint, MenuItem } from '@/ui'
import { t } from '@/lib/i18n'
import { formatNumber } from '@/lib/format'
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
  page: number
  pageCount: number
  pageBookCount: number
  paged: boolean
}

type MenuKey = 'kind' | 'tag' | 'collection' | 'format'

// getter：模块级求值会让「类型」胶囊永久停在加载时的语言（见 P0-4）。
const KINDS: Array<{ key: KindFilter; label: string }> = [
  { key: 'all', get label() { return t('shelf.kind.all') } },
  { key: 'comic', get label() { return t('shelf.kind.comic') } },
  { key: 'novel', get label() { return t('shelf.kind.novel') } },
  { key: 'unsupported', get label() { return t('shelf.kind.unsupported') } }
]

/**
 * 筛选条：类型 / 标签 / 合集 / 格式四个胶囊 + 已选 token。
 * v2.2：书源由二级栏决定，这里没有「书源」胶囊；标签 / 合集只是筛选条件。
 */
export const LibraryFilterBar = memo(function LibraryFilterBar({
  kindCounts,
  tags,
  formatCounts,
  total,
  shown,
  page,
  pageCount,
  pageBookCount,
  paged
}: LibraryFilterBarProps): JSX.Element {
  const kind = useAppStore((state) => state.shelfKind) as KindFilter
  const setKind = useAppStore((state) => state.setShelfKind)
  const activeTag = useAppStore((state) => state.activeTag)
  const setActiveTag = useAppStore((state) => state.setActiveTag)
  const activeCollection = useAppStore((state) => state.activeCollection)
  const setActiveCollection = useAppStore((state) => state.setActiveCollection)
  const formatFilter = useAppStore((state) => state.formatFilter)
  const setFormatFilter = useAppStore((state) => state.setFormatFilter)
  const collections = useAppStore((state) => state.collections)

  const [open, setOpen] = useState<{ key: MenuKey; anchor: AnchorPoint } | null>(null)

  const currentTagName = activeTag?.startsWith('tag:')
    ? tags.find((tag) => tag.id === activeTag)?.name
    : null
  const currentCollection = collections.find((collection) => collection.id === activeCollection) ?? null
  const formatLabel =
    formatFilter === null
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
            onSelect: () => setActiveTag(activeTag === tag.id ? null : tag.id)
          }))
        : [{ id: 'none', label: t('filter.tag.empty'), disabled: true }],
      collection: collections.length
        ? collections.map((collection) => ({
            id: collection.id,
            label: `${collection.name} · ${collection.bookIds.length}`,
            checked: activeCollection === collection.id,
            onSelect: () =>
              setActiveCollection(activeCollection === collection.id ? null : collection.id)
          }))
        : [{ id: 'none', label: t('filter.collection.empty'), disabled: true }],
      format: [
        { id: 'all', label: t('filter.format.all'), checked: formatFilter === null, onSelect: () => setFormatFilter(null) },
        ...SHELF_FORMAT_FILTERS.map((item) => ({
          id: item.key,
          label: `${item.label} · ${formatCounts[item.key] ?? 0}`,
          checked: formatFilter === item.key,
          onSelect: () => setFormatFilter(item.key)
        }))
      ]
    }),
    [
      activeCollection,
      activeTag,
      collections,
      formatCounts,
      formatFilter,
      kind,
      kindCounts,
      setActiveCollection,
      setActiveTag,
      setFormatFilter,
      setKind,
      tags
    ]
  )

  const openMenu = (key: MenuKey, event: React.MouseEvent<HTMLButtonElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    setOpen({ key, anchor: { x: rect.left, y: rect.bottom + 6, width: rect.width, height: rect.height } })
  }

  return (
    <div className="shrink-0 border-b-2 border-ink-900 bg-surface px-page py-2.5">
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
        <Chip
          data-filter="tag"
          active={activeTag !== null}
          trailingIcon="chevron-down"
          onClick={(event) => openMenu('tag', event)}
        >
          {currentTagName ?? t('filter.tag')}
        </Chip>
        <Chip
          data-filter="collection"
          active={activeCollection !== null}
          trailingIcon="chevron-down"
          onClick={(event) => openMenu('collection', event)}
        >
          {currentCollection?.name ?? t('filter.collection')}
        </Chip>
        <Chip
          data-filter="format"
          active={formatFilter !== null}
          trailingIcon="chevron-down"
          onClick={(event) => openMenu('format', event)}
        >
          {formatLabel ?? t('filter.format')}
        </Chip>

        <span
          className="ml-auto shrink-0 text-footnote text-ink-500"
          data-testid="shelf-page-summary"
          data-page={paged ? page : undefined}
          data-pages={paged ? pageCount : undefined}
          data-page-books={paged ? pageBookCount : undefined}
          data-total={total}
        >
          {paged ? (
            t('shelf.pager.summary-full', {
              page: formatNumber(page + 1),
              pages: formatNumber(pageCount),
              count: formatNumber(pageBookCount),
              total: formatNumber(total)
            })
          ) : (
            <>
              <span className="lp-tnum font-semibold text-ink-900">{formatNumber(shown)}</span> / {formatNumber(total)}
            </>
          )}
        </span>
      </div>

      {(activeTag !== null || activeCollection !== null || formatFilter !== null) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {activeTag !== null ? (
            <Token removeLabel={t('filter.remove')} onRemove={() => setActiveTag(null)}>
              {currentTagName ?? activeTag}
            </Token>
          ) : null}
          {activeCollection !== null ? (
            <Token removeLabel={t('filter.remove')} onRemove={() => setActiveCollection(null)}>
              {currentCollection?.name ?? activeCollection}
            </Token>
          ) : null}
          {formatFilter !== null ? (
            <Token removeLabel={t('filter.remove')} onRemove={() => setFormatFilter(null)}>
              {formatLabel}
            </Token>
          ) : null}
        </div>
      )}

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
})

/** 供静态断言与空态复用：当前格式筛选是否命中。 */
export { matchesFormatFilter }
