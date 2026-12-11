import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BookItem } from '@reader/core'
import { compareNames } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import { formatBytes, formatFormat, truncateMiddle } from '@/lib/format'
import { MoveIcon, PencilIcon, TrashIcon } from './icons'
import { t } from '@/lib/i18n'

export type FileOpsMode = 'rename' | 'move' | 'delete'

interface FileOpsDialogProps {
  book: BookItem
  mode: FileOpsMode
  onClose(): void
}

/**
 * 同一挂载点内的文件操作：重命名 / 移动 / 删除。
 *
 * 目标目录从「该源下真实存在的目录」推导 —— 渲染层拿不到磁盘，
 * 只能靠已知的书籍 groupPath 拼出候选集。这比让用户手打路径可靠：
 * 手打路径必然有分隔符 / 拼写 / 中文分词问题。
 */
export function FileOpsDialog({ book, mode, onClose }: FileOpsDialogProps): JSX.Element {
  const books = useAppStore((state) => state.books)
  const renameBook = useAppStore((state) => state.renameBook)
  const moveBook = useAppStore((state) => state.moveBook)
  const deleteBook = useAppStore((state) => state.deleteBook)

  const [busy, setBusy] = useState(false)
  const [name, setName] = useState(() => defaultNameOf(book))
  const [dest, setDest] = useState('')
  const [confirmText, setConfirmText] = useState('')
  const nameRef = useRef<HTMLInputElement | null>(null)

  /**
   * 候选目标目录：同源下所有书的 groupPath（按层级去重），加上挂载根。
   * 排除这本书自己所在的目录 —— 移到自己脚下是空操作。
   */
  const directories = useMemo(() => {
    const set = new Set<string>([''])
    for (const item of books) {
      if (item.sourceId !== book.sourceId) continue
      if (item.id === book.id) continue
      const segments = item.groupPath.split('/').filter((part) => part.length > 0)
      let current = ''
      for (const segment of segments) {
        current = current === '' ? segment : `${current}/${segment}`
        set.add(current)
      }
    }
    return [...set].sort((a, b) => compareNames(a, b))
  }, [book.id, book.sourceId, books])

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    if (mode === 'rename') nameRef.current?.focus()
    return () => window.removeEventListener('keydown', onKey, true)
  }, [mode, onClose])

  const run = useCallback(async () => {
    setBusy(true)
    try {
      if (mode === 'rename') {
        const trimmed = name.trim()
        if (trimmed.length === 0) return
        await renameBook(book.id, trimmed)
      } else if (mode === 'move') {
        await moveBook(book.id, dest)
      } else {
        await deleteBook(book.id)
      }
      onClose()
    } finally {
      setBusy(false)
    }
  }, [book.id, deleteBook, dest, mode, moveBook, name, onClose, renameBook])

  const confirmable = mode !== 'delete' || confirmText.trim() === '1'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/25 p-6 "
      onPointerDown={onClose}
    >
      <div
        className="w-full max-w-[420px] rounded-card border-2 border-ink-900 bg-surface p-5 shadow-l3"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-sub',
              mode === 'delete'
                ? 'bg-rose-soft text-rose-deep'
                : 'bg-accent-soft text-accent'
            )}
          >
            {mode === 'rename' ? <PencilIcon size={16} /> : null}
            {mode === 'move' ? <MoveIcon size={16} /> : null}
            {mode === 'delete' ? <TrashIcon size={16} /> : null}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-title-3 font-semibold tracking-tight text-ink-900">
              {mode === 'rename' ? t('common.rename') : mode === 'move' ? t('move.title') : t('delete.title')}
            </h2>
            <p className="mt-0.5 truncate text-caption text-ink-300" title={book.relPath}>
              {formatFormat(book.format)} · {formatBytes(book.sizeBytes)} · {truncateMiddle(book.relPath, 46)}
            </p>
          </div>
        </div>

        {mode === 'rename' ? (
          <>
            <label className="mt-4 block">
              <span className="text-caption font-semibold  tracking-wider text-ink-300">{t('rename.new-name')}</span>
              <input
                ref={nameRef}
                value={name}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && confirmable) void run()
                }}
                placeholder={t('rename.hint')}
                className="mt-1.5 h-9 w-full rounded-control border-2 border-ink-900 bg-surface px-3 text-callout text-ink-900 placeholder:text-ink-300 focus:border-accent focus:ring-2 focus:ring-accent/40"
              />
            </label>
            <p className="mt-1.5 text-caption leading-relaxed text-ink-400">
              {t('rename.desc')}</p>
          </>
        ) : null}

        {mode === 'move' ? (
          <>
            <p className="mt-4 text-caption font-semibold  tracking-wider text-ink-300">
              {t('move.target-dir', { count: directories.length })}</p>
            <div className="lp-hide-scrollbar mt-1.5 max-h-[220px] min-h-0 overflow-y-auto rounded-sub border-2 border-ink-900 bg-cream p-1">
              {directories.map((dir) => (
                <button
                  key={dir === '' ? '__root__' : dir}
                  type="button"
                  onClick={() => setDest(dir)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-control px-2.5 py-[7px] text-left transition-colors',
                    dest === dir
                      ? 'bg-accent-soft font-medium text-accent-deep'
                      : 'text-ink-700 hover:bg-ink-900/[0.035]'
                  )}
                >
                  <MoveIcon size={12} className="shrink-0 text-ink-300" />
                  <span className="min-w-0 flex-1 truncate text-footnote">
                    {dir === '' ? t('book.move.mount-root') : dir}
                  </span>
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-caption leading-relaxed text-ink-400">
              {t('move.desc')}</p>
          </>
        ) : null}

        {mode === 'delete' ? (
          <>
            <div className="mt-4 rounded-sub border-2 border-ink-900 bg-rose-soft px-3.5 py-3">
              <p className="text-footnote leading-relaxed text-rose-deep">
                {t('delete.lead')}<strong className="font-semibold">{t('delete.original-file')}</strong>{t('delete.tail')}</p>
              <p className="mt-1.5 truncate text-caption text-rose-deep" title={book.relPath}>
                {book.relPath}
              </p>
            </div>
            <label className="mt-3 block">
              <span className="text-caption font-semibold  tracking-wider text-ink-300">
                {t('delete.confirm-hint')}</span>
              <input
                value={confirmText}
                onChange={(event) => setConfirmText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && confirmable) void run()
                }}
                inputMode="numeric"
                autoFocus
                placeholder="1"
                className="mt-1.5 h-9 w-full rounded-control border-2 border-ink-900 bg-surface px-3 text-callout text-ink-900 placeholder:text-ink-300 focus:border-accent focus:ring-2 focus:ring-accent/40"
              />
            </label>
          </>
        ) : null}

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 items-center rounded-pill border-2 border-ink-900 px-4 text-callout text-ink-500 shadow-hard-sm transition-colors hover:text-ink-900"
          >
            {t('common.cancel')}</button>
          <button
            type="button"
            onClick={() => void run()}
            disabled={busy || !confirmable}
            className={cn(
              'flex h-9 items-center rounded-pill border-2 border-ink-900 px-5 text-callout font-medium text-accent-contrast shadow-hard-sm transition-opacity',
              busy ? 'cursor-wait opacity-60' : 'hover:opacity-85',
              mode === 'delete' ? 'bg-c1' : 'bg-ink-900'
            )}
          >
            {busy ? t('common.processing') : mode === 'rename' ? t('common.rename') : mode === 'move' ? t('common.move') : t('common.delete')}
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * 改名输入框的初值：去掉扩展名。
 *
 * 目录型条目（groupPath 非空、relPath 以 / 结尾）没有可拆的扩展名，
 * 直接用整段。
 */
function defaultNameOf(book: BookItem): string {
  const path = book.relPath
  const slash = path.lastIndexOf('/')
  const base = slash >= 0 ? path.slice(slash + 1) : path
  if (base.length === 0) return book.title
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return base
  return base.slice(0, dot)
}
