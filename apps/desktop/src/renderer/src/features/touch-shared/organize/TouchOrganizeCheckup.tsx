import { useEffect, useMemo, useState } from 'react'
import type {
  DuplicateGroup,
  HealthBook,
  LibraryHealthReport,
  MetadataGap
} from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { useT } from '@/lib/i18n'
import { formatBytes, formatFormat } from '@/lib/format'
import { cn } from '@/lib/cn'
import { Button, Dialog, Icon, IconButton } from '@/ui'
import type { TouchHeaderComponent } from '../types'

const METADATA_PAGE_SIZE = 20
const DUPLICATE_GROUP_PAGE_SIZE = 5
const DUPLICATE_BOOK_PAGE_SIZE = 10
const META_SEPARATOR = ' · ' // i18n:locked

export interface TouchOrganizeCheckupProps {
  onBack: () => void
  Header: TouchHeaderComponent
  /** 屏根 testid（organize-health-page）。 */
  rootTestId: string
  /** 页头 testid（organize-health-header）。 */
  headerTestId: string
  /** tablet 传 organize-health；mobile 不传。 */
  screenMarker?: string
}

interface DeletePending {
  ids: string[]
  mode: 'selected' | 'long'
}

function gapLabel(gap: MetadataGap['missing'][number], t: (key: string) => string): string {
  switch (gap) {
    case 'cover':
      return t('health.missing.cover')
    case 'author':
      return t('health.missing.author')
    case 'series':
      return t('health.missing.series')
    default:
      return gap
  }
}

function duplicateReasonLabel(reason: DuplicateGroup['reason'], t: (key: string) => string): string {
  switch (reason) {
    case 'same-title':
      return t('health.reason.same-title')
    case 'same-hash':
      return t('health.reason.same-hash')
    case 'same-file':
      return t('health.reason.same-file')
    case 'same-series':
      return t('health.reason.same-series')
    default:
      return reason
  }
}

