import { useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { MobileRowAction } from '../mobile/shell/MobileRowAction'
import { CollectionPanel } from '@/components/CollectionPanel'
import { PageCard, PageScaffold } from './PageKit'
import { AddBooksPanel, MembersGrid } from './OrganizeShared'
import { addOrganizeMembers, removeOrganizeMember } from './organizeMembers'

/** 整理 → 合集：独立页头、左侧合集选择器、右侧成员区 + 可折叠新增模块。 */
export function OrganizeCollectionsPage(): JSX.Element {
  const pushRoute = useAppStore((state) => state.pushRoute)
  const collections = useAppStore((state) => state.collections)
  const books = useAppStore((state) => state.books)
  const activeCollection = useAppStore((state) => state.activeCollection)
  const setActiveTag = useAppStore((state) => state.setActiveTag)
  const setActiveCollection = useAppStore((state) => state.setActiveCollection)
  const [addOpen, setAddOpen] = useState(false)
  const addRef = useRef<HTMLDivElement>(null)

  const collection = collections.find((item) => item.id === activeCollection) ?? null
  const memberBooks = useMemo(() => {
    if (collection === null) return []
    const ids = new Set(collection.bookIds)
    return books.filter((book) => ids.has(book.id))
  }, [books, collection])
  const memberIds = useMemo(() => new Set(memberBooks.map((book) => book.id)), [memberBooks])

  function openAdd(): void {
    setAddOpen(true)
    requestAnimationFrame(() => {
      addRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  function handleRemove(bookId: string): void {
    if (collection === null) return
    void removeOrganizeMember('collection', collection.id, bookId)
  }

  return (
    <PageScaffold
      title={t('organize.sub.collections')}
      subtitle={t('organize.collections-desc')}
      testid="organize-page"
      mobileHead="actions-only"
      actions={
        <MobileRowAction variant="secondary" disabled={collection === null} onClick={openAdd}>
          {t('organize.add.action')}
        </MobileRowAction>
      }
      toolbar={
        <div className="lp-org-toolbar flex items-center justify-end">
          <MobileRowAction
            block
            variant="quiet"
            size="sm"
            onClick={() => {
              setActiveTag(null)
              setActiveCollection(null)
              pushRoute({ name: 'library', scope: { kind: 'books', sourceId: '', category: 'all' } })
            }}
          >
            {t('organize.open-library')}
          </MobileRowAction>
        </div>
      }
    >
      <div className="lp-organize-grid grid min-h-[60vh] gap-4 xl:grid-cols-[minmax(300px,360px)_minmax(0,1fr)]">
        <PageCard className="min-w-0 p-0">
          <CollectionPanel panelMode="picker" />
        </PageCard>
        <div className="min-w-0 space-y-4">
          <MembersGrid
            books={memberBooks}
            mode="collection"
            onAdd={openAdd}
            onRemove={(book) => handleRemove(book.id)}
          />
          <AddBooksPanel
            books={books}
            memberIds={memberIds}
            resetKey={collection?.id ?? ''}
            open={addOpen}
            onOpenChange={setAddOpen}
            panelRef={addRef}
            onConfirm={(ids) => {
              if (collection !== null) {
                void addOrganizeMembers('collection', collection.id, ids)
              }
            }}
          />
        </div>
      </div>
    </PageScaffold>
  )
}
