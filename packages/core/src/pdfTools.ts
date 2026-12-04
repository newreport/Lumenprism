/**
 * PDF 页面编排与矢量标注的纯函数。
 *
 * 这里只放「不依赖 pdf-lib / DOM」的数据与几何：
 *  - 页面计划（顺序、旋转、空白页）由渲染层编辑，主进程按计划重排；
 *  - 标注坐标统一用页面归一化坐标（0..1），导出时再乘页面宽高。
 *
 * 这样编排/标注的合法性可以在 Node 里直接断言，不必起 Electron。
 */

import type { AnnotationColor } from './annotations'

export const PDF_PAGE_PLAN_MAX = 5000
export const PDF_MARK_MAX_PER_BOOK = 3000
export const PDF_MARK_MAX_POINTS = 4000
export const PDF_TEXT_MAX = 500

export type PdfMarkTool = 'pen' | 'highlight' | 'rect' | 'arrow' | 'text'
export type PdfMarkColor = AnnotationColor

export interface PdfPoint {
  x: number
  y: number
}

export interface PdfMark {
  id: string
  pageIndex: number
  tool: PdfMarkTool
  color: PdfMarkColor
  /** 画笔路径；其他工具也可用它表达箭头起点/终点（首尾两点） */
  points: PdfPoint[]
  /** 矩形 / 高亮区域；归一化坐标 */
  rect: { x: number; y: number; width: number; height: number } | null
  /** 文字内容（仅 text） */
  text: string
  /** 文字字号，单位为 PDF point */
  fontSize: number
  createdAt: number
}

/** 页面计划的一项：
 *  - sourceIndex 为原 PDF 页索引（0 起）；null 表示插入的空白页；
 *  - rotation 是**追加**到原页旋转角上的角度（0/90/180/270）；
 *  - width/height 只在空白页使用（PDF point）。
 */
export interface PdfPagePlanItem {
  id: string
  sourceIndex: number | null
  rotation: number
  width?: number
  height?: number
}

export interface PdfPagePlan {
  items: PdfPagePlanItem[]
}

export interface PdfMarkRect {
  x: number
  y: number
  width: number
  height: number
}

export function isPdfMarkTool(value: unknown): value is PdfMarkTool {
  return value === 'pen' || value === 'highlight' || value === 'rect' || value === 'arrow' || value === 'text'
}

export function isPdfMarkColor(value: unknown): value is PdfMarkColor {
  return value === 'yellow' || value === 'green' || value === 'blue' || value === 'pink' || value === 'purple'
}

export function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

export function normalizePdfRotation(value: number): number {
  if (!Number.isFinite(value)) return 0
  const rounded = Math.round(value / 90) * 90
  return ((rounded % 360) + 360) % 360
}

export function normalizePdfPoint(point: PdfPoint): PdfPoint {
  return { x: clampUnit(point.x), y: clampUnit(point.y) }
}

export function normalizePdfRect(rect: PdfMarkRect): PdfMarkRect {
  const x = clampUnit(Math.min(rect.x, rect.x + rect.width))
  const y = clampUnit(Math.min(rect.y, rect.y + rect.height))
  const right = clampUnit(Math.max(rect.x, rect.x + rect.width))
  const bottom = clampUnit(Math.max(rect.y, rect.y + rect.height))
  return { x, y, width: right - x, height: bottom - y }
}

/** 把一批点收敛到 0..1，并去掉连续重复点（画笔在 pointermove 上会大量重复）。 */
export function normalizePdfPoints(points: readonly PdfPoint[]): PdfPoint[] {
  const out: PdfPoint[] = []
  for (const point of points.slice(0, PDF_MARK_MAX_POINTS)) {
    const next = normalizePdfPoint(point)
    const previous = out[out.length - 1]
    if (previous !== undefined && Math.abs(previous.x - next.x) < 0.0005 && Math.abs(previous.y - next.y) < 0.0005) {
      continue
    }
    out.push(next)
  }
  return out
}

/** 从两点构造矩形（允许反向拖动）。 */
export function pdfRectFromPoints(start: PdfPoint, end: PdfPoint): PdfMarkRect {
  return normalizePdfRect({
    x: start.x,
    y: start.y,
    width: end.x - start.x,
    height: end.y - start.y
  })
}

/** 画笔点列 → SVG path 的 `d`（归一化坐标，导出层会先缩放）。 */
export function pdfMarkPath(points: readonly PdfPoint[], width = 1, height = 1): string {
  if (points.length === 0) return ''
  const first = points[0]!
  const commands = [`M ${(first.x * width).toFixed(4)} ${(first.y * height).toFixed(4)}`]
  for (let index = 1; index < points.length; index += 1) {
    const point = points[index]!
    commands.push(`L ${(point.x * width).toFixed(4)} ${(point.y * height).toFixed(4)}`)
  }
  return commands.join(' ')
}

/** 标注是否值得保留（空画笔 / 零面积矩形不算）。 */
export function isMeaningfulPdfMark(mark: PdfMark): boolean {
  if (!Number.isInteger(mark.pageIndex) || mark.pageIndex < 0) return false
  if (mark.tool === 'text') return mark.text.trim().length > 0
  if (mark.tool === 'pen') return mark.points.length >= 2
  if (mark.tool === 'arrow') return mark.points.length >= 2
  return mark.rect !== null && mark.rect.width > 0.001 && mark.rect.height > 0.001
}

