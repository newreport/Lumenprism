import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { BookItem } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { useT } from '@/lib/i18n'
import { coverGradient, formatRelative } from '@/lib/format'
import { coverSrcWithDisplay } from '@/lib/coverDisplay'
import { Button, SearchField } from '@/ui'
import type { ContinueView } from '@/store/slices/route'
import type {
  TouchHeaderComponent,
  TouchSubTabsComponent,
  TouchScrollMemory
} from '../../types'


/**
 * 第十七批 · 手机续读屏（从零重建）。
 *
 * - 顶部三段等分：在读 / 待读 / 读完（MobileSubTabs，flex:1 1 0，44 高）；
 * - 搜索行常驻页头（随页头吸顶）；
 * - 卡片整卡可点，右下角只有一个二级按钮「继续阅读 ›」，不做整宽蓝砖；
 * - 首屏 12 张，滚动容器触底（距底 ≤400px）才追加下一批，不做 rAF 自增；
 * - 滚动记忆 key 为 `continue:<view>`，切 tab 不丢位置。
 */

const VIEW_ORDER: readonly ContinueView[] = ['reading', 'queue', 'finished']
const REVEAL_STEP = 12
const NEAR_BOTTOM_PX = 400


export function useTouchContinueModel(useScrollMemory: TouchScrollMemory) {
  const tr = useT()

  const route = useAppStore((state) => state.route)
  const books = useAppStore((state) => state.books)
  const session = useAppStore((state) => state.session)
  const readingSequence = useAppStore((state) => state.readingSequence)
  const openBook = useAppStore((state) => state.openBook)
  const pushRoute = useAppStore((state) => state.pushRoute)

  const view: ContinueView = route.name === 'continue' ? route.view : 'reading'

  const scrollRef = useScrollMemory<HTMLDivElement>(`continue:${view}`)

  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [visibleCount, setVisibleCount] = useState(REVEAL_STEP)

  // ── 三段数据（与旧实现同一口径）──────────────────────────────────────
  const readingAll = useMemo(
    () =>
      books
        .filter((book) => (book.progress?.permille ?? 0) > 0)
        .sort(
          (a, b) =>
            (b.progress?.updatedAt ?? b.mtime ?? 0) -
            (a.progress?.updatedAt ?? a.mtime ?? 0)
        ),
    [books]
  )

  const finishedAll = useMemo(
    () =>
      books
        .filter((book) => (book.progress?.permille ?? 0) >= 1000)
        .sort(
          (a, b) =>
            (b.progress?.updatedAt ?? b.mtime ?? 0) -
            (a.progress?.updatedAt ?? a.mtime ?? 0)
        ),
    [books]
  )

  const queue = useMemo<BookItem[]>(() => {
    // 待读队列优先用会话里的 queue（读完自动排下一本）；没有会话时回退阅读顺序。
    const queueIds = session === null ? null : session.queue
    const orderedIds = queueIds ?? readingSequence.map((book) => book.id)
    if (orderedIds.length === 0) return []
    const byId = new Map(books.map((book) => [book.id, book]))
    const seen = new Set<string>()
    const result: BookItem[] = []
    for (const id of orderedIds) {
      if (seen.has(id)) continue
      const book = byId.get(id)
      if (book === undefined) continue
      seen.add(id)
      result.push(book)
    }
    return result
  }, [books, session, readingSequence])

  const keyword = deferredQuery.trim().toLowerCase()

  const matchesQuery = useCallback(
    (book: BookItem): boolean => {
      if (keyword === '') return true
      return (
        book.title.toLowerCase().includes(keyword) ||
        (book.author ?? '').toLowerCase().includes(keyword) ||
        (book.series ?? '').toLowerCase().includes(keyword)
      )
    },
    [keyword]
  )

  const reading = useMemo(() => readingAll.filter(matchesQuery), [readingAll, matchesQuery])
  const finished = useMemo(() => finishedAll.filter(matchesQuery), [finishedAll, matchesQuery])
  const queueFiltered = useMemo(() => queue.filter(matchesQuery), [queue, matchesQuery])

  const current: BookItem[] =
    view === 'queue' ? queueFiltered : view === 'finished' ? finished : reading

  // 切 tab / 搜索时回到首屏 12 张。
  useEffect(() => {
    setVisibleCount(REVEAL_STEP)
  }, [view, keyword])

  const visibleBooks = useMemo(
    () => current.slice(0, visibleCount),
    [current, visibleCount]
  )

  // 真·滚动触底才追加：scrollTop + clientHeight >= scrollHeight - 400。
  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (el === null) return
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - NEAR_BOTTOM_PX) {
      setVisibleCount((count) =>
        count < current.length ? Math.min(current.length, count + REVEAL_STEP) : count
      )
    }
  }, [scrollRef, current.length])

  const handleOpen = useCallback(
    (book: BookItem) => {
      void openBook(book)
    },
    [openBook]
  )

  const tabOptions = [
    { value: 'reading' as ContinueView, label: tr('continue.sub.reading') },
    { value: 'queue' as ContinueView, label: tr('continue.sub.queue') },
    { value: 'finished' as ContinueView, label: tr('continue.sub.finished') }
  ]

  const emptyTitle =
    keyword !== ''
      ? tr('p6.continue.search-empty', { query: deferredQuery.trim() })
      : view === 'queue'
        ? tr('p1.continue.queue-empty')
        : view === 'finished'
          ? tr('p1.continue.finished-empty')
          : tr('p1.continue.reading-empty')

  const emptyBody =
    keyword !== ''
      ? tr('p6.continue.search-empty-body')
      : view === 'queue'
        ? tr('p1.continue.queue-empty-body')
        : view === 'finished'
          ? tr('p1.continue.finished-empty-body')
          : tr('p1.continue.reading-empty-body')


  return {
    query,
    setQuery,
    visibleCount,
    setVisibleCount,
    tr,
    route,
    books,
    session,
    readingSequence,
    openBook,
    pushRoute,
    view,
    scrollRef,
    deferredQuery,
    readingAll,
    finishedAll,
    queue,
    keyword,
    matchesQuery,
    reading,
    finished,
    queueFiltered,
    current,
    visibleBooks,
    handleScroll,
    handleOpen,
    tabOptions,
    emptyTitle,
    emptyBody,
  }
}

