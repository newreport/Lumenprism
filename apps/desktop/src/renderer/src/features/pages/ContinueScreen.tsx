import { useEffect, useDeferredValue, useMemo, useRef, useState } from 'react'
import type { BookItem } from '@reader/core'
import type { ReadingBookTotals } from '../../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { formatDuration, formatRelative } from '@/lib/format'
import { Button, Icon, SearchField, SegmentedControl } from '@/ui'
import { useLayoutTier } from '@/lib/useLayoutTier'
import { BookPoster, EmptyPanel, MiniBar, PageCard, PageScaffold, PageSection } from './PageKit'

/** 4.6 预算：大库分页，首屏只挂一页；滚到底再追加一页。 */
const PAGE_SIZE = 60
const REVEAL_STEP = 12

/** 阅读时长聚合的最小重取间隔；时长统计本来就是秒级延迟，30 秒窗口对展示无感。 */
const TOTALS_STALE_MS = 30_000

/** 浅比较两份按书聚合的时长；相同则复用旧引用，不触发整页重渲染。 */
function sameTotals(left: ReadingBookTotals, right: ReadingBookTotals): boolean {
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  for (const key of keys) {
    const a = left[key]
    const b = right[key]
    if (a === undefined || b === undefined) return false
    if (a.seconds !== b.seconds || a.lastAt !== b.lastAt) return false
  }
  return true
}

/**
 * 一页 60 张卡如果同步挂进 DOM，单次 React 提交会占 80ms 以上。
 * 先挂 24 张让首帧可见，再按帧追加到 60；DOM 最终仍是完整一页，滚动手感不变。
 */
function useProgressiveReveal(limit: number, resetKey: string): number {
  const [revealed, setRevealed] = useState(REVEAL_STEP)

  useEffect(() => {
    setRevealed(REVEAL_STEP)
  }, [resetKey])

  useEffect(() => {
    if (revealed >= limit) return
    const frame = requestAnimationFrame(() => {
      setRevealed((current) => Math.min(limit, current + REVEAL_STEP))
    })
    return () => cancelAnimationFrame(frame)
  }, [revealed, limit])

  return Math.min(revealed, limit)
}

function usePageLimit(total: number, resetKey: string) {
  const [limit, setLimit] = useState(PAGE_SIZE)
  const sentinelRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setLimit(PAGE_SIZE)
  }, [resetKey])

  useEffect(() => {
    if (limit >= total) return
    const sentinel = sentinelRef.current
    if (sentinel === null) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setLimit((current) => Math.min(total, current + PAGE_SIZE))
        }
      },
      { rootMargin: '400px 0px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [limit, total])

  return [Math.min(limit, total), sentinelRef] as const
}

