/**
 * B13-T85：批量翻译队列。
 *
 * 队列在渲染层，检查点（每章译文）落主进程的译文仓库：
 *  - 关掉应用再打开，已译章节仍在，从第一章未译的继续；
 *  - 预算按**原文字符**计，超过就停在当前章之前，不偷偷超支；
 *  - 译文只写 translations 仓库，永远不覆盖书里的原文。
 */

import { useEffect, useRef, useState } from 'react'
import type { TranslationBookState, TranslationChapterRecord } from '../../../../shared/ipc'
import { t } from '@/lib/i18n'

export interface BatchTranslateChapter {
  index: number
  title: string
}

export interface BatchTranslateDialogProps {
  bookId: string
  bookTitle: string
  chapters: BatchTranslateChapter[]
  initialIndex: number
  budgetChars: number
  model: string
  loadChapterText(index: number): Promise<string>
  onClose(): void
}

type Phase = 'idle' | 'running' | 'done' | 'error'

const CHUNK_CHARS = 3000

function splitText(text: string, maxChars = CHUNK_CHARS): string[] {
  const paragraphs = text.replace(/\r\n?/g, '\n').split(/\n{2,}/)
  const chunks: string[] = []
  let buffer = ''
  const flush = (): void => {
    if (buffer.trim().length > 0) chunks.push(buffer.trim())
    buffer = ''
  }
  for (const paragraph of paragraphs) {
    const clean = paragraph.trim()
    if (clean.length === 0) continue
    if (clean.length > maxChars) {
      flush()
      let rest = clean
      while (rest.length > maxChars) {
        chunks.push(rest.slice(0, maxChars))
        rest = rest.slice(maxChars)
      }
      if (rest.length > 0) buffer = rest
      continue
    }
    if (buffer.length + clean.length + 2 > maxChars) flush()
    buffer = buffer.length === 0 ? clean : `${buffer}\n\n${clean}`
  }
  flush()
  return chunks
}

