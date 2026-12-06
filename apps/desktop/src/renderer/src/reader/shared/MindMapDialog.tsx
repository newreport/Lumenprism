/**
 * B13-T84：章节思维导图对话框。
 *
 * 长章按段落分块后逐块请求；只有用户点「生成」才会发第一个请求。
 * 任一失败都保留已完成的分块，并给出「重试」——重试从失败块继续，不重发已成功块。
 */

import { useEffect, useRef, useState } from 'react'
import {
  chunkChapterForMindMap,
  mergeMindMapChunks,
  mindMapPrompt,
  sanitizeMermaid
} from '@reader/core'
import { t } from '@/lib/i18n'

export interface MindMapDialogProps {
  bookTitle: string
  chapterTitle: string
  chapterText: string
  onClose(): void
  /** 嵌入 ReaderPanelHost 时去掉全屏遮罩。 */
  embedded?: boolean
}

type Phase = 'confirm' | 'loading' | 'done' | 'error'

function downloadText(name: string, text: string): void {
  const blob = new Blob([text], { type: 'text/markdown' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function MindMapDialog(props: MindMapDialogProps): JSX.Element {
  const chunks = chunkChapterForMindMap(props.chapterText)
  const [phase, setPhase] = useState<Phase>('confirm')
  const [progress, setProgress] = useState(0)
  const [parts, setParts] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const activeRef = useRef<string | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (activeRef.current !== null) {
        void window.reader.ai.cancel(activeRef.current)
        activeRef.current = null
      }
    }
  }, [])

  function cancelActive(): void {
    if (activeRef.current !== null) {
      void window.reader.ai.cancel(activeRef.current)
      activeRef.current = null
    }
  }

  async function run(startAt = 0): Promise<void> {
    if (chunks.length === 0) return
    setPhase('loading')
    setError(null)
    const base = startAt === 0 ? [] : parts.slice(0, startAt)
    setParts(base)
    for (let index = startAt; index < chunks.length; index += 1) {
      const chunk = chunks[index]!
      const requestId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `mindmap-${Date.now()}-${index}`
      activeRef.current = requestId
      setProgress(index)
      try {
        const response = await window.reader.ai.complete({
          requestId,
          task: 'mindmap',
          text: mindMapPrompt(chunk, props.bookTitle, props.chapterTitle),
          bookTitle: props.bookTitle,
          chapterTitle: props.chapterTitle,
          scopeLabel: t('mindmap.scope', { index: index + 1, total: chunks.length })
        })
        if (!mountedRef.current || activeRef.current !== requestId) return
        activeRef.current = null
        if (!response.ok) {
          setError(response.error)
          setPhase('error')
          return
        }
        base.push(response.content)
        setParts([...base])
      } catch (reason) {
        if (!mountedRef.current || activeRef.current !== requestId) return
        activeRef.current = null
        setError(reason instanceof Error ? reason.message : String(reason))
        setPhase('error')
        return
      }
    }
    setProgress(chunks.length)
    setPhase('done')
  }

  const merged = sanitizeMermaid(mergeMindMapChunks(parts))
  const completed = parts.length

  return (
    <div
      className={
        props.embedded === true
          ? 'flex min-h-0 flex-1 flex-col'
          : 'fixed inset-0 z-[85] flex items-center justify-center bg-scrim/45 p-4'
      }
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) props.onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal={props.embedded === true ? undefined : 'true'}
        aria-label={t('mindmap.title')}
        data-testid="mindmap-dialog"
        data-embedded={props.embedded === true ? 'true' : 'false'}
        className={
          props.embedded === true
            ? 'flex min-h-0 flex-1 flex-col overflow-hidden text-ink-900'
            : 'flex max-h-[86vh] w-[720px] max-w-full flex-col overflow-hidden rounded-dialog border-2 border-ink-900 bg-surface text-ink-900 shadow-hard-lg'
        }
      >
        {props.embedded === true ? null : (
        <header className="flex shrink-0 items-start justify-between border-b-2 border-ink-900/15 px-4 py-3">
          <div className="min-w-0">
            <p className="text-callout font-semibold">{t('mindmap.title')}</p>
            <p className="mt-0.5 truncate text-caption text-ink-400">
              {props.chapterTitle} · {t('mindmap.chunks', { count: chunks.length })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              cancelActive()
              props.onClose()
            }}
            className="rounded-full px-2 py-1 text-footnote text-ink-500 hover:bg-cream hover:text-ink-900"
          >
            {t('common.close')}
          </button>
        </header>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {phase === 'confirm' ? (
            <div className="rounded-card border-2 border-ink-900 bg-c2/20 px-3 py-2.5 text-footnote leading-relaxed text-ink-900">
              {t('mindmap.confirm', {
                chunks: chunks.length,
                chars: props.chapterText.length
              })}
            </div>
          ) : null}

          {phase === 'loading' ? (
            <p data-testid="mindmap-progress" className="text-footnote text-ink-500">
              {t('mindmap.progress', { done: progress, total: chunks.length })}
            </p>
          ) : null}

          {error !== null ? (
            <div className="rounded-control bg-c1/10 px-3 py-2 text-footnote text-c1">
              <p>{error}</p>
              <p className="mt-1 text-caption text-c1/70">
                {t('mindmap.resume-hint', { done: completed, total: chunks.length })}
              </p>
            </div>
          ) : null}

          {merged.length > 0 ? (
            <pre
              data-testid="mindmap-result"
              className="mt-3 max-h-[48vh] overflow-auto whitespace-pre rounded-card border-2 border-ink-900/15 bg-cream p-3 text-caption leading-5 text-ink-700"
            >
              {merged}
            </pre>
          ) : null}
        </div>

        <footer className="flex shrink-0 justify-end gap-2 border-t-2 border-ink-900/15 px-4 py-3">
          <button
            type="button"
            data-testid="mindmap-close"
            onClick={() => {
              cancelActive()
              props.onClose()
            }}
            className="h-8 rounded-full px-3 text-footnote text-ink-500 hover:bg-cream hover:text-ink-900"
          >
            {t('common.cancel')}
          </button>
          {merged.length > 0 ? (
            <>
              <button
                type="button"
                data-testid="mindmap-copy"
                onClick={() => void navigator.clipboard.writeText(merged)}
                className="h-8 rounded-full border-2 border-ink-900/25 px-3 text-footnote text-ink-700 hover:border-ink-900"
              >
                {t('mindmap.copy')}
              </button>
              <button
                type="button"
                data-testid="mindmap-download"
                onClick={() => downloadText('lumenprism-mindmap.md', `\`\`\`mermaid\n${merged}\n\`\`\`\n`)}
                className="h-8 rounded-full border-2 border-ink-900/25 px-3 text-footnote text-ink-700 hover:border-ink-900"
              >
                {t('mindmap.download')}
              </button>
            </>
          ) : null}
          {phase === 'confirm' ? (
            <button
              type="button"
              data-testid="mindmap-generate"
              disabled={chunks.length === 0}
              onClick={() => void run(0)}
              className="h-8 rounded-full border-2 border-ink-900 bg-accent px-3 text-footnote font-medium text-accent-contrast disabled:opacity-40"
            >
              {t('mindmap.generate')}
            </button>
          ) : null}
          {phase === 'error' ? (
            <button
              type="button"
              data-testid="mindmap-retry"
              onClick={() => void run(completed)}
              className="h-8 rounded-full border-2 border-ink-900 bg-accent px-3 text-footnote font-medium text-accent-contrast"
            >
              {t('mindmap.retry')}
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  )
}
