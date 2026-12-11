import { ChevronRightIcon } from '@/components/icons'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { formatNumber } from '@/lib/format'
import type { ShelfPageSize } from './shelfPaging'

const PAGE_SIZES: ShelfPageSize[] = [20, 50, 100]

export function ShelfPager({
  page,
  pageCount,
  pageBookCount,
  total,
  pageSize,
  onChange,
  onPageSizeChange
}: {
  page: number
  pageCount: number
  pageBookCount: number
  total: number
  pageSize: ShelfPageSize
  onChange(next: number): void
  onPageSizeChange(next: ShelfPageSize): void
}): JSX.Element {
  const pages: Array<number | 'gap'> = []
  for (let index = 0; index < pageCount; index += 1) {
    const near = Math.abs(index - page) <= 1
    if (index === 0 || index === pageCount - 1 || near) pages.push(index)
    else if (pages[pages.length - 1] !== 'gap') pages.push('gap')
  }
  return (
    <nav
      data-testid="shelf-pager"
      data-page={page}
      data-pages={pageCount}
      data-page-size={pageSize}
      aria-label={t('shelf.pager.aria')}
      className="col-span-full mt-6 flex w-full flex-wrap items-center justify-center gap-1.5 border-t-2 border-dashed border-dash pt-4"
    >
      <button
        type="button"
        data-testid="shelf-page-prev"
        disabled={page <= 0}
        onClick={() => onChange(page - 1)}
        aria-label={t('shelf.pager.prev')}
        className="lp-pressable flex h-9 w-9 items-center justify-center rounded-control border-2 border-ink-900 bg-surface text-ink-700 transition-[transform,box-shadow] duration-hover ease-ios hover:-translate-x-px hover:-translate-y-px hover:shadow-hard-sm disabled:pointer-events-none disabled:opacity-40"
      >
        <ChevronRightIcon size={13} className="rotate-180" />
      </button>
      {pages.map((item, index) =>
        item === 'gap' ? (
          <span key={`gap-${index}`} className="px-1 text-caption text-ink-300">
            …
          </span>
        ) : (
          <button
            key={item}
            type="button"
            data-testid={`shelf-page-${item + 1}`}
            aria-current={item === page ? 'page' : undefined}
            onClick={() => onChange(item)}
            className={cn(
              'lp-pressable h-9 min-w-9 rounded-control border-2 px-2 text-caption font-semibold tabular-nums transition-[transform,box-shadow,background-color] duration-hover ease-ios',
              item === page
                ? 'border-ink-900 bg-accent text-accent-contrast shadow-hard-sm'
                : 'border-ink-900 bg-surface text-ink-700 hover:-translate-x-px hover:-translate-y-px hover:shadow-hard-sm'
            )}
          >
            {formatNumber(item + 1)}
          </button>
        )
      )}
      <button
        type="button"
        data-testid="shelf-page-next"
        disabled={page >= pageCount - 1}
        onClick={() => onChange(page + 1)}
        aria-label={t('shelf.pager.next')}
        className="lp-pressable flex h-9 w-9 items-center justify-center rounded-control border-2 border-ink-900 bg-surface text-ink-700 transition-[transform,box-shadow] duration-hover ease-ios hover:-translate-x-px hover:-translate-y-px hover:shadow-hard-sm disabled:pointer-events-none disabled:opacity-40"
      >
        <ChevronRightIcon size={13} />
      </button>
      <span className="ml-1 text-caption tabular-nums text-ink-300">
        {t('shelf.pager.summary', { page: page + 1, pages: pageCount })}
      </span>

      <span className="ml-auto flex items-center gap-1.5 text-caption text-ink-400">
        <span className="hidden sm:inline">{t('shelf.pager.page-size')}</span>
        {PAGE_SIZES.map((size) => (
          <button
            key={size}
            type="button"
            data-testid={`shelf-page-size-option-${size}`}
            aria-pressed={pageSize === size}
            aria-label={t('shelf.pager.page-size-option', { count: size })}
            onClick={() => onPageSizeChange(size)}
            className={cn(
              'lp-pressable h-8 min-w-9 rounded-control border-2 px-2 text-caption font-semibold tabular-nums transition-[transform,box-shadow,background-color] duration-hover ease-ios',
              pageSize === size
                ? 'border-ink-900 bg-accent text-accent-contrast shadow-hard-sm'
                : 'border-ink-900 bg-surface text-ink-700 hover:-translate-x-px hover:-translate-y-px hover:shadow-hard-sm'
            )}
          >
            {formatNumber(size)}
          </button>
        ))}
      </span>
      <span className="sr-only" data-testid="shelf-page-counts" data-page-books={pageBookCount} data-total={total}>
        {t('shelf.pager.summary-full', {
          page: page + 1,
          pages: pageCount,
          count: pageBookCount,
          total
        })}
      </span>
    </nav>
  )
}
