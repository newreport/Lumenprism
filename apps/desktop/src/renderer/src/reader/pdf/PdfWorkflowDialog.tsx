import { useEffect, useMemo, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { parsePdfPageRange, type PdfPageRangeResult } from '@reader/core'
import type {
  PdfImageExportFinish,
  PdfInsertPick,
  PdfInsertResult,
  PdfOptimizeResult,
  PdfTextExportResult
} from '../../../../shared/ipc'
import { ChevronLeftIcon, ImageIcon, ImportIcon } from '@/components/icons'
import { formatBytes } from '@/lib/format'
import { t } from '@/lib/i18n'
import { readableError } from '../shared/hooks'

type WorkflowTab = 'print' | 'image' | 'markdown' | 'insert' | 'optimize'
type RangeMode = 'current' | 'all' | 'custom'

const PRINT_MAX_PAGES = 300

/** 把一页 PDF 渲染成 data URL；调用方负责逐页处理，避免整本图同时驻留内存。 */
async function renderPageDataUrl(
  doc: PDFDocumentProxy,
  pageIndex: number,
  scale: number,
  format: 'png' | 'jpg'
): Promise<string> {
  const page = await doc.getPage(pageIndex + 1)
  try {
    const viewport = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.ceil(viewport.width))
    canvas.height = Math.max(1, Math.ceil(viewport.height))
    const context = canvas.getContext('2d', { alpha: false })
    if (context === null) throw new Error(t('pdf.workflow.canvas-failed'))
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: context, viewport }).promise
    const url = canvas.toDataURL(format === 'png' ? 'image/png' : 'image/jpeg', 0.92)
    canvas.width = 0
    canvas.height = 0
    return url
  } finally {
    page.cleanup()
  }
}

/** 用隐藏 iframe 走 Chromium / 系统打印对话框；返回时打印对话框已经打开。 */
function printDataUrls(urls: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe')
    frame.setAttribute('data-testid', 'pdf-print-frame')
    frame.setAttribute('aria-hidden', 'true')
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:900px;height:1200px;border:0;'
    const images = urls.map((url) => `<img src="${url}" alt="" />`).join('')
    const html = `<!doctype html><html><head><meta charset="utf-8" /><style>
      @page { margin: 8mm; }
      html, body { margin: 0; padding: 0; background: #fff; }
      img { display: block; width: 100%; height: auto; page-break-after: always; }
      img:last-child { page-break-after: auto; }
    </style></head><body>${images}</body></html>`
    let settled = false
    const cleanup = (): void => {
      window.setTimeout(() => frame.remove(), 1500)
    }
    frame.onload = () => {
      if (settled) return
      settled = true
      try {
        const target = frame.contentWindow
        if (target === null) throw new Error(t('pdf.workflow.print-window-failed'))
        target.focus()
        target.print()
        target.addEventListener('afterprint', cleanup, { once: true })
        window.setTimeout(cleanup, 120_000)
        resolve()
      } catch (error) {
        frame.remove()
        reject(error)
      }
    }
    frame.srcdoc = html
    document.body.appendChild(frame)
  })
}

