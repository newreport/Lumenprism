import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState
} from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import * as pdfjsLib from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useElementWidth, useZoomAnchor, readableError } from './shared/hooks'
import type { ReaderCommonProps, ReaderHandle } from './shared/types'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

const MAX_COLUMN = 900
const DEFAULT_ASPECT = 1.414

function PdfPage({
  doc,
  index,
  baseWidth,
  zoom,
  onAspect
}: {
  doc: PDFDocumentProxy
  index: number
  baseWidth: number
  zoom: number
  onAspect(index: number, aspect: number): void
}): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [aspect, setAspect] = useState(DEFAULT_ASPECT)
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
      setAspect(nextAspect)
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
      if (!context) throw new Error('无法创建画布上下文')
      context.clearRect(0, 0, canvas.width, canvas.height)

      const renderTask = page.render({ canvasContext: context, viewport })
      task = renderTask
      await renderTask.promise
      if (cancelled) return
      setStatus('ready')
    }

    void render().catch((error: unknown) => {
      if (cancelled) return
      setMessage(readableError(error, '页面渲染失败'))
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
            {message || '页面渲染失败'}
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

export const PdfReader = forwardRef<ReaderHandle, ReaderCommonProps>(function PdfReader(
  { bookId, pageCount, initialPage, zoom, onPageChange, onPageCount },
  ref
) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const width = useElementWidth(scrollRef)
  const usableWidth = width > 0 ? width - 32 : 740
  const baseWidth = Math.max(1, Math.min(usableWidth, MAX_COLUMN))

  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aspects, setAspects] = useState<Record<number, number>>({})

  useEffect(() => {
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
      } catch (cause) {
        if (!cancelled) setError(readableError(cause, 'PDF 打开失败'))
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

  const estimateSize = useCallback(
    (index: number) => {
      const aspect = aspects[index] ?? DEFAULT_ASPECT
      return Math.round((baseWidth / aspect) * zoom)
    },
    [aspects, baseWidth, zoom]
  )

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
    if (!node) return
    const items = virtualizer.getVirtualItems()
    if (items.length === 0) return
    const midpoint = node.scrollTop + node.clientHeight / 2
    let best = items[0]
    if (!best) return
    let bestDistance = Number.POSITIVE_INFINITY
    for (const item of items) {
      const center = item.start + item.size / 2
      const distance = Math.abs(center - midpoint)
      if (distance < bestDistance) {
        bestDistance = distance
        best = item
      }
    }
    if (best.index !== currentRef.current) {
      currentRef.current = best.index
      setCurrent(best.index)
    }
  }, [trackAnchor, virtualizer])

  const goTo = useCallback(
    (index: number) => {
      if (total <= 0) return
      const target = Math.min(Math.max(0, index), total - 1)
      virtualizer.scrollToIndex(target, { align: 'start' })
      currentRef.current = target
      setCurrent(target)
    },
    [total, virtualizer]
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
    virtualizer.scrollToIndex(currentRef.current, { align: 'start' })
  }, [doc, width, virtualizer])

  const items = virtualizer.getVirtualItems()

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
      className="lp-hide-scrollbar h-full w-full overflow-y-auto overscroll-contain bg-[#0e0e12]"
    >
      {error ? (
        <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center">
          <p className="text-[13px] text-white/70">PDF 打开失败</p>
          <p className="max-w-[420px] text-[11px] leading-relaxed text-white/35">{error}</p>
        </div>
      ) : !doc ? (
        <div className="flex h-full flex-col items-center justify-center gap-3">
          <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/20 border-t-white/70" />
          <p className="text-[12px] text-white/40">正在解析 PDF…</p>
        </div>
      ) : (
        <div className="relative w-full py-3" style={{ height: virtualizer.getTotalSize() }}>
          {items.map((item) => (
            <div
              key={item.key}
              data-index={item.index}
              ref={virtualizer.measureElement}
              className="absolute left-0 top-0 w-full pb-3"
              style={{ transform: `translateY(${item.start}px)` }}
            >
              <PdfPage
                doc={doc}
                index={item.index}
                baseWidth={baseWidth}
                zoom={zoom}
                onAspect={handleAspect}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  )
})
