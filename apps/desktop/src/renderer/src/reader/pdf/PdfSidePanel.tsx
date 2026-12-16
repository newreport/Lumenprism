/**
 * PDF 侧栏：目录（大纲）/ 缩略图网格 / 页书签。
 *
 * 对标 HomuraReader 的 PDF 导航：目录按层级缩进、缩略图按需渲染、书签按书持久化。
 * 面板浮在正文左侧，不参与正文的滚动与测量，开合不会让页面重新排版。
 */
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import {
  activeOutlineRow,
  BOOKMARKS_PER_BOOK_MAX,
  flattenOutline,
  pageLabelOf,
  type OutlineNode,
  type PageBookmark,
  type Annotation
} from '@reader/core'
import { cn } from '@/lib/cn'
import { Button, Icon, IconButton, SearchField } from '@/ui'
import { useElementWidth } from '../shared/hooks'
import { PdfThumbnail } from './PdfThumbnail'
import { t } from '@/lib/i18n'

export type PdfPanelTab = 'outline' | 'grid' | 'bookmarks' | 'notes' | 'search'

export const PDF_PANEL_TABS: ReadonlyArray<{ key: PdfPanelTab; label: string; testId: string }> = [
  { key: 'outline', get label() { return t('reader.panel.toc') }, testId: 'pdf-panel-tab-outline' },
  { key: 'grid', get label() { return t('reader.panel.thumbnails') }, testId: 'pdf-panel-tab-grid' },
  { key: 'bookmarks', get label() { return t('reader.panel.bookmarks') }, testId: 'pdf-panel-tab-bookmarks' },
  { key: 'notes', get label() { return t('pdf.notes.tab') }, testId: 'pdf-panel-tab-notes' },
  { key: 'search', get label() { return t('pdf.search.tab') }, testId: 'pdf-panel-tab-search' }
]

/* ───────────────────────── 缩略图网格 ───────────────────────── */

const THUMB_W = 84
const THUMB_H = 112
const THUMB_GAP = 8
/** 缩略图下方页码行的高度 */
const THUMB_CAPTION = 18

