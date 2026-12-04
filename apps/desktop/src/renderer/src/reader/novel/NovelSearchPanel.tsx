import { useEffect, useMemo, useRef, useState } from 'react'
import type { NovelSearchHit, NovelSearchResult } from '../../../../shared/ipc'
import { t } from '@/lib/i18n'
import { ChevronLeftIcon, ChevronRightIcon, SearchIcon, XIcon } from '@/components/icons'
import type { NovelTokens } from './novelTheme'

/** 全书搜索侧栏：输入 → 主进程缓存章节文本 → 结果按章分组。 */
export function NovelSearchPanel({
  bookId,
  tokens,
  onClose,
  onJump
}: {
  bookId: string
  tokens: NovelTokens
  onClose(): void
  onJump(hit: NovelSearchHit): void
}): JSX.Element {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<NovelSearchResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ scanned: number; total: number; hits: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [activeHit, setActiveHit] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const requestRef = useRef<string | null>(null)
  const abortedRef = useRef(false)

  useEffect(() => {
    inputRef.current?.focus()
    return window.reader.novel.onSearchProgress((next) => {
      if (next.requestId !== requestRef.current) return
      setProgress({ scanned: next.scanned, total: next.total, hits: next.hits })
    })
  }, [])

  useEffect(() => {
    return () => {
      const requestId = requestRef.current
      if (requestId !== null) {
        abortedRef.current = true
        requestRef.current = null
        void window.reader.novel.cancelSearch(requestId)
      }
    }
  }, [])

  const close = (): void => {
    const requestId = requestRef.current
    if (requestId !== null) {
      abortedRef.current = true
      requestRef.current = null
      void window.reader.novel.cancelSearch(requestId)
    }
    onClose()
  }

  const submit = async (): Promise<void> => {
    const next = query.trim()
    if (next.length === 0 || busy) return
    const requestId = crypto.randomUUID()
    requestRef.current = requestId
    abortedRef.current = false
    setBusy(true)
    setError(null)
    setResult(null)
    setProgress(null)
    setActiveHit(null)
    try {
      const found = await window.reader.novel.search(bookId, next, 300, requestId, 8000)
      if (requestRef.current === requestId) setResult(found)
    } catch (cause) {
      if (requestRef.current === requestId && !abortedRef.current) {
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    } finally {
      if (requestRef.current === requestId) {
        requestRef.current = null
        setBusy(false)
        setProgress(null)
      }
    }
  }

  const cancel = (): void => {
    const requestId = requestRef.current
    if (requestId === null) return
    abortedRef.current = true
    void window.reader.novel.cancelSearch(requestId)
  }

  const groups = useMemo(() => {
    const map = new Map<number, { title: string; hits: Array<{ hit: NovelSearchHit; index: number }> }>()
    for (const [index, hit] of (result?.hits ?? []).entries()) {
      const group = map.get(hit.chapterIndex) ?? { title: hit.chapterTitle, hits: [] }
      group.hits.push({ hit, index })
      map.set(hit.chapterIndex, group)
    }
    return [...map.entries()].sort((left, right) => left[0] - right[0])
  }, [result])

  const go = (delta: 1 | -1): void => {
    const hits = result?.hits ?? []
    if (hits.length === 0) return
    const current = activeHit ?? (delta === 1 ? -1 : 0)
    const next = (current + delta + hits.length) % hits.length
    const hit = hits[next]
    if (hit === undefined) return
    setActiveHit(next)
    onJump(hit)
  }

  return (
    <aside
      data-testid="novel-search-panel"
      className="absolute bottom-0 right-0 top-14 z-30 flex w-[360px] max-w-[88vw] flex-col border-l shadow-xl backdrop-blur-xl"
      style={{ background: tokens.panel, borderColor: tokens.line, color: tokens.text }}
    >
      <header className="flex h-11 shrink-0 items-center justify-between border-b px-3" style={{ borderColor: tokens.line }}>
        <strong className="text-[13px]">{t('novel.search')}</strong>
        <button
          type="button"
          aria-label={t('common.close')}
          onClick={close}
          className="flex h-7 w-7 items-center justify-center rounded-full"
          style={{ background: tokens.control, color: tokens.text }}
        >
          <XIcon size={13} />
        </button>
      </header>
      <div className="border-b p-3" style={{ borderColor: tokens.line }}>
        <div
          className="flex h-9 items-center gap-2 rounded-full px-3"
          style={{ background: tokens.control }}
        >
          <SearchIcon size={13} />
          <input
            ref={inputRef}
            value={query}
            data-testid="novel-search-input"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submit()
              if (event.key === 'Escape') close()
            }}
            placeholder={t('novel.search-placeholder')}
            className="min-w-0 flex-1 bg-transparent text-[12px] outline-none"
            style={{ color: tokens.text }}
          />
          <button
            type="button"
            onClick={() => void submit()}
            data-testid="novel-search-run"
            disabled={busy || query.trim().length === 0}
            className="rounded-full px-2 py-1 text-[10.5px] font-medium disabled:opacity-40"
            style={{ background: tokens.text, color: tokens.bg }}
          >
            {busy ? t('novel.searching') : t('novel.search-action')}
          </button>
          {busy ? (
            <button
              type="button"
              onClick={cancel}
              data-testid="novel-search-cancel"
              className="rounded-full px-2 py-1 text-[10.5px]"
              style={{ color: tokens.sub }}
            >
              {t('common.cancel')}
            </button>
          ) : null}
        </div>
        {progress !== null ? (
          <p data-testid="novel-search-progress" className="mt-2 text-[10px] leading-4" style={{ color: tokens.sub }}>
            {t('novel.search-progress', {
              scanned: progress.scanned,
              total: progress.total,
              count: progress.hits
            })}
          </p>
        ) : null}
        {result !== null ? (
          <p className="mt-2 text-[10px] leading-4" style={{ color: tokens.sub }}>
            {t('novel.search-summary', {
              count: result.hits.length,
              chapters: result.scannedChapters,
              ms: result.elapsedMs
            })}
            {result.truncated ? ` · ${t('novel.search-truncated')}` : ''}
            {result.timedOut ? ` · ${t('novel.search-timeout')}` : ''}
          </p>
        ) : null}
        {error !== null ? <p className="mt-2 text-[10.5px]" style={{ color: '#dc2626' }}>{error}</p> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {result !== null && result.hits.length === 0 ? (
          <p className="px-2 py-8 text-center text-[12px]" style={{ color: tokens.sub }}>
            {t('novel.search-empty')}
          </p>
        ) : null}
        {groups.map(([chapterIndex, group]) => (
          <section key={chapterIndex} className="mb-2">
            <h3
              className="mb-1 truncate px-1 text-[9.5px] font-medium uppercase tracking-wide"
              style={{ color: tokens.sub }}
            >
              {group.title || t('annotations.untitled-chapter')}
            </h3>
            {group.hits.map(({ hit, index }) => (
              <button
                key={`${hit.chapterId}:${hit.offset}:${index}`}
                type="button"
                data-testid="novel-search-hit"
                data-hit-index={index}
                data-active={activeHit === index ? 'true' : 'false'}
                onClick={() => {
                  setActiveHit(index)
                  onJump(hit)
                }}
                className="mb-1 block w-full rounded-lg px-2.5 py-2 text-left transition-colors hover:opacity-80"
                style={{
                  background: activeHit === index ? tokens.controlHover : tokens.control,
                  outline: activeHit === index ? `1px solid ${tokens.line}` : 'none'
                }}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <strong className="truncate text-[11px]">{hit.chapterTitle}</strong>
                  <span className="shrink-0 text-[9px] tabular-nums" style={{ color: tokens.sub }}>
                    {hit.offset}
                  </span>
                </span>
                <span className="mt-0.5 line-clamp-2 block text-[11px] leading-5" style={{ color: tokens.sub }}>
                  {hit.snippet}
                </span>
              </button>
            ))}
          </section>
        ))}
      </div>
      {result !== null && result.hits.length > 0 ? (
        <div
          className="flex shrink-0 items-center justify-between border-t px-2.5 py-2"
          style={{ borderColor: tokens.line }}
        >
          <span className="text-[10px] tabular-nums" style={{ color: tokens.sub }}>
            {activeHit === null ? `- / ${result.hits.length}` : `${activeHit + 1} / ${result.hits.length}`}
          </span>
          <span className="flex items-center gap-1">
            <button
              type="button"
              data-testid="novel-search-prev"
              aria-label={t('novel.search-prev')}
              onClick={() => go(-1)}
              className="flex h-7 w-7 items-center justify-center rounded-full"
              style={{ background: tokens.control, color: tokens.text }}
            >
              <ChevronLeftIcon size={13} />
            </button>
            <button
              type="button"
              data-testid="novel-search-next"
              aria-label={t('novel.search-next')}
              onClick={() => go(1)}
              className="flex h-7 w-7 items-center justify-center rounded-full"
              style={{ background: tokens.control, color: tokens.text }}
            >
              <ChevronRightIcon size={13} />
            </button>
          </span>
        </div>
      ) : null}
    </aside>
  )
}
