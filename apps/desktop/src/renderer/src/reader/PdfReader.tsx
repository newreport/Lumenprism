import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import { ANNOTATION_COLORS, normalizePdfMark } from '@reader/core'
import { resolvePdfLabels, resolvePdfOutline } from './pdf/pdfOutline'
import { type PdfPanelTab, PDF_PANEL_TABS, PdfOutlineContent, PdfThumbnailGrid, PdfNotesPanel, PdfSearchPanel, PdfBookmarksContent } from './pdf/PdfSidePanel'
import { PdfRightPanelContent, PDF_RIGHT_TABS, type PdfRightTab } from './pdf/PdfRightPanel'
import { ReaderPanelHost } from '@/features/reader-shell/ReaderPanelHost'
import { PdfOrganizeDialog } from './pdf/PdfOrganizeDialog'
import { PdfWorkflowDialog } from './pdf/PdfWorkflowDialog'
import {
  PDF_ANNOTATION_FILL,
  PDF_MARK_HEX,
  PdfPageView,
  type PdfSelectionDraft
} from './pdf/PdfPageView'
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

const MARK_TOOL_OPTIONS: ReadonlyArray<{ key: PdfMarkTool; label: string; testId: string }> = [
  { key: 'pen', get label() { return t('pdf.mark.pen') }, testId: 'pdf-mark-tool-pen' },
  { key: 'highlight', get label() { return t('pdf.mark.highlight') }, testId: 'pdf-mark-tool-highlight' },
  { key: 'rect', get label() { return t('pdf.mark.rect') }, testId: 'pdf-mark-tool-rect' },
  { key: 'arrow', get label() { return t('pdf.mark.arrow') }, testId: 'pdf-mark-tool-arrow' },
  { key: 'text', get label() { return t('pdf.mark.text') }, testId: 'pdf-mark-tool-text' }
]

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

  /**
   * 滚动判页的同帧合并：Chromium 一帧内可以派发多次 scroll 事件，
   * 判页（nearestIndexAtOffset + 锚点稳定计数）只在一帧的最后一次落地。
   * `trackAnchor` 仍同步执行 —— 缩放锚点要的是「事件发生那一刻」的比例。
   */
  const scrollRafRef = useRef<number | null>(null)
  const handleScroll = useCallback(() => {
    if (horizontal) return
    trackAnchor()
    if (scrollRafRef.current !== null) return
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null
      const node = scrollRef.current
      if (node === null || total <= 0) return
      // 读最新的 layout：合帧期间几何可能已经变过（重钉 / 重新测量）
      const currentLayout = layoutRef.current
      const anchor = anchorRef.current
      if (anchor.armed) {
        const targetTop = currentLayout.offsets[anchor.index]
        if (targetTop !== undefined) {
          if (Math.abs(node.scrollTop - targetTop) <= 1) {
            // 稳定计数按帧推进：一帧内多次 scroll 事件只算一次观察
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
      const index = nearestIndexAtOffset(currentLayout, midpoint)
      if (index >= 0 && index !== currentRef.current) {
        currentRef.current = index
        setCurrent(index)
      }
    })
  }, [horizontal, total, pinAnchor, trackAnchor])

  // 卸载时取消未执行的帧
  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current)
        scrollRafRef.current = null
      }
    }
  }, [])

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
          className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-reader-chrome text-white/70 shadow-lg transition-colors hover:text-white disabled:opacity-30"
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
          className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-reader-chrome text-white/70 shadow-lg transition-colors hover:text-white disabled:opacity-30"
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
          className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-reader-chrome text-white/70 shadow-lg transition-colors hover:text-white"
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
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-reader-chrome text-white/70 shadow-lg transition-colors hover:text-white"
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
          'lp-hide-scrollbar h-full w-full overscroll-contain bg-reader-canvas',
          horizontal ? 'overflow-auto' : 'overflow-y-auto'
        )}
      >
        {error ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center">
            <p className="text-callout text-white/70">{t('pdf.open-failed')}</p>
            <p className="max-w-[420px] text-caption leading-relaxed text-white/35">{error}</p>
          </div>
        ) : !doc ? (
          <div className="flex h-full flex-col items-center justify-center gap-3">
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/20 border-t-white/70" />
            <p className="text-footnote text-white/40">{t('pdf.parsing')}</p>
          </div>
        ) : horizontal ? (
          <div className="flex min-h-full min-w-full p-5" data-testid="pdf-horizontal">
            <div className="m-auto">
              <PdfPageView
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
              className="absolute left-3 top-1/2 z-20 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-reader-chrome text-white/70 shadow-l2 transition-colors hover:text-white disabled:opacity-20"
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
              className="absolute right-3 top-1/2 z-20 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-reader-chrome text-white/70 shadow-l2 transition-colors hover:text-white disabled:opacity-20"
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
                <PdfPageView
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
          className="fixed z-50 flex items-center gap-1 rounded-full border border-white/15 bg-reader-chrome px-2 py-1.5 text-white shadow-l3"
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
            className="h-6 rounded-full px-2 text-caption underline"
          >
            {t('annotations.underline')}
          </button>
          <button
            type="button"
            onClick={() => setNoteDraft('')}
            className="h-6 rounded-full bg-white/10 px-2 text-caption"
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
            className="h-6 rounded-full bg-white/10 px-2 text-caption"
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
                className="h-6 rounded-full bg-white/10 px-2 text-caption"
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
                className="h-6 rounded-full bg-white/10 px-2 text-caption"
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
          <div className="w-[430px] max-w-full rounded-sub border border-white/15 bg-reader-chrome p-4 text-white shadow-l3">
            <p className="mb-1 text-footnote font-medium">{t('annotations.add-note')}</p>
            <p className="mb-2 line-clamp-2 text-caption text-white/45">{selection.quote}</p>
            <textarea
              autoFocus
              rows={4}
              value={noteDraft}
              onChange={(event) => setNoteDraft(event.target.value)}
              placeholder={t('annotations.note-placeholder')}
              className="w-full resize-none rounded-control border border-white/10 bg-white/[0.06] p-2.5 text-footnote leading-5 outline-none placeholder:text-white/30"
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNoteDraft(null)}
                className="rounded-full px-3 py-1.5 text-caption text-white/60 hover:bg-white/10"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={annotationBusy}
                onClick={() => void saveTextAnnotation('note', 'yellow', noteDraft)}
                className="rounded-full bg-white/90 px-3 py-1.5 text-caption font-medium text-ink-900 disabled:opacity-45"
              >
                {annotationBusy ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* T46 / T45 的入口：左下角浮层，不挤占已经排满的 PDF 顶栏 */}
      {doc !== null ? (
        <div className="absolute bottom-4 left-4 z-30 flex items-center gap-1 rounded-full border border-white/10 bg-reader-chrome p-1 shadow-l2" data-pdf-overlay="true">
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
              'flex h-8 items-center gap-1.5 rounded-full px-3 text-caption transition-colors',
              annotOpen ? 'bg-white/90 text-ink-900' : 'text-white/70 hover:bg-white/10 hover:text-white'
            )}
          >
            {t('pdf.mark.entry')}
            {marks.length > 0 ? (
              <span
                data-testid="pdf-mark-count"
                className={cn(
                  'rounded-full px-1.5 text-caption tabular-nums leading-4',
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
            className="flex h-8 items-center rounded-full px-3 text-caption text-white/70 transition-colors hover:bg-white/10 hover:text-white"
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
            className="flex h-8 items-center gap-1.5 rounded-full px-3 text-caption text-white/70 transition-colors hover:bg-white/10 hover:text-white"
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
          className="absolute bottom-16 left-4 z-30 flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-1.5 rounded-sub border border-white/10 bg-reader-chrome p-2 text-white shadow-l3"
        >
          {MARK_TOOL_OPTIONS.map((option) => (
            <button
              key={option.key}
              type="button"
              data-testid={option.testId}
              data-active={markTool === option.key ? 'true' : 'false'}
              onClick={() => setMarkTool((current) => (current === option.key ? null : option.key))}
              className={cn(
                'flex h-7 items-center rounded-full px-2.5 text-caption transition-colors',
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
              className="h-7 w-[180px] rounded-full border border-white/10 bg-white/[0.06] px-3 text-caption outline-none placeholder:text-white/30"
            />
          ) : null}
          <span className="mx-1 h-5 w-px bg-white/10" />
          <button
            type="button"
            data-testid="pdf-mark-undo"
            disabled={marks.length === 0}
            onClick={undoMark}
            className="flex h-7 items-center rounded-full px-2 text-caption text-white/65 hover:bg-white/10 hover:text-white disabled:opacity-30"
          >
            {t('pdf.mark.undo')}
          </button>
          <button
            type="button"
            data-testid="pdf-mark-clear"
            disabled={marks.length === 0}
            onClick={clearMarks}
            className="flex h-7 items-center rounded-full px-2 text-caption text-white/65 hover:bg-red-500/20 hover:text-red-200 disabled:opacity-30"
          >
            {t('pdf.mark.clear')}
          </button>
          <button
            type="button"
            data-testid="pdf-mark-export"
            disabled={exportBusy || marks.length === 0}
            onClick={() => void exportAnnotated()}
            className="ml-1 flex h-7 items-center rounded-full bg-white/90 px-3 text-caption font-medium text-ink-900 disabled:opacity-35"
          >
            {exportBusy ? t('pdf.mark.exporting') : t('pdf.mark.export')}
          </button>
          <p className="w-full px-1 pt-0.5 text-caption text-white/35">{t('pdf.mark.hint')}</p>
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

