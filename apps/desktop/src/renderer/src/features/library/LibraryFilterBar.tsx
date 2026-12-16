import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { BookFormat } from '@reader/core'
import type { AnchorPoint, MenuItem } from '@/ui'
import { t as translate, useLocale } from '@/lib/i18n'
import { formatNumber } from '@/lib/format'
import { useAppStore } from '@/store/appStore'
import { useLayoutTier } from '@/lib/useLayoutTier'
import { SHELF_FORMAT_FILTERS, matchesFormatFilter } from '@/store/slices/organization'
import { Button, Chip, Menu, Sheet, Token } from '@/ui'
import { CheckIcon } from '@/components/icons'
import { cn } from '@/lib/cn'
import type { ShelfCategory } from '@/store/slices/scope'
import { SHELF_SORT_ORDER, type KindFilter } from './shelfControls'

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

type MenuKey = 'source' | 'category' | 'kind' | 'tag' | 'collection' | 'format'

const CATEGORIES: ShelfCategory[] = ['all', 'novel', 'comic', 'favorites', 'archived']

// getter：模块级求值会让「类型」胶囊永久停在加载时的语言（见 P0-4）。
const KINDS: Array<{ key: KindFilter; label: string }> = [
  { key: 'all', get label() { return translate('shelf.kind.all') } },
  { key: 'comic', get label() { return translate('shelf.kind.comic') } },
  { key: 'novel', get label() { return translate('shelf.kind.novel') } },
  { key: 'unsupported', get label() { return translate('shelf.kind.unsupported') } }
]

