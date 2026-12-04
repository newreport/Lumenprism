/**
 * PDF 专项服务：矢量标注持久化 + 页面编排 / 标注副本导出。
 *
 * 边界：
 *  - 永远不改原 PDF；导出写到数据根 `exports/`，返回新路径；
 *  - 标注是应用自己的 JSON（`pdf-marks.json`），与 PDF 内容分离；
 *  - pdf-lib 只在主进程用，渲染层只传归一化几何。
 */

import { promises as fsp } from 'node:fs'
import { randomUUID } from 'node:crypto'
import * as path from 'node:path'
import {
  PDFDocument,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFPage
} from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import {
  PDF_MARK_MAX_PER_BOOK,
  PDF_PAGE_PLAN_MAX,
  buildPdfMarkdown,
  pdfSizeDelta,
  sanitizePdfMarks,
  stripRepeatedPdfLines,
  validatePdfPagePlan,
  type BookItem,
  type FileSystemProvider,
  type PdfMark,
  type PdfMarkColor,
  type PdfPagePlan,
  type PdfPoint,
  type SourceRecord
} from '@reader/core'
import type {
  PdfExportResult,
  PdfImageExportFinish,
  PdfImageExportStart,
  PdfInsertPick,
  PdfInsertResult,
  PdfOptimizeResult,
  PdfTextExportResult
} from '../../shared/ipc'
import type { ReaderService } from './readerService'
import type { LibraryStore } from '../store/libraryStore'
import { extractPdfText } from './pdfText'

const MARKS_FILE = 'pdf-marks.json'
const EXPORT_DIR = 'exports'
const MARKS_VERSION = 1

const INK: Record<PdfMarkColor, [number, number, number]> = {
  yellow: [0.98, 0.78, 0.2],
  green: [0.22, 0.72, 0.45],
  blue: [0.25, 0.52, 0.95],
  pink: [0.94, 0.38, 0.62],
  purple: [0.58, 0.38, 0.92]
}

function colorOf(color: PdfMarkColor): ReturnType<typeof rgb> {
  const [red, green, blue] = INK[color] ?? INK.yellow
  return rgb(red, green, blue)
}

function safeFileStem(value: string): string {
  const cleaned = value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
  return (cleaned.length > 0 ? cleaned : 'PDF').slice(0, 80)
}

