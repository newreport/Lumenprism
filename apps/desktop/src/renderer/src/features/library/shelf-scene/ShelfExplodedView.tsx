import { useEffect, useMemo, useState } from 'react'
import type { BookItem } from '@reader/core'
import { SegmentedControl } from '@/ui'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { ShelfTreemap, type ShelfTreemapEntry } from './ShelfTreemap'
import {
  EXPLODED_DIMENSIONS,
  bookMatchesKeyword,
  buildExplodedGroups,
  resolveExplodedDimension
} from './explodedGroups'

interface ShelfExplodedViewProps {
  /** 已叠加类型 / 收藏 / 格式 / 标签 / 合集，但**未叠加搜索**的书 */
  books: BookItem[]
  query: string
  activeTag: string | null
  activeCollection: string | null
  collections: Array<{ id: string; name: string; bookIds: string[] }>
  tagNamesOf: (book: BookItem) => string[]
  onOpen: (book: BookItem) => void
  /** 把当前下钻的组回传给 SceneHost，落到 data-lp-shelf-scene-focus。 */
  onFocusChange?: (id: string | null) => void
}

/**
 * 爆炸书库的 DOM 版（P3 第一批）。
 *
 * 本批没有 three.js，这张视图就是「无 WebGL 等价物」：
 * 分组、维度切换、搜索淡化、下钻 / 面包屑、Esc 收起全部走通，
 * 第二批换成 3D 画布时交互语义已经有基准。
 */
export function ShelfExplodedView({
  books,
  query,
  activeTag,
  activeCollection,
  collections,
  tagNamesOf,
  onOpen,
  onFocusChange
}: ShelfExplodedViewProps): JSX.Element {
  const explodedGroupBy = useAppStore((state) => state.explodedGroupBy)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const [focusId, setFocusId] = useState<string | null>(null)

  const dimension = resolveExplodedDimension(explodedGroupBy, activeTag, activeCollection)
  const keyword = query.trim().toLowerCase()
  const groups = useMemo(
    () => buildExplodedGroups(books, dimension, collections, tagNamesOf),
    [books, dimension, collections, tagNamesOf]
  )
  const focused = focusId === null ? null : groups.find((group) => group.id === focusId) ?? null

  useEffect(() => {
    setFocusId(null)
  }, [dimension])

  useEffect(() => {
    onFocusChange?.(focusId)
  }, [focusId, onFocusChange])

  useEffect(() => {
    if (focusId === null) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setFocusId(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [focusId])

  const groupEntries: ShelfTreemapEntry[] = groups.map((group) => ({
    id: group.id,
    label: group.label,
    count: group.books.length,
    dimmed: keyword !== '' && !group.books.some((book) => bookMatchesKeyword(book, keyword))
  }))
  const bookEntries: ShelfTreemapEntry[] = (focused?.books ?? []).map((book) => ({
    id: book.id,
    label: book.title,
    count: 1,
    dimmed: keyword !== '' && !bookMatchesKeyword(book, keyword)
  }))

  const path =
    focused === null
      ? [{ id: null, label: t('shelf.exploded.all') }]
      : [
          { id: null, label: t('shelf.exploded.all') },
          { id: focused.id, label: focused.label }
        ]

  return (
    <section aria-label={t('shelf.exploded.aria')} className="flex w-full flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          size="sm"
          value={dimension}
          options={EXPLODED_DIMENSIONS.map((item) => ({ value: item.value, label: t(item.labelKey) }))}
          onChange={(value) => {
            setFocusId(null)
            void updateSettings({ explodedGroupBy: value })
          }}
          label={t('shelf.exploded.dimension')}
          testId="exploded-dimension"
          itemData={(value) => ({ 'data-dimension': value })}
        />
        <span className="text-footnote font-semibold text-ink-500">
          {t('shelf.exploded.total', { count: books.length })}
        </span>
      </div>

      <ShelfTreemap
        entries={focused === null ? groupEntries : bookEntries}
        path={path}
        onNavigate={() => setFocusId(null)}
        onActivate={(entry) => {
          if (focused === null) {
            setFocusId(entry.id)
            return
          }
          const book = focused.books.find((item) => item.id === entry.id)
          if (book !== undefined) onOpen(book)
        }}
        ariaLabel={t('shelf.exploded.aria')}
        emptyLabel={t('shelf.exploded.empty')}
      />
    </section>
  )
}
