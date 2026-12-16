import type { BookFormat, BookKind } from '@reader/core'
import { IPC } from './channels'

/** 打开一本书后拿到的容器信息，渲染进程据此选择渲染内核。 */
export interface OpenBookResult {
  bookId: string
  format: BookFormat
  kind: BookKind
  pageCount: number
  /** true 表示渲染进程需要整包取回（PDF），false 表示按页 IPC 取 */
  needsWholeFile: boolean
}

export interface PagePayload {
  data: Uint8Array
  mediaType: string
}

/** 漫画页的像素尺寸；只用于排版宽高比，不参与渲染。 */
export interface ComicPageSize {
  width: number
  height: number
}

/** PDF 导出副本的结果；原文件从不改写。 */
export interface PdfExportResult {
  path: string
  fileName: string
  pageCount: number
  sizeBytes: number
}

/** B10：PDF 文本导出 Markdown 的结果。 */
export interface PdfTextExportResult {
  path: string
  fileName: string
  pageCount: number
  charCount: number
  truncated: boolean
  sizeBytes: number
}

/** B10：PDF 保守重写（对象流压缩）的结果。 */
export interface PdfOptimizeResult extends PdfExportResult {
  originalBytes: number
  savedBytes: number
  savedPercent: number
  /** pdf-lib 不做线性化；这里固定 false，避免 UI 把重写说成 linearized。 */
  linearized: false
}

export interface PdfImageExportStart {
  token: string
  /** 本次导出的子目录（只在数据根 exports/ 下） */
  dir: string
}

export interface PdfImageExportFinish {
  dir: string
  files: string[]
  pageCount: number
}

export interface PdfInsertPick {
  token: string
  name: string
  kind: 'pdf' | 'image'
  /** PDF 的总页数；图片为 null */
  pageCount: number | null
}

export interface PdfInsertResult extends PdfExportResult {
  insertedPages: number
  sourceName: string
}
