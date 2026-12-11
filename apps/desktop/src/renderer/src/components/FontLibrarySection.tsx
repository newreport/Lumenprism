/**
 * B14-T88：设置页里的自定义字体库。导入后复制进数据目录，删除只删副本。
 */

import { useEffect, useState } from 'react'
import type { CustomFontInfo } from '../../../shared/ipc'
import { t } from '@/lib/i18n'

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function FontLibrarySection(): JSX.Element {
  const [fonts, setFonts] = useState<CustomFontInfo[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let alive = true
    void window.reader.fonts
      .list()
      .then((list) => {
        if (alive) setFonts(list)
      })
      .catch((reason: unknown) => {
        if (alive) setError(reason instanceof Error ? reason.message : String(reason))
      })
      .finally(() => {
        if (alive) setLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [])

  async function run(action: () => Promise<CustomFontInfo[]>): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      setFonts(await action())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div data-testid="font-library-section">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-callout font-semibold tracking-tight text-ink-900">
            {t('settings.fonts.title')}
          </p>
          <p className="mt-1 text-caption leading-relaxed text-ink-500">
            {t('settings.fonts.desc')}
          </p>
        </div>
        <button
          type="button"
          data-testid="font-import"
          disabled={busy}
          onClick={() => void run(() => window.reader.fonts.import())}
          className="h-8 shrink-0 rounded-full bg-ink-900 px-3 text-caption font-medium text-accent-contrast disabled:opacity-50"
        >
          {busy ? t('settings.fonts.importing') : t('settings.fonts.import')}
        </button>
      </div>

      {error !== null ? (
        <p className="mt-2 rounded-control bg-rose-50 px-3 py-2 text-caption text-rose-700">{error}</p>
      ) : null}

      {loaded && fonts.length === 0 ? (
        <p className="mt-3 rounded-control border border-dashed border-ink-200 px-3 py-4 text-center text-caption text-ink-400">
          {t('settings.fonts.empty')}
        </p>
      ) : null}

      {fonts.length > 0 ? (
        <ul className="mt-3 divide-y divide-ink-100 rounded-control border border-ink-100">
          {fonts.map((font) => (
            <li key={font.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-footnote font-medium text-ink-800" style={{ fontFamily: `"LPFont-${font.id}", inherit` }}>
                  {font.name}
                </p>
                <p className="text-caption text-ink-400">
                  {font.format.toUpperCase()} · {formatSize(font.size)}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(() => window.reader.fonts.remove(font.id))}
                className="shrink-0 rounded-full border border-ink-200 px-2.5 py-1 text-caption text-ink-500 hover:border-rose-300 hover:text-rose-600 disabled:opacity-50"
              >
                {t('settings.fonts.remove')}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
