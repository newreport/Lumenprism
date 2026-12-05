import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Annotation, AnnotationColor } from '@reader/core'
import { ANNOTATION_COLORS } from '@reader/core'
import { t } from '@/lib/i18n'
import { XIcon } from '@/components/icons'

export const PAGE_NOTE_COLOR_HEX: Record<AnnotationColor, string> = {
  yellow: '#e8b93c',
  green: '#5aa469',
  blue: '#4b8fd6',
  pink: '#d96d99',
  purple: '#8a6fc4'
}

/**
 * 漫画 / PDF 的「当前页批注」弹窗。
 *
 * 一页最多保留一条 page-note：已经存在就改 note，不存在才创建。
 * 这样反复打开不会在侧栏堆出一串空批注，跨设备同步也只有一个稳定 id。
 */
export function PageNoteDialog({
  bookId,
  pageIndex,
  pageLabel,
  existing,
  onClose,
  onSaved
}: {
  bookId: string
  pageIndex: number
  pageLabel: string
  existing: Annotation | undefined
  onClose(): void
  onSaved(annotation: Annotation): void
}): JSX.Element {
  const [note, setNote] = useState(existing?.note ?? '')
  const [color, setColor] = useState<AnnotationColor>(existing?.color ?? 'yellow')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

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

  const save = async (): Promise<void> => {
    if (busy) return
    const value = note.trim()
    setBusy(true)
    setError(null)
    try {
      const saved =
        existing === undefined
          ? await window.reader.annotations.create({
              bookId,
              kind: 'page-note',
              color,
              pageIndex,
              note: value
            })
          : await window.reader.annotations.update(existing.id, { note: value, color })
      onSaved(saved)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[140] flex items-center justify-center bg-scrim/40 px-6"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={t('page-note.title', { page: pageLabel })}
        data-testid="page-note-dialog"
        className="w-[440px] max-w-full rounded-dialog border-2 border-ink-900 bg-surface p-5 shadow-hard-lg"
      >
        <header className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-callout font-semibold text-ink-900">
              {t('page-note.title', { page: pageLabel })}
            </h2>
            <p className="mt-0.5 text-caption text-ink-400">{t('page-note.hint')}</p>
          </div>
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-full text-ink-400 hover:bg-cream hover:text-ink-900"
          >
            <XIcon size={13} />
          </button>
        </header>
        <div className="mt-3 flex items-center gap-2" role="radiogroup" aria-label={t('annotations.colors')}>
          {ANNOTATION_COLORS.map((item) => (
            <button
              key={item}
              type="button"
              role="radio"
              aria-checked={color === item}
              aria-label={t(`annotations.color.${item}`)}
              title={t(`annotations.color.${item}`)}
              data-color={item}
              onClick={() => setColor(item)}
              className={`flex h-6 w-6 items-center justify-center rounded-full border-2 transition ${
                color === item ? 'border-ink-900' : 'border-transparent hover:border-ink-900/20'
              }`}
            >
              <span className="h-4 w-4 rounded-full" style={{ backgroundColor: PAGE_NOTE_COLOR_HEX[item] }} />
            </button>
          ))}
        </div>
        <textarea
          autoFocus
          rows={6}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={t('page-note.placeholder')}
          className="mt-3 w-full resize-none rounded-card border-2 border-ink-900/15 bg-cream/60 p-3 text-footnote leading-6 text-ink-800 outline-none focus:border-ink-900"
        />
        {error !== null ? <p className="mt-2 text-footnote text-c1">{error}</p> : null}
        <footer className="mt-3 flex items-center justify-between">
          <span className="text-caption text-ink-400">{t('page-note.sync-hint')}</span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-pill border-2 border-ink-900 bg-surface px-3 py-1.5 text-footnote text-ink-900 hover:bg-cream"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void save()}
              data-testid="page-note-save"
              className="rounded-full border-2 border-ink-900 bg-accent px-3.5 py-1.5 text-footnote font-medium text-accent-contrast disabled:opacity-45"
            >
              {busy ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </footer>
      </section>
    </div>,
    document.body
  )
}
