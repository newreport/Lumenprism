import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { HealthBook, LibraryHealthReport, MetadataGap } from '@reader/core'
import { cn } from '@/lib/cn'
import { formatBytes, formatFormat } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useTouchLayout } from '@/lib/useLayoutTier'
import { useAppStore } from '@/store/appStore'
import { ConfirmDialog } from './ConfirmDialog'

/**
 * 每行「所在目录」的定位回调。
 *
 * 用 context 而不是逐层传 prop：BookRow 出现在 5 个列表里（重复 / 缺文件 /
 * 元数据 / 不支持 / 空文件），一路透传只会让调用点更吵。
 */
const RevealContext = createContext<((book: HealthBook) => void) | null>(null)

interface LibraryHealthDialogProps {
  onClose(): void
  onOpenBook(bookId: string): void
  /** page = 独立页面（默认）；dialog = 旧弹窗 */
  variant?: 'dialog' | 'page'
}

function reasonLabel(reason: 'same-hash' | 'same-title' | 'same-file' | 'same-series'): string {
  if (reason === 'same-hash') return t('health.reason.same-hash')
  if (reason === 'same-title') return t('health.reason.same-title')
  if (reason === 'same-file') return t('health.reason.same-file')
  return t('health.reason.same-series')
}

function gapLabel(gap: MetadataGap['missing'][number]): string {
  if (gap === 'cover') return t('health.missing.cover')
  if (gap === 'author') return t('health.missing.author')
  return t('health.missing.series')
}

