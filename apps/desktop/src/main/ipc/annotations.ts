/**
 * 标注 IPC（v8）。
 *
 * 业务规则（锚点是否合法、书名是否存在、矩形归一化）在 LibraryStore / core；
 * 这里只做 IPC 边界校验与文件导出对话框。
 */

import { dialog } from 'electron'
import { writeFile } from 'node:fs/promises'
import {
  exportAnnotations as buildAnnotationExport,
  isAnnotationColor,
  isAnnotationExportFormat,
  isAnnotationKind,
  sortAnnotations,
  type AnnotationColor,
  type AnnotationDraft,
  type AnnotationExportFormat,
  type AnnotationKind,
  type AnnotationPatch,
  type AnnotationRect
} from '@reader/core'
import type { AnnotationWithBook } from '../../shared/ipc'
import { htmlToPdf } from '../notes/htmlPdf'
import type { IpcContext, IpcHandle } from './shared'
import { TtlInflightCache, messageOf, requireString } from './shared'

function optionalNumber(value: unknown, field: string): number | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`参数 ${field} 无效`)
  return Math.max(0, Math.round(value))
}

/** 归一化坐标（0..1）不能取整，否则 0.15 会变成 0，整个矩形被当成空矩形丢掉。 */
function unitNumber(value: unknown, field: string): number | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`参数 ${field} 无效`)
  return Math.min(1, Math.max(0, value))
}

function optionalString(value: unknown, field: string, max: number): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new Error(`参数 ${field} 无效`)
  return value.slice(0, max)
}

function parseRects(value: unknown): AnnotationRect[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('参数 rects 无效')
  const rects: AnnotationRect[] = []
  for (const item of value.slice(0, 200)) {
    if (typeof item !== 'object' || item === null) continue
    const raw = item as Record<string, unknown>
    const pageIndex = optionalNumber(raw['pageIndex'], 'rects.pageIndex')
    const x = unitNumber(raw['x'], 'rects.x')
    const y = unitNumber(raw['y'], 'rects.y')
    const width = unitNumber(raw['width'], 'rects.width')
    const height = unitNumber(raw['height'], 'rects.height')
    if (pageIndex === null || x === null || y === null || width === null || height === null) continue
    if (width <= 0 || height <= 0) continue
    rects.push({
      pageIndex,
      x: Math.min(1, x),
      y: Math.min(1, y),
      width: Math.min(1, width),
      height: Math.min(1, height)
    })
  }
  return rects
}

function parseDraft(value: unknown): AnnotationDraft & { bookId: string } {
  if (typeof value !== 'object' || value === null) throw new Error('标注参数无效')
  const raw = value as Record<string, unknown>
  const bookId = requireString(raw['bookId'], 'bookId')
  if (!isAnnotationKind(raw['kind'])) throw new Error('标注类型无效')
  if (!isAnnotationColor(raw['color'])) throw new Error('标注颜色无效')
  return {
    bookId,
    kind: raw['kind'] as AnnotationKind,
    color: raw['color'] as AnnotationColor,
    pageIndex: optionalNumber(raw['pageIndex'], 'pageIndex'),
    chapterId: raw['chapterId'] === undefined || raw['chapterId'] === null ? null : requireString(raw['chapterId'], 'chapterId'),
    chapterIndex: optionalNumber(raw['chapterIndex'], 'chapterIndex'),
    chapterTitle: optionalString(raw['chapterTitle'], 'chapterTitle', 240),
    startOffset: optionalNumber(raw['startOffset'], 'startOffset'),
    endOffset: optionalNumber(raw['endOffset'], 'endOffset'),
    quote: optionalString(raw['quote'], 'quote', 4000),
    note: optionalString(raw['note'], 'note', 20000),
    rects: parseRects(raw['rects'])
  }
}

function parsePatch(value: unknown): AnnotationPatch {
  if (typeof value !== 'object' || value === null) throw new Error('标注更新参数无效')
  const raw = value as Record<string, unknown>
  const patch: AnnotationPatch = {}
  if (raw['color'] !== undefined) {
    if (!isAnnotationColor(raw['color'])) throw new Error('标注颜色无效')
    patch.color = raw['color']
  }
  if (raw['kind'] !== undefined) {
    if (!isAnnotationKind(raw['kind'])) throw new Error('标注类型无效')
    patch.kind = raw['kind']
  }
  if (raw['note'] !== undefined) {
    if (typeof raw['note'] !== 'string') throw new Error('参数 note 无效')
    patch.note = raw['note'].slice(0, 20000)
  }
  return patch
}

function fileNameFor(format: AnnotationExportFormat, bookTitle: string): string {
  const stamp = new Date().toISOString().slice(0, 10)
  const safe = bookTitle.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40)
  const ext = format === 'markdown' ? 'md' : format
  return `Lumenprism-${safe.length > 0 ? `${safe}-` : ''}annotations-${stamp}.${ext}`
}

