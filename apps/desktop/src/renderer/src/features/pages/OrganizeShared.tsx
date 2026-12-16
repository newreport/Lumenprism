import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { BookItem, BookKind } from '@reader/core'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { useAppStore } from '@/store/appStore'
import { useLayoutTier } from '@/lib/useLayoutTier'
import { Icon, SearchField, SegmentedControl, Select } from '@/ui'
import { MobileRowAction } from '../mobile/shell/MobileRowAction'
import { BookPoster, PageCard } from './PageKit'

/** 一本书是否直接带这个标签（子标签的成员由 TagPanel 的计数自行汇总）。 */
export function hasTag(book: BookItem, tagId: string): boolean {
  return book.tagIds.includes(tagId)
}

type KindFilter = 'all' | BookKind

const CANDIDATE_ROW_HEIGHT = 58

/** 与 ContinueScreen 同形的分页：首屏只挂一页，滚到底再追加一页。 */
const PAGE_SIZE = 60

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

/**
 * 候选书搜索串的归一化缓存（与 `libraryView.searchTextOf` 同形）。
 * 4k 本书每敲一键只做 includes，不再对整库重复 toLocaleLowerCase；
 * 书对象被替换后 WeakMap 自动释放旧值。
 */
const candidateTextCache = new WeakMap<BookItem, { title: string; author: string | null; text: string }>()

function candidateTextOf(book: BookItem): string {
  const cached = candidateTextCache.get(book)
  if (cached !== undefined && cached.title === book.title && cached.author === book.author) {
    return cached.text
  }
  const text = `${book.title} ${book.author ?? ''}`.toLocaleLowerCase()
  candidateTextCache.set(book, { title: book.title, author: book.author, text })
  return text
}

/**
 * 整理页右栏的新增书籍模块。
 *
 * 默认折叠为一条紧凑的虚线「添加书籍」入口（与页头操作、空态 CTA 共用同一
 * openAdd 回调），展开后是书源 / 类型 / 名称三个筛选 + 虚拟候选列表。
 * 候选列表用虚拟滚动，4,132 本也只挂视口附近的几十行；勾选态只用一个 Set，
 * 筛选结果 useMemo 不依赖 picked，勾一本不会重算全库。
 */
