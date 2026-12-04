/**
 * 笔记导出（B12 T81）：Obsidian 目录 + Notion API。
 *
 * 原则：
 *  - 只读标注，导出失败不回滚、不删除源标注；
 *  - Obsidian 写进用户选定库里的 `Lumenprism/` 子目录，文件名带书名，重导出覆盖自己那几份，
 *    不去改用户已有的其它笔记；
 *  - Notion token 只从 CredentialStore 取，目标是一个父页面（不猜数据库属性 schema）；
 *  - Notion 单次 children 最多 100 个 block，超过就分批 append。
 */

import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import {
  exportAnnotations,
  sortAnnotations,
  type Annotation,
  type AnnotationExportEntry,
} from '@reader/core'
import type { NotesExportResult } from '../../shared/ipc'
import type { LibraryStore } from '../store/libraryStore'

const NOTION_API = 'https://api.notion.com/v1'
const NOTION_VERSION = '2022-06-28'
const NOTION_BLOCK_LIMIT = 100

export interface NotesSettings {
  obsidianDir: string
  notionEnabled: boolean
  notionParentId: string
}

interface NotionRichText {
  type: 'text'
  text: { content: string }
}

interface NotionBlock {
  object: 'block'
  type: string
  [key: string]: unknown
}

function safeName(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80)
}

function richText(content: string): NotionRichText[] {
  const text = content.length > 1900 ? `${content.slice(0, 1900)}…` : content
  return [{ type: 'text', text: { content: text.length > 0 ? text : ' ' } }]
}

function paragraph(content: string): NotionBlock {
  return { object: 'block', type: 'paragraph', paragraph: { rich_text: richText(content) } }
}

function heading(content: string, level: 1 | 2 | 3): NotionBlock {
  const key = level === 1 ? 'heading_1' : level === 2 ? 'heading_2' : 'heading_3'
  return { object: 'block', type: key, [key]: { rich_text: richText(content) } }
}

function quote(content: string): NotionBlock {
  return { object: 'block', type: 'quote', quote: { rich_text: richText(content) } }
}

export class NotesExportService {
  private readonly store: LibraryStore
  private readonly getSettings: () => NotesSettings
  private readonly getNotionToken: () => string | null

  constructor(options: {
    store: LibraryStore
    settings: () => NotesSettings
    notionToken: () => string | null
  }) {
    this.store = options.store
    this.getSettings = options.settings
    this.getNotionToken = options.notionToken
  }

  async exportObsidian(bookId?: string, ids?: string[]): Promise<NotesExportResult> {
    const settings = this.getSettings()
    const root = settings.obsidianDir.trim()
    if (root.length === 0) throw new Error('还没有选择 Obsidian 库目录')
    const resolvedRoot = path.resolve(root)
    const stat = await fsp.stat(resolvedRoot).catch(() => null)
    if (stat === null || !stat.isDirectory()) throw new Error('Obsidian 库目录不存在')

    const entries = this.entries(bookId, ids)
    if (entries.length === 0) throw new Error('没有可导出的标注')
    const groups = new Map<string, AnnotationExportEntry[]>()
    for (const entry of entries) {
      const list = groups.get(entry.annotation.bookId) ?? []
      list.push(entry)
      groups.set(entry.annotation.bookId, list)
    }
    const targetDir = path.join(resolvedRoot, 'Lumenprism')
    await fsp.mkdir(targetDir, { recursive: true })
    const written: string[] = []
    for (const [id, list] of groups) {
      const book = this.store.getBook(id)
      const title = book?.title ?? list[0]?.bookTitle ?? '已移除的书'
      const markdown = exportAnnotations(list, 'markdown', { title: `${title} · 标注` })
      const frontmatter = [
        '---',
        'source: Lumenprism',
        `book: "${title.replace(/"/g, '\\"')}"`,
        `exported: ${new Date().toISOString()}`,
        'tags:',
        '  - lumenprism/annotations',
        '---',
        '',
      ].join('\n')
      const file = path.join(targetDir, `${safeName(title) || '未命名'}.md`)
      await fsp.writeFile(file, `${frontmatter}${markdown}\n`, 'utf8')
      written.push(file)
    }
    return {
      target: 'obsidian',
      count: entries.filter((entry) => entry.annotation.deletedAt === null).length,
      location: targetDir,
      message: `已写入 ${written.length} 篇笔记`,
    }
  }