export function registerAnnotationHandlers(context: IpcContext, ipc: IpcHandle): void {
  const { store } = context

  /**
   * annotations:all 是只读聚合：短 TTL + 同参数 in-flight 合并。
   *
   * 失效不依赖 TTL：
   * - 标注增 / 删 / 改 → store 内 annotationsRevision 递增；
   * - 书删除、扫描合并、同步合并（含书名 / 归属变化）→ booksRevision 递增；
   * - 同步标注合并 → annotationsRevision 递增。
   * 两个版本任一变化即重算；TTL 只兜底未挂版本的路径。
   */
  const allAnnotationsCache = new TtlInflightCache<string, AnnotationWithBook[]>({
    ttlMs: 500,
    revision: () => `${store.getBooksRevision()}:${store.getAnnotationsRevision()}`
  })

  ipc.handle('annotations:list', (bookId: unknown) => {
    return store.listAnnotations(requireString(bookId, 'bookId'))
  })

  ipc.handle('annotations:all', () => {
    return allAnnotationsCache.get('all', () => {
      // 书名走 O(1) 索引，不再为 1926 本书建 Map；缺失书回退「（书已移除）」。
      const titleOf = (bookId: string): string =>
        store.titleOf(bookId) ?? '（书已移除）'
      return sortAnnotations(store.listAllAnnotations()).map<AnnotationWithBook>((item) => ({
        ...item,
        bookTitle: titleOf(item.bookId)
      }))
    })
  })

  ipc.handle('annotations:create', (value: unknown) => {
    return context.store.createAnnotation(parseDraft(value))
  })

  ipc.handle('annotations:update', (id: unknown, patch: unknown) => {
    return context.store.updateAnnotation(requireString(id, 'id'), parsePatch(patch))
  })

  ipc.handle('annotations:remove', (id: unknown) => {
    context.store.deleteAnnotation(requireString(id, 'id'))
  })

  ipc.handle('annotations:export', async (formatValue: unknown, bookIdValue: unknown, idsValue: unknown) => {
    if (!isAnnotationExportFormat(formatValue)) throw new Error('导出格式无效')
    const format = formatValue
    const bookId = bookIdValue === undefined || bookIdValue === null ? null : requireString(bookIdValue, 'bookId')
    const book = bookId === null ? null : context.store.getBook(bookId)
    if (bookId !== null && book === null) throw new Error('这本书已经不在书库中')
    let ids: Set<string> | null = null
    if (idsValue !== undefined && idsValue !== null) {
      if (!Array.isArray(idsValue)) throw new Error('参数 ids 无效')
      ids = new Set(
        idsValue
          .slice(0, 20000)
          .filter((item): item is string => typeof item === 'string' && item.length > 0)
      )
      if (ids.size === 0) throw new Error('没有可导出的标注')
    }
    const rows = (bookId === null ? context.store.listAllAnnotations() : context.store.listAnnotations(bookId))
      .filter((annotation) => ids === null || ids.has(annotation.id))
    const titleOf = (id: string): string => store.titleOf(id) ?? '（已移除）'
    const entries = rows.map((annotation) => ({
      annotation,
      bookTitle: titleOf(annotation.bookId)
    }))
    const exportTitle = book === null ? 'Lumenprism 全部标注' : `${book.title} · 标注`
    const html =
      format === 'pdf'
        ? buildAnnotationExport(entries, 'html', { title: exportTitle })
        : format === 'html'
          ? buildAnnotationExport(entries, 'html', { title: exportTitle })
          : null
    const content = html === null ? buildAnnotationExport(entries, format, { title: exportTitle }) : html
    const chosen = await dialog.showSaveDialog({
      title: '导出标注',
      defaultPath: fileNameFor(format, book?.title ?? ''),
      filters:
        format === 'markdown'
          ? [{ name: 'Markdown', extensions: ['md'] }]
          : format === 'json'
            ? [{ name: 'JSON', extensions: ['json'] }]
            : format === 'csv'
              ? [{ name: 'CSV', extensions: ['csv'] }]
              : format === 'html'
                ? [{ name: 'HTML', extensions: ['html'] }]
                : [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (chosen.canceled || chosen.filePath.length === 0) return null
    try {
      if (format === 'pdf') {
        await writeFile(chosen.filePath, await htmlToPdf(html ?? ''))
      } else {
        await writeFile(chosen.filePath, content, 'utf8')
      }
    } catch (error) {
      throw new Error(`写入导出文件失败：${messageOf(error)}`)
    }
    return { path: chosen.filePath, count: entries.filter((entry) => entry.annotation.deletedAt === null).length }
  })
}
