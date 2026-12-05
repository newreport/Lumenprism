import { useMemo } from 'react'
import type { BookItem } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { ContextMenu } from '@/ui/ContextMenu'
import type { AnchorPoint, MenuItem } from '@/ui/types'
import type { FileOpsMode } from './FileOpsDialog'

interface BookMenuProps {
  book: BookItem
  anchor: AnchorPoint
  onClose(): void
  /** 打开标签 / 作者 / 系列编辑对话框 */
  onEditInfo(book: BookItem): void
  /** 打开重命名 / 移动 / 删除对话框 */
  onFileOps(book: BookItem, mode: FileOpsMode): void
}

/**
 * 书籍右键菜单：收藏 / 归档 / 复制书名 / 类型改判 / 编辑信息 / 封面 / 文件操作。
 * 开合与坐标由浮层栈给（`openBookMenu`），这里只产出条目，UI 走 `ui/ContextMenu`。
 */
export function BookMenu({ book, anchor, onClose, onEditInfo, onFileOps }: BookMenuProps): JSX.Element {
  const setKind = useAppStore((state) => state.setKind)
  const clearKind = useAppStore((state) => state.clearKind)
  const setFavorite = useAppStore((state) => state.setFavorite)
  const setArchived = useAppStore((state) => state.setArchived)
  const pickCustomCover = useAppStore((state) => state.pickCustomCover)
  const resetCustomCover = useAppStore((state) => state.resetCustomCover)
  const pushToast = useAppStore((state) => state.pushToast)
  const favorite = useAppStore((state) => state.books.find((item) => item.id === book.id)?.favorite === true)
  const archived = useAppStore((state) => state.books.find((item) => item.id === book.id)?.archived === true)
  const coverCustom = useAppStore((state) => state.books.find((item) => item.id === book.id)?.coverCustom ?? null)

  async function copyTitle(): Promise<void> {
    try {
      await navigator.clipboard.writeText(book.title)
      pushToast(t('book.menu.copied-title'), 'success')
    } catch {
      pushToast(t('book.menu.copy-failed'), 'error')
    }
  }

  const items = useMemo<MenuItem[]>(() => {
    const list: MenuItem[] = [
      {
        id: favorite ? 'unfavorite' : 'favorite',
        label: favorite ? t('book.unfavorite') : t('book.favorite'),
        icon: 'star',
        onSelect: () => void setFavorite(book.id, !favorite)
      },
      {
        id: archived ? 'unarchive' : 'archive',
        label: archived ? t('book.unarchive') : t('book.archive'),
        onSelect: () => void setArchived(book.id, !archived)
      },
      {
        id: 'copy-title',
        label: t('book.menu.copy-title'),
        onSelect: () => void copyTitle()
      },
      { id: 'kind-comic', label: t('book.menu.mark-comic'), checked: book.kind === 'comic', separatorBefore: true, onSelect: () => void setKind(book.id, 'comic') },
      { id: 'kind-novel', label: t('book.menu.mark-novel'), checked: book.kind === 'novel', onSelect: () => void setKind(book.id, 'novel') },
      { id: 'kind-unsupported', label: t('book.menu.mark-unsupported'), checked: book.kind === 'unsupported', onSelect: () => void setKind(book.id, 'unsupported') }
    ]
    if (book.overridden) {
      list.push({
        id: 'restore-auto-kind',
        label: t('book.menu.restore-auto'),
        icon: 'refresh',
        onSelect: () => void clearKind(book.id)
      })
    }
    list.push({
      id: 'edit-info',
      label: t('book.menu.edit-info'),
      icon: 'info',
      separatorBefore: true,
      onSelect: () => onEditInfo(book)
    })
    if (book.kind !== 'unsupported') {
      list.push({
        id: 'cover-pick',
        label: coverCustom !== null ? t('book.menu.change-cover') : t('book.menu.custom-cover'),
        onSelect: () => void pickCustomCover(book.id)
      })
      if (coverCustom !== null) {
        list.push({
          id: 'cover-reset',
          label: t('book.menu.reset-cover'),
          icon: 'refresh',
          onSelect: () => void resetCustomCover(book.id)
        })
      }
    }
    list.push(
      { id: 'rename', label: t('common.rename'), separatorBefore: true, onSelect: () => onFileOps(book, 'rename') },
      { id: 'move', label: t('book.menu.move'), onSelect: () => onFileOps(book, 'move') },
      { id: 'delete', label: t('book.menu.delete-file'), danger: true, onSelect: () => onFileOps(book, 'delete') }
    )
    return list
  }, [archived, book, clearKind, coverCustom, favorite, onEditInfo, onFileOps, pickCustomCover, resetCustomCover, setArchived, setFavorite, setKind])

  return (
    <ContextMenu
      open
      anchor={anchor}
      items={items}
      label={t('book.menu.aria', { title: book.title })}
      menuId="book"
      onClose={onClose}
    />
  )
}

