import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { BookItem, BookKind } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/lib/cn'
import {
  BookIcon,
  ArchiveIcon,
  CheckIcon,
  CopyIcon,
  EditIcon,
  ImageIcon,
  InfoIcon,
  MoveIcon,
  PencilIcon,
  RefreshIcon,
  SparkIcon,
  StarIcon,
  TrashIcon
} from './icons'
import type { FileOpsMode } from './FileOpsDialog'
import { t } from '@/lib/i18n'

interface BookMenuProps {
  book: BookItem
  x: number
  y: number
  onClose(): void
  /** 打开标签 / 作者 / 系列编辑对话框 */
  onEditInfo(book: BookItem): void
  /** 打开重命名 / 移动 / 删除对话框 */
  onFileOps(book: BookItem, mode: FileOpsMode): void
}

const OPTIONS: ReadonlyArray<{ kind: BookKind; label: string; hint: string }> = [
  { kind: 'comic', get label() { return t('book.menu.mark-comic') }, get hint() { return t('book.menu.mark-comic-hint') } },
  { kind: 'novel', get label() { return t('book.menu.mark-novel') }, get hint() { return t('book.menu.mark-novel-hint') } },
  { kind: 'unsupported', get label() { return t('book.menu.mark-unsupported') }, get hint() { return t('book.menu.mark-unsupported-hint') } }
]

const MENU_WIDTH = 208

