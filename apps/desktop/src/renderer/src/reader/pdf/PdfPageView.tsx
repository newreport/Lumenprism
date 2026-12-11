/**
 * PDF 单页渲染：canvas + 文字层 + 标注覆盖层 + 页内链接。
 *
 * 从 PdfReader.tsx 里整块搬出来，逻辑未改；主组件仍负责虚拟列表、
 * 会话进度和面板，这里只关心「这一页怎么画、怎么接指针」。
 */

import { memo, useEffect, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { Annotation, AnnotationRect, PdfMark, PdfMarkColor, PdfMarkTool } from '@reader/core'
import {
  ANNOTATION_COLORS,
  normalizePdfMark,
  normalizePdfPoints,
  pdfMarkPath,
  pdfRectFromPoints
} from '@reader/core'
import { readableError } from '../shared/hooks'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
export interface PdfSelectionDraft {
  pageIndex: number
  startOffset: number
  endOffset: number
  quote: string
  rects: AnnotationRect[]
  x: number
  y: number
}
export const PDF_ANNOTATION_FILL: Record<Annotation['color'], string> = {
  yellow: 'rgba(250, 204, 21, 0.34)',
  green: 'rgba(74, 222, 128, 0.28)',
  blue: 'rgba(96, 165, 250, 0.30)',
  pink: 'rgba(244, 114, 182, 0.26)',
  purple: 'rgba(167, 139, 250, 0.30)'
}

/** 矢量标注在 SVG 覆盖层上的描边色（与导出用的 Color 同一组语义）。 */
export const PDF_MARK_HEX: Record<PdfMarkColor, string> = {
  yellow: '#facc15',
  green: '#4ade80',
  blue: '#60a5fa',
  pink: '#f472b6',
  purple: '#a78bfa'
}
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

export const PdfPageView = memo(function PdfPageView({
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
          <div className="flex h-full w-full items-center justify-center rounded-control bg-white/[0.05] px-6 text-center text-footnote text-white/50">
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
              className="pointer-events-auto absolute rounded-control border border-transparent transition-colors hover:border-sky-300/50 hover:bg-sky-300/10"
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


