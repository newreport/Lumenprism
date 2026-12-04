import { useEffect, useRef, useState } from 'react'
import type { BookItem } from '@reader/core'
import { cn } from '@/lib/cn'
import { coverGradient } from '@/lib/format'
import { coverSrcWithDisplay } from '@/lib/coverDisplay'
import { ensureBookCover } from '@/lib/coverQueue'
function SpineBook({
  book,
  coverSrc,
  hasCover,
  scale,
  selected,
  selectMode,
  tabIndex = 0,
  onOpen,
  onMenu
}: {
  book: BookItem
  coverSrc: string | null
  hasCover: boolean
  scale: number
  selected: boolean
  selectMode: boolean
  tabIndex?: number
  onOpen(book: BookItem): void
  onMenu(book: BookItem, x: number, y: number): void
}): JSX.Element {
  const ref = useRef<HTMLButtonElement | null>(null)
  let hash = 0
  for (let index = 0; index < book.title.length; index += 1) {
    hash = (hash * 31 + book.title.charCodeAt(index)) >>> 0
  }
  const gradient = coverGradient(book.title)
  const height = Math.round((176 + (hash % 54)) * scale)
  const width = Math.round((34 + (hash % 12)) * Math.min(1.7, Math.max(0.8, scale)))
  const permille = book.progress?.permille ?? 0

  return (
    <button
      ref={ref}
      type="button"
      title={`${book.title}${book.author !== null ? ` · ${book.author}` : ''}`}
      data-book-id={book.id}
      data-spine-scale={scale}
      data-lp-card-box="true"
      data-lp-card-cv="true"
      role="option"
      tabIndex={tabIndex}
      aria-pressed={selectMode ? selected : undefined}
      onClick={() => onOpen(book)}
      onContextMenu={(event) => {
        event.preventDefault()
        onMenu(book, event.clientX, event.clientY)
      }}
      className={cn(
        'group relative shrink-0 overflow-hidden rounded-t-md border border-ink-900/10 text-left shadow-l1 transition-transform duration-200 hover:-translate-y-1',
        selected && 'ring-2 ring-accent'
      )}
      style={{
        height,
        width,
        transformStyle: 'preserve-3d',
        background: `linear-gradient(180deg, ${gradient.from}, ${gradient.to})`,
        contentVisibility: 'auto',
        containIntrinsicSize: `${width}px ${height}px`
      }}
    >
      {coverSrc !== null ? (
        <img
          src={coverSrc}
          alt=""
          aria-hidden
          draggable={false}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover"
          style={{
            // 书脊是窄长条：按原始比例裁切（cover），不拉伸变形
            filter: 'saturate(0.92) brightness(0.86)'
          }}
          onError={(event) => {
            event.currentTarget.style.display = 'none'
          }}
        />
      ) : null}
      {/* 统一压一层竖向暗角：封面很亮时竖排书名仍然可读 */}
      <span className="absolute inset-0 bg-gradient-to-r from-ink-900/35 via-ink-900/5 to-ink-900/45" />
      {hasCover ? <span className="absolute inset-0 bg-ink-900/10" /> : null}
      <span
        className="absolute left-1/2 top-2 max-h-[calc(100%-22px)] -translate-x-1/2 overflow-hidden text-caption font-medium leading-tight text-paper-50/95 [text-shadow:0_1px_3px_rgba(0,0,0,0.75)]"
        style={{ writingMode: 'vertical-rl', textOrientation: 'mixed' }}
      >
        {book.title}
      </span>
      {book.favorite === true ? (
        <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 text-caption text-amber-200">
          ★
        </span>
      ) : null}
      {permille > 0 ? (
        <span className="absolute inset-x-0 bottom-0 h-1 bg-ink-900/20">
          <span
            className="block h-full bg-accent/90"
            style={{ width: `${Math.min(100, Math.max(2, permille / 10))}%` }}
          />
        </span>
      ) : null}
    </button>
  )
}

/** 书脊视图：一排竖着的书，优先用真实封面（漫画第一页 / 小说封面）裁切填充。 */
export function SpineShelf({
  books,
  cardWidthPx,
  onOpen,
  onMenu,
  selectedIds,
  selectMode
}: {
  books: BookItem[]
  cardWidthPx: number
  onOpen(book: BookItem): void
  onMenu(book: BookItem, x: number, y: number): void
  selectedIds?: ReadonlySet<string>
  selectMode: boolean
}): JSX.Element {
  const scale = Math.max(0.72, Math.min(1.9, cardWidthPx / 158))
  /**
   * ZIP/CBZ 的封面是懒抽的：扫库时不生成，只有网格卡进入视口才解包。
   * 书脊如果只看 `book.coverPath`，大库里的压缩包会全是渐变色块 —— 用户要的是
   * 「书脊里放漫画第一页 / 小说封面」。这里对当前页的书主动排队抽（队列限 3 并发），
   * 抽出后把 id 记进 state，书脊背景立即换成真实封面。
   */
  const [ensuredCovers, setEnsuredCovers] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => {
    let cancelled = false
    const missing = books
      .filter((book) => book.coverPath == null && book.coverCustom == null)
      .slice(0, 64)
    for (const book of missing) {
      void ensureBookCover(book.id)
        .then((ok) => {
          if (!ok || cancelled) return
          setEnsuredCovers((previous) => {
            if (previous.has(book.id)) return previous
            const next = new Set(previous)
            next.add(book.id)
            return next
          })
        })
        .catch(() => undefined)
    }
    return () => {
      cancelled = true
    }
  }, [books])

  return (
    <div
      data-testid="spine-shelf"
      style={{ perspective: '1200px' }}
      className="flex flex-wrap items-end gap-1.5 rounded-xl border border-ink-900/[0.05] bg-paper-50/60 px-3 pb-3 pt-4"
    >
      {books.slice(0, 80).map((book, bookIndex) => {
        const hasCover =
          book.coverPath != null || book.coverCustom != null || ensuredCovers.has(book.id)
        const coverSrc = hasCover
          ? coverSrcWithDisplay(
              window.reader.coverUrl(book.id),
              book.coverCustom ?? (ensuredCovers.has(book.id) ? 1 : undefined)
            )
          : null
        return (
          <SpineBook
            key={book.id}
            book={book}
            coverSrc={coverSrc}
            hasCover={hasCover}
            tabIndex={bookIndex === 0 ? 0 : -1}
            scale={scale}
            selected={selectedIds?.has(book.id) === true}
            selectMode={selectMode}
            onOpen={onOpen}
            onMenu={onMenu}
          />
        )
      })}
    </div>
  )
}