export function BookMenu({ book, x, y, onClose, onEditInfo, onFileOps }: BookMenuProps): JSX.Element {
  const setKind = useAppStore((state) => state.setKind)
  const clearKind = useAppStore((state) => state.clearKind)
  const setFavorite = useAppStore((state) => state.setFavorite)
  const setArchived = useAppStore((state) => state.setArchived)
  const pickCustomCover = useAppStore((state) => state.pickCustomCover)
  const resetCustomCover = useAppStore((state) => state.resetCustomCover)
  const pushToast = useAppStore((state) => state.pushToast)
  /**
   * 收藏态 / 自定义封面标记订阅 store 里的活状态，不用 `book` 入参的快照：
   * 菜单打开期间阅读器顶栏的星标被点过的话，这里的星也得跟着变。
   */
  const favorite = useAppStore((state) => state.books.find((item) => item.id === book.id)?.favorite === true)
  const archived = useAppStore(
    (state) => state.books.find((item) => item.id === book.id)?.archived === true
  )
  const coverCustom = useAppStore(
    (state) => state.books.find((item) => item.id === book.id)?.coverCustom ?? null
  )
  const ref = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState({ left: x, top: y })

  /**
   * 复制书名。
   *
   * 漫画与小说走同一个菜单，所以这里不按 `kind` 分支 —— 用户要的是
   * 「把这本叫什么复制走」，与它是图片流还是文字流无关。
   * 剪贴板失败（权限被系统策略挡掉）只提示失败，不弹更长的报错。
   */
  async function copyTitle(): Promise<void> {
    try {
      await navigator.clipboard.writeText(book.title)
      pushToast(t('book.menu.copied-title'), 'success')
    } catch {
      pushToast(t('book.menu.copy-failed'), 'error')
    }
  }

  useLayoutEffect(() => {
    const height = ref.current?.offsetHeight ?? 320
    const left = Math.max(12, Math.min(x, window.innerWidth - MENU_WIDTH - 12))
    const top = Math.max(12, Math.min(y, window.innerHeight - height - 12))
    setPos({ left, top })
  }, [x, y])

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50" onPointerDown={onClose} onContextMenu={(event) => event.preventDefault()}>
      <div
        ref={ref}
        data-testid="book-menu"
        role="menu"
        aria-label={t('book.menu.aria', { title: book.title })}
        className="absolute w-[208px] rounded-2xl border border-surface/70 bg-surface/90 p-1.5 shadow-lift backdrop-blur-xl"
        style={{ left: pos.left, top: pos.top }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="px-2.5 pb-1.5 pt-1">
          <p className="truncate text-[11px] font-semibold uppercase tracking-wider text-ink-300">
            {t('book.menu.classify-wrong')}</p>
          <p className="mt-0.5 truncate text-[12px] text-ink-500" title={book.relPath}>
            {book.title}
          </p>
        </div>
        <div className="h-px bg-ink-100/80" />
        <button
          type="button"
          data-menu-action={favorite ? 'unfavorite' : 'favorite'}
          onClick={() => {
            onClose()
            void setFavorite(book.id, !favorite)
          }}
          className={cn(
            'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors duration-150',
            favorite ? 'bg-amber-soft text-amber-DEFAULT' : 'text-ink-700 hover:bg-paper-100'
          )}
        >
          <span
            className={cn(
              'flex h-6 w-6 items-center justify-center rounded-lg',
              favorite ? 'bg-surface/80 text-amber-DEFAULT' : 'bg-surface/70 text-ink-500'
            )}
          >
            <StarIcon size={14} filled={favorite} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium leading-tight">
              {favorite ? t('book.unfavorite') : t('book.favorite')}
            </span>
            <span className="block truncate text-[11px] leading-tight text-ink-300">
              {favorite ? t('book.menu.unfavorite-hint') : t('book.menu.favorite-hint')}
            </span>
          </span>
        </button>
        <button
          type="button"
          data-menu-action={archived ? 'unarchive' : 'archive'}
          onClick={() => {
            onClose()
            void setArchived(book.id, !archived)
          }}
          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-ink-700 transition-colors duration-150 hover:bg-paper-100"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface/70 text-ink-500">
            <ArchiveIcon size={14} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium leading-tight">
              {archived ? t('book.unarchive') : t('book.archive')}
            </span>
            <span className="block truncate text-[11px] leading-tight text-ink-300">
              {archived ? t('book.menu.unarchive-hint') : t('book.menu.archive-hint')}
            </span>
          </span>
        </button>
        <button
          type="button"
          data-menu-action="copy-title"
          onClick={() => {
            onClose()
            void copyTitle()
          }}
          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-ink-700 transition-colors duration-150 hover:bg-paper-100"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface/70 text-ink-500">
            <CopyIcon size={14} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium leading-tight">{t('book.menu.copy-title')}</span>
            <span className="block truncate text-[11px] leading-tight text-ink-300">
              {t('book.menu.copy-title-hint')}</span>
          </span>
        </button>
        <div className="pt-1">
          {OPTIONS.map((option) => {
            const active = book.kind === option.kind
            return (
              <button
                key={option.kind}
                type="button"
                data-menu-action={`set-kind:${option.kind}`}
                onClick={() => {
                  onClose()
                  if (!active) void setKind(book.id, option.kind)
                }}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors duration-150',
                  active ? 'bg-accent-soft text-accent-deep' : 'text-ink-700 hover:bg-paper-100'
                )}
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface/70 text-ink-500">
                  {option.kind === 'comic' ? (
                    <BookIcon size={14} />
                  ) : option.kind === 'novel' ? (
                    <SparkIcon size={14} />
                  ) : (
                    <InfoIcon size={14} />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium leading-tight">
                    {option.label}
                  </span>
                  <span className="block truncate text-[11px] leading-tight text-ink-300">
                    {option.hint}
                  </span>
                </span>
                {active ? <CheckIcon size={14} className="text-accent" /> : null}
              </button>
            )
          })}
        </div>
        {book.overridden ? (
          <>
            <div className="my-1 h-px bg-ink-100/80" />
            <button
              type="button"
              data-menu-action="restore-auto-kind"
              onClick={() => {
                onClose()
                void clearKind(book.id)
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-ink-500 transition-colors duration-150 hover:bg-paper-100"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface/70">
                <RefreshIcon size={14} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium leading-tight">{t('book.menu.restore-auto')}</span>
                <span className="block truncate text-[11px] leading-tight text-ink-300">
                  {t('book.menu.restore-auto-hint')}</span>
              </span>
            </button>
          </>
        ) : null}
        <div className="my-1 h-px bg-ink-100/80" />
        <button
          type="button"
          data-menu-action="edit-info"
          onClick={() => {
            onClose()
            onEditInfo(book)
          }}
          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-ink-700 transition-colors duration-150 hover:bg-paper-100"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface/70 text-ink-500">
            <EditIcon size={14} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium leading-tight">{t('book.menu.edit-info')}</span>
            <span className="block truncate text-[11px] leading-tight text-ink-300">
              {t('book.menu.edit-info-hint')}</span>
          </span>
        </button>

        {/* ── 封面：本地图片当封面，随时可恢复 ──────────────────────────── */}
        {book.kind !== 'unsupported' ? (
          <>
            <button
              type="button"
              data-menu-action="cover-pick"
              onClick={() => {
                onClose()
                void pickCustomCover(book.id)
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-ink-700 transition-colors duration-150 hover:bg-paper-100"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface/70 text-ink-500">
                <ImageIcon size={14} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium leading-tight">
                  {coverCustom !== null ? t('book.menu.change-cover') : t('book.menu.custom-cover')}
                </span>
                <span className="block truncate text-[11px] leading-tight text-ink-300">
                  {t('book.menu.custom-cover-hint')}</span>
              </span>
            </button>
            {coverCustom !== null ? (
              <button
                type="button"
                data-menu-action="cover-reset"
                onClick={() => {
                  onClose()
                  void resetCustomCover(book.id)
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-ink-500 transition-colors duration-150 hover:bg-paper-100"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface/70">
                  <RefreshIcon size={14} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium leading-tight">{t('book.menu.reset-cover')}</span>
                  <span className="block truncate text-[11px] leading-tight text-ink-300">
                    {t('book.menu.reset-cover-hint')}</span>
                </span>
              </button>
            ) : null}
          </>
        ) : null}

        {/* ── 文件操作：直接动磁盘 ───────────────────────────────────── */}
        <div className="my-1 h-px bg-ink-100/80" />
        <p className="px-2.5 pb-1 pt-0.5 text-[11px] font-semibold uppercase tracking-wider text-ink-300">
          {t('book.menu.section-file')}</p>
        <button
          type="button"
          data-menu-action="rename"
          onClick={() => {
            onClose()
            onFileOps(book, 'rename')
          }}
          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-ink-700 transition-colors duration-150 hover:bg-paper-100"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface/70 text-ink-500">
            <PencilIcon size={14} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium leading-tight">{t('common.rename')}</span>
            <span className="block truncate text-[11px] leading-tight text-ink-300">
              {t('book.menu.rename-hint')}</span>
          </span>
        </button>
        <button
          type="button"
          data-menu-action="move"
          onClick={() => {
            onClose()
            onFileOps(book, 'move')
          }}
          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-ink-700 transition-colors duration-150 hover:bg-paper-100"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface/70 text-ink-500">
            <MoveIcon size={14} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium leading-tight">{t('book.menu.move')}</span>
            <span className="block truncate text-[11px] leading-tight text-ink-300">
              {t('book.menu.move-hint')}</span>
          </span>
        </button>
        <button
          type="button"
          data-menu-action="delete"
          onClick={() => {
            onClose()
            onFileOps(book, 'delete')
          }}
          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-rose-deep transition-colors duration-150 hover:bg-rose-soft"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-rose-soft text-rose-deep">
            <TrashIcon size={14} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium leading-tight">{t('book.menu.delete-file')}</span>
            <span className="block truncate text-[11px] leading-tight text-rose-deep/70">
              {t('book.menu.delete-file-hint')}</span>
          </span>
        </button>
      </div>
    </div>
  )
}
