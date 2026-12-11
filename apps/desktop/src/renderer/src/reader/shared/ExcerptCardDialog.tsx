/**
 * B14-T90：把当前选区渲染成一张可复制的摘录卡 PNG。
 *
 * 全部在渲染层 canvas 里完成：
 *  - 不上传、不写日志、不把正文塞进 title / aria；
 *  - 复制按钮优先走系统剪贴板，失败时退化为下载；
 *  - 日期取本机当天，不伪造书籍元数据。
 */

import { useEffect, useRef, useState } from 'react'
import { t } from '@/lib/i18n'

export interface ExcerptCardDialogProps {
  bookTitle: string
  chapterTitle: string
  quote: string
  onClose(): void
}

const WIDTH = 720
const PADDING = 56
const SCALE = 2

function wrapLines(
  context: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const lines: string[] = []
  const paragraphs = text.replace(/\r\n?/g, '\n').split('\n')
  for (const paragraph of paragraphs) {
    if (paragraph.trim().length === 0) {
      if (lines.length > 0) lines.push('')
      continue
    }
    let line = ''
    for (const char of paragraph) {
      const next = line + char
      if (context.measureText(next).width > maxWidth && line.length > 0) {
        lines.push(line)
        line = char
        if (lines.length >= maxLines) break
      } else {
        line = next
      }
    }
    if (lines.length >= maxLines) break
    if (line.length > 0) lines.push(line)
  }
  if (lines.length > maxLines) lines.length = maxLines
  if (lines.length === maxLines && text.length > lines.join('').length) {
    lines[maxLines - 1] = `${(lines[maxLines - 1] ?? '').slice(0, -1)}…`
  }
  return lines
}

function drawCard(canvas: HTMLCanvasElement, props: ExcerptCardDialogProps, date: string): void {
  const context = canvas.getContext('2d')
  if (context === null) throw new Error(t('excerpt.canvas-failed'))
  const quoteFont = '24px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  const titleFont = '600 22px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  const metaFont = '14px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  context.font = quoteFont
  const lines = wrapLines(context, props.quote.trim(), WIDTH - PADDING * 2, 14)
  const quoteHeight = lines.length * 38
  const height = PADDING + 44 + 38 + 26 + quoteHeight + 48 + 40
  canvas.width = WIDTH * SCALE
  canvas.height = height * SCALE
  context.scale(SCALE, SCALE)

  context.fillStyle = '#f7f3ea'
  context.fillRect(0, 0, WIDTH, height)
  context.fillStyle = '#1f2937'
  context.textBaseline = 'top'

  context.font = titleFont
  const title = wrapLines(context, props.bookTitle || t('excerpt.untitled'), WIDTH - PADDING * 2, 1)
  context.fillText(title[0] ?? '', PADDING, PADDING)

  context.fillStyle = '#8a6d3b'
  context.fillRect(PADDING, PADDING + 36, 56, 2)

  context.font = metaFont
  context.fillStyle = '#6b7280'
  context.fillText(props.chapterTitle.slice(0, 60), PADDING, PADDING + 52)

  let y = PADDING + 92
  context.font = quoteFont
  context.fillStyle = '#111827'
  for (const line of lines) {
    context.fillText(line, PADDING, y)
    y += 38
  }

  context.strokeStyle = 'rgba(138,109,59,0.22)'
  context.lineWidth = 1
  context.beginPath()
  context.moveTo(PADDING, y + 18)
  context.lineTo(WIDTH - PADDING, y + 18)
  context.stroke()

  context.font = metaFont
  context.fillStyle = '#8a6d3b'
  context.fillText(date, PADDING, y + 34)
  context.textAlign = 'right'
  context.fillStyle = '#9ca3af'
  context.fillText('Lumenprism', WIDTH - PADDING, y + 34)
  context.textAlign = 'left'
}

function downloadBlob(blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'lumenprism-excerpt.png'
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function ExcerptCardDialog(props: ExcerptCardDialogProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const date = new Date().toLocaleDateString('zh-CN')

  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null) return
    try {
      drawCard(canvas, props, date)
      canvas.toBlob((blob) => {
        if (blob !== null) setUrl(URL.createObjectURL(blob))
        else setError(t('excerpt.render-failed'))
      }, 'image/png')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
    return () => {
      setUrl((previous) => {
        if (previous !== null) URL.revokeObjectURL(previous)
        return null
      })
    }
    // 只在打开时画一次；props 变化由父组件重新挂载
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function copy(): Promise<void> {
    const canvas = canvasRef.current
    if (canvas === null) return
    setError(null)
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (blob === null) throw new Error(t('excerpt.render-failed'))
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write !== undefined) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1600)
      } else {
        downloadBlob(blob)
        setError(t('excerpt.clipboard-fallback'))
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  async function save(): Promise<void> {
    const canvas = canvasRef.current
    if (canvas === null) return
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (blob !== null) downloadBlob(blob)
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-scrim/45 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) props.onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('excerpt.title')}
        data-testid="excerpt-card-dialog"
        className="flex max-h-[88vh] w-[620px] max-w-full flex-col overflow-hidden rounded-dialog border-2 border-ink-900 bg-surface text-ink-900 shadow-hard-lg"
      >
        <header className="flex shrink-0 items-center justify-between border-b-2 border-ink-900/15 px-4 py-3">
          <div>
            <p className="text-callout font-semibold">{t('excerpt.title')}</p>
            <p className="mt-0.5 text-caption text-ink-400">{t('excerpt.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={props.onClose}
            className="rounded-full px-2 py-1 text-footnote text-ink-500 hover:bg-cream hover:text-ink-900"
          >
            {t('common.close')}
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {url !== null ? (
            <img
              src={url}
              alt={t('excerpt.preview-alt')}
              data-testid="excerpt-card-preview"
              className="mx-auto max-h-[58vh] w-auto max-w-full rounded-control shadow-l2"
            />
          ) : (
            <p className="text-footnote text-ink-500">{t('excerpt.rendering')}</p>
          )}
          {error !== null ? (
            <p className="mt-2 rounded-control bg-c1/10 px-3 py-2 text-footnote text-c1">
              {error}
            </p>
          ) : null}
          <canvas ref={canvasRef} className="hidden" />
        </div>

        <footer className="flex shrink-0 justify-end gap-2 border-t-2 border-ink-900/15 px-4 py-3">
          <button
            type="button"
            data-testid="excerpt-save"
            onClick={() => void save()}
            className="h-8 rounded-full border-2 border-ink-900/25 px-3 text-footnote text-ink-700 hover:border-ink-900"
          >
            {t('excerpt.save')}
          </button>
          <button
            type="button"
            data-testid="excerpt-copy"
            onClick={() => void copy()}
            className="h-8 rounded-full border-2 border-ink-900 bg-accent px-3 text-footnote font-medium text-accent-contrast"
          >
            {copied ? t('excerpt.copied') : t('excerpt.copy')}
          </button>
        </footer>
      </div>
    </div>
  )
}
