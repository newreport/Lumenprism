import { useEffect, useMemo, useState } from 'react'
import type { AnnotationWithBook } from '../../../../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { useT } from '@/lib/i18n'
import { formatDate, formatRelative } from '@/lib/format'
import { Button, Icon } from '@/ui'
import type {
  TouchHeaderComponent,
  TouchSubTabsComponent,
  TouchScrollMemory
} from '../../types'


type NotesView = 'all' | 'card' | 'export'

const NOTES_VIEWS: readonly NotesView[] = ['all', 'card', 'export']

/** 首屏只挂一页，点「加载更多」追加，避免几千条标注一次渲染撑爆 scrollHeight。 */
const PAGE_SIZE = 30

interface BookNoteGroup {
  bookId: string
  title: string
  count: number
  summary: string
}

function excerptOf(item: AnnotationWithBook): string {
  const quote = item.quote.trim()
  if (quote !== '') return quote
  return item.note.trim()
}

/**
 * 笔记屏（第十七批从零重建，不再共用桌面 NotesScreen）。
 *
 * - all：按日期分组的时间线，每行 ≥44，书名单行省略，点行跳书；
 * - card：按书聚合的卡片（封面 / 书名 / 条数 / 摘要）；
 * - export：导出入口整宽按钮行，能力与桌面 NotesScreen 一致
 *   （HTML/PDF/Markdown/JSON/CSV、Notion、Obsidian 目录选择）。
 */


export function useTouchNotesModel(useScrollMemory: TouchScrollMemory) {
  const t = useT()
  const route = useAppStore((state) => state.route)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const books = useAppStore((state) => state.books)
  const openBook = useAppStore((state) => state.openBook)
  const pushToast = useAppStore((state) => state.pushToast)

  const routeView = route.name === 'notes' ? route.view : 'all'
  const view: NotesView = NOTES_VIEWS.includes(routeView as NotesView)
    ? (routeView as NotesView)
    : 'all'

  const [items, setItems] = useState<AnnotationWithBook[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [exporting, setExporting] = useState<string | null>(null)

  const scrollRef = useScrollMemory<HTMLDivElement>(`notes:${view}`)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    void window.reader.annotations
      .all()
      .then((rows) => {
        if (!cancelled) setItems(rows)
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    setLimit(PAGE_SIZE)
  }, [view])

  const bookMap = useMemo(() => new Map(books.map((book) => [book.id, book])), [books])

  const sorted = useMemo(
    () =>
      [...items].sort((a, b) => {
        const ta = a.updatedAt ?? a.createdAt ?? 0
        const tb = b.updatedAt ?? b.createdAt ?? 0
        return tb - ta
      }),
    [items]
  )

  const visible = useMemo(() => sorted.slice(0, limit), [sorted, limit])

  /** 时间线按「日期」分组；分组只基于当前挂载的一页，加载更多后自然合并。 */
  const dayGroups = useMemo(() => {
    const map = new Map<string, AnnotationWithBook[]>()
    for (const item of visible) {
      const day = formatDate(item.updatedAt ?? item.createdAt)
      const list = map.get(day)
      if (list !== undefined) list.push(item)
      else map.set(day, [item])
    }
    return [...map.entries()]
  }, [visible])

  const bookGroups = useMemo<BookNoteGroup[]>(() => {
    const map = new Map<string, BookNoteGroup>()
    for (const item of sorted) {
      const summary = excerptOf(item)
      const existing = map.get(item.bookId)
      if (existing !== undefined) {
        existing.count += 1
        if (existing.summary === '' && summary !== '') existing.summary = summary
      } else {
        map.set(item.bookId, {
          bookId: item.bookId,
          title: item.bookTitle,
          count: 1,
          summary
        })
      }
    }
    return [...map.values()]
  }, [sorted])

  const jumpToBook = (item: AnnotationWithBook): void => {
    const book = bookMap.get(item.bookId)
    if (book === undefined) {
      pushToast(t('annotations.book-missing'), 'error')
      return
    }
    void openBook(book)
  }

  const openBookById = (bookId: string): void => {
    const book = bookMap.get(bookId)
    if (book === undefined) {
      pushToast(t('annotations.book-missing'), 'error')
      return
    }
    void openBook(book)
  }

  const runAnnotationExport = async (format: 'html' | 'pdf' | 'markdown' | 'json' | 'csv'): Promise<void> => {
    setExporting(format)
    try {
      const result = await window.reader.annotations.export(
        format,
        undefined,
        items.map((item) => item.id)
      )
      if (result !== null) {
        pushToast(t('annotations.exported', { count: result.count, path: result.path }), 'success')
      }
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : String(cause), 'error')
    } finally {
      setExporting(null)
    }
  }

  const runNotesExport = async (target: 'obsidian' | 'notion'): Promise<void> => {
    setExporting(target)
    try {
      const ids = items.map((item) => item.id)
      if (target === 'obsidian') {
        const result = await window.reader.notes.exportToObsidian(undefined, ids)
        pushToast(
          t('annotations.exported', { count: result.count, path: result.location }),
          'success'
        )
      } else {
        const result = await window.reader.notes.exportToNotion(undefined, ids)
        pushToast(t('p1.notes.notion-sent', { count: result.count }), 'success')
      }
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : String(cause), 'error')
    } finally {
      setExporting(null)
    }
  }

  const chooseObsidianDir = (): void => {
    void window.reader.notes
      .chooseObsidianDir()
      .then((dir) => {
        if (dir !== null) pushToast(dir, 'info')
      })
      .catch((cause: unknown) => {
        pushToast(cause instanceof Error ? cause.message : String(cause), 'error')
      })
  }


  return {
    items,
    setItems,
    loading,
    setLoading,
    error,
    setError,
    limit,
    setLimit,
    exporting,
    setExporting,
    t,
    route,
    pushRoute,
    books,
    openBook,
    pushToast,
    routeView,
    view,
    scrollRef,
    bookMap,
    sorted,
    visible,
    dayGroups,
    bookGroups,
    jumpToBook,
    openBookById,
    runAnnotationExport,
    runNotesExport,
    chooseObsidianDir,
  }
}

