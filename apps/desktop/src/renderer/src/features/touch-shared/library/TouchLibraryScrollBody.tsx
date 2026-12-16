import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { BookItem, ShelfFormat, ShelfSortKey } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { t, useLocale, useT } from '@/lib/i18n'
import { coverGradient, formatNumber } from '@/lib/format'
import { coverSrcWithDisplay } from '@/lib/coverDisplay'
import { cn } from '@/lib/cn'
import { BookCard } from '@/components/BookCard'
import { BookMenu } from '@/components/BookMenu'
import { BookInfoDialog } from '@/components/BookInfoDialog'
import { FileOpsDialog, type FileOpsMode } from '@/components/FileOpsDialog'
import { BatchFileOpsDialog, type BatchFileOpsMode } from '@/components/BatchFileOpsDialog'
import { BulkTagDialog } from '@/components/BulkTagDialog'
import { GlobalSearchDialog } from '@/components/GlobalSearchDialog'
import { Button, Chip, Icon, IconButton, Sheet } from '@/ui'
import {
  assembleLibraryView,
  buildLibraryCounts,
  buildLibraryDerived,
  buildLibraryDirectory,
  buildLibraryGroupKeyOf,
  buildLibraryScope,
  buildLibraryTags,
  buildLibraryVisible,
  sortLibraryScope
} from '@/features/library/libraryView'
import { paginateShelfBooks, type ShelfPageSize } from '@/features/library/shelfPaging'
import { sectionize } from '@/features/library/shelfGridLayout'
import { useLibrarySelection } from '@/features/library/useLibrarySelection'
import { shelfEmptyTitle, LibraryNoSources } from '@/features/library/LibraryEmptyState'
import { SHELF_FORMAT_FILTERS } from '@/store/slices/organization'
import type { ShelfCategory } from '@/store/slices/scope'
import { SHELF_SORT_ORDER, type KindFilter } from '@/features/library/shelfControls'
import { LONG_PRESS_MS } from '../../../../../shared/responsive'
import type { TouchHeaderComponent } from '../types'
import { TouchSearchBar } from '../ui/TouchSearchBar'
import type { TouchLibraryModel } from './useTouchLibraryModel'
import {
  CATEGORIES,
  CATEGORY_TESTID,
  CATEGORY_LABEL_KEY,
  KIND_LABEL_KEY,
  SORT_LABEL_KEY,
  ALL_LAYOUT_OPTIONS,
  LAYOUT_OPTIONS,
  PAGE_SIZE_OPTIONS,
  DEFAULT_MOBILE_FORMAT,
  type MenuState
} from './libraryConstants'


interface TouchLibraryScrollBodyProps {
  model: TouchLibraryModel
  Header: TouchHeaderComponent
}

