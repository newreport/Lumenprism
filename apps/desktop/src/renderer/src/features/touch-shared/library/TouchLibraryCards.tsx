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

/**
 * 列表 / 书脊档共用的小封面：协议 URL + 渐变底（手机树不画首字）。
 */
export function TouchCoverThumb({ book, className }: { book: BookItem; className?: string }): JSX.Element {
  const [coverSrc, setCoverSrc] = useState<string | null>(() =>
    book.coverPath != null || book.coverCustom != null
      ? coverSrcWithDisplay(window.reader.coverUrl(book.id), book.coverCustom ?? undefined)
      : null
  )

  useEffect(() => {
    if (book.coverPath == null && book.coverCustom == null) {
      setCoverSrc(null)
      return
    }
    setCoverSrc(
      coverSrcWithDisplay(window.reader.coverUrl(book.id), book.coverCustom ?? undefined)
    )
  }, [book.coverPath, book.coverCustom, book.id])

  const gradient = coverGradient(book.title)

  return (
    <span
      className={cn('lp-v17-lib-cover', className)}
      style={
        coverSrc
          ? undefined
          : { backgroundImage: `linear-gradient(150deg, ${gradient.from}, ${gradient.to})` }
      }
    >
      {coverSrc ? (
        <img
          src={coverSrc}
          alt={book.title}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setCoverSrc(null)}
        />
      ) : null}
    </span>
  )
}

interface TouchListRowProps {
  book: BookItem
  selected: boolean
  selectMode: boolean
  onOpen: (book: BookItem, modifiers?: { ctrlKey: boolean; shiftKey: boolean }) => void
  onMenu: (book: BookItem, x: number, y: number) => void
}

/**
 * 列表档单列行：56×76 封面 + 书名（最多两行）+ 作者 + 进度。
 * 单击打开 / 选择，长按或右侧「更多」打开 BookMenu；选择模式下右侧是勾选圈。
 */
export function TouchListRow({
  book,
  selected,
  selectMode,
  onOpen,
  onMenu
}: TouchListRowProps): JSX.Element {
  const tr = useT()
  const pressTimer = useRef<number | undefined>(undefined)
  const longPressed = useRef(false)
  const permille = book.progress?.permille ?? 0
  const percent = permille > 0 ? Math.max(1, Math.round(permille / 10)) : 0

  const clearTimer = useCallback(() => {
    if (pressTimer.current !== undefined) {
      window.clearTimeout(pressTimer.current)
      pressTimer.current = undefined
    }
  }, [])

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      longPressed.current = false
      const { clientX, clientY } = event
      clearTimer()
      pressTimer.current = window.setTimeout(() => {
        longPressed.current = true
        onMenu(book, clientX, clientY)
      }, LONG_PRESS_MS)
    },
    [book, clearTimer, onMenu]
  )

  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (longPressed.current) {
        longPressed.current = false
        return
      }
      onOpen(book, {
        ctrlKey: event.ctrlKey || event.metaKey,
        shiftKey: event.shiftKey
      })
    },
    [book, onOpen]
  )

  const ariaLabel = selectMode
    ? `${selected ? tr('shelf.select.deselect') : tr('shelf.select.select')} ${book.title}`
    : tr('shelf.card.open-title', { title: book.title })

  return (
    <div
      className={cn('lp-v17-lib-list-row', selected && 'is-selected')}
      data-book-id={book.id}
      data-book-card={book.id}
      data-testid="mobile-shelf-list-row"
      data-selected={selected ? 'true' : 'false'}
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      onClick={handleClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen(book)
        }
      }}
      onPointerDown={handlePointerDown}
      onPointerUp={clearTimer}
      onPointerLeave={clearTimer}
      onPointerCancel={clearTimer}
      onContextMenu={(event) => {
        event.preventDefault()
        clearTimer()
        onMenu(book, event.clientX, event.clientY)
      }}
    >
      <TouchCoverThumb book={book} />
      <span className="lp-v17-lib-list-info">
        <span className="lp-v17-lib-list-title">{book.title}</span>
        <span className="lp-v17-lib-list-author">
          {book.author ?? tr('mobile.shelf.list.no-author')}
        </span>
        <span className="lp-v17-lib-list-progress" data-progress={percent > 0 ? 'true' : 'false'}>
          {percent > 0 ? (
            <>
              <span className="lp-v17-lib-list-progress-track">
                <span
                  className="lp-v17-lib-list-progress-fill"
                  style={{ width: `${percent}%` }}
                />
              </span>
              <span className="lp-v17-lib-list-progress-text">{formatNumber(percent)}%</span>
            </>
          ) : (
            <span className="lp-v17-lib-list-progress-text is-unread">
              {tr('book.reading.unread')}
            </span>
          )}
        </span>
      </span>
      {selectMode ? (
        <span
          className={cn('lp-v17-lib-list-check', selected && 'is-checked')}
          aria-hidden="true"
        >
          {selected ? <Icon name="check" size={16} /> : null}
        </span>
      ) : (
        <IconButton
          icon="more"
          label={tr('common.more')}
          size="icon"
          className="lp-v17-lib-list-more lp-tap"
          onClick={(event) => {
            event.stopPropagation()
            onMenu(book, event.clientX, event.clientY)
          }}
        />
      )}
    </div>
  )
}

interface TouchSpineStripProps {
  book: BookItem
  onPreview: (book: BookItem, x: number, y: number) => void
  onMenu: (book: BookItem, x: number, y: number) => void
}

/**
 * 书脊档：等宽竖向书名条，横向紧排；点按弹预览 Sheet，右键 / 长按坐标直接开 BookMenu。
 */
export function TouchSpineStrip({ book, onPreview, onMenu }: TouchSpineStripProps): JSX.Element {
  const tr = useT()
  const permille = book.progress?.permille ?? 0
  const percent = permille > 0 ? Math.max(1, Math.round(permille / 10)) : 0
  const gradient = coverGradient(book.title)

  return (
    <button
      type="button"
      className="lp-v17-lib-spine-item"
      data-book-id={book.id}
      data-book-card={book.id}
      data-testid="mobile-shelf-spine-item"
      data-progress={percent > 0 ? 'true' : 'false'}
      aria-label={tr('shelf.card.open-title', { title: book.title })}
      style={{
        backgroundImage: `linear-gradient(160deg, ${gradient.from}, ${gradient.to})`
      }}
      onClick={(event) => onPreview(book, event.clientX, event.clientY)}
      onContextMenu={(event) => {
        event.preventDefault()
        onMenu(book, event.clientX, event.clientY)
      }}
    >
      <span className="lp-v17-lib-spine-title">{book.title}</span>
      {percent > 0 ? (
        <span
          className="lp-v17-lib-spine-progress"
          style={{ height: `${Math.max(3, percent * 0.5)}%` }}
        />
      ) : null}
    </button>
  )
}
