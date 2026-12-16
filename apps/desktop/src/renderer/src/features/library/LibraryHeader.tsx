import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { AnchorPoint, MenuItem } from '@/ui'
import type { ShelfFormat } from '@reader/core'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { useLayoutTier } from '@/lib/useLayoutTier'
import { cn } from '@/lib/cn'
import { Button, Chip, IconButton, Menu, SearchField, SegmentedControl } from '@/ui'
import { SHELF_SORT_ORDER } from './shelfControls'

export interface LibraryHeaderProps {
  title: string
  readableCount: number
  pendingCount: number
  narrow: boolean
  compact: boolean
  /** 页头是否已收起：只有越过阈值时才变，滚动途中不再逐帧提交 */
  collapsed: boolean
  query: string
  onQueryChange: (value: string) => void
  onMore: (anchor: AnchorPoint, returnFocus: HTMLElement) => void
  /** 触控档显式「选择」入口：进入 / 退出多选。不传则不渲染（桌面与未接线场景）。 */
  selectMode?: boolean
  onSelectMode?: () => void
}

type FormatKey = ShelfFormat

// getter：模块级求值会让「格式」切换器永久停在加载时的语言（见 P0-4）。
const FORMATS: Array<{ value: FormatKey; label: string; disabled?: boolean }> = [
  { value: 'flat', get label() { return t('shelf.format.flat') } },
  { value: 'folder', get label() { return t('shelf.format.folder') } },
  { value: 'list', get label() { return t('shelf.format.list') } },
  { value: 'spine', get label() { return t('shelf.format.spine') } },
  { value: 'coverflow', get label() { return t('shelf.format.coverflow') } },
  { value: 'exploded', get label() { return t('shelf.format.exploded') } }
]

/**
 * 书库页头：标题 / 一句话说明 / 搜索 / 排序 / 格式 / ⋯。
 *
 * 收缩只有两档（96 → 64），由 `collapsed` 这一个布尔量驱动，滚动途中不逐帧提交；
 * 高度变化交给 CSS transition，不再由 JS 每帧写 style。
 */
