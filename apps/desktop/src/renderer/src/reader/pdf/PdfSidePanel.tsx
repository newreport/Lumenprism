/**
 * PDF 侧栏：目录（大纲）/ 缩略图网格 / 页书签。
 *
 * 对标 HomuraReader 的 PDF 导航：目录按层级缩进、缩略图按需渲染、书签按书持久化。
 * 面板浮在正文左侧，不参与正文的滚动与测量，开合不会让页面重新排版。
 */
import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import {
  activeOutlineRow,
  BOOKMARKS_PER_BOOK_MAX,
  flattenOutline,
  pageLabelOf,
  type OutlineNode,
  type PageBookmark
} from '@reader/core'
import { cn } from '@/lib/cn'
import { BookmarkIcon, XIcon } from '@/components/icons'
import { useElementWidth } from '../shared/hooks'
import { PdfThumbnail } from './PdfThumbnail'
import { t } from '@/lib/i18n'

export type PdfPanelTab = 'outline' | 'grid' | 'bookmarks'

export const PDF_PANEL_TABS: ReadonlyArray<{ key: PdfPanelTab; label: string; testId: string }> = [
  { key: 'outline', get label() { return t('reader.panel.toc') }, testId: 'pdf-panel-tab-outline' },
  { key: 'grid', get label() { return t('reader.panel.thumbnails') }, testId: 'pdf-panel-tab-grid' },
  { key: 'bookmarks', get label() { return t('reader.panel.bookmarks') }, testId: 'pdf-panel-tab-bookmarks' }
]

/* ───────────────────────── 缩略图网格 ───────────────────────── */

const THUMB_W = 84
const THUMB_H = 112
const THUMB_GAP = 8
/** 缩略图下方页码行的高度 */
const THUMB_CAPTION = 18

function PdfThumbnailGrid({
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
                  'mt-1 text-[10.5px] tabular-nums leading-none',
                  pageIndex === current ? 'font-semibold text-white' : 'text-white/45'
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
  onToggleBookmark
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
      className="absolute bottom-0 left-0 top-0 z-20 flex w-[300px] flex-col border-r border-white/10 bg-[#141419]/95 backdrop-blur-xl"
    >
      <div
        role="tablist"
        aria-label={t('pdf.nav')}
        className="flex h-11 shrink-0 items-center gap-0.5 border-b border-white/10 px-2"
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
              'flex h-8 flex-1 items-center justify-center gap-1 rounded-full text-[12px] font-medium transition-colors',
              tab === option.key ? 'bg-white/85 text-ink-900' : 'text-white/60 hover:bg-white/10 hover:text-white'
            )}
          >
            {option.label}
            {option.key === 'bookmarks' && bookmarks.length > 0 ? (
              <span
                data-testid="pdf-bookmark-count"
                className="rounded-full bg-white/20 px-1.5 text-[10px] tabular-nums leading-4"
              >
                {bookmarks.length}
              </span>
            ) : null}
          </button>
        ))}
        <button
          type="button"
          aria-label={t('reader.panel.collapse')}
          title={t('reader.panel.collapse-hint')}
          data-testid="pdf-panel-close"
          onClick={onClose}
          className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/55 transition-colors hover:bg-white/10 hover:text-white"
        >
          <XIcon size={13} />
        </button>
      </div>

      {tab === 'outline' ? (
        outlineLoading ? (
          <p className="px-4 py-6 text-[12px] text-white/45">{t('pdf.toc-parsing')}</p>
        ) : rows.length === 0 ? (
          <p data-testid="pdf-outline-empty" className="px-4 py-6 text-[12px] leading-relaxed text-white/45">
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
                      'block w-full truncate py-1.5 pr-3 text-left text-[12px] leading-snug transition-colors',
                      !selectable && 'cursor-default text-white/30',
                      selectable && active && 'bg-white/15 font-medium text-white',
                      selectable && !active && 'text-white/70 hover:bg-white/10 hover:text-white'
                    )}
                  >
                    {row.title.length > 0 ? row.title : t('pdf.untitled')}
                    {row.pageIndex !== null ? (
                      <span className="ml-2 text-[10.5px] tabular-nums text-white/35">
                        {pageLabelOf(labels, row.pageIndex)}
                      </span>
                    ) : null}
                  </button>
                </li>
              )
            })}
          </ul>
        )
      ) : null}

      {tab === 'grid' ? <PdfThumbnailGrid doc={doc} labels={labels} current={current} goTo={goTo} /> : null}

      {tab === 'bookmarks' ? (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="pdf-bookmark-panel">
          <div className="shrink-0 border-b border-white/10 p-3">
            <button
              type="button"
              data-testid="pdf-bookmark-current"
              aria-pressed={currentBookmarked}
              onClick={() => onToggleBookmark(current)}
              className={cn(
                'flex h-9 w-full items-center justify-center gap-1.5 rounded-full border text-[12px] font-medium transition-colors',
                currentBookmarked
                  ? 'border-white/30 bg-white/15 text-white'
                  : 'border-white/15 bg-white/10 text-white/85 hover:bg-white/20'
              )}
            >
              <BookmarkIcon size={12} filled={currentBookmarked} />
              {currentBookmarked ? t('pdf.bookmark.remove', { currentLabel: currentLabel }) : t('pdf.bookmark.add', { currentLabel: currentLabel })}
            </button>
            <p className="mt-2 text-[10.5px] text-white/35">{t('pdf.bookmark.shortcut')}</p>
          </div>
          {!bookmarksLoaded ? (
            <p className="px-4 py-6 text-[12px] text-white/45">{t('pdf.reading')}</p>
          ) : bookmarks.length === 0 ? (
            <p data-testid="pdf-bookmark-empty" className="px-4 py-6 text-[12px] leading-relaxed text-white/45">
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
                        'block w-full py-1.5 pl-4 pr-9 text-left text-[12px] transition-colors',
                        active ? 'bg-white/15 font-medium text-white' : 'text-white/75 hover:bg-white/10 hover:text-white'
                      )}
                    >
                      <span className="tabular-nums text-white/40">{t('pdf.bookmark.page', { pageIndex: pageLabelOf(labels, mark.pageIndex) })}</span>
                      {mark.title.length > 0 ? <span className="ml-2">{mark.title}</span> : null}
                    </button>
                    <button
                      type="button"
                      aria-label={t('pdf.bookmark.remove-index', { pageIndex: pageLabelOf(labels, mark.pageIndex) })}
                      data-testid="pdf-bookmark-remove"
                      onClick={() => onToggleBookmark(mark.pageIndex)}
                      className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-white/40 opacity-0 transition-opacity hover:bg-white/15 hover:text-white group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <XIcon size={11} />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          <p className="shrink-0 border-t border-white/10 px-4 py-2 text-[10px] tabular-nums text-white/30">
            {bookmarks.length} / {BOOKMARKS_PER_BOOK_MAX}
          </p>
        </div>
      ) : null}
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