  async exportNotion(bookId?: string, ids?: string[]): Promise<NotesExportResult> {
    const settings = this.getSettings()
    if (!settings.notionEnabled) throw new Error('Notion 导出未启用')
    if (settings.notionParentId.trim().length === 0) throw new Error('未填写 Notion 父页面 id')
    const token = this.getNotionToken()
    if (token === null) throw new Error('未保存 Notion integration token')
    const entries = this.entries(bookId, ids)
    if (entries.length === 0) throw new Error('没有可导出的标注')

    const title =
      bookId === undefined
        ? `Lumenprism 全部标注 · ${new Date().toISOString().slice(0, 10)}`
        : `${this.store.getBook(bookId)?.title ?? '书籍'} · 标注`
    const blocks: NotionBlock[] = []
    const groups = new Map<string, AnnotationExportEntry[]>()
    for (const entry of entries) {
      const list = groups.get(entry.bookTitle) ?? []
      list.push(entry)
      groups.set(entry.bookTitle, list)
    }
    for (const [bookTitle, list] of groups) {
      blocks.push(heading(bookTitle, 2))
      for (const annotation of sortAnnotations(list.map((item) => item.annotation))) {
        const location =
          annotation.pageIndex !== null
            ? `第 ${annotation.pageIndex + 1} 页`
            : annotation.chapterTitle || (annotation.chapterIndex !== null ? `第 ${annotation.chapterIndex + 1} 章` : '未定位')
        blocks.push(heading(location, 3))
        if (annotation.quote.length > 0) blocks.push(quote(annotation.quote))
        if (annotation.note.length > 0) blocks.push(paragraph(annotation.note))
      }
    }

    const created = await this.notionRequest<{ id: string; url?: string }>(
      token,
      'POST',
      '/pages',
      {
        parent: { page_id: settings.notionParentId.trim() },
        properties: { title: { title: richText(title) } },
        children: blocks.slice(0, NOTION_BLOCK_LIMIT),
      },
    )
    for (let start = NOTION_BLOCK_LIMIT; start < blocks.length; start += NOTION_BLOCK_LIMIT) {
      await this.notionRequest(token, 'PATCH', `/blocks/${created.id}/children`, {
        children: blocks.slice(start, start + NOTION_BLOCK_LIMIT),
      })
    }
    return {
      target: 'notion',
      count: entries.filter((entry) => entry.annotation.deletedAt === null).length,
      location: created.url ?? `https://www.notion.so/${created.id.replace(/-/g, '')}`,
      message: '已创建 Notion 页面',
    }
  }

  private entries(bookId?: string, ids?: string[]): AnnotationExportEntry[] {
    const idSet = ids === undefined ? null : new Set(ids)
    const rows: Annotation[] =
      bookId === undefined ? this.store.listAllAnnotations() : this.store.listAnnotations(bookId)
    const titleOf = (id: string): string => this.store.getBook(id)?.title ?? '（已移除）'
    return rows
      .filter((annotation) => annotation.deletedAt === null)
      .filter((annotation) => idSet === null || idSet.has(annotation.id))
      .map((annotation) => ({ annotation, bookTitle: titleOf(annotation.bookId) }))
  }

  private async notionRequest<T>(
    token: string,
    method: 'POST' | 'PATCH',
    pathname: string,
    body: unknown,
  ): Promise<T> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 20_000)
    try {
      const response = await fetch(`${NOTION_API}${pathname}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Notion-Version': NOTION_VERSION,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        throw new Error(`Notion HTTP ${response.status}${detail.length > 0 ? `：${detail.slice(0, 240)}` : ''}`)
      }
      return (await response.json()) as T
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw new Error('Notion 请求超时')
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`Notion 导出失败：${message}`)
    } finally {
      clearTimeout(timer)
    }
  }
}
