import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AnnotationExportFormat } from '@reader/core'
import { ANNOTATION_COLORS } from '@reader/core'
import type { AnnotationWithBook } from '../../../shared/ipc'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { EditIcon, XIcon } from './icons'

/**
 * 全库标注页（T13）。
 *
 * 只做「看 / 筛 / 删 / 导出」：跳回原文需要阅读器建立会话，交给书架的打开流程，
 * 避免在一个只读弹窗里复制一套阅读器生命周期。
 */
export function AnnotationsDialog({
  onClose,
  onOpenBook
}: {
  onClose(): void
  onOpenBook(bookId: string): void
}): JSX.Element {
  const [items, setItems] = useState<AnnotationWithBook[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [bookFilter, setBookFilter] = useState('all')
  const [kindFilter, setKindFilter] = useState<'all' | AnnotationWithBook['kind']>('all')
  const [colorFilter, setColorFilter] = useState<'all' | AnnotationWithBook['color']>('all')
  const [format, setFormat] = useState<AnnotationExportFormat>('markdown')
  const [exporting, setExporting] = useState(false)
  const [notesExporting, setNotesExporting] = useState<'obsidian' | 'notion' | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const confirmTimer = useRef<number | null>(null)

  useEffect(() => {
    let cancelled = false
    void window.reader.annotations
      .all()
      .then((rows) => {
        if (!cancelled) setItems(rows)
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose])

  useEffect(() => {
    return () => {
      if (confirmTimer.current !== null) window.clearTimeout(confirmTimer.current)
    }
  }, [])

  const books = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of items) map.set(item.bookId, item.bookTitle)
    return [...map.entries()]
  }, [items])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return items.filter((item) => {
      if (bookFilter !== 'all' && item.bookId !== bookFilter) return false
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false
      if (colorFilter !== 'all' && item.color !== colorFilter) return false
      if (needle.length === 0) return true
      return `${item.bookTitle}\n${item.chapterTitle}\n${item.quote}\n${item.note}`
        .toLowerCase()
        .includes(needle)
    })
  }, [items, query, bookFilter, kindFilter, colorFilter])

  const remove = async (id: string): Promise<void> => {
    if (confirmId !== id) {
      setConfirmId(id)
      if (confirmTimer.current !== null) window.clearTimeout(confirmTimer.current)
      confirmTimer.current = window.setTimeout(() => setConfirmId(null), 3200)
      return
    }
    setConfirmId(null)
    try {
      await window.reader.annotations.remove(id)
      setItems((prev) => prev.filter((item) => item.id !== id))
      setNotice(t('annotations.deleted'))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const runExport = async (): Promise<void> => {
    if (exporting) return
    setExporting(true)
    setNotice(null)
    setError(null)
    try {
      const result = await window.reader.annotations.export(
        format,
        bookFilter === 'all' ? undefined : bookFilter,
        filtered.map((item) => item.id)
      )
      if (result !== null) setNotice(t('annotations.exported', { count: result.count, path: result.path }))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setExporting(false)
    }
  }

  const runNotesExport = async (target: 'obsidian' | 'notion'): Promise<void> => {
    if (notesExporting !== null) return
    setNotesExporting(target)
    setNotice(null)
    setError(null)
    try {
      const ids = filtered.map((item) => item.id)
      const result =
        target === 'obsidian'
          ? await window.reader.notes.exportToObsidian(bookFilter === 'all' ? undefined : bookFilter, ids)
          : await window.reader.notes.exportToNotion(bookFilter === 'all' ? undefined : bookFilter, ids)
      setNotice(result.message)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setNotesExporting(null)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-scrim/25 px-6 backdrop-blur-[2px]"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={t('annotations.title')}
        data-testid="annotations-dialog"
        className="flex h-[min(720px,92vh)] w-[min(980px,94vw)] flex-col overflow-hidden rounded-2xl border border-ink-900/[0.08] bg-surface shadow-[0_30px_80px_-24px_rgba(16,18,24,0.45)]"
      >
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-ink-900/[0.06] px-5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/12 text-accent">
            <EditIcon size={15} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold text-ink-900">{t('annotations.title')}</h2>
            <p className="text-[10.5px] text-ink-400">
              {t('annotations.total', { count: items.length })}
            </p>
          </div>
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full text-ink-400 hover:bg-ink-900/[0.06] hover:text-ink-900"
          >
            <XIcon size={14} />
          </button>
        </header>

        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-ink-900/[0.06] px-5 py-3">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('annotations.filter-placeholder')}
            data-testid="annotations-filter"
            className="h-8 min-w-[180px] flex-1 rounded-full border border-ink-900/10 bg-paper-50 px-3 text-[12px] outline-none focus:border-accent/50"
          />
          <select
            value={bookFilter}
            onChange={(event) => setBookFilter(event.target.value)}
            className="h-8 max-w-[220px] rounded-full border border-ink-900/10 bg-paper-50 px-3 text-[11.5px] outline-none"
          >
            <option value="all">{t('annotations.all-books')}</option>
            {books.map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
          <select
            value={kindFilter}
            onChange={(event) => setKindFilter(event.target.value as typeof kindFilter)}
            className="h-8 rounded-full border border-ink-900/10 bg-paper-50 px-3 text-[11.5px] outline-none"
          >
            <option value="all">{t('annotations.all-kinds')}</option>
            <option value="highlight">{t('annotations.kind.highlight')}</option>
            <option value="underline">{t('annotations.kind.underline')}</option>
            <option value="note">{t('annotations.kind.note')}</option>
            <option value="page-note">{t('annotations.kind.page-note')}</option>
          </select>
          <select
            value={colorFilter}
            onChange={(event) => setColorFilter(event.target.value as typeof colorFilter)}
            data-testid="annotations-color-filter"
            aria-label={t('annotations.colors')}
            className="h-8 rounded-full border border-ink-900/10 bg-paper-50 px-3 text-[11.5px] outline-none"
          >
            <option value="all">{t('annotations.all-colors')}</option>
            {ANNOTATION_COLORS.map((color) => (
              <option key={color} value={color}>
                {t(`annotations.color.${color}`)}
              </option>
            ))}
          </select>
          <span className="mx-1 h-5 w-px bg-ink-900/10" />
          <select
            value={format}
            onChange={(event) => setFormat(event.target.value as AnnotationExportFormat)}
            className="h-8 rounded-full border border-ink-900/10 bg-paper-50 px-3 text-[11.5px] outline-none"
          >
            <option value="markdown">Markdown</option>
            <option value="json">JSON</option>
            <option value="csv">CSV</option>
            <option value="html">HTML</option>
            <option value="pdf">PDF</option>
          </select>
          <button
            type="button"
            disabled={exporting || filtered.length === 0}
            onClick={() => void runExport()}
            data-testid="annotations-export"
            className="h-8 rounded-full bg-ink-900 px-3.5 text-[11.5px] font-medium text-white transition-opacity disabled:opacity-40"
          >
            {exporting ? t('annotations.exporting') : t('annotations.export')}
          </button>
          <button
            type="button"
            disabled={notesExporting !== null || filtered.length === 0}
            onClick={() => void runNotesExport('obsidian')}
            className="h-8 rounded-full border border-ink-900/10 bg-paper-50 px-3 text-[11.5px] text-ink-600 disabled:opacity-40"
          >
            {notesExporting === 'obsidian' ? t('common.loading') : t('annotations.export-obsidian')}
          </button>
          <button
            type="button"
            disabled={notesExporting !== null || filtered.length === 0}
            onClick={() => void runNotesExport('notion')}
            className="h-8 rounded-full border border-ink-900/10 bg-paper-50 px-3 text-[11.5px] text-ink-600 disabled:opacity-40"
          >
            {notesExporting === 'notion' ? t('common.loading') : t('annotations.export-notion')}
          </button>
        </div>

        {notice !== null ? (
          <p className="shrink-0 border-b border-emerald-600/15 bg-emerald-500/10 px-5 py-2 text-[11px] leading-5 text-emerald-700">
            {notice}
          </p>
        ) : null}
        {error !== null ? (
          <p className="shrink-0 border-b border-red-600/15 bg-red-500/10 px-5 py-2 text-[11px] leading-5 text-red-700">
            {error}
          </p>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <p className="py-16 text-center text-[12px] text-ink-400">{t('common.loading')}</p>
          ) : filtered.length === 0 ? (
            <p className="py-16 text-center text-[12px] leading-6 text-ink-400">
              {items.length === 0 ? t('annotations.empty') : t('annotations.no-match')}
            </p>
          ) : (
            <div className="space-y-2">
              {filtered.map((item) => (
                <article
                  key={item.id}
                  data-testid="annotation-row"
                  data-annotation-id={item.id}
                  className="rounded-xl border border-ink-900/[0.07] bg-paper-50/70 px-4 py-3"
                >
                  <div className="flex items-center gap-2 text-[10.5px] text-ink-400">
                    <span
                      className="inline-block h-2 w-2 shrink-0 rounded-full"
                      style={{ background: item.color }}
                    />
                    <span className="truncate font-medium text-ink-600">{item.bookTitle}</span>
                    <span className="shrink-0">·</span>
                    <span className="min-w-0 truncate">
                      {item.chapterTitle ||
                        (item.pageIndex !== null
                          ? t('annotations.page-number', { page: item.pageIndex + 1 })
                          : '')}
                    </span>
                    <span className="ml-auto shrink-0">
                      {new Date(item.updatedAt).toLocaleDateString()}
                    </span>
                  </div>
                  {item.quote.length > 0 ? (
                    <blockquote className="mt-1.5 border-l-2 border-accent/40 pl-2.5 text-[12px] leading-6 text-ink-800">
                      {item.quote}
                    </blockquote>
                  ) : null}
                  {item.note.length > 0 ? (
                    <p className="mt-1.5 whitespace-pre-wrap text-[11.5px] leading-5 text-ink-500">
                      {item.note}
                    </p>
                  ) : null}
                  <div className="mt-2 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      data-testid="annotation-open-book"
                      onClick={() => {
                        onClose()
                        onOpenBook(item.bookId)
                      }}
                      className="rounded-full px-2.5 py-1 text-[10.5px] text-ink-500 hover:bg-ink-900/[0.06] hover:text-ink-900"
                    >
                      {t('annotations.open-book')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void remove(item.id)}
                      className={cn(
                        'rounded-full px-2.5 py-1 text-[10.5px]',
                        confirmId === item.id
                          ? 'bg-red-600 text-white'
                          : 'text-red-600 hover:bg-red-600/10'
                      )}
                    >  {confirmId === item.id ? t('annotations.confirm-delete') : t('common.delete')}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>

        <footer className="flex h-10 shrink-0 items-center justify-between border-t border-ink-900/[0.06] px-5 text-[10px] tabular-nums text-ink-400">
          <span>{t('annotations.shown', { shown: filtered.length, total: items.length })}</span>
          <span>{t('annotations.storage-hint')}</span>
        </footer>
      </section>
    </div>,
    document.body
  )
}
