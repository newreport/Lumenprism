import { useEffect, useMemo, useState } from 'react'
import type { BookItem, Collection, TagNode } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { useWebReadOnly } from '@/lib/webAccess'
import { useT } from '@/lib/i18n'
import { formatBytes, formatFormat } from '@/lib/format'
import { cn } from '@/lib/cn'
import { Button, Dialog, Icon, IconButton, SearchField, Sheet } from '@/ui'
import type { TouchHeaderComponent } from '../types'

const ENTITY_PAGE_SIZE = 20
const MEMBER_PAGE_SIZE = 20
const CANDIDATE_PAGE_SIZE = 40
const META_SEPARATOR = ' · ' // i18n:locked

export type TouchOrganizeKind = 'tag' | 'collection'

export interface TouchOrganizeMembersProps {
  kind: TouchOrganizeKind
  onBack: () => void
  Header: TouchHeaderComponent
  /** 屏根 testid：tag=organize-tags-page，collection=organize-collections-page。 */
  rootTestId: string
  /** 页头 testid：organize-tags-header / organize-collections-header。 */
  headerTestId: string
  /** tablet 传 organize-tags / organize-collections；mobile 不传。 */
  screenMarker?: string
}

interface CandidateBooksSheetProps {
  books: BookItem[]
  memberIds: ReadonlySet<string>
  resetKey: string
  onClose: () => void
  onConfirm: (bookIds: string[]) => Promise<void> | void
}

function CandidateBooksSheet({
  books,
  memberIds,
  resetKey,
  onClose,
  onConfirm
}: CandidateBooksSheetProps): JSX.Element {
  const t = useT()
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(CANDIDATE_PAGE_SIZE)
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    setQuery('')
    setLimit(CANDIDATE_PAGE_SIZE)
    setPicked(new Set())
  }, [resetKey])

  useEffect(() => {
    setLimit(CANDIDATE_PAGE_SIZE)
  }, [query])

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return books.filter((book) => {
      if (memberIds.has(book.id)) return false
      if (!needle) return true
      const author = book.author ?? ''
      return `${book.title} ${author}`.toLocaleLowerCase().includes(needle)
    })
  }, [books, memberIds, query])

  const visible = filtered.slice(0, limit)

  const toggleBook = (bookId: string) => {
    setPicked((current) => {
      const next = new Set(current)
      if (next.has(bookId)) next.delete(bookId)
      else next.add(bookId)
      return next
    })
  }

  const confirm = async () => {
    if (picked.size === 0 || confirming) return
    setConfirming(true)
    try {
      await onConfirm([...picked])
    } finally {
      setConfirming(false)
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={t('organize.add.title')}
      description={t('organize.add.desc')}
      footer={
        <div className="lp-m-org-sheet-footer">
          <Button
            size="primary"
            fullWidth
            loading={confirming}
            disabled={picked.size === 0}
            onClick={confirm}
          >
            {t('organize.add.confirm', { count: picked.size })}
          </Button>
        </div>
      }
    >
      <SearchField
        label={t('organize.add.search')}
        clearLabel={t('common.clear')}
        value={query}
        onChange={setQuery}
        placeholder={t('organize.add.search')}
      />
      <div className="lp-m-candidate-list" data-testid="organize-add-candidates">
        {visible.map((book) => {
          const isPicked = picked.has(book.id)
          return (
            <button
              type="button"
              key={book.id}
              data-organize-candidate={book.id}
              className={cn('lp-m-candidate-row', isPicked && 'is-selected')}
              aria-pressed={isPicked}
              onClick={() => toggleBook(book.id)}
            >
              <span className="lp-m-candidate-check" aria-hidden="true">
                {isPicked && <Icon name="check" size={16} />}
              </span>
              <span className="lp-m-candidate-text">
                <span className="lp-m-candidate-title" title={book.title}>
                  {book.title}
                </span>
                <span className="lp-m-candidate-meta">
                  {book.author ?? t('mobile.shelf.list.no-author')}
                  {META_SEPARATOR}
                  {formatFormat(book.format)}
                  {META_SEPARATOR}
                  {formatBytes(book.sizeBytes)}
                </span>
              </span>
            </button>
          )
        })}

        {filtered.length === 0 && (
          <p className="lp-m-org-empty-inline">{t('organize.add.none')}</p>
        )}

        {limit < filtered.length && (
          <Button
            size="secondary"
            fullWidth
            onClick={() => setLimit((current) => current + CANDIDATE_PAGE_SIZE)}
          >
            {t('mobile.organize.load-more')}
          </Button>
        )}
      </div>
    </Sheet>
  )
}