export function AddBooksPanel({
  books,
  memberIds,
  resetKey,
  open,
  onOpenChange,
  onConfirm,
  panelRef
}: {
  books: BookItem[]
  memberIds: ReadonlySet<string>
  resetKey: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (ids: string[]) => void
  panelRef: RefObject<HTMLDivElement>
}): JSX.Element {
  // 手机整理页候选书行字号收口（mobile-workbench.css 限定 .lp-m-org-subpages）；
  // 桌面不追加类名。
  const mobile = useLayoutTier() !== 'expanded'
  const sources = useAppStore((state) => state.sources)
  const [sourceId, setSourceId] = useState('all')
  const [kind, setKind] = useState<KindFilter>('all')
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const sourceOptions = useMemo(
    () => [
      { value: 'all', label: t('organize.add.all-sources') },
      ...sources.map((source) => ({ value: source.id, label: source.label }))
    ],
    [sources]
  )

  const visible = useMemo(() => {
    const needle = deferredQuery.trim().toLocaleLowerCase()
    return books.filter((book) => {
      if (memberIds.has(book.id)) return false
      if (sourceId !== 'all' && book.sourceId !== sourceId) return false
      if (kind !== 'all' && book.kind !== kind) return false
      if (needle.length === 0) return true
      return candidateTextOf(book).includes(needle)
    })
  }, [books, memberIds, sourceId, kind, deferredQuery])

  const virtualizer = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => CANDIDATE_ROW_HEIGHT,
    overscan: 8,
    getItemKey: (index) => visible[index]?.id ?? index
  })

  useEffect(() => {
    setPicked(new Set())
  }, [resetKey, memberIds])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
  }, [sourceId, kind, query])

  useEffect(() => {
    virtualizer.measure()
  }, [virtualizer, visible.length])

  const togglePicked = (bookId: string): void => {
    setPicked((current) => {
      const next = new Set(current)
      if (next.has(bookId)) next.delete(bookId)
      else next.add(bookId)
      return next
    })
  }

  const confirm = (): void => {
    if (picked.size === 0) return
    onConfirm([...picked])
    setPicked(new Set())
  }

  // 折叠态：只保留一条紧凑入口，不再常驻展开的大面板；点击展开候选浏览器。
  if (!open) {
    return (
      <div ref={panelRef} data-testid="organize-add-panel" className="scroll-mt-6">
        <button
          type="button"
          onClick={() => onOpenChange(true)}
          aria-expanded={false}
          className="flex w-full items-center justify-center gap-2 rounded-card border-2 border-dashed border-dash px-4 py-4 text-callout font-semibold text-ink-700 transition-colors hover:border-ink-900 hover:bg-cream focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Icon name="plus" size={16} aria-hidden="true" />
          {t('organize.add.action')}
        </button>
      </div>
    )
  }

  return (
    <div ref={panelRef} data-testid="organize-add-panel" className="scroll-mt-6">
      <PageCard className="min-w-0 p-card">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-title-2 tracking-tight text-ink-900">
              {t('organize.add.title')}
            </h2>
            <p className="mt-1 text-callout text-ink-500">{t('organize.add.desc')}</p>
          </div>
          <MobileRowAction
            variant="quiet"
            size="sm"
            aria-expanded={open}
            onClick={() => onOpenChange(false)}
          >
            {t('common.collapse')}
          </MobileRowAction>
        </div>

        {open ? (
          <>
            <div className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <Select
                label={t('organize.add.source')}
                value={sourceId}
                onChange={setSourceId}
                options={sourceOptions}
                data-testid="organize-add-source"
              />
              <SegmentedControl
                value={kind}
                options={[
                  { value: 'all', label: t('shelf.kind.all') },
                  { value: 'novel', label: t('shelf.kind.novel') },
                  { value: 'comic', label: t('shelf.kind.comic') },
                  { value: 'unsupported', label: t('shelf.kind.unsupported') }
                ]}
                onChange={setKind}
                label={t('organize.add.kind')}
                size="sm"
                testId="organize-add-kind"
              />
            </div>
            <SearchField
              data-page-search="organize"
              shortcut="Ctrl K"
              value={query}
              onChange={setQuery}
              label={t('organize.add.search')}
              clearLabel={t('common.clear')}
              placeholder={t('organize.add.search')}
              containerClassName="mt-2"
            />

            <div className="lp-org-confirm-row mt-3 flex items-center justify-between gap-3">
              <p className="text-callout text-ink-500">
                {visible.length === 0
                  ? t('organize.add.none')
                  : t('organize.add.available', { count: visible.length })}
              </p>
              <MobileRowAction block variant="primary" size="sm" disabled={picked.size === 0} onClick={confirm}>
                {t('organize.add.confirm', { count: picked.size })}
              </MobileRowAction>
            </div>

            {visible.length === 0 ? (
              <div className="mt-3 rounded-card border-2 border-dashed border-dash px-4 py-8 text-center text-callout text-ink-500">
                {t('organize.add.none')}
              </div>
            ) : (
              <div
                ref={scrollRef}
                data-lp-scroll
                data-testid="organize-add-candidates"
                className="lp-scroll mt-2 max-h-[46vh] min-h-[180px] overflow-y-auto pr-1"
              >
                <div style={{ position: 'relative', height: virtualizer.getTotalSize() }}>
                  {virtualizer.getVirtualItems().map((row) => {
                    const book = visible[row.index]
                    if (book === undefined) return null
                    const checked = picked.has(book.id)
                    return (
                      <div
                        key={row.key}
                        style={{
                          position: 'absolute',
                          left: 0,
                          right: 0,
                          top: 0,
                          height: row.size,
                          transform: `translateY(${row.start}px)`
                        }}
                      >
                        <button
                          type="button"
                          data-organize-candidate={book.id}
                          aria-pressed={checked}
                          onClick={() => togglePicked(book.id)}
                          className={cn(
                            'flex h-[54px] w-full items-center gap-3 rounded-control border-2 px-2 text-left transition-colors',
                            checked
                              ? 'border-accent bg-accent-soft text-accent-deep'
                              : 'border-transparent hover:border-ink-900 hover:bg-cream'
                          )}
                        >
                          <span
                            className={cn(
                              'grid h-5 w-5 shrink-0 place-items-center rounded-control border-2 border-ink-900 text-caption font-black',
                              checked ? 'bg-accent text-accent-contrast' : 'bg-surface'
                            )}
                            aria-hidden="true"
                          >
                            {checked ? '✓' : ''}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span
                              className={cn(
                                'block truncate text-callout font-semibold text-ink-900',
                                mobile && 'lp-book-candidate-title'
                              )}
                            >
                              {book.title}
                            </span>
                            <span
                              className={cn(
                                'block truncate text-footnote text-ink-400',
                                mobile && 'lp-book-candidate-meta'
                              )}
                            >
                              {book.author ?? '—'} · {book.format.toUpperCase()}
                            </span>
                          </span>
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </>
        ) : null}
      </PageCard>
    </div>
  )
}

export function MembersGrid({
  books,
  mode,
  onAdd,
  onRemove
}: {
  books: BookItem[]
  mode: 'tag' | 'collection'
  /** 唯一添加入口回调：空态 CTA 与页头操作共用。 */
  onAdd: () => void
  /** 移除单个成员（只解除标签/合集关系，不删文件）；不传则不显示移除控件。 */
  onRemove?: (book: BookItem) => void
}): JSX.Element {
  /** 成员集合变了才回到第一页；只是进度回写导致 books 换引用时不折叠列表。 */
  const memberKey = useMemo(() => books.map((book) => book.id).join(','), [books])
  const [limit, sentinelRef] = usePageLimit(books.length, memberKey)
  const visible = books.slice(0, limit)

  return (
    <PageCard className="min-w-0 p-card">
      {books.length === 0 ? (
        <div className="rounded-card border-2 border-dashed border-dash px-6 py-14 text-center">
          <p className="text-body font-semibold text-ink-900">{t('organize.empty.title')}</p>
          <p className="mt-1 text-callout text-ink-500">{t('organize.empty.desc')}</p>
          <MobileRowAction block variant="primary" className="mt-4" onClick={onAdd}>
            {t('organize.add.action')}
          </MobileRowAction>
        </div>
      ) : (
        <>
          {/* 计数行不再放重复的「添加书籍」按钮：唯一入口在页头操作（空态时为下方 CTA）。 */}
          <div className="lp-org-member-head mb-3 flex items-center justify-between gap-3">
            <p className="text-callout text-ink-500">
              {mode === 'tag'
                ? t('organize.count.tag', { count: books.length })
                : t('organize.count.collection', { count: books.length })}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3 xl:grid-cols-5">
            {visible.map((book) => (
              <BookPoster
                key={book.id}
                book={book}
                onRemove={onRemove}
                removeLabel={t('organize.member.remove-aria', { title: book.title })}
              />
            ))}
          </div>
          {visible.length < books.length ? (
            <p className="mt-4 text-center text-footnote text-ink-500">
              {t('p1.continue.shown', { shown: visible.length, total: books.length })}
            </p>
          ) : null}
          {visible.length < books.length ? (
            <div ref={sentinelRef} className="h-1" aria-hidden="true" />
          ) : null}
        </>
      )}
    </PageCard>
  )
}
