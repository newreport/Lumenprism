import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { NovelChapterMeta } from '@reader/core'
import { cn } from '@/lib/cn'
import type { NovelTokens } from './novelTheme'
import { t } from '@/lib/i18n'

const EASE = [0.22, 1, 0.36, 1] as const
const VIRTUAL_THRESHOLD = 200

interface NovelTocProps {
  open: boolean
  chapters: NovelChapterMeta[]
  current: number
  tokens: NovelTokens
  onSelect(index: number): void
  onClose(): void
}

function TocList({
  chapters,
  current,
  tokens,
  onSelect
}: Omit<NovelTocProps, 'open' | 'onClose'>): JSX.Element {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const virtual = chapters.length > VIRTUAL_THRESHOLD

  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: chapters.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 46,
    overscan: 8
  })

  // 打开时把当前章滚进视野，用户不必自己找「我读到哪了」
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (virtual) {
        virtualizer.scrollToIndex(current, { align: 'center' })
        return
      }
      const node = scrollRef.current?.querySelector<HTMLElement>('[data-active="true"]')
      node?.scrollIntoView({ block: 'center' })
    })
    return () => cancelAnimationFrame(frame)
    // 只在抽屉挂载时定位一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const itemClass = (index: number): string =>
    cn(
      'flex w-full items-baseline gap-2.5 px-4 py-2.5 text-left text-[12.5px] leading-snug transition-colors',
      index === current ? 'font-medium' : 'hover:bg-black/[0.035]'
    )

  if (!virtual) {
    return (
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto pb-3">
        {chapters.map((chapter) => (
          <button
            key={chapter.id}
            type="button"
            data-active={chapter.index === current}
            data-testid="novel-toc-item"
            data-index={chapter.index}
            onClick={() => onSelect(chapter.index)}
            className={itemClass(chapter.index)}
            style={{
              color: chapter.index === current ? '#5b6cf9' : tokens.text,
              background: chapter.index === current ? 'rgba(91,108,249,0.08)' : undefined
            }}
          >
            <span
              className="w-7 shrink-0 text-right text-[10.5px] tabular-nums"
              style={{ color: tokens.sub }}
            >
              {chapter.index + 1}
            </span>
            <span className="min-w-0 flex-1 break-words">{chapter.title}</span>
          </button>
        ))}
      </div>
    )
  }

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto pb-3">
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((item) => {
          const chapter = chapters[item.index]
          if (!chapter) return null
          return (
            <div
              key={item.key}
              className="absolute left-0 top-0 w-full"
              style={{ transform: `translateY(${item.start}px)` }}
            >
              <button
                type="button"
                data-active={chapter.index === current}
                data-testid="novel-toc-item"
                data-index={chapter.index}
                onClick={() => onSelect(chapter.index)}
                className={itemClass(chapter.index)}
                style={{
                  color: chapter.index === current ? '#5b6cf9' : tokens.text,
                  background: chapter.index === current ? 'rgba(91,108,249,0.08)' : undefined
                }}
              >
                <span
                  className="w-7 shrink-0 text-right text-[10.5px] tabular-nums"
                  style={{ color: tokens.sub }}
                >
                  {chapter.index + 1}
                </span>
                <span className="min-w-0 flex-1 truncate">{chapter.title}</span>
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function NovelTocDrawer({
  open,
  chapters,
  current,
  tokens,
  onSelect,
  onClose
}: NovelTocProps): JSX.Element {
  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.div
            key="toc-mask"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.24 }}
            onClick={onClose}
            className="absolute inset-0 z-40 bg-black/20"
            aria-hidden
          />
          <motion.aside
            key="toc-panel"
            initial={{ x: 320 }}
            animate={{ x: 0 }}
            exit={{ x: 320 }}
            transition={{ duration: 0.3, ease: EASE }}
            className="absolute right-0 top-0 z-50 flex h-full w-[320px] flex-col border-l shadow-lift"
            style={{ background: tokens.bg, borderColor: tokens.line, color: tokens.text }}
            data-testid="novel-toc-drawer"
            aria-label={t('reader.panel.toc')}
          >
            <div
              className="flex h-14 shrink-0 items-center justify-between border-b px-4"
              style={{ borderColor: tokens.line }}
            >
              <p className="text-[13px] font-semibold tracking-tight">{t('reader.panel.toc')}</p>
              <span className="text-[11px] tabular-nums" style={{ color: tokens.sub }}>
                {t('novel.chapter-count', { count: chapters.length })}</span>
            </div>
            <TocList
              chapters={chapters}
              current={current}
              tokens={tokens}
              onSelect={(index) => {
                onSelect(index)
                onClose()
              }}
            />
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>
  )
}