export type useTouchContinueModelType = ReturnType<typeof useTouchContinueModel>


interface TouchContinueBodyProps {
  model: useTouchContinueModelType
  Header: TouchHeaderComponent
  SubTabs: TouchSubTabsComponent
  tabsTestId: string
}

export function TouchContinueBody({ model, Header, SubTabs, tabsTestId }: TouchContinueBodyProps): JSX.Element {
  const { tr, current, view, tabOptions, pushRoute, query, setQuery, visibleBooks, emptyTitle, emptyBody, reading, keyword, handleOpen } = model
  return (
    <>
        <Header
          title={tr('shell.rail.continue')}
          count={current.length}
          testid="continue-header"
        >
          <SubTabs
            value={view}
            options={tabOptions}
            onChange={(next) => pushRoute({ name: 'continue', view: next })}
            label={tr('shell.rail.continue')}
            testId={tabsTestId}
          />
          <div className="lp-v17-continue-search-row">
            <SearchField
              data-page-search="continue"
              value={query}
              onChange={setQuery}
              label={tr('p1.continue.search')}
              clearLabel={tr('common.clear')}
              placeholder={tr('p1.continue.search')}
              containerClassName="lp-v17-continue-search"
            />
          </div>
        </Header>

        {visibleBooks.length === 0 ? (
          <div className="lp-v17-continue-empty">
            <p className="lp-v17-continue-empty-title">{emptyTitle}</p>
            <p className="lp-v17-continue-empty-body">{emptyBody}</p>
            {view === 'reading' && keyword === '' ? (
              <Button
                type="button"
                variant="primary"
                size="primary"
                onClick={() => useAppStore.getState().setView('shelf')}
              >
                {tr('shell.library')}
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="lp-v17-continue-list">
            {visibleBooks.map((book) => (
              <ContinueCard
                key={book.id}
                book={book}
                view={view}
                onOpen={handleOpen}
              />
            ))}
          </div>
        )}
    </>
  )
}


interface ContinueCardProps {
  book: BookItem
  view: ContinueView
  onOpen: (book: BookItem) => void
}

/**
 * 统一横向卡片：封面 + 书名 + 进度/时间 + 右下角唯一的「继续阅读 ›」。
 * 整卡可点；按钮 stopPropagation，避免重复触发。
 */
function ContinueCard({ book, view, onOpen }: ContinueCardProps): JSX.Element {
  const tr = useT()
  const permille = book.progress?.permille ?? 0
  const percent = Math.max(0, Math.min(100, Math.round(permille / 10)))
  const pageIndex = book.progress?.pageIndex ?? 0
  const updatedAt = book.progress?.updatedAt ?? book.mtime

  const meta =
    view === 'finished'
      ? tr('p1.continue.finished-at', {
          when: formatRelative(updatedAt)
        })
      : view === 'queue'
        ? tr('p1.continue.last-read', {
            when: formatRelative(updatedAt)
          })
        : null

  const open = useCallback(() => onOpen(book), [book, onOpen])

  return (
    <div
      className="lp-v17-continue-card"
      data-testid="continue-card"
      data-book-id={book.id}
      role="button"
      tabIndex={0}
      aria-label={tr('shelf.card.open-title', { title: book.title })}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          open()
        }
      }}
    >
      <ContinueCover book={book} />

      <div className="lp-v17-continue-info">
        <p className="lp-v17-continue-title">{book.title}</p>

        {meta !== null ? <p className="lp-v17-continue-meta">{meta}</p> : null}

        {view === 'reading' ? (
          <>
            <div className="lp-v17-continue-progress-row">
              <span className="lp-v17-continue-page">
                {tr('p1.continue.page-of', {
                  page: pageIndex + 1,
                  total: book.pageCount ?? 0
                })}
              </span>
              <span className="lp-v17-continue-percent">{percent}%</span>
            </div>
            <div className="lp-v17-continue-bar" aria-hidden="true">
              <span
                className="lp-v17-continue-bar-fill"
                style={{ width: `${percent}%` }}
              />
            </div>
          </>
        ) : null}

        <div className="lp-v17-continue-actions">
          <Button
            type="button"
            variant="secondary"
            size="secondary"
            trailingIcon="chevron-right"
            data-testid="continue-open"
            onClick={(event) => {
              event.stopPropagation()
              open()
            }}
          >
            {tr('p1.continue.open')}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** 封面：协议 URL + 自定义封面显示变换；失败 / 无封面时用标题渐变兜底（不画首字）。 */
function ContinueCover({ book }: { book: BookItem }): JSX.Element {
  const [failed, setFailed] = useState(false)
  const src = useMemo(() => {
    if (book.coverPath == null && book.coverCustom == null) return null
    return coverSrcWithDisplay(
      window.reader.coverUrl(book.id),
      book.coverCustom ?? undefined
    )
  }, [book.coverPath, book.coverCustom, book.id])

  const gradient = coverGradient(book.title)
  const showImage = src !== null && !failed

  return (
    <div
      className="lp-v17-continue-cover"
      style={
        showImage
          ? undefined
          : {
              backgroundImage: `linear-gradient(150deg, ${gradient.from}, ${gradient.to})`
            }
      }
    >
      {showImage ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : null}
    </div>
  )
}