export function normalizePdfMark(mark: PdfMark): PdfMark | null {
  if (!isPdfMarkTool(mark.tool) || !isPdfMarkColor(mark.color)) return null
  const points = normalizePdfPoints(mark.points)
  const rect = mark.rect === null ? null : normalizePdfRect(mark.rect)
  const text = typeof mark.text === 'string' ? mark.text.slice(0, PDF_TEXT_MAX) : ''
  const fontSize = Math.max(6, Math.min(96, Number.isFinite(mark.fontSize) ? mark.fontSize : 14))
  const next: PdfMark = {
    id: mark.id.slice(0, 100),
    pageIndex: Math.max(0, Math.trunc(mark.pageIndex)),
    tool: mark.tool,
    color: mark.color,
    points,
    rect,
    text,
    fontSize,
    createdAt: Number.isFinite(mark.createdAt) ? mark.createdAt : Date.now()
  }
  return isMeaningfulPdfMark(next) ? next : null
}

/** 读盘/同步来的标注一律走这里清洗；上限防止坏文件把渲染器拖死。 */
export function sanitizePdfMarks(value: unknown): PdfMark[] {
  if (!Array.isArray(value)) return []
  const out: PdfMark[] = []
  for (const item of value.slice(0, PDF_MARK_MAX_PER_BOOK)) {
    if (item === null || typeof item !== 'object') continue
    const mark = normalizePdfMark(item as PdfMark)
    if (mark !== null) out.push(mark)
  }
  return out
}

export function createPdfPagePlan(pageCount: number): PdfPagePlan {
  const count = Math.max(0, Math.min(PDF_PAGE_PLAN_MAX, Math.trunc(pageCount)))
  return {
    items: Array.from({ length: count }, (_, index) => ({
      id: `p${index}-${index}`,
      sourceIndex: index,
      rotation: 0
    }))
  }
}

export function movePdfPlanItem(plan: PdfPagePlan, from: number, to: number): PdfPagePlan {
  if (!Number.isInteger(from) || !Number.isInteger(to)) return plan
  if (from < 0 || from >= plan.items.length || to < 0 || to >= plan.items.length || from === to) return plan
  const items = plan.items.slice()
  const [item] = items.splice(from, 1)
  if (item === undefined) return plan
  items.splice(to, 0, item)
  return { items }
}

export function rotatePdfPlanItem(plan: PdfPagePlan, index: number, delta = 90): PdfPagePlan {
  if (!Number.isInteger(index) || index < 0 || index >= plan.items.length) return plan
  const items = plan.items.slice()
  const item = items[index]!
  items[index] = { ...item, rotation: normalizePdfRotation(item.rotation + delta) }
  return { items }
}

export function deletePdfPlanItem(plan: PdfPagePlan, index: number): PdfPagePlan {
  if (!Number.isInteger(index) || index < 0 || index >= plan.items.length) return plan
  return { items: plan.items.filter((_, itemIndex) => itemIndex !== index) }
}

/**
 * 在 `after` 之后插入一张空白页。
 * `width/height` 默认取自「当前页」的 PDF point 尺寸，调用方负责传。
 */
export function insertBlankPdfPage(
  plan: PdfPagePlan,
  after: number,
  width = 595.28,
  height = 841.89
): PdfPagePlan {
  if (plan.items.length >= PDF_PAGE_PLAN_MAX) return plan
  const at = Math.max(0, Math.min(plan.items.length, Math.trunc(after) + 1))
  const blank: PdfPagePlanItem = {
    id: `blank-${Date.now()}-${plan.items.length}`,
    sourceIndex: null,
    rotation: 0,
    width: Math.max(1, Math.min(20000, width)),
    height: Math.max(1, Math.min(20000, height))
  }
  const items = plan.items.slice()
  items.splice(at, 0, blank)
  return { items }
}

/**
 * 导出前校验：源页索引必须合法且不重复。
 *
 * 允许「少页」——删除是编排的正式能力，导出副本只包含计划里剩下的页；
 * 但不允许重复源页（同一页复制两份会让页数统计与缩略图对不上）。
 */
export function validatePdfPagePlan(plan: PdfPagePlan, sourcePageCount: number): string | null {
  if (!Array.isArray(plan.items) || plan.items.length === 0) return '页面计划为空'
  if (plan.items.length > PDF_PAGE_PLAN_MAX) return '页面数量超过上限'
  const seen = new Set<number>()
  for (const item of plan.items) {
    if (item.sourceIndex === null) {
      if (!Number.isFinite(item.width) || !Number.isFinite(item.height)) return '空白页尺寸无效'
      continue
    }
    if (!Number.isInteger(item.sourceIndex) || item.sourceIndex < 0 || item.sourceIndex >= sourcePageCount) {
      return `源页索引无效：${String(item.sourceIndex)}`
    }
    if (seen.has(item.sourceIndex)) return `源页重复：${item.sourceIndex + 1}`
    seen.add(item.sourceIndex)
    if (normalizePdfRotation(item.rotation) !== item.rotation) return '旋转角度必须是 90 的倍数'
  }
  return null
}

/** 不依赖 canvas 的缩略图比例：供页面编排列表在缩略图未到时占位。 */
export function pdfAspectOrFallback(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return 1.414
  return height / width
}
