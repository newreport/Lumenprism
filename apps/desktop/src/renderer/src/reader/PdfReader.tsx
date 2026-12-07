import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import * as pdfjsLib from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { buildFlowLayout, nearestIndexAtOffset } from '@reader/core'
import { useElementWidth, useZoomAnchor, readableError } from './shared/hooks'
import type { ReaderCommonProps, ReaderHandle } from './shared/types'
import type { ComicDirection } from '@reader/core'
import type {
  OutlineNode,
  PageBookmark,
  Annotation,
  AnnotationRect,
  AnnotationColor,
  AnnotationKind,
  PdfMark,
  PdfMarkColor,
  PdfMarkTool
} from '@reader/core'
import {
  ANNOTATION_COLORS,
  normalizePdfMark,
  normalizePdfPoints,
  pdfMarkPath,
  pdfRectFromPoints
} from '@reader/core'
import { resolvePdfLabels, resolvePdfOutline } from './pdf/pdfOutline'
import { type PdfPanelTab, PDF_PANEL_TABS, PdfOutlineContent, PdfThumbnailGrid, PdfNotesPanel, PdfSearchPanel, PdfBookmarksContent } from './pdf/PdfSidePanel'
import { PdfRightPanelContent, PDF_RIGHT_TABS, type PdfRightTab } from './pdf/PdfRightPanel'
import { ReaderPanelHost } from '@/features/reader-shell/ReaderPanelHost'
import { PdfOrganizeDialog } from './pdf/PdfOrganizeDialog'
import { PdfWorkflowDialog } from './pdf/PdfWorkflowDialog'
import { AiPanel, type AiInitialRequest } from './shared/AiPanel'
import { DictionaryPanel } from './shared/DictionaryPanel'
import { BookIcon, ChevronLeftIcon, ChevronRightIcon, ImportIcon, SparkIcon } from '@/components/icons'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

const MAX_COLUMN = 900
const DEFAULT_ASPECT = 1.414
const NO_ANNOTATIONS: Annotation[] = []
const NO_MARKS: PdfMark[] = []
/** 页与页之间 / 首尾的留白（px）：估高、几何、DOM 三处必须是同一个数 */
const PAGE_GAP = 12

/** PDF 文字层选区的渲染层草稿；偏移与 rect 都在这里定好，保存时只补颜色/笔记。 */
export interface PdfSelectionDraft {
  pageIndex: number
  startOffset: number
  endOffset: number
  quote: string
  rects: AnnotationRect[]
  x: number
  y: number
}

const PDF_ANNOTATION_FILL: Record<Annotation['color'], string> = {
  yellow: 'rgba(250, 204, 21, 0.34)',
  green: 'rgba(74, 222, 128, 0.28)',
  blue: 'rgba(96, 165, 250, 0.30)',
  pink: 'rgba(244, 114, 182, 0.26)',
  purple: 'rgba(167, 139, 250, 0.30)'
}

/** 矢量标注在 SVG 覆盖层上的描边色（与导出用的 Color 同一组语义）。 */
const PDF_MARK_HEX: Record<PdfMarkColor, string> = {
  yellow: '#facc15',
  green: '#4ade80',
  blue: '#60a5fa',
  pink: '#f472b6',
  purple: '#a78bfa'
}

const MARK_TOOL_OPTIONS: ReadonlyArray<{ key: PdfMarkTool; label: string; testId: string }> = [
  { key: 'pen', get label() { return t('pdf.mark.pen') }, testId: 'pdf-mark-tool-pen' },
  { key: 'highlight', get label() { return t('pdf.mark.highlight') }, testId: 'pdf-mark-tool-highlight' },
  { key: 'rect', get label() { return t('pdf.mark.rect') }, testId: 'pdf-mark-tool-rect' },
  { key: 'arrow', get label() { return t('pdf.mark.arrow') }, testId: 'pdf-mark-tool-arrow' },
  { key: 'text', get label() { return t('pdf.mark.text') }, testId: 'pdf-mark-tool-text' }
]

interface PageDraft {
  tool: Exclude<PdfMarkTool, 'text'>
  start: { x: number; y: number }
  points: { x: number; y: number }[]
  rect: { x: number; y: number; width: number; height: number } | null
}

interface PdfLinkRect {
  left: number
  top: number
  width: number
  height: number
  target: number
}

/** 把 PDF 的 Link annotation dest 解析成 0 起页索引；解析不了就当没有链接。 */
async function resolveLinkTarget(doc: PDFDocumentProxy, dest: unknown): Promise<number | null> {
  try {
    let resolved: unknown = dest
    if (typeof dest === 'string') resolved = await doc.getDestination(dest)
    if (!Array.isArray(resolved) || resolved.length === 0) return null
    const ref = resolved[0]
    if (typeof ref === 'number') return ref >= 0 ? ref : null
    if (ref !== null && typeof ref === 'object') {
      const index = await doc.getPageIndex(ref as never)
      return index >= 0 ? index : null
    }
    return null
  } catch {
    return null
  }
}

