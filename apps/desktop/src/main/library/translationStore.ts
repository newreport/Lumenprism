/**
 * B13-T85：批量翻译的译文仓库。
 *
 * 设计约束：
 *  - **不覆盖原文**：原文永远从书里读，这里只存译文；
 *  - 每章完成即落盘，进程崩了下次能从这里断点续跑；
 *  - 文件名用 bookId 的哈希，路径里不出现用户书名 / 书库路径；
 *  - 原子写（临时文件 + rename），半截 JSON 不会被当成有效状态。
 */

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { TranslationBookState, TranslationChapterRecord } from '../../shared/ipc'

const FILE_VERSION = 1

interface StoredBook {
  version: number
  bookId: string
  updatedAt: string
  chapters: Record<string, TranslationChapterRecord>
}

function safeFileName(bookId: string): string {
  return `${createHash('sha1').update(bookId).digest('hex')}.json`
}

function toRecord(raw: unknown): StoredBook | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  if (value['version'] !== FILE_VERSION || typeof value['bookId'] !== 'string') return null
  const chaptersRaw = value['chapters']
  if (typeof chaptersRaw !== 'object' || chaptersRaw === null) return null
  const chapters: Record<string, TranslationChapterRecord> = {}
  for (const [key, entry] of Object.entries(chaptersRaw as Record<string, unknown>)) {
    if (typeof entry !== 'object' || entry === null) continue
    const item = entry as Record<string, unknown>
    if (
      typeof item['chapterKey'] === 'string' &&
      typeof item['title'] === 'string' &&
      typeof item['text'] === 'string' &&
      typeof item['translatedAt'] === 'string'
    ) {
      chapters[key] = {
        chapterKey: item['chapterKey'],
        title: item['title'],
        text: item['text'],
        sourceChars: typeof item['sourceChars'] === 'number' ? item['sourceChars'] : 0,
        model: typeof item['model'] === 'string' ? item['model'] : '',
        translatedAt: item['translatedAt']
      }
    }
  }
  return {
    version: FILE_VERSION,
    bookId: value['bookId'],
    updatedAt: typeof value['updatedAt'] === 'string' ? value['updatedAt'] : '',
    chapters
  }
}

export class TranslationStore {
  private readonly dir: string

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, 'translations')
  }

  private fileOf(bookId: string): string {
    return path.join(this.dir, safeFileName(bookId))
  }

  private read(bookId: string): StoredBook {
    try {
      const raw = JSON.parse(fs.readFileSync(this.fileOf(bookId), 'utf8')) as unknown
      const parsed = toRecord(raw)
      if (parsed !== null) return parsed
    } catch {
      // 不存在 / 坏文件都按空状态处理；下一次写入会覆盖坏文件
    }
    return { version: FILE_VERSION, bookId, updatedAt: '', chapters: {} }
  }

  private write(book: StoredBook): void {
    fs.mkdirSync(this.dir, { recursive: true })
    const target = this.fileOf(book.bookId)
    const temp = `${target}.tmp-${process.pid}-${Date.now()}`
    fs.writeFileSync(temp, JSON.stringify(book, null, 2), 'utf8')
    fs.renameSync(temp, target)
  }

  get(bookId: string): TranslationBookState {
    const book = this.read(bookId)
    const chapters = Object.values(book.chapters).sort((a, b) =>
      a.chapterKey.localeCompare(b.chapterKey, undefined, { numeric: true })
    )
    return {
      bookId,
      updatedAt: book.updatedAt,
      chapters,
      totalChars: chapters.reduce((sum, item) => sum + item.sourceChars, 0)
    }
  }

  putChapter(
    bookId: string,
    entry: Omit<TranslationChapterRecord, 'translatedAt'> & { translatedAt?: string }
  ): TranslationBookState {
    const chapterKey = entry.chapterKey.trim()
    if (chapterKey.length === 0) throw new Error('章节 key 不能为空')
    if (entry.text.trim().length === 0) throw new Error('译文不能为空')
    const book = this.read(bookId)
    book.chapters[chapterKey] = {
      chapterKey,
      title: entry.title.slice(0, 300),
      text: entry.text.slice(0, 2_000_000),
      sourceChars: Math.max(0, Math.round(entry.sourceChars)),
      model: entry.model.slice(0, 200),
      translatedAt: entry.translatedAt ?? new Date().toISOString()
    }
    book.updatedAt = new Date().toISOString()
    this.write(book)
    return this.get(bookId)
  }

  clear(bookId: string): TranslationBookState {
    const target = this.fileOf(bookId)
    try {
      fs.rmSync(target, { force: true })
    } catch {
      // 文件本来就不可删时，仍返回空状态；不把清理失败伪装成成功写入
    }
    return this.get(bookId)
  }
}
