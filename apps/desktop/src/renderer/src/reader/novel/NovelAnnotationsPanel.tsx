import { useMemo, useState } from 'react'
import type { Annotation } from '@reader/core'
import { t } from '@/lib/i18n'
import { ChevronRightIcon, EditIcon, TrashIcon, XIcon } from '@/components/icons'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import type { NovelTokens } from './novelTheme'

/**
 * 小说标注侧栏。
 *
 * 只做展示与操作，不直接发 IPC：跳转/保存/删除都由 NovelReader 持有，
 * 这样侧栏不会因为一次重渲染丢掉正在编辑的草稿。
 */
export function NovelAnnotationsPanel({
  annotations,
  tokens,
  onClose,
  onJump,
  onDelete,
  onUpdateNote
}: {
  annotations: readonly Annotation[]
  tokens: NovelTokens
  onClose(): void
  onJump(annotation: Annotation): void
  onDelete(id: string): void
  onUpdateNote(id: string, note: string): void
}): JSX.Element {
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [pendingDelete, setPendingDelete] = useState<Annotation | null>(null)
  const [chapterQuery, setChapterQuery] = useState('')
  const visible = useMemo(() => {
    const needle = chapterQuery.trim().toLowerCase()
    if (needle.length === 0) return annotations
    return annotations.filter((item) => item.chapterTitle.toLowerCase().includes(needle))
  }, [annotations, chapterQuery])
  const groups = useMemo(() => {
    const map = new Map<number, Annotation[]>()
    for (const item of visible) {
      const key = item.chapterIndex ?? Number.MAX_SAFE_INTEGER
      const list = map.get(key) ?? []
      list.push(item)
      map.set(key, list)
    }
    return [...map.entries()].sort((left, right) => left[0] - right[0])
  }, [visible])

  const startEdit = (annotation: Annotation): void => {
    setEditing(annotation.id)
    setDraft(annotation.note)
  }

  return (
    <>
      <aside
      data-testid="novel-annotations-panel"
      className="absolute bottom-0 right-0 top-16 z-30 flex w-[330px] max-w-[88vw] flex-col border-l shadow-xl backdrop-blur-xl"
      style={{ background: tokens.panel, borderColor: tokens.line, color: tokens.text }}
    >
      <header className="flex h-11 shrink-0 items-center justify-between border-b px-3" style={{ borderColor: tokens.line }}>
        <div className="flex items-baseline gap-2">
          <strong className="text-[13px]">{t('annotations.panel-title')}</strong>
          <span className="text-[10.5px] tabular-nums" style={{ color: tokens.sub }}>
            {visible.length === annotations.length ? annotations.length : `${visible.length}/${annotations.length}`}
          </span>
        </div>
        <button
          type="button"
          aria-label={t('common.close')}
          onClick={onClose}
          className="flex h-7 w-7 items-center justify-center rounded-full"
          style={{ background: tokens.control, color: tokens.text }}
        >
          <XIcon size={13} />
        </button>
      </header>

      <div className="shrink-0 px-3 pt-2.5">
        <input
          value={chapterQuery}
          onChange={(event) => setChapterQuery(event.target.value)}
          placeholder={t('annotations.chapter-filter-placeholder')}
          data-testid="novel-annotations-chapter-filter"
          className="h-7 w-full rounded-full border px-2.5 text-[11px] outline-none"
          style={{ background: tokens.control, borderColor: tokens.line, color: tokens.text }}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {visible.length === 0 ? (
          <p className="px-1 py-8 text-center text-[12px] leading-6" style={{ color: tokens.sub }}>
            {annotations.length === 0 ? t('annotations.empty') : t('annotations.no-matches')}
          </p>
        ) : (
          groups.map(([chapterIndex, list]) => (
            <section key={chapterIndex} className="mb-4">
              <h3 className="mb-1.5 truncate text-[10.5px] font-medium uppercase tracking-wide" style={{ color: tokens.sub }}>
                {list[0]?.chapterTitle || t('annotations.untitled-chapter')}
              </h3>
              <div className="space-y-1.5">
                {list.map((annotation) => (
                  <article
                    key={annotation.id}
                    data-testid="novel-annotation-item"
                    data-annotation-id={annotation.id}
                    data-color={annotation.color}
                    className="rounded-lg border p-2.5"
                    style={{ borderColor: tokens.line, background: tokens.control }}
                  >
                    <button
                      type="button"
                      onClick={() => onJump(annotation)}
                      className="block w-full text-left"
                    >
                      <p className="line-clamp-3 text-[12px] leading-5" style={{ color: tokens.text }}>
                        {annotation.quote.length > 0 ? annotation.quote : t('annotations.no-quote')}
                      </p>
                    </button>
                    {editing === annotation.id ? (
                      <div className="mt-2">
                        <textarea
                          value={draft}
                          onChange={(event) => setDraft(event.target.value)}
                          rows={3}
                          autoFocus
                          className="w-full resize-none rounded-md border p-2 text-[12px] outline-none"
                          style={{ background: tokens.bg, borderColor: tokens.line, color: tokens.text }}
                        />
                        <div className="mt-1.5 flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditing(null)}
                            className="rounded-full px-2.5 py-1 text-[10.5px]"
                            style={{ background: tokens.controlHover, color: tokens.sub }}
                          >
                            {t('common.cancel')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateNote(annotation.id, draft)
                              setEditing(null)
                            }}
                            className="rounded-full px-2.5 py-1 text-[10.5px] font-medium"
                            style={{ background: tokens.text, color: tokens.bg }}
                          >
                            {t('common.save')}
                          </button>
                        </div>
                      </div>
                    ) : annotation.note.length > 0 ? (
                      <p className="mt-1.5 whitespace-pre-wrap text-[11.5px] leading-5" style={{ color: tokens.sub }}>
                        {annotation.note}
                      </p>
                    ) : null}
                    <footer className="mt-1.5 flex items-center justify-between" style={{ color: tokens.sub }}>
                      <span className="inline-flex items-center gap-1 text-[9.5px]">
                        <i className="inline-block h-2 w-2 rounded-full" style={{ background: annotation.color }} />
                        {t(`annotations.kind.${annotation.kind}`)}
                      </span>
                      <span className="flex items-center gap-0.5">
                        <button
                          type="button"
                          aria-label={t('annotations.jump')}
                          onClick={() => onJump(annotation)}
                          className="flex h-6 w-6 items-center justify-center rounded-full"
                        >
                          <ChevronRightIcon size={12} />
                        </button>
                        <button
                          type="button"
                          aria-label={t('annotations.edit-note')}
                          onClick={() => startEdit(annotation)}
                          className="flex h-6 w-6 items-center justify-center rounded-full"
                        >
                          <EditIcon size={12} />
                        </button>
                        <button
                          type="button"
                          aria-label={t('annotations.delete')}
                          data-testid="novel-annotation-delete"
                          onClick={() => setPendingDelete(annotation)}
                          className="flex h-6 w-6 items-center justify-center rounded-full"
                        >
                          <TrashIcon size={12} />
                        </button>
                      </span>
                    </footer>
                  </article>
                ))}
              </div>
            </section>
          ))
        )}
      </div>
    </aside>
      {pendingDelete !== null ? (
        <ConfirmDialog
          title={t('annotations.confirm-delete')}
          message={t('annotations.confirm-delete-message')}
          confirmLabel={t('annotations.delete')}
          danger
          testId="annotation-delete-confirm"
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            onDelete(pendingDelete.id)
            setPendingDelete(null)
          }}
        />
      ) : null}
    </>
  )
}
