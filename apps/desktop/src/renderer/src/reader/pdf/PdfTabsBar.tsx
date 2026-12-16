import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BookItem } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { Icon, IconButton, SearchField } from '@/ui'
import { t } from '@/lib/i18n'

/**
 * PDF 多标签（T44）。
 *
 * 设计取舍：
 *  - 标签只存 `bookId` 顺序，页码不单独存 —— 切走前 `saveNow()` 会把当前页
 *    写进这本书自己的进度，回来时 `openBook(..., 'progress')` 自然落在原页；
 *  - 列表放 localStorage：应用重启后再打开任一 PDF，上次的标签还在；
 *  - 切换复用 `openBook`，不新造会话通道；`ReaderShell key=book.id` 会重挂载，
 *    所以切之前必须先把进度落盘。
 */

const TABS_KEY = 'lumen.pdf.tabs.v1'
const TABS_MAX = 12

function loadTabIds(): string[] {
  try {
    const raw = window.localStorage.getItem(TABS_KEY)
    if (raw === null) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0).slice(0, TABS_MAX)
  } catch {
    return []
  }
}

function saveTabIds(ids: string[]): void {
  try {
    window.localStorage.setItem(TABS_KEY, JSON.stringify(ids.slice(0, TABS_MAX)))
  } catch {
    // 隐私模式 / 配额满：标签是增强能力，不能因此影响阅读
  }
}

