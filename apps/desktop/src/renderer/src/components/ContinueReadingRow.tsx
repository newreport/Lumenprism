import type { BookItem } from '@reader/core'
import { BookCard } from './BookCard'
import { t } from '@/lib/i18n'

interface ContinueReadingRowProps {
  books: BookItem[]
  tagNamesOf(book: BookItem): string[]
  onOpen(book: BookItem): void
  onMenu(book: BookItem, x: number, y: number): void
}

/**
 * 书架首页的「继续阅读」条（对标 HomuraReader）。
 *
 * 只挑**真正读过**的书（有进度且比例大于 0），按最后阅读时间倒序；
 * 不读的书留在下面的书库里，不占这一条。横向滚动而不是换行：
 * 这一条是「回到上次那本」的快捷入口，不是第二个书架。
 */
export function ContinueReadingRow({
  books,
  tagNamesOf,
  onOpen,
  onMenu
}: ContinueReadingRowProps): JSX.Element | null {
  if (books.length === 0) return null
  return (
    <section data-testid="continue-reading" className="mb-5">
      <header className="mb-2 flex items-baseline gap-2">
        <h2 className="text-callout font-semibold tracking-wide text-ink-700">{t('shelf.continue.title')}</h2>
        <span className="text-caption text-ink-400">{t('shelf.continue.subtitle')}</span>
      </header>
      <div className="lp-hide-scrollbar flex gap-3 overflow-x-auto pb-1">
        {books.map((book) => (
          <div key={book.id} data-continue-card={book.id} className="w-[132px] shrink-0">
            <BookCard
              book={book}
              tagNames={tagNamesOf(book)}
              cardWidthPx={132}
              onOpen={onOpen}
              onMenu={onMenu}
            />
          </div>
        ))}
      </div>
    </section>
  )
}
