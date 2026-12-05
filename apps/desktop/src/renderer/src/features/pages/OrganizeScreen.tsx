import { useMemo, useState } from 'react'
import type { BookItem, Collection, TagNode } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { PageCard, PageScaffold } from './PageKit'
import { BookPoster } from './PageKit'
import { Button, Dialog, SearchField, SegmentedControl } from '@/ui'
import { TagPanel } from '@/components/TagPanel'
import { CollectionPanel } from '@/components/CollectionPanel'
import { cn } from '@/lib/cn'

/** 一本书是否直接带这个标签（子标签的成员由 TagPanel 的计数自行汇总）。 */
function hasTag(book: BookItem, tagId: string): boolean {
  return book.tagIds.includes(tagId)
}

function AddBooksDialog({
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

function MembersGrid({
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

export function OrganizeScreen(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const tags = useAppStore((state) => state.tags)
  const collections = useAppStore((state) => state.collections)
  const books = useAppStore((state) => state.books)
  const activeTag = useAppStore((state) => state.activeTag)
  const activeCollection = useAppStore((state) => state.activeCollection)
  const setActiveTag = useAppStore((state) => state.setActiveTag)
  const setActiveCollection = useAppStore((state) => state.setActiveCollection)
  const setTagOnBooks = useAppStore((state) => state.setTagOnBooks)
  const updateCollection = useAppStore((state) => state.updateCollection)
  const [adding, setAdding] = useState(false)

  const view = route.name === 'organize' ? route.view : 'tags'
  const tag: TagNode | null = tags.find((item) => item.id === activeTag) ?? null
  const collection: Collection | null = collections.find((item) => item.id === activeCollection) ?? null
  const memberBooks = useMemo(() => {
    if (view === 'tags') {
      if (tag === null) return []
      return books.filter((book) => hasTag(book, tag.id))
    }
    if (collection === null) return []
    const ids = new Set(collection.bookIds)
    return books.filter((book) => ids.has(book.id))
  }, [books, collection, tag, view])

  const memberIds = memberBooks.map((book) => book.id)

  async function addBooks(ids: string[]): Promise<void> {
    if (view === 'tags' && tag !== null) {
      await setTagOnBooks(ids, tag.id, true)
      return
    }
    if (view === 'collections' && collection !== null) {
      await updateCollection(collection.id, { bookIds: [...new Set([...collection.bookIds, ...ids])] })
    }
  }

  return (
    <PageScaffold
      title={t('shell.rail.organize')}
      subtitle={view === 'tags' ? t('organize.sub.tags') : t('organize.sub.collections')}
      testid="organize-page"
      actions={
        <Button
          variant="primary"
          disabled={view === 'tags' ? tag === null : collection === null}
          onClick={() => setAdding(true)}
        >
          {t('organize.add.action')}
        </Button>
      }
      toolbar={
        <div className="flex items-center justify-between gap-3">
          <SegmentedControl
            value={view}
            options={[
              { value: 'tags', label: t('organize.sub.tags') },
              { value: 'collections', label: t('organize.sub.collections') }
            ]}
            onChange={(next) =>
              pushRoute({ name: 'organize', view: next })
            }
            label={t('organize.group')}
            testId="organize-view"
          />
          <Button
            variant="quiet"
            size="sm"
            onClick={() => {
              setActiveTag(null)
              setActiveCollection(null)
              pushRoute({ name: 'library', scope: { kind: 'books', sourceId: '', category: 'all' } })
            }}
          >
            {t('organize.open-library')}
          </Button>
        </div>
      }
    >
      <div className="grid min-h-[60vh] gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        <PageCard className="min-w-0 overflow-hidden p-0">
          {view === 'tags' ? (
            <TagPanel
              onClose={() => {
                /* 整理页里关闭按钮只收起当前选择 */
                setActiveTag(null)
              }}
            />
          ) : (
            <CollectionPanel
              onClose={() => {
                setActiveCollection(null)
              }}
            />
          )}
        </PageCard>
        <MembersGrid books={memberBooks} mode={view === 'tags' ? 'tag' : 'collection'} onAdd={() => setAdding(true)} />
      </div>

      <AddBooksDialog
        open={adding}
        books={books}
        memberIds={memberIds}
        onClose={() => setAdding(false)}
        onConfirm={(ids) => void addBooks(ids)}
      />
    </PageScaffold>
  )
}
