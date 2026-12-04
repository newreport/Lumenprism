/**
 * PDF 文本抽取（B9 全库检索用）。
 *
 * 只在主进程里跑：用 pdfjs 的 legacy 构建按页拿 textContent，不解码图片、不渲染。
 * 渲染层的 PDF 阅读器仍走它自己的 worker，这里不共享状态 —— 索引是**可重建缓存**，
 * 失败了下次搜索再试，不影响打开书。
 */

import type { BookItem, FileSystemProvider } from '@reader/core'

/** 单本 PDF 文本抽取上限：超过这个体积的 PDF 多半是扫描件/画册，抽文本只会拖慢检索。 */
export const PDF_TEXT_MAX_BYTES = 64 * 1024 * 1024
/** 单页文本上限：防止极端 PDF 一页几百万字符把索引撑爆。 */
const MAX_PAGE_CHARS = 200_000

export interface PdfTextPage {
  index: number
  title: string
  text: string
}

export interface PdfTextResult {
  pages: PdfTextPage[]
  charCount: number
  /** 页数太多被截断 */
  truncated: boolean
}

type PdfTextItem = { str?: string; hasEOL?: boolean }

type PdfPageProxy = {
  getTextContent(): Promise<{ items: PdfTextItem[] }>
  cleanup(): void
}

type PdfDocumentProxy = {
  numPages: number
  getPage(index: number): Promise<PdfPageProxy>
  destroy(): Promise<void>
}

interface PdfJsModule {
  getDocument(options: Record<string, unknown>): {
    promise: Promise<PdfDocumentProxy>
    destroy(): Promise<void>
  }
}

/** 原生动态 import：主进程产物是 CJS，直接用 `import()` 会被转译成 require。 */
const nativeImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<unknown>

export async function extractPdfText(
  book: BookItem,
  provider: FileSystemProvider,
  options: {
    maxPages?: number
    signal?: AbortSignal
    /** 1 起页号；省略表示前 maxPages 页。用于只导出用户选中的页。 */
    pageNumbers?: readonly number[]
    /** 是否保留 PDF 的换行信息；检索只要扁平文本，Markdown 导出需要换行。 */
    preserveLines?: boolean
  } = {}
): Promise<PdfTextResult> {
  if (book.sizeBytes > PDF_TEXT_MAX_BYTES) {
    throw new Error('PDF 体积超过 64MB，已跳过大文本索引')
  }
  const bytes = await provider.readAll(book.uri)
  const pdfjs = (await nativeImport('pdfjs-dist/legacy/build/pdf.mjs')) as PdfJsModule
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    // Node 环境没有 DOM canvas，只用文本层
    disableAutoFetch: true,
    disableStream: true
  })
  const doc = await loadingTask.promise
  const pages: PdfTextPage[] = []
  let charCount = 0
  let truncated = false
  try {
    const maxPages = Math.max(1, Math.min(20_000, Math.trunc(options.maxPages ?? 5000)))
    const validRequested = options.pageNumbers
      ?.filter((page) => Number.isInteger(page) && page >= 1 && page <= doc.numPages)
    const pageNumbers = options.pageNumbers !== undefined
      ? [...new Set(validRequested ?? [])].sort((left, right) => left - right).slice(0, maxPages)
      : Array.from({ length: Math.min(doc.numPages, maxPages) }, (_, index) => index + 1)
    if (options.pageNumbers === undefined) {
      if (doc.numPages > pageNumbers.length) truncated = true
    } else if ((validRequested?.length ?? 0) > pageNumbers.length) {
      truncated = true
    }
    for (const pageNumber of pageNumbers) {
      if (options.signal?.aborted === true) {
        const error = new Error('搜索已取消')
        error.name = 'AbortError'
        throw error
      }
      const page = await doc.getPage(pageNumber)
      try {
        const content = await page.getTextContent()
        const parts: string[] = []
        for (const item of content.items) {
          if (typeof item.str !== 'string') continue
          parts.push(item.str)
          if (options.preserveLines === true) {
            if (item.hasEOL === true) parts.push('\n')
            else parts.push(' ')
          } else {
            parts.push(' ')
          }
        }
        const joined = parts.join('')
        const text = (
          options.preserveLines === true
            ? joined
                .replace(/[ \t]+\n/g, '\n')
                .replace(/\n{3,}/g, '\n\n')
                .replace(/[ \t]{2,}/g, ' ')
            : joined.replace(/\s+/g, ' ')
        )
          .trim()
          .slice(0, MAX_PAGE_CHARS)
        if (text.length === 0) continue
        pages.push({ index: pageNumber - 1, title: `PDF p.${pageNumber}`, text })
        charCount += text.length
      } finally {
        page.cleanup()
      }
    }
  } finally {
    await doc.destroy().catch(() => undefined)
  }
  return { pages, charCount, truncated }
}