export const LibraryHeader = memo(function LibraryHeader({
  title,
  readableCount,
  pendingCount,
  compact,
  collapsed,
  query,
  onQueryChange,
  onMore,
  selectMode = false,
  onSelectMode
}: LibraryHeaderProps): JSX.Element {
  const route = useAppStore((state) => state.route)
  const sortKey = useAppStore((state) => state.sortKey)
  const setSortKey = useAppStore((state) => state.setSortKey)
  const sortDir = useAppStore((state) => state.sortDir)
  const setSortDir = useAppStore((state) => state.setSortDir)
  const shelfFormat = useAppStore((state) => state.shelfFormat)
  const setShelfFormat = useAppStore((state) => state.setShelfFormat)

  // 结构级档位：compact / medium（<1024）搜索独占第二行、页头展开时高度自适应、
  // 标题降为小字、操作只留「选择 + ⋯」；排序 / 视图在 ≤1119 时已收进 ⋯。
  const tier = useLayoutTier()
  const isTouchTier = tier !== 'expanded'

  const searchRef = useRef<HTMLInputElement>(null)
  const [sortAnchor, setSortAnchor] = useState<AnchorPoint | null>(null)

  // Ctrl/Cmd+K 由 AppShell 统一聚焦当前页搜索框；这里只保留本页输入框的提示。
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

  const format: FormatKey = shelfFormat
  const onFormat = (value: FormatKey): void => {
    setShelfFormat(value)
  }

  return (
    <header
      data-testid="library-header"
      data-lp-header="true"
      data-lp-header-tier={tier}
      data-collapsed={collapsed ? 'true' : 'false'}
      className="relative shrink-0 border-b-2 border-ink-900 bg-surface px-page transition-[height] duration-menu ease-ios"
      style={{ height: collapsed ? 64 : isTouchTier ? undefined : 96 }}
    >
      <div className="lp-header-row flex min-w-0 items-start gap-3 pt-3">
        <div className={cn('min-w-0 flex-1', !isTouchTier && 'min-w-[9rem]')}>
          <div className="flex min-w-0 items-center gap-2">
            <h1
              data-testid="library-title"
              data-lp-header-title="true"
              className={cn(
                'min-w-0 truncate',
                isTouchTier && 'flex-1',
                collapsed ? 'text-title-1 text-ink-900' : 'text-large-title text-ink-900'
              )}
            >
              {title}
            </h1>
            <span className="shrink-0 rotate-[-3deg] rounded-pill border-2 border-ink-900 bg-c2 px-2 py-0.5 text-caption font-semibold text-ink-900 shadow-hard-sm">
              {readableCount}
            </span>
          </div>
          {collapsed ? null : (
            <p data-lp-header-subtitle="true" className="mt-0.5 truncate text-footnote text-ink-500">
              {t('shelf.subtitle')
                .replace('{readable}', String(readableCount))
                .replace('{pending}', String(pendingCount))}
            </p>
          )}
        </div>

        <div
          className={cn(
            'lp-header-actions flex min-w-0 items-center justify-end gap-2',
            isTouchTier && 'shrink-0'
          )}
        >
          {isTouchTier ? null : (
            <SearchField
              ref={searchRef}
              data-page-search="library"
              value={query}
              onChange={onQueryChange}
              label={t('shell.search-label')}
              clearLabel={t('shell.search-clear')}
              placeholder={t('shell.search-placeholder')}
              shortcut="Ctrl K"
              containerClassName="w-[220px] min-w-[120px]"
            />
          )}
          {/*
            触控档显式多选入口：不靠长按猜。选择模式开启后变成「完成」，
            退出多选并收起底部批量条（状态在 LibraryWorkspace 的 useLibrarySelection）。
            仅在父层传入 onSelectMode 时渲染；expanded 不挂载，桌面像素不变。
          */}
          {isTouchTier && onSelectMode ? (
            <Button
              type="button"
              data-testid="shelf-select-mode"
              variant={selectMode ? 'primary' : 'secondary'}
              size="sm"
              aria-pressed={selectMode}
              onClick={onSelectMode}
              className="lp-header-select shrink-0"
            >
              {selectMode ? t('common.done') : t('shelf.more.select')}
            </Button>
          ) : null}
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
                <div data-testid="library-view-switch">
                  <SegmentedControl
                    value={format}
                    options={FORMATS}
                    onChange={onFormat}
                    label={t('shelf.view.format-label')}
                    size="sm"
                    itemData={(value) => ({ 'data-layout': value, 'data-view-mode': value })}
                  />
                </div>
              </div>
            </>
          )}
          <IconButton
            icon="more"
            label={t('shelf.more')}
            variant="solid"
            data-lp-header-more="true"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              onMore({ x: rect.right - 236, y: rect.bottom + 6, width: 236, height: rect.height }, event.currentTarget)
            }}
          />
        </div>
      </div>

      {/*
        compact / medium：搜索独占第二行（比塞进「⋯」菜单更稳：输入框直接可聚焦、
        Ctrl/Cmd+K 与清空按钮都在原位）。页头收起（collapsed）时整行隐藏，
        高度回到 64；展开时 header 高度由内容撑开（style.height=undefined）。
      */}
      {isTouchTier && !collapsed ? (
        <div className="pb-3 pt-1" data-lp-header-search="true">
          <SearchField
            ref={searchRef}
            data-page-search="library"
            value={query}
            onChange={onQueryChange}
            label={t('shell.search-label')}
            clearLabel={t('shell.search-clear')}
            placeholder={t('shell.search-placeholder')}
            shortcut="Ctrl K"
            containerClassName="w-full"
          />
        </div>
      ) : null}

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
})
