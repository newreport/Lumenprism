import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { GlobalSearchProgress, GlobalSearchResult } from '../../../shared/ipc'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { SearchIcon, XIcon } from './icons'

/**
 * B9 全库全文检索。
 *
 * 与书架顶部搜索的分工：
 *  - 书架搜索只按标题/作者/系列筛当前架上的书，输入即反馈，不发 IPC；
 *  - 这里搜正文（小说章节 + PDF 文本），要建可重建缓存，所以显式打开、显式提交。
 * 第一次搜大库可能只扫一部分（时间预算），提示里必须说清楚，不能让用户
 * 把「没扫完」误认为「库里没有」。
 */
export function GlobalSearchDialog({
  onClose,
  onOpenBook
}: {
  onClose(): void
  onOpenBook(bookId: string): void
}): JSX.Element {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<GlobalSearchResult | null>(null)
  const [progress, setProgress] = useState<GlobalSearchProgress | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestRef = useRef<string | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    inputRef.current?.focus()
    const unsubscribe = window.reader.library.onSearchAllProgress((next) => {
      if (next.requestId === requestRef.current) setProgress(next)
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (requestRef.current !== null) {
        void window.reader.library.cancelSearchAll(requestRef.current)
      }
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose])

  const run = async (): Promise<void> => {
    const needle = query.trim()
    if (needle.length < 2 || searching) return
    const requestId = `global-search-${Date.now()}`
    requestRef.current = requestId
    setSearching(true)
    setError(null)
    setResult(null)
    setProgress(null)
    try {
      const next = await window.reader.library.searchAll(needle, requestId, 300, 30_000)
      setResult(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (requestRef.current === requestId) requestRef.current = null
      setSearching(false)
    }
  }

  const cancel = (): void => {
    const requestId = requestRef.current
    if (requestId === null) return
    void window.reader.library.cancelSearchAll(requestId)
  }

  const groups = useMemo(() => {
    if (result === null) return []
    const map = new Map<string, { title: string; author: string | null; hits: typeof result.hits }>()
    for (const hit of result.hits) {
      const group = map.get(hit.bookId)
      if (group === undefined) {
        map.set(hit.bookId, { title: hit.bookTitle, author: hit.bookAuthor, hits: [hit] })
      } else {
        group.hits.push(hit)
      }
    }
    return [...map.entries()].map(([bookId, group]) => ({ bookId, ...group }))
  }, [result])

  return createPortal(
    <div
      className="lp-global-search fixed inset-0 z-[132] flex items-start justify-center bg-scrim/25 px-6 pt-[8vh] "
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={t('search.global-title')}
        data-testid="global-search-dialog"
        className="lp-global-search-panel flex max-h-[78vh] w-[min(860px,94vw)] flex-col overflow-hidden rounded-card border-2 border-ink-900 bg-surface shadow-l3"
      >
        <header className="flex h-14 shrink-0 items-center gap-3 border-b-2 border-dashed border-dash px-5">
          <span className="flex h-8 w-8 items-center justify-center rounded-control bg-accent/15 text-accent">
            <SearchIcon size={15} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-title-3 font-semibold text-ink-900">{t('search.global-title')}</h2>
            <p className="truncate text-caption text-ink-400">{t('search.global-hint')}</p>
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

        <form
          className="flex shrink-0 items-center gap-2 border-b-2 border-dashed border-dash px-5 py-3"
          onSubmit={(event) => {
            event.preventDefault()
            void run()
          }}
        >
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('search.global-placeholder')}
            data-testid="global-search-input"
            className="h-9 min-w-0 flex-1 rounded-control border-2 border-ink-900 bg-surface px-3 text-callout outline-none focus:border-accent"
          />
          {searching ? (
            <button
              type="button"
              onClick={cancel}
              data-testid="global-search-cancel"
              className="h-9 shrink-0 rounded-control border-2 border-ink-900 px-3 text-footnote text-ink-500 shadow-hard-sm hover:text-ink-900"
            >
              {t('search.cancel')}
            </button>
          ) : (
            <button
              type="submit"
              disabled={query.trim().length < 2}
              data-testid="global-search-submit"
              className="h-9 shrink-0 rounded-control border-2 border-ink-900 bg-accent px-3.5 text-footnote font-medium text-accent-contrast shadow-hard-sm disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t('search.submit')}
            </button>
          )}
        </form>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error !== null ? (
            <p className="rounded-control bg-rose-soft px-3 py-2 text-footnote text-rose-deep">{error}</p>
          ) : null}

          {searching ? (
            <div data-testid="global-search-progress" className="space-y-2 py-6 text-center">
              <p className="text-callout text-ink-700">
                {progress === null
                  ? t('search.preparing')
                  : t('search.progress', {
                      scanned: progress.booksScanned,
                      total: progress.booksTotal,
                      hits: progress.hits
                    })}
              </p>
              <p className="truncate text-caption text-ink-400">
                {progress?.currentTitle ?? ''}
              </p>
            </div>
          ) : null}

          {!searching && result !== null ? (
            <div className="space-y-4" data-testid="global-search-results">
              <p className="text-caption text-ink-400">
                {t('search.summary', {
                  scanned: result.booksScanned,
                  total: result.booksTotal,
                  hits: result.hits.length,
                  elapsed: (result.elapsedMs / 1000).toFixed(1)
                })}
              </p>
              {result.timedOut ? (
                <p className="rounded-control bg-amber-soft px-3 py-2 text-caption text-amber-deep">
                  {t('search.timed-out')}
                </p>
              ) : null}
              {result.cancelled ? (
                <p className="rounded-control bg-cream px-3 py-2 text-caption text-ink-500">
                  {t('search.cancelled')}
                </p>
              ) : null}
              {groups.length === 0 && !result.timedOut && !result.cancelled ? (
                <p className="py-10 text-center text-callout text-ink-400">{t('search.empty')}</p>
              ) : null}
              {groups.map((group) => (
                <section key={group.bookId} className="rounded-card border-2 border-ink-900 bg-surface shadow-hard">
                  <header className="flex items-center gap-2 border-b-2 border-dashed border-dash px-3 py-2">
                    <button
                      type="button"
                      onClick={() => onOpenBook(group.bookId)}
                      className="truncate text-callout font-medium text-accent-deep hover:underline"
                    >
                      {group.title}
                    </button>
                    {group.author !== null ? (
                      <span className="truncate text-caption text-ink-400">{group.author}</span>
                    ) : null}
                    <span className="ml-auto text-caption tabular-nums text-ink-400">
                      {t('search.hits-in-book', { count: group.hits.length })}
                    </span>
                  </header>
                  <ul className="divide-y-2 divide-dashed divide-ink-900">
                    {group.hits.map((hit, index) => (
                      <li key={`${hit.chapterIndex}-${hit.offset}-${index}`}>
                        <button
                          type="button"
                          onClick={() => onOpenBook(group.bookId)}
                          className="flex w-full items-start gap-3 px-3 py-2.5 text-left transition-colors hover:bg-ink-900/[0.025]"
                        >
                          <span className="mt-0.5 max-w-[150px] shrink-0 truncate text-caption text-ink-400">
                            {hit.chapterTitle}
                          </span>
                          <span className="min-w-0 flex-1 text-footnote leading-relaxed text-ink-700">
                            {hit.snippet.slice(0, hit.highlightStart)}
                            <mark className="rounded-control bg-amber-soft px-0.5 text-ink-900">
                              {hit.snippet.slice(hit.highlightStart, hit.highlightEnd)}
                            </mark>
                            {hit.snippet.slice(hit.highlightEnd)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          ) : null}

          {!searching && result === null && error === null ? (
            <div className="space-y-1.5 py-10 text-center text-footnote text-ink-400">
              <p>{t('search.global-empty-hint')}</p>
              <p className="text-caption text-ink-300">{t('search.global-first-run')}</p>
            </div>
          ) : null}
        </div>

        <footer className="flex shrink-0 items-center justify-between border-t-2 border-dashed border-dash px-5 py-2 text-caption text-ink-300">
          <span>{t('search.scope-hint')}</span>
          <span className={cn('tabular-nums', searching && 'text-accent')}>
            {searching ? t('search.running') : t('search.idle')}
          </span>
        </footer>
      </section>
    </div>,
    document.body
  )
}