function timestamp(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(
    now.getMinutes()
  )}${pad(now.getSeconds())}-${String(now.getMilliseconds()).padStart(3, '0')}`
}

function toPdfPoint(point: PdfPoint, width: number, height: number): { x: number; y: number } {
  return {
    x: Math.max(0, Math.min(width, point.x * width)),
    y: Math.max(0, Math.min(height, height - point.y * height))
  }
}

export class PdfToolService {
  private readonly reader: ReaderService
  private readonly store: LibraryStore
  private readonly dataDir: string
  private readonly getProvider: ((source: SourceRecord) => FileSystemProvider) | null
  private writeChain: Promise<void> = Promise.resolve()
  private readonly imageSessions = new Map<
    string,
    { bookId: string; dir: string; format: 'png' | 'jpg'; files: Set<number>; createdAt: number }
  >()
  private readonly insertPicks = new Map<
    string,
    { path: string; name: string; kind: 'pdf' | 'image'; pageCount: number | null }
  >()

  constructor(
    reader: ReaderService,
    store: LibraryStore,
    dataDir: string,
    getProvider?: (source: SourceRecord) => FileSystemProvider
  ) {
    this.reader = reader
    this.store = store
    this.dataDir = dataDir
    this.getProvider = getProvider ?? null
  }

  private marksPath(): string {
    return path.join(this.dataDir, MARKS_FILE)
  }

  async loadMarks(bookId: string): Promise<PdfMark[]> {
    const all = await this.readAllMarks()
    return sanitizePdfMarks(all[bookId]).slice(0, PDF_MARK_MAX_PER_BOOK)
  }

  async saveMarks(bookId: string, marks: PdfMark[]): Promise<void> {
    const clean = sanitizePdfMarks(marks).slice(0, PDF_MARK_MAX_PER_BOOK)
    // 串行化「读-改-写」；同一进程里并发 IPC 不会互相覆盖。
    const task = this.writeChain.then(async () => {
      const all = await this.readAllMarks()
      all[bookId] = clean
      await this.writeAllMarks(all)
    })
    this.writeChain = task.catch(() => undefined)
    await task
  }

  private async readAllMarks(): Promise<Record<string, PdfMark[]>> {
    try {
      const parsed = JSON.parse(await fsp.readFile(this.marksPath(), 'utf8')) as {
        version?: number
        books?: Record<string, unknown>
      }
      if (parsed === null || typeof parsed !== 'object' || parsed.books === null || typeof parsed.books !== 'object') {
        return {}
      }
      const out: Record<string, PdfMark[]> = {}
      for (const [bookId, value] of Object.entries(parsed.books)) {
        if (bookId.length > 0 && bookId.length <= 200) out[bookId] = sanitizePdfMarks(value)
      }
      return out
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') return {}
      // 坏档不阻塞阅读；下一次保存会覆盖它（原文件仍可由用户手动找回）
      console.warn('[pdf] 读取 pdf-marks.json 失败：', error)
      return {}
    }
  }

  private async writeAllMarks(books: Record<string, PdfMark[]>): Promise<void> {
    await fsp.mkdir(this.dataDir, { recursive: true })
    const target = this.marksPath()
    const temp = `${target}.tmp`
    await fsp.writeFile(temp, JSON.stringify({ version: MARKS_VERSION, books }), 'utf8')
    await fsp.rename(temp, target)
  }

  private requireBook(bookId: string): BookItem {
    const book = this.store.getBook(bookId)
    if (book === null) throw new Error(`书库中找不到这本书（${bookId}）`)
    if (book.format !== 'pdf') throw new Error('只有 PDF 支持页面编排与矢量标注')
    return book
  }

  private insertPick(token: string): { path: string; name: string; kind: 'pdf' | 'image'; pageCount: number | null } {
    const pick = this.insertPicks.get(token)
    if (pick === undefined) throw new Error('插入文件已失效，请重新选择')
    return pick
  }

  /** 主进程校验用户从系统对话框选中的文件；只接受 PDF / PNG / JPEG。 */
  async registerInsertFile(filePath: string): Promise<PdfInsertPick> {
    const stats = await fsp.stat(filePath).catch(() => null)
    if (stats === null || !stats.isFile()) throw new Error('选中的文件不存在')
    if (stats.size === 0 || stats.size > 64 * 1024 * 1024) throw new Error('文件为空或超过 64MB')
    const ext = path.extname(filePath).toLowerCase()
    const kind: 'pdf' | 'image' | null =
      ext === '.pdf' ? 'pdf' : ext === '.png' || ext === '.jpg' || ext === '.jpeg' ? 'image' : null
    if (kind === null) throw new Error('只支持 PDF、PNG、JPG')
    let pageCount: number | null = null
    if (kind === 'pdf') {
      const bytes = await fsp.readFile(filePath)
      const doc = await PDFDocument.load(new Uint8Array(bytes))
      pageCount = doc.getPageCount()
      if (pageCount <= 0) throw new Error('选中的 PDF 没有页面')
    }
    const token = randomUUID()
    this.insertPicks.set(token, { path: filePath, name: path.basename(filePath), kind, pageCount })
    return { token, name: path.basename(filePath), kind, pageCount }
  }

  private async exportPath(bookId: string, suffix: string, ext = 'pdf'): Promise<string> {
    const book = this.requireBook(bookId)
    const dir = path.join(this.dataDir, EXPORT_DIR)
    await fsp.mkdir(dir, { recursive: true })
    return path.join(dir, `${safeFileStem(book.title)}-${suffix}-${timestamp()}.${ext}`)
  }

  private async writeBytes(target: string, bytes: Uint8Array): Promise<number> {
    const temp = `${target}.tmp`
    await fsp.writeFile(temp, bytes)
    await fsp.rename(temp, target)
    const stats = await fsp.stat(target)
    return stats.size
  }

  private async writeResult(target: string, bytes: Uint8Array, pageCount: number): Promise<PdfExportResult> {
    const temp = `${target}.tmp`
    await fsp.writeFile(temp, bytes)
    await fsp.rename(temp, target)
    const stats = await fsp.stat(target)
    return {
      path: target,
      fileName: path.basename(target),
      pageCount,
      sizeBytes: stats.size
    }
  }

  async exportOrganized(bookId: string, plan: PdfPagePlan): Promise<PdfExportResult> {
    this.requireBook(bookId)
    const bytes = await this.reader.getFile(bookId)
    const source = await PDFDocument.load(bytes)
    const sourcePages = source.getPageCount()
    const problem = validatePdfPagePlan(plan, sourcePages)
    if (problem !== null) throw new Error(problem)
    if (plan.items.length > PDF_PAGE_PLAN_MAX) throw new Error('页面数量超过上限')

    const output = await PDFDocument.create()
    output.setTitle(`${source.getTitle() ?? 'PDF'}（编排副本）`)
    output.setProducer('Lumenprism')
    output.setCreator('Lumenprism')

    for (const item of plan.items) {
      if (item.sourceIndex === null) {
        output.addPage([item.width ?? 595.28, item.height ?? 841.89])
        continue
      }
      const [copied] = await output.copyPages(source, [item.sourceIndex])
      if (copied === undefined) throw new Error(`复制第 ${item.sourceIndex + 1} 页失败`)
      const added = output.addPage(copied)
      const base = source.getPage(item.sourceIndex).getRotation().angle
      added.setRotation(degrees((base + item.rotation + 360) % 360))
    }

    const target = await this.exportPath(bookId, 'organized')
    return this.writeResult(target, await output.save(), plan.items.length)
  }

  private async embedAnnotationFont(doc: PDFDocument): Promise<PDFFont> {
    if (process.platform === 'win32') {
      for (const file of ['simhei.ttf', 'msyh.ttc']) {
        try {
          const bytes = await fsp.readFile(path.join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts', file))
          doc.registerFontkit(fontkit)
          return await doc.embedFont(bytes, { subset: true })
        } catch {
          // 换下一个候选；最终回退到内置字体
        }
      }
    }
    return doc.embedFont(StandardFonts.Helvetica)
  }

  private drawMark(page: PDFPage, mark: PdfMark, font: PDFFont): void {
    const { width, height } = page.getSize()
    const color = colorOf(mark.color)
    const opacity = mark.tool === 'highlight' ? 0.28 : 0.9

    if (mark.tool === 'highlight' || mark.tool === 'rect') {
      if (mark.rect === null) return
      page.drawRectangle({
        x: mark.rect.x * width,
        y: height - (mark.rect.y + mark.rect.height) * height,
        width: Math.max(0.5, mark.rect.width * width),
        height: Math.max(0.5, mark.rect.height * height),
        color: mark.tool === 'highlight' ? color : undefined,
        opacity,
        borderColor: mark.tool === 'rect' ? color : undefined,
        borderWidth: mark.tool === 'rect' ? 1.5 : 0
      })
      return
    }

    if (mark.tool === 'pen') {
      for (let index = 1; index < mark.points.length; index += 1) {
        const from = toPdfPoint(mark.points[index - 1]!, width, height)
        const to = toPdfPoint(mark.points[index]!, width, height)
        page.drawLine({
          start: from,
          end: to,
          thickness: 1.8,
          color,
          opacity
        })
      }
      return
    }

    if (mark.tool === 'arrow') {
      const start = toPdfPoint(mark.points[0]!, width, height)
      const end = toPdfPoint(mark.points[mark.points.length - 1]!, width, height)
      page.drawLine({ start, end, thickness: 1.8, color, opacity })
      const angle = Math.atan2(end.y - start.y, end.x - start.x)
      const head = 10
      for (const delta of [Math.PI / 7, -Math.PI / 7]) {
        page.drawLine({
          start: end,
          end: {
            x: end.x - head * Math.cos(angle + delta),
            y: end.y - head * Math.sin(angle + delta)
          },
          thickness: 1.8,
          color,
          opacity
        })
      }
      return
    }

    if (mark.tool === 'text') {
      const anchor = toPdfPoint(mark.points[0] ?? { x: 0.1, y: 0.1 }, width, height)
      const size = Math.max(6, Math.min(72, mark.fontSize))
      const lines = mark.text.split(/\r?\n/).slice(0, 20)
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index]!
        if (line.length === 0) continue
        page.drawText(line, {
          x: anchor.x,
          y: Math.max(0, anchor.y - size - index * (size * 1.25)),
          size,
          font,
          color,
          opacity
        })
      }
    }
  }

  async exportAnnotated(bookId: string, marks: PdfMark[]): Promise<PdfExportResult> {
    this.requireBook(bookId)
    const bytes = await this.reader.getFile(bookId)
    const doc = await PDFDocument.load(bytes)
    const pages = doc.getPages()
    const font = await this.embedAnnotationFont(doc)
    const clean = sanitizePdfMarks(marks).slice(0, PDF_MARK_MAX_PER_BOOK)
    let drawn = 0
    for (const mark of clean) {
      const page = pages[mark.pageIndex]
      if (page === undefined) continue
      this.drawMark(page, mark, font)
      drawn += 1
    }
    if (drawn === 0) throw new Error('没有可导出的标注')
    doc.setProducer('Lumenprism')
    doc.setCreator('Lumenprism')
    const target = await this.exportPath(bookId, 'annotated')
    return this.writeResult(target, await doc.save(), pages.length)
  }

  /** B10-T66：抽取文字层并写成 Markdown 副本；页眉 / 页脚重复短行会被去掉。 */
  async exportMarkdown(bookId: string, pages?: number[]): Promise<PdfTextExportResult> {
    const book = this.requireBook(bookId)
    const source = this.store.getSource(book.sourceId)
    if (source === null) throw new Error('所属挂载源已被移除')
    if (this.getProvider === null) throw new Error('PDF 文本导出服务未初始化')
    const provider = this.getProvider(source)
    let pageNumbers: number[] | undefined
    if (pages !== undefined) {
      if (!Array.isArray(pages) || pages.length === 0) throw new Error('请选择要导出的页面')
      const clean = [...new Set(pages)]
        .filter((page) => Number.isInteger(page) && page >= 0)
        .sort((left, right) => left - right)
      if (clean.length === 0) throw new Error('页码范围无效')
      pageNumbers = clean.map((page) => page + 1)
    }
    const extracted = await extractPdfText(book, provider, {
      pageNumbers,
      preserveLines: true,
      maxPages: 5000
    })
    if (extracted.pages.length === 0) throw new Error('没有可抽取的文字（可能是扫描件）')
    const stripped = stripRepeatedPdfLines(extracted.pages)
    const markdown = buildPdfMarkdown(book.title, stripped)
    const target = await this.exportPath(bookId, 'text', 'md')
    const sizeBytes = await this.writeBytes(target, new Uint8Array(Buffer.from(markdown, 'utf8')))
    const charCount = stripped.reduce((sum, page) => sum + page.text.length, 0)
    return {
      path: target,
      fileName: path.basename(target),
      pageCount: stripped.length,
      charCount,
      truncated: extracted.truncated,
      sizeBytes
    }
  }

  /**
   * B10-T69：保守重写（对象流压缩）。
   *
   * pdf-lib 没有线性化能力，这里不伪造 linearized：只重排对象流、保留页面内容，
   * 保存后重新解析一遍确认页数一致，失败不会产出目标文件。
   */
  async optimize(bookId: string): Promise<PdfOptimizeResult> {
    this.requireBook(bookId)
    const original = await this.reader.getFile(bookId)
    const doc = await PDFDocument.load(original)
    const beforePages = doc.getPageCount()
    doc.setProducer('Lumenprism')
    doc.setCreator('Lumenprism')
    const rewritten = await doc.save({ useObjectStreams: true, objectsPerTick: 50 })
    const check = await PDFDocument.load(rewritten)
    if (check.getPageCount() !== beforePages) throw new Error('重写后的 PDF 页数不一致，已取消')
    const target = await this.exportPath(bookId, 'optimized')
    const sizeBytes = await this.writeBytes(target, rewritten)
    const delta = pdfSizeDelta(original.length, sizeBytes)
    return {
      path: target,
      fileName: path.basename(target),
      pageCount: beforePages,
      sizeBytes,
      originalBytes: original.length,
      savedBytes: delta.savedBytes,
      savedPercent: delta.savedPercent,
      linearized: false
    }
  }

  private async imageExportDir(bookId: string): Promise<string> {
    const book = this.requireBook(bookId)
    const dir = path.join(
      this.dataDir,
      EXPORT_DIR,
      `${safeFileStem(book.title)}-images-${timestamp()}`
    )
    await fsp.mkdir(dir, { recursive: true })
    return dir
  }

  /** B10-T65：开始一次流式图片导出；渲染层逐页写，主进程不把整本图留在内存。 */
  async beginImageExport(bookId: string, format: 'png' | 'jpg'): Promise<PdfImageExportStart> {
    if (format !== 'png' && format !== 'jpg') throw new Error('图片格式只支持 PNG / JPG')
    const dir = await this.imageExportDir(bookId)
    const now = Date.now()
    for (const [key, session] of this.imageSessions) {
      if (now - session.createdAt > 60 * 60 * 1000) {
        this.imageSessions.delete(key)
        void fsp.rm(session.dir, { recursive: true, force: true }).catch(() => undefined)
      }
    }
    const token = randomUUID()
    this.imageSessions.set(token, { bookId, dir, format, files: new Set(), createdAt: now })
    return { token, dir }
  }

  async writeImageExport(token: string, pageIndex: number, dataBase64: string): Promise<void> {
    const session = this.imageSessions.get(token)
    if (session === undefined) throw new Error('图片导出会话已失效')
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex > 100_000) throw new Error('页索引无效')
    const payload = dataBase64.includes(',') ? dataBase64.slice(dataBase64.indexOf(',') + 1) : dataBase64
    if (payload.length === 0 || payload.length > 45 * 1024 * 1024) throw new Error('图片数据为空或过大')
    const bytes = Buffer.from(payload, 'base64')
    if (bytes.length === 0) throw new Error('图片数据为空')
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    const isJpg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    if ((session.format === 'png' && !isPng) || (session.format === 'jpg' && !isJpg)) {
      throw new Error('图片内容与导出格式不一致')
    }
    const ext = session.format === 'png' ? 'png' : 'jpg'
    const target = path.join(session.dir, `page-${String(pageIndex + 1).padStart(4, '0')}.${ext}`)
    const temp = `${target}.tmp`
    await fsp.writeFile(temp, bytes)
    await fsp.rename(temp, target)
    session.files.add(pageIndex)
  }

  async finishImageExport(token: string): Promise<PdfImageExportFinish> {
    const session = this.imageSessions.get(token)
    if (session === undefined) throw new Error('图片导出会话已失效')
    if (session.files.size === 0) {
      await fsp.rm(session.dir, { recursive: true, force: true }).catch(() => undefined)
      this.imageSessions.delete(token)
      throw new Error('没有导出任何页面')
    }
    this.imageSessions.delete(token)
    const files = [...session.files]
      .sort((left, right) => left - right)
      .map((page) => path.join(session.dir, `page-${String(page + 1).padStart(4, '0')}.${session.format === 'png' ? 'png' : 'jpg'}`))
    return { dir: session.dir, files, pageCount: files.length }
  }

  async abortImageExport(token: string): Promise<void> {
    const session = this.imageSessions.get(token)
    if (session === undefined) return
    this.imageSessions.delete(token)
    await fsp.rm(session.dir, { recursive: true, force: true }).catch(() => undefined)
  }

  private async copyRange(
    output: PDFDocument,
    source: PDFDocument,
    from: number,
    to: number
  ): Promise<void> {
    if (to < from) return
    const indices = Array.from({ length: to - from + 1 }, (_, index) => from + index)
    const copied = await output.copyPages(source, indices)
    for (const page of copied) output.addPage(page)
  }

  /** B10-T67：把图片或另一份 PDF 插入到指定页之后；原文件不改，另存副本。 */
  async insertFile(bookId: string, afterIndex: number, token: string): Promise<PdfInsertResult> {
    const book = this.requireBook(bookId)
    const pick = this.insertPick(token)
    const original = await this.reader.getFile(bookId)
    const source = await PDFDocument.load(original)
    const sourcePages = source.getPageCount()
    if (!Number.isInteger(afterIndex) || afterIndex < -1 || afterIndex >= sourcePages) {
      throw new Error(`插入位置必须在第 1–${sourcePages} 页之后`)
    }
    const output = await PDFDocument.create()
    output.setTitle(`${book.title}（插入副本）`)
    output.setProducer('Lumenprism')
    output.setCreator('Lumenprism')
    await this.copyRange(output, source, 0, afterIndex)
    let insertedPages = 0
    if (pick.kind === 'pdf') {
      const inserted = await PDFDocument.load(new Uint8Array(await fsp.readFile(pick.path)))
      insertedPages = inserted.getPageCount()
      if (insertedPages === 0) throw new Error('要插入的 PDF 没有页面')
      await this.copyRange(output, inserted, 0, insertedPages - 1)
    } else {
      const bytes = new Uint8Array(await fsp.readFile(pick.path))
      const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      const image = isPng ? await output.embedPng(bytes) : await output.embedJpg(bytes)
      const maxSide = 1440
      const scale = Math.min(1, maxSide / Math.max(image.width, image.height))
      const page = output.addPage([image.width * scale, image.height * scale])
      page.drawImage(image, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() })
      insertedPages = 1
    }
    await this.copyRange(output, source, afterIndex + 1, sourcePages - 1)
    const target = await this.exportPath(bookId, 'inserted')
    const result = await this.writeResult(target, await output.save(), sourcePages + insertedPages)
    this.insertPicks.delete(token)
    return { ...result, insertedPages, sourceName: pick.name }
  }
}
