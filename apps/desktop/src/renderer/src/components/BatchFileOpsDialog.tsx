import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BookItem } from '@reader/core'
import { compareNames } from '@reader/core'
import type { BatchFileOpFailure } from '../../../shared/ipc'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { formatBytes } from '@/lib/format'
import { MoveIcon, TrashIcon } from './icons'
import { t } from '@/lib/i18n'

export type BatchFileOpsMode = 'delete' | 'move'

interface BatchFileOpsDialogProps {
  mode: BatchFileOpsMode
  books: BookItem[]
  onClose(): void
  /**
   * 操作结束后的选择收口：只保留失败的书。
   * 全成功时父组件会退出选择模式；有失败时留在选择模式里方便重试。
   */
  onSettled(failedBookIds: string[]): void
}

/**
 * 书架批量操作弹窗：批量删除 / 批量移动。
 *
 * 删除要求输入 2（也可以直接按键盘 2）—— 单本删除是 1，批量破坏面更大，
 * 用不同数字可以避免「肌肉记忆按 1」误删一整批。
 *
 * 移动只允许同一挂载源：跨源移动不是移动而是导出，后端也会在动手前拒绝。
 */
export function BatchFileOpsDialog({
  mode,
  books,
  onClose,
  onSettled
}: BatchFileOpsDialogProps): JSX.Element {
  const allBooks = useAppStore((state) => state.books)
  const sources = useAppStore((state) => state.sources)
  const deleteBooks = useAppStore((state) => state.deleteBooks)
  const moveBooks = useAppStore((state) => state.moveBooks)
  const pushToast = useAppStore((state) => state.pushToast)

  const [busy, setBusy] = useState(false)
  const [confirmText, setConfirmText] = useState('')
  const [dest, setDest] = useState('')
  const [failures, setFailures] = useState<BatchFileOpFailure[]>([])
  const [summary, setSummary] = useState('')
  const confirmRef = useRef<HTMLInputElement | null>(null)

  const sourceIds = useMemo(() => [...new Set(books.map((book) => book.sourceId))], [books])
  const sameSource = sourceIds.length === 1
  const sourceId = sourceIds[0] ?? ''
  const sourceLabel =
    sources.find((source) => source.id === sourceId)?.label ?? (sourceId === '' ? t('batch.unknown-source') : sourceId)
  const totalBytes = useMemo(
    () => books.reduce((sum, book) => sum + (Number.isFinite(book.sizeBytes) ? book.sizeBytes : 0), 0),
    [books]
  )

  /** 候选目标目录：同一源下所有书的 groupPath 逐级展开，含挂载根。 */
  const directories = useMemo(() => {
    const set = new Set<string>([''])
    for (const item of allBooks) {
      if (item.sourceId !== sourceId) continue
      const segments = item.groupPath.split('/').filter((part) => part.length > 0)
      let current = ''
      for (const segment of segments) {
        current = current === '' ? segment : `${current}/${segment}`
        set.add(current)
      }
    }
    return [...set].sort((a, b) => compareNames(a, b))
  }, [allBooks, sourceId])

  const alreadyThere = useMemo(
    () => books.filter((book) => directoryOf(book.relPath) === dest).length,
    [books, dest]
  )

  useEffect(() => {
    if (mode === 'delete') confirmRef.current?.focus()
  }, [mode])

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !busy) {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [busy, onClose])

  const runDelete = useCallback(async () => {
    if (confirmText.trim() !== '2' || busy) return
    setBusy(true)
    setFailures([])
    try {
      const result = await deleteBooks(books.map((book) => book.id))
      const failedIds = result.failed.map((item) => item.bookId)
      onSettled(failedIds)
      if (result.failed.length > 0) {
        setFailures(result.failed)
        setSummary(t('batch.deleted-summary', { deletedIdCount: result.deletedIds.length, failedCount: result.failed.length }))
        pushToast(
          t('batch.deleted-toast', { deletedIdCount: result.deletedIds.length, failedCount: result.failed.length }),
          'error'
        )
        return
      }
      pushToast(t('batch.deleted', { count: result.deletedIds.length }), 'success')
      onClose()
    } finally {
      setBusy(false)
    }
  }, [books, busy, confirmText, deleteBooks, onClose, onSettled, pushToast])

  const runMove = useCallback(async () => {
    if (busy || !sameSource) return
    setBusy(true)
    setFailures([])
    try {
      const result = await moveBooks(books.map((book) => book.id), dest)
      const failedIds = result.failed.map((item) => item.bookId)
      onSettled(failedIds)
      if (result.failed.length > 0) {
        setFailures(result.failed)
        setSummary(
          t('batch.moved-summary', { movedCount: result.moved.length, failedCount: result.failed.length }) +
            (result.skipped > 0 ? t('batch.moved-skipped', { skipped: result.skipped }) : '')
        )
        pushToast(
          t('batch.moved-toast', { movedCount: result.moved.length, failedCount: result.failed.length }),
          'error'
        )
        return
      }
      const suffix = result.skipped > 0 ? t('batch.moved-skipped', { skipped: result.skipped }) : ''
      pushToast(t('batch.moved-to', { movedCount: result.moved.length, destination: result.destination, suffix: suffix }), 'success')
      onClose()
    } finally {
      setBusy(false)
    }
  }, [books, busy, dest, moveBooks, onClose, onSettled, pushToast, sameSource])

  const deleteReady = confirmText.trim() === '2' && !busy
  const moveReady = sameSource && !busy && books.length > 0
  const isDelete = mode === 'delete'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/25 p-6 backdrop-blur-[2px]"
      onPointerDown={() => {
        if (!busy) onClose()
      }}
    >
      <div
        data-testid={isDelete ? 'batch-delete-dialog' : 'batch-move-dialog'}
        className="w-full max-w-[520px] rounded-xl3 border border-surface/70 bg-surface/95 p-5 shadow-lift"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
              isDelete ? 'bg-rose-soft text-rose-deep' : 'bg-accent-soft text-accent'
            )}
          >
            {isDelete ? <TrashIcon size={16} /> : <MoveIcon size={16} />}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold tracking-tight text-ink-900">
              {isDelete ? t('batch.delete-title', { count: books.length }) : t('batch.move-title', { count: books.length })}
            </h2>
            <p className="mt-0.5 truncate text-[11.5px] text-ink-300">
              {t('batch.stat', {
                bookCount: books.length,
                totalBytes: formatBytes(totalBytes),
                sourceIdCount:
                  sourceIds.length === 1
                    ? ` ${sourceLabel}`
                    : t('batch.source-count', { count: sourceIds.length })
              })}</p>
          </div>
        </div>

        {isDelete ? (
          <>
            <div className="mt-4 rounded-xl border border-rose/25 bg-rose-soft px-3.5 py-3">
              <p className="text-[12.5px] leading-relaxed text-rose-deep">
                {t('delete.lead')}<strong className="font-semibold">{t('delete.original-file')}</strong>
                {t('batch.delete-tail')}
                {sourceIds.length > 1 ? t('batch.delete-cross-source', { count: sourceIds.length }) : ''}</p>
              <p className="mt-1.5 text-[11px] leading-relaxed text-rose-deep">
                {previewTitles(books)}
              </p>
            </div>
            <label className="mt-3 block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-300">
                {t('batch.delete-confirm-hint')}</span>
              <input
                ref={confirmRef}
                data-testid="batch-delete-confirm-input"
                value={confirmText}
                onChange={(event) => setConfirmText(event.target.value.replace(/[^0-9]/g, '').slice(0, 1))}
                onKeyDown={(event) => {
                  if (event.key === '2') {
                    event.preventDefault()
                    setConfirmText('2')
                    return
                  }
                  if (event.key === 'Enter' && deleteReady) void runDelete()
                }}
                inputMode="numeric"
                placeholder="2"
                className="mt-1.5 h-9 w-full rounded-xl border border-ink-100 bg-surface px-3 text-[13px] text-ink-900 placeholder:text-ink-300 focus:border-accent/40 focus:shadow-[0_0_0_4px_rgb(var(--accent)_/_0.08)]"
              />
            </label>
          </>
        ) : null}

        {!isDelete ? (
          <>
            {!sameSource ? (
              <div
                data-testid="batch-move-cross-source"
                className="mt-4 rounded-xl border border-amber/35 bg-amber-soft px-3.5 py-3 text-[12px] leading-relaxed text-amber-deep"
              >
                {t('batch.cross-source-warning', { count: sourceIds.length })}</div>
            ) : null}
            <p className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-ink-300">
              {t('move.target-dir', { count: directories.length })}</p>
            <div className="lp-hide-scrollbar mt-1.5 max-h-[220px] min-h-0 overflow-y-auto rounded-xl border border-ink-900/[0.06] bg-surface/60 p-1">
              {directories.map((dir, index) => (
                <button
                  key={dir === '' ? '__root__' : dir}
                  type="button"
                  data-testid={`batch-move-dest-${index}`}
                  onClick={() => setDest(dir)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2.5 py-[7px] text-left transition-colors',
                    dest === dir
                      ? 'bg-accent-soft font-medium text-accent-deep'
                      : 'text-ink-700 hover:bg-ink-900/[0.035]'
                  )}
                >
                  <MoveIcon size={12} className="shrink-0 text-ink-300" />
                  <span className="min-w-0 flex-1 truncate text-[12.5px]">
                    {dir === '' ? t('book.move.mount-root') : dir}
                  </span>
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-ink-400">
              {t('batch.move-hint-with-skipped', { already: alreadyThere > 0 ? t('batch.already-there', { alreadyThere: alreadyThere }) : '' })}</p>
          </>
        ) : null}

        {failures.length > 0 ? (
          <div
            data-testid="batch-failures"
            className="mt-4 rounded-xl border border-rose/25 bg-rose-soft px-3.5 py-3"
          >
            <p className="text-[12px] font-medium text-rose-deep">{summary}</p>
            <div className="lp-hide-scrollbar mt-1.5 max-h-[120px] overflow-y-auto">
              {failures.map((item) => (
                <p key={item.bookId} className="truncate text-[11px] leading-relaxed text-rose-deep">
                  {item.title}：{item.message}
                </p>
              ))}
            </div>
          </div>
        ) : null}

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            data-testid="batch-close"
            onClick={onClose}
            disabled={busy}
            className="flex h-9 items-center rounded-full border border-ink-100 px-4 text-[13px] text-ink-500 transition-colors hover:text-ink-900 disabled:opacity-50"
          >
            {failures.length > 0 ? t('common.close') : t('common.cancel')}
          </button>
          <button
            type="button"
            data-testid={isDelete ? 'batch-delete-confirm' : 'batch-move-confirm'}
            onClick={() => void (isDelete ? runDelete() : runMove())}
            disabled={isDelete ? !deleteReady : !moveReady}
            className={cn(
              'flex h-9 items-center rounded-full px-5 text-[13px] font-medium text-white transition-opacity',
              busy ? 'cursor-wait opacity-60' : 'hover:opacity-85',
              isDelete && 'bg-[#c0303a]'
            )}
            style={isDelete ? undefined : { background: '#101014' }}
          >
            {busy ? t('common.processing') : isDelete ? t('batch.delete-action', { count: books.length }) : t('batch.move-action', { count: books.length })}
          </button>
        </div>
      </div>
    </div>
  )
}

/** relPath → 所属目录（根目录为空串），与主进程 groupPathOf 同口径。 */
function directoryOf(relPath: string): string {
  const normalized = relPath.replace(/\\/g, '/')
  const slash = normalized.lastIndexOf('/')
  return slash <= 0 ? '' : normalized.slice(0, slash)
}

/** 删除确认前的书名预览：最多 3 本，剩下的用数量带过。 */
function previewTitles(books: BookItem[]): string {
  if (books.length === 0) return t('batch.no-selection')
  const shown = books.slice(0, 3).map((book) => `「${book.title}」`).join('、')
  return books.length > 3 ? t('batch.preview-titles', { shown: shown, bookCount: books.length }) : shown
}