export function TouchOrganizeCheckup({
  onBack,
  Header,
  rootTestId,
  headerTestId,
  screenMarker
}: TouchOrganizeCheckupProps): JSX.Element {
  const t = useT()
  const deleteBooks = useAppStore((state) => state.deleteBooks)
  const openBook = useAppStore((state) => state.openBook)
  const pushToast = useAppStore((state) => state.pushToast)

  const [report, setReport] = useState<LibraryHealthReport | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<DeletePending | null>(null)
  const [metadataLimit, setMetadataLimit] = useState(METADATA_PAGE_SIZE)
  const [groupLimit, setGroupLimit] = useState(DUPLICATE_GROUP_PAGE_SIZE)
  const [bookLimits, setBookLimits] = useState<Record<string, number>>({})

  useEffect(() => {
    let cancelled = false
    setLoadError(null)
    window.reader.library
      .health()
      .then((nextReport) => {
        if (!cancelled) setReport(nextReport)
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setLoadError(reason instanceof Error ? reason.message : String(reason))
        }
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  useEffect(() => {
    setMetadataLimit(METADATA_PAGE_SIZE)
    setGroupLimit(DUPLICATE_GROUP_PAGE_SIZE)
    setBookLimits({})
  }, [reloadKey])

  const summary = report?.summary
  const duplicateGroups = report?.duplicateGroups ?? []
  const metadataGaps = report?.metadataGaps ?? []

  const longerNameIds = useMemo(() => {
    const ids = new Set<string>()
    for (const group of duplicateGroups) {
      if (group.books.length < 2) continue
      const sorted = [...group.books].sort((a, b) => b.title.length - a.title.length)
      for (const book of sorted.slice(1)) ids.add(book.id)
    }
    return ids
  }, [duplicateGroups])

  const visibleGroups = duplicateGroups.slice(0, groupLimit)
  const visibleMetadata = metadataGaps.slice(0, metadataLimit)
  const selectedIds = useMemo(() => [...selected], [selected])

  const stats = summary
    ? [
        { value: summary.total, label: t('health.stat.total') },
        { value: summary.duplicateGroups, label: t('health.stat.duplicates') },
        { value: summary.missingFiles, label: t('health.stat.missing') },
        { value: summary.missingCover, label: t('health.stat.no-cover') },
        { value: summary.missingAuthor, label: t('health.stat.no-author') },
        { value: summary.missingSeries, label: t('health.stat.no-series') }
      ]
    : []

  const toggleBook = (bookId: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(bookId)) next.delete(bookId)
      else next.add(bookId)
      return next
    })
  }

  const toggleGroup = (group: DuplicateGroup) => {
    const groupIds = group.books.map((book) => book.id)
    const allSelected = groupIds.length > 0 && groupIds.every((id) => selected.has(id))
    setSelected((current) => {
      const next = new Set(current)
      if (allSelected) groupIds.forEach((id) => next.delete(id))
      else groupIds.forEach((id) => next.add(id))
      return next
    })
  }

  const revealBook = (book: HealthBook) => {
    void window.reader.library.revealBook(book.id).catch((reason: unknown) => {
      pushToast(reason instanceof Error ? reason.message : String(reason), 'error')
    })
  }

  const openHealthBook = (book: HealthBook) => {
    void window.reader.library
      .get(book.id)
      .then((found) => {
        if (found === null) {
          pushToast(t('health.book-missing'), 'error')
          return
        }
        void openBook(found)
      })
      .catch(() => {
        pushToast(t('health.book-missing'), 'error')
      })
  }

  const confirmDelete = async () => {
    if (!pending || busy) return
    setBusy(true)
    try {
      const ids = pending.mode === 'long' ? [...longerNameIds] : pending.ids
      const result = await deleteBooks(ids)
      if (result.failed.length > 0) {
        pushToast(t('health.duplicates.delete-failed', { count: result.failed.length }), 'error')
      } else {
        pushToast(t('health.duplicates.deleted', { count: result.deletedIds.length }), 'success')
      }
      setSelected(new Set())
      setPending(null)
      setReloadKey((key) => key + 1)
    } finally {
      setBusy(false)
    }
  }

  const deleteMessage =
    pending?.mode === 'long'
      ? t('health.duplicates.confirm-long', { count: longerNameIds.size })
      : t('health.duplicates.confirm-selected', { count: pending?.ids.length ?? 0 })

  return (
    <div
      className="lp-m-org-screen lp-m-health-screen"
      data-lp-screen={screenMarker}
      data-testid={rootTestId}
    >
      <Header
        title={t('health.title')}
        count={summary?.total}
        onBack={onBack}
        testid={headerTestId}
      />

      <div className="lp-m-org-content lp-m-health-content">
        {loadError ? (
          <div className="lp-m-org-empty-card">
            <p>{loadError}</p>
            <Button
              size="secondary"
              fullWidth
              onClick={() => setReloadKey((key) => key + 1)}
            >
              {t('common.retry')}
            </Button>
          </div>
        ) : !report ? (
          <div className="lp-m-org-loading">{t('common.loading')}</div>
        ) : (
          <>
            <section className="lp-m-health-stats" aria-label={t('health.title')}>
              {stats.map((stat) => (
                <div className="lp-m-health-stat" key={stat.label}>
                  <div className="lp-m-health-stat-value">{stat.value}</div>
                  <div className="lp-m-health-stat-label">{stat.label}</div>
                </div>
              ))}
            </section>

            {duplicateGroups.length > 0 && (
              <section className="lp-m-health-section" data-testid="health-duplicates">
                <h2 className="lp-m-health-section-title">{t('health.section.duplicates')}</h2>
                {visibleGroups.map((group) => {
                  const groupIds = group.books.map((book) => book.id)
                  const allSelected =
                    groupIds.length > 0 && groupIds.every((id) => selected.has(id))
                  const bookLimit = bookLimits[group.key] ?? DUPLICATE_BOOK_PAGE_SIZE
                  const visibleBooks = group.books.slice(0, bookLimit)
                  return (
                    <div className="lp-m-health-group" key={group.key}>
                      <div className="lp-m-health-group-head">
                        <span className="lp-m-health-group-name" title={group.label}>
                          {group.label}
                        </span>
                        <span className="lp-m-health-reason">
                          {duplicateReasonLabel(group.reason, t)}
                        </span>
                        <Button
                          size="chip"
                          variant="quiet"
                          aria-pressed={allSelected}
                          onClick={() => toggleGroup(group)}
                        >
                          {allSelected ? t('health.duplicates.none') : t('health.duplicates.all')}
                        </Button>
                      </div>

                      {visibleBooks.map((book) => {
                        const isSelected = selected.has(book.id)
                        return (
                          <div
                            className="lp-m-health-book"
                            key={book.id}
                            data-testid={`health-duplicate-book-${book.id}`}
                          >
                            <button
                              type="button"
                              className="lp-m-health-book-main"
                              aria-pressed={isSelected}
                              onClick={() => toggleBook(book.id)}
                            >
                              <span
                                className={cn('lp-m-health-check', isSelected && 'is-checked')}
                                aria-hidden="true"
                              >
                                {isSelected && <Icon name="check" size={16} />}
                              </span>
                              <span className="lp-m-health-book-text">
                                <span className="lp-m-health-book-title" title={book.title}>
                                  {book.title}
                                </span>
                                <span className="lp-m-health-book-meta">
                                  {formatFormat(book.format)}
                                  {META_SEPARATOR}
                                  {formatBytes(book.sizeBytes)}
                                </span>
                              </span>
                            </button>
                            <IconButton
                              icon="folder"
                              label={t('health.reveal')}
                              size="icon"
                              variant="quiet"
                              onClick={() => revealBook(book)}
                            />
                          </div>
                        )
                      })}

                      {group.books.length > bookLimit && (
                        <Button
                          size="secondary"
                          fullWidth
                          onClick={() =>
                            setBookLimits((current) => ({
                              ...current,
                              [group.key]: bookLimit + DUPLICATE_BOOK_PAGE_SIZE
                            }))
                          }
                        >
                          {t('mobile.organize.load-more')}
                        </Button>
                      )}
                    </div>
                  )
                })}

                {duplicateGroups.length > groupLimit && (
                  <Button
                    size="secondary"
                    fullWidth
                    onClick={() => setGroupLimit((limit) => limit + DUPLICATE_GROUP_PAGE_SIZE)}
                  >
                    {t('mobile.organize.load-more')}
                  </Button>
                )}
              </section>
            )}

            {metadataGaps.length > 0 && (
              <section className="lp-m-health-section" data-testid="health-metadata-gaps">
                <h2 className="lp-m-health-section-title">{t('health.section.metadata')}</h2>
                {visibleMetadata.map((gapItem) => {
                  const book = gapItem.book
                  return (
                    <div className="lp-m-health-meta-row" key={book.id}>
                      <button
                        type="button"
                        className="lp-m-health-book-main"
                        onClick={() => openHealthBook(book)}
                      >
                        <span className="lp-m-health-book-text">
                          <span className="lp-m-health-book-title" title={book.title}>
                            {book.title}
                          </span>
                          <span className="lp-m-health-book-meta">
                            {gapItem.missing
                              .map((gap) => gapLabel(gap, t))
                              .join(t('mobile.organize.gap-separator'))}
                          </span>
                        </span>
                      </button>
                      <IconButton
                        icon="folder"
                        label={t('health.reveal')}
                        size="icon"
                        variant="quiet"
                        onClick={() => revealBook(book)}
                      />
                    </div>
                  )
                })}
                {metadataGaps.length > metadataLimit && (
                  <Button
                    size="secondary"
                    fullWidth
                    onClick={() => setMetadataLimit((limit) => limit + METADATA_PAGE_SIZE)}
                  >
                    {t('mobile.organize.load-more')}
                  </Button>
                )}
              </section>
            )}

            {duplicateGroups.length === 0 && metadataGaps.length === 0 && (
              <div className="lp-m-org-empty-card">
                <p>{t('health.empty')}</p>
              </div>
            )}
          </>
        )}
      </div>

      {duplicateGroups.length > 0 && (
        <div className="lp-m-health-bottom" data-testid="health-batch-actions">
          <Button
            size="secondary"
            variant="danger"
            fullWidth
            disabled={selectedIds.length === 0 || busy}
            onClick={() => setPending({ ids: selectedIds, mode: 'selected' })}
          >
            {t('health.duplicates.delete-selected', { count: selectedIds.length })}
          </Button>
          <Button
            size="secondary"
            fullWidth
            disabled={longerNameIds.size === 0 || busy}
            onClick={() => setPending({ ids: [...longerNameIds], mode: 'long' })}
          >
            {t('health.duplicates.delete-long')}
          </Button>
        </div>
      )}

      <Dialog
        open={pending !== null}
        onClose={() => setPending(null)}
        title={t('health.duplicates.confirm-title')}
        closeLabel={t('common.cancel')}
        actions={
          <>
            <Button size="secondary" onClick={() => setPending(null)}>
              {t('common.cancel')}
            </Button>
            <Button size="primary" variant="danger" loading={busy} onClick={confirmDelete}>
              {t('health.duplicates.confirm-action')}
            </Button>
          </>
        }
      >
        {deleteMessage}
      </Dialog>
    </div>
  )
}
