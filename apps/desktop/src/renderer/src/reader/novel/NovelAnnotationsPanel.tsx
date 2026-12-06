import { useMemo, useState } from 'react'
import type { Annotation } from '@reader/core'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Button, IconButton, SearchField } from '@/ui'
import type { NovelTokens } from './novelTheme'

/** 标注颜色 → 列表里的小色点（六色令牌，不写死十六进制）。 */
const ANNOTATION_DOT_CLASS: Record<string, string> = {
  yellow: 'bg-c2',
  green: 'bg-c3',
  blue: 'bg-c4',
  pink: 'bg-c1',
  purple: 'bg-c5'
}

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
  onUpdateNote,
  embedded = false
}: {
  annotations: readonly Annotation[]
  tokens: NovelTokens
  onClose(): void
  onJump(annotation: Annotation): void
  onDelete(id: string): void
  onUpdateNote(id: string, note: string): void
  /** 嵌入 ReaderPanelHost 时去掉侧栏壳、标题栏与关闭按钮。 */
  embedded?: boolean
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
      <div
      data-testid="novel-annotations-panel"
      data-embedded={embedded ? 'true' : 'false'}
      className={
        embedded
          ? 'flex min-h-0 flex-1 flex-col'
          : 'absolute bottom-0 right-0 top-16 z-30 flex w-[330px] max-w-[88vw] flex-col border-l-2 border-ink-900 bg-surface text-ink-900 shadow-hard'
      }
    >
      {!embedded ? (
      <header className="flex h-14 shrink-0 items-center justify-between border-b-2 border-ink-900 px-3">
        <div className="flex items-baseline gap-2">
          <strong className="text-callout font-bold">{t('annotations.panel-title')}</strong>
          <span className="text-caption tabular-nums text-ink-500">
            {visible.length === annotations.length ? annotations.length : `${visible.length}/${annotations.length}`}
          </span>
        </div>
        <IconButton icon="close" label={t('common.close')} size="sm" onClick={onClose} />
      </header>
      ) : (
        <p className="shrink-0 px-1 pb-1 text-caption tabular-nums text-ink-500">
          {visible.length === annotations.length ? annotations.length : `${visible.length}/${annotations.length}`}
        </p>
      )}

      <div className="shrink-0 px-3 pt-2.5">
        <SearchField
          value={chapterQuery}
          onChange={setChapterQuery}
          label={t('annotations.chapter-filter-placeholder')}
          clearLabel={t('common.clear')}
          placeholder={t('annotations.chapter-filter-placeholder')}
          data-testid="novel-annotations-chapter-filter"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {visible.length === 0 ? (
          <p className="px-1 py-8 text-center text-callout leading-6 text-ink-500">
            {annotations.length === 0 ? t('annotations.empty') : t('annotations.no-matches')}
          </p>
        ) : (
          groups.map(([chapterIndex, list]) => (
            <section key={chapterIndex} className="mb-4">
              <h3 className="mb-1.5 truncate text-caption font-bold uppercase tracking-[0.06em] text-ink-500">
                {list[0]?.chapterTitle || t('annotations.untitled-chapter')}
              </h3>
              <div className="space-y-1.5">
                {list.map((annotation) => (
                  <article
                    key={annotation.id}
                    data-testid="novel-annotation-item"
                    data-annotation-id={annotation.id}
                    data-color={annotation.color}
                    className="rounded-sub border-2 border-dash bg-cream p-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => onJump(annotation)}
                      className="block w-full text-left"
                    >
                      <p className="line-clamp-3 text-callout leading-5 text-ink-900">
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
                          className="w-full resize-none rounded-sub border-2 border-ink-900 bg-surface p-2 text-callout text-ink-900 outline-none"
                        />
                        <div className="mt-1.5 flex justify-end gap-1.5">
                          <Button variant="secondary" size="sm" onClick={() => setEditing(null)}>
                            {t('common.cancel')}
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => {
                              onUpdateNote(annotation.id, draft)
                              setEditing(null)
                            }}
                          >
                            {t('common.save')}
                          </Button>
                        </div>
                      </div>
                    ) : annotation.note.length > 0 ? (
                      <p className="mt-1.5 whitespace-pre-wrap text-footnote leading-5 text-ink-500">
                        {annotation.note}
                      </p>
                    ) : null}
                    <footer className="mt-1.5 flex items-center justify-between text-ink-500">
                      <span className="inline-flex items-center gap-1 text-caption">
                        <i
                          aria-hidden
                          className={cn(
                            'inline-block h-2.5 w-2.5 rounded-pill border border-ink-900',
                            ANNOTATION_DOT_CLASS[annotation.color] ?? 'bg-c2'
                          )}
                        />
                        {t(`annotations.kind.${annotation.kind}`)}
                      </span>
                      <span className="flex items-center gap-0.5">
                        <IconButton
                          icon="chevron-right"
                          label={t('annotations.jump')}
                          size="sm"
                          variant="quiet"
                          onClick={() => onJump(annotation)}
                        />
                        <IconButton
                          icon="edit"
                          label={t('annotations.edit-note')}
                          size="sm"
                          variant="quiet"
                          onClick={() => startEdit(annotation)}
                        />
                        <IconButton
                          icon="close"
                          label={t('annotations.delete')}
                          size="sm"
                          variant="danger"
                          data-testid="novel-annotation-delete"
                          onClick={() => setPendingDelete(annotation)}
                        />
                      </span>
                    </footer>
                  </article>
                ))}
              </div>
            </section>
          ))
        )}
      </div>
      </div>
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