const PdfPage = memo(function PdfPage({
  doc,
  index,
  baseWidth,
  zoom,
  assumedAspect,
  onAspect,
  annotations,
  marks,
  markTool,
  markColor,
  textDraft,
  onCreateMark,
  onSelect,
  onAnnotationClick,
  onLink
}: {
  doc: PDFDocumentProxy
  index: number
  baseWidth: number
  zoom: number
  /** 还没量到真实宽高比时占位用的值（与虚拟列表的估高同源，避免首帧跳动） */
  assumedAspect: number
  onAspect(index: number, aspect: number): void
  annotations: readonly Annotation[]
  marks: readonly PdfMark[]
  markTool: PdfMarkTool | null
  markColor: PdfMarkColor
  textDraft: string
  onCreateMark(mark: PdfMark): void
  onSelect(selection: PdfSelectionDraft | null): void
  onAnnotationClick(id: string): void
  onLink(pageIndex: number): void
}): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const textLayerRef = useRef<HTMLDivElement | null>(null)
  const pageRef = useRef<HTMLDivElement | null>(null)
  const [measured, setMeasured] = useState<number | null>(null)
  const aspect = measured ?? assumedAspect
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [message, setMessage] = useState('')
  const [draft, setDraft] = useState<PageDraft | null>(null)
  const [links, setLinks] = useState<PdfLinkRect[]>([])

  const pointOf = (event: React.PointerEvent<SVGSVGElement>): { x: number; y: number } | null => {
    const page = pageRef.current
    if (page === null) return null
    const rect = page.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
    }
  }

  const beginMark = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (markTool === null) return
    event.preventDefault()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 合成事件 / 触控笔取消时没有活动 pointer，绘制仍然继续
    }
    const point = pointOf(event)
    if (point === null) return
    if (markTool === 'text') {
      const text = textDraft.trim()
      if (text.length === 0) return
      onCreateMark({
        id: `m-${Date.now()}-${index}`,
        pageIndex: index,
        tool: 'text',
        color: markColor,
        points: [point],
        rect: null,
        text: text.slice(0, 500),
        fontSize: 16,
        createdAt: Date.now()
      })
      return
    }
    setDraft({
      tool: markTool,
      start: point,
      points: [point],
      rect: markTool === 'pen' ? null : pdfRectFromPoints(point, point)
    })
  }

  const moveMark = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (draft === null) return
    const point = pointOf(event)
    if (point === null) return
    if (draft.tool === 'pen') {
      setDraft({ ...draft, points: normalizePdfPoints([...draft.points, point]) })
    } else if (draft.tool === 'highlight' || draft.tool === 'rect') {
      setDraft({ ...draft, rect: pdfRectFromPoints(draft.start, point), points: [draft.start, point] })
    } else {
      setDraft({ ...draft, points: [draft.start, point] })
    }
  }

  const endMark = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (draft === null) return
    const point = pointOf(event) ?? draft.points[draft.points.length - 1] ?? draft.start
    let points = draft.points
    let rect = draft.rect
    if (draft.tool === 'pen') points = normalizePdfPoints([...draft.points, point])
    if (draft.tool === 'arrow') points = [draft.start, point]
    if (draft.tool === 'highlight' || draft.tool === 'rect') rect = pdfRectFromPoints(draft.start, point)
    setDraft(null)
    onCreateMark({
      id: `m-${Date.now()}-${index}-${draft.tool}`,
      pageIndex: index,
      tool: draft.tool,
      color: markColor,
      points,
      rect,
      text: '',
      fontSize: 16,
      createdAt: Date.now()
    })
  }

  const svgPoint = (point: { x: number; y: number }): { x: number; y: number } => ({
    x: point.x * 1000,
    y: point.y * 1000
  })

  useEffect(() => {
    let cancelled = false
    let task: { cancel(): void; promise: Promise<void> } | null = null
    let textTask: { cancel(): void } | null = null

    async function render(): Promise<void> {
      setStatus('loading')
      const page = await doc.getPage(index + 1)
      if (cancelled) return
      const base = page.getViewport({ scale: 1 })
      const nextAspect = base.height / base.width
      setMeasured(nextAspect)
      onAspect(index, nextAspect)

      const canvas = canvasRef.current
      if (!canvas) return
      const pixelRatio = Math.min(Math.max(window.devicePixelRatio || 1, 1.5), 2.5)
      const viewport = page.getViewport({
        scale: (Math.max(1, baseWidth) * pixelRatio) / base.width
      })
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      const context = canvas.getContext('2d')
      if (!context) throw new Error(t('pdf.no-canvas'))
      context.clearRect(0, 0, canvas.width, canvas.height)

      const renderTask = page.render({ canvasContext: context, viewport })
      task = renderTask
      const textLayer = textLayerRef.current
      if (textLayer !== null) {
        // 文字层按**未缩放**的 CSS 视口排；外层 wrapper 再 scale(zoom)，
        // 这样文字与 canvas 的 CSS 尺寸一致，缩放时选区也不会漂。
        const textViewport = page.getViewport({ scale: Math.max(1, baseWidth) / base.width })
        const layer = new pdfjsLib.TextLayer({
          textContentSource: await page.getTextContent(),
          container: textLayer,
          viewport: textViewport
        })
        textTask = layer
        try {
          await layer.render()
        } catch {
          // 文字层失败不能连累页面出图；没有文字层只是不能选中文字。
        }
      }
      await renderTask.promise
      if (cancelled) return
      setStatus('ready')
    }

    void render().catch((error: unknown) => {
      if (cancelled) return
      setMessage(readableError(error, t('pdf.render-failed')))
      setStatus('error')
    })

    return () => {
      cancelled = true
      try {
        task?.cancel()
      } catch {
        // 取消已被完成的任务会抛错，忽略
      }
      try {
        textTask?.cancel()
      } catch {
        // 同上
      }
    }
  }, [doc, index, baseWidth, onAspect])

  // B10-T68：Link 注释覆盖层。只解析文档内部跳转；外部 URL 不在这里抢点击。
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const page = await doc.getPage(index + 1)
        const unit = page.getViewport({ scale: 1 })
        const viewport = page.getViewport({ scale: Math.max(1, baseWidth) / unit.width })
        const annotations = (await page.getAnnotations({ intent: 'display' })) as Array<{
          subtype?: string
          rect?: number[]
          dest?: unknown
        }>
        const found: PdfLinkRect[] = []
        for (const annotation of annotations) {
          if (annotation.subtype !== 'Link' || !Array.isArray(annotation.rect) || annotation.rect.length !== 4) {
            continue
          }
          const target = await resolveLinkTarget(doc, annotation.dest)
          if (target === null) continue
          const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(annotation.rect)
          const left = Math.min(x1 ?? 0, x2 ?? 0)
          const top = Math.min(y1 ?? 0, y2 ?? 0)
          const linkWidth = Math.abs((x2 ?? 0) - (x1 ?? 0))
          const linkHeight = Math.abs((y2 ?? 0) - (y1 ?? 0))
          if (linkWidth <= 0 || linkHeight <= 0) continue
          found.push({
            left: left / viewport.width,
            top: top / viewport.height,
            width: linkWidth / viewport.width,
            height: linkHeight / viewport.height,
            target
          })
        }
        if (!cancelled) setLinks(found)
      } catch {
        if (!cancelled) setLinks([])
      }
    })()
    return () => {
      cancelled = true
    }
  }, [doc, index, baseWidth])

  const width = Math.max(1, baseWidth)
  // aspect 存的是「页高 / 页宽」（A4 约 1.414），所以页高是宽 × aspect；除反了会把整页压扁。
  const height = Math.round(width * aspect * zoom)

  const handleMouseUp = (): void => {
    const selection = window.getSelection()
    const layer = textLayerRef.current
    const pageEl = pageRef.current
    if (layer === null || pageEl === null) return
    if (selection === null || selection.isCollapsed || selection.rangeCount === 0) {
      onSelect(null)
      return
    }
    const range = selection.getRangeAt(0)
    if (!layer.contains(range.startContainer) || !layer.contains(range.endContainer)) {
      onSelect(null)
      return
    }
    const quote = selection.toString().replace(/\s+/g, ' ').trim().slice(0, 2000)
    if (quote.length === 0) {
      onSelect(null)
      return
    }
    // 先固化几何矩形，再做前缀 Range 的字符串测量；后者会触发布局，
    // 在某些 Chromium 版本上会让原 Range 的 client rects 变成空。
    const rawRects = [...range.getClientRects()].map((clientRect) => ({
      left: clientRect.left,
      top: clientRect.top,
      width: clientRect.width,
      height: clientRect.height
    }))
    const prefix = document.createRange()
    prefix.selectNodeContents(layer)
    try {
      prefix.setEnd(range.startContainer, range.startOffset)
    } catch {
      onSelect(null)
      return
    }
    const startOffset = prefix.toString().length
    const endOffset = startOffset + selection.toString().length
    const pageRect = pageEl.getBoundingClientRect()
    if (pageRect.width <= 0 || pageRect.height <= 0 || endOffset <= startOffset) {
      onSelect(null)
      return
    }
    const rects: AnnotationRect[] = []
    for (const clientRect of rawRects) {
      const x = (clientRect.left - pageRect.left) / pageRect.width
      const y = (clientRect.top - pageRect.top) / pageRect.height
      const w = clientRect.width / pageRect.width
      const h = clientRect.height / pageRect.height
      if (w <= 0 || h <= 0 || x >= 1 || y >= 1) continue
      rects.push({
        pageIndex: index,
        x: Math.max(0, Math.min(1, x)),
        y: Math.max(0, Math.min(1, y)),
        width: Math.min(1 - Math.max(0, x), w),
        height: Math.min(1 - Math.max(0, y), h)
      })
    }
    const anchor = range.getBoundingClientRect()
    onSelect({
      pageIndex: index,
      startOffset,
      endOffset,
      quote,
      rects: rects.slice(0, 200),
      x: Math.min(Math.max(12, window.innerWidth - 260), Math.max(12, anchor.left + anchor.width / 2 - 125)),
      y: anchor.top > 90 ? anchor.top - 46 : anchor.bottom + 10
    })
    selection.removeAllRanges()
  }

  return (
    <div className="flex justify-center" style={{ height }}>
      <div
        ref={pageRef}
        data-testid="pdf-page"
        data-page-index={index}
        className="relative h-full"
        style={{ width: Math.round(width * zoom) }}
        onMouseUp={handleMouseUp}
      >
        {status === 'error' ? (
          <div className="flex h-full w-full items-center justify-center rounded-md bg-white/[0.05] px-6 text-center text-[12px] text-white/50">
            {message || t('pdf.render-failed')}
          </div>
        ) : null}
        <canvas
          ref={canvasRef}
          className="lp-page-image block h-full w-full bg-white shadow-[0_8px_30px_-12px_rgba(0,0,0,0.6)] transition-opacity duration-300"
          style={{ opacity: status === 'ready' ? 1 : 0.3 }}
        />
        <div
          className="pointer-events-none absolute left-0 top-0 overflow-hidden"
          style={{
            width,
            height: width * aspect,
            transform: `scale(${zoom})`,
            transformOrigin: '0 0'
          }}
        >
          <div ref={textLayerRef} data-testid="pdf-text-layer" className="lp-pdf-text-layer" />
        </div>
        <div className="pointer-events-none absolute inset-0" data-pdf-overlay="true">
          {links.map((link, linkIndex) => (
            <button
              key={`link:${linkIndex}:${link.target}`}
              type="button"
              data-testid="pdf-link"
              data-target-page={link.target + 1}
              aria-label={t('pdf.link.jump', { page: link.target + 1 })}
              title={t('pdf.link.jump', { page: link.target + 1 })}
              onClick={(event) => {
                event.stopPropagation()
                onLink(link.target)
              }}
              className="pointer-events-auto absolute rounded-[2px] border border-transparent transition-colors hover:border-sky-300/50 hover:bg-sky-300/10"
              style={{
                left: `${link.left * 100}%`,
                top: `${link.top * 100}%`,
                width: `${link.width * 100}%`,
                height: `${link.height * 100}%`
              }}
            />
          ))}
        </div>
        <div className="pointer-events-none absolute inset-0">
          {annotations.map((annotation) =>
            annotation.rects.map((rect, rectIndex) => (
              <button
                key={`${annotation.id}:${rectIndex}`}
                type="button"
                title={annotation.note || annotation.quote}
                data-testid="pdf-annotation"
                data-annotation-id={annotation.id}
                onClick={() => onAnnotationClick(annotation.id)}
                className="lp-pdf-annotation"
                style={{
                  left: `${rect.x * 100}%`,
                  top: `${rect.y * 100}%`,
                  width: `${rect.width * 100}%`,
                  height: `${rect.height * 100}%`,
                  background: PDF_ANNOTATION_FILL[annotation.color],
                  borderBottom:
                    annotation.kind === 'underline'
                      ? `2px solid ${PDF_ANNOTATION_FILL[annotation.color]}`
                      : undefined
                }}
              />
            ))
          )}
        </div>

        {/* 已保存的矢量标注：纯展示层，不拦截翻页 / 选字 */}
        <div className="pointer-events-none absolute inset-0" data-testid="pdf-marks-layer" data-page={index}>
          <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
            {marks
              .filter((mark) => mark.tool !== 'text')
              .map((mark) => {
                const color = PDF_MARK_HEX[mark.color]
                if (mark.tool === 'highlight' && mark.rect !== null) {
                  return (
                    <rect
                      key={mark.id}
                      x={mark.rect.x * 1000}
                      y={mark.rect.y * 1000}
                      width={mark.rect.width * 1000}
                      height={mark.rect.height * 1000}
                      fill={color}
                      opacity={0.3}
                    />
                  )
                }
                if (mark.tool === 'rect' && mark.rect !== null) {
                  return (
                    <rect
                      key={mark.id}
                      x={mark.rect.x * 1000}
                      y={mark.rect.y * 1000}
                      width={mark.rect.width * 1000}
                      height={mark.rect.height * 1000}
                      fill="none"
                      stroke={color}
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                    />
                  )
                }
                if (mark.tool === 'pen') {
                  return (
                    <path
                      key={mark.id}
                      d={pdfMarkPath(mark.points, 1000, 1000)}
                      fill="none"
                      stroke={color}
                      strokeWidth={2.2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  )
                }
                if (mark.tool === 'arrow' && mark.points.length >= 2) {
                  const from = svgPoint(mark.points[0]!)
                  const to = svgPoint(mark.points[mark.points.length - 1]!)
                  const angle = Math.atan2(to.y - from.y, to.x - from.x)
                  const head = 14
                  const headPoints = [angle + 0.5, angle - 0.5]
                    .map((value) => `${to.x - head * Math.cos(value)},${to.y - head * Math.sin(value)}`)
                    .join(' ')
                  return (
                    <g key={mark.id}>
                      <line
                        x1={from.x}
                        y1={from.y}
                        x2={to.x}
                        y2={to.y}
                        stroke={color}
                        strokeWidth={2}
                        vectorEffect="non-scaling-stroke"
                      />
                      <polyline
                        points={`${to.x},${to.y} ${headPoints}`}
                        fill="none"
                        stroke={color}
                        strokeWidth={2}
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  )
                }
                return null
              })}
            {draft !== null &&
            (draft.tool === 'highlight' || draft.tool === 'rect') &&
            draft.rect !== null ? (
              <rect
                x={draft.rect.x * 1000}
                y={draft.rect.y * 1000}
                width={draft.rect.width * 1000}
                height={draft.rect.height * 1000}
                fill={draft.tool === 'highlight' ? PDF_MARK_HEX[markColor] : 'none'}
                opacity={draft.tool === 'highlight' ? 0.26 : 1}
                stroke={draft.tool === 'rect' ? PDF_MARK_HEX[markColor] : undefined}
                strokeWidth={2}
                strokeDasharray="5 3"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {draft !== null && draft.tool === 'pen' ? (
              <path
                d={pdfMarkPath(draft.points, 1000, 1000)}
                fill="none"
                stroke={PDF_MARK_HEX[markColor]}
                strokeWidth={2.2}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {draft !== null && draft.tool === 'arrow' && draft.points.length >= 2 ? (
              <line
                x1={svgPoint(draft.points[0]!).x}
                y1={svgPoint(draft.points[0]!).y}
                x2={svgPoint(draft.points[draft.points.length - 1]!).x}
                y2={svgPoint(draft.points[draft.points.length - 1]!).y}
                stroke={PDF_MARK_HEX[markColor]}
                strokeWidth={2}
                strokeDasharray="5 3"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
          </svg>
          {marks
            .filter((mark) => mark.tool === 'text')
            .map((mark) => (
              <span
                key={mark.id}
                data-testid="pdf-mark-text"
                className="absolute whitespace-pre-wrap break-words"
                style={{
                  left: `${(mark.points[0]?.x ?? 0) * 100}%`,
                  top: `${(mark.points[0]?.y ?? 0) * 100}%`,
                  color: PDF_MARK_HEX[mark.color],
                  fontSize: Math.max(7, mark.fontSize * zoom),
                  lineHeight: 1.25,
                  maxWidth: '90%'
                }}
              >
                {mark.text}
              </span>
            ))}
        </div>

        {/* 绘制层：只有选中工具时才接管指针，否则完全不挡选字 */}
        <svg
          data-testid="pdf-mark-canvas"
          data-page={index}
          data-tool={markTool ?? ''}
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full"
          style={{ pointerEvents: markTool === null ? 'none' : 'auto', touchAction: 'none', cursor: markTool === null ? undefined : 'crosshair' }}
          onPointerDown={beginMark}
          onPointerMove={moveMark}
          onPointerUp={endMark}
          onPointerCancel={() => setDraft(null)}
        />
      </div>
    </div>
  )
})

export interface PdfReaderProps extends ReaderCommonProps {
  /** 侧栏当前页签；null = 收起（对标 HomuraReader 的 PDF 导航面板） */
  panel: PdfPanelTab | null
  onPanelChange(tab: PdfPanelTab | null): void
  /** 右面板「显示」页签的缩放读数与步进（状态在 ReaderShell）。 */
  zoomPercent: number
  onZoomPercent(next: number): void
  /** 按书持久化的页书签（状态在 ReaderShell，顶栏按钮与侧栏共用一份） */
  bookmarks: PageBookmark[]
  bookmarksLoaded: boolean
  onToggleBookmark(pageIndex: number): void
  /** 页标签解析出来后回传（顶栏的书签提示要用印刷页码，而不是索引） */
  onLabels?(labels: string[] | null): void
  /** B6：AI 面板标题用；缺省时用书名占位 */
  bookTitle?: string
  /** 与漫画共用同一份阅读方向：ttb 连续纵向滚动，ltr / rtl 单页横向翻页 */
  direction?: ComicDirection
}

export const PdfReader = forwardRef<ReaderHandle, PdfReaderProps>(function PdfReader(
  {
    bookId,
    pageCount,
    initialPage,
    zoom,
    onPageChange,
    onPageCount,
    panel,
    onPanelChange,
    zoomPercent,
    onZoomPercent,
    bookmarks,
    bookmarksLoaded,
    onToggleBookmark,
    onLabels,
    bookTitle,
    direction = 'ttb'
  },
  ref
) {
  const horizontal = direction !== 'ttb'
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const width = useElementWidth(scrollRef)
  const [viewportHeight, setViewportHeight] = useState(0)
  useEffect(() => {
    const node = scrollRef.current
    if (node === null) return
    setViewportHeight(node.clientHeight)
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) setViewportHeight(entry.contentRect.height)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const usableWidth = width > 0 ? width - 32 : 740
  const baseWidth = Math.max(1, Math.min(usableWidth, MAX_COLUMN))

  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [rightOpen, setRightOpen] = useState(false)
  const [rightTab, setRightTab] = useState<PdfRightTab>('display')
  const [pinnedLeft, setPinnedLeft] = useState(false)
  const [pinnedRight, setPinnedRight] = useState(false)

  useEffect(() => {
    if (panel !== null) setRightOpen(false)
  }, [panel])

  useEffect(() => {
    if (!rightOpen) return undefined
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      setRightOpen(false)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [rightOpen])
  const [error, setError] = useState<string | null>(null)
  /** 当前书的页批注；页内文字/高亮走同一张表，这里只取 page-note。 */
  const [annotations, setAnnotations] = useState<Annotation[]>([])
  /** T46 矢量标注（应用自己的 JSON，不走 annotations 表）。 */
  const [marks, setMarks] = useState<PdfMark[]>([])
  // 按页预分组：页面组件拿到的数组引用保持稳定，memo 才能挡住无关页的重渲染，
  // 也不必每页都对全量 annotations / marks 做一次 filter。
  const annotationsByPage = useMemo(() => {
    const byPage = new Map<number, Annotation[]>()
    for (const annotation of annotations) {
      if (annotation.pageIndex === null || annotation.rects.length === 0) continue
      const pageIndex = annotation.pageIndex
      const list = byPage.get(pageIndex)
      if (list === undefined) byPage.set(pageIndex, [annotation])
      else list.push(annotation)
    }
    return byPage
  }, [annotations])
  const marksByPage = useMemo(() => {
    const byPage = new Map<number, PdfMark[]>()
    for (const mark of marks) {
      const list = byPage.get(mark.pageIndex)
      if (list === undefined) byPage.set(mark.pageIndex, [mark])
      else list.push(mark)
    }
    return byPage
  }, [marks])
  const [markTool, setMarkTool] = useState<PdfMarkTool | null>(null)
  const [markColor, setMarkColor] = useState<PdfMarkColor>('yellow')
  const [markText, setMarkText] = useState('')
  const [annotOpen, setAnnotOpen] = useState(false)
  const [exportBusy, setExportBusy] = useState(false)
  const [selection, setSelection] = useState<PdfSelectionDraft | null>(null)
  const [aiRequest, setAiRequest] = useState<AiInitialRequest | null>(null)
  const [dictionaryQuery, setDictionaryQuery] = useState<string | null>(null)
  const aiEnabled = useAppStore((state) => state.aiEnabled)
  const [noteDraft, setNoteDraft] = useState<string | null>(null)
  const [annotationBusy, setAnnotationBusy] = useState(false)
  const [aspects, setAspects] = useState<Record<number, number>>({})
  /** 目录树（解析后的）与页标签；文档一换就清空重来 */
  const [outline, setOutline] = useState<OutlineNode[]>([])
  const [outlineLoading, setOutlineLoading] = useState(false)
  const [labels, setLabels] = useState<string[] | null>(null)
  const onLabelsRef = useRef(onLabels)
  onLabelsRef.current = onLabels

  useEffect(() => {
    let cancelled = false
    setAnnotations([])
    void window.reader.annotations
      .list(bookId)
      .then((rows) => {
        if (!cancelled) setAnnotations(rows)
      })
      .catch(() => {
        // 标注读失败不影响看 PDF；侧栏会显示空列表。
      })
    return () => {
      cancelled = true
    }
  }, [bookId])

  useEffect(() => {
    let cancelled = false
    setMarks([])
    setMarkTool(null)
    setAnnotOpen(false)
    void window.reader.pdf
      .marks(bookId)
      .then((rows) => {
        if (!cancelled) setMarks(rows)
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          useAppStore.getState().pushToast(readableError(error, t('pdf.mark.load-failed')), 'error')
        }
      })
    return () => {
      cancelled = true
    }
  }, [bookId])

  const persistMarks = useCallback(
    (next: PdfMark[]) => {
      setMarks(next)
      void window.reader.pdf.saveMarks(bookId, next).catch((error: unknown) => {
        useAppStore.getState().pushToast(readableError(error, t('pdf.mark.save-failed')), 'error')
      })
    },
    [bookId]
  )

  const createMark = useCallback(
    (mark: PdfMark) => {
      const clean = normalizePdfMark(mark)
      if (clean === null) return
      setMarks((previous) => {
        const next = [...previous, clean]
        void window.reader.pdf.saveMarks(bookId, next).catch((error: unknown) => {
          useAppStore.getState().pushToast(readableError(error, t('pdf.mark.save-failed')), 'error')
        })
        return next
      })
    },
    [bookId]
  )

  const undoMark = useCallback(() => {
    setMarks((previous) => {
      const next = previous.slice(0, -1)
      void window.reader.pdf.saveMarks(bookId, next).catch((error: unknown) => {
        useAppStore.getState().pushToast(readableError(error, t('pdf.mark.save-failed')), 'error')
      })
      return next
    })
  }, [bookId])

  const clearMarks = useCallback(() => {
    persistMarks([])
  }, [persistMarks])

  const exportAnnotated = useCallback(async () => {
    if (exportBusy) return
    if (marks.length === 0) {
      useAppStore.getState().pushToast(t('pdf.mark.export-empty'), 'info')
      return
    }
    setExportBusy(true)
    try {
      const saved = await window.reader.pdf.exportAnnotated(bookId, marks)
      useAppStore
        .getState()
        .pushToast(t('pdf.export.done', { name: saved.fileName, pages: saved.pageCount }), 'success')
    } catch (error) {
      useAppStore.getState().pushToast(readableError(error, t('pdf.mark.export-failed')), 'error')
    } finally {
      setExportBusy(false)
    }
  }, [bookId, exportBusy, marks])

  useEffect(() => {
    setOutline([])
    setLabels(null)
    setOutlineLoading(false)
    onLabelsRef.current?.(null)
    let cancelled = false
    let loadingTask: { destroy(): Promise<void> } | null = null

    async function open(): Promise<void> {
      try {
        const bytes = await window.reader.pages.getFile(bookId)
        if (cancelled) return
        const task = pdfjsLib.getDocument({ data: bytes, isEvalSupported: false })
        loadingTask = task
        const document = await task.promise
        if (cancelled) {
          void document.destroy()
          return
        }
        setDoc(document)
        // 目录与页标签在文档就绪后补进来：解析要跨 worker，不阻塞第一页出图
        void (async () => {
          const resolvedLabels = await resolvePdfLabels(document)
          if (cancelled) return
          setLabels(resolvedLabels)
          onLabelsRef.current?.(resolvedLabels)
          setOutlineLoading(true)
          const tree = await resolvePdfOutline(document)
          if (cancelled) return
          setOutline(tree)
          setOutlineLoading(false)
        })()
      } catch (cause) {
        if (!cancelled) setError(readableError(cause, t('pdf.open-failed')))
      }
    }

    void open()
    return () => {
      cancelled = true
      void loadingTask?.destroy()
    }
  }, [bookId])

  const total = doc?.numPages ?? pageCount

  // 一帧内量到的多页宽高比合并成一次 setState：否则长文档滚动时每页各触发一次
  // buildFlowLayout(total)，总代价是「页数 × 页数」。
  const pendingAspects = useRef(new Map<number, number>())
  const aspectFrame = useRef(0)
  const flushAspects = useCallback(() => {
    aspectFrame.current = 0
    const pending = pendingAspects.current
    if (pending.size === 0) return
    const entries = [...pending]
    pending.clear()
    setAspects((previous) => {
      let next = previous
      for (const [index, aspect] of entries) {
        if (previous[index] === aspect) continue
        if (next === previous) next = { ...previous }
        next[index] = aspect
      }
      return next
    })
  }, [])
  const handleAspect = useCallback(
    (index: number, aspect: number) => {
      if (!Number.isFinite(aspect) || aspect <= 0) return
      pendingAspects.current.set(index, aspect)
      if (aspectFrame.current === 0) aspectFrame.current = requestAnimationFrame(flushAspects)
    },
    [flushAspects]
  )
  useEffect(
    () => () => {
      cancelAnimationFrame(aspectFrame.current)
      pendingAspects.current.clear()
    },
    []
  )

  /**
   * 没量过真实宽高比的页用什么值估高：最近一次量到的值，而不是永远的默认值。
   * 同一份 PDF 几乎总是页面等大，用「已知的那页」去估其余页，跳页落点才不会越跳越偏。
   */
  const knownAspects = Object.values(aspects)
  const assumedAspect = knownAspects.length > 0 ? knownAspects[knownAspects.length - 1]! : DEFAULT_ASPECT

  /** 页高公式只有这一处：PdfPage 的占位高度、虚拟列表的估高、页码判定全都读它。 */
  const heightOf = useCallback(
    (index: number): number => Math.round(baseWidth * (aspects[index] ?? assumedAspect) * zoom),
    [aspects, assumedAspect, baseWidth, zoom]
  )

  /**
   * 全部页的几何（含上下留白）。页码判定读它而不是读「屏幕上渲染着的那几项」——
   * 理由见 core 的 flowLayout。
   */
  const layout = useMemo(
    () => buildFlowLayout(total, (index) => heightOf(index) + PAGE_GAP, PAGE_GAP, PAGE_GAP),
    [total, heightOf]
  )

  const layoutRef = useRef(layout)
  layoutRef.current = layout

  /**
   * 跳页锚点：layout 一变（宽度 / 宽高比 / 缩放 / 文档）就按最新 offsets 重钉 scrollTop。
   * 不能用定时器猜时间 —— pdf.js 补真实宽高比是异步的，晚到就没人拉回来了。
   */
  const anchorRef = useRef<{ index: number; armed: boolean; stable: number; user: boolean }>({
    index: Math.max(0, initialPage),
    armed: true,
    stable: 0,
    user: false
  })
  const anchorFrameRef = useRef(0)
  const pinAnchor = useCallback((): void => {
    cancelAnimationFrame(anchorFrameRef.current)
    anchorFrameRef.current = requestAnimationFrame(() => {
      const node = scrollRef.current
      const anchor = anchorRef.current
      if (node === null || !anchor.armed) return
      const top = layoutRef.current.offsets[anchor.index]
      if (top !== undefined && Math.abs(node.scrollTop - top) > 1) node.scrollTop = top
    })
  }, [])
  const disarmAnchor = useCallback((): void => {
    anchorRef.current.armed = false
    anchorRef.current.user = true
  }, [])
  useLayoutEffect(() => {
    if (anchorRef.current.user) return
    anchorRef.current.armed = true
    anchorRef.current.stable = 0
    pinAnchor()
  }, [layout, pinAnchor])

  const estimateSize = useCallback((index: number) => layout.sizes[index] ?? 1, [layout])

  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: total,
    getScrollElement: () => scrollRef.current,
    estimateSize,
    overscan: 1
  })

  const trackAnchor = useZoomAnchor(scrollRef, zoom, () => virtualizer.measure())

  // open 阶段拿到的页数只是扫描估算，可能为 0，因此初始页码不按它裁剪
  const [current, setCurrent] = useState(() => Math.max(0, initialPage))
  const currentRef = useRef(current)
  currentRef.current = current
  /** B10-T68：显式跳转历史；滚动翻页不写入，避免后退栈被滚动事件淹没。 */
  const historyRef = useRef<{ stack: number[]; index: number }>({ stack: [], index: -1 })
  const [historyVersion, setHistoryVersion] = useState(0)

  /**
   * 横向模式按视口高度反算页宽：一页完整落在窗口里，
   * 而不是把纵向模式的 900px 列宽直接搬过来（那会只露出页面上半截）。
   */
  const horizontalWidth = useMemo(() => {
    const aspect = aspects[current] ?? assumedAspect
    const available = Math.max(240, (viewportHeight || 720) - 40)
    return Math.max(120, Math.min(baseWidth, available / Math.max(0.2, aspect)))
  }, [aspects, assumedAspect, baseWidth, current, viewportHeight])

  const createPageNote = useCallback(
    async (note: string): Promise<void> => {
      const saved = await window.reader.annotations.create({
        bookId,
        kind: 'page-note',
        color: 'yellow',
        pageIndex: currentRef.current,
        note
      })
      setAnnotations((previous) => [...previous, saved])
    },
    [bookId]
  )

  const deleteAnnotation = useCallback((id: string) => {
    void window.reader.annotations.remove(id).then(() => {
      setAnnotations((previous) => previous.filter((item) => item.id !== id))
    })
  }, [])

  const saveTextAnnotation = useCallback(
    async (kind: AnnotationKind, color: AnnotationColor, note: string) => {
      if (selection === null || annotationBusy) return
      setAnnotationBusy(true)
      try {
        const saved = await window.reader.annotations.create({
          bookId,
          kind,
          color,
          pageIndex: selection.pageIndex,
          startOffset: selection.startOffset,
          endOffset: selection.endOffset,
          quote: selection.quote,
          note,
          rects: selection.rects
        })
        setAnnotations((previous) => [...previous, saved])
        setSelection(null)
        setNoteDraft(null)
      } catch (error) {
        useAppStore
          .getState()
          .pushToast(readableError(error, t('annotations.save-failed')), 'error')
      } finally {
        setAnnotationBusy(false)
      }
    },
    [annotationBusy, bookId, selection]
  )

  const clickAnnotation = useCallback((id: string) => {
    const annotation = annotations.find((item) => item.id === id)
    if (annotation === undefined || annotation.pageIndex === null) return
    if (annotation.note.length > 0) {
      useAppStore.getState().pushToast(annotation.note, 'info')
    }
  }, [annotations])

  useEffect(() => {
    historyRef.current = { stack: [], index: -1 }
    setHistoryVersion((version) => version + 1)
  }, [bookId])

  useEffect(() => {
    if (!doc) return
    onPageCount?.(doc.numPages)
    if (currentRef.current > doc.numPages - 1) {
      const next = Math.max(0, doc.numPages - 1)
      currentRef.current = next
      setCurrent(next)
    }
  }, [doc, onPageCount])

  useEffect(() => {
    onPageChange(current)
  }, [current, onPageChange])

  const handleScroll = useCallback(() => {
    if (horizontal) return
    trackAnchor()
    const node = scrollRef.current
    if (!node || total <= 0) return
    const anchor = anchorRef.current
    if (anchor.armed) {
      const targetTop = layout.offsets[anchor.index]
      if (targetTop !== undefined) {
        if (Math.abs(node.scrollTop - targetTop) <= 1) {
          anchor.stable += 1
          if (anchor.stable >= 3) {
            anchor.armed = false
            if (currentRef.current !== anchor.index) {
              currentRef.current = anchor.index
              setCurrent(anchor.index)
            }
          }
        } else {
          anchor.stable = 0
          pinAnchor()
        }
        return
      }
    }
    const midpoint = node.scrollTop + node.clientHeight / 2
    const index = nearestIndexAtOffset(layout, midpoint)
    if (index >= 0 && index !== currentRef.current) {
      currentRef.current = index
      setCurrent(index)
    }
  }, [horizontal, layout, total, pinAnchor, trackAnchor])

  /**
   * 滚到某一页的页首。
   *
   * 没渲染过的页只有估高，虚拟列表落位后会按真实高度自己校正几帧（它内置的
   * 落位校正），这里不要再手工补滚：补滚用的是闭包里的旧页号，
   * 用户紧接着再翻一页时，旧补滚会把视口拽回去。
   */
  const scrollToPage = useCallback(
    (index: number) => {
      if (horizontal) return
      // 直接用 layout 的精确偏移，而不是交给 virtualizer 的估算缓存：
      // 从历史栈连点后退/前进时，估算值可能停留在默认宽高比，滚完会差一页。
      const node = scrollRef.current
      const top = layout.offsets[index]
      if (node !== null && top !== undefined) {
        node.scrollTop = top
        return
      }
      virtualizer.scrollToIndex(index, { align: 'start' })
    },
    [horizontal, layout, virtualizer]
  )

  const goTo = useCallback(
    (index: number) => {
      if (total <= 0) return
      const target = Math.min(Math.max(0, index), total - 1)
      const history = historyRef.current
      if (history.index < 0) {
        historyRef.current = { stack: [currentRef.current], index: 0 }
      }
      const active = historyRef.current.index >= 0
        ? historyRef.current.stack[historyRef.current.index]
        : undefined
      if (active !== target) {
        const stack = historyRef.current.stack.slice(0, Math.max(0, historyRef.current.index + 1))
        stack.push(target)
        if (stack.length > 80) stack.shift()
        historyRef.current = { stack, index: stack.length - 1 }
        setHistoryVersion((version) => version + 1)
      }
      anchorRef.current = { index: target, armed: true, stable: 0, user: false }
      scrollToPage(target)
      pinAnchor()
      currentRef.current = target
      setCurrent(target)
    },
    [total, scrollToPage, pinAnchor]
  )

  const goNext = useCallback(() => goTo(currentRef.current + 1), [goTo])
  const goPrev = useCallback(() => goTo(currentRef.current - 1), [goTo])
  const wheelAt = useRef(0)
  /** 横向模式滚轮翻页；触控板一次手势会连发几十个 wheel，按 260ms 合并成一次。 */
  const handleHorizontalWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      if (!horizontal) return
      const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
      if (Math.abs(delta) < 12) return
      const now = Date.now()
      if (now - wheelAt.current < 260) return
      wheelAt.current = now
      if (delta > 0) goNext()
      else goPrev()
    },
    [goNext, goPrev, horizontal]
  )

  const stepHistory = useCallback(    (delta: number) => {
      const history = historyRef.current
      const next = history.index + delta
      const target = history.stack[next]
      if (target === undefined) return
      history.index = next
      setHistoryVersion((version) => version + 1)
      scrollToPage(target)
      currentRef.current = target
      setCurrent(target)
    },
    [scrollToPage]
  )

  const canBack = historyVersion >= 0 && historyRef.current.index > 0
  const canForward =
    historyVersion >= 0 && historyRef.current.index >= 0 && historyRef.current.index < historyRef.current.stack.length - 1

  useImperativeHandle(
    ref,
    () => ({
      next: () => goTo(currentRef.current + 1),
      prev: () => goTo(currentRef.current - 1),
      goTo,
      togglePanel: (side) => {
        if (side === 'left') onPanelChange(panel === 'outline' ? null : 'outline')
        else {
          onPanelChange(null)
          setRightTab('display')
          setRightOpen((value) => !value)
        }
      }
    }),
    [goTo, onPanelChange, panel]
  )

  /**
   * 初始落位、面板开合 / 缩放导致的宽度变化、横向切回纵向，都锚住「当前页」。
   * 锚点武装后由 layout 变化驱动重钉，而不是靠固定延时。
   */
  useEffect(() => {
    if (!doc || width <= 0) return
    anchorRef.current = { index: currentRef.current, armed: true, stable: 0, user: false }
    pinAnchor()
  }, [direction, doc, horizontal, pinAnchor, width, zoom])

  const items = virtualizer.getVirtualItems()

  return (
    <div
      className="flex h-full w-full"
      data-lp-pdf-panel={panel ?? ''}
    >
      {doc !== null && panel !== null ? (
        <ReaderPanelHost<PdfPanelTab>
          side="left"
          title={t('reader.panel.navigate')}
          closeLabel={t('reader.panel.collapse')}
          onClose={() => onPanelChange(null)}
          testId="reader-left-panel"
          tabs={PDF_PANEL_TABS}
          activeTab={panel}
          onTabChange={onPanelChange}
          pinned={pinnedLeft}
          pinLabel={t('reader.panel.pin')}
          onTogglePin={() => setPinnedLeft((value) => !value)}
          footer={<span data-testid="reader-left-footer">{t('reader.panel.progress', {
            PERCENT: doc.numPages > 1 ? Math.round((current / (doc.numPages - 1)) * 100) : 0,
            READ: current + 1,
            TOTAL: doc.numPages
          })}</span>}
          scroll={false}
        >
          {panel === 'outline' ? (
            <PdfOutlineContent
              outline={outline}
              outlineLoading={outlineLoading}
              labels={labels}
              current={current}
              goTo={goTo}
            />
          ) : panel === 'grid' ? (
            <PdfThumbnailGrid doc={doc} labels={labels} current={current} goTo={goTo} />
          ) : panel === 'bookmarks' ? (
            <PdfBookmarksContent
              labels={labels}
              current={current}
              goTo={goTo}
              bookmarks={bookmarks}
              bookmarksLoaded={bookmarksLoaded}
              onToggleBookmark={onToggleBookmark}
            />
          ) : panel === 'notes' ? (
            <PdfNotesPanel
              annotations={annotations.filter((item) => item.kind === 'page-note')}
              current={current}
              labels={labels}
              goTo={goTo}
              onCreate={createPageNote}
              onDelete={deleteAnnotation}
            />
          ) : (
            <PdfSearchPanel doc={doc} labels={labels} goTo={goTo} />
          )}
        </ReaderPanelHost>
      ) : null}

      <div className="relative min-h-0 min-w-0 flex-1">
      {panel === null ? (
        <div className="absolute left-3 top-20 z-30 flex items-center gap-1.5" data-pdf-overlay="true">
        <button
          type="button"
          data-testid="pdf-history-back"
          disabled={!canBack}
          aria-label={t('pdf.history.back')}
          title={t('pdf.history.back')}
          onClick={() => stepHistory(-1)}
          className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-[#1b1b22]/90 text-white/70 shadow-lg backdrop-blur-xl transition-colors hover:text-white disabled:opacity-30"
        >
          <ChevronLeftIcon size={14} />
        </button>
        <button
          type="button"
          data-testid="pdf-history-forward"
          disabled={!canForward}
          aria-label={t('pdf.history.forward')}
          title={t('pdf.history.forward')}
          onClick={() => stepHistory(1)}
          className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-[#1b1b22]/90 text-white/70 shadow-lg backdrop-blur-xl transition-colors hover:text-white disabled:opacity-30"
        >
          <ChevronRightIcon size={14} />
        </button>
      </div>
      ) : null}
      {panel === null ? (
      <div className="absolute right-3 top-20 z-30 flex items-center gap-1.5" data-pdf-overlay="true">
        <button
          type="button"
          data-testid="pdf-dictionary-toggle"
          aria-label={t('dictionary.title')}
          title={t('dictionary.title')}
          onClick={() => setDictionaryQuery('')}
          className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-[#1b1b22]/90 text-white/70 shadow-lg backdrop-blur-xl transition-colors hover:text-white"
        >
          <BookIcon size={14} />
        </button>
        {aiEnabled ? (
          <button
            type="button"
            data-testid="pdf-ai-toggle"
            aria-label={t('ai.title')}
            title={t('ai.title')}
            onClick={() => setAiRequest({ mode: 'ask' })}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-[#1b1b22]/90 text-white/70 shadow-lg backdrop-blur-xl transition-colors hover:text-white"
          >
            <SparkIcon size={14} />
          </button>
        ) : null}
      </div>
      ) : null}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onWheel={(event) => {
          disarmAnchor()
          handleHorizontalWheel(event)
        }}
        onPointerDown={disarmAnchor}
        className={cn(
          'lp-hide-scrollbar h-full w-full overscroll-contain bg-[#0e0e12]',
          horizontal ? 'overflow-auto' : 'overflow-y-auto'
        )}
      >
        {error ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center">
            <p className="text-[13px] text-white/70">{t('pdf.open-failed')}</p>
            <p className="max-w-[420px] text-[11px] leading-relaxed text-white/35">{error}</p>
          </div>
        ) : !doc ? (
          <div className="flex h-full flex-col items-center justify-center gap-3">
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/20 border-t-white/70" />
            <p className="text-[12px] text-white/40">{t('pdf.parsing')}</p>
          </div>
        ) : horizontal ? (
          <div className="flex min-h-full min-w-full p-5" data-testid="pdf-horizontal">
            <div className="m-auto">
              <PdfPage
                doc={doc}
                index={current}
                baseWidth={horizontalWidth}
                zoom={zoom}
                assumedAspect={aspects[current] ?? DEFAULT_ASPECT}
                onAspect={handleAspect}
                annotations={annotationsByPage.get(current) ?? NO_ANNOTATIONS}
                marks={marksByPage.get(current) ?? NO_MARKS}
                markTool={markTool}
                markColor={markColor}
                textDraft={markText}
                onCreateMark={createMark}
                onSelect={setSelection}
                onAnnotationClick={clickAnnotation}
                onLink={goTo}
              />
            </div>
            <button
              type="button"
              data-testid="pdf-page-prev"
              data-pdf-overlay="true"
              aria-label={t('reader.prev-page')}
              onClick={direction === 'rtl' ? goNext : goPrev}
              disabled={direction === 'rtl' ? current >= total - 1 : current <= 0}
              className="absolute left-3 top-1/2 z-20 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-[#1b1b22]/80 text-white/70 shadow-xl transition-colors hover:text-white disabled:opacity-20"
            >
              <ChevronLeftIcon size={18} />
            </button>
            <button
              type="button"
              data-testid="pdf-page-next"
              data-pdf-overlay="true"
              aria-label={t('reader.next-page')}
              onClick={direction === 'rtl' ? goPrev : goNext}
              disabled={direction === 'rtl' ? current <= 0 : current >= total - 1}
              className="absolute right-3 top-1/2 z-20 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-[#1b1b22]/80 text-white/70 shadow-xl transition-colors hover:text-white disabled:opacity-20"
            >
              <ChevronRightIcon size={18} />
            </button>
          </div>
        ) : (
          <div className="relative w-full" style={{ height: layout.totalSize }}>
            {items.map((item) => (
              <div
                key={item.key}
                data-index={item.index}
                ref={virtualizer.measureElement}
                className="absolute left-0 top-0 w-full"
                style={{ transform: `translateY(${item.start}px)`, paddingBottom: PAGE_GAP }}
              >
                <PdfPage
                  doc={doc}
                  index={item.index}
                  baseWidth={baseWidth}
                  zoom={zoom}
                  assumedAspect={aspects[item.index] ?? DEFAULT_ASPECT}
                  onAspect={handleAspect}
                  annotations={annotationsByPage.get(item.index) ?? NO_ANNOTATIONS}
                  marks={marksByPage.get(item.index) ?? NO_MARKS}
                  markTool={markTool}
                  markColor={markColor}
                  textDraft={markText}
                  onCreateMark={createMark}
                  onSelect={setSelection}
                  onAnnotationClick={clickAnnotation}
                  onLink={goTo}
                />
              </div>
            ))}
          </div>
        )}
      </div>
      {selection !== null && noteDraft === null ? (
        <div
          data-testid="pdf-selection-toolbar"
          data-rects={selection.rects.length}
          onMouseDown={(event) => event.preventDefault()}
          className="fixed z-50 flex items-center gap-1 rounded-full border border-white/15 bg-[#1b1b22]/95 px-2 py-1.5 text-white shadow-2xl backdrop-blur-xl"
          style={{ left: selection.x, top: selection.y }}
        >
          {ANNOTATION_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={t(`annotations.color.${color}`)}
              onClick={() => void saveTextAnnotation('highlight', color, '')}
              className="h-5 w-5 rounded-full border border-white/20 transition-transform hover:scale-110"
              style={{ background: PDF_ANNOTATION_FILL[color] }}
            />
          ))}
          <span className="mx-0.5 h-4 w-px bg-white/15" />
          <button
            type="button"
            onClick={() => void saveTextAnnotation('underline', 'blue', '')}
            className="h-6 rounded-full px-2 text-[11px] underline"
          >
            {t('annotations.underline')}
          </button>
          <button
            type="button"
            onClick={() => setNoteDraft('')}
            className="h-6 rounded-full bg-white/10 px-2 text-[11px]"
          >
            {t('annotations.add-note')}
          </button>
          <span className="mx-0.5 h-4 w-px bg-white/15" />
          <button
            type="button"
            data-testid="pdf-selection-dictionary"
            onClick={() => {
              setDictionaryQuery(selection.quote)
              setSelection(null)
              window.getSelection()?.removeAllRanges()
            }}
            className="h-6 rounded-full bg-white/10 px-2 text-[11px]"
          >
            {t('dictionary.title')}
          </button>
          {aiEnabled ? (
            <>
              <button
                type="button"
                data-testid="pdf-selection-translate"
                onClick={() => {
                  setAiRequest({ mode: 'translate', quote: selection.quote })
                  setSelection(null)
                  window.getSelection()?.removeAllRanges()
                }}
                className="h-6 rounded-full bg-white/10 px-2 text-[11px]"
              >
                {t('ai.mode.translate')}
              </button>
              <button
                type="button"
                data-testid="pdf-selection-summarize"
                onClick={() => {
                  setAiRequest({ mode: 'summarize', quote: selection.quote })
                  setSelection(null)
                  window.getSelection()?.removeAllRanges()
                }}
                className="h-6 rounded-full bg-white/10 px-2 text-[11px]"
              >
                {t('ai.mode.summarize')}
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {selection !== null && noteDraft !== null ? (
        <div
          data-testid="pdf-note-composer"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-6"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setNoteDraft(null)
          }}
        >
          <div className="w-[430px] max-w-full rounded-xl border border-white/15 bg-[#1b1b22] p-4 text-white shadow-2xl">
            <p className="mb-1 text-[12px] font-medium">{t('annotations.add-note')}</p>
            <p className="mb-2 line-clamp-2 text-[11px] text-white/45">{selection.quote}</p>
            <textarea
              autoFocus
              rows={4}
              value={noteDraft}
              onChange={(event) => setNoteDraft(event.target.value)}
              placeholder={t('annotations.note-placeholder')}
              className="w-full resize-none rounded-lg border border-white/10 bg-white/[0.06] p-2.5 text-[12px] leading-5 outline-none placeholder:text-white/30"
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNoteDraft(null)}
                className="rounded-full px-3 py-1.5 text-[11.5px] text-white/60 hover:bg-white/10"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={annotationBusy}
                onClick={() => void saveTextAnnotation('note', 'yellow', noteDraft)}
                className="rounded-full bg-white/90 px-3 py-1.5 text-[11.5px] font-medium text-ink-900 disabled:opacity-45"
              >
                {annotationBusy ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* T46 / T45 的入口：左下角浮层，不挤占已经排满的 PDF 顶栏 */}
      {doc !== null ? (
        <div className="absolute bottom-4 left-4 z-30 flex items-center gap-1 rounded-full border border-white/10 bg-[#1b1b22]/90 p-1 shadow-xl backdrop-blur-xl" data-pdf-overlay="true">
          <button
            type="button"
            data-testid="pdf-tools-toggle"
            data-open={annotOpen ? 'true' : 'false'}
            onClick={() => {
              setAnnotOpen((open) => {
                if (open) setMarkTool(null)
                else setMarkTool('pen')
                return !open
              })
            }}
            className={cn(
              'flex h-8 items-center gap-1.5 rounded-full px-3 text-[11.5px] transition-colors',
              annotOpen ? 'bg-white/90 text-ink-900' : 'text-white/70 hover:bg-white/10 hover:text-white'
            )}
          >
            {t('pdf.mark.entry')}
            {marks.length > 0 ? (
              <span
                data-testid="pdf-mark-count"
                className={cn(
                  'rounded-full px-1.5 text-[10px] tabular-nums leading-4',
                  annotOpen ? 'bg-ink-900/10' : 'bg-white/15 text-white/70'
                )}
              >
                {marks.length}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            data-testid="pdf-organize-open"
            onClick={() => {
              setAnnotOpen(false)
              setMarkTool(null)
              onPanelChange(null)
              setRightTab('organize')
              setRightOpen(true)
            }}
            className="flex h-8 items-center rounded-full px-3 text-[11.5px] text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            {t('pdf.organize.entry')}
          </button>
          <button
            type="button"
            data-testid="pdf-workflow-open"
            onClick={() => {
              setAnnotOpen(false)
              setMarkTool(null)
              onPanelChange(null)
              setRightTab('workflow')
              setRightOpen(true)
            }}
            className="flex h-8 items-center gap-1.5 rounded-full px-3 text-[11.5px] text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ImportIcon size={13} />
            {t('pdf.workflow.entry')}
          </button>
        </div>
      ) : null}

      {annotOpen ? (
        <div
          data-testid="pdf-mark-toolbar"
          data-active-tool={markTool ?? ''}
          data-active-color={markColor}
          data-pdf-overlay="true"
          className="absolute bottom-16 left-4 z-30 flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-1.5 rounded-xl border border-white/10 bg-[#1b1b22]/95 p-2 text-white shadow-2xl backdrop-blur-xl"
        >
          {MARK_TOOL_OPTIONS.map((option) => (
            <button
              key={option.key}
              type="button"
              data-testid={option.testId}
              data-active={markTool === option.key ? 'true' : 'false'}
              onClick={() => setMarkTool((current) => (current === option.key ? null : option.key))}
              className={cn(
                'flex h-7 items-center rounded-full px-2.5 text-[11px] transition-colors',
                markTool === option.key ? 'bg-white/90 text-ink-900' : 'bg-white/[0.06] text-white/70 hover:bg-white/15'
              )}
            >
              {option.label}
            </button>
          ))}
          <span className="mx-1 h-5 w-px bg-white/10" />
          {ANNOTATION_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={t(`annotations.color.${color}`)}
              data-testid={`pdf-mark-color-${color}`}
              data-active={markColor === color ? 'true' : 'false'}
              onClick={() => setMarkColor(color)}
              className={cn(
                'h-5 w-5 rounded-full border-2 transition-transform hover:scale-110',
                markColor === color ? 'border-white' : 'border-white/20'
              )}
              style={{ background: PDF_MARK_HEX[color] }}
            />
          ))}
          {markTool === 'text' ? (
            <input
              data-testid="pdf-mark-text-input"
              value={markText}
              maxLength={500}
              onChange={(event) => setMarkText(event.target.value)}
              placeholder={t('pdf.mark.text-placeholder')}
              className="h-7 w-[180px] rounded-full border border-white/10 bg-white/[0.06] px-3 text-[11px] outline-none placeholder:text-white/30"
            />
          ) : null}
          <span className="mx-1 h-5 w-px bg-white/10" />
          <button
            type="button"
            data-testid="pdf-mark-undo"
            disabled={marks.length === 0}
            onClick={undoMark}
            className="flex h-7 items-center rounded-full px-2 text-[11px] text-white/65 hover:bg-white/10 hover:text-white disabled:opacity-30"
          >
            {t('pdf.mark.undo')}
          </button>
          <button
            type="button"
            data-testid="pdf-mark-clear"
            disabled={marks.length === 0}
            onClick={clearMarks}
            className="flex h-7 items-center rounded-full px-2 text-[11px] text-white/65 hover:bg-red-500/20 hover:text-red-200 disabled:opacity-30"
          >
            {t('pdf.mark.clear')}
          </button>
          <button
            type="button"
            data-testid="pdf-mark-export"
            disabled={exportBusy || marks.length === 0}
            onClick={() => void exportAnnotated()}
            className="ml-1 flex h-7 items-center rounded-full bg-white/90 px-3 text-[11px] font-medium text-ink-900 disabled:opacity-35"
          >
            {exportBusy ? t('pdf.mark.exporting') : t('pdf.mark.export')}
          </button>
          <p className="w-full px-1 pt-0.5 text-[10px] text-white/35">{t('pdf.mark.hint')}</p>
        </div>
      ) : null}

      {aiRequest !== null ? (
        <AiPanel
          bookTitle={bookTitle ?? ''}
          initial={aiRequest}
          loadBookText={async () => {
            if (doc === null) return { text: '', label: '' }
            const limit = 120_000
            const parts: string[] = []
            let used = 0
            let pages = 0
            for (let index = 1; index <= doc.numPages; index += 1) {
              const page = await doc.getPage(index)
              const content = await page.getTextContent()
              const pageText = content.items
                .map((item) => ('str' in item ? item.str : ''))
                .join(' ')
                .replace(/\s+/g, ' ')
                .trim()
              if (pageText.length === 0) continue
              if (used + pageText.length > limit) {
                parts.push(pageText.slice(0, Math.max(0, limit - used)))
                used = limit
                pages += 1
                break
              }
              parts.push(pageText)
              used += pageText.length
              pages += 1
              if (used >= limit) break
            }
            return {
              text: parts.join('\n\n').slice(0, limit),
              label:
                pages < doc.numPages
                  ? t('ai.scope.pdf-truncated', { pages, total: doc.numPages })
                  : t('ai.scope.pdf', { pages, total: doc.numPages })
            }
          }}
          onClose={() => setAiRequest(null)}
        />
      ) : null}

      {dictionaryQuery !== null ? (
        <DictionaryPanel
          initialQuery={dictionaryQuery}
          onClose={() => setDictionaryQuery(null)}
        />
      ) : null}

      </div>
      {doc !== null && rightOpen ? (
        <ReaderPanelHost<PdfRightTab>
          side="right"
          title={t('reader.settings')}
          closeLabel={t('reader.panel.collapse')}
          onClose={() => setRightOpen(false)}
          testId="reader-right-panel"
          tabs={PDF_RIGHT_TABS}
          activeTab={rightTab}
          onTabChange={setRightTab}
          pinned={pinnedRight}
          pinLabel={t('reader.panel.pin')}
          onTogglePin={() => setPinnedRight((value) => !value)}
          scroll={rightTab === 'display'}
        >
          <PdfRightPanelContent
            tab={rightTab}
            doc={doc}
            bookId={bookId}
            current={current}
            labels={labels}
            goTo={goTo}
            annotations={annotations.filter((item) => item.kind === 'page-note')}
            onCreatePageNote={createPageNote}
            onDeleteAnnotation={deleteAnnotation}
            zoomPercent={zoomPercent}
            onZoom={(delta) => onZoomPercent(zoomPercent + delta)}
            markColor={markColor}
            onMarkColor={setMarkColor}
            onOpenOrganize={() => setRightTab('organize')}
            onOpenWorkflow={() => setRightTab('workflow')}
            onClose={() => setRightOpen(false)}
          />
        </ReaderPanelHost>
      ) : null}
    </div>
  )
})