export function PdfThumbnailGrid({
  doc,
  labels,
  current,
  goTo
}: {
  doc: PDFDocumentProxy
  labels: string[] | null
  current: number
  goTo(index: number): void
}): JSX.Element {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const width = useElementWidth(scrollRef)
  const columns = Math.max(2, Math.floor((Math.max(width, THUMB_W) + THUMB_GAP) / (THUMB_W + THUMB_GAP)))
  const pageCount = doc.numPages
  const rowSize = THUMB_H + THUMB_CAPTION + THUMB_GAP

  /*
   * 多列网格：`count` 是页数、`lanes` 是列数 —— 虚拟化内核按行铺，把第 i 项放进
   * `i / columns` 那一行的 `item.lane` 列，`item.start` 是这一行的纵坐标。
   * 缩略图格子尺寸固定（页面在格子里等比缩放居中），所以行高是常量，不需要逐项测量。
   */
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: pageCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowSize,
    overscan: 4,
    lanes: columns
  })

  // 打开面板时把「当前页」那一行滚进视野，而不是永远从第 1 页开始翻
  const jumped = useRef(false)
  useEffect(() => {
    if (jumped.current || width <= 0 || pageCount <= 0) return
    jumped.current = true
    virtualizer.scrollToIndex(current, { align: 'center' })
  }, [width, pageCount, virtualizer, current, columns])

  return (
    <div
      ref={scrollRef}
      data-testid="pdf-thumb-grid"
      data-columns={columns}
      className="lp-hide-scrollbar h-full overflow-y-auto overscroll-contain px-3 pb-3"
    >
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((item) => {
          const pageIndex = item.index
          if (pageIndex >= pageCount) return null
          return (
            <div
              key={item.key}
              data-index={item.index}
              className="absolute left-0 top-0 flex flex-col items-center"
              style={{
                width: THUMB_W,
                height: rowSize,
                transform: `translateY(${item.start}px) translateX(${item.lane * (THUMB_W + THUMB_GAP)}px)`
              }}
            >
              <PdfThumbnail
                doc={doc}
                index={pageIndex}
                maxWidth={THUMB_W}
                maxHeight={THUMB_H}
                current={pageIndex === current}
                onClick={() => goTo(pageIndex)}
              />
              <span
                className={cn(
                  'mt-1 text-caption tabular-nums leading-none',
                  pageIndex === current ? 'font-semibold text-ink-900' : 'text-ink-400'
                )}
              >
                {pageLabelOf(labels, pageIndex)}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ───────────────────────── 页批注 ───────────────────────── */

export function PdfNotesPanel({
  annotations,
  current,
  labels,
  goTo,
  onCreate,
  onDelete
}: {
  annotations: Annotation[]
  current: number
  labels: string[] | null
  goTo(index: number): void
  onCreate(note: string): Promise<void> | void
  onDelete(id: string): void
}): JSX.Element {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const currentNotes = annotations.filter((item) => item.pageIndex === current)

  const save = async (): Promise<void> => {
    const note = draft.trim()
    if (note.length === 0 || busy) return
    setBusy(true)
    setError(null)
    try {
      await onCreate(note)
      setDraft('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="pdf-notes-panel">
      <div className="shrink-0 border-b border-dash p-3">
        <p className="text-caption text-ink-400">
          {t('pdf.notes.current', { page: pageLabelOf(labels, current) })}
        </p>
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          rows={3}
          data-testid="pdf-note-input"
          placeholder={t('pdf.notes.placeholder')}
          className="mt-2 w-full resize-none rounded-sub border border-dash bg-cream p-2 text-footnote leading-5 text-ink-900 outline-none placeholder:text-ink-300"
        />
        <div className="mt-1.5 flex items-center justify-between">
          <span className="text-caption text-ink-300">{t('pdf.notes.hint')}</span>
          <button
            type="button"
            disabled={busy || draft.trim().length === 0}
            onClick={() => void save()}
            data-testid="pdf-note-save"
            className="rounded-pill bg-accent text-accent-contrast px-2.5 py-1 text-caption font-medium text-ink-900 disabled:opacity-40"
          >
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </div>
        {error !== null ? <p className="mt-1.5 text-caption text-c1">{error}</p> : null}
      </div>
      <div className="lp-hide-scrollbar min-h-0 flex-1 overflow-y-auto py-1">
        {currentNotes.length === 0 ? (
          <p className="px-4 py-5 text-footnote leading-5 text-ink-400">{t('pdf.notes.empty-page')}</p>
        ) : null}
        {annotations.map((item) => (
          <article
            key={item.id}
            data-testid="pdf-note-item"
            data-annotation-id={item.id}
            className={cn(
              'group border-b border-dash px-3 py-2',
              item.pageIndex === current && 'bg-cream'
            )}
          >
            <button
              type="button"
              onClick={() => {
                if (item.pageIndex !== null) goTo(item.pageIndex)
              }}
              className="flex w-full items-baseline gap-2 text-left"
            >
              <span className="shrink-0 text-caption tabular-nums text-ink-400">
                {item.pageIndex === null
                  ? ''
                  : t('pdf.bookmark.page', { pageIndex: pageLabelOf(labels, item.pageIndex) })}
              </span>
              <span className="line-clamp-3 text-footnote leading-5 text-ink-700">{item.note}</span>
            </button>
            <button
              type="button"
              aria-label={t('annotations.delete')}
              data-testid="pdf-note-delete"
              onClick={() => onDelete(item.id)}
              className="lp-hover-reveal mt-1 rounded-pill px-2 py-0.5 text-caption text-c1 opacity-0 transition-opacity hover:bg-c1/15 hover:text-c1 group-hover:opacity-100 focus-visible:opacity-100"
            >
              {t('common.delete')}
            </button>
          </article>
        ))}
      </div>
    </div>
  )
}

/* ───────────────────────── 全文搜索 ───────────────────────── */

interface PdfSearchHit {
  pageIndex: number
  offset: number
  snippet: string
}

const PDF_SEARCH_MAX_HITS = 300
const PDF_SEARCH_SNIPPET_RADIUS = 42

export function PdfSearchPanel({
  doc,
  labels,
  goTo
}: {
  doc: PDFDocumentProxy
  labels: string[] | null
  goTo(index: number): void
}): JSX.Element {
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<PdfSearchHit[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [scanned, setScanned] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const runRef = useRef(0)

  const run = async (): Promise<void> => {
    const needle = query.trim()
    if (needle.length === 0 || busy) return
    const runId = ++runRef.current
    setBusy(true)
    setError(null)
    setHits([])
    setScanned(0)
    const found: PdfSearchHit[] = []
    const lowered = needle.toLowerCase()
    try {
      for (let pageIndex = 0; pageIndex < doc.numPages; pageIndex += 1) {
        if (runRef.current !== runId) return
        const page = await doc.getPage(pageIndex + 1)
        const content = await page.getTextContent()
        const text = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
        const haystack = text.toLowerCase()
        let from = 0
        while (found.length < PDF_SEARCH_MAX_HITS) {
          const index = haystack.indexOf(lowered, from)
          if (index < 0) break
          const start = Math.max(0, index - PDF_SEARCH_SNIPPET_RADIUS)
          const end = Math.min(text.length, index + needle.length + PDF_SEARCH_SNIPPET_RADIUS)
          found.push({
            pageIndex,
            offset: index,
            snippet: `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
          })
          from = index + Math.max(1, needle.length)
        }
        setScanned(pageIndex + 1)
        if (found.length >= PDF_SEARCH_MAX_HITS) break
        // 每 4 页让出一次主线程，扫描 1000 页时窗口不会假死。
        if (pageIndex % 4 === 3) await new Promise((resolve) => setTimeout(resolve, 0))
      }
      if (runRef.current === runId) setHits(found)
    } catch (cause) {
      if (runRef.current === runId) {
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    } finally {
      if (runRef.current === runId) setBusy(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="pdf-search-panel">
      <div className="shrink-0 border-b border-dash p-3">
        <SearchField
          value={query}
          onChange={setQuery}
          label={t('pdf.search.tab')}
          clearLabel={t('common.clear')}
          placeholder={t('pdf.search-placeholder')}
          onSubmit={() => void run()}
          data-testid="pdf-search-input"
          autoFocus
        />
        <Button
          variant="primary"
          size="sm"
          className="mt-2 w-full"
          disabled={busy || query.trim().length === 0}
          onClick={() => void run()}
          data-testid="pdf-search-run"
        >
          {busy ? t('pdf.searching') : t('pdf.search.action')}
        </Button>
        {busy ? (
          <p className="mt-2 text-caption tabular-nums text-ink-400">
            {t('pdf.search-progress', { scanned, total: doc.numPages })}
          </p>
        ) : hits !== null ? (
          <p className="mt-2 text-caption tabular-nums text-ink-400">
            {t('pdf.search-summary', { count: hits.length })}
            {hits.length >= PDF_SEARCH_MAX_HITS ? ` · ${t('pdf.search-truncated')}` : ''}
          </p>
        ) : null}
        {error !== null ? <p className="mt-2 text-caption text-c1">{error}</p> : null}
      </div>
      <div className="lp-hide-scrollbar min-h-0 flex-1 overflow-y-auto py-1">
        {hits !== null && hits.length === 0 && !busy ? (
          <p className="px-4 py-6 text-callout text-ink-400">{t('pdf.search-empty')}</p>
        ) : null}
        {(hits ?? []).map((hit, index) => (
          <button
            key={`${hit.pageIndex}:${hit.offset}:${index}`}
            type="button"
            data-testid="pdf-search-hit"
            data-page-index={hit.pageIndex}
            onClick={() => goTo(hit.pageIndex)}
            className="block w-full px-3 py-2 text-left transition-colors hover:bg-cream"
          >
            <span className="text-caption tabular-nums text-ink-400">
              {t('pdf.bookmark.page', { pageIndex: pageLabelOf(labels, hit.pageIndex) })}
            </span>
            <span className="mt-0.5 line-clamp-2 block text-footnote leading-5 text-ink-700">
              {hit.snippet}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

export function PdfOutlineContent({
  outline,
  outlineLoading,
  labels,
  current,
  goTo
}: {
  outline: OutlineNode[]
  outlineLoading: boolean
  labels: string[] | null
  current: number
  goTo(index: number): void
}): JSX.Element {
  const rows = flattenOutline(outline)
  const activeRow = activeOutlineRow(rows, current)
  return (
        outlineLoading ? (
          <p className="px-4 py-6 text-callout text-ink-400">{t('pdf.toc-parsing')}</p>
        ) : rows.length === 0 ? (
          <p data-testid="pdf-outline-empty" className="px-4 py-6 text-callout leading-relaxed text-ink-400">
            {t('pdf.no-toc')}</p>
        ) : (
          <ul
            role="tree"
            aria-label={t('pdf.toc-title')}
            data-testid="pdf-outline-list"
            className="lp-hide-scrollbar flex-1 overflow-y-auto py-2 [contain:strict]"
          >
            {rows.map((row) => {
              const selectable = row.pageIndex !== null
              const active = row.id === activeRow
              return (
                <li
                  key={row.id}
                  role="treeitem"
                  aria-level={row.depth + 1}
                  aria-current={active ? 'page' : undefined}
                  data-testid="pdf-outline-item"
                  data-page={row.pageIndex ?? ''}
                  data-depth={row.depth}
                  data-active={active ? 'true' : 'false'}
                >
                  <button
                    type="button"
                    disabled={!selectable}
                    title={row.title}
                    onClick={() => {
                      if (row.pageIndex !== null) goTo(row.pageIndex)
                    }}
                    style={{ paddingLeft: 12 + row.depth * 14 }}
                    className={cn(
                      'block w-full truncate py-1.5 pr-3 text-left text-callout leading-snug transition-colors',
                      !selectable && 'cursor-default text-ink-300',
                      selectable && active && 'bg-cream font-medium text-ink-900',
                      selectable && !active && 'text-ink-700 hover:bg-cream hover:text-ink-900'
                    )}
                  >
                    {row.title.length > 0 ? row.title : t('pdf.untitled')}
                    {row.pageIndex !== null ? (
                      <span className="ml-2 text-caption tabular-nums text-ink-400">
                        {pageLabelOf(labels, row.pageIndex)}
                      </span>
                    ) : null}
                  </button>
                </li>
              )
            })}
          </ul>
        )
  )
}

export function PdfBookmarksContent({
  labels,
  current,
  goTo,
  bookmarks,
  bookmarksLoaded,
  onToggleBookmark
}: {
  labels: string[] | null
  current: number
  goTo(index: number): void
  bookmarks: PageBookmark[]
  bookmarksLoaded: boolean
  onToggleBookmark(pageIndex: number): void
}): JSX.Element {
  const currentBookmarked = bookmarks.some((item) => item.pageIndex === current)
  const currentLabel = pageLabelOf(labels, current)
  return (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="pdf-bookmark-panel">
          <div className="shrink-0 border-b border-dash p-3">
            <button
              type="button"
              data-testid="pdf-bookmark-current"
              aria-pressed={currentBookmarked}
              onClick={() => onToggleBookmark(current)}
              className={cn(
                'flex h-9 w-full items-center justify-center gap-1.5 rounded-pill border text-callout font-medium transition-colors',
                currentBookmarked
                  ? 'border-ink-900 bg-cream text-ink-900'
                  : 'border-ink-900 bg-cream text-ink-700 hover:bg-ink-900/10'
              )}
            >
              <Icon name="bookmark" size={16} filled={currentBookmarked} />
              {currentBookmarked ? t('pdf.bookmark.remove', { currentLabel: currentLabel }) : t('pdf.bookmark.add', { currentLabel: currentLabel })}
              {bookmarks.length > 0 ? (
                <span
                  data-testid="pdf-bookmark-badge"
                  className="rounded-pill bg-ink-900/10 px-1.5 text-caption tabular-nums leading-4"
                >
                  {bookmarks.length}
                </span>
              ) : null}
            </button>
            <p className="mt-2 text-caption text-ink-400">{t('pdf.bookmark.shortcut')}</p>
          </div>
          {!bookmarksLoaded ? (
            <p className="px-4 py-6 text-callout text-ink-400">{t('pdf.reading')}</p>
          ) : bookmarks.length === 0 ? (
            <p data-testid="pdf-bookmark-empty" className="px-4 py-6 text-callout leading-relaxed text-ink-400">
              {t('pdf.no-bookmarks')}</p>
          ) : (
            <ul aria-label={t('reader.panel.bookmarks')} data-testid="pdf-bookmark-list" className="lp-hide-scrollbar flex-1 overflow-y-auto py-2">
              {bookmarks.map((mark) => {
                const active = mark.pageIndex === current
                return (
                  <li key={mark.pageIndex} className="group relative">
                    <button
                      type="button"
                      data-testid="pdf-bookmark-item"
                      data-page={mark.pageIndex}
                      data-active={active ? 'true' : 'false'}
                      onClick={() => goTo(mark.pageIndex)}
                      className={cn(
                        'block w-full py-1.5 pl-4 pr-9 text-left text-callout transition-colors',
                        active ? 'bg-cream font-medium text-ink-900' : 'text-ink-700 hover:bg-cream hover:text-ink-900'
                      )}
                    >
                      <span className="tabular-nums text-ink-400">{t('pdf.bookmark.page', { pageIndex: pageLabelOf(labels, mark.pageIndex) })}</span>
                      {mark.title.length > 0 ? <span className="ml-2">{mark.title}</span> : null}
                    </button>
                    <button
                      type="button"
                      aria-label={t('pdf.bookmark.remove-index', { pageIndex: pageLabelOf(labels, mark.pageIndex) })}
                      data-testid="pdf-bookmark-remove"
                      onClick={() => onToggleBookmark(mark.pageIndex)}
                      className="lp-hover-reveal absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-pill text-ink-400 opacity-0 transition-opacity hover:bg-cream hover:text-ink-900 group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          <p className="shrink-0 border-t border-dash px-4 py-2 text-caption tabular-nums text-ink-300">
            {bookmarks.length} / {BOOKMARKS_PER_BOOK_MAX}
          </p>
        </div>
  )
}

/* ───────────────────────── 面板本体 ───────────────────────── */

export function PdfSidePanel({
  tab,
  onTabChange,
  onClose,
  doc,
  outline,
  outlineLoading,
  labels,
  current,
  goTo,
  bookmarks,
  bookmarksLoaded,
  onToggleBookmark,
  annotations,
  onCreatePageNote,
  onDeleteAnnotation
}: {
  tab: PdfPanelTab
  onTabChange(tab: PdfPanelTab): void
  onClose(): void
  doc: PDFDocumentProxy
  outline: OutlineNode[]
  outlineLoading: boolean
  labels: string[] | null
  current: number
  goTo(index: number): void
  bookmarks: PageBookmark[]
  bookmarksLoaded: boolean
  onToggleBookmark(pageIndex: number): void
  annotations: Annotation[]
  onCreatePageNote(note: string): Promise<void>
  onDeleteAnnotation(id: string): void
}): JSX.Element {
  const rows = flattenOutline(outline)
  const activeRow = activeOutlineRow(rows, current)
  const currentBookmarked = bookmarks.some((item) => item.pageIndex === current)
  const currentLabel = pageLabelOf(labels, current)

  return (
    <motion.aside
      initial={{ x: -32, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: -32, opacity: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      data-testid="pdf-panel"
      data-tab={tab}
      data-pdf-overlay="true"
      className="absolute bottom-0 left-0 top-0 z-20 flex w-[320px] flex-col border-r-2 border-ink-900 bg-surface text-ink-900"
    >
      <div
        role="tablist"
        aria-label={t('pdf.nav')}
        className="flex h-11 shrink-0 items-center gap-1 border-b-2 border-ink-900 px-2"
      >
        {PDF_PANEL_TABS.map((option) => (
          <button
            key={option.key}
            type="button"
            role="tab"
            aria-selected={tab === option.key}
            data-testid={option.testId}
            onClick={() => onTabChange(option.key)}
            className={cn(
              'flex h-8 flex-1 items-center justify-center gap-1 rounded-pill border-2 font-semibold transition-colors',
              tab === option.key
                ? 'border-ink-900 bg-accent text-accent-contrast'
                : 'border-transparent text-ink-700 hover:bg-cream hover:text-ink-900'
            )}
          >
            {option.label}
            {option.key === 'bookmarks' && bookmarks.length > 0 ? (
              <span
                data-testid="pdf-bookmark-count"
                className="rounded-pill bg-ink-900/10 px-1.5 text-caption tabular-nums leading-4"
              >
                {bookmarks.length}
              </span>
            ) : null}
          </button>
        ))}
        <IconButton
          icon="close"
          label={t('reader.panel.collapse')}
          title={t('reader.panel.collapse-hint')}
          size="sm"
          className="ml-1"
          data-testid="pdf-panel-close"
          onClick={onClose}
        />
      </div>

      {tab === 'outline' ? (
        <PdfOutlineContent outline={outline} outlineLoading={outlineLoading} labels={labels} current={current} goTo={goTo} />
      ) : null}

      {tab === 'grid' ? <PdfThumbnailGrid doc={doc} labels={labels} current={current} goTo={goTo} /> : null}

      {tab === 'notes' ? (
        <PdfNotesPanel
          annotations={annotations}
          current={current}
          labels={labels}
          goTo={goTo}
          onCreate={onCreatePageNote}
          onDelete={onDeleteAnnotation}
        />
      ) : null}

      {tab === 'search' ? <PdfSearchPanel doc={doc} labels={labels} goTo={goTo} /> : null}

      {tab === 'bookmarks' ? (
        <PdfBookmarksContent labels={labels} current={current} goTo={goTo} bookmarks={bookmarks} bookmarksLoaded={bookmarksLoaded} onToggleBookmark={onToggleBookmark} />
      ) : null}

      <p
        data-testid="pdf-panel-footer"
        className="shrink-0 border-t-2 border-ink-900/15 px-3 py-2 text-caption font-semibold tabular-nums text-ink-500"
      >
        {t('reader.panel.progress', {
          PERCENT: doc.numPages > 1 ? Math.round((current / (doc.numPages - 1)) * 100) : 0,
          READ: current + 1,
          TOTAL: doc.numPages
        })}
      </p>
    </motion.aside>
  )
}

export function PdfSidePanelHost(props: Parameters<typeof PdfSidePanel>[0] & { open: boolean }): JSX.Element {
  return (
    <AnimatePresence>
      {props.open ? <PdfSidePanel key="pdf-panel" {...props} /> : null}
    </AnimatePresence>
  )
}
