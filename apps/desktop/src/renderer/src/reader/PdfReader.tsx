import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import * as pdfjsLib from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { buildFlowLayout, nearestIndexAtOffset } from '@reader/core'
import { useElementWidth, useZoomAnchor, readableError } from './shared/hooks'
import type { ReaderCommonProps, ReaderHandle } from './shared/types'
import type { OutlineNode, PageBookmark } from '@reader/core'
import { resolvePdfLabels, resolvePdfOutline } from './pdf/pdfOutline'
import { PdfSidePanelHost, type PdfPanelTab } from './pdf/PdfSidePanel'
import { t } from '@/lib/i18n'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

const MAX_COLUMN = 900
const DEFAULT_ASPECT = 1.414
/** 页与页之间 / 首尾的留白（px）：估高、几何、DOM 三处必须是同一个数 */
const PAGE_GAP = 12

function PdfPage({
  doc,
  index,
  baseWidth,
  zoom,
  assumedAspect,
  onAspect
}: {
  doc: PDFDocumentProxy
  index: number
  baseWidth: number
  zoom: number
  /** 还没量到真实宽高比时占位用的值（与虚拟列表的估高同源，避免首帧跳动） */
  assumedAspect: number
  onAspect(index: number, aspect: number): void
}): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [measured, setMeasured] = useState<number | null>(null)
  const aspect = measured ?? assumedAspect
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [message, setMessage] = useState('')

  useEffect(() => {
    let cancelled = false
    let task: { cancel(): void; promise: Promise<void> } | null = null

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
    }
  }, [doc, index, baseWidth, onAspect])

  const width = Math.max(1, baseWidth)
  const height = Math.round((width / aspect) * zoom)

  return (
    <div className="flex justify-center" style={{ height }}>
      <div className="relative h-full" style={{ width: Math.round(width * zoom) }}>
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
      </div>
    </div>
  )
}

export interface PdfReaderProps extends ReaderCommonProps {
  /** 侧栏当前页签；null = 收起（对标 HomuraReader 的 PDF 导航面板） */
  panel: PdfPanelTab | null
  onPanelChange(tab: PdfPanelTab | null): void
  /** 按书持久化的页书签（状态在 ReaderShell，顶栏按钮与侧栏共用一份） */
  bookmarks: PageBookmark[]
  bookmarksLoaded: boolean
  onToggleBookmark(pageIndex: number): void
  /** 页标签解析出来后回传（顶栏的书签提示要用印刷页码，而不是索引） */
  onLabels?(labels: string[] | null): void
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
    bookmarks,
    bookmarksLoaded,
    onToggleBookmark,
    onLabels
  },
  ref
) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const width = useElementWidth(scrollRef)
  const usableWidth = width > 0 ? width - 32 : 740
  const baseWidth = Math.max(1, Math.min(usableWidth, MAX_COLUMN))

  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aspects, setAspects] = useState<Record<number, number>>({})
  /** 目录树（解析后的）与页标签；文档一换就清空重来 */
  const [outline, setOutline] = useState<OutlineNode[]>([])
  const [outlineLoading, setOutlineLoading] = useState(false)
  const [labels, setLabels] = useState<string[] | null>(null)
  const onLabelsRef = useRef(onLabels)
  onLabelsRef.current = onLabels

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

  const handleAspect = useCallback((index: number, aspect: number) => {
    setAspects((previous) =>
      previous[index] === aspect ? previous : { ...previous, [index]: aspect }
    )
  }, [])

  /**
   * 没量过真实宽高比的页用什么值估高：最近一次量到的值，而不是永远的默认值。
   * 同一份 PDF 几乎总是页面等大，用「已知的那页」去估其余页，跳页落点才不会越跳越偏。
   */
  const knownAspects = Object.values(aspects)
  const assumedAspect = knownAspects.length > 0 ? knownAspects[knownAspects.length - 1]! : DEFAULT_ASPECT

  /** 页高公式只有这一处：PdfPage 的占位高度、虚拟列表的估高、页码判定全都读它。 */
  const heightOf = useCallback(
    (index: number): number => Math.round((baseWidth / (aspects[index] ?? assumedAspect)) * zoom),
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
    trackAnchor()
    const node = scrollRef.current
    if (!node || total <= 0) return
    const midpoint = node.scrollTop + node.clientHeight / 2
    const index = nearestIndexAtOffset(layout, midpoint)
    if (index >= 0 && index !== currentRef.current) {
      currentRef.current = index
      setCurrent(index)
    }
  }, [layout, total, trackAnchor])

  /**
   * 滚到某一页的页首。
   *
   * 没渲染过的页只有估高，虚拟列表落位后会按真实高度自己校正几帧（它内置的
   * 落位校正），这里不要再手工补滚：补滚用的是闭包里的旧页号，
   * 用户紧接着再翻一页时，旧补滚会把视口拽回去。
   */
  const scrollToPage = useCallback(
    (index: number) => {
      virtualizer.scrollToIndex(index, { align: 'start' })
    },
    [virtualizer]
  )

  const goTo = useCallback(
    (index: number) => {
      if (total <= 0) return
      const target = Math.min(Math.max(0, index), total - 1)
      scrollToPage(target)
      currentRef.current = target
      setCurrent(target)
    },
    [total, scrollToPage]
  )

  useImperativeHandle(
    ref,
    () => ({
      next: () => goTo(currentRef.current + 1),
      prev: () => goTo(currentRef.current - 1),
      goTo
    }),
    [goTo]
  )

  const jumped = useRef(false)
  useEffect(() => {
    if (jumped.current || !doc || width <= 0) return
    jumped.current = true
    scrollToPage(currentRef.current)
  }, [doc, width, scrollToPage])

  const items = virtualizer.getVirtualItems()

  return (
    <div className="relative h-full w-full" data-lp-pdf-panel={panel ?? ''}>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="lp-hide-scrollbar h-full w-full overflow-y-auto overscroll-contain bg-[#0e0e12]"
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
                  assumedAspect={aspects[item.index] ?? assumedAspect}
                  onAspect={handleAspect}
                />
              </div>
            ))}
          </div>
        )}
      </div>
      {doc !== null ? (
        <PdfSidePanelHost
          open={panel !== null}
          tab={panel ?? 'outline'}
          onTabChange={onPanelChange}
          onClose={() => onPanelChange(null)}
          doc={doc}
          outline={outline}
          outlineLoading={outlineLoading}
          labels={labels}
          current={current}
          goTo={goTo}
          bookmarks={bookmarks}
          bookmarksLoaded={bookmarksLoaded}
          onToggleBookmark={onToggleBookmark}
        />
      ) : null}
    </div>
  )
})
