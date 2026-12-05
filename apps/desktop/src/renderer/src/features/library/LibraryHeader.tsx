import { useEffect, useMemo, useRef, useState } from 'react'
import type { AnchorPoint, MenuItem } from '@/ui'
import type { DirectoryLayout } from '@reader/core'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { Chip, IconButton, Menu, SearchField, SegmentedControl } from '@/ui'
import { SHELF_SORT_ORDER } from './shelfControls'

export interface LibraryHeaderProps {
  title: string
  readableCount: number
  pendingCount: number
  narrow: boolean
  compact: boolean
  scrollTop: number
  query: string
  onQueryChange: (value: string) => void
  onMore: (anchor: AnchorPoint, returnFocus: HTMLElement) => void
}

type FormatKey = 'grid' | 'list' | 'shelf3d' | 'exploded'

const FORMATS: Array<{ value: FormatKey; label: string; disabled?: boolean }> = [
  { value: 'grid', label: t('shelf.format.grid') },
  { value: 'list', label: t('shelf.format.list') },
  { value: 'shelf3d', label: t('shelf.format.3d'), disabled: true },
  { value: 'exploded', label: t('shelf.format.exploded'), disabled: true }
]

/**
 * 书库页头：标题 / 一句话说明 / 搜索 / 排序 / 格式 / ⋯。
 * 96 → 64 随滚动连续收缩，只插值高度与标题字号，不触发额外 React 提交。
 */
export function LibraryHeader({
  title,
  readableCount,
  pendingCount,
  compact,
  scrollTop,
  query,
  onQueryChange,
  onMore
}: LibraryHeaderProps): JSX.Element {
  const route = useAppStore((state) => state.route)
  const sortKey = useAppStore((state) => state.sortKey)
  const setSortKey = useAppStore((state) => state.setSortKey)
  const sortDir = useAppStore((state) => state.sortDir)
  const setSortDir = useAppStore((state) => state.setSortDir)
  const directoryLayout = useAppStore((state) => state.directoryLayout)
  const updateSettings = useAppStore((state) => state.updateSettings)

  const searchRef = useRef<HTMLInputElement>(null)
  const [sortAnchor, setSortAnchor] = useState<AnchorPoint | null>(null)

  // Ctrl/Cmd+K 只在书库页头生效；其他页面没有搜索框，不留空快捷键。
  useEffect(() => {
    if (route.name !== 'library') return
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [route.name])

  const progress = Math.max(0, Math.min(1, scrollTop / 56))
  const height = Math.round(96 - progress * 32)
  const titleSize = 28 - progress * 8
  const showSubtitle = progress < 0.6

  const sortItems: MenuItem[] = useMemo(
    () => [
      ...SHELF_SORT_ORDER.map((key) => ({
        id: key,
        label: t(`shelf.sort.${key}`),
        checked: sortKey === key,
        onSelect: () => setSortKey(key)
      })),
      {
        id: 'dir',
        label: sortDir === 'asc' ? t('shelf.sort.desc') : t('shelf.sort.asc'),
        icon: 'chevron-down',
        separatorBefore: true,
        onSelect: () => setSortDir(sortDir === 'asc' ? 'desc' : 'asc')
      }
    ],
    [setSortDir, setSortKey, sortDir, sortKey]
  )

  const format = directoryLayout === 'list' ? 'list' : 'grid'
  const onFormat = (value: FormatKey): void => {
    if (value !== 'grid' && value !== 'list') return
    updateSettings({ directoryLayout: value as DirectoryLayout })
  }

  return (
    <header
      data-testid="library-header"
      className="relative shrink-0 border-b-2 border-ink-900 bg-surface px-5"
      style={{ height }}
    >
      <div className="flex min-w-0 items-start gap-3 pt-3">
        <div className="min-w-[9rem] flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h1
              data-testid="library-title"
              className="min-w-0 truncate font-extrabold leading-tight text-ink-900"
              style={{ fontSize: titleSize }}
            >
              {title}
            </h1>
            <span className="shrink-0 rotate-[-3deg] rounded-pill border-2 border-ink-900 bg-c2 px-2 py-0.5 text-caption font-extrabold text-ink-900 shadow-hard-sm">
              {readableCount}
            </span>
          </div>
          {showSubtitle ? (
            <p className="mt-0.5 truncate text-footnote text-ink-500" style={{ opacity: 1 - progress }}>
              {t('shelf.subtitle')
                .replace('{readable}', String(readableCount))
                .replace('{pending}', String(pendingCount))}
            </p>
          ) : null}
        </div>

        <div className="flex min-w-0 items-center justify-end gap-2">
          <SearchField
            ref={searchRef}
            value={query}
            onChange={onQueryChange}
            label={t('shell.search-label')}
            clearLabel={t('shell.search-clear')}
            placeholder={t('shell.search-placeholder')}
            shortcut="Ctrl K"
            containerClassName="w-[220px] min-w-[120px]"
          />
          {compact ? null : (
            <>
              <Chip
                aria-label={t('shelf.sort.label')}
                trailingIcon="chevron-down"
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect()
                  setSortAnchor({ x: rect.left, y: rect.bottom + 6, width: rect.width, height: rect.height })
                }}
              >
                {t(`shelf.sort.${sortKey}`)}
              </Chip>
              <div data-testid="layout-toggle">
                <SegmentedControl
                  value={format}
                  options={FORMATS}
                  onChange={onFormat}
                  label={t('shelf.view.format-label')}
                  size="sm"
                  itemData={(value) => ({ 'data-layout': value })}
                />
              </div>
            </>
          )}
          <IconButton
            icon="more"
            label={t('shelf.more')}
            variant="solid"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              onMore({ x: rect.right - 236, y: rect.bottom + 6, width: 236, height: rect.height }, event.currentTarget)
            }}
          />
        </div>
      </div>

      <Menu
        open={sortAnchor !== null}
        anchor={sortAnchor ?? { x: 0, y: 0 }}
        items={sortItems}
        onClose={() => setSortAnchor(null)}
        label={t('shelf.sort.label')}
        menuId="sort"
      />
    </header>
  )
}
