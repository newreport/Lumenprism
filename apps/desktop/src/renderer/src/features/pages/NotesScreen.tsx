import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { AnnotationColor, AnnotationKind } from '@reader/core'
import type { AnnotationWithBook } from '../../../../shared/ipc'
import { ANNOTATION_COLORS, ANNOTATION_KINDS } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { t, useT } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { formatDate, formatRelative } from '@/lib/format'
import { SearchField, SegmentedControl } from '@/ui'
import { MobileRowAction } from '../mobile/shell/MobileRowAction'
import { EmptyPanel, PageCard, PageScaffold } from './PageKit'

const COLOR_CLASS: Record<AnnotationColor, string> = {
  yellow: 'bg-c2',
  green: 'bg-c3',
  blue: 'bg-c4',
  pink: 'bg-c1',
  purple: 'bg-c5'
}

type KindFilter = 'all' | AnnotationKind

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

/** 笔记一级页：全部标注 / 摘录卡 / 导出到。 */
export function NotesScreen(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const books = useAppStore((state) => state.books)
  const openBook = useAppStore((state) => state.openBook)
  const pushToast = useAppStore((state) => state.pushToast)
  const view = route.name === 'notes' ? route.view : 'all'
  const [items, setItems] = useState<AnnotationWithBook[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<KindFilter>('all')
  const [color, setColor] = useState<'all' | AnnotationColor>('all')
  const [bookId, setBookId] = useState('all')
  const [chapter, setChapter] = useState('')
  const [exporting, setExporting] = useState<string | null>(null)

  const reload = (): void => {
    setLoading(true)
    setError(null)
    void window.reader.annotations
      .all()
      .then((rows) => setItems(rows))
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setLoading(false))
  }

  useEffect(reload, [])

  const bookMap = useMemo(() => new Map(books.map((book) => [book.id, book])), [books])
  /** 下拉框的书名表只随 items 变化重建；敲搜索词不会重算整张表。 */
  const bookOptions = useMemo(
    () => [...new Map(items.map((item) => [item.bookId, item.bookTitle])).entries()],
    [items]
  )
  const chapters = useMemo(() => {
    const names = new Set<string>()
    for (const item of items) {
      if (bookId === 'all' || item.bookId === bookId) {
        if (item.chapterTitle.trim() !== '') names.add(item.chapterTitle)
      }
    }
    return [...names].slice(0, 80)
  }, [bookId, items])

  /** 搜索词降级为低优先级：输入框立刻回显，整库筛选可以晚一帧。 */
  const deferredQuery = useDeferredValue(query)

  const filtered = useMemo(() => {
    const keyword = deferredQuery.trim().toLowerCase()
    const chapterKey = chapter.trim().toLowerCase()
    return items.filter((item) => {
      if (kind !== 'all' && item.kind !== kind) return false
      if (color !== 'all' && item.color !== color) return false
      if (bookId !== 'all' && item.bookId !== bookId) return false
      if (chapterKey !== '' && !item.chapterTitle.toLowerCase().includes(chapterKey)) return false
      if (keyword === '') return true
      return `${item.bookTitle} ${item.quote} ${item.note} ${item.chapterTitle}`.toLowerCase().includes(keyword)
    })
  }, [bookId, chapter, color, items, kind, deferredQuery])

  /** 导出仍然拿「全部命中」，只有 DOM 挂载走分页。 */
  const [limit, sentinelRef] = usePageLimit(
    filtered.length,
    `${bookId}\u0000${kind}\u0000${color}\u0000${chapter}\u0000${deferredQuery}`
  )
  const visible = filtered.slice(0, limit)

  /** 行组件包了 memo，bookMap 用 ref 喂进去，回调引用才能保持稳定。 */
  const bookMapRef = useRef(bookMap)
  useEffect(() => {
    bookMapRef.current = bookMap
  }, [bookMap])

  const handleJump = useCallback(
    (item: AnnotationWithBook): void => {
      const book = bookMapRef.current.get(item.bookId)
      if (!book) {
        pushToast(t('annotations.book-missing'), 'error')
        return
      }
      void openBook(book)
    },
    [openBook, pushToast]
  )

  const handleMakeCard = useCallback(
    (item: AnnotationWithBook): void => {
      const title = bookMapRef.current.get(item.bookId)?.title ?? item.bookTitle
      void makeExcerpt(item, title).then((ok) => {
        pushToast(ok ? t('p1.notes.card-saved') : t('p1.notes.card-failed'), ok ? 'success' : 'error')
      })
    },
    [pushToast]
  )

  const runAnnotationExport = async (format: 'html' | 'pdf' | 'markdown' | 'json' | 'csv'): Promise<void> => {
    setExporting(format)
    try {
      const result = await window.reader.annotations.export(
        format,
        bookId === 'all' ? undefined : bookId,
        filtered.map((item) => item.id)
      )
      if (result !== null) pushToast(t('annotations.exported', { count: result.count, path: result.path }), 'success')
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : String(cause), 'error')
    } finally {
      setExporting(null)
    }
  }

  const runNotesExport = async (target: 'obsidian' | 'notion'): Promise<void> => {
    setExporting(target)
    try {
      const result =
        target === 'obsidian'
          ? await window.reader.notes.exportToObsidian(bookId === 'all' ? undefined : bookId, filtered.map((item) => item.id))
          : await window.reader.notes.exportToNotion(bookId === 'all' ? undefined : bookId, filtered.map((item) => item.id))
      pushToast(
        target === 'obsidian'
          ? t('annotations.exported', { count: result.count, path: result.location })
          : t('p1.notes.notion-sent', { count: result.count }),
        'success'
      )
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : String(cause), 'error')
    } finally {
      setExporting(null)
    }
  }

  if (view === 'card') return <ExcerptTemplates />

  if (view === 'export') {
    return (
      <PageScaffold
        title={t('notes.sub.export')}
        subtitle={t('p1.notes.export-desc')}
        testid="notes-export-page"
        mobileHead="actions-only"
      >
        <div className="grid gap-4 md:grid-cols-2">
          <ExportCard
            title="Notion"
            body={t('p1.notes.export-notion-body')}
            action={
              <MobileRowAction
                block
                variant="primary"
                size="sm"
                loading={exporting === 'notion'}
                onClick={() => void runNotesExport('notion')}
              >
                {t('p1.notes.export-now')}
              </MobileRowAction>
            }
          />
          <ExportCard
            title="Obsidian"
            body={t('p1.notes.export-obsidian-body')}
            action={
              <div className="lp-m-action-row">
                <MobileRowAction
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    void window.reader.notes
                      .chooseObsidianDir()
                      .then((dir) => {
                        if (dir !== null) pushToast(dir, 'info')
                      })
                      .catch((cause: unknown) =>
                        pushToast(cause instanceof Error ? cause.message : String(cause), 'error')
                      )
                  }
                >
                  {t('p1.notes.choose-dir')}
                </MobileRowAction>
                <MobileRowAction
                  variant="primary"
                  size="sm"
                  loading={exporting === 'obsidian'}
                  onClick={() => void runNotesExport('obsidian')}
                >
                  {t('p1.notes.export-now')}
                </MobileRowAction>
              </div>
            }
          />
          <ExportCard
            title={t('p1.notes.export-file')}
            body={t('p1.notes.export-file-body')}
            action={
              <div className="lp-m-action-grid">
                {(['html', 'pdf', 'markdown', 'json', 'csv'] as const).map((format) => (
                  <MobileRowAction
                    key={format}
                    variant="secondary"
                    size="sm"
                    loading={exporting === format}
                    onClick={() => void runAnnotationExport(format)}
                  >
                    {format.toUpperCase()}
                  </MobileRowAction>
                ))}
              </div>
            }
          />
          <ExportCard
            title={t('p1.notes.export-anki')}
            body={t('p1.notes.export-anki-body')}
            action={
              <MobileRowAction block variant="secondary" size="sm" onClick={() => useAppStore.getState().pushRoute({ name: 'notes', view: 'card' })}>
                {t('p1.notes.open-cards')}
              </MobileRowAction>
            }
          />
        </div>
        <p className="mt-5 rounded-card border-2 border-dashed border-dash bg-cream px-4 py-3 text-footnote leading-relaxed text-ink-500">
          {t('p1.notes.export-warning')}
        </p>
      </PageScaffold>
    )
  }

  return (
    <PageScaffold
      title={t('notes.sub.all')}
      subtitle={t('annotations.total', { count: items.length })}
      testid="notes-page"
      mobileHead="actions-only"
      toolbar={
        <div className="lp-filter-toolbar flex flex-col gap-2 rounded-card border-2 border-ink-900 bg-surface p-3 shadow-hard-sm">
          <div className="lp-filter-row flex flex-wrap items-center gap-2">
            <SearchField
              data-page-search="notes"
              shortcut="Ctrl K"
              value={query}
              onChange={setQuery}
              label={t('annotations.filter-placeholder')}
              clearLabel={t('common.clear')}
              placeholder={t('annotations.filter-placeholder')}
              containerClassName="lp-page-search min-w-[220px] flex-1"
            />
            <select
              value={bookId}
              onChange={(event) => {
                setBookId(event.target.value)
                setChapter('')
              }}
              aria-label={t('annotations.all-books')}
              className="h-9 rounded-pill border-2 border-ink-900 bg-surface px-3 text-callout font-semibold text-ink-700"
            >
              <option value="all">{t('annotations.all-books')}</option>
              {bookOptions.map(([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </select>
            <select
              value={chapter}
              onChange={(event) => setChapter(event.target.value)}
              aria-label={t('p1.notes.chapter')}
              className="h-9 max-w-[220px] rounded-pill border-2 border-ink-900 bg-surface px-3 text-callout font-semibold text-ink-700"
            >
              <option value="">{t('p1.notes.all-chapters')}</option>
              {chapters.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            <span className="text-footnote tabular-nums text-ink-500">
              {t('annotations.shown', { shown: filtered.length, total: items.length })}
            </span>
          </div>
          <div className="lp-filter-row lp-filter-chips flex flex-wrap items-center gap-2">
            <SegmentedControl
              label={t('annotations.all-kinds')}
              size="sm"
              value={kind}
              onChange={setKind}
              options={[
                { value: 'all', label: t('annotations.all-kinds') },
                ...ANNOTATION_KINDS.map((value) => ({ value, label: t(`annotations.kind.${value}`) }))
              ]}
            />
            <div className="lp-color-dots flex items-center gap-2" role="group" aria-label={t('annotations.all-colors')}>
              <FilterDot active={color === 'all'} label={t('annotations.all-colors')} onClick={() => setColor('all')} />
              {ANNOTATION_COLORS.map((value) => (
                <FilterDot
                  key={value}
                  active={color === value}
                  label={t(`annotations.color.${value}`)}
                  color={value}
                  onClick={() => setColor(value)}
                />
              ))}
            </div>
          </div>
        </div>
      }
    >
      {error !== null ? (
        <p className="rounded-card border-2 border-ink-900 bg-c1 px-4 py-3 text-callout font-semibold text-ink-900">{error}</p>
      ) : loading ? (
        <p className="py-16 text-center text-callout text-ink-400">{t('common.loading')}</p>
      ) : filtered.length === 0 ? (
        <EmptyPanel
          title={items.length === 0 ? t('annotations.empty') : t('annotations.no-match')}
          body={t('p1.notes.empty-body')}
        />
      ) : (
        <div className="flex flex-col gap-2.5" data-testid="notes-list">
          {visible.map((item) => (
            <AnnotationRow key={item.id} item={item} onJump={handleJump} onMakeCard={handleMakeCard} />
          ))}
          {visible.length < filtered.length ? (
            <div ref={sentinelRef} className="h-1" aria-hidden="true" />
          ) : null}
        </div>
      )}
    </PageScaffold>
  )
}

/**
 * 单条标注行。memo + `useT()`：筛选结果里有几千条时，只有真正变的那几行重渲染；
 * 切语言时由 `useT()` 自己订阅，不会停在旧文案上。
 */
const AnnotationRow = memo(function AnnotationRow({
  item,
  onJump,
  onMakeCard
}: {
  item: AnnotationWithBook
  onJump: (item: AnnotationWithBook) => void
  onMakeCard: (item: AnnotationWithBook) => void
}): JSX.Element {
  const t = useT()
  const page = item.pageIndex === null ? null : item.pageIndex + 1
  return (
    <PageCard className="p-4" testid="annotation-row">
      <article data-annotation-id={item.id}>
        <div className="flex flex-wrap items-center gap-2 text-footnote text-ink-500">
          <span
            className={cn(
              'rounded-pill border-2 border-ink-900 px-2 py-0.5 font-semibold text-ink-900',
              COLOR_CLASS[item.color]
            )}
          >
            {t(`annotations.kind.${item.kind}`)}
          </span>
          <span className="font-semibold text-ink-900">{item.bookTitle}</span>
          {page !== null ? <span>{t('annotations.page-number', { page })}</span> : null}
          <span>{formatRelative(item.updatedAt)}</span>
          {item.chapterTitle.trim() !== '' ? (
            <span className="truncate text-ink-400">{item.chapterTitle}</span>
          ) : null}
        </div>
        {item.quote.trim() !== '' ? (
          <blockquote className={cn('mt-3 rounded-sub border-l-4 border-ink-900 px-3 py-2 text-body leading-relaxed text-ink-900', COLOR_CLASS[item.color])}>
            {item.quote}
          </blockquote>
        ) : null}
        {item.note.trim() !== '' ? (
          <p className="mt-2 whitespace-pre-wrap text-callout leading-relaxed text-ink-700">{item.note}</p>
        ) : null}
        <div className="lp-note-actions mt-3 flex flex-wrap items-center gap-2">
          <MobileRowAction variant="secondary" size="sm" onClick={() => onJump(item)}>
            {t('annotations.jump')}
          </MobileRowAction>
          <MobileRowAction
            variant="quiet"
            size="sm"
            icon="download"
            onClick={() => onMakeCard(item)}
          >
            {t('p1.notes.make-card')}
          </MobileRowAction>
          <span className="lp-note-date ml-auto text-caption text-ink-400">{formatDate(item.createdAt)}</span>
        </div>
      </article>
    </PageCard>
  )
})

function FilterDot({
  active,
  label,
  color,
  onClick
}: {
  active: boolean
  label: string
  color?: AnnotationColor
  onClick: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'flex h-8 min-w-8 items-center justify-center rounded-pill border-2 px-2 text-caption font-semibold',
        active ? 'border-ink-900 bg-ink-900 text-paper-100' : 'border-ink-900 bg-surface text-ink-700'
      )}
    >
      {color === undefined ? t('common.all') : <span className={cn('h-4 w-4 rounded-full border border-ink-900', COLOR_CLASS[color])} />}
    </button>
  )
}

function ExportCard({ title, body, action }: { title: string; body: string; action: JSX.Element }): JSX.Element {
  return (
    <PageCard className="flex flex-col p-4">
      <p className="text-body font-semibold text-ink-900">{title}</p>
      <p className="mt-1 flex-1 text-callout leading-relaxed text-ink-500">{body}</p>
      <div className="mt-4">{action}</div>
    </PageCard>
  )
}

function ExcerptTemplates(): JSX.Element {
  const pushToast = useAppStore((state) => state.pushToast)
  const templates = [
    { id: 'cream', className: 'bg-cream', quote: t('p1.notes.demo.quote1'), book: t('p1.notes.demo.book'), page: 42 },
    { id: 'sun', className: 'bg-c2', quote: t('p1.notes.demo.quote2'), book: t('p1.notes.demo.book'), page: 7 },
    { id: 'sky', className: 'bg-c4', quote: t('p1.notes.demo.quote3'), book: t('p1.notes.demo.book'), page: 118 }
  ]
  return (
    <PageScaffold
      title={t('p1.notes.card-title')}
      subtitle={t('p1.notes.card-desc')}
      testid="notes-card-page"
      mobileHead="actions-only"
    >
      <div className="grid gap-5 md:grid-cols-3">
        {templates.map((template) => (
          <div key={template.id} className="flex flex-col gap-3">
            <div className={cn('aspect-[3/4] rounded-card border-2 border-ink-900 p-5 shadow-hard', template.className)}>
              <p className="text-caption font-semibold tracking-caption text-ink-500">{template.book}</p>
              <p className="mt-8 text-title-2 leading-snug text-ink-900">“{template.quote}”</p>
              <p className="mt-auto pt-8 text-footnote font-semibold text-ink-500">
                {t('annotations.page-number', { page: template.page })} · {t('p1.notes.card-signature')}
              </p>
            </div>
            <MobileRowAction
              block
              variant="secondary"
              size="sm"
              onClick={() => {
                pushToast(t('p1.notes.card-hint'), 'info')
              }}
            >
              {t('p1.notes.preview-template')}
            </MobileRowAction>
          </div>
        ))}
      </div>
      <p className="mt-6 rounded-card border-2 border-dashed border-dash bg-cream px-4 py-3 text-callout leading-relaxed text-ink-500">
        {t('p1.notes.card-help')}
      </p>
    </PageScaffold>
  )
}

/**
 * 摘录卡：900×1200 画布，纸白底 + 墨线 + 色块。
 * 先写剪贴板，失败再落 PNG；两条路径都返回真实结果，不假装成功。
 */
async function makeExcerpt(item: AnnotationWithBook, bookTitle: string): Promise<boolean> {
  const canvas = document.createElement('canvas')
  canvas.width = 900
  canvas.height = 1200
  const ctx = canvas.getContext('2d')
  if (ctx === null) return false
  ctx.fillStyle = '#F7F1E3'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.strokeStyle = '#201D1A'
  ctx.lineWidth = 8
  ctx.strokeRect(28, 28, canvas.width - 56, canvas.height - 56)
  ctx.fillStyle = '#FF6B6B'
  ctx.fillRect(56, 56, 170, 34)
  ctx.fillStyle = '#201D1A'
  ctx.font = 'bold 26px "Microsoft YaHei", sans-serif'
  ctx.fillText(bookTitle.slice(0, 30), 56, 150)
  ctx.font = 'bold 46px "Microsoft YaHei", sans-serif'
  const quote = item.quote.trim() === '' ? item.note.trim() : item.quote.trim()
  const lines = wrapText(ctx, `“${quote.slice(0, 220)}”`, 760)
  let y = 280
  for (const line of lines.slice(0, 12)) {
    ctx.fillText(line, 56, y)
    y += 68
  }
  ctx.font = '26px "Microsoft YaHei", sans-serif'
  ctx.fillStyle = '#6B635C'
  const page =
    item.pageIndex === null ? '' : `${t('annotations.page-number', { page: item.pageIndex + 1 })} · `
  ctx.fillText(`${page}${formatDate(item.createdAt)} · ${t('p1.notes.card-signature')}`, 56, 1100)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (blob === null) return false
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write !== undefined) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      return true
    }
  } catch {
    // 剪贴板被系统策略拒绝时继续走下载
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `excerpt-${item.id.slice(0, 8)}.png`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 4000)
  return true
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = []
  let current = ''
  for (const char of text) {
    const next = current + char
    if (ctx.measureText(next).width > maxWidth && current !== '') {
      lines.push(current)
      current = char
    } else {
      current = next
    }
  }
  if (current !== '') lines.push(current)
  return lines
}

