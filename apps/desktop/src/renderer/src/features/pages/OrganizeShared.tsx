import { useMemo, useState } from 'react'
import type { BookItem } from '@reader/core'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { Button, Dialog, SearchField } from '@/ui'
import { BookPoster, PageCard } from './PageKit'

/** 一本书是否直接带这个标签（子标签的成员由 TagPanel 的计数自行汇总）。 */
export function hasTag(book: BookItem, tagId: string): boolean {
  return book.tagIds.includes(tagId)
}

export function AddBooksDialog({
  open,
  books,
  memberIds,
  onClose,
  onConfirm
}: {
  open: boolean
  books: BookItem[]
  memberIds: readonly string[]
  onClose: () => void
  onConfirm: (ids: string[]) => void
}): JSX.Element {
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const members = useMemo(() => new Set(memberIds), [memberIds])
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return books
      .filter((book) => !members.has(book.id))
      .filter((book) =>
        needle.length === 0
          ? true
          : `${book.title} ${book.author ?? ''}`.toLocaleLowerCase().includes(needle)
      )
      .slice(0, 200)
  }, [books, members, query])

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('organize.add.title')}
      description={t('organize.add.desc')}
      closeLabel={t('common.close')}
      testId="organize-add-books"
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={picked.size === 0}
            onClick={() => {
              onConfirm([...picked])
              setPicked(new Set())
              onClose()
            }}
          >
            {t('organize.add.confirm', { count: picked.size })}
          </Button>
        </>
      }
    >
      <SearchField
        value={query}
        onChange={setQuery}
        label={t('organize.add.search')}
        clearLabel={t('common.clear')}
        placeholder={t('organize.add.search')}
      />
      <ul className="lp-scroll mt-3 max-h-[46vh] space-y-1 overflow-y-auto pr-1">
        {visible.map((book) => {
          const checked = picked.has(book.id)
          return (
            <li key={book.id}>
              <button
                type="button"
                aria-pressed={checked}
                onClick={() =>
                  setPicked((current) => {
                    const next = new Set(current)
                    if (next.has(book.id)) next.delete(book.id)
                    else next.add(book.id)
                    return next
                  })
                }
                className={cn(
                  'flex w-full items-center gap-3 rounded-control border-2 px-2 py-1.5 text-left transition-colors',
                  checked
                    ? 'border-accent bg-accent-soft text-accent-deep'
                    : 'border-transparent hover:border-ink-900 hover:bg-cream'
                )}
              >
                <span
                  className={cn(
                    'grid h-5 w-5 shrink-0 place-items-center rounded-control border-2 border-ink-900 text-caption font-black',
                    checked ? 'bg-accent text-accent-contrast' : 'bg-surface'
                  )}
                  aria-hidden="true"
                >
                  {checked ? '✓' : ''}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-callout font-semibold text-ink-900">{book.title}</span>
                  <span className="block truncate text-footnote text-ink-400">
                    {book.author ?? '—'} · {book.format.toUpperCase()}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </Dialog>
  )
}

export function MembersGrid({
  books,
  mode,
  onAdd
}: {
  books: BookItem[]
  mode: 'tag' | 'collection'
  onAdd: () => void
}): JSX.Element {
  return (
    <PageCard className="min-w-0 p-card">
      {books.length === 0 ? (
        <div className="rounded-card border-2 border-dashed border-dash px-6 py-14 text-center">
          <p className="text-body font-extrabold text-ink-900">{t('organize.empty.title')}</p>
          <p className="mt-1 text-callout text-ink-500">{t('organize.empty.desc')}</p>
          <Button variant="primary" className="mt-4" onClick={onAdd}>
            {t('organize.add.action')}
          </Button>
        </div>
      ) : (
        <>
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="text-callout text-ink-500">
              {mode === 'tag'
                ? t('organize.count.tag', { count: books.length })
                : t('organize.count.collection', { count: books.length })}
            </p>
            <Button variant="primary" size="sm" onClick={onAdd}>
              {t('organize.add.action')}
            </Button>
          </div>
          <div className="grid gap-4 sm:grid-cols-3 xl:grid-cols-5">
            {books.map((book) => (
              <BookPoster key={book.id} book={book} />
            ))}
          </div>
        </>
      )}
    </PageCard>
  )
}
