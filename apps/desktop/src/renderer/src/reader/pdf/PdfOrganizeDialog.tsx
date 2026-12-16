import { useEffect, useMemo, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import {
  createPdfPagePlan,
  deletePdfPlanItem,
  insertBlankPdfPage,
  movePdfPlanItem,
  pdfAspectOrFallback,
  rotatePdfPlanItem,
  validatePdfPagePlan,
  type PdfPagePlan
} from '@reader/core'
import type { PdfExportResult } from '../../../../shared/ipc'
import { PdfThumbnail } from './PdfThumbnail'
import { ChevronLeftIcon, EditIcon, PlusIcon, TrashIcon } from '@/components/icons'
import { Icon } from '@/ui'
import { readableError } from '../shared/hooks'
import { t } from '@/lib/i18n'

/**
 * T45 页面编排：在**副本**上重排 / 旋转 / 删除 / 插空白页。
 * 原 PDF 从不改写；导出走 `pdf.exportOrganized`，落盘到数据根 exports/。
 */

function LazyThumb({
  doc,
  index,
  rotation
}: {
  doc: PDFDocumentProxy
  index: number
  rotation: number
}): JSX.Element {
  const [visible, setVisible] = useState(false)
  const [node, setNode] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    if (node === null) return
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '240px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [node])

  return (
    <div
      ref={setNode}
      className="flex h-[132px] w-[96px] items-center justify-center overflow-hidden rounded-control bg-white/[0.06]"
    >
      {visible ? (
        <div
          className="overflow-hidden rounded-control transition-transform"
          style={{ transform: rotation === 0 ? undefined : `rotate(${rotation}deg)` }}
        >
          <PdfThumbnail doc={doc} index={index} maxWidth={96} maxHeight={132} current={false} onClick={() => undefined} />
        </div>
      ) : (
        <span className="text-caption text-white/20">{t('pdf.organize.loading')}</span>
      )}
    </div>
  )
}

export function PdfOrganizeDialog({
  bookId,
  doc,
  onClose,
  embedded = false
}: {
  bookId: string
  doc: PDFDocumentProxy
  onClose(): void
  /** 嵌入 ReaderPanelHost 时去掉全屏遮罩。 */
  embedded?: boolean
}): JSX.Element {
  const pageCount = doc.numPages
  const [plan, setPlan] = useState<PdfPagePlan>(() => createPdfPagePlan(pageCount))
  const [sizes, setSizes] = useState<Record<number, { width: number; height: number }>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<PdfExportResult | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const next: Record<number, { width: number; height: number }> = {}
      // 只拿前 24 页的真实尺寸给空白页做默认值；再多的书用 A4 兜底即可。
      for (let index = 0; index < Math.min(pageCount, 24); index += 1) {
        const page = await doc.getPage(index + 1)
        if (cancelled) return
        const viewport = page.getViewport({ scale: 1 })
        next[index] = { width: viewport.width, height: viewport.height }
      }
      if (!cancelled) setSizes(next)
    })()
    return () => {
      cancelled = true
    }
  }, [doc, pageCount])

  const problem = useMemo(() => validatePdfPagePlan(plan, pageCount), [plan, pageCount])
  const blankDefault = sizes[0] ?? { width: 595.28, height: 841.89 }

  const addBlank = (after: number): void => {
    setPlan((previous) => insertBlankPdfPage(previous, after, blankDefault.width, blankDefault.height))
  }

  const exportCopy = async (): Promise<void> => {
    if (busy) return
    if (problem !== null) {
      setError(problem)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const saved = await window.reader.pdf.exportOrganized(bookId, plan)
      setResult(saved)
    } catch (cause) {
      setError(readableError(cause, t('pdf.organize.export-failed')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      data-testid="pdf-organize-dialog"
      data-pdf-overlay="true"
      className={
        embedded
          ? 'flex min-h-0 flex-1 flex-col'
          : 'fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-6'
      }
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <div className={embedded ? 'flex min-h-0 flex-1 flex-col overflow-hidden text-white' : 'flex h-full max-h-[860px] w-full max-w-[1120px] flex-col overflow-hidden rounded-card border border-white/15 bg-reader-chrome text-white shadow-l3'}>
        <header className="flex shrink-0 items-center gap-3 border-b border-white/10 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="flex h-8 items-center gap-1 rounded-full px-2 text-footnote text-white/65 hover:bg-white/10 hover:text-white"
          >
            <ChevronLeftIcon size={13} />
            {t('common.close')}
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-body font-medium">{t('pdf.organize.title')}</p>
            <p className="text-caption text-white/40">{t('pdf.organize.subtitle', { count: plan.items.length })}</p>
          </div>
          <button
            type="button"
            data-testid="pdf-organize-add-blank"
            onClick={() => addBlank(plan.items.length - 1)}
            className="flex h-8 items-center gap-1.5 rounded-full border border-white/15 px-3 text-caption text-white/75 hover:bg-white/10"
          >
            <PlusIcon size={11} />
            {t('pdf.organize.add-blank')}
          </button>
          <button
            type="button"
            data-testid="pdf-organize-export"
            disabled={busy || problem !== null}
            onClick={() => void exportCopy()}
            className="flex h-8 items-center rounded-full bg-white/90 px-4 text-footnote font-medium text-ink-900 disabled:opacity-40"
          >
            {busy ? t('pdf.organize.exporting') : t('pdf.organize.export')}
          </button>
        </header>

        {error !== null ? (
          <p data-testid="pdf-organize-error" className="shrink-0 bg-red-500/15 px-5 py-2 text-caption text-red-200">
            {error}
          </p>
        ) : null}
        {result !== null ? (
          <div
            data-testid="pdf-organize-result"
            data-path={result.path}
            className="flex shrink-0 items-center gap-2 bg-emerald-500/15 px-5 py-2 text-caption text-emerald-100"
          >
            <span className="min-w-0 flex-1 truncate">
              {t('pdf.export.done', { name: result.fileName, pages: result.pageCount })}
            </span>
            <span className="shrink-0 text-emerald-100/55">{Math.max(1, Math.round(result.sizeBytes / 1024))} KB</span>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto p-5" data-testid="pdf-organize-items">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-3">
            {plan.items.map((item, index) => (
              <div
                key={item.id}
                data-testid={`pdf-organize-item-${index}`}
                data-source={item.sourceIndex === null ? 'blank' : item.sourceIndex}
                data-rotation={item.rotation}
                className="group relative flex flex-col items-center gap-1.5 rounded-sub border border-white/10 bg-white/[0.035] p-2"
              >
                <span className="absolute left-2 top-2 z-10 rounded bg-black/55 px-1.5 text-caption tabular-nums text-white/80">
                  {index + 1}
                </span>
                {item.sourceIndex === null ? (
                  <div
                    className="flex items-center justify-center rounded-control border border-dashed border-white/20 bg-white/[0.03]"
                    style={{
                      width: 96,
                      height: Math.round(96 * pdfAspectOrFallback(item.width ?? 595.28, item.height ?? 841.89))
                    }}
                  >
                    <span className="text-caption text-white/35">{t('pdf.organize.blank')}</span>
                  </div>
                ) : (
                  <LazyThumb doc={doc} index={item.sourceIndex} rotation={item.rotation} />
                )}
                <div className="flex w-full items-center justify-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
                  <button
                    type="button"
                    aria-label={t('pdf.organize.up')}
                    data-testid={`pdf-organize-up-${index}`}
                    disabled={index === 0}
                    onClick={() => setPlan((previous) => movePdfPlanItem(previous, index, index - 1))}
                    className="flex h-6 w-6 items-center justify-center rounded text-footnote text-white/65 hover:bg-white/15 hover:text-white disabled:opacity-20"
                  >
                    {/* 桌面保留箭头字形；手机树换 SVG，避免缺字形方框。 */}
                    <span aria-hidden className="lp-organize-arrow-text">
                      ↑
                    </span>
                    <Icon
                      name="arrow-up"
                      size={16}
                      aria-hidden
                      className="lp-organize-arrow-icon hidden"
                    />
                  </button>
                  <button
                    type="button"
                    aria-label={t('pdf.organize.down')}
                    data-testid={`pdf-organize-down-${index}`}
                    disabled={index === plan.items.length - 1}
                    onClick={() => setPlan((previous) => movePdfPlanItem(previous, index, index + 1))}
                    className="flex h-6 w-6 items-center justify-center rounded text-footnote text-white/65 hover:bg-white/15 hover:text-white disabled:opacity-20"
                  >
                    <span aria-hidden className="lp-organize-arrow-text">
                      ↓
                    </span>
                    <Icon
                      name="arrow-up"
                      size={16}
                      aria-hidden
                      className="lp-organize-arrow-icon hidden rotate-180"
                    />
                  </button>
                  <button
                    type="button"
                    aria-label={t('pdf.organize.rotate')}
                    title={t('pdf.organize.rotate')}
                    data-testid={`pdf-organize-rotate-${index}`}
                    onClick={() => setPlan((previous) => rotatePdfPlanItem(previous, index, 90))}
                    className="flex h-6 w-6 items-center justify-center rounded text-white/65 hover:bg-white/15 hover:text-white"
                  >
                    <EditIcon size={10} />
                  </button>
                  <button
                    type="button"
                    aria-label={t('pdf.organize.delete')}
                    data-testid={`pdf-organize-delete-${index}`}
                    onClick={() => setPlan((previous) => deletePdfPlanItem(previous, index))}
                    className="flex h-6 w-6 items-center justify-center rounded text-white/65 hover:bg-red-500/25 hover:text-red-200"
                  >
                    <TrashIcon size={10} />
                  </button>
                  <button
                    type="button"
                    aria-label={t('pdf.organize.insert-after')}
                    data-testid={`pdf-organize-insert-${index}`}
                    onClick={() => addBlank(index)}
                    className="flex h-6 w-6 items-center justify-center rounded text-white/65 hover:bg-white/15 hover:text-white"
                  >
                    <PlusIcon size={10} />
                  </button>
                </div>
              </div>
            ))}
            <button
              type="button"
              onClick={() => addBlank(plan.items.length - 1)}
              className="flex min-h-[180px] flex-col items-center justify-center gap-1 rounded-sub border border-dashed border-white/15 text-white/35 hover:border-white/30 hover:text-white/60"
            >
              <PlusIcon size={18} />
              <span className="text-caption">{t('pdf.organize.add-blank')}</span>
            </button>
          </div>
        </div>

        <footer className="flex shrink-0 items-center gap-3 border-t border-white/10 px-5 py-2.5 text-caption text-white/40">
          <span>{t('pdf.organize.hint')}</span>
          {problem !== null ? <span className="ml-auto text-amber-200/80">{problem}</span> : null}
        </footer>
      </div>
    </div>
  )
}