export type useTouchNotesModelType = ReturnType<typeof useTouchNotesModel>


interface TouchNotesHeaderProps {
  model: useTouchNotesModelType
  Header: TouchHeaderComponent
  SubTabs: TouchSubTabsComponent
  tabsTestId: string
}

export function TouchNotesHeader({ model, Header, SubTabs, tabsTestId }: TouchNotesHeaderProps): JSX.Element {
  const { t, items, view, pushRoute } = model
  return (
    <>
      <Header
        title={t('shell.rail.notes')}
        count={items.length}
        testid="mobile-notes-header"
      />
      <SubTabs
        label={t('shell.rail.notes')}
        testId={tabsTestId}
        value={view}
        onChange={(next) => pushRoute({ name: 'notes', view: next })}
        options={[
          { value: 'all', label: t('notes.sub.all') },
          { value: 'card', label: t('notes.sub.card') },
          { value: 'export', label: t('notes.sub.export') }
        ]}
      />
    </>
  )
}


interface TouchNotesBodyProps {
  model: useTouchNotesModelType
}

export function TouchNotesBody({ model }: TouchNotesBodyProps): JSX.Element {
  const { loading, t, error, items, view, dayGroups, jumpToBook, visible, sorted, setLimit, bookGroups, bookMap, openBookById, exporting, runNotesExport, chooseObsidianDir, runAnnotationExport, pushRoute } = model
  return (
    <>
        {loading ? (
          <p className="lp-v17-empty" data-testid="notes-loading">
            {t('common.loading')}
          </p>
        ) : error !== null ? (
          <p className="lp-v17-empty" data-testid="notes-error">
            {error}
          </p>
        ) : items.length === 0 ? (
          <div className="lp-v17-empty" data-testid="notes-empty">
            <p className="lp-v17-notes-empty-title">{t('annotations.empty')}</p>
            <p className="lp-v17-notes-empty-body">{t('p1.notes.empty-body')}</p>
          </div>
        ) : view === 'all' ? (
          <div className="lp-v17-notes-timeline" data-testid="notes-timeline">
            {dayGroups.map(([day, dayItems]) => (
              <section key={day} className="lp-v17-notes-day">
                <h3 className="lp-v17-notes-day-title">{day}</h3>
                <div className="lp-v17-notes-day-list">
                  {dayItems.map((item) => {
                    const excerpt = excerptOf(item)
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className="lp-v17-note-row"
                        data-annotation-id={item.id}
                        onClick={() => jumpToBook(item)}
                      >
                        <span className="lp-v17-note-row-main">
                          <span className="lp-v17-note-row-top">
                            <span className="lp-v17-note-row-book">{item.bookTitle}</span>
                            <span className="lp-v17-note-row-time">
                              {formatRelative(item.updatedAt ?? item.createdAt)}
                            </span>
                          </span>
                          <span className="lp-v17-note-row-excerpt">
                            {excerpt !== '' ? excerpt : t('annotations.no-quote')}
                          </span>
                        </span>
                        <Icon name="chevron-right" size={20} className="lp-v17-note-row-chevron" />
                      </button>
                    )
                  })}
                </div>
              </section>
            ))}
            {visible.length < sorted.length ? (
              <Button
                variant="secondary"
                size="secondary"
                fullWidth
                className="lp-v17-notes-load-more"
                onClick={() => setLimit((current) => current + PAGE_SIZE)}
              >
                {t('common.show-all')}
              </Button>
            ) : null}
          </div>
        ) : view === 'card' ? (
          <div className="lp-v17-notes-cards" data-testid="notes-book-cards">
            {bookGroups.map((group) => {
              const book = bookMap.get(group.bookId)
              const hasCover = book?.coverPath != null
              return (
                <button
                  key={group.bookId}
                  type="button"
                  className="lp-v17-note-book-card"
                  data-testid="notes-book-card"
                  data-book-id={group.bookId}
                  onClick={() => openBookById(group.bookId)}
                >
                  <span className="lp-v17-note-book-cover" aria-hidden="true">
                    {hasCover ? (
                      <img
                        src={window.reader.coverUrl(group.bookId)}
                        alt=""
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <Icon name="book" size={20} />
                    )}
                  </span>
                  <span className="lp-v17-note-book-info">
                    <span className="lp-v17-note-book-title">{group.title}</span>
                    <span className="lp-v17-note-book-count">
                      {t('annotations.total', { count: group.count })}
                    </span>
                    <span className="lp-v17-note-book-summary">
                      {group.summary !== '' ? group.summary : t('annotations.no-quote')}
                    </span>
                  </span>
                  <Icon name="chevron-right" size={20} className="lp-v17-note-book-chevron" />
                </button>
              )
            })}
          </div>
        ) : (
          <div className="lp-v17-export" data-testid="notes-export">
            <p className="lp-v17-export-desc">{t('p1.notes.export-desc')}</p>

            <section className="lp-v17-export-card">
              <h3 className="lp-v17-export-title">Notion</h3>
              <p className="lp-v17-export-body">{t('p1.notes.export-notion-body')}</p>
              <Button
                variant="primary"
                size="primary"
                fullWidth
                loading={exporting === 'notion'}
                onClick={() => void runNotesExport('notion')}
              >
                {t('p1.notes.export-now')}
              </Button>
            </section>

            <section className="lp-v17-export-card">
              <h3 className="lp-v17-export-title">Obsidian</h3>
              <p className="lp-v17-export-body">{t('p1.notes.export-obsidian-body')}</p>
              <div className="lp-v17-export-actions">
                <Button
                  variant="secondary"
                  size="secondary"
                  fullWidth
                  onClick={chooseObsidianDir}
                >
                  {t('p1.notes.choose-dir')}
                </Button>
                <Button
                  variant="primary"
                  size="primary"
                  fullWidth
                  loading={exporting === 'obsidian'}
                  onClick={() => void runNotesExport('obsidian')}
                >
                  {t('p1.notes.export-now')}
                </Button>
              </div>
            </section>

            <section className="lp-v17-export-card">
              <h3 className="lp-v17-export-title">{t('p1.notes.export-file')}</h3>
              <p className="lp-v17-export-body">{t('p1.notes.export-file-body')}</p>
              <div className="lp-v17-export-formats">
                {(['html', 'pdf', 'markdown', 'json', 'csv'] as const).map((format) => (
                  <Button
                    key={format}
                    variant="secondary"
                    size="secondary"
                    fullWidth
                    loading={exporting === format}
                    onClick={() => void runAnnotationExport(format)}
                  >
                    {format.toUpperCase()}
                  </Button>
                ))}
              </div>
            </section>

            <section className="lp-v17-export-card">
              <h3 className="lp-v17-export-title">{t('p1.notes.export-anki')}</h3>
              <p className="lp-v17-export-body">{t('p1.notes.export-anki-body')}</p>
              <Button
                variant="secondary"
                size="secondary"
                fullWidth
                onClick={() => pushRoute({ name: 'notes', view: 'card' })}
              >
                {t('p1.notes.open-cards')}
              </Button>
            </section>

            <p className="lp-v17-export-warning">{t('p1.notes.export-warning')}</p>
          </div>
        )}
    </>
  )
}

