import { useEffect, useMemo, useState } from 'react'
import type { BookItem, ExplodedGroupBy } from '@reader/core'
import { lastSegmentOf, topLevelDirOf } from '@/lib/directoryStats'
import { SegmentedControl } from '@/ui'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { ShelfTreemap, type ShelfTreemapEntry } from './ShelfTreemap'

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

interface SceneGroup {
  id: string
  label: string
  books: BookItem[]
}

const DIMENSIONS: Array<{ value: Exclude<ExplodedGroupBy, 'auto'>; labelKey: string }> = [
  { value: 'directory', labelKey: 'settings.shelf-scene.group.directory' },
  { value: 'tag', labelKey: 'settings.shelf-scene.group.tag' },
  { value: 'collection', labelKey: 'settings.shelf-scene.group.collection' },
  { value: 'author', labelKey: 'settings.shelf-scene.group.author' },
  { value: 'series', labelKey: 'settings.shelf-scene.group.series' }
]

function resolveDimension(
  setting: ExplodedGroupBy,
  activeTag: string | null,
  activeCollection: string | null
): Exclude<ExplodedGroupBy, 'auto'> {
  if (setting !== 'auto') return setting
  if (activeTag !== null) return 'tag'
  if (activeCollection !== null) return 'collection'
  return 'directory'
}

function bookMatches(book: BookItem, keyword: string): boolean {
  if (keyword === '') return true
  return (
    book.title.toLowerCase().includes(keyword) ||
    (book.author !== null && book.author.toLowerCase().includes(keyword)) ||
    (book.series !== null && book.series.toLowerCase().includes(keyword))
  )
}

function buildGroups(
  books: BookItem[],
  dimension: Exclude<ExplodedGroupBy, 'auto'>,
  collections: Array<{ id: string; name: string; bookIds: string[] }>,
  tagNamesOf: (book: BookItem) => string[]
): SceneGroup[] {
  const bucket = new Map<string, SceneGroup>()
  const add = (id: string, label: string, book: BookItem): void => {
    const existing = bucket.get(id)
    if (existing === undefined) bucket.set(id, { id, label, books: [book] })
    else existing.books.push(book)
  }

  for (const book of books) {
    if (dimension === 'directory') {
      const dir = topLevelDirOf(book.groupPath)
      add(`dir:${dir}`, dir === '' ? t('shelf.group.ungrouped') : lastSegmentOf(dir), book)
      continue
    }
    if (dimension === 'tag') {
      const names = tagNamesOf(book)
      if (names.length === 0) add('tag:∅', t('shelf.exploded.untagged'), book)
      else for (const name of names) add(`tag:${name}`, name, book)
      continue
    }
    if (dimension === 'collection') {
      const owners = collections.filter((collection) => collection.bookIds.includes(book.id))
      if (owners.length === 0) add('collection:∅', t('shelf.exploded.uncollected'), book)
      else for (const collection of owners) add(`collection:${collection.id}`, collection.name, book)
      continue
    }
    if (dimension === 'author') {
      const author = book.author?.trim() ?? ''
      add(`author:${author}`, author === '' ? t('shelf.exploded.unknown-author') : author, book)
      continue
    }
    const series = book.series?.trim() ?? ''
    add(`series:${series}`, series === '' ? t('shelf.exploded.no-series') : series, book)
  }

  return [...bucket.values()].sort(
    (left, right) => right.books.length - left.books.length || (left.label < right.label ? -1 : 1)
  )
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

  const dimension = resolveDimension(explodedGroupBy, activeTag, activeCollection)
  const keyword = query.trim().toLowerCase()
  const groups = useMemo(
    () => buildGroups(books, dimension, collections, tagNamesOf),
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
    dimmed: keyword !== '' && !group.books.some((book) => bookMatches(book, keyword))
  }))
  const bookEntries: ShelfTreemapEntry[] = (focused?.books ?? []).map((book) => ({
    id: book.id,
    label: book.title,
    count: 1,
    dimmed: keyword !== '' && !bookMatches(book, keyword)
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
          options={DIMENSIONS.map((item) => ({ value: item.value, label: t(item.labelKey) }))}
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
