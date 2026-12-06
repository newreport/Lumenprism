import { useEffect, useMemo, useRef, useState } from 'react'
import type { NovelSearchHit, NovelSearchResult } from '../../../../shared/ipc'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { Button, IconButton, SearchField } from '@/ui'
import type { NovelTokens } from './novelTheme'

/** 全书搜索侧栏：输入 → 主进程缓存章节文本 → 结果按章分组。 */
export function NovelSearchPanel({
  bookId,
  tokens,
  onClose,
  onJump,
  embedded = false
}: {
  bookId: string
  tokens: NovelTokens
  onClose(): void
  onJump(hit: NovelSearchHit): void
  /** 嵌入 ReaderPanelHost 时去掉侧栏壳、标题栏与关闭按钮。 */
  embedded?: boolean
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
    <div
      data-testid="novel-search-panel"
      data-embedded={embedded ? 'true' : 'false'}
      className={
        embedded
          ? 'flex min-h-0 flex-1 flex-col'
          : 'absolute bottom-0 right-0 top-14 z-30 flex w-[360px] max-w-[88vw] flex-col border-l-2 border-ink-900 bg-surface text-ink-900 shadow-hard'
      }
    >
      {!embedded ? (
      <header className="flex h-14 shrink-0 items-center justify-between border-b-2 border-ink-900 px-3">
        <strong className="text-callout font-bold">{t('novel.search')}</strong>
        <IconButton icon="close" label={t('common.close')} size="sm" onClick={close} />
      </header>
      ) : null}
      <div className="border-b-2 border-ink-900 p-3">
        <SearchField
          ref={inputRef}
          value={query}
          onChange={setQuery}
          label={t('novel.search')}
          clearLabel={t('common.clear')}
          placeholder={t('novel.search-placeholder')}
          onSubmit={() => void submit()}
          data-testid="novel-search-input"
          // Esc 在这里是「关面板」而不是「清空」：沿用改造前的键盘约定
          onKeyDown={(event) => {
            if (event.key === 'Escape') close()
          }}
        />
        <div className="mt-2 flex items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            className="flex-1"
            onClick={() => void submit()}
            data-testid="novel-search-run"
            disabled={busy || query.trim().length === 0}
          >
            {busy ? t('novel.searching') : t('novel.search-action')}
          </Button>
          {busy ? (
            <Button variant="secondary" size="sm" onClick={cancel} data-testid="novel-search-cancel">
              {t('common.cancel')}
            </Button>
          ) : null}
        </div>
        {progress !== null ? (
          <p data-testid="novel-search-progress" className="mt-2 text-caption leading-4 text-ink-500">
            {t('novel.search-progress', {
              scanned: progress.scanned,
              total: progress.total,
              count: progress.hits
            })}
          </p>
        ) : null}
        {result !== null ? (
          <p className="mt-2 text-caption leading-4 text-ink-500">
            {t('novel.search-summary', {
              count: result.hits.length,
              chapters: result.scannedChapters,
              ms: result.elapsedMs
            })}
            {result.truncated ? ` · ${t('novel.search-truncated')}` : ''}
            {result.timedOut ? ` · ${t('novel.search-timeout')}` : ''}
          </p>
        ) : null}
        {error !== null ? <p className="mt-2 text-caption text-c1">{error}</p> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {result !== null && result.hits.length === 0 ? (
          <p className="px-2 py-8 text-center text-callout text-ink-500">
            {t('novel.search-empty')}
          </p>
        ) : null}
        {groups.map(([chapterIndex, group]) => (
          <section key={chapterIndex} className="mb-2">
            <h3 className="mb-1 truncate px-1 text-caption font-bold uppercase tracking-[0.06em] text-ink-500">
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
                className={cn(
                  'mb-1 block w-full rounded-sub border-2 px-2.5 py-2 text-left transition-colors',
                  activeHit === index
                    ? 'border-ink-900 bg-c2 text-ink-900'
                    : 'border-transparent bg-cream text-ink-900 hover:border-dash'
                )}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <strong className="truncate text-footnote font-bold">{hit.chapterTitle}</strong>
                  <span className="shrink-0 text-caption tabular-nums text-ink-500">
                    {hit.offset}
                  </span>
                </span>
                <span className="mt-0.5 line-clamp-2 block text-footnote leading-5 text-ink-500">
                  {hit.snippet}
                </span>
              </button>
            ))}
          </section>
        ))}
      </div>
      {result !== null && result.hits.length > 0 ? (
        <div className="flex shrink-0 items-center justify-between border-t-2 border-ink-900 px-2.5 py-2">
          <span className="text-caption tabular-nums text-ink-500">
            {activeHit === null ? `- / ${result.hits.length}` : `${activeHit + 1} / ${result.hits.length}`}
          </span>
          <span className="flex items-center gap-1">
            <IconButton
              icon="chevron-left"
              label={t('novel.search-prev')}
              size="sm"
              variant="solid"
              data-testid="novel-search-prev"
              onClick={() => go(-1)}
            />
            <IconButton
              icon="chevron-right"
              label={t('novel.search-next')}
              size="sm"
              variant="solid"
              data-testid="novel-search-next"
              onClick={() => go(1)}
            />
          </span>
        </div>
      ) : null}
    </div>
  )
}
