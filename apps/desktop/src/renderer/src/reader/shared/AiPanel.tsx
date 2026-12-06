/**
 * B6-T49：阅读器里的 AI 面板（翻译 / 摘要 / 问答）。
 *
 * 最重要的两条纪律：
 *  1. **确认前零请求**：点「翻译」只准备内容并展示确认卡；只有点「发送到外部」才调 IPC。
 *  2. **结果归属**：每次请求带 requestId，切换模式 / 关闭面板 / 取消后，迟到结果直接丢弃，
 *     不允许它覆盖当前上下文。
 */

import { useEffect, useRef, useState } from 'react'
import type { AiCompleteResult, AiStatus, AiTask } from '../../../../shared/ipc'
import { cn } from '@/lib/cn'
import { CopyIcon, SparkIcon, XIcon } from '@/components/icons'
import { t } from '@/lib/i18n'
import { MindMapDialog } from './MindMapDialog'
import { BatchTranslateDialog, type BatchTranslateChapter } from './BatchTranslateDialog'
import { useAppStore } from '@/store/appStore'

export interface AiInitialRequest {
  mode: AiTask
  quote?: string
  chapterTitle?: string
}

export interface AiTextContext {
  text: string
  label: string
}

export interface AiPanelProps {
  bookTitle: string
  /** 批量翻译落盘用；缺省时不显示批量翻译入口 */
  bookId?: string
  initial: AiInitialRequest
  /** 没有选区时的全书 / 全文加载器；没有它就只能对选区提问 */
  loadBookText?: () => Promise<AiTextContext>
  /** 当前章纯文本；有它才显示「章节思维导图」入口 */
  chapterText?: string
  /** 当前书的章节目录与按章取原文；有它才显示「批量翻译」入口 */
  chapters?: BatchTranslateChapter[]
  initialChapterIndex?: number
  loadChapterText?: (index: number) => Promise<string>
  onClose(): void
  /** 嵌入 ReaderPanelHost 时去掉全屏遮罩，仅保留内容。 */
  embedded?: boolean
}

type Phase = 'idle' | 'preparing' | 'confirm' | 'loading' | 'done' | 'error'

interface ConfirmDraft {
  task: AiTask
  text: string
  question?: string
  scopeLabel: string
}

const MODE_LABEL: Record<AiTask, string> = {
  get translate() {
    return t('ai.mode.translate')
  },
  get summarize() {
    return t('ai.mode.summarize')
  },
  get ask() {
    return t('ai.mode.ask')
  },
  get mindmap() {
    return t('mindmap.title')
  }
}

