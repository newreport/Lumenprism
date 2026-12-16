import { useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { MobileRowAction } from '../mobile/shell/MobileRowAction'
import { TagPanel } from '@/components/TagPanel'
import { PageCard, PageScaffold } from './PageKit'
import { AddBooksPanel, MembersGrid, hasTag } from './OrganizeShared'
import { addOrganizeMembers, removeOrganizeMember } from './organizeMembers'

/** 整理 → 标签：独立页头、左侧标签选择器、右侧成员区 + 可折叠新增模块。 */
export function OrganizeTagsPage(): JSX.Element {
  const pushRoute = useAppStore((state) => state.pushRoute)
  const tags = useAppStore((state) => state.tags)
  const books = useAppStore((state) => state.books)
  const activeTag = useAppStore((state) => state.activeTag)
  const setActiveTag = useAppStore((state) => state.setActiveTag)
  const setActiveCollection = useAppStore((state) => state.setActiveCollection)
  const [addOpen, setAddOpen] = useState(false)
  const addRef = useRef<HTMLDivElement>(null)

  const tag = tags.find((item) => item.id === activeTag) ?? null
  const memberBooks = useMemo(
    () => (tag === null ? [] : books.filter((book) => hasTag(book, tag.id))),
    [books, tag]
  )
  const memberIds = useMemo(() => new Set(memberBooks.map((book) => book.id)), [memberBooks])

  function openAdd(): void {
    setAddOpen(true)
    requestAnimationFrame(() => {
      addRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  function handleRemove(bookId: string): void {
    if (tag === null) return
    void removeOrganizeMember('tag', tag.id, bookId)
  }

  return (
    <PageScaffold
      title={t('organize.sub.tags')}
      subtitle={t('organize.tags-desc')}
      testid="organize-page"
      mobileHead="actions-only"
      actions={
        <MobileRowAction variant="secondary" disabled={tag === null} onClick={openAdd}>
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
          <TagPanel mode="picker" />
        </PageCard>
        <div className="min-w-0 space-y-4">
          <MembersGrid
            books={memberBooks}
            mode="tag"
            onAdd={openAdd}
            onRemove={(book) => handleRemove(book.id)}
          />
          <AddBooksPanel
            books={books}
            memberIds={memberIds}
            resetKey={tag?.id ?? ''}
            open={addOpen}
            onOpenChange={setAddOpen}
            panelRef={addRef}
            onConfirm={(ids) => {
              if (tag !== null) void addOrganizeMembers('tag', tag.id, ids)
            }}
          />
        </div>
      </div>
    </PageScaffold>
  )
}