export function TouchLibraryScrollBody({ model, Header }: TouchLibraryScrollBodyProps): JSX.Element {
  const { tr, view, headerActionNodes, activeCategory, chooseCategory, paged, books, pager, readOnly, selectMode, toggleSelectMode, filterOpen, setFilterOpen, activeFilterCount, booted, loading, sources, handleMount, showFolderLayer, mobileFormat, directory, setBrowsingDir, browsingDir, renderListRow, renderSpineItem, folderSections, collapsedGroupKeys, toggleGroupCollapsed, renderCard, isEmpty, emptyTitle, shelfQuery, setShelfQuery, clearAllFilters } = model
  return (
    <>
        <Header
          title={tr('shell.rail.library')}
          count={formatNumber(view.visibleBooks.length)}
          testid="library-header"
          actionNodes={headerActionNodes}
        >
          <div className="lp-v17-lib-toolbar">
            {/* 展开式文本筛选：IME 组词期间不触发过滤，防抖 + 取消代次在组件内处理 */}
            <TouchSearchBar
              value={shelfQuery}
              onCommit={setShelfQuery}
              placeholder={tr('shelf.search.placeholder')}
              openLabel={tr('mobile.action.search')}
              clearLabel={tr('common.clear')}
              testId="mobile-library-search"
            />
            {/* 分类是书库范围：横向滚动 + snap，完整显示不省略 */}
            <div
              className="lp-v17-lib-cats"
              data-testid="shelf-category-chips"
              role="group"
              aria-label={tr('shell.rail.library')}
            >
              {CATEGORIES.map((category) => (
                <Chip
                  key={category}
                  size="chip"
                  active={activeCategory === category}
                  data-testid={CATEGORY_TESTID[category]}
                  className={cn(
                    'lp-v17-lib-cat lp-tap',
                    activeCategory === category && 'is-active'
                  )}
                  onClick={() => chooseCategory(category)}
                >
                  {tr(CATEGORY_LABEL_KEY[category])}
                </Chip>
              ))}
            </div>

            {/* 统计行：页码摘要 + 选择 + 筛选入口（筛选 / 排序 / 视图 / 书源 / 类型 / 标签 / 合集都在 Sheet） */}
            <div className="lp-v17-lib-summary">
              <span
                className="lp-v17-lib-summary-text"
                data-testid="shelf-page-summary"
                data-page={paged.page}
                data-pages={paged.pageCount}
                data-page-books={paged.pageBookCount}
                data-total={view.visibleBooks.length}
              >
                {paged.paginated
                  ? tr('shelf.pager.summary-full', {
                      page: formatNumber(paged.page + 1),
                      pages: formatNumber(paged.pageCount),
                      count: formatNumber(paged.pageBookCount),
                      total: formatNumber(view.visibleBooks.length)
                    })
                  : `${formatNumber(view.visibleBooks.length)} / ${formatNumber(view.scopeCount)}`}
              </span>
              {readOnly ? null : (
                <span data-testid="shelf-select-mode" className="lp-v17-lib-select-wrap">
                  <IconButton
                    icon="check"
                    label={selectMode ? tr('common.done') : tr('mobile.action.select')}
                    size="icon"
                    active={selectMode}
                    className="lp-tap"
                    data-testid="mobile-action-select"
                    onClick={toggleSelectMode}
                  />
                </span>
              )}
              <Button
                type="button"
                variant="secondary"
                size="icon"
                icon="sliders"
                className="lp-v17-lib-filter-btn lp-tap"
                data-testid="shelf-filter-open"
                aria-label={tr('mobile.action.filter')}
                aria-haspopup="dialog"
                aria-expanded={filterOpen}
                onClick={() => setFilterOpen(true)}
              >
                {activeFilterCount > 0 ? (
                  <span
                    className="lp-v17-lib-filter-badge"
                    data-testid="shelf-filter-active-count"
                  >
                    {activeFilterCount}
                  </span>
                ) : null}
              </Button>
            </div>
          </div>
        </Header>

        {!booted ? (
          <div className="lp-v17-lib-loading" aria-busy="true">
            {Array.from({ length: 9 }, (_, index) => (
              <div key={index} className="lp-v17-lib-loading-card" />
            ))}
          </div>
        ) : sources.length === 0 ? (
          <LibraryNoSources onMount={handleMount} mounting={loading} />
        ) : showFolderLayer ? (
          <div
            className="lp-v17-lib-grid lp-v17-lib-grid--folders"
            data-lp-shelf="true"
            data-lp-shelf-format={mobileFormat}
          >
            {directory.folderCards.map((entry) => (
              <button
                key={entry.path === '' ? '__root__' : entry.path}
                type="button"
                className="lp-v17-lib-folder-tile lp-tap"
                onClick={() => setBrowsingDir(entry.path)}
              >
                <span className="lp-v17-lib-folder-icon">
                  <Icon name="folder" size={24} />
                </span>
                <span className="lp-v17-lib-folder-name">{entry.name}</span>
                <span className="lp-v17-lib-folder-count">{formatNumber(entry.count)}</span>
              </button>
            ))}
          </div>
        ) : (
          <div
            className={cn(
              'lp-v17-lib-grid',
              `lp-v17-lib-grid--${mobileFormat}`,
              mobileFormat === 'folder' && browsingDir !== null && 'lp-v17-lib-grid--folder-drill'
            )}
            data-lp-shelf="true"
            data-lp-shelf-format={mobileFormat}
          >
            {mobileFormat === 'folder' && browsingDir !== null ? (
              <div className="lp-v17-lib-breadcrumb">
                <IconButton
                  icon="chevron-left"
                  label={tr('common.back')}
                  size="icon"
                  className="lp-tap"
                  onClick={() => setBrowsingDir(null)}
                />
                <span className="lp-v17-lib-breadcrumb-name">
                  {browsingDir === ''
                    ? tr('shelf.group.root-books')
                    : view.labelOf(browsingDir)}
                </span>
              </div>
            ) : null}

            {mobileFormat === 'list'
              ? paged.books.map(renderListRow)
              : mobileFormat === 'spine'
                ? (
                    <div className="lp-v17-lib-spine-row" data-testid="mobile-shelf-spine-row">
                      {paged.books.map(renderSpineItem)}
                    </div>
                  )
                : folderSections.length > 0
                  ? folderSections.map((section) => {
                      const collapsed = collapsedGroupKeys.has(section.key)
                      return (
                        <div
                          key={section.key === '' ? '__root__' : section.key}
                          className="contents"
                        >
                          <Button
                            type="button"
                            variant="quiet"
                            size="secondary"
                            fullWidth
                            className="lp-v17-lib-section-head lp-tap"
                            data-testid="mobile-shelf-group-head"
                            data-group-key={section.key}
                            aria-expanded={!collapsed}
                            aria-label={
                              collapsed
                                ? tr('shelf.group.expand-title', { title: section.title })
                                : tr('shelf.group.collapse-title', { title: section.title })
                            }
                            title={collapsed ? tr('shelf.group.collapsed-hint') : undefined}
                            onClick={() => toggleGroupCollapsed(section.key)}
                          >
                            <Icon
                              name="chevron-right"
                              size={16}
                              className={cn(
                                'lp-v17-lib-section-chevron',
                                collapsed ? '' : 'is-open'
                              )}
                            />
                            <span className="lp-v17-lib-section-title">{section.title}</span>
                            <span className="lp-v17-lib-section-count">
                              {formatNumber(section.books.length)}
                            </span>
                          </Button>
                          {collapsed ? null : section.books.map(renderCard)}
                        </div>
                      )
                    })
                  : paged.books.map(renderCard)}

            {isEmpty ? (
              <div className="lp-v17-lib-empty" data-testid="shelf-empty">
                <p className="lp-v17-lib-empty-title">
                  {emptyTitle ?? tr('shelf.empty.title')}
                </p>
                {activeFilterCount > 0 || shelfQuery.trim() !== '' ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="secondary"
                    onClick={clearAllFilters}
                  >
                    {tr('shelf.search.clear-filters')}
                  </Button>
                ) : null}
              </div>
            ) : null}

            {pager}
          </div>
        )}
    </>
  )
}