export function AiPanel({
  bookTitle,
  bookId,
  initial,
  loadBookText,
  chapterText,
  chapters,
  initialChapterIndex = 0,
  loadChapterText,
  onClose,
  embedded = false
}: AiPanelProps): JSX.Element {
  const translationBudgetChars = useAppStore((state) => state.translationBudgetChars)
  const [mode, setMode] = useState<AiTask>(initial.mode)
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [question, setQuestion] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [confirm, setConfirm] = useState<ConfirmDraft | null>(null)
  const [result, setResult] = useState<AiCompleteResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [bookContext, setBookContext] = useState<AiTextContext | null>(null)
  const [mindMapOpen, setMindMapOpen] = useState(false)
  const [batchOpen, setBatchOpen] = useState(false)
  const [copyState, setCopyState] = useState<'idle' | 'done'>('idle')
  const activeRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  const previousFocusRef = useRef<Element | null>(null)

  const quote = initial.quote?.trim() ?? ''
  const hasQuote = quote.length > 0

  useEffect(() => {
    mountedRef.current = true
    previousFocusRef.current = document.activeElement
    void window.reader.ai
      .status()
      .then((next) => {
        if (mountedRef.current) setStatus(next)
      })
      .catch((reason: unknown) => {
        if (mountedRef.current) setError(reason instanceof Error ? reason.message : String(reason))
      })
    return () => {
      mountedRef.current = false
      const active = activeRef.current
      activeRef.current = null
      if (active !== null) void window.reader.ai.cancel(active)
      const previous = previousFocusRef.current
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closePanel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  function resetForMode(next: AiTask): void {
    if (phase === 'loading') return
    setMode(next)
    setConfirm(null)
    setError(null)
    setResult(null)
    setPhase('idle')
  }

  async function prepare(): Promise<void> {
    if (phase === 'loading' || phase === 'preparing') return
    setError(null)
    setResult(null)
    if (mode === 'ask' && question.trim().length === 0) {
      setError(t('ai.error.question-empty'))
      setPhase('error')
      return
    }
    if (mode !== 'ask' && !hasQuote) {
      setError(t('ai.error.no-selection'))
      setPhase('error')
      return
    }

    let text = quote
    let scopeLabel = t('ai.scope.selection', { count: quote.length })
    if (mode === 'ask' && !hasQuote) {
      if (loadBookText === undefined) {
        setError(t('ai.error.no-book-text'))
        setPhase('error')
        return
      }
      if (bookContext === null) {
        setPhase('preparing')
        try {
          const loaded = await loadBookText()
          if (!mountedRef.current) return
          setBookContext(loaded)
          text = loaded.text
          scopeLabel = loaded.label
        } catch (reason) {
          if (!mountedRef.current) return
          setError(reason instanceof Error ? reason.message : String(reason))
          setPhase('error')
          return
        }
      } else {
        text = bookContext.text
        scopeLabel = bookContext.label
      }
    }
    if (text.trim().length === 0) {
      setError(t('ai.error.empty-text'))
      setPhase('error')
      return
    }
    setConfirm({
      task: mode,
      text,
      question: mode === 'ask' ? question.trim() : undefined,
      scopeLabel
    })
    setPhase('confirm')
  }

  async function send(): Promise<void> {
    if (confirm === null || phase !== 'confirm') return
    const requestId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `ai-${Date.now()}-${Math.random().toString(36).slice(2)}`
    activeRef.current = requestId
    setPhase('loading')
    setError(null)
    setResult(null)
    try {
      const response = await window.reader.ai.complete({
        requestId,
        task: confirm.task,
        text: confirm.text,
        question: confirm.question,
        bookTitle,
        chapterTitle: initial.chapterTitle,
        scopeLabel: confirm.scopeLabel
      })
      if (!mountedRef.current || activeRef.current !== requestId) return
      activeRef.current = null
      if (response.ok) {
        setResult(response)
        setPhase('done')
      } else {
        setError(response.error)
        setPhase('error')
      }
    } catch (reason) {
      if (!mountedRef.current || activeRef.current !== requestId) return
      activeRef.current = null
      setError(reason instanceof Error ? reason.message : String(reason))
      setPhase('error')
    }
  }

  function cancelRequest(): void {
    const active = activeRef.current
    activeRef.current = null
    if (active !== null) void window.reader.ai.cancel(active)
    setPhase('idle')
    setConfirm(null)
    setError(null)
    setResult(null)
  }

  function closePanel(): void {
    if (activeRef.current !== null) {
      void window.reader.ai.cancel(activeRef.current)
      activeRef.current = null
    }
    onClose()
  }

  async function copyResult(): Promise<void> {
    if (result === null || !result.ok) return
    try {
      await navigator.clipboard.writeText(result.content)
      setCopyState('done')
      setTimeout(() => setCopyState('idle'), 1500)
    } catch {
      setError(t('ai.error.copy'))
    }
  }

  const configured = status?.configured === true
  const busy = phase === 'loading' || phase === 'preparing'
  const content = result !== null && result.ok ? result.content : ''

  return (
    <>
    <div
      className={
        embedded
          ? 'flex min-h-0 flex-1 flex-col'
          : 'fixed inset-0 z-[70] flex items-center justify-center bg-scrim/40 p-4'
      }
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closePanel()
      }}
    >
      <div
        data-testid="ai-panel"
        data-embedded={embedded ? 'true' : 'false'}
        role="dialog"
        aria-modal={embedded ? undefined : 'true'}
        aria-label={t('ai.title')}
        className={
          embedded
            ? 'flex min-h-0 flex-1 flex-col overflow-hidden text-ink-900'
            : 'flex max-h-[82vh] w-[580px] max-w-full flex-col overflow-hidden rounded-dialog border-2 border-ink-900 bg-surface text-ink-900 shadow-hard-lg'
        }
      >
        {embedded ? (
          chapterText !== undefined && chapterText.trim().length > 0 && configured ? (
            <div className="flex shrink-0 justify-end gap-1 px-1 pb-2">
              <button
                type="button"
                data-testid="ai-mindmap-open"
                onClick={() => setMindMapOpen(true)}
                className="h-7 shrink-0 rounded-full border-2 border-ink-900/25 px-2.5 text-caption text-ink-600 hover:border-ink-900 hover:text-ink-900"
              >
                {t('mindmap.title')}
              </button>
              {chapters !== undefined && chapters.length > 0 && loadChapterText !== undefined ? (
                <button
                  type="button"
                  data-testid="ai-batch-translate-open"
                  onClick={() => setBatchOpen(true)}
                  className="h-7 shrink-0 rounded-full border-2 border-ink-900/25 px-2.5 text-caption text-ink-600 hover:border-ink-900 hover:text-ink-900"
                >
                  {t('batch-translate.open')}
                </button>
              ) : null}
            </div>
          ) : null
        ) : (
        <header className="flex shrink-0 items-center gap-2 border-b-2 border-ink-900/15 px-4 py-3">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-cream text-ink-800">
            <SparkIcon size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-callout font-semibold">{t('ai.title')}</p>
            <p className="truncate text-caption text-ink-400" title={bookTitle}>
              {bookTitle}
              {initial.chapterTitle !== undefined ? ` · ${initial.chapterTitle}` : ''}
            </p>
          </div>
          {chapterText !== undefined && chapterText.trim().length > 0 && configured ? (
            <button
              type="button"
              data-testid="ai-mindmap-open"
              onClick={() => setMindMapOpen(true)}
              className="h-7 shrink-0 rounded-full border-2 border-ink-900/25 px-2.5 text-caption text-ink-600 hover:border-ink-900 hover:text-ink-900"
            >
              {t('mindmap.title')}
            </button>
          ) : null}
          {chapters !== undefined && chapters.length > 0 && loadChapterText !== undefined && configured ? (
            <button
              type="button"
              data-testid="ai-batch-translate-open"
              onClick={() => setBatchOpen(true)}
              className="h-7 shrink-0 rounded-full border-2 border-ink-900/25 px-2.5 text-caption text-ink-600 hover:border-ink-900 hover:text-ink-900"
            >
              {t('batch-translate.open')}
            </button>
          ) : null}
          <button
            type="button"
            autoFocus
            data-testid="ai-close"
            aria-label={t('ai.close')}
            onClick={closePanel}
            className="flex h-7 w-7 items-center justify-center rounded-full text-ink-500 hover:bg-cream hover:text-ink-900"
          >
            <XIcon size={14} />
          </button>
        </header>

        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {!configured ? (
            <div
              data-testid="ai-setup-hint"
              className="rounded-card border-2 border-ink-900 bg-c2/20 px-3 py-2.5 text-footnote leading-relaxed text-ink-900"
            >
              {status === null
                ? t('ai.status.loading')
                : !status.enabled
                  ? t('ai.setup.disabled')
                  : status.provider !== 'ollama' && !status.hasKey
                    ? t('ai.setup.no-key')
                    : t('ai.setup.incomplete')}
              <p className="mt-1 text-ink-500">{t('ai.setup.path')}</p>
            </div>
          ) : (
            <div className="mb-3 flex items-center gap-2 text-caption text-ink-400">
              <span className="h-1.5 w-1.5 rounded-full bg-c3" />
              {t('ai.status.ready', { host: status?.providerHost ?? '—', model: status?.model ?? '—' })}
            </div>
          )}

          {hasQuote ? (
            <div className="mb-3 rounded-card border-2 border-ink-900/15 bg-cream/60 px-3 py-2">
              <p className="mb-1 text-caption uppercase tracking-wider text-ink-400">
                {t('ai.selected-text')}
              </p>
              <p className="max-h-24 overflow-y-auto whitespace-pre-wrap text-footnote leading-5 text-ink-700">
                {quote}
              </p>
            </div>
          ) : null}

          <div role="tablist" aria-label={t('ai.mode')} className="mb-3 flex gap-1 rounded-full bg-cream p-0.5">
            {(['translate', 'summarize', 'ask'] as const).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={mode === item}
                data-testid={`ai-mode-${item}`}
                disabled={busy || (item !== 'ask' && !hasQuote)}
                onClick={() => resetForMode(item)}
                className={cn(
                  'h-7 flex-1 rounded-full text-footnote font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35',
                  mode === item ? 'bg-accent text-accent-contrast' : 'text-ink-500 hover:text-ink-900'
                )}
              >
                {MODE_LABEL[item]}
              </button>
            ))}
          </div>

          {mode === 'ask' ? (
            <textarea
              data-testid="ai-question"
              rows={3}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder={t('ai.question-placeholder')}
              disabled={busy}
              className="w-full resize-none rounded-card border-2 border-ink-900/15 bg-cream px-3 py-2 text-footnote leading-5 text-ink-900 outline-none placeholder:text-ink-400 focus:border-ink-900 disabled:opacity-50"
            />
          ) : null}

          <div className="mt-3 flex items-center justify-between gap-3">
            <p className="text-caption leading-relaxed text-ink-400">
              {hasQuote ? t('ai.scope-hint.selection') : t('ai.scope-hint.book')}
            </p>
            <button
              type="button"
              data-testid="ai-prepare"
              disabled={busy || !configured || (mode !== 'ask' && !hasQuote)}
              onClick={() => void prepare()}
              className="h-8 shrink-0 rounded-full border-2 border-ink-900 bg-accent px-3.5 text-footnote font-medium text-accent-contrast transition-opacity disabled:opacity-40"
            >
              {mode === 'translate'
                ? t('ai.action.translate')
                : mode === 'summarize'
                  ? t('ai.action.summarize')
                  : t('ai.action.ask')}
            </button>
          </div>

          {phase === 'preparing' ? (
            <p data-testid="ai-preparing" className="mt-3 text-footnote text-ink-500">
              {t('ai.preparing')}
            </p>
          ) : null}

          {phase === 'confirm' && confirm !== null ? (
            <div
              data-testid="ai-confirm"
              className="mt-3 rounded-card border-2 border-ink-900 bg-c2/20 p-3"
            >
              <p className="text-footnote font-medium text-ink-900">{t('ai.confirm.title')}</p>
              <p className="mt-1 text-footnote leading-relaxed text-ink-600">
                {t('ai.confirm.body', {
                  host: status?.providerHost ?? '—',
                  model: status?.model ?? '—',
                  count: confirm.text.length
                })}
              </p>
              <p className="mt-1 text-caption text-ink-500">{confirm.scopeLabel}</p>
              <div className="mt-2 flex justify-end gap-2">
                <button
                  type="button"
                  data-testid="ai-cancel"
                  onClick={() => {
                    setConfirm(null)
                    setPhase('idle')
                  }}
                  className="h-7 rounded-full px-3 text-footnote text-ink-500 hover:bg-cream"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  data-testid="ai-send"
                  onClick={() => void send()}
                  className="h-7 rounded-full bg-c2 px-3 text-footnote font-medium text-ink-900 hover:bg-c2/80"
                >
                  {t('ai.confirm.send')}
                </button>
              </div>
            </div>
          ) : null}

          {phase === 'loading' ? (
            <div data-testid="ai-loading" className="mt-3 flex items-center gap-2 text-footnote text-ink-500">
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-ink-900/30 border-t-ink-900" />
              {t('ai.loading')}
              <button
                type="button"
                data-testid="ai-stop"
                onClick={cancelRequest}
                className="ml-auto rounded-full px-2 py-0.5 text-caption text-ink-500 hover:bg-cream"
              >
                {t('common.cancel')}
              </button>
            </div>
          ) : null}

          {error !== null ? (
            <p data-testid="ai-error" className="mt-3 rounded-control bg-c1/10 px-3 py-2 text-footnote leading-relaxed text-c1">
              {error}
            </p>
          ) : null}

          {phase === 'done' && result !== null && result.ok ? (
            <div className="mt-3 rounded-card border-2 border-ink-900/15 bg-cream/60 p-3">
              <div className="mb-1.5 flex items-center justify-between">
                <p className="text-caption uppercase tracking-wider text-ink-400">
                  {t('ai.result')}
                </p>
                <button
                  type="button"
                  data-testid="ai-copy"
                  onClick={() => void copyResult()}
                  className="flex items-center gap-1 rounded-full px-2 py-0.5 text-caption text-ink-500 hover:bg-cream hover:text-ink-900"
                >
                  <CopyIcon size={11} />
                  {copyState === 'done' ? t('ai.copied') : t('ai.copy')}
                </button>
              </div>
              <p
                data-testid="ai-result"
                className="max-h-[28vh] overflow-y-auto whitespace-pre-wrap text-footnote leading-6 text-ink-800"
              >
                {content}
              </p>
            </div>
          ) : null}
        </div>

        <footer className="shrink-0 border-t-2 border-ink-900/15 px-4 py-2 text-caption leading-relaxed text-ink-400">
          {t('ai.footer')}
        </footer>
      </div>
    </div>
    {mindMapOpen && chapterText !== undefined ? (
      <MindMapDialog
        bookTitle={bookTitle}
        chapterTitle={initial.chapterTitle ?? ''}
        chapterText={chapterText}
        onClose={() => setMindMapOpen(false)}
      />
    ) : null}
    {batchOpen && chapters !== undefined && loadChapterText !== undefined ? (
      <BatchTranslateDialog
        bookId={bookId ?? ''}
        bookTitle={bookTitle}
        chapters={chapters}
        initialIndex={initialChapterIndex}
        budgetChars={translationBudgetChars}
        model={status?.model ?? ''}
        loadChapterText={loadChapterText}
        onClose={() => setBatchOpen(false)}
      />
    ) : null}
    </>
  )
}
