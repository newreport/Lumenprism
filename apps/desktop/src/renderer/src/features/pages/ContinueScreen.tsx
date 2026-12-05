import { useMemo, useState } from 'react'
import type { BookItem } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { formatRelative } from '@/lib/format'
import { Button, Icon, SearchField, SegmentedControl } from '@/ui'
import { BookPoster, EmptyPanel, MiniBar, PageCard, PageScaffold, PageSection } from './PageKit'

/** 续读一级页：在读 / 连续阅读队列 / 最近读完。 */
export function ContinueScreen(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const books = useAppStore((state) => state.books)
  const session = useAppStore((state) => state.session)
  const readingSequence = useAppStore((state) => state.readingSequence)
  const continuousScope = useAppStore((state) => state.continuousScope)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const openBook = useAppStore((state) => state.openBook)
  const [query, setQuery] = useState('')
  const view = route.name === 'continue' ? route.view : 'reading'

  const reading = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return books
      .filter((book) => book.archived !== true && book.progress !== null && book.progress.permille < 1000)
      .filter((book) => {
        if (keyword === '') return true
        return `${book.title} ${book.author ?? ''} ${book.series ?? ''}`.toLowerCase().includes(keyword)
      })
      .sort((left, right) => (right.progress?.updatedAt ?? 0) - (left.progress?.updatedAt ?? 0))
  }, [books, query])

  const finished = useMemo(
    () =>
      books
        .filter((book) => book.archived !== true && (book.progress?.permille ?? 0) >= 1000)
        .sort((left, right) => (right.progress?.updatedAt ?? 0) - (left.progress?.updatedAt ?? 0)),
    [books]
  )

  const queue = useMemo(() => {
    if (session === null) {
      return readingSequence.slice(0, 30)
    }
    const byId = new Map(books.map((book) => [book.id, book]))
    return session.queue
      .map((id) => byId.get(id))
      .filter((book): book is BookItem => book !== undefined)
  }, [books, readingSequence, session])

  if (view === 'queue') {
    return (
      <PageScaffold
        title={t('continue.sub.queue')}
        subtitle={t('p1.continue.queue-desc')}
        testid="continue-page"
        actions={
          <span className="rounded-pill border-2 border-ink-900 bg-cream px-3 py-1 text-footnote font-bold text-ink-700">
            {t('p1.continue.queue-count', { count: queue.length })}
          </span>
        }
        toolbar={
          <div className="flex flex-wrap items-center gap-3 rounded-card border-2 border-ink-900 bg-surface p-3 shadow-hard-sm">
            <span className="text-footnote font-bold text-ink-500">{t('p1.continue.queue-scope')}</span>
            <SegmentedControl
              label={t('p1.continue.queue-scope')}
              value={continuousScope}
              onChange={(next) => void updateSettings({ continuousScope: next === 'queue' ? 'queue' : 'group' })}
              options={[
                { value: 'group', label: t('settings.continuous.group') },
                { value: 'queue', label: t('settings.continuous.queue') }
              ]}
            />
            <span className="text-footnote text-ink-500">
              {session === null ? t('p1.continue.queue-cold') : t('p1.continue.queue-frozen')}
            </span>
          </div>
        }
      >
        {queue.length === 0 ? (
          <EmptyPanel title={t('p1.continue.queue-empty')} body={t('p1.continue.queue-empty-body')} />
        ) : (
          <ol className="flex flex-col gap-2" data-testid="continue-queue">
            {queue.map((book, index) => {
              const percent = Math.round((book.progress?.permille ?? 0) / 10)
              return (
                <li key={book.id}>
                  <button
                    type="button"
                    data-book-id={book.id}
                    onClick={() => void openBook(book)}
                    className="flex w-full items-center gap-3 rounded-card border-2 border-ink-900 bg-surface px-3 py-2 text-left shadow-hard-sm transition-transform hover:-translate-y-0.5"
                  >
                    <span className="w-7 shrink-0 text-center text-subhead font-extrabold tabular-nums text-ink-400">
                      {index + 1}
                    </span>
                    <span className="h-11 w-8 shrink-0 overflow-hidden rounded-sub border-2 border-ink-900 bg-cream">
                      {book.coverPath !== null ? (
                        <img src={window.reader.coverUrl(book.id)} alt="" className="h-full w-full object-cover" />
                      ) : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="truncate text-callout font-extrabold text-ink-900">{book.title}</span>
                        <span className="shrink-0 text-footnote tabular-nums text-ink-500">{percent}%</span>
                      </span>
                      <MiniBar percent={percent} />
                    </span>
                    <Icon name="play" size={20} className="shrink-0 text-ink-700" />
                  </button>
                </li>
              )
            })}
          </ol>
        )}
      </PageScaffold>
    )
  }

  if (view === 'finished') {
    return (
      <PageScaffold
        title={t('continue.sub.finished')}
        subtitle={t('p1.continue.finished-desc')}
        testid="continue-page"
        actions={
          <span className="rounded-pill border-2 border-ink-900 bg-cream px-3 py-1 text-footnote font-bold text-ink-700">
            {t('p1.continue.finished-count', { count: finished.length })}
          </span>
        }
      >
        {finished.length === 0 ? (
          <EmptyPanel title={t('p1.continue.finished-empty')} body={t('p1.continue.finished-empty-body')} />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-5" data-testid="finished-grid">
            {finished.map((book) => (
              <BookPoster
                key={book.id}
                book={book}
                onOpen={() => void openBook(book)}
                footer={
                  <p className="mt-1 text-caption text-ink-500">
                    {t('p1.continue.finished-at', { when: formatRelative(book.progress?.updatedAt ?? book.mtime) })}
                  </p>
                }
              />
            ))}
          </div>
        )}
      </PageScaffold>
    )
  }

  return (
    <PageScaffold
      title={t('continue.sub.reading')}
      subtitle={t('p1.continue.reading-desc', { count: reading.length })}
      testid="continue-page"
      actions={<SearchField value={query} onChange={setQuery} label={t('p1.continue.search')} clearLabel={t('common.clear')} placeholder={t('p1.continue.search')} />}
    >
      {reading.length === 0 ? (
        <EmptyPanel
          title={t('p1.continue.reading-empty')}
          body={t('p1.continue.reading-empty-body')}
          action={
            <Button variant="primary" size="sm" onClick={() => useAppStore.getState().setView('shelf')}>
              {t('shell.library')}
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4" data-testid="continue-grid">
          {reading.map((book) => {
            const page = book.progress?.pageIndex ?? 0
            const percent = Math.round((book.progress?.permille ?? 0) / 10)
            return (
              <PageCard key={book.id} className="flex gap-4 p-3" testid="continue-card">
                <button
                  type="button"
                  onClick={() => void openBook(book)}
                  className="h-[150px] w-[108px] shrink-0 overflow-hidden rounded-sub border-2 border-ink-900 bg-cream"
                  aria-label={book.title}
                >
                  {book.coverPath !== null ? (
                    <img src={window.reader.coverUrl(book.id)} alt="" className="h-full w-full object-cover" loading="lazy" />
                  ) : null}
                </button>
                <div className="flex min-w-0 flex-1 flex-col">
                  <p className="truncate text-body font-extrabold text-ink-900">{book.title}</p>
                  <p className="truncate text-footnote text-ink-500">{book.author ?? book.series ?? '—'}</p>
                  <p className="mt-1 text-footnote text-ink-400">
                    {t('p1.continue.card-meta', {
                      pages: book.pageCount ?? '—',
                      when: formatRelative(book.progress?.updatedAt ?? book.mtime)
                    })}
                  </p>
                  <div className="mt-auto">
                    <div className="flex items-baseline justify-between text-caption text-ink-500">
                      <span>
                        {t('p1.continue.page-of', {
                          page: page + 1,
                          total: book.pageCount ?? '—'
                        })}
                      </span>
                      <span className="tabular-nums">{percent}%</span>
                    </div>
                    <MiniBar percent={percent} />
                    <Button
                      variant="primary"
                      size="sm"
                      className="mt-2"
                      onClick={() => void openBook(book)}
                      data-testid="continue-open"
                    >
                      {t('p1.continue.open')}
                    </Button>
                  </div>
                </div>
              </PageCard>
            )
          })}
        </div>
      )}
    </PageScaffold>
  )
}


