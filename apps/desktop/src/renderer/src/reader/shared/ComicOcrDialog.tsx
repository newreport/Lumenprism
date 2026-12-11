/**
 * B13-T86：漫画单页 OCR + 气泡翻译。
 *
 * 只处理当前页：打开时取一次页面字节，点「识别本页」才跑 OCR；译文按行由 AI
 * 单独请求，不批量预取、不缓存回书库。OCR 不可用 / 未启用时给出可操作的原因。
 */

import { useRef, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import type { ComicOcrLine, ComicOcrResult } from '../../../../shared/ipc'
import { comicPageUrl } from '../../../../shared/ipc'
import { t } from '@/lib/i18n'

export interface ComicOcrDialogProps {
  bookId: string
  fileRevision: string
  pageIndex: number
  pageLabel: string
  onClose(): void
}

export function ComicOcrDialog(props: ComicOcrDialogProps): JSX.Element {
  const comicOcrLanguage = useAppStore((state) => state.comicOcrLanguage)
  const aiEnabled = useAppStore((state) => state.aiEnabled)
  const [mediaError, setMediaError] = useState<string | null>(null)
  const [result, setResult] = useState<ComicOcrResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [translations, setTranslations] = useState<Record<number, string>>({})
  const [translating, setTranslating] = useState(false)
  const [translateError, setTranslateError] = useState<string | null>(null)
  const bytesRef = useRef<ArrayBuffer | null>(null)
  /** 预览直接走只读协议；只有点「识别本页」时才 fetch 字节。 */
  const pageUrl = comicPageUrl(props.bookId, props.pageIndex, props.fileRevision)

  const aspect = result !== null && result.width > 0 && result.height > 0 ? result.width / result.height : 0
  const lineCount = result?.lines.length ?? 0

  async function recognize(): Promise<void> {
    setBusy(true)
    setResult(null)
    setTranslations({})
    setTranslateError(null)
    setMediaError(null)
    try {
      let bytes = bytesRef.current
      if (bytes === null) {
        try {
          const response = await fetch(pageUrl)
          if (!response.ok) {
            throw new Error(`${t('image.load-failed')}（HTTP ${response.status}）`)
          }
          bytes = await response.arrayBuffer()
        } catch {
          // 协议不可用时退回 pages:get；这条 IPC 通道保留就是为兜底。
          const payload = await window.reader.pages.getPage(props.bookId, props.pageIndex)
          bytes = payload.data.slice().buffer
        }
        bytesRef.current = bytes
      }
      const next = await window.reader.comic.ocr(bytes, comicOcrLanguage)
      setResult(next)
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason)
      setMediaError(message)
      setResult({
        ok: false,
        engine: 'none',
        width: 0,
        height: 0,
        lines: [],
        error: message
      })
    } finally {
      setBusy(false)
    }
  }

  async function translateAll(): Promise<void> {
    if (result === null || result.lines.length === 0) return
    setTranslating(true)
    setTranslateError(null)
    const next: Record<number, string> = {}
    try {
      for (let index = 0; index < result.lines.length; index += 1) {
        const line = result.lines[index]!
        if (line.text.trim().length === 0) continue
        const answer = await window.reader.ai.complete({
          requestId: `comic-ocr-${Date.now()}-${index}`,
          task: 'translate',
          text: line.text,
          scopeLabel: t('comic-ocr.translate-scope', { page: props.pageLabel })
        })
        if (answer.ok) {
          next[index] = answer.content.trim()
          setTranslations({ ...next })
        } else if (answer.cancelled !== true) {
          throw new Error(answer.error)
        }
      }
    } catch (reason) {
      setTranslateError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setTranslating(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center bg-scrim/60 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('comic-ocr.title')}
        data-testid="comic-ocr-dialog"
        className="flex max-h-[92vh] w-[980px] max-w-full flex-col overflow-hidden rounded-dialog border-2 border-ink-900 bg-surface text-ink-900 shadow-hard-lg"
      >
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b-2 border-ink-900/15 px-4 py-3">
          <div>
            <p className="text-callout font-semibold">{t('comic-ocr.title')}</p>
            <p className="mt-0.5 text-caption text-ink-400">
              {props.pageLabel} ·{' '}
              {t(
                comicOcrLanguage === 'zh-Hans'
                  ? 'comic-ocr.lang.zh-hans'
                  : comicOcrLanguage === 'zh-Hant'
                    ? 'comic-ocr.lang.zh-hant'
                    : `comic-ocr.lang.${comicOcrLanguage}`
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="comic-ocr-run"
              disabled={busy}
              onClick={() => void recognize()}
              className="h-8 rounded-full border-2 border-ink-900 bg-accent px-3 text-footnote font-medium text-accent-contrast disabled:opacity-50"
            >
              {busy ? t('comic-ocr.recognizing') : t('comic-ocr.recognize')}
            </button>
            <button
              type="button"
              data-testid="comic-ocr-translate"
              disabled={lineCount === 0 || translating || !aiEnabled}
              onClick={() => void translateAll()}
              className="h-8 rounded-full border-2 border-ink-900/30 px-3 text-footnote text-ink-700 disabled:opacity-40"
            >
              {translating ? t('comic-ocr.translating') : t('comic-ocr.translate')}
            </button>
            <button
              type="button"
              onClick={props.onClose}
              className="rounded-full px-2 py-1 text-footnote text-ink-500 hover:bg-cream hover:text-ink-900"
            >
              {t('common.close')}
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-auto p-4">
          {mediaError !== null ? (
            <p className="rounded-control bg-c1/10 px-3 py-2 text-footnote text-c1">{mediaError}</p>
          ) : null}
          <div
            className="relative mx-auto w-fit max-w-full"
            style={aspect > 0 ? { aspectRatio: String(aspect) } : undefined}
          >
            <img src={pageUrl} alt={props.pageLabel} className="max-h-[62vh] w-auto max-w-full rounded-control" />
            {result?.ok
              ? result.lines.map((line, index) => (
                  <OcrBox
                    key={`${index}-${line.text.slice(0, 8)}`}
                    line={line}
                    width={result.width}
                    height={result.height}
                    translation={translations[index]}
                  />
                ))
              : null}
          </div>

          {result !== null && !result.ok ? (
            <p className="mt-3 rounded-control bg-c2/20 px-3 py-2 text-footnote leading-relaxed text-ink-900">
              {result.error ?? t('comic-ocr.unavailable')}
            </p>
          ) : null}
          {translateError !== null ? (
            <p className="mt-3 rounded-control bg-c1/10 px-3 py-2 text-footnote text-c1">
              {translateError}
            </p>
          ) : null}
          {result?.ok && result.lines.length === 0 ? (
            <p className="mt-3 text-footnote text-ink-500">{t('comic-ocr.empty')}</p>
          ) : null}
        </div>

        {result?.ok && result.lines.length > 0 ? (
          <footer className="max-h-40 shrink-0 overflow-y-auto border-t-2 border-ink-900/15 px-4 py-2">
            <p className="text-caption text-ink-400">
              {t('comic-ocr.count', { count: result.lines.length })}
            </p>
            <ul className="mt-1 space-y-1">
              {result.lines.map((line, index) => (
                <li key={index} className="text-footnote leading-relaxed text-ink-700">
                  {line.text}
                  {translations[index] ? (
                    <span className="ml-2 text-ink-700">{translations[index]}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </footer>
        ) : null}
      </div>
    </div>
  )
}

/** 百分比定位的自适应覆盖块：不改变图片自身的缩放。 */
function OcrBox(props: {
  line: ComicOcrLine
  width: number
  height: number
  translation: string | undefined
}): JSX.Element {
  const left = props.width > 0 ? (props.line.x / props.width) * 100 : 0
  const top = props.height > 0 ? (props.line.y / props.height) * 100 : 0
  const width = props.width > 0 ? (props.line.width / props.width) * 100 : 0
  const height = props.height > 0 ? (props.line.height / props.height) * 100 : 0
  return (
    <span
      className="pointer-events-none absolute rounded-control border-2 border-ink-900 bg-c2/20"
      style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
    >
      {props.translation !== undefined ? (
        <span className="absolute left-0 top-full mt-0.5 max-w-[220px] rounded-control border-2 border-ink-900 bg-ink-900/90 px-1.5 py-0.5 text-caption leading-snug text-paper-100">
          {props.translation}
        </span>
      ) : null}
    </span>
  )
}