export function PdfWorkflowDialog({
  bookId,
  doc,
  current,
  onClose,
  embedded = false
}: {
  bookId: string
  doc: PDFDocumentProxy
  current: number
  onClose(): void
  /** 嵌入 ReaderPanelHost 时去掉全屏遮罩。 */
  embedded?: boolean
}): JSX.Element {
  const pageCount = doc.numPages
  const [tab, setTab] = useState<WorkflowTab>('print')
  const [rangeMode, setRangeMode] = useState<RangeMode>('current')
  const [customRange, setCustomRange] = useState('')
  const [format, setFormat] = useState<'png' | 'jpg'>('png')
  const [scale, setScale] = useState(2)
  const [insertPick, setInsertPick] = useState<PdfInsertPick | null>(null)
  const [insertAfter, setInsertAfter] = useState(Math.min(pageCount, Math.max(1, current + 1)))
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  const currentPage = Math.min(Math.max(0, current), pageCount - 1)
  const parsed = useMemo<PdfPageRangeResult>(() => {
    if (rangeMode === 'current') return { pages: [currentPage], error: null }
    if (rangeMode === 'all') return parsePdfPageRange('all', pageCount)
    return parsePdfPageRange(customRange, pageCount)
  }, [currentPage, customRange, pageCount, rangeMode])

  const rangeInvalid = parsed.error !== null || parsed.pages.length === 0
  const canAct = !busy && !rangeInvalid

  const setTabSafely = (next: WorkflowTab): void => {
    if (busy) return
    setTab(next)
    setError(null)
    setResult(null)
  }

  const printPages = async (): Promise<void> => {
    if (!canAct) return
    if (parsed.pages.length > PRINT_MAX_PAGES) {
      setError(t('pdf.workflow.print.too-many', { max: PRINT_MAX_PAGES }))
      return
    }
    setBusy(true)
    setError(null)
    setResult(null)
    setProgress({ done: 0, total: parsed.pages.length })
    try {
      const urls: string[] = []
      for (let offset = 0; offset < parsed.pages.length; offset += 1) {
        urls.push(await renderPageDataUrl(doc, parsed.pages[offset]!, 1.6, 'jpg'))
        setProgress({ done: offset + 1, total: parsed.pages.length })
      }
      await printDataUrls(urls)
      setResult(t('pdf.workflow.print.done', { count: parsed.pages.length }))
    } catch (cause) {
      setError(readableError(cause, t('pdf.workflow.print.failed')))
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  const exportImages = async (): Promise<void> => {
    if (!canAct) return
    setBusy(true)
    setError(null)
    setResult(null)
    setProgress({ done: 0, total: parsed.pages.length })
    let token: string | null = null
    try {
      const started = await window.reader.pdf.beginImageExport(bookId, format)
      token = started.token
      for (let offset = 0; offset < parsed.pages.length; offset += 1) {
        const pageIndex = parsed.pages[offset]!
        const data = await renderPageDataUrl(doc, pageIndex, scale, format)
        await window.reader.pdf.writeImageExport(token, pageIndex, data)
        setProgress({ done: offset + 1, total: parsed.pages.length })
      }
      const saved: PdfImageExportFinish = await window.reader.pdf.finishImageExport(token)
      token = null
      setResult(
        t('pdf.workflow.image.done', {
          count: saved.pageCount,
          dir: saved.dir
        })
      )
    } catch (cause) {
      if (token !== null) await window.reader.pdf.abortImageExport(token).catch(() => undefined)
      setError(readableError(cause, t('pdf.workflow.image.failed')))
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  const exportMarkdown = async (): Promise<void> => {
    if (!canAct) return
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const saved: PdfTextExportResult = await window.reader.pdf.exportMarkdown(
        bookId,
        parsed.pages
      )
      setResult(
        `${t('pdf.workflow.markdown.done', {
          name: saved.fileName,
          pages: saved.pageCount
        })}${saved.truncated ? ` ${t('pdf.workflow.markdown.truncated')}` : ''}`
      )
    } catch (cause) {
      setError(readableError(cause, t('pdf.workflow.markdown.failed')))
    } finally {
      setBusy(false)
    }
  }

  const chooseInsertFile = async (): Promise<void> => {
    if (busy) return
    setError(null)
    setResult(null)
    try {
      const picked = await window.reader.pdf.pickInsertFile()
      if (picked !== null) {
        setInsertPick(picked)
        setInsertAfter(Math.min(pageCount, Math.max(1, current + 1)))
      }
    } catch (cause) {
      setError(readableError(cause, t('pdf.workflow.insert.pick-failed')))
    }
  }

  const applyInsert = async (): Promise<void> => {
    if (busy || insertPick === null || !Number.isInteger(insertAfter)) return
    if (insertAfter < 1 || insertAfter > pageCount) {
      setError(t('pdf.workflow.insert.range', { count: pageCount }))
      return
    }
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const saved: PdfInsertResult = await window.reader.pdf.insertFile(
        bookId,
        insertAfter - 1,
        insertPick.token
      )
      setResult(
        t('pdf.workflow.insert.done', {
          name: saved.sourceName,
          pages: saved.insertedPages,
          total: saved.pageCount
        })
      )
      setInsertPick(null)
    } catch (cause) {
      setError(readableError(cause, t('pdf.workflow.insert.failed')))
    } finally {
      setBusy(false)
    }
  }

  const optimize = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const saved: PdfOptimizeResult = await window.reader.pdf.optimize(bookId)
      setResult(
        saved.savedBytes >= 0
          ? t('pdf.workflow.optimize.saved', {
              name: saved.fileName,
              before: formatBytes(saved.originalBytes),
              after: formatBytes(saved.sizeBytes),
              percent: saved.savedPercent
            })
          : t('pdf.workflow.optimize.grew', {
              name: saved.fileName,
              before: formatBytes(saved.originalBytes),
              after: formatBytes(saved.sizeBytes)
            })
      )
    } catch (cause) {
      setError(readableError(cause, t('pdf.workflow.optimize.failed')))
    } finally {
      setBusy(false)
    }
  }

  const tabs: Array<{ key: WorkflowTab; label: string }> = [
    { key: 'print', get label() { return t('pdf.workflow.tab.print') } },
    { key: 'image', get label() { return t('pdf.workflow.tab.image') } },
    { key: 'markdown', get label() { return t('pdf.workflow.tab.markdown') } },
    { key: 'insert', get label() { return t('pdf.workflow.tab.insert') } },
    { key: 'optimize', get label() { return t('pdf.workflow.tab.optimize') } }
  ]

  const showRange = tab === 'print' || tab === 'image' || tab === 'markdown'

  return (
    <div
      data-testid="pdf-workflow-dialog"
      data-pdf-overlay="true"
      className={
        embedded
          ? 'flex min-h-0 flex-1 flex-col'
          : 'fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-6 backdrop-blur-sm'
      }
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <div className={embedded ? 'flex min-h-0 flex-1 flex-col overflow-hidden text-white' : 'flex max-h-[min(760px,92vh)] w-full max-w-[760px] flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#1b1b22] text-white shadow-2xl'}>
        <header className="flex shrink-0 items-center gap-3 border-b border-white/10 px-5 py-3">
          <button
            type="button"
            data-testid="pdf-workflow-close"
            onClick={onClose}
            disabled={busy}
            className="flex h-8 items-center gap-1 rounded-full px-2 text-footnote text-white/65 hover:bg-white/10 hover:text-white disabled:opacity-35"
          >
            <ChevronLeftIcon size={13} />
            {t('common.close')}
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-body font-medium">{t('pdf.workflow.title')}</p>
            <p className="text-caption text-white/40">
              {t('pdf.workflow.subtitle', { pages: pageCount })}
            </p>
          </div>
        </header>

        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-white/10 px-4 py-2">
          {tabs.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              data-testid={`pdf-workflow-tab-${item.key}`}
              disabled={busy}
              onClick={() => setTabSafely(item.key)}
              className={
                tab === item.key
                  ? 'shrink-0 rounded-full bg-white/90 px-3 py-1.5 text-caption font-medium text-ink-900'
                  : 'shrink-0 rounded-full px-3 py-1.5 text-caption text-white/60 hover:bg-white/10 hover:text-white disabled:opacity-35'
              }
            >
              {item.label}
            </button>
          ))}
        </div>

        {error !== null ? (
          <p
            data-testid="pdf-workflow-error"
            className="shrink-0 bg-red-500/15 px-5 py-2 text-caption text-red-200"
          >
            {error}
          </p>
        ) : null}
        {result !== null ? (
          <p
            data-testid="pdf-workflow-result"
            className="shrink-0 bg-emerald-500/15 px-5 py-2 text-caption break-all text-emerald-100"
          >
            {result}
          </p>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {showRange ? (
            <section className="mb-4 rounded-xl border border-white/10 bg-white/[0.035] p-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['current', t('pdf.workflow.range.current', { page: currentPage + 1 })],
                    ['all', t('pdf.workflow.range.all')],
                    ['custom', t('pdf.workflow.range.custom')]
                  ] as Array<[RangeMode, string]>
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    data-testid={`pdf-workflow-range-${mode}`}
                    data-active={rangeMode === mode ? 'true' : 'false'}
                    onClick={() => setRangeMode(mode)}
                    disabled={busy}
                    className={
                      rangeMode === mode
                        ? 'rounded-full bg-white/85 px-3 py-1.5 text-caption font-medium text-ink-900'
                        : 'rounded-full border border-white/10 px-3 py-1.5 text-caption text-white/65 hover:bg-white/10 disabled:opacity-35'
                    }
                  >
                    {label}
                  </button>
                ))}
                {rangeMode === 'custom' ? (
                  <input
                    data-testid="pdf-workflow-range-input"
                    value={customRange}
                    disabled={busy}
                    onChange={(event) => setCustomRange(event.target.value)}
                    placeholder={t('pdf.workflow.range.placeholder')}
                    className="h-7 min-w-[150px] flex-1 rounded-full border border-white/10 bg-white/[0.06] px-3 text-caption outline-none placeholder:text-white/30"
                  />
                ) : null}
              </div>
              <p
                data-testid="pdf-workflow-range-count"
                className={rangeInvalid ? 'mt-2 text-caption text-amber-200/80' : 'mt-2 text-caption text-white/40'}
              >
                {parsed.error ?? t('pdf.workflow.range.selected', { count: parsed.pages.length })}
              </p>
            </section>
          ) : null}

          {tab === 'print' ? (
            <section className="space-y-3">
              <p className="text-footnote leading-6 text-white/60">{t('pdf.workflow.print.hint')}</p>
              <button
                type="button"
                data-testid="pdf-workflow-print"
                disabled={!canAct}
                onClick={() => void printPages()}
                className="flex h-9 items-center rounded-full bg-white/90 px-4 text-footnote font-medium text-ink-900 disabled:opacity-40"
              >
                <ImportIcon size={13} className="mr-1.5" />
                {busy ? progressText(progress, t) : t('pdf.workflow.print.action')}
              </button>
            </section>
          ) : null}

          {tab === 'image' ? (
            <section className="space-y-3">
              <p className="text-footnote leading-6 text-white/60">{t('pdf.workflow.image.hint')}</p>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-caption text-white/40">{t('pdf.workflow.image.format')}</span>
                {(['png', 'jpg'] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    data-testid={`pdf-workflow-format-${value}`}
                    data-active={format === value ? 'true' : 'false'}
                    disabled={busy}
                    onClick={() => setFormat(value)}
                    className={
                      format === value
                        ? 'rounded-full bg-white/85 px-3 py-1 text-caption font-medium  text-ink-900'
                        : 'rounded-full border border-white/10 px-3 py-1 text-caption  text-white/60 hover:bg-white/10 disabled:opacity-35'
                    }
                  >
                    {value}
                  </button>
                ))}
                <span className="ml-2 text-caption text-white/40">{t('pdf.workflow.image.scale')}</span>
                {[1, 2, 3].map((value) => (
                  <button
                    key={value}
                    type="button"
                    data-testid={`pdf-workflow-scale-${value}`}
                    data-active={scale === value ? 'true' : 'false'}
                    disabled={busy}
                    onClick={() => setScale(value)}
                    className={
                      scale === value
                        ? 'rounded-full bg-white/85 px-3 py-1 text-caption font-medium text-ink-900'
                        : 'rounded-full border border-white/10 px-3 py-1 text-caption text-white/60 hover:bg-white/10 disabled:opacity-35'
                    }
                  >
                    {value}×
                  </button>
                ))}
              </div>
              <button
                type="button"
                data-testid="pdf-workflow-image-export"
                disabled={!canAct}
                onClick={() => void exportImages()}
                className="flex h-9 items-center rounded-full bg-white/90 px-4 text-footnote font-medium text-ink-900 disabled:opacity-40"
              >
                <ImageIcon size={13} className="mr-1.5" />
                {busy ? progressText(progress, t) : t('pdf.workflow.image.action')}
              </button>
            </section>
          ) : null}

          {tab === 'markdown' ? (
            <section className="space-y-3">
              <p className="text-footnote leading-6 text-white/60">{t('pdf.workflow.markdown.hint')}</p>
              <button
                type="button"
                data-testid="pdf-workflow-markdown-export"
                disabled={!canAct}
                onClick={() => void exportMarkdown()}
                className="flex h-9 items-center rounded-full bg-white/90 px-4 text-footnote font-medium text-ink-900 disabled:opacity-40"
              >
                {busy ? t('pdf.workflow.working') : t('pdf.workflow.markdown.action')}
              </button>
            </section>
          ) : null}

          {tab === 'insert' ? (
            <section className="space-y-3">
              <p className="text-footnote leading-6 text-white/60">{t('pdf.workflow.insert.hint')}</p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="pdf-workflow-insert-pick"
                  disabled={busy}
                  onClick={() => void chooseInsertFile()}
                  className="flex h-9 items-center rounded-full border border-white/15 px-4 text-footnote text-white/80 hover:bg-white/10 disabled:opacity-35"
                >
                  <ImportIcon size={13} className="mr-1.5" />
                  {t('pdf.workflow.insert.pick')}
                </button>
                {insertPick !== null ? (
                  <span
                    data-testid="pdf-workflow-insert-pick-name"
                    className="max-w-full truncate rounded-full bg-white/[0.06] px-3 py-1.5 text-caption text-white/55"
                  >
                    {insertPick.name}
                    {insertPick.kind === 'pdf'
                      ? ` · ${t('pdf.workflow.insert.pdf-pages', { count: insertPick.pageCount ?? 0 })}`
                      : ` · ${t('pdf.workflow.insert.image')}`}
                  </span>
                ) : null}
              </div>
              <label className="flex flex-wrap items-center gap-2 text-caption text-white/55">
                {t('pdf.workflow.insert.after')}
                <input
                  data-testid="pdf-workflow-insert-after"
                  type="number"
                  min={1}
                  max={pageCount}
                  value={insertAfter}
                  disabled={busy}
                  onChange={(event) => setInsertAfter(Number(event.target.value))}
                  className="h-8 w-20 rounded-control border border-white/10 bg-white/[0.06] px-2 text-footnote text-white outline-none disabled:opacity-40"
                />
                <span>/ {pageCount}</span>
              </label>
              <button
                type="button"
                data-testid="pdf-workflow-insert-apply"
                disabled={busy || insertPick === null}
                onClick={() => void applyInsert()}
                className="flex h-9 items-center rounded-full bg-white/90 px-4 text-footnote font-medium text-ink-900 disabled:opacity-40"
              >
                {busy ? t('pdf.workflow.working') : t('pdf.workflow.insert.action')}
              </button>
            </section>
          ) : null}

          {tab === 'optimize' ? (
            <section className="space-y-3">
              <p className="text-footnote leading-6 text-white/60">{t('pdf.workflow.optimize.hint')}</p>
              <p className="rounded-control border border-amber-300/20 bg-amber-300/10 px-3 py-2 text-caption leading-5 text-amber-100/80">
                {t('pdf.workflow.optimize.note')}
              </p>
              <button
                type="button"
                data-testid="pdf-workflow-optimize"
                disabled={busy}
                onClick={() => void optimize()}
                className="flex h-9 items-center rounded-full bg-white/90 px-4 text-footnote font-medium text-ink-900 disabled:opacity-40"
              >
                {busy ? t('pdf.workflow.working') : t('pdf.workflow.optimize.action')}
              </button>
            </section>
          ) : null}
        </div>

        {progress !== null ? (
          <p
            data-testid="pdf-workflow-progress"
            data-done={progress.done}
            data-total={progress.total}
            className="shrink-0 border-t border-white/10 px-5 py-2 text-caption tabular-nums text-white/50"
          >
            {t('pdf.workflow.progress', { done: progress.done, total: progress.total })}
          </p>
        ) : null}
      </div>
    </div>
  )
}

function progressText(
  progress: { done: number; total: number } | null,
  translate: typeof t
): string {
  return progress === null
    ? translate('pdf.workflow.working')
    : translate('pdf.workflow.progress', { done: progress.done, total: progress.total })
}
