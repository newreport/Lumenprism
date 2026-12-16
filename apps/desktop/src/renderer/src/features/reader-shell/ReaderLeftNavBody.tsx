import { useMemo } from 'react'
import { cn } from '@/lib/cn'
import { IconButton, SearchField } from '@/ui'
import { t } from '@/lib/i18n'
import { comicPageUrl } from '../../../../shared/ipc'
import type { Annotation, PageBookmark } from '@reader/core'
import type { ReaderHandle } from '@/reader/shared/types'
import { ComicThumbGrid } from './ComicThumbGrid'
import type { ReaderNavTab } from './readerShellConstants'
import { buildComicVolumes, buildNavHits } from './readerShellHelpers'

interface ReaderLeftNavBodyProps {
  pageCount: number
  pageIndex: number
  leftTab: ReaderNavTab
  leftQuery: string
  setLeftQuery: (value: string) => void
  pageNotes: Annotation[]
  pageBookmarks: { list: PageBookmark[] }
  readerRef: React.RefObject<ReaderHandle | null>
  toggleBookmarkAt: (pageIndex: number) => void
  setLeftTab: (tab: ReaderNavTab) => void
  bookId: string
  fileRevision: string
}

/**
 * 漫画左面板内容：目录（按 100 页一卷分组）/ 缩略图 / 书签 / 批注 / 搜索。
 * 从 ReaderShell.tsx 机械抽取；所有回调仍由主组件提供。
 */