export function BatchTranslateDialog(props: BatchTranslateDialogProps): JSX.Element {
  const [scope, setScope] = useState<'current' | 'book'>('current')
  const [state, setState] = useState<TranslationBookState | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [progress, setProgress] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<TranslationChapterRecord | null>(null)
  const [usedChars, setUsedChars] = useState(0)
  const activeRef = useRef<string | null>(null)
  const stoppedRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    void window.reader.translations
      .get(props.bookId)
      .then((next) => {
        if (mountedRef.current) setState(next)
      })
      .catch((reason: unknown) => {
        if (mountedRef.current) setError(reason instanceof Error ? reason.message : String(reason))
      })
    return () => {
      mountedRef.current = false
      stoppedRef.current = true
      if (activeRef.current !== null) {
        void window.reader.ai.cancel(activeRef.current)
        activeRef.current = null
      }
    }
  }, [props.bookId])

  const translated = new Set(state?.chapters.map((chapter) => chapter.chapterKey) ?? [])
  const plan =
    scope === 'current'
      ? props.chapters.filter((chapter) => chapter.index === props.initialIndex)
      : props.chapters
  const pending = plan.filter((chapter) => !translated.has(String(chapter.index)))
  const doneCount = state?.chapters.length ?? 0

  function stop(): void {
    stoppedRef.current = true
    if (activeRef.current !== null) {
      void window.reader.ai.cancel(activeRef.current)
      activeRef.current = null
    }
    setPhase('idle')
    setProgress(t('batch-translate.stopped'))
  }

  async function run(): Promise<void> {
    if (phase === 'running' || pending.length === 0) return
    stoppedRef.current = false
    setPhase('running')
    setError(null)
    setProgress('')
    let used = 0
    try {
      for (const chapter of pending) {
        if (stoppedRef.current) return
        setProgress(
          t('batch-translate.progress', {
            title: chapter.title || String(chapter.index + 1),
            done: doneCount,
            total: props.chapters.length
          })
        )
        const source = (await props.loadChapterText(chapter.index)).trim()
        if (source.length === 0) continue
        if (props.budgetChars > 0 && used + source.length > props.budgetChars) {
          setError(
            t('batch-translate.budget-hit', {
              budget: props.budgetChars,
              used,
              next: source.length
            })
          )
          setPhase('error')
          return
        }
        const pieces = splitText(source)
        const translatedParts: string[] = []
        for (const piece of pieces) {
          if (stoppedRef.current) return
          const requestId =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
              ? crypto.randomUUID()
              : `batch-${chapter.index}-${Date.now()}-${translatedParts.length}`
          activeRef.current = requestId
          const response = await window.reader.ai.complete({
            requestId,
            task: 'translate',
            text: piece,
            bookTitle: props.bookTitle,
            chapterTitle: chapter.title,
            scopeLabel: t('batch-translate.scope', {
              chapter: chapter.title,
              part: translatedParts.length + 1,
              total: pieces.length
            })
          })
          if (!mountedRef.current || stoppedRef.current) return
          activeRef.current = null
          if (!response.ok) {
            setError(response.error)
            setPhase('error')
            return
          }
          translatedParts.push(response.content.trim())
        }
        used += source.length
        setUsedChars(used)
        const next = await window.reader.translations.putChapter(props.bookId, {
          chapterKey: String(chapter.index),
          title: chapter.title,
          text: translatedParts.join('\n\n'),
          sourceChars: source.length,
          model: props.model
        })
        if (!mountedRef.current) return
        setState(next)
      }
      setPhase('done')
      setProgress(t('batch-translate.finished'))
    } catch (reason) {
      if (!mountedRef.current) return
      setError(reason instanceof Error ? reason.message : String(reason))
      setPhase('error')
    } finally {
      activeRef.current = null
    }
  }

  return (
    <div
      className="fixed inset-0 z-[86] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          stop()
          props.onClose()
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('batch-translate.title')}
        data-testid="batch-translate-dialog"
        className="flex max-h-[86vh] w-[680px] max-w-full flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#1b1b22] text-white shadow-2xl"
      >
        <header className="flex shrink-0 items-start justify-between border-b border-white/10 px-4 py-3">
          <div className="min-w-0">
            <p className="text-[13px] font-semibold">{t('batch-translate.title')}</p>
            <p className="mt-0.5 truncate text-[10.5px] text-white/40">
              {props.bookTitle} · {t('batch-translate.saved', { count: doneCount })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stop()
              props.onClose()
            }}
            className="rounded-full px-2 py-1 text-[11px] text-white/55 hover:bg-white/10 hover:text-white"
          >
            {t('common.close')}
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <div className="flex flex-wrap gap-1 rounded-full bg-white/[0.06] p-0.5">
            {(['current', 'book'] as const).map((item) => (
              <button
                key={item}
                type="button"
                disabled={phase === 'running'}
                onClick={() => setScope(item)}
                className={`h-7 flex-1 rounded-full text-[11.5px] font-medium ${
                  scope === item ? 'bg-white/90 text-ink-900' : 'text-white/55 hover:text-white'
                }`}
              >
                {item === 'current' ? t('batch-translate.current') : t('batch-translate.book')}
              </button>
            ))}
          </div>

          <p className="mt-2 text-[11px] leading-relaxed text-white/40">
            {t('batch-translate.pending', {
              pending: pending.length,
              total: plan.length,
              budget: props.budgetChars === 0 ? t('batch-translate.unlimited') : props.budgetChars
            })}
          </p>
          {usedChars > 0 ? (
            <p className="mt-1 text-[10.5px] text-white/35">
              {t('batch-translate.used', { used: usedChars })}
            </p>
          ) : null}

          {phase === 'running' ? (
            <p data-testid="batch-translate-progress" className="mt-3 text-[11.5px] text-white/60">
              {progress}
            </p>
          ) : null}
          {progress.length > 0 && phase !== 'running' ? (
            <p className="mt-3 text-[11.5px] text-white/55">{progress}</p>
          ) : null}
          {error !== null ? (
            <p className="mt-3 rounded-lg bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-200">
              {error}
            </p>
          ) : null}

          <div className="mt-3">
            <p className="mb-1 text-[10.5px] uppercase tracking-[0.12em] text-white/35">
              {t('batch-translate.translated')}
            </p>
            {state === null || state.chapters.length === 0 ? (
              <p className="text-[11.5px] text-white/35">{t('batch-translate.empty')}</p>
            ) : (
              <ul className="space-y-1">
                {state.chapters.map((chapter) => (
                  <li key={chapter.chapterKey}>
                    <button
                      type="button"
                      onClick={() => setPreview(chapter)}
                      className="flex w-full items-baseline justify-between gap-3 rounded-lg border border-white/8 bg-white/[0.03] px-2.5 py-1.5 text-left hover:border-white/20"
                    >
                      <span className="truncate text-[11.5px] text-white/70">{chapter.title}</span>
                      <span className="shrink-0 text-[9.5px] text-white/30">
                        {chapter.sourceChars} · {chapter.model}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {preview !== null ? (
            <div className="mt-3 rounded-xl border border-white/10 bg-black/25 p-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-medium text-white/70">{preview.title}</p>
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="text-[10.5px] text-white/40 hover:text-white"
                >
                  {t('common.close')}
                </button>
              </div>
              <p className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap text-[11.5px] leading-6 text-white/75">
                {preview.text}
              </p>
            </div>
          ) : null}
        </div>

        <footer className="flex shrink-0 justify-end gap-2 border-t border-white/10 px-4 py-3">
          <button
            type="button"
            onClick={() => {
              stop()
              props.onClose()
            }}
            className="h-8 rounded-full px-3 text-[11.5px] text-white/55 hover:bg-white/10 hover:text-white"
          >
            {t('common.cancel')}
          </button>
          {phase === 'running' ? (
            <button
              type="button"
              data-testid="batch-translate-stop"
              onClick={stop}
              className="h-8 rounded-full border border-white/15 px-3 text-[11.5px] text-white/75 hover:border-white/35"
            >
              {t('batch-translate.stop')}
            </button>
          ) : (
            <button
              type="button"
              data-testid="batch-translate-start"
              disabled={pending.length === 0}
              onClick={() => void run()}
              className="h-8 rounded-full bg-white/90 px-3 text-[11.5px] font-medium text-ink-900 disabled:opacity-40"
            >
              {phase === 'error' ? t('batch-translate.retry') : t('batch-translate.start')}
            </button>
          )}
        </footer>
      </div>
    </div>
  )
}
