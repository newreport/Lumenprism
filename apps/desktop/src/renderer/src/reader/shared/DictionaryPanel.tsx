/**
 * B6-T50：阅读器里的离线词典面板。
 *
 * 查词只走本机词典目录，不发网络请求。词典没配 / 没加载出来时给出明确的设置路径，
 * 而不是一个永远转圈的输入框。
 */

import { useEffect, useRef, useState } from 'react'
import type { DictionaryLookupResult, DictionaryStatus } from '../../../../shared/ipc'
import type { AnkiCardSource } from '@reader/core'
import { cn } from '@/lib/cn'
import { BookIcon, SearchIcon, XIcon } from '@/components/icons'
import { t } from '@/lib/i18n'
import { AnkiExportDialog } from './AnkiExportDialog'

export interface DictionaryPanelProps {
  initialQuery: string
  /** 当前选区的原句 / 书名 / 章节，用于导出卡片的 Sentence 与 Source 字段 */
  sentence?: string
  bookTitle?: string
  chapterTitle?: string
  onClose(): void
  /** 嵌入 ReaderPanelHost 时去掉全屏遮罩，仅保留内容。 */
  embedded?: boolean
}

export function DictionaryPanel({
  initialQuery,
  sentence,
  bookTitle,
  chapterTitle,
  onClose,
  embedded = false
}: DictionaryPanelProps): JSX.Element {
  const [query, setQuery] = useState(initialQuery.trim().slice(0, 100))
  const [status, setStatus] = useState<DictionaryStatus | null>(null)
  const [result, setResult] = useState<DictionaryLookupResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [exportCards, setExportCards] = useState<AnkiCardSource[] | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const mountedRef = useRef(true)
  const previousFocusRef = useRef<Element | null>(null)

  useEffect(() => {
    mountedRef.current = true
    previousFocusRef.current = document.activeElement
    inputRef.current?.focus()
    void window.reader.dictionary
      .status()
      .then((next) => {
        if (!mountedRef.current) return
        setStatus(next)
        if (query.length > 0 && next.dictionaries.length > 0) void search(query)
      })
      .catch((reason: unknown) => {
        if (mountedRef.current) setError(reason instanceof Error ? reason.message : String(reason))
      })
    return () => {
      mountedRef.current = false
      const previous = previousFocusRef.current
      if (previous instanceof HTMLElement) previous.focus()
    }
    // 只在打开时取一次状态；后续查词不重复加载
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  async function search(value = query): Promise<void> {
    const needle = value.trim()
    if (needle.length === 0 || busy) return
    setBusy(true)
    setError(null)
    try {
      const next = await window.reader.dictionary.lookup(needle, 20)
      if (!mountedRef.current) return
      setResult(next)
    } catch (reason) {
      if (mountedRef.current) setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  const ready = status !== null && status.dictionaries.length > 0
  const canExport = result !== null && result.entries.length > 0

  function openExport(): void {
    if (result === null) return
    const cards = result.entries.map((entry) => ({
      word: entry.word,
      definition: entry.definition,
      sentence,
      bookTitle,
      chapterTitle,
      dictionary: entry.dictionary,
      createdAt: new Date().toISOString().slice(0, 10)
    }))
    setExportCards(cards)
  }

  return (
    <div
      className={
        embedded
          ? 'flex min-h-0 flex-1 flex-col'
          : 'fixed inset-0 z-[70] flex items-center justify-center bg-scrim/40 p-4'
      }
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        data-testid="dictionary-panel"
        data-embedded={embedded ? 'true' : 'false'}
        role="dialog"
        aria-modal={embedded ? undefined : 'true'}
        aria-label={t('dictionary.title')}
        className={
          embedded
            ? 'flex min-h-0 flex-1 flex-col overflow-hidden text-ink-900'
            : 'flex max-h-[82vh] w-[560px] max-w-full flex-col overflow-hidden rounded-dialog border-2 border-ink-900 bg-surface text-ink-900 shadow-hard-lg'
        }
      >
        {embedded ? null : (
        <header className="flex shrink-0 items-center gap-2 border-b-2 border-ink-900/15 px-4 py-3">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-cream text-ink-800">
            <BookIcon size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-callout font-semibold">{t('dictionary.title')}</p>
            <p className="truncate text-caption text-ink-400">
              {status === null
                ? t('dictionary.loading')
                : ready
                  ? t('dictionary.count', {
                      count: status.dictionaries.length,
                      words: status.totalWords
                    })
                  : t('dictionary.not-configured')}
            </p>
          </div>
          <button
            type="button"
            data-testid="dictionary-close"
            aria-label={t('common.close')}
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-full text-ink-500 hover:bg-cream hover:text-ink-900"
          >
            <XIcon size={14} />
          </button>
        </header>
        )}

        <div className="shrink-0 border-b-2 border-ink-900/15 px-4 py-3">
          <div className="flex gap-2">
            <input
              ref={inputRef}
              data-testid="dictionary-query"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void search()
                }
              }}
              placeholder={t('dictionary.placeholder')}
              spellCheck={false}
              className="h-9 min-w-0 flex-1 rounded-control border-2 border-ink-900/15 bg-cream px-3 text-footnote text-ink-900 outline-none placeholder:text-ink-400 focus:border-ink-900"
            />
            <button
              type="button"
              data-testid="dictionary-search"
              disabled={!ready || busy}
              onClick={() => void search()}
              className="flex h-9 items-center gap-1 rounded-pill border-2 border-ink-900 bg-accent px-3 text-footnote font-medium text-accent-contrast disabled:opacity-40"
            >
              <SearchIcon size={12} />
              {t('dictionary.search')}
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {!ready ? (
            <div className="rounded-card border-2 border-ink-900 bg-c2/20 px-3 py-2.5 text-footnote leading-relaxed text-ink-900">
              {status === null ? t('dictionary.loading') : t('dictionary.setup')}
              {status !== null && status.errors.length > 0 ? (
                <p className="mt-1 text-ink-500">
                  {t('dictionary.errors', { count: status.errors.length })}
                </p>
              ) : null}
            </div>
          ) : null}

          {busy ? (
            <p data-testid="dictionary-busy" className="text-footnote text-ink-500">
              {t('dictionary.searching')}
            </p>
          ) : null}

          {error !== null ? (
            <p data-testid="dictionary-error" className="rounded-control bg-c1/10 px-3 py-2 text-footnote text-c1">
              {error}
            </p>
          ) : null}

          {result !== null && !busy ? (
            result.entries.length > 0 ? (
              <div className="space-y-2">
                {result.entries.map((entry, index) => (
                  <article
                    key={`${entry.dictionary}-${entry.word}-${index}`}
                    data-testid="dictionary-entry"
                    className="rounded-card border-2 border-ink-900/15 bg-cream/60 px-3 py-2.5"
                  >
                    <div className="mb-1 flex flex-wrap items-baseline gap-2">
                      <h3 className="text-callout font-semibold text-ink-800">{entry.word}</h3>
                      <span className="rounded-full bg-cream px-1.5 py-0.5 text-caption text-ink-400">
                        {entry.dictionary}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap text-footnote leading-6 text-ink-700">
                      {entry.definition}
                    </p>
                  </article>
                ))}
              </div>
            ) : (
              <div data-testid="dictionary-empty" className="text-footnote text-ink-500">
                <p>{t('dictionary.no-result', { query: result.query })}</p>
                {result.suggestions.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {result.suggestions.map((word) => (
                      <button
                        key={word}
                        type="button"
                        onClick={() => {
                          setQuery(word)
                          void search(word)
                        }}
                        className={cn(
                          'rounded-full border-2 border-ink-900/15 px-2 py-0.5 text-footnote text-ink-700 hover:border-ink-900 hover:text-ink-900'
                        )}
                      >
                        {word}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            )
          ) : null}
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-3 border-t-2 border-ink-900/15 px-4 py-2 text-caption leading-relaxed text-ink-400">
          <span className="min-w-0">{t('dictionary.footer')}</span>
          <button
            type="button"
            data-testid="dictionary-export"
            disabled={!canExport}
            onClick={openExport}
            className="shrink-0 rounded-full border-2 border-ink-900/25 px-2.5 py-1 text-caption text-ink-600 hover:border-ink-900 hover:text-ink-900 disabled:opacity-30"
          >
            {t('anki.open')}
          </button>
        </footer>
      </div>

      {exportCards !== null ? (
        <AnkiExportDialog cards={exportCards} onClose={() => setExportCards(null)} />
      ) : null}
    </div>
  )
}