export function PdfTabsBar({
  bookId,
  chrome,
  saveNow,
  onExit
}: {
  bookId: string
  chrome: boolean
  saveNow(): Promise<void>
  onExit(): void
}): JSX.Element {
  const books = useAppStore((state) => state.books)
  const openBook = useAppStore((state) => state.openBook)
  const pushToast = useAppStore((state) => state.pushToast)
  const [tabIds, setTabIds] = useState<string[]>(loadTabIds)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const dragId = useRef<string | null>(null)
  const pickerRef = useRef<HTMLDivElement | null>(null)

  // 当前书始终在标签列表里；首次打开时补到末尾。
  useEffect(() => {
    setTabIds((previous) => {
      if (previous.includes(bookId)) return previous
      const next = [...previous, bookId].slice(-TABS_MAX)
      saveTabIds(next)
      return next
    })
  }, [bookId])

  const byId = useMemo(() => new Map(books.map((book) => [book.id, book])), [books])

  const pdfBooks = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return books
      .filter((book) => book.format === 'pdf')
      .filter((book) => keyword.length === 0 || book.title.toLowerCase().includes(keyword))
      .slice(0, 80)
  }, [books, query])

  const commit = useCallback((next: string[]) => {
    const clean = next.slice(0, TABS_MAX)
    setTabIds(clean)
    saveTabIds(clean)
  }, [])

  const switchTo = useCallback(
    async (target: BookItem) => {
      if (busy || target.id === bookId) return
      setBusy(true)
      try {
        await saveNow()
        const ok = await openBook(target, 'progress')
        if (!ok) pushToast(t('pdf.tabs.switch-failed'), 'error')
      } finally {
        setBusy(false)
        setPickerOpen(false)
        setQuery('')
      }
    },
    [bookId, busy, openBook, pushToast, saveNow]
  )

  const closeTab = useCallback(
    async (targetId: string) => {
      const next = tabIds.filter((id) => id !== targetId)
      commit(next)
      if (targetId !== bookId) return
      // 关掉当前标签：优先切到右侧邻居，其次左侧；一个不剩就退出阅读器。
      const index = tabIds.indexOf(targetId)
      const fallbackId = tabIds[index + 1] ?? tabIds[index - 1]
      const fallback = fallbackId === undefined ? undefined : byId.get(fallbackId)
      if (fallback === undefined) {
        await saveNow()
        onExit()
        return
      }
      await switchTo(fallback)
    },
    [bookId, byId, commit, onExit, saveNow, switchTo, tabIds]
  )

  // 点空白关选择器（与全屏浮层一致：不抢焦点、不做路由）
  useEffect(() => {
    if (!pickerOpen) return
    const onPointerDown = (event: PointerEvent): void => {
      const node = pickerRef.current
      if (node !== null && event.target instanceof Node && !node.contains(event.target)) {
        setPickerOpen(false)
        setQuery('')
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [pickerOpen])

  return (
    <div
      data-testid="pdf-tabs"
      data-active-tab={bookId}
      className={cn(
        'relative z-20 flex h-10 shrink-0 items-center gap-1 border-b-2 border-ink-900 bg-surface px-3 text-ink-900',
        !chrome && 'hidden'
      )}
    >
      <div role="tablist" aria-label={t('pdf.tabs.aria')} className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {tabIds.map((id) => {
          const book = byId.get(id)
          const active = id === bookId
          return (
            <div
              key={id}
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              data-testid={`pdf-tab-${id}`}
              data-active={active ? 'true' : 'false'}
              draggable
              onDragStart={() => {
                dragId.current = id
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault()
                const from = dragId.current
                dragId.current = null
                if (from === null || from === id) return
                const next = tabIds.filter((item) => item !== from)
                const at = next.indexOf(id)
                next.splice(Math.max(0, at), 0, from)
                commit(next)
              }}
              onClick={() => {
                if (book !== undefined) void switchTo(book)
              }}
              className={cn(
                'group flex h-8 max-w-[220px] min-w-[92px] shrink-0 cursor-default items-center gap-1.5 rounded-pill border-2 px-2.5 text-caption font-semibold transition-colors',
                active
                  ? 'border-ink-900 bg-accent text-accent-contrast'
                  : 'border-transparent bg-cream text-ink-700 hover:border-ink-900 hover:text-ink-900'
              )}
              title={book?.title ?? id}
            >
              <span className="min-w-0 flex-1 truncate">{book?.title ?? id}</span>
              <button
                type="button"
                aria-label={t('pdf.tabs.close')}
                data-testid={`pdf-tab-close-${id}`}
                onClick={(event) => {
                  event.stopPropagation()
                  void closeTab(id)
                }}
                className={cn(
                  'flex h-4 w-4 shrink-0 items-center justify-center rounded-pill text-callout font-semibold leading-none',
                  active ? 'text-accent-contrast hover:bg-ink-900/20' : 'text-ink-500 hover:bg-surface hover:text-ink-900'
                )}
              >
                {/* 桌面保留乘号字形；手机树换 SVG，避免缺字形方框。 */}
                <span aria-hidden className="lp-tab-close-text">
                  ×
                </span>
                <Icon name="close" size={16} aria-hidden className="lp-tab-close-icon hidden" />
              </button>
            </div>
          )
        })}
      </div>

      <div ref={pickerRef} className="relative shrink-0">
        <IconButton
          icon="plus"
          label={t('pdf.tabs.add')}
          size="sm"
          variant="solid"
          active={pickerOpen}
          data-testid="pdf-tab-add"
          onClick={() => {
            setPickerOpen((open) => !open)
            setQuery('')
          }}
        />

        {pickerOpen ? (
          <div
            data-testid="pdf-tab-picker"
            className="absolute right-0 top-10 z-40 w-[320px] overflow-hidden rounded-card border-2 border-ink-900 bg-surface text-ink-900 shadow-hard"
          >
            <div className="border-b-2 border-ink-900 p-2">
              <SearchField
                value={query}
                onChange={setQuery}
                label={t('pdf.tabs.search')}
                clearLabel={t('common.clear')}
                placeholder={t('pdf.tabs.search')}
                autoFocus
              />
            </div>
            <div className="max-h-[320px] overflow-y-auto p-1">
              {pdfBooks.length === 0 ? (
                <p className="px-3 py-6 text-center text-callout text-ink-500">{t('pdf.tabs.empty')}</p>
              ) : (
                pdfBooks.map((book) => (
                  <button
                    key={book.id}
                    type="button"
                    data-testid={`pdf-tab-picker-item-${book.id}`}
                    disabled={busy}
                    onClick={() => void switchTo(book)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-pill px-2.5 py-2 text-left text-callout font-semibold transition-colors',
                      book.id === bookId
                        ? 'bg-accent text-accent-contrast'
                        : 'text-ink-700 hover:bg-cream hover:text-ink-900'
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{book.title}</span>
                    {book.id === bookId ? (
                      <span className="shrink-0 text-caption">{t('pdf.tabs.current')}</span>
                    ) : null}
                  </button>
                ))
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
