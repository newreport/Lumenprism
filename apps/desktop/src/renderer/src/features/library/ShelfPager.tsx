import { ChevronRightIcon } from '@/components/icons'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
export function ShelfPager({
  page,
  pageCount,
  onChange
}: {
  page: number
  pageCount: number
  onChange(next: number): void
}): JSX.Element | null {
  if (pageCount <= 1) return null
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
      aria-label={t('shelf.pager.aria')}
      className="col-span-full mt-6 flex w-full flex-wrap items-center justify-center gap-1.5 border-t border-ink-100/70 pt-4"
    >
      <button
        type="button"
        data-testid="shelf-page-prev"
        disabled={page <= 0}
        onClick={() => onChange(page - 1)}
        aria-label={t('shelf.pager.prev')}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-30"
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
              'h-8 min-w-8 rounded-lg px-2 text-caption font-medium tabular-nums transition-colors',
              item === page
                ? 'bg-ink-900 text-paper-100'
                : 'text-ink-500 hover:bg-paper-100 hover:text-ink-900'
            )}
          >
            {item + 1}
          </button>
        )
      )}
      <button
        type="button"
        data-testid="shelf-page-next"
        disabled={page >= pageCount - 1}
        onClick={() => onChange(page + 1)}
        aria-label={t('shelf.pager.next')}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-paper-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-30"
      >
        <ChevronRightIcon size={13} />
      </button>
      <span className="ml-1 text-caption tabular-nums text-ink-300">
        {t('shelf.pager.summary', { page: page + 1, pages: pageCount })}
      </span>
    </nav>
  )
}

/**
 * 组标题（REQ-04.2 / 04.3）。
 *
 * 两套文案是**验收按模板精确比对**的，不要"顺手统一"：
 *
 *   展开态： `标题` `N 本 · X GB` + （分批未铺完时）`已显示 120 / 共 248`
 *   折叠态： `标题` `N 本 · X GB` + `已折叠 · 点击展开`
 *
 * 折叠态**不显示**「已显示 N」：组里一条都没渲染，写 0 只会让人以为数据丢了。
 *
 * 交互元素是 `<button aria-expanded>`（REQ-04.1 的断言读这个属性），
 * 另外挂 `data-collapsed` —— 读 data 属性比读 ARIA 更抗重构。
 */