/** 续读一级页：在读 / 连续阅读队列 / 最近读完。 */
export function ContinueScreen(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const books = useAppStore((state) => state.books)
  const session = useAppStore((state) => state.session)
  const readingSequence = useAppStore((state) => state.readingSequence)
  const continuousScope = useAppStore((state) => state.continuousScope)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const openBook = useAppStore((state) => state.openBook)
  const [query, setQuery] = useState('')
  // 输入框保持原始 query 即时响应；过滤走 deferred，避免每次击键都同步重扫在读列表。
  const deferredQuery = useDeferredValue(query)
  const [bookTotals, setBookTotals] = useState<ReadingBookTotals>({})
  const totalsFetchedAtRef = useRef(0)
  const view = route.name === 'continue' ? route.view : 'reading'
  // 触控档把搜索框从页头动作区移到独立工具条；expanded 保持页头右侧原位。
  const touch = useLayoutTier() !== 'expanded'

  /**
   * 一趟循环把四件事算完：进度指纹、有进度的书、在读、读完。
   *
   * 以前是四次独立 memo（reduce + filter + sort + 两次 filter），
   * 每次 `books` 变化（读书时每翻几页就变一次）都要把整库扫四遍。
   */
  const { progressStamp, readingAll, finished } = useMemo(() => {
    let stamp = 0
    const withProgress: BookItem[] = []
    for (const book of books) {
      stamp += book.progress?.updatedAt ?? 0
      if (book.archived !== true && book.progress !== null) withProgress.push(book)
    }
    withProgress.sort((left, right) => (right.progress?.updatedAt ?? 0) - (left.progress?.updatedAt ?? 0))
    const reading: BookItem[] = []
    const done: BookItem[] = []
    for (const book of withProgress) {
      if ((book.progress?.permille ?? 0) >= 1000) done.push(book)
      else reading.push(book)
    }
    return { progressStamp: stamp, readingAll: reading, finished: done }
  }, [books])

  useEffect(() => {
    // 阅读时长本来就是秒级延迟：30 秒窗口内不再往主进程跑第二趟。
    const now = Date.now()
    if (now - totalsFetchedAtRef.current < TOTALS_STALE_MS) return
    totalsFetchedAtRef.current = now
    let cancelled = false
    void window.reader.reading
      .bookTotals()
      .then((totals) => {
        if (cancelled) return
        // 内容没变就保持旧引用，避免整页（含全部 PageCard）无意义重渲染。
        setBookTotals((current) => (sameTotals(current, totals) ? current : totals))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [progressStamp])

  /** 没有会话记录时显示破折号，不把 0 秒说成「不到 1 分钟」。 */
  function durationOf(bookId: string): string {
    const seconds = bookTotals[bookId]?.seconds ?? 0
    return seconds > 0 ? formatDuration(seconds) : '—'
  }

  const reading = useMemo(() => {
    const keyword = deferredQuery.trim().toLowerCase()
    if (keyword === '') return readingAll
    return readingAll.filter((book) =>
      `${book.title} ${book.author ?? ''} ${book.series ?? ''}`.toLowerCase().includes(keyword)
    )
  }, [deferredQuery, readingAll])

  /**
   * 队列顺序在打开书那一刻冻结，这里只按冻结顺序查表，不排序、不补末尾。
   *
   * 索引只覆盖队列里的几十个 id：全库扫一遍做 `Set.has`，不分配全库 Map
   * —— `books` 每次进度回写都会换引用，全库 Map 每次都重建反而更贵。
   * `readingSequence` 不进依赖：有会话时它根本用不到，不该触发重扫。
   */
  const queueIds = session === null ? null : session.queue
  const queueLookup = useMemo(
    () => (queueIds === null ? null : new Set(queueIds)),
    [queueIds]
  )

  const queueFromSession = useMemo(() => {
    if (queueIds === null || queueLookup === null) return null
    const byId = new Map<string, BookItem>()
    for (const book of books) {
      if (queueLookup.has(book.id)) byId.set(book.id, book)
    }
    // 查不到（书已不在库里）就丢弃；重复 id 保留重复项。
    const out: BookItem[] = []
    for (const id of queueIds) {
      const book = byId.get(id)
      if (book !== undefined) out.push(book)
    }
    return out
  }, [books, queueIds, queueLookup])

  const queue = queueFromSession ?? readingSequence.slice(0, 30)

  // 重置键跟过滤后的 deferredQuery 对齐：输入过渡期不先把旧列表截断到首屏。
  const [readingLimit, readingSentinelRef] = usePageLimit(reading.length, `reading:${deferredQuery}`)
  const [finishedLimit, finishedSentinelRef] = usePageLimit(finished.length, 'finished')
  const readingReveal = useProgressiveReveal(readingLimit, `reading:${deferredQuery}`)
  const finishedReveal = useProgressiveReveal(finishedLimit, 'finished')
  const visibleReading = reading.slice(0, readingLimit)
  const visibleFinished = finished.slice(0, finishedLimit)
  const renderedReading = visibleReading.slice(0, readingReveal)
  const renderedFinished = visibleFinished.slice(0, finishedReveal)

  if (view === 'queue') {
    return (
      <PageScaffold
        title={t('continue.sub.queue')}
        subtitle={t('p1.continue.queue-desc')}
        testid="continue-page"
        actions={
          <span className="rounded-pill border-2 border-ink-900 bg-cream px-3 py-1 text-footnote font-semibold text-ink-700">
            {t('p1.continue.queue-count', { count: queue.length })}
          </span>
        }
        toolbar={
          <div className="flex flex-wrap items-center gap-3 rounded-card border-2 border-ink-900 bg-surface p-3 shadow-hard-sm">
            <span className="text-footnote font-semibold text-ink-500">{t('p1.continue.queue-scope')}</span>
            <SegmentedControl
              label={t('p1.continue.queue-scope')}
              value={continuousScope}
              onChange={(next) => void updateSettings({ continuousScope: next === 'queue' ? 'queue' : 'group' })}
              options={[
                { value: 'group', label: t('settings.continuous.group') },
                { value: 'queue', label: t('settings.continuous.queue') }
              ]}
            />
            <span className="text-footnote text-ink-500">
              {session === null ? t('p1.continue.queue-cold') : t('p1.continue.queue-frozen')}
            </span>
          </div>
        }
      >
        {queue.length === 0 ? (
          <EmptyPanel title={t('p1.continue.queue-empty')} body={t('p1.continue.queue-empty-body')} />
        ) : (
          <ol className="flex flex-col gap-2" data-testid="continue-queue">
            {queue.map((book, index) => {
              const percent = Math.round((book.progress?.permille ?? 0) / 10)
              return (
                <li key={book.id}>
                  <button
                    type="button"
                    data-book-id={book.id}
                    onClick={() => void openBook(book)}
                    className="flex w-full items-center gap-3 rounded-card border-2 border-ink-900 bg-surface px-3 py-2 text-left shadow-hard-sm transition-transform hover:-translate-y-0.5"
                  >
                    <span className="w-7 shrink-0 text-center text-footnote font-semibold tabular-nums text-ink-500">
                      {index + 1}
                    </span>
                    <span className="h-11 w-8 shrink-0 overflow-hidden rounded-sub border-2 border-ink-900 bg-cream">
                      {book.coverPath !== null ? (
                        <img src={window.reader.coverUrl(book.id)} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" />
                      ) : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="lp-continue-queue-title truncate text-callout font-semibold text-ink-900">{book.title}</span>
                        <span className="shrink-0 text-footnote tabular-nums text-ink-500">{percent}%</span>
                      </span>
                      <span className="mt-0.5 block truncate text-caption text-ink-400">
                        {t('p1.continue.last-read', {
                          when: formatRelative(book.progress?.updatedAt ?? book.mtime)
                        })}{' '}
                        · {t('p1.continue.duration', { duration: durationOf(book.id) })}
                      </span>
                      <MiniBar percent={percent} />
                    </span>
                    <Icon name="play" size={20} className="shrink-0 text-ink-700" />
                  </button>
                </li>
              )
            })}
          </ol>
        )}
      </PageScaffold>
    )
  }

  if (view === 'finished') {
    return (
      <PageScaffold
        title={t('continue.sub.finished')}
        subtitle={t('p1.continue.finished-desc')}
        testid="continue-page"
        actions={
          <span className="rounded-pill border-2 border-ink-900 bg-cream px-3 py-1 text-footnote font-semibold text-ink-700">
            {t('p1.continue.finished-count', { count: finished.length })}
          </span>
        }
      >
        {finished.length === 0 ? (
          <EmptyPanel title={t('p1.continue.finished-empty')} body={t('p1.continue.finished-empty-body')} />
        ) : (
          <>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-5" data-testid="finished-grid">
              {renderedFinished.map((book) => (
                <BookPoster
                  key={book.id}
                  book={book}
                  onOpen={() => void openBook(book)}
                  footer={
                    <div className="mt-1 space-y-0.5 text-caption text-ink-500">
                      <p>
                        {t('p1.continue.finished-at', {
                          when: formatRelative(book.progress?.updatedAt ?? book.mtime)
                        })}
                      </p>
                      <p>{t('p1.continue.duration', { duration: durationOf(book.id) })}</p>
                    </div>
                  }
                />
              ))}
            </div>
            {renderedFinished.length < finished.length ? (
              <p className="mt-4 text-center text-footnote text-ink-500" data-testid="continue-shown">
                {t('p1.continue.shown', { shown: renderedFinished.length, total: finished.length })}
              </p>
            ) : null}
            {visibleFinished.length < finished.length && finishedReveal >= visibleFinished.length ? (
              <div ref={finishedSentinelRef} className="h-1" aria-hidden="true" />
            ) : null}
          </>
        )}
      </PageScaffold>
    )
  }

  const searchField = (
    <SearchField
      data-page-search="continue"
      shortcut="Ctrl K"
      value={query}
      onChange={setQuery}
      label={t('p1.continue.search')}
      clearLabel={t('common.clear')}
      placeholder={t('p1.continue.search')}
      containerClassName={touch ? 'lp-page-search w-full' : undefined}
    />
  )

  return (
    <PageScaffold
      title={t('continue.sub.reading')}
      subtitle={t('p1.continue.reading-desc', { count: reading.length })}
      testid="continue-page"
      actions={touch ? undefined : searchField}
      toolbar={touch ? searchField : undefined}
    >
      {reading.length === 0 ? (
        <EmptyPanel
          title={t('p1.continue.reading-empty')}
          body={t('p1.continue.reading-empty-body')}
          action={
            <Button variant="primary" size="sm" onClick={() => useAppStore.getState().setView('shelf')}>
              {t('shell.library')}
            </Button>
          }
        />
      ) : (
        <>
          <div className="lp-grid-single grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4" data-testid="continue-grid">
            {renderedReading.map((book) => {
              const page = book.progress?.pageIndex ?? 0
              const percent = Math.round((book.progress?.permille ?? 0) / 10)
              return (
                <PageCard key={book.id} className="lp-cv-card flex gap-4 p-3" testid="continue-card">
                  <button
                    type="button"
                    onClick={() => void openBook(book)}
                    className="h-[150px] w-[108px] shrink-0 overflow-hidden rounded-sub border-2 border-ink-900 bg-cream"
                    aria-label={book.title}
                  >
                    {book.coverPath !== null ? (
                      <img src={window.reader.coverUrl(book.id)} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" />
                    ) : null}
                  </button>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <p className="lp-continue-title truncate text-body font-semibold text-ink-900">{book.title}</p>
                    <p className="truncate text-footnote text-ink-500">{book.author ?? book.series ?? '—'}</p>
                    <p className="mt-1 text-footnote text-ink-400">
                      {t('p1.continue.card-meta', {
                        pages: book.pageCount ?? '—',
                        when: formatRelative(book.progress?.updatedAt ?? book.mtime)
                      })}
                    </p>
                    <p className="text-caption text-ink-400">
                      {t('p1.continue.duration', { duration: durationOf(book.id) })}
                    </p>
                    <div className="mt-auto">
                      <div className="lp-continue-progress flex items-baseline justify-between gap-2 text-caption text-ink-500">
                        <span className="lp-continue-progress-label min-w-0">
                          {t('p1.continue.page-of', {
                            page: page + 1,
                            total: book.pageCount ?? '—'
                          })}
                        </span>
                        <span className="shrink-0 tabular-nums">{percent}%</span>
                      </div>
                      <MiniBar percent={percent} />
                      <Button
                        variant="primary"
                        size="sm"
                        className="lp-continue-open mt-2"
                        onClick={() => void openBook(book)}
                        data-testid="continue-open"
                      >
                        {t('p1.continue.open')}
                      </Button>
                    </div>
                  </div>
                </PageCard>
              )
            })}
          </div>
          {renderedReading.length < reading.length ? (
            <p className="mt-4 text-center text-footnote text-ink-500" data-testid="continue-shown">
              {t('p1.continue.shown', { shown: renderedReading.length, total: reading.length })}
            </p>
          ) : null}
          {visibleReading.length < reading.length && readingReveal >= visibleReading.length ? (
            <div ref={readingSentinelRef} className="h-1" aria-hidden="true" />
          ) : null}
        </>
      )}
    </PageScaffold>
  )
}


