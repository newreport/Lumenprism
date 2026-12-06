import { useMemo, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { Button } from '@/ui'
import { CollectionPanel } from '@/components/CollectionPanel'
import { PageCard, PageScaffold } from './PageKit'
import { AddBooksDialog, MembersGrid } from './OrganizeShared'

/** 整理 → 合集：独立页头、左侧合集选择器、右侧成员区。 */
export function OrganizeCollectionsPage(): JSX.Element {
  const pushRoute = useAppStore((state) => state.pushRoute)
  const collections = useAppStore((state) => state.collections)
  const books = useAppStore((state) => state.books)
  const activeCollection = useAppStore((state) => state.activeCollection)
  const setActiveTag = useAppStore((state) => state.setActiveTag)
  const setActiveCollection = useAppStore((state) => state.setActiveCollection)
  const updateCollection = useAppStore((state) => state.updateCollection)
  const [adding, setAdding] = useState(false)

  const collection = collections.find((item) => item.id === activeCollection) ?? null
  const memberBooks = useMemo(() => {
    if (collection === null) return []
    const ids = new Set(collection.bookIds)
    return books.filter((book) => ids.has(book.id))
  }, [books, collection])

  return (
    <PageScaffold
      title={t('organize.sub.collections')}
      subtitle={t('organize.collections-desc')}
      testid="organize-page"
      actions={
        <Button variant="primary" disabled={collection === null} onClick={() => setAdding(true)}>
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
          <CollectionPanel panelMode="picker" />
        </PageCard>
        <MembersGrid books={memberBooks} mode="collection" onAdd={() => setAdding(true)} />
      </div>

      <AddBooksDialog
        open={adding}
        books={books}
        memberIds={memberBooks.map((book) => book.id)}
        onClose={() => setAdding(false)}
        onConfirm={(ids) => {
          if (collection !== null) {
            void updateCollection(collection.id, {
              bookIds: [...new Set([...collection.bookIds, ...ids])]
            })
          }
        }}
      />
    </PageScaffold>
  )
}
