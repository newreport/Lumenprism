import { useLayoutEffect, useRef, useState } from 'react'
import { treemap } from '@reader/core'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'

export interface ShelfTreemapEntry {
  id: string
  label: string
  count: number
  /** 搜索不匹配：保留位置，只淡化，不消失 */
  dimmed?: boolean
}

export interface ShelfTreemapCrumb {
  id: string | null
  label: string
}

interface ShelfTreemapProps {
  entries: ShelfTreemapEntry[]
  path: ShelfTreemapCrumb[]
  onNavigate: (id: string | null) => void
  onActivate: (entry: ShelfTreemapEntry) => void
  ariaLabel: string
  emptyLabel: string
  testId?: string
}

/** 孟菲斯色块：纸白底上只铺一层低饱和纸片色，不引入渐变或模糊。 */
const TILE_TONES = ['bg-c1/15', 'bg-c2/20', 'bg-c3/20', 'bg-c4/20', 'bg-c5/20', 'bg-c6/20'] as const

function toneOf(id: string): string {
  let hash = 0
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) >>> 0
  return TILE_TONES[hash % TILE_TONES.length] as string
}

/**
 * 无 WebGL 等价物：DOM 矩形树图（规格 4.3.5）。
 *
 * 面积严格按书数切分，布局来自 `@reader/core` 的 `treemap()`；
 * 这张图不依赖 Canvas，所以第二批的 3D 画布没上之前，爆炸书库也能完整用。
 *
 * 视觉只允许孟菲斯：纸白卡 + 2px 墨黑描边 + 硬投影，不做模糊阴影与底纹。
 */
export function ShelfTreemap({
  entries,
  path,
  onNavigate,
  onActivate,
  ariaLabel,
  emptyLabel,
  testId = 'shelf-treemap'
}: ShelfTreemapProps): JSX.Element {
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })

  useLayoutEffect(() => {
    const node = boxRef.current
    if (node === null) return
    const measure = (width: number, height: number): void => {
      setSize((previous) =>
        Math.abs(previous.width - width) < 0.5 && Math.abs(previous.height - height) < 0.5
          ? previous
          : { width, height }
      )
    }
    const rect = node.getBoundingClientRect()
    measure(rect.width, rect.height)
    const observer = new ResizeObserver((records) => {
      const record = records[0]
      if (record === undefined) return
      measure(record.contentRect.width, record.contentRect.height)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const tiles =
    size.width > 0 && size.height > 0
      ? treemap(
          entries.map((entry) => ({ id: entry.id, count: Math.max(0, entry.count) })),
          { x: 0, y: 0, width: size.width, height: size.height }
        )
      : []
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]))
  const current = path[path.length - 1]

  return (
    <div className="flex w-full flex-col gap-3" data-lp-shelf-treemap="true">
      <nav aria-label={t('shelf.treemap.aria')} className="flex flex-wrap items-center gap-2">
        {path.map((crumb, index) => {
          const isCurrent = index === path.length - 1
          const isBack = path.length > 1 && index === path.length - 2
          return (
            <div key={`${crumb.id ?? 'root'}-${String(index)}`} className="flex items-center gap-2">
              {index > 0 ? (
                <span aria-hidden="true" className="text-caption text-ink-400">
                  /
                </span>
              ) : null}
              <button
                type="button"
                aria-current={isCurrent ? 'page' : undefined}
                aria-label={index === 0 ? t('shelf.treemap.back') : t('shelf.treemap.crumb', { label: crumb.label })}
                data-testid={isBack ? 'shelf-treemap-back' : undefined}
                onClick={() => onNavigate(crumb.id)}
                className={cn(
                  'rounded-pill border-2 border-ink-900 px-3 py-1 text-footnote font-semibold',
                  'shadow-hard-sm outline-none focus-visible:shadow-hard',
                  isCurrent ? 'bg-ink-900 text-paper-50' : 'bg-surface text-ink-900 hover:bg-cream'
                )}
              >
                {crumb.label}
              </button>
            </div>
          )
        })}
      </nav>

      <div
        ref={boxRef}
        data-testid={testId}
        role="group"
        aria-label={ariaLabel}
        className="relative h-[min(58vh,560px)] min-h-[360px] w-full overflow-hidden rounded-card border-2 border-ink-900 bg-paper-50 shadow-hard"
      >
        {tiles.map((tile) => {
          const entry = entriesById.get(tile.id)
          if (entry === undefined || tile.width <= 0 || tile.height <= 0) return null
          const showLabel = tile.width >= 58 && tile.height >= 28
          const showCount = tile.height >= 46
          return (
            <button
              key={tile.id}
              type="button"
              title={entry.label}
              aria-label={t('shelf.exploded.tile', { label: entry.label, count: entry.count })}
              data-testid="shelf-treemap-tile"
              data-tile-id={tile.id}
              data-count={entry.count}
              onClick={() => onActivate(entry)}
              style={{
                left: `${tile.x + 3}px`,
                top: `${tile.y + 3}px`,
                width: `${Math.max(0, tile.width - 6)}px`,
                height: `${Math.max(0, tile.height - 6)}px`,
                opacity: entry.dimmed === true ? 0.15 : 1
              }}
              className={cn(
                'absolute overflow-hidden rounded-sub border-2 border-ink-900 p-2 text-left',
                'shadow-hard-sm outline-none focus-visible:shadow-hard',
                toneOf(entry.id)
              )}
            >
              {showLabel ? (
                <span className="line-clamp-2 block text-caption font-semibold leading-4 text-ink-900">
                  {entry.label}
                </span>
              ) : null}
              {showCount ? (
                <span className="mt-1 block text-caption font-semibold leading-3 text-ink-700">
                  {t('shelf.exploded.total', { count: entry.count })}
                </span>
              ) : null}
            </button>
          )
        })}

        {entries.length === 0 ? (
          <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-callout text-ink-400">
            {emptyLabel}
          </p>
        ) : null}

        {current !== undefined && entries.length > 0 && tiles.length === 0 ? (
          <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-callout text-ink-400">
            {current.label}
          </p>
        ) : null}
      </div>
    </div>
  )
}
