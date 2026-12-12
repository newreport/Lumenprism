/**
 * B14-T88：设置页里的自定义字体库。导入后复制进数据目录，删除只删副本。
 */

import { useEffect, useState } from 'react'
import type { CustomFontInfo } from '../../../shared/ipc'
import { t } from '@/lib/i18n'
import { useWhenVisible } from '@/lib/useWhenVisible'
import { Button } from '@/ui'

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function FontLibrarySection(): JSX.Element {
  const [fonts, setFonts] = useState<CustomFontInfo[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  // 字体列表 IPC 延迟到叶子首次滚进视口；外壳与按钮始终在场。
  const { ref: sectionRef, visible } = useWhenVisible<HTMLDivElement>()

  useEffect(() => {
    if (!visible) return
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
  }, [visible])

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
    <div ref={sectionRef} data-testid="font-library-section">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 flex-1 text-callout leading-relaxed text-ink-500">{t('settings.fonts.desc')}</p>
        <Button
          variant="secondary"
          size="sm"
          data-testid="font-import"
          disabled={busy}
          onClick={() => void run(() => window.reader.fonts.import())}
        >
          {busy ? t('settings.fonts.importing') : t('settings.fonts.import')}
        </Button>
      </div>

      {error !== null ? (
        <p className="mt-2 rounded-control bg-rose-50 px-3 py-2 text-footnote text-rose-700">{error}</p>
      ) : null}

      {loaded && fonts.length === 0 ? (
        <p className="mt-3 rounded-control border-2 border-dashed border-dash px-3 py-4 text-center text-footnote text-ink-500">
          {t('settings.fonts.empty')}
        </p>
      ) : null}

      {fonts.length > 0 ? (
        <ul className="mt-3 divide-y divide-ink-100 rounded-control border-2 border-ink-900">
          {fonts.map((font) => (
            <li key={font.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-footnote font-medium text-ink-900" style={{ fontFamily: `"LPFont-${font.id}", inherit` }}>
                  {font.name}
                </p>
                <p className="text-footnote text-ink-500">
                  {font.format} · {formatSize(font.size)}
                </p>
              </div>
              <Button
                variant="quiet"
                size="sm"
                disabled={busy}
                onClick={() => void run(() => window.reader.fonts.remove(font.id))}
              >
                {t('settings.fonts.remove')}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