export function TouchOrganizeMembers({
  kind,
  onBack,
  Header,
  rootTestId,
  headerTestId,
  screenMarker
}: TouchOrganizeMembersProps): JSX.Element {
  const t = useT()
  // WP-E/F：只读模式隐藏创建 / 删除 / 添加 / 移除等写入口，处理函数再兜底。
  const readOnly = useWebReadOnly()
  const books = useAppStore((state) => state.books)
  const tags = useAppStore((state) => state.tags)
  const collections = useAppStore((state) => state.collections)
  const activeTag = useAppStore((state) => state.activeTag)
  const activeCollection = useAppStore((state) => state.activeCollection)
  const setActiveTag = useAppStore((state) => state.setActiveTag)
  const setActiveCollection = useAppStore((state) => state.setActiveCollection)
  const createTag = useAppStore((state) => state.createTag)
  const deleteTag = useAppStore((state) => state.deleteTag)
  const createCollection = useAppStore((state) => state.createCollection)
  const updateCollection = useAppStore((state) => state.updateCollection)
  const deleteCollection = useAppStore((state) => state.deleteCollection)
  const setTagOnBooks = useAppStore((state) => state.setTagOnBooks)
  const openBook = useAppStore((state) => state.openBook)

  const [draft, setDraft] = useState('')
  const [creating, setCreating] = useState(false)
  const [entityLimit, setEntityLimit] = useState(ENTITY_PAGE_SIZE)
  const [memberLimit, setMemberLimit] = useState(MEMBER_PAGE_SIZE)
  const [addOpen, setAddOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)

  const activeTagEntity = useMemo(
    () => (kind === 'tag' ? tags.find((tag) => tag.id === activeTag) ?? null : null),
    [kind, tags, activeTag]
  )
  const activeCollectionEntity = useMemo(
    () =>
      kind === 'collection'
        ? collections.find((collection) => collection.id === activeCollection) ?? null
        : null,
    [kind, collections, activeCollection]
  )
  const activeEntity = activeTagEntity ?? activeCollectionEntity

  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const book of books) {
      for (const tagId of book.tagIds) {
        counts.set(tagId, (counts.get(tagId) ?? 0) + 1)
      }
    }
    return counts
  }, [books])

  const memberBooks = useMemo<BookItem[]>(() => {
    if (activeTagEntity) {
      return books.filter((book) => book.tagIds.includes(activeTagEntity.id))
    }
    if (activeCollectionEntity) {
      const ids = new Set(activeCollectionEntity.bookIds)
      return books.filter((book) => ids.has(book.id))
    }
    return []
  }, [books, activeTagEntity, activeCollectionEntity])

  const memberIds = useMemo(() => new Set(memberBooks.map((book) => book.id)), [memberBooks])
  const visibleEntities = (kind === 'tag' ? tags : collections).slice(0, entityLimit)
  const visibleMembers = memberBooks.slice(0, memberLimit)

  useEffect(() => {
    setMemberLimit(MEMBER_PAGE_SIZE)
  }, [activeTag, activeCollection])

  useEffect(() => {
    if (kind === 'tag' && activeTag && !activeTagEntity) setActiveTag(null)
    if (kind === 'collection' && activeCollection && !activeCollectionEntity) {
      setActiveCollection(null)
    }
  }, [
    kind,
    activeTag,
    activeCollection,
    activeTagEntity,
    activeCollectionEntity,
    setActiveTag,
    setActiveCollection
  ])

  const selectEntity = (entityId: string) => {
    if (kind === 'tag') setActiveTag(entityId)
    else setActiveCollection(entityId)
  }

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (readOnly) return
    const name = draft.trim()
    if (!name || creating) return
    setCreating(true)
    try {
      if (kind === 'tag') {
        const created = await createTag(name, null)
        if (created) {
          setActiveTag(created.id)
          setDraft('')
        }
      } else {
        const created = await createCollection(name, [], null, null, null)
        if (created) {
          setActiveCollection(created.id)
          setDraft('')
        }
      }
    } finally {
      setCreating(false)
    }
  }

  const openMemberBook = (book: BookItem) => {
    void openBook(book)
  }

  const removeMember = (bookId: string) => {
    if (readOnly) return
    if (activeTagEntity) {
      void setTagOnBooks([bookId], activeTagEntity.id, false)
    } else if (activeCollectionEntity) {
      void updateCollection(activeCollectionEntity.id, {
        bookIds: activeCollectionEntity.bookIds.filter((id) => id !== bookId)
      })
    }
  }

  const confirmAddBooks = async (bookIds: string[]) => {
    if (readOnly) return
    if (activeTagEntity) {
      await setTagOnBooks(bookIds, activeTagEntity.id, true)
    } else if (activeCollectionEntity) {
      const merged = new Set([...activeCollectionEntity.bookIds, ...bookIds])
      await updateCollection(activeCollectionEntity.id, { bookIds: [...merged] })
    }
    setAddOpen(false)
  }

  const confirmDelete = async () => {
    if (readOnly) return
    if (activeTagEntity) {
      await deleteTag(activeTagEntity.id)
    } else if (activeCollectionEntity) {
      await deleteCollection(activeCollectionEntity.id)
    }
    setDeleteOpen(false)
  }

  const title = kind === 'tag' ? t('organize.sub.tags') : t('organize.sub.collections')
  const createPlaceholder =
    kind === 'tag' ? t('tags.create') : t('collections.name')
  const createLabel = kind === 'tag' ? t('tags.create-action') : t('collections.create')
  const emptyTitle = kind === 'tag' ? t('tags.empty-title') : t('collections.empty-title')
  const entityCount = (entity: TagNode | Collection): number => {
    if (kind === 'tag') return tagCounts.get(entity.id) ?? 0
    return 'bookIds' in entity ? entity.bookIds.length : 0
  }
  const memberCountLabel =
    kind === 'tag'
      ? t('organize.count.tag', { count: memberBooks.length })
      : t('organize.count.collection', { count: memberBooks.length })
  const deleteMessage = activeTagEntity
    ? t('mobile.organize.delete-tag-confirm', { name: activeTagEntity.name })
    : activeCollectionEntity
      ? t('collections.delete-confirm', { name: activeCollectionEntity.name })
      : ''

  return (
    <div
      className="lp-m-org-screen lp-m-org-members-screen"
      data-lp-screen={screenMarker}
      data-testid={rootTestId}
    >
      <Header
        title={title}
        count={activeEntity ? memberBooks.length : (kind === 'tag' ? tags.length : collections.length)}
        onBack={onBack}
        testid={headerTestId}
      />

      <div className="lp-m-org-content">
        {readOnly ? null : (
        <form className="lp-m-org-create-row" onSubmit={handleCreate}>
          <input
            className="lp-m-org-create-input"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={createPlaceholder}
            aria-label={createLabel}
            maxLength={80}
          />
          <IconButton
            type="submit"
            icon="plus"
            label={createLabel}
            size="icon"
            variant="accent"
            disabled={creating || draft.trim().length === 0}
          />
        </form>
        )}

        {kind === 'tag' ? tags.length === 0 : collections.length === 0 ? (
          <section className="lp-m-org-empty-card" data-testid="organize-empty-entities">
            <h2 className="lp-m-org-empty-title">{emptyTitle}</h2>
            <p className="lp-m-org-empty-desc">{t('mobile.organize.create-first-hint')}</p>
          </section>
        ) : (
          <div className="lp-m-org-entity-list" role="list">
            {visibleEntities.map((entity) => {
              const isActive = entity.id === activeEntity?.id
              return (
                <button
                  type="button"
                  role="listitem"
                  key={entity.id}
                  className={cn('lp-m-org-entity-row', isActive && 'is-active')}
                  aria-current={isActive ? 'true' : undefined}
                  onClick={() => selectEntity(entity.id)}
                >
                  <span className="lp-m-org-entity-name" title={entity.name}>
                    {entity.name}
                  </span>
                  <span className="lp-m-org-entity-count">{entityCount(entity)}</span>
                  <Icon name="chevron-right" size={20} className="lp-m-org-entity-chevron" />
                </button>
              )
            })}
          </div>
        )}

        {(kind === 'tag' ? tags.length : collections.length) > entityLimit && (
          <Button
            size="secondary"
            fullWidth
            onClick={() => setEntityLimit((limit) => limit + ENTITY_PAGE_SIZE)}
          >
            {t('mobile.organize.load-more')}
          </Button>
        )}

        {activeEntity && (
          <section className="lp-m-org-members" data-testid="organize-selected-entity">
            <div className="lp-m-org-section-head">
              <div className="lp-m-org-section-heading">
                <h2 className="lp-m-org-section-title" title={activeEntity.name}>
                  {activeEntity.name}
                </h2>
                <span className="lp-m-org-section-count">{memberCountLabel}</span>
              </div>
              {readOnly ? null : (
                <IconButton
                  icon="trash"
                  label={t('common.delete')}
                  size="icon"
                  variant="danger"
                  onClick={() => setDeleteOpen(true)}
                />
              )}
            </div>

            {memberBooks.length === 0 ? (
              <div className="lp-m-org-empty-card" data-testid="organize-empty-members">
                <h3 className="lp-m-org-empty-title">{t('organize.empty.title')}</h3>
                <p className="lp-m-org-empty-desc">{t('organize.empty.desc')}</p>
                {readOnly ? null : (
                  <Button size="primary" fullWidth onClick={() => setAddOpen(true)}>
                    {t('organize.add.action')}
                  </Button>
                )}
              </div>
            ) : (
              <>
                <div className="lp-m-org-member-list">
                  {visibleMembers.map((book) => (
                    <div className="lp-m-org-member-row" key={book.id}>
                      <button
                        type="button"
                        className="lp-m-org-member-main"
                        onClick={() => openMemberBook(book)}
                      >
                        <span className="lp-m-org-member-title" title={book.title}>
                          {book.title}
                        </span>
                        <span className="lp-m-org-member-meta">
                          {book.author ?? t('mobile.shelf.list.no-author')}
                          {META_SEPARATOR}
                          {formatFormat(book.format)}
                        </span>
                      </button>
                      {readOnly ? null : (
                        <IconButton
                          icon="close"
                          label={t('common.remove')}
                          size="icon"
                          variant="quiet"
                          onClick={() => removeMember(book.id)}
                        />
                      )}
                    </div>
                  ))}
                </div>

                {memberBooks.length > memberLimit && (
                  <Button
                    size="secondary"
                    fullWidth
                    onClick={() => setMemberLimit((limit) => limit + MEMBER_PAGE_SIZE)}
                  >
                    {t('mobile.organize.load-more')}
                  </Button>
                )}

                {readOnly ? null : (
                  <Button
                    size="primary"
                    fullWidth
                    className="lp-m-org-add-button"
                    onClick={() => setAddOpen(true)}
                  >
                    {t('organize.add.action')}
                  </Button>
                )}
              </>
            )}
          </section>
        )}
      </div>

      {addOpen && activeEntity && (
        <CandidateBooksSheet
          books={books}
          memberIds={memberIds}
          resetKey={activeEntity.id}
          onClose={() => setAddOpen(false)}
          onConfirm={confirmAddBooks}
        />
      )}

      <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={t('common.delete')}
        closeLabel={t('common.cancel')}
        actions={
          <>
            <Button size="secondary" onClick={() => setDeleteOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button size="primary" variant="danger" onClick={confirmDelete}>
              {t('common.confirm')}
            </Button>
          </>
        }
      >
        {deleteMessage}
      </Dialog>
    </div>
  )
}
