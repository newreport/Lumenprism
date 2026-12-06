import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { Annotation } from '@reader/core'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { Button, IconButton } from '@/ui'
import { pageLabelOf } from '@reader/core'
import { PdfNotesPanel } from './PdfSidePanel'
import { PdfOrganizeDialog } from './PdfOrganizeDialog'
import { PdfWorkflowDialog } from './PdfWorkflowDialog'

export type PdfRightTab = 'display' | 'annotations' | 'organize' | 'workflow'

export const PDF_RIGHT_TABS: ReadonlyArray<{ key: PdfRightTab; label: string; testId: string }> = [
  { key: 'display', get label() { return t('reader.panel.display') }, testId: 'pdf-right-tab-display' },
  { key: 'annotations', get label() { return t('pdf.notes.tab') }, testId: 'pdf-right-tab-annotations' },
  { key: 'organize', get label() { return t('pdf.organize.title') }, testId: 'pdf-right-tab-organize' },
  { key: 'workflow', get label() { return t('pdf.workflow.entry') }, testId: 'pdf-right-tab-workflow' }
]

const ANNOTATION_COLORS: ReadonlyArray<'yellow' | 'green' | 'blue' | 'pink' | 'purple'> = [
  'yellow',
  'green',
  'blue',
  'pink',
  'purple'
]

const COLOR_FILL: Record<string, string> = {
  yellow: '#facc15',
  green: '#4ade80',
  blue: '#60a5fa',
  pink: '#f472b6',
  purple: '#a78bfa'
}

export function PdfRightPanelContent({
  tab,
  doc,
  bookId,
  current,
  labels,
  goTo,
  annotations,
  onCreatePageNote,
  onDeleteAnnotation,
  zoomPercent,
  onZoom,
  markColor,
  onMarkColor,
  onOpenOrganize,
  onOpenWorkflow,
  onClose
}: {
  tab: PdfRightTab
  doc: PDFDocumentProxy
  bookId: string
  current: number
  labels: string[] | null
  goTo(index: number): void
  annotations: Annotation[]
  onCreatePageNote(note: string): Promise<void>
  onDeleteAnnotation(id: string): void
  zoomPercent: number
  onZoom(delta: number): void
  markColor: 'yellow' | 'green' | 'blue' | 'pink' | 'purple'
  onMarkColor(color: 'yellow' | 'green' | 'blue' | 'pink' | 'purple'): void
  onOpenOrganize(): void
  onOpenWorkflow(): void
  onClose(): void
}): JSX.Element {
  if (tab === 'annotations') {
    return (
      <PdfNotesPanel
        annotations={annotations}
        current={current}
        labels={labels}
        goTo={goTo}
        onCreate={onCreatePageNote}
        onDelete={onDeleteAnnotation}
      />
    )
  }

  if (tab === 'organize') {
    return <PdfOrganizeDialog embedded bookId={bookId} doc={doc} onClose={onClose} />
  }

  if (tab === 'workflow') {
    return <PdfWorkflowDialog embedded bookId={bookId} doc={doc} current={current} onClose={onClose} />
  }

  return (
    <div data-testid="pdf-display-panel" className="flex flex-col gap-4">
      <section>
        <p className="text-caption font-bold uppercase tracking-[0.12em] text-ink-500">{t('reader.zoom')}</p>
        <div className="mt-2 flex items-center gap-1.5">
          <IconButton
            icon="minus"
            label={t('reader.zoom.out')}
            size="sm"
            variant="solid"
            data-testid="pdf-panel-zoom-out"
            onClick={() => onZoom(-10)}
          />
          <span className="min-w-0 flex-1 text-center text-callout font-bold tabular-nums" data-testid="pdf-panel-zoom-value">
            {zoomPercent}%
          </span>
          <IconButton
            icon="plus"
            label={t('reader.zoom.in')}
            size="sm"
            variant="solid"
            data-testid="pdf-panel-zoom-in"
            onClick={() => onZoom(10)}
          />
        </div>
      </section>

      <section className="border-t-2 border-ink-900/15 pt-3">
        <p className="text-caption font-bold uppercase tracking-[0.12em] text-ink-500">{t('pdf.tabs.aria')}</p>
        <p data-testid="pdf-panel-tabs-hint" className="mt-1.5 rounded-sub border-2 border-dash px-2.5 py-2 text-footnote leading-relaxed text-ink-600">
          {t('pdf.right.tabs-enabled')}
        </p>
      </section>

      <section className="border-t-2 border-ink-900/15 pt-3">
        <p className="text-caption font-bold uppercase tracking-[0.12em] text-ink-500">{t('annotations.colors')}</p>
        <div className="mt-2 flex items-center gap-1.5">
          {ANNOTATION_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={t(`annotations.color.${color}`)}
              aria-pressed={markColor === color}
              data-testid={`pdf-panel-color-${color}`}
              onClick={() => onMarkColor(color)}
              className={cn(
                'h-7 w-7 rounded-pill border-2 transition-transform hover:scale-105',
                markColor === color ? 'border-ink-900' : 'border-transparent'
              )}
              style={{ background: COLOR_FILL[color] }}
            />
          ))}
        </div>
      </section>

      <section className="border-t-2 border-ink-900/15 pt-3">
        <p className="text-caption font-bold uppercase tracking-[0.12em] text-ink-500">{t('pdf.notes.tab')}</p>
        {annotations.length === 0 ? (
          <p data-testid="pdf-panel-note-empty" className="mt-2 text-footnote text-ink-500">{t('pdf.notes.empty-page')}</p>
        ) : (
          <ul className="mt-2 space-y-1" data-testid="pdf-panel-note-list">
            {annotations.slice(0, 20).map((note) => (
              <li key={note.id}>
                <button
                  type="button"
                  onClick={() => goTo(note.pageIndex ?? 0)}
                  className="w-full rounded-sub px-2 py-1.5 text-left hover:bg-cream"
                >
                  <span className="text-caption font-bold tabular-nums text-ink-500">
                    {note.pageIndex === null ? '' : t('pdf.bookmark.page', { pageIndex: pageLabelOf(labels, note.pageIndex) })}
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-footnote leading-5 text-ink-700">
                    {note.note ?? note.quote}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex gap-1.5 border-t-2 border-ink-900/15 pt-3">
        <Button variant="secondary" size="sm" className="flex-1" data-testid="pdf-panel-organize-open" onClick={onOpenOrganize}>
          {t('pdf.organize.title')}
        </Button>
        <Button variant="secondary" size="sm" className="flex-1" data-testid="pdf-panel-workflow-open" onClick={onOpenWorkflow}>
          {t('pdf.workflow.entry')}
        </Button>
      </section>
    </div>
  )
}