export function ReaderLeftNavBody({
  pageCount,
  pageIndex,
  leftTab,
  leftQuery,
  setLeftQuery,
  pageNotes,
  pageBookmarks,
  readerRef,
  toggleBookmarkAt,
  setLeftTab,
  bookId,
  fileRevision
}: ReaderLeftNavBodyProps): JSX.Element {
  const comicVolumes = useMemo(() => buildComicVolumes(pageCount), [pageCount])
  const navHits = useMemo(
    () => buildNavHits(leftQuery, pageNotes, pageBookmarks.list),
    [leftQuery, pageNotes, pageBookmarks.list]
  )

  return (

    leftTab === 'toc' ? (
      <div data-testid="reader-nav-toc" className="space-y-1">
        {comicVolumes.length === 0 ? (
          <p className="px-2 py-6 text-callout text-ink-400">{t('reader.panel.empty')}</p>
        ) : (
          comicVolumes.map((group) => {
            const active = pageIndex >= group.start && pageIndex <= group.end
            return (
              <details key={group.start} open={active || group.start === 0} className="rounded-sub">
                <summary
                  className={cn(
                    'flex cursor-pointer list-none items-center justify-between rounded-sub border-2 px-2 py-1.5 text-caption font-semibold',
                    active ? 'border-ink-900 bg-accent text-accent-contrast' : 'border-transparent bg-cream text-ink-700'
                  )}
                >
                  <span>{t('reader.panel.volume-range', { FROM: group.start + 1, TO: group.end + 1 })}</span>
                  <span className="tabular-nums">{group.end - group.start + 1}</span>
                </summary>
                <ul className="mt-1 space-y-0.5 pl-2">
                  {Array.from({ length: Math.min(20, group.end - group.start + 1) }).map((_, offset) => {
                    const index = group.start + offset
                    return (
                      <li key={index}>
                        <button
                          type="button"
                          onClick={() => readerRef.current?.goTo(index)}
                          data-page={index}
                          className={cn(
                            'flex w-full items-center justify-between rounded-sub px-2 py-1 text-left text-caption',
                            index === pageIndex ? 'bg-accent/15 font-semibold text-ink-900' : 'text-ink-700 hover:bg-cream'
                          )}
                        >
                          <span>{t('reader.panel.page-number', { PAGE: index + 1 })}</span>
                          <span className="tabular-nums text-ink-400">{index + 1}</span>
                        </button>
                      </li>
                    )
                  })}
                  {group.end - group.start + 1 > 20 ? (
                    <li>
                      <button
                        type="button"
                        onClick={() => setLeftTab('thumbs')}
                        className="w-full rounded-sub px-2 py-1 text-left text-caption font-semibold text-ink-500 hover:bg-cream"
                      >
                        {t('reader.panel.view-all-thumbs')}
                      </button>
                    </li>
                  ) : null}
                </ul>
              </details>
            )
          })
        )}
      </div>
    ) : leftTab === 'thumbs' ? (
      <ComicThumbGrid
        pageCount={pageCount}
        current={pageIndex}
        pageUrl={(index) => comicPageUrl(bookId, index, fileRevision)}
        goTo={(index) => readerRef.current?.goTo(index)}
      />
    ) : leftTab === 'bookmarks' ? (
      <div data-testid="reader-nav-bookmarks">
        {pageBookmarks.list.length === 0 ? (
          <p className="px-2 py-6 text-callout text-ink-400">{t('reader.panel.no-bookmarks')}</p>
        ) : (
          <ul className="space-y-1">
            {pageBookmarks.list.map((mark) => (
              <li key={mark.pageIndex} className="group flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => readerRef.current?.goTo(mark.pageIndex)}
                  className={cn(
                    'flex min-w-0 flex-1 flex-col rounded-sub border-2 px-2 py-1.5 text-left',
                    mark.pageIndex === pageIndex ? 'border-ink-900 bg-cream' : 'border-transparent hover:border-ink-900'
                  )}
                >
                  <span className="text-caption font-semibold tabular-nums">
                    {t('pdf.bookmark.page', { pageIndex: mark.pageIndex + 1 })}
                  </span>
                  {mark.title.trim().length > 0 ? (
                    <span className="truncate text-caption text-ink-400">{mark.title}</span>
                  ) : null}
                </button>
                <IconButton
                  icon="close"
                  label={t('pdf.bookmark.remove-index', { pageIndex: mark.pageIndex + 1 })}
                  size="sm"
                  variant="quiet"
                  onClick={() => toggleBookmarkAt(mark.pageIndex)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    ) : leftTab === 'notes' ? (
      <div data-testid="reader-nav-notes">
        {pageNotes.length === 0 ? (
          <p className="px-2 py-6 text-callout text-ink-400">{t('reader.panel.no-notes')}</p>
        ) : (
          <ul className="space-y-1">
            {pageNotes
              .filter((note): note is typeof note & { pageIndex: number } => note.pageIndex !== null)
              .map((note) => (
              <li key={note.id}>
                <button
                  type="button"
                  onClick={() => readerRef.current?.goTo(note.pageIndex)}
                  className={cn(
                    'w-full rounded-sub border-2 px-2 py-1.5 text-left',
                    note.pageIndex === pageIndex ? 'border-ink-900 bg-cream' : 'border-transparent hover:border-ink-900'
                  )}
                >
                  <span className="text-caption font-semibold tabular-nums">
                    {t('pdf.bookmark.page', { pageIndex: note.pageIndex + 1 })}
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-footnote leading-5 text-ink-700">
                    {note.note ?? note.quote}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    ) : (
      <div data-testid="reader-nav-search" className="flex min-h-full flex-col">
        <SearchField
          value={leftQuery}
          onChange={setLeftQuery}
          label={t('reader.panel.search')}
          clearLabel={t('common.clear')}
          placeholder={t('reader.panel.search-placeholder')}
          onSubmit={() => {
            if (navHits[0] !== undefined) readerRef.current?.goTo(navHits[0].pageIndex)
          }}
        />
        <p className="mt-2 px-1 text-caption tabular-nums text-ink-400" data-testid="reader-nav-hit-count">
          {t('reader.panel.search-hits', { COUNT: navHits.length })}
        </p>
        <ul className="mt-1 space-y-1">
          {navHits.map((hit) => (
            <li key={`${hit.pageIndex}-${hit.snippet}`}>
              <button
                type="button"
                onClick={() => readerRef.current?.goTo(hit.pageIndex)}
                className="w-full rounded-sub px-2 py-1.5 text-left hover:bg-cream"
              >
                <span className="text-caption font-semibold tabular-nums">
                  {t('pdf.bookmark.page', { pageIndex: hit.pageIndex + 1 })}
                </span>
                <span className="mt-0.5 line-clamp-2 block text-footnote leading-5 text-ink-700">{hit.snippet}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    )
  )
}

