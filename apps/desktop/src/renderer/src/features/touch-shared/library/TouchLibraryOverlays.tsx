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
import { TouchCoverThumb } from './TouchLibraryCards'

interface TouchLibraryOverlaysProps {
  model: TouchLibraryModel
}

export function TouchLibraryOverlays({ model }: TouchLibraryOverlaysProps): JSX.Element {
  const { selectMode, tr, collections, selectedIds, selectAll, view, kind, applyKindToSelection, setFavorites, setSelectMode, clearSelection, setArchivedMany, categoryArchived, setBulkTagOpen, openBatchOps, filterOpen, setFilterOpen, menu, sheetSection, sources, scopeSourceId, chooseSource, activeCategory, chooseCategory, kindOptions, formatOptions, tagOptions, collectionOptions, mobileFormat, setMobileFormat, pager, pageSize, changePageSize, sortDir, setSortDir, sortOptions, bulkTagOpen, spinePreview, setSpinePreview, setMenu, handleOpen, setInfoBook, setFileOps, infoBook, fileOps, batchOps, books, selectedBooks, setBatchOps, setSelectedIds, globalSearchOpen, setGlobalSearchOpen, openBook } = model
  return (
    <>
      {selectMode ? (
        <div
          className="lp-v17-lib-bulk-bar"
          data-testid="bulk-bar"
          role="toolbar"
          aria-label={tr('shelf.bulk.title')}
        >
          <div className="lp-v17-lib-bulk-scroll">
            <span className="lp-v17-lib-bulk-count">
              {tr('collections.selected-count', { count: selectedIds.size })}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-select-all"
              onClick={selectAll}
            >
              {tr('shelf.bulk.select-all', { count: view.visibleBooks.length })}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-kind-comic"
              onClick={() => void applyKindToSelection('comic')}
            >
              {tr('shelf.bulk.set-comic')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-kind-novel"
              onClick={() => void applyKindToSelection('novel')}
            >
              {tr('shelf.bulk.set-novel')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-favorite"
              onClick={() => {
                void setFavorites([...selectedIds], true)
                setSelectMode(false)
                clearSelection()
              }}
            >
              {tr('book.favorite')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-unfavorite"
              onClick={() => {
                void setFavorites([...selectedIds], false)
                setSelectMode(false)
                clearSelection()
              }}
            >
              {tr('book.unfavorite')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-archive"
              onClick={() => {
                void setArchivedMany([...selectedIds], !categoryArchived)
                setSelectMode(false)
                clearSelection()
              }}
            >
              {categoryArchived ? tr('book.unarchive') : tr('book.archive')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-tag"
              onClick={() => setBulkTagOpen(true)}
            >
              {tr('shelf.bulk.tag')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-move"
              onClick={() => openBatchOps('move')}
            >
              {tr('shelf.bulk.move')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-tap"
              data-testid="bulk-delete"
              onClick={() => openBatchOps('delete')}
            >
              {tr('shelf.bulk.delete')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="secondary"
              className="lp-v17-lib-bulk-btn lp-v17-lib-bulk-clear lp-tap"
              data-testid="bulk-clear"
              onClick={clearSelection}
            >
              {tr('shelf.bulk.clear')}
            </Button>
          </div>
        </div>
      ) : null}

      {/* 筛选 / 布局 / 排序底部 Sheet */}
      <Sheet
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title={tr('filter.menu-label')}
        footer={
          <Button
            type="button"
            variant="primary"
            size="primary"
            fullWidth
            data-testid="shelf-filter-done"
            onClick={() => setFilterOpen(false)}
          >
            {tr('common.done')}
          </Button>
        }
      >
        <div className="lp-v17-lib-sheet">
          {sheetSection(
            'source',
            tr('filter.source'),
            sources.length > 0
              ? sources.map((source) => ({
                  id: source.id,
                  label: source.label,
                  checked: source.id === scopeSourceId,
                  onSelect: () => chooseSource(source.id)
                }))
              : [
                  {
                    id: 'none',
                    label: tr('filter.source.all'),
                    checked: false,
                    disabled: true,
                    onSelect: () => undefined
                  }
                ]
          )}

          {sheetSection('category', null, CATEGORIES.map((category) => ({
            id: category,
            label: tr(`shelf.category.${category}`),
            checked: activeCategory === category,
            disabled: scopeSourceId === '',
            onSelect: () => chooseCategory(category)
          })))}

          {sheetSection('kind', tr('common.type'), kindOptions)}

          {sheetSection('format', tr('filter.format'), formatOptions)}

          {sheetSection(
            'tag',
            tr('filter.tag'),
            tagOptions.length > 0
              ? tagOptions
              : [
                  {
                    id: 'empty',
                    label: tr('filter.tag.empty'),
                    checked: false,
                    disabled: true,
                    onSelect: () => undefined
                  }
                ]
          )}

          {sheetSection(
            'collection',
            tr('filter.collection'),
            collectionOptions.length > 0
              ? collectionOptions
              : [
                  {
                    id: 'empty',
                    label: tr('filter.collection.empty'),
                    checked: false,
                    disabled: true,
                    onSelect: () => undefined
                  }
                ]
          )}

          <section className="lp-v17-lib-section" data-filter-section="layout">
            <h3 className="lp-v17-lib-section-title">{tr('shelf.layout-mode')}</h3>
            <div className="lp-v17-lib-options">
              {LAYOUT_OPTIONS.map((option) => (
                <Button
                  key={option.key}
                  type="button"
                  variant="secondary"
                  size="secondary"
                  fullWidth
                  aria-pressed={mobileFormat === option.key}
                  data-layout={option.key}
                  className={cn(
                    'lp-v17-lib-option',
                    mobileFormat === option.key && 'is-active'
                  )}
                  onClick={() => setMobileFormat(option.key)}
                >
                  <span className="lp-v17-lib-option-label">{tr(option.labelKey)}</span>
                  {mobileFormat === option.key ? (
                    <Icon name="check" size={16} className="lp-v17-lib-option-check" />
                  ) : null}
                </Button>
              ))}
            </div>
            <div
              className="lp-v17-lib-pager-sizes lp-v17-lib-page-sizes"
              role="group"
              aria-label={tr('shelf.pager.page-size')}
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <Button
                  key={size}
                  type="button"
                  variant="secondary"
                  size="secondary"
                  className={cn('lp-v17-lib-pager-size', pageSize === size && 'is-active')}
                  aria-pressed={pageSize === size}
                  onClick={() => changePageSize(size)}
                >
                  {tr('shelf.pager.page-size-option', { count: size })}
                </Button>
              ))}
            </div>
          </section>

          <section className="lp-v17-lib-section" data-filter-section="sort">
            <h3 className="lp-v17-lib-section-title">{tr('shelf.sort.label')}</h3>
            <div className="lp-v17-lib-direction">
              {(['asc', 'desc'] as const).map((dir) => (
                <Button
                  key={dir}
                  type="button"
                  variant="secondary"
                  size="secondary"
                  fullWidth
                  aria-pressed={sortDir === dir}
                  className={cn(
                    'lp-v17-lib-option lp-v17-lib-direction-btn',
                    sortDir === dir && 'is-active'
                  )}
                  onClick={() => setSortDir(dir)}
                >
                  {dir === 'asc' ? tr('shelf.sort.asc') : tr('shelf.sort.desc')}
                </Button>
              ))}
            </div>
            <div className="lp-v17-lib-options">
              {sortOptions.map((option) => (
                <Button
                  key={option.id}
                  type="button"
                  variant="secondary"
                  size="secondary"
                  fullWidth
                  aria-pressed={option.checked}
                  className={cn(
                    'lp-v17-lib-option',
                    option.checked && 'is-active'
                  )}
                  onClick={option.onSelect}
                >
                  <span className="lp-v17-lib-option-label">{option.label}</span>
                  {option.checked ? (
                    <Icon name="check" size={16} className="lp-v17-lib-option-check" />
                  ) : null}
                </Button>
              ))}
            </div>
          </section>
        </div>
      </Sheet>

      {bulkTagOpen ? (
        <BulkTagDialog bookIds={[...selectedIds]} onClose={() => setBulkTagOpen(false)} />
      ) : null}

      {spinePreview ? (
        <Sheet
          open
          onClose={() => setSpinePreview(null)}
          title={spinePreview.book.title}
          footer={
            <div className="lp-v17-lib-spine-actions">
              <Button
                type="button"
                variant="secondary"
                size="secondary"
                fullWidth
                onClick={() => {
                  const current = spinePreview
                  setSpinePreview(null)
                  if (current) setMenu({ book: current.book, x: current.x, y: current.y })
                }}
              >
                {tr('common.more')}
              </Button>
              <Button
                type="button"
                variant="primary"
                size="primary"
                fullWidth
                onClick={() => {
                  const current = spinePreview
                  setSpinePreview(null)
                  if (current) void handleOpen(current.book)
                }}
              >
                {tr('common.open')}
              </Button>
            </div>
          }
        >
          <div className="lp-v17-lib-spine-preview">
            <TouchCoverThumb book={spinePreview.book} className="lp-v17-lib-spine-preview-cover" />
            <div className="lp-v17-lib-spine-preview-meta">
              <p className="lp-v17-lib-spine-preview-author">
                {spinePreview.book.author ?? tr('mobile.shelf.list.no-author')}
              </p>
              <p className="lp-v17-lib-spine-preview-progress">
                {spinePreview.book.progress && spinePreview.book.progress.permille > 0
                  ? `${formatNumber(Math.max(1, Math.round(spinePreview.book.progress.permille / 10)))}%`
                  : tr('book.reading.unread')}
              </p>
            </div>
          </div>
        </Sheet>
      ) : null}

      {menu ? (
        <BookMenu
          book={menu.book}
          anchor={{ x: menu.x, y: menu.y }}
          onClose={() => setMenu(null)}
          onEditInfo={(book) => {
            setMenu(null)
            setInfoBook(book)
          }}
          onFileOps={(book, mode) => {
            setMenu(null)
            setFileOps({ book, mode })
          }}
        />
      ) : null}

      {infoBook ? (
        <BookInfoDialog book={infoBook} onClose={() => setInfoBook(null)} />
      ) : null}

      {fileOps ? (
        <FileOpsDialog
          book={fileOps.book}
          mode={fileOps.mode}
          onClose={() => setFileOps(null)}
        />
      ) : null}

      {batchOps !== null ? (
        <BatchFileOpsDialog
          mode={batchOps}
          books={selectedBooks}
          onClose={() => setBatchOps(null)}
          onSettled={(failedIds) => {
            setSelectedIds(new Set(failedIds))
            if (failedIds.length === 0) {
              setSelectMode(false)
              setBatchOps(null)
            }
          }}
        />
      ) : null}

      {globalSearchOpen ? (
        <GlobalSearchDialog
          onClose={() => setGlobalSearchOpen(false)}
          onOpenBook={(bookId) => {
            const book = books.find((item) => item.id === bookId)
            if (book === undefined) return
            setGlobalSearchOpen(false)
            void openBook(book)
          }}
        />
      ) : null}
    </>
  )
}
