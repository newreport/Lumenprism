import { useMemo, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { Button } from '@/ui'
import { TagPanel } from '@/components/TagPanel'
import { PageCard, PageScaffold } from './PageKit'
import { AddBooksDialog, MembersGrid, hasTag } from './OrganizeShared'

/** 整理 → 标签：独立页头、左侧标签选择器、右侧成员区。 */
export function OrganizeTagsPage(): JSX.Element {
  const pushRoute = useAppStore((state) => state.pushRoute)
  const tags = useAppStore((state) => state.tags)
  const books = useAppStore((state) => state.books)
  const activeTag = useAppStore((state) => state.activeTag)
  const setActiveTag = useAppStore((state) => state.setActiveTag)
  const setActiveCollection = useAppStore((state) => state.setActiveCollection)
  const setTagOnBooks = useAppStore((state) => state.setTagOnBooks)
  const [adding, setAdding] = useState(false)

  const tag = tags.find((item) => item.id === activeTag) ?? null
  const memberBooks = useMemo(
    () => (tag === null ? [] : books.filter((book) => hasTag(book, tag.id))),
    [books, tag]
  )

  return (
    <PageScaffold
      title={t('organize.sub.tags')}
      subtitle={t('organize.tags-desc')}
      testid="organize-page"
      actions={
        <Button variant="primary" disabled={tag === null} onClick={() => setAdding(true)}>
          {t('organize.add.action')}
        </Button>
      }
      toolbar={
        <div className="flex items-center justify-end">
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
      <div className="grid min-h-[60vh] gap-4 lg:grid-cols-[minmax(300px,360px)_minmax(0,1fr)]">
        <PageCard className="min-w-0 p-0">
          <TagPanel mode="picker" />
        </PageCard>
        <MembersGrid books={memberBooks} mode="tag" onAdd={() => setAdding(true)} />
      </div>

      <AddBooksDialog
        open={adding}
        books={books}
        memberIds={memberBooks.map((book) => book.id)}
        onClose={() => setAdding(false)}
        onConfirm={(ids) => {
          if (tag !== null) void setTagOnBooks(ids, tag.id, true)
        }}
      />
    </PageScaffold>
  )
}
