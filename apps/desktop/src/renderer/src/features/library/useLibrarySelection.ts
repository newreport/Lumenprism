import { useCallback, useMemo, useRef, useState } from 'react'
import type { BookItem } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import type { BatchFileOpsMode } from '@/components/BatchFileOpsDialog'

interface SelectionOptions {
  books: BookItem[]
  visibleBooks: BookItem[]
  handleOpen(book: BookItem): void
}

/** 书库选择模式：Ctrl / Shift / 长按共用同一份选中状态。 */
export function useLibrarySelection({ books, visibleBooks, handleOpen }: SelectionOptions) {
  const markKinds = useAppStore((state) => state.setKinds)
  const pushToast = useAppStore((state) => state.pushToast)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set<string>())
  const selectionAnchor = useRef<string | null>(null)
  const [batchOps, setBatchOps] = useState<BatchFileOpsMode | null>(null)
  const selectedBooks = useMemo(
    () => books.filter((book) => selectedIds.has(book.id)),
    [books, selectedIds]
  )

  const handleShelfOpen = useCallback(
    (book: BookItem, modifiers?: { ctrlKey: boolean; shiftKey: boolean }) => {
      const ctrl = modifiers?.ctrlKey === true
      const shift = modifiers?.shiftKey === true
      if (shift && selectMode) {
        const ids = visibleBooks.map((item) => item.id)
        const anchor = selectionAnchor.current ?? book.id
        const from = ids.indexOf(anchor)
        const to = ids.indexOf(book.id)
        if (from >= 0 && to >= 0) {
          const [start, end] = from <= to ? [from, to] : [to, from]
          setSelectedIds((previous) => {
            const next = new Set(previous)
            for (const id of ids.slice(start, end + 1)) next.add(id)
            return next
          })
        }
        return
      }
      if (ctrl) {
        if (!selectMode) setSelectMode(true)
        selectionAnchor.current = book.id
        setSelectedIds((previous) => {
          const next = new Set(previous)
          if (next.has(book.id)) next.delete(book.id)
          else next.add(book.id)
          return next
        })
        return
      }
      if (!selectMode) {
        handleOpen(book)
        return
      }
      selectionAnchor.current = book.id
      setSelectedIds((previous) => {
        const next = new Set(previous)
        if (next.has(book.id)) next.delete(book.id)
        else next.add(book.id)
        return next
      })
    },
    [handleOpen, selectMode, visibleBooks]
  )

  const toggleSelectMode = useCallback(() => {
    setSelectMode((previous) => {
      if (previous) {
        setSelectedIds(new Set<string>())
        setBatchOps(null)
      }
      return !previous
    })
  }, [])

  const applyKindToSelection = useCallback(
    async (kind: 'comic' | 'novel') => {
      if (selectedIds.size === 0) {
        pushToast(t('shelf.bulk.select-first-classify'), 'info')
        return
      }
      await markKinds([...selectedIds], kind)
      setSelectMode(false)
      setSelectedIds(new Set<string>())
    },
    [markKinds, pushToast, selectedIds]
  )

  const openBatchOps = useCallback(
    (mode: BatchFileOpsMode) => {
      if (selectedBooks.length === 0) {
        pushToast(t('shelf.bulk.select-first-action'), 'info')
        return
      }
      setBatchOps(mode)
    },
    [pushToast, selectedBooks.length]
  )

  /** 长按 500ms：进入多选并选中当前这本（鼠标 / 触屏共用）。 */
  const enterSelectMode = useCallback((book: BookItem) => {
    setSelectMode(true)
    setSelectedIds(new Set([book.id]))
  }, [])

  const clearSelection = useCallback(() => setSelectedIds(new Set<string>()), [])
  const selectAll = useCallback(
    () => setSelectedIds(new Set(visibleBooks.map((book) => book.id))),
    [visibleBooks]
  )

  return {
    selectMode,
    setSelectMode,
    selectedIds,
    setSelectedIds,
    selectionAnchor,
    batchOps,
    setBatchOps,
    selectedBooks,
    handleShelfOpen,
    toggleSelectMode,
    applyKindToSelection,
    openBatchOps,
    clearSelection,
    enterSelectMode,
    selectAll
  }
}

