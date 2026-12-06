import type { BookItem, ExplodedGroupBy } from '@reader/core'
import { lastSegmentOf, topLevelDirOf } from '@/lib/directoryStats'
import { t } from '@/lib/i18n'

export type ExplodedDimension = Exclude<ExplodedGroupBy, 'auto'>

export interface SceneGroup {
  id: string
  label: string
  books: BookItem[]
}

export const EXPLODED_DIMENSIONS: Array<{ value: ExplodedDimension; labelKey: string }> = [
  { value: 'directory', labelKey: 'settings.shelf-scene.group.directory' },
  { value: 'tag', labelKey: 'settings.shelf-scene.group.tag' },
  { value: 'collection', labelKey: 'settings.shelf-scene.group.collection' },
  { value: 'author', labelKey: 'settings.shelf-scene.group.author' },
  { value: 'series', labelKey: 'settings.shelf-scene.group.series' }
]

/** `auto` 跟着当前筛选走：标签优先、合集其次，否则按目录。 */
export function resolveExplodedDimension(
  setting: ExplodedGroupBy,
  activeTag: string | null,
  activeCollection: string | null
): ExplodedDimension {
  if (setting !== 'auto') return setting
  if (activeTag !== null) return 'tag'
  if (activeCollection !== null) return 'collection'
  return 'directory'
}

export function bookMatchesKeyword(book: BookItem, keyword: string): boolean {
  if (keyword === '') return true
  return (
    book.title.toLowerCase().includes(keyword) ||
    (book.author !== null && book.author.toLowerCase().includes(keyword)) ||
    (book.series !== null && book.series.toLowerCase().includes(keyword))
  )
}

/**
 * 爆炸书库唯一的分组来源：DOM 树图与 3D 画布都读这里，避免两边各算一套。
 * 返回按书数降序、再按名称升序，保证同输入同顺序。
 */
export function buildExplodedGroups(
  books: BookItem[],
  dimension: ExplodedDimension,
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
