/**
 * B13-T82：Anki / Yomitan 导出对话框。
 *
 * 只做「预览 → 复制 / 下载」，不调用任何网络接口、不直接写 Anki 集合。
 * 字段映射放在这里而不是主进程：这是纯展示决定，失败也不会留下副作用。
 */

import { useMemo, useState } from 'react'
import {
  ANKI_FIELD_LABELS,
  DEFAULT_ANKI_MAPPING,
  buildAnkiExport,
  previewAnkiExport,
  validateAnkiMapping,
  type AnkiCardSource,
  type AnkiExportFormat,
  type AnkiFieldKey,
  type AnkiFieldMapping
} from '@reader/core'
import { t } from '@/lib/i18n'

export interface AnkiExportDialogProps {
  cards: AnkiCardSource[]
  onClose(): void
}

function downloadText(name: string, text: string, type: string): void {
  const blob = new Blob([text], { type })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function AnkiExportDialog({ cards, onClose }: AnkiExportDialogProps): JSX.Element {
  const [mapping, setMapping] = useState<AnkiFieldMapping[]>(() =>
    DEFAULT_ANKI_MAPPING.map((item) => ({ ...item }))
  )
  const [format, setFormat] = useState<AnkiExportFormat>('anki-tsv')
  const [message, setMessage] = useState<string | null>(null)

  const problem = validateAnkiMapping(mapping)
  const preview = useMemo(() => {
    if (problem !== null) return []
    try {
      return previewAnkiExport(cards, { mapping, format }, 4)
    } catch {
      return []
    }
  }, [cards, format, mapping, problem])

  const updateRow = (index: number, patch: Partial<AnkiFieldMapping>): void => {
    setMapping((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  }

  async function copy(): Promise<void> {
    if (problem !== null) return
    try {
      const text = buildAnkiExport(cards, { mapping, format })
      await navigator.clipboard.writeText(text)
      setMessage(t('anki.copied'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }

  function download(): void {
    if (problem !== null) return
    try {
      const text = buildAnkiExport(cards, { mapping, format })
      downloadText(
        format === 'yomitan-json' ? 'lumenprism-yomitan.json' : 'lumenprism-anki.tsv',
        text,
        format === 'yomitan-json' ? 'application/json' : 'text/tab-separated-values'
      )
      setMessage(t('anki.downloaded'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-scrim/45 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('anki.title')}
        data-testid="anki-export-dialog"
        className="flex max-h-[86vh] w-[680px] max-w-full flex-col overflow-hidden rounded-dialog border-2 border-ink-900 bg-surface text-ink-900 shadow-hard-lg"
      >
        <header className="flex shrink-0 items-center justify-between border-b-2 border-ink-900/15 px-4 py-3">
          <div>
            <p className="text-callout font-semibold">{t('anki.title')}</p>
            <p className="mt-0.5 text-caption text-ink-400">
              {t('anki.subtitle', { count: cards.length })}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full px-2 py-1 text-footnote text-ink-500 hover:bg-cream hover:text-ink-900"
          >
            {t('common.close')}
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-footnote text-ink-500">
              {t('anki.format')}
              <select
                data-testid="anki-format"
                value={format}
                onChange={(event) => setFormat(event.target.value as AnkiExportFormat)}
                className="mt-1 block h-8 rounded-control border-2 border-ink-900/15 bg-cream px-2 text-footnote text-ink-900 outline-none"
              >
                <option value="anki-tsv">{t('anki.format.tsv')}</option>
                <option value="yomitan-json">{t('anki.format.yomitan')}</option>
              </select>
            </label>
            <p className="pb-1 text-caption leading-relaxed text-ink-400">{t('anki.no-upload')}</p>
          </div>

          <div className="mt-3 space-y-1.5">
            {mapping.map((item, index) => (
              <div key={index} className="flex items-center gap-2">
                <input
                  value={item.field}
                  aria-label={t('anki.field-name')}
                  onChange={(event) => updateRow(index, { field: event.target.value })}
                  className="h-8 w-40 rounded-control border-2 border-ink-900/15 bg-cream px-2 text-footnote text-ink-900 outline-none"
                />
                <select
                  value={item.key}
                  aria-label={t('anki.field-key')}
                  onChange={(event) => updateRow(index, { key: event.target.value as AnkiFieldKey })}
                  className="h-8 min-w-0 flex-1 rounded-control border-2 border-ink-900/15 bg-cream px-2 text-footnote text-ink-900 outline-none"
                >
                  {ANKI_FIELD_LABELS.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={mapping.length <= 1}
                  onClick={() => setMapping((prev) => prev.filter((_, i) => i !== index))}
                  className="h-8 rounded-control px-2 text-footnote text-ink-500 hover:bg-cream hover:text-ink-900 disabled:opacity-30"
                >
                  {t('common.delete')}
                </button>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              setMapping((prev) => [...prev, { field: `Field${prev.length + 1}`, key: 'dictionary' }])
            }
            className="mt-2 rounded-full border-2 border-ink-900/25 px-2.5 py-1 text-footnote text-ink-600 hover:border-ink-900"
          >
            {t('anki.add-field')}
          </button>

          {problem !== null ? (
            <p className="mt-3 rounded-control bg-c1/10 px-3 py-2 text-footnote text-c1">
              {problem}
            </p>
          ) : (
            <div className="mt-3">
              <p className="mb-1 text-caption uppercase tracking-[0.12em] text-ink-400">
                {t('anki.preview')}
              </p>
              <pre
                data-testid="anki-preview"
                className="max-h-44 overflow-auto whitespace-pre rounded-card border-2 border-ink-900/15 bg-cream/70 p-3 text-caption leading-5 text-ink-700"
              >
                {preview.join('\n')}
              </pre>
            </div>
          )}

          {message !== null ? (
            <p className="mt-2 text-footnote text-ink-700">{message}</p>
          ) : null}
        </div>

        <footer className="flex shrink-0 justify-end gap-2 border-t-2 border-ink-900/15 px-4 py-3">
          <button
            type="button"
            data-testid="anki-copy"
            disabled={problem !== null}
            onClick={() => void copy()}
            className="h-8 rounded-full border-2 border-ink-900/25 px-3 text-footnote text-ink-700 hover:border-ink-900 disabled:opacity-40"
          >
            {t('anki.copy')}
          </button>
          <button
            type="button"
            data-testid="anki-download"
            disabled={problem !== null}
            onClick={download}
            className="h-8 rounded-full border-2 border-ink-900 bg-accent px-3 text-footnote font-medium text-accent-contrast disabled:opacity-40"
          >
            {t('anki.download')}
          </button>
        </footer>
      </div>
    </div>
  )
}
