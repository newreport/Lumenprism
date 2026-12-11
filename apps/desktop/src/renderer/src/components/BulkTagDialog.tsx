import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAppStore } from '@/store/appStore'
import { buildTagPaths } from '@/lib/tagTree'
import { t } from '@/lib/i18n'
import { XIcon } from './icons'

/**
 * B9：批量打标签。
 *
 * 只做「加 / 减一个标签」两件事：批量场景下最常发生的是给一批书补同一个分类，
 * 或者把误加的分类撤掉。要一次加多个标签，重复打开对话框比堆一个多选树更稳。
 */
export function BulkTagDialog({
  bookIds,
  onClose
}: {
  bookIds: readonly string[]
  onClose(): void
}): JSX.Element {
  const tags = useAppStore((state) => state.tags)
  const setTagOnBooks = useAppStore((state) => state.setTagOnBooks)
  const pushToast = useAppStore((state) => state.pushToast)
  const [tagId, setTagId] = useState('')
  const [mode, setMode] = useState<'add' | 'remove'>('add')
  const [busy, setBusy] = useState(false)
  const paths = useMemo(() => buildTagPaths(tags), [tags])

  const apply = async (): Promise<void> => {
    if (tagId === '' || busy) return
    setBusy(true)
    try {
      const ids = [...bookIds]
      const adding = mode === 'add'
      const name = tags.find((tag) => tag.id === tagId)?.name ?? ''
      await setTagOnBooks(ids, tagId, adding)
      onClose()
      pushToast(
        t(adding ? 'bulk-tag.added' : 'bulk-tag.removed', { count: ids.length, name }),
        'success',
        [
          {
            label: t('bulk-tag.undo'),
            onSelect: () => void setTagOnBooks(ids, tagId, !adding)
          }
        ]
      )
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[140] flex items-center justify-center bg-scrim/25 px-6 "
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={t('bulk-tag.title')}
        data-testid="bulk-tag-dialog"
        className="w-[min(420px,92vw)] rounded-card border-2 border-ink-900 bg-surface p-5 shadow-l3"
      >
        <header className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-title-3 font-semibold text-ink-900">{t('bulk-tag.title')}</h2>
            <p className="text-caption text-ink-400">
              {t('bulk-tag.count', { count: bookIds.length })}
            </p>
          </div>
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full text-ink-400 hover:bg-ink-900/[0.06] hover:text-ink-900"
          >
            <XIcon size={14} />
          </button>
        </header>

        {tags.length === 0 ? (
          <p className="mt-4 rounded-control bg-cream px-3 py-4 text-center text-footnote text-ink-400">
            {t('bulk-tag.no-tags')}
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            <div className="flex rounded-control bg-cream p-[2px]">
              {(['add', 'remove'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  data-testid={`bulk-tag-mode-${value}`}
                  aria-pressed={mode === value}
                  onClick={() => setMode(value)}
                  className={
                    mode === value
                      ? 'flex-1 rounded-control border-2 border-ink-900 bg-surface py-1.5 text-footnote font-medium text-accent shadow-hard-sm'
                      : 'flex-1 rounded-control py-1.5 text-footnote text-ink-500'
                  }
                >
                  {value === 'add' ? t('bulk-tag.add') : t('bulk-tag.remove')}
                </button>
              ))}
            </div>
            <select
              value={tagId}
              data-testid="bulk-tag-select"
              onChange={(event) => setTagId(event.target.value)}
              aria-label={t('bulk-tag.choose')}
              className="h-9 w-full rounded-control border-2 border-ink-900 bg-surface px-2 text-footnote outline-none focus:border-accent"
            >
              <option value="">{t('bulk-tag.choose')}</option>
              {tags.map((tag) => (
                <option key={tag.id} value={tag.id}>
                  {paths.get(tag.id) ?? tag.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              data-testid="bulk-tag-apply"
              disabled={tagId === '' || busy}
              onClick={() => void apply()}
              className="h-9 w-full rounded-control border-2 border-ink-900 bg-accent text-footnote font-medium text-accent-contrast shadow-hard-sm disabled:opacity-40"
            >
              {t('bulk-tag.apply')}
            </button>
          </div>
        )}
      </section>
    </div>,
    document.body
  )
}