/** 触控档筛选 sheet 内的维度顺序（排序单独成组）。 */
const SHEET_KEYS: MenuKey[] = ['source', 'category', 'kind', 'tag', 'collection', 'format']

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
  const sortKey = useAppStore((state) => state.sortKey)
  const setSortKey = useAppStore((state) => state.setSortKey)
  const sortDir = useAppStore((state) => state.sortDir)
  const setSortDir = useAppStore((state) => state.setSortDir)

  const [open, setOpen] = useState<{ key: MenuKey; anchor: AnchorPoint } | null>(null)
  // 触控档「筛选」底部 sheet；expanded 不挂载（见 JSX 末尾）。
  const [sheetOpen, setSheetOpen] = useState(false)

  /*
   * 触控档（compact / medium）没有左侧书源树，书源与「分类」（全部书籍 / 小说 /
   * 漫画 / 收藏 / 已归档）必须在筛选条里补回来 —— 否则手机上既换不了书源、
   * 也进不去收藏与归档。expanded 不渲染这两个胶囊，桌面像素不变。
   */
  const route = useAppStore((state) => state.route)
  const sources = useAppStore((state) => state.sources)
  const currentSourceId = useAppStore((state) => state.currentSourceId)
  const setLibraryScope = useAppStore((state) => state.setLibraryScope)

  // compact / medium：高频胶囊变成横向滑动行，其余维度收进「筛选」底部 sheet；
  // 切换任一筛选条件后回到行首。（需求只点名「分类」，但标签 / 合集 / 格式切换
  // 同样会换一批结果，统一回起点。）
  const tier = useLayoutTier()
  const touch = tier !== 'expanded'
  /*
   * 本组件是 memo 节点（props 不变就不重渲染），而 `translate()` 在模块级读当前语言：
   * 只调 `translate()` 的话，切语言后筛选胶囊、下拉与底部面板会整片停在旧语言
   * （实测：ja → zh-Hans 之后「类型」下拉仍是 すべて / コミック）。
   * 订阅一次语言，并把它塞进 `menus` 的依赖，切语言即重算标签。
   */
  const locale = useLocale()
  const chipsRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (chipsRef.current) chipsRef.current.scrollLeft = 0
  }, [kind, activeTag, activeCollection, formatFilter])

  const currentTagName = activeTag?.startsWith('tag:')
    ? tags.find((tag) => tag.id === activeTag)?.name
    : null
  const currentCollection = collections.find((collection) => collection.id === activeCollection) ?? null
  const formatLabel =
    formatFilter === null
      ? null
      : SHELF_FORMAT_FILTERS.find((item) => item.key === formatFilter)?.label ?? formatFilter

  const booksScope = route.name === 'library' && route.scope.kind === 'books' ? route.scope : null
  const activeSourceId = booksScope?.sourceId ?? currentSourceId ?? ''
  const activeSource = sources.find((source) => source.id === activeSourceId) ?? null
  const activeCategory: ShelfCategory = booksScope?.category ?? 'all'
  const scopeSourceId = activeSource?.id ?? sources[0]?.id ?? ''

  const menus = useMemo<Record<MenuKey, MenuItem[]>>(
    () => ({
      source: sources.length
        ? sources.map((source) => ({
            id: source.id,
            label: source.label,
            checked: source.id === activeSource?.id,
            onSelect: () => setLibraryScope({ kind: 'books', sourceId: source.id, category: activeCategory })
          }))
        : [{ id: 'none', label: translate('filter.source.all'), disabled: true }],
      category: CATEGORIES.map((category) => ({
        id: category,
        label: translate(`shelf.category.${category}`),
        checked: activeCategory === category,
        disabled: scopeSourceId === '',
        onSelect: () => setLibraryScope({ kind: 'books', sourceId: scopeSourceId, category })
      })),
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
        : [{ id: 'none', label: translate('filter.tag.empty'), disabled: true }],
      collection: collections.length
        ? collections.map((collection) => ({
            id: collection.id,
            label: `${collection.name} · ${collection.bookIds.length}`,
            checked: activeCollection === collection.id,
            onSelect: () =>
              setActiveCollection(activeCollection === collection.id ? null : collection.id)
          }))
        : [{ id: 'none', label: translate('filter.collection.empty'), disabled: true }],
      format: [
        { id: 'all', label: translate('filter.format.all'), checked: formatFilter === null, onSelect: () => setFormatFilter(null) },
        ...SHELF_FORMAT_FILTERS.map((item) => ({
          id: item.key,
          label: `${item.label} · ${formatCounts[item.key] ?? 0}`,
          checked: formatFilter === item.key,
          onSelect: () => setFormatFilter(item.key)
        }))
      ]
    }),
    [
      activeCategory,
      activeCollection,
      activeSource,
      activeTag,
      collections,
      formatCounts,
      formatFilter,
      kind,
      kindCounts,
      locale,
      scopeSourceId,
      setActiveCollection,
      setActiveTag,
      setFormatFilter,
      setKind,
      setLibraryScope,
      sources,
      tags
    ]
  )

  const openMenu = (key: MenuKey, event: React.MouseEvent<HTMLButtonElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    setOpen({ key, anchor: { x: rect.left, y: rect.bottom + 6, width: rect.width, height: rect.height } })
  }

  // 「筛选」按钮上的激活数：只数用户显式改过的维度（默认书源 / 全部分类不计）。
  const activeFilterCount =
    (activeCategory !== 'all' ? 1 : 0) +
    (kind !== 'all' ? 1 : 0) +
    (activeTag !== null ? 1 : 0) +
    (activeCollection !== null ? 1 : 0) +
    (formatFilter !== null ? 1 : 0)

  const sheetHeading = (key: MenuKey): string => {
    switch (key) {
      case 'source':
        return translate('filter.source')
      case 'category':
        return translate('filter.category')
      case 'kind':
        return translate('filter.kind')
      case 'tag':
        return translate('filter.tag')
      case 'collection':
        return translate('filter.collection')
      case 'format':
        return translate('filter.format')
      default:
        return translate('filter.menu-label')
    }
  }

  const sortOptions = SHELF_SORT_ORDER.map((key) => ({
    id: key,
    label: translate(`shelf.sort.${key}`),
    checked: sortKey === key,
    onSelect: () => setSortKey(key)
  }))

  return (
    <div
      className="shrink-0 border-b-2 border-ink-900 bg-surface px-page py-2.5"
      data-testid="shelf-filter-bar"
      data-lp-filter-bar="true"
      data-lp-filter-tier={tier}
      data-lp-filter-kind={kind}
    >
      <div className={cn('flex items-center gap-2', touch ? 'lp-filter-row' : 'flex-wrap')}>
        {/*
          expanded：这层是 display:contents，胶囊仍是外层 flex 的直接子项，
          换行 / ml-auto 与旧版逐像素一致。
          compact / medium：变成横向滚动的 chip 行（scroll-snap + 隐藏滚动条 + 横向
          overscroll 隔离，样式在 responsive-shelf.css）；高频维度（书源 / 分类 / 类型）
          留在行内，标签 / 合集 / 格式收进右侧「筛选」sheet（CSS 隐藏，DOM 与
          data-filter 语义键保留，自动化仍可直接点）。
        */}
        <div
          ref={chipsRef}
          data-testid="shelf-filter-chips"
          data-lp-filter-scroll={touch ? 'true' : undefined}
          className={cn(
            'flex items-center gap-2',
            touch ? 'lp-filter-chips min-w-0 flex-1 overflow-x-auto' : 'contents'
          )}
        >
          {tier === 'expanded' ? null : (
            <>
              <Chip
                data-filter="source"
                className="lp-tap"
                active={activeSource !== null}
                trailingIcon="chevron-down"
                onClick={(event) => openMenu('source', event)}
              >
                {activeSource?.label ?? translate('filter.source.all')}
              </Chip>
              <Chip
                data-filter="category"
                className="lp-tap"
                active={activeCategory !== 'all'}
                trailingIcon="chevron-down"
                onClick={(event) => openMenu('category', event)}
              >
                {translate(`shelf.category.${activeCategory}`)}
              </Chip>
            </>
          )}
          <Chip
            data-filter="kind"
            className="lp-tap"
            active={kind !== 'all'}
            trailingIcon="chevron-down"
            onClick={(event) => openMenu('kind', event)}
          >
            {KINDS.find((item) => item.key === kind)?.label ?? translate('shelf.kind.all')}
            <span className="text-caption text-ink-500">{kindCounts[kind]}</span>
          </Chip>
          <Chip
            data-filter="tag"
            className="lp-tap lp-filter-chip--more"
            active={activeTag !== null}
            trailingIcon="chevron-down"
            onClick={(event) => openMenu('tag', event)}
          >
            {currentTagName ?? translate('filter.tag')}
          </Chip>
          <Chip
            data-filter="collection"
            className="lp-tap lp-filter-chip--more"
            active={activeCollection !== null}
            trailingIcon="chevron-down"
            onClick={(event) => openMenu('collection', event)}
          >
            {currentCollection?.name ?? translate('filter.collection')}
          </Chip>
          <Chip
            data-filter="format"
            className="lp-tap lp-filter-chip--more"
            active={formatFilter !== null}
            trailingIcon="chevron-down"
            onClick={(event) => openMenu('format', event)}
          >
            {formatLabel ?? translate('filter.format')}
          </Chip>
        </div>

        {/*
          触控档：全部筛选维度（含排序）收进底部 sheet 的入口。
          高频的书源 / 分类 / 类型仍留在横向 chip 行；激活数用小徽标提示。
        */}
        {touch ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="lp-filter-open shrink-0"
            data-testid="shelf-filter-open"
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            onClick={() => setSheetOpen(true)}
          >
            {translate('filter.menu-label')}
            {activeFilterCount > 0 ? (
              <span
                data-testid="shelf-filter-active-count"
                className="lp-filter-open-count ml-0.5 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-accent px-1 text-caption font-semibold text-accent-contrast"
              >
                {activeFilterCount}
              </span>
            ) : null}
          </Button>
        ) : null}

        <span
          className={cn(
            'shrink-0 text-footnote text-ink-500',
            touch ? 'lp-filter-summary' : 'ml-auto'
          )}
          data-testid="shelf-page-summary"
          data-page={paged ? page : undefined}
          data-pages={paged ? pageCount : undefined}
          data-page-books={paged ? pageBookCount : undefined}
          data-total={total}
        >
          {paged ? (
            translate('shelf.pager.summary-full', {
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
            <Token removeLabel={translate('filter.remove')} onRemove={() => setActiveTag(null)}>
              {currentTagName ?? activeTag}
            </Token>
          ) : null}
          {activeCollection !== null ? (
            <Token removeLabel={translate('filter.remove')} onRemove={() => setActiveCollection(null)}>
              {currentCollection?.name ?? activeCollection}
            </Token>
          ) : null}
          {formatFilter !== null ? (
            <Token removeLabel={translate('filter.remove')} onRemove={() => setFormatFilter(null)}>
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
        label={translate('filter.menu-label')}
        menuId={open ? `filter-${open.key}` : 'filter'}
      />

      {/*
        触控档筛选 sheet：书源 / 分类 / 类型 / 标签 / 合集 / 格式 + 排序。
        选项直接复用 menus 里的同一套 store 写入与计数；chip 行只留高频维度。
        expanded 不挂载，桌面 DOM 与像素不变。
      */}
      {touch ? (
        <Sheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          title={translate('filter.menu-label')}
          footer={
            <Button
              type="button"
              variant="primary"
              size="md"
              fullWidth
              data-testid="shelf-filter-done"
              onClick={() => setSheetOpen(false)}
            >
              {translate('common.done')}
            </Button>
          }
        >
          <div className="lp-filter-sheet flex flex-col gap-4">
            {SHEET_KEYS.map((key) => (
              <section key={key} className="lp-filter-sheet-group flex flex-col gap-1.5" data-filter-section={key}>
                <h3 className="lp-filter-sheet-title px-1 text-caption font-semibold text-ink-500">
                  {sheetHeading(key)}
                </h3>
                <div className="lp-filter-sheet-options flex flex-col gap-1">
                  {menus[key].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={item.checked === true}
                      disabled={item.disabled}
                      onClick={() => item.onSelect?.()}
                      className={cn(
                        'lp-filter-sheet-option flex w-full items-center justify-between gap-2 rounded-control border-2 px-3 py-2 text-left text-callout font-semibold transition-colors',
                        item.checked
                          ? 'border-accent bg-accent-soft text-accent-deep'
                          : 'border-transparent bg-paper-200/70 text-ink-700 hover:bg-cream',
                        item.disabled && 'cursor-not-allowed opacity-50'
                      )}
                    >
                      <span className="min-w-0 truncate">{item.label}</span>
                      {item.checked ? <CheckIcon size={16} className="shrink-0" /> : null}
                    </button>
                  ))}
                </div>
              </section>
            ))}

            <section className="lp-filter-sheet-group flex flex-col gap-1.5" data-filter-section="sort">
              <h3 className="lp-filter-sheet-title px-1 text-caption font-semibold text-ink-500">
                {translate('shelf.sort.label')}
              </h3>
              <div className="lp-filter-sheet-direction flex gap-1.5">
                {(['asc', 'desc'] as const).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    aria-pressed={sortDir === dir}
                    onClick={() => setSortDir(dir)}
                    className={cn(
                      'lp-filter-sheet-option flex-1 rounded-control border-2 px-3 py-2 text-callout font-semibold transition-colors',
                      sortDir === dir
                        ? 'border-accent bg-accent-soft text-accent-deep'
                        : 'border-transparent bg-paper-200/70 text-ink-700 hover:bg-cream'
                    )}
                  >
                    {dir === 'asc' ? translate('shelf.sort.asc') : translate('shelf.sort.desc')}
                  </button>
                ))}
              </div>
              <div className="lp-filter-sheet-options flex flex-col gap-1">
                {sortOptions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={item.checked}
                    onClick={item.onSelect}
                    className={cn(
                      'lp-filter-sheet-option flex w-full items-center justify-between gap-2 rounded-control border-2 px-3 py-2 text-left text-callout font-semibold transition-colors',
                      item.checked
                        ? 'border-accent bg-accent-soft text-accent-deep'
                        : 'border-transparent bg-paper-200/70 text-ink-700 hover:bg-cream'
                    )}
                  >
                    <span className="min-w-0 truncate">{item.label}</span>
                    {item.checked ? <CheckIcon size={16} className="shrink-0" /> : null}
                  </button>
                ))}
              </div>
            </section>
          </div>
        </Sheet>
      ) : null}
    </div>
  )
})

/** 供静态断言与空态复用：当前格式筛选是否命中。 */
export { matchesFormatFilter }