function BookRow({
  book,
  onOpenBook,
  suffix,
  selected,
  onToggle,
}: {
  book: HealthBook
  onOpenBook(bookId: string): void
  suffix?: string
  selected?: boolean
  onToggle?(bookId: string): void
}): JSX.Element {
  const onReveal = useContext(RevealContext)
  return (
    <div className="flex w-full items-center gap-2 rounded-control px-1 py-0.5 transition-colors hover:bg-ink-900/[0.04]">
      {onToggle !== undefined ? (
        <button
          type="button"
          aria-pressed={selected === true}
          aria-label={t('health.duplicates.select')}
          data-testid={`health-duplicate-select-${book.id}`}
          onClick={() => onToggle(book.id)}
          className={cn(
            'flex h-4 w-4 shrink-0 items-center justify-center rounded-control border-2 text-caption transition-colors',
            selected === true
              ? 'border-ink-900 bg-accent text-accent-contrast'
              : 'border-ink-900 bg-surface text-transparent hover:border-accent'
          )}
        >
          ✓
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => onOpenBook(book.id)}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-control px-1.5 py-1.5 text-left"
        title={book.relPath}
      >
        <span className="min-w-0 flex-1 truncate text-footnote text-ink-900">{book.title}</span>
        {book.fileHash !== undefined && book.fileHash !== null ? (
          <span className="shrink-0 rounded-control bg-cream px-1.5 py-0.5 font-mono text-caption text-ink-400">
            {book.fileHash.slice(0, 8)}
          </span>
        ) : null}
        {suffix !== undefined ? (
          <span className="shrink-0 text-caption text-ink-400">{suffix}</span>
        ) : null}
        <span className="shrink-0 rounded-control bg-cream px-1.5 py-0.5 text-caption tabular-nums text-ink-400">
          {formatFormat(book.format)}
        </span>
        <span className="w-14 shrink-0 text-right text-caption tabular-nums text-ink-400">
          {formatBytes(book.sizeBytes)}
        </span>
      </button>
      {onReveal !== null ? (
        <button
          type="button"
          data-testid={`health-reveal-${book.id}`}
          title={t('health.reveal')}
          onClick={() => onReveal(book)}
          className="shrink-0 rounded-control border-2 border-transparent px-2 py-1 text-caption text-ink-500 transition-colors hover:border-ink-900 hover:text-ink-900"
        >
          {t('health.reveal')}
        </button>
      ) : null}
    </div>
  )
}

function Section({
  title,
  hint,
  children,
  action,
}: {
  title: string
  hint?: string
  children: ReactNode
  action?: ReactNode
}): JSX.Element {
  return (
    <section className="rounded-sub border-2 border-ink-900 bg-cream p-3">
      <div className="mb-1.5 flex items-baseline justify-between gap-3 px-0.5">
        <h3 className="text-footnote font-semibold text-ink-900">{title}</h3>
        <div className="flex items-center gap-2">
          {hint !== undefined ? <span className="text-caption text-ink-400">{hint}</span> : null}
          {action}
        </div>
      </div>
      <div className="space-y-0.5">{children}</div>
    </section>
  )
}

function StatTile({ label, value, tone = 'normal' }: { label: string; value: number; tone?: 'normal' | 'warn' }): JSX.Element {
  return (
    <div className="rounded-card border-2 border-ink-900 bg-surface px-3 py-2.5 shadow-hard-sm">
      <div
        className={cn(
          'text-title-2 font-semibold tabular-nums tracking-tight',
          tone === 'warn' && value > 0 ? 'text-amber-600' : 'text-ink-900',
        )}
      >
        {value}
      </div>
      <div className="mt-0.5 text-caption text-ink-400">{label}</div>
    </div>
  )
}

/**
 * 书库体检。重复组允许手动勾选删除，也可以「一键删除名字长的」；
 * 任何删除都要经过二次确认，且只删用户明确选中的书。
 */
export function LibraryHealthDialog({
  onClose,
  onOpenBook,
  variant = 'page',
}: LibraryHealthDialogProps): JSX.Element {
  const [report, setReport] = useState<LibraryHealthReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set<string>())
  const [reloadKey, setReloadKey] = useState(0)
  const [pending, setPending] = useState<{ ids: string[]; mode: 'selected' | 'long' } | null>(null)
  const [busy, setBusy] = useState(false)
  const deleteBooks = useAppStore((state) => state.deleteBooks)
  const pushToast = useAppStore((state) => state.pushToast)
  const isPage = variant === 'page'
  /** 手机整理页（page 变体）：子页胶囊已写「书库体检」，页头 h2 + 说明不渲染。 */
  const compactHead = isPage && useTouchLayout()

  useEffect(() => {
    let cancelled = false
    setError(null)
    setReport(null)
    void window.reader.library
      .health()
      .then((value) => {
        if (!cancelled) setReport(value)
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason))
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      if (pending !== null) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose, pending])

  const summary = report?.summary

  /** 定位到这一本书所在的目录：用户要的是「打开这本书的父目录」，不是书库根目录。 */
  const revealBook = (book: HealthBook): void => {
    void window.reader.library.revealBook(book.id).catch((reason: unknown) => {
      pushToast(reason instanceof Error ? reason.message : String(reason), 'error')
    })
  }

  const toggle = (bookId: string): void => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(bookId)) next.delete(bookId)
      else next.add(bookId)
      return next
    })
  }

  /** 每组保留标题最短的一本，其余（名字更长的）作为一键删除候选。 */
  const longerNameIds = useMemo(() => {
    const ids: string[] = []
    for (const group of report?.duplicateGroups ?? []) {
      const sorted = [...group.books].sort(
        (left, right) => left.title.length - right.title.length || left.title.localeCompare(right.title)
      )
      for (const book of sorted.slice(1)) ids.push(book.id)
    }
    return [...new Set(ids)]
  }, [report])

  const selectedIds = useMemo(
    () => (report?.duplicateGroups ?? []).flatMap((group) =>
      group.books.filter((book) => selected.has(book.id)).map((book) => book.id)
    ),
    [report, selected]
  )

  const runDelete = async (): Promise<void> => {
    if (pending === null || busy) return
    setBusy(true)
    try {
      const result = await deleteBooks(pending.ids)
      if (result.deletedIds.length > 0) {
        pushToast(t('health.duplicates.deleted', { count: result.deletedIds.length }), 'success')
      }
      if (result.failed.length > 0) {
        pushToast(t('health.duplicates.delete-failed', { count: result.failed.length }), 'error')
      }
      setSelected(new Set())
      setPending(null)
      setReloadKey((key) => key + 1)
    } finally {
      setBusy(false)
    }
  }

  const panel = (
    <div
      role={isPage ? undefined : 'dialog'}
      aria-modal={isPage ? undefined : true}
      aria-label={t('health.title')}
      data-testid={isPage ? 'health-page' : 'library-health-dialog'}
      className={cn(
        'flex flex-col overflow-hidden rounded-card border-2 border-ink-900 bg-surface shadow-l3 ',
        isPage ? 'min-h-full' : 'max-h-[86vh] w-full max-w-[760px]'
      )}
    >
      {/* 第十四批：手机整理页的子页胶囊已写「书库体检」，页头 h2 + 说明真删（不渲染，不是 CSS 隐藏）。 */}
      {compactHead ? null : (
      <div className="flex items-center justify-between border-b-2 border-dashed border-dash px-5 py-4">
        <div>
          <h2 className="text-title-3 font-semibold tracking-tight text-ink-900">{t('health.title')}</h2>
          <p className="mt-0.5 text-caption text-ink-400">{t('health.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          {isPage ? null : (
            <button
              type="button"
              onClick={onClose}
              className="lp-pressable h-8 rounded-control px-3 text-footnote text-ink-500 transition-colors hover:bg-ink-900/[0.05] hover:text-ink-900"
            >
              {t('common.close')}
            </button>
          )}
        </div>
      </div>
      )}

      <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 py-4', isPage && 'flex-none overflow-visible')}>
        {error !== null ? (
          <p className="rounded-control bg-rose-soft px-3 py-2 text-footnote text-rose-deep">{error}</p>
        ) : report === null || summary === undefined ? (
          <p className="py-10 text-center text-footnote text-ink-400">{t('common.loading')}</p>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              <StatTile label={t('health.stat.total')} value={summary.total} />
              <StatTile label={t('health.stat.duplicates')} value={summary.duplicateGroups} tone="warn" />
              <StatTile label={t('health.stat.missing')} value={summary.missingFiles} tone="warn" />
              <StatTile label={t('health.stat.no-cover')} value={summary.missingCover} />
              <StatTile label={t('health.stat.no-author')} value={summary.missingAuthor} />
              <StatTile label={t('health.stat.no-series')} value={summary.missingSeries} />
            </div>

            {summary.remoteSkipped > 0 ? (
              <p className="text-caption leading-relaxed text-ink-400">
                {t('health.remote-skipped', { count: summary.remoteSkipped })}
              </p>
            ) : null}

            {report.duplicateGroups.length > 0 ? (
              <Section
                title={t('health.section.duplicates')}
                hint={t('health.duplicate-hint')}
                action={
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="health-delete-selected"
                      disabled={selectedIds.length === 0 || busy}
                      onClick={() => setPending({ ids: selectedIds, mode: 'selected' })}
                      className="rounded-control border-2 border-ink-900 bg-rose px-2.5 py-1 text-caption font-medium text-accent-contrast shadow-hard-sm disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {t('health.duplicates.delete-selected', { count: selectedIds.length })}
                    </button>
                    <button
                      type="button"
                      data-testid="health-delete-long"
                      disabled={longerNameIds.length === 0 || busy}
                      onClick={() => setPending({ ids: longerNameIds, mode: 'long' })}
                      className="rounded-control border-2 border-ink-900 px-2.5 py-1 text-caption font-medium text-rose shadow-hard-sm disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {t('health.duplicates.delete-long')}
                    </button>
                  </div>
                }
              >
                {report.duplicateGroups.map((group) => {
                  const groupIds = group.books.map((book) => book.id)
                  const allSelected = groupIds.every((id) => selected.has(id))
                  return (
                    <div
                      key={group.key}
                      data-testid="health-duplicate-group"
                      data-duplicate-reason={group.reason}
                      className="rounded-sub border-2 border-ink-900 bg-surface p-2"
                    >
                      <div className="mb-1 flex items-center gap-2 px-1">
                        <button
                          type="button"
                          onClick={() =>
                            setSelected((current) => {
                              const next = new Set(current)
                              for (const id of groupIds) {
                                if (allSelected) next.delete(id)
                                else next.add(id)
                              }
                              return next
                            })
                          }
                          className="shrink-0 text-caption text-ink-400 underline-offset-2 hover:text-ink-700 hover:underline"
                        >
                          {allSelected ? t('health.duplicates.none') : t('health.duplicates.all')}
                        </button>
                        <span className="min-w-0 flex-1 truncate text-caption font-medium text-ink-700">
                          {group.label}
                        </span>
                        <span className="shrink-0 rounded-pill bg-amber-soft px-2 py-0.5 text-caption text-amber-deep">
                          {reasonLabel(group.reason)}
                        </span>
                      </div>
                      {group.books.map((book) => (
                        <BookRow
                          key={book.id}
                          book={book}
                          onOpenBook={onOpenBook}
                          selected={selected.has(book.id)}
                          onToggle={toggle}
                          suffix={
                            group.reason === 'same-hash' && book.fileHash
                              ? `MD5 ${book.fileHash.slice(0, 8)}`
                              : undefined
                          }
                        />
                      ))}
                    </div>
                  )
                })}
              </Section>
            ) : null}

            {report.missingFiles.length > 0 ? (
              <Section title={t('health.section.missing')} hint={t('health.missing-hint')}>
                {report.missingFiles.map((book) => (
                  <BookRow key={book.id} book={book} onOpenBook={onOpenBook} suffix={t('health.missing-file-tag')} />
                ))}
              </Section>
            ) : null}

            {report.metadataGaps.length > 0 ? (
              <Section title={t('health.section.metadata')} hint={t('health.metadata-hint')}>
                {report.metadataGaps.map((gap) => (
                  <BookRow
                    key={gap.book.id}
                    book={gap.book}
                    onOpenBook={onOpenBook}
                    suffix={gap.missing.map(gapLabel).join(' · ')}
                  />
                ))}
              </Section>
            ) : null}

            {report.unsupported.length > 0 ? (
              <Section title={t('health.section.unsupported')}>
                {report.unsupported.map((book) => (
                  <BookRow key={book.id} book={book} onOpenBook={onOpenBook} />
                ))}
              </Section>
            ) : null}

            {report.emptyFiles.length > 0 ? (
              <Section title={t('health.section.empty')}>
                {report.emptyFiles.map((book) => (
                  <BookRow key={book.id} book={book} onOpenBook={onOpenBook} />
                ))}
              </Section>
            ) : null}

            {summary.duplicateGroups === 0 &&
            summary.missingFiles === 0 &&
            report.metadataGaps.length === 0 &&
            report.unsupported.length === 0 &&
            report.emptyFiles.length === 0 ? (
              <p className="rounded-sub bg-green-soft px-3 py-4 text-center text-footnote text-green-deep">
                {t('health.empty')}
              </p>
            ) : null}

            <p className="px-1 pt-0.5 text-caption leading-relaxed text-ink-400">{t('health.note')}</p>
          </div>
        )}
      </div>

      {pending !== null ? (
        <ConfirmDialog
          title={t('health.duplicates.confirm-title')}
          message={
            pending.mode === 'long'
              ? t('health.duplicates.confirm-long', { count: pending.ids.length })
              : t('health.duplicates.confirm-selected', { count: pending.ids.length })
          }
          confirmLabel={t('health.duplicates.confirm-action')}
          danger
          testId="health-delete-confirm"
          onCancel={() => setPending(null)}
          onConfirm={() => void runDelete()}
        />
      ) : null}
    </div>
  )

  const withReveal = (node: JSX.Element): JSX.Element => (
    <RevealContext.Provider value={revealBook}>{node}</RevealContext.Provider>
  )

  if (isPage) {
    return withReveal(
      <div className="h-full overflow-y-auto bg-paper-50">
        <div className="mx-auto w-full max-w-[1000px] px-8 py-8">{panel}</div>
      </div>
    )
  }

  return withReveal(
    createPortal(
      <div
        className="fixed inset-0 z-[120] flex items-center justify-center bg-scrim/25 px-6 "
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose()
        }}
      >
        {panel}
      </div>,
      document.body
    )
  )
}
