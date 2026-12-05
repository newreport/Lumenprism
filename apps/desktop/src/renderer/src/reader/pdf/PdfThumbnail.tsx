/**
 * PDF 单页缩略图：可见时才渲染，并且全局限制并发。
 *
 * 缩略图网格里一屏就有十几个格子，每个格子一次 pdf.js 渲染都要在 worker 里排队；
 * 不限并发的话一打开面板几十页一起解析，主线程会跟着抖 —— 这正是「打开 PDF 面板卡一下」的来源。
 * 所以用一个模块级队列：同时最多 3 页在渲染，其余按挂载顺序排队；
 * 卸载时如果还在排队，轮到它时立刻把名额让出去。
 */
import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'

const MAX_CONCURRENT_RENDERS = 3
const THUMB_DPR_MAX = 2

let activeRenders = 0
const waiting: Array<() => void> = []

function acquireRenderSlot(): Promise<() => void> {
  return new Promise((resolve) => {
    const grant = (): void => {
      activeRenders += 1
      let released = false
      resolve(() => {
        if (released) return
        released = true
        activeRenders -= 1
        const next = waiting.shift()
        if (next !== undefined) next()
      })
    }
    if (activeRenders < MAX_CONCURRENT_RENDERS) grant()
    else waiting.push(grant)
  })
}

export function PdfThumbnail({
  doc,
  index,
  maxWidth,
  maxHeight,
  current,
  onClick
}: {
  doc: PDFDocumentProxy
  index: number
  maxWidth: number
  maxHeight: number
  current: boolean
  onClick(): void
}): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [status, setStatus] = useState<'pending' | 'ready' | 'error'>('pending')

  useEffect(() => {
    let cancelled = false
    let release: (() => void) | null = null
    let task: { cancel(): void; promise: Promise<void> } | null = null

    void (async () => {
      const slot = await acquireRenderSlot()
      if (cancelled) {
        slot()
        return
      }
      release = slot
      try {
        const page = await doc.getPage(index + 1)
        if (cancelled) return
        const base = page.getViewport({ scale: 1 })
        const scale = Math.min(maxWidth / base.width, maxHeight / base.height)
        const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), THUMB_DPR_MAX)
        const viewport = page.getViewport({ scale: scale * dpr })
        const canvas = canvasRef.current
        if (canvas === null) return
        canvas.width = Math.max(1, Math.floor(viewport.width))
        canvas.height = Math.max(1, Math.floor(viewport.height))
        canvas.style.width = `${Math.round(base.width * scale)}px`
        canvas.style.height = `${Math.round(base.height * scale)}px`
        const context = canvas.getContext('2d')
        if (context === null) throw new Error(t('pdf.no-canvas'))
        const renderTask = page.render({ canvasContext: context, viewport })
        task = renderTask
        await renderTask.promise
        if (!cancelled) setStatus('ready')
      } catch (error) {
        // 取消是正常路径（滚出视口 / 关面板），只有真失败才显示占位
        const name = (error as { name?: string })?.name
        if (!cancelled && name !== 'RenderingCancelledException') setStatus('error')
      } finally {
        release?.()
      }
    })()

    return () => {
      cancelled = true
      try {
        task?.cancel()
      } catch {
        // 任务已完成时 cancel 会抛，忽略
      }
    }
  }, [doc, index, maxWidth, maxHeight])

  return (
    <button
      type="button"
      data-testid="pdf-thumb"
      data-page={index}
      data-current={current ? 'true' : 'false'}
      data-status={status}
      aria-label={t('pdf.page-number', { index: index + 1 })}
      onClick={onClick}
      className={cn(
        'flex items-center justify-center overflow-hidden rounded-pill bg-surface transition-colors',
        // 当前页不是「描一圈亮边」，而是孟菲斯的 c2 填充 + 墨线（规格 3.3）
        current
          ? 'border-2 border-ink-900 bg-c2'
          : 'border-2 border-dash hover:border-ink-900'
      )}
      style={{ width: maxWidth, height: maxHeight }}
    >
      {status === 'error' ? (
        <span className="text-caption text-ink-400">{t('pdf.no-preview')}</span>
      ) : (
        <canvas
          ref={canvasRef}
          className="transition-opacity duration-200"
          style={{ opacity: status === 'ready' ? 1 : 0 }}
        />
      )}
    </button>
  )
}
