import { useEffect } from 'react'
import type { BookItem } from '@reader/core'
import { useAppStore } from '@/store/appStore'
import { registerOverlayContent } from '@/ui/OverlayHost'
import type { BatchFileOpsMode } from '@/components/BatchFileOpsDialog'
import { BookMenu } from '@/components/BookMenu'
import { BookInfoDialog } from '@/components/BookInfoDialog'
import { FileOpsDialog, type FileOpsMode } from '@/components/FileOpsDialog'
import { BatchFileOpsDialog } from '@/components/BatchFileOpsDialog'
import { TagPanel } from '@/components/TagPanel'
import { CollectionPanel } from '@/components/CollectionPanel'
import { AnnotationsDialog } from '@/components/AnnotationsDialog'
import { GlobalSearchDialog } from '@/components/GlobalSearchDialog'

export const BOOK_MENU_CONTENT = 'book-menu'

export interface MenuState {
  book: BookItem
  x: number
  y: number
}

interface LibraryOverlaysProps {
  panel: 'none' | 'tags' | 'collections'
  onClosePanel: () => void
  menu: MenuState | null
  onCloseMenu: () => void
  onEditInfo: (book: BookItem) => void
  onFileOps: (book: BookItem, mode: FileOpsMode) => void
  infoBook: BookItem | null
  onCloseInfo: () => void
  fileOps: { book: BookItem; mode: FileOpsMode } | null
  onCloseFileOps: () => void
  batchOps: BatchFileOpsMode | null
  selectedBooks: BookItem[]
  onCloseBatchOps: () => void
  onBatchSettled: (failedIds: string[]) => void
  annotationsOpen: boolean
  onCloseAnnotations: () => void
  onOpenBookFromAnnotations: (bookId: string) => void
  globalSearchOpen: boolean
  onCloseGlobalSearch: () => void
  onOpenBookFromSearch: (bookId: string) => void
}

/** 书库浮层：标签/合集侧栏、右键菜单、详情、文件操作、批量操作、批注与全局搜索。 */
export function LibraryOverlays(props: LibraryOverlaysProps): JSX.Element {
  const {
    panel,
    onClosePanel,
    menu,
    onCloseMenu,
    onEditInfo,
    onFileOps,
    infoBook,
    onCloseInfo,
    fileOps,
    onCloseFileOps,
    batchOps,
    selectedBooks,
    onCloseBatchOps,
    onBatchSettled,
    annotationsOpen,
    onCloseAnnotations,
    onOpenBookFromAnnotations,
    globalSearchOpen,
    onCloseGlobalSearch,
    onOpenBookFromSearch
  } = props

  const pushOverlay = useAppStore((state) => state.pushOverlay)
  const popOverlay = useAppStore((state) => state.popOverlay)

  useEffect(() => {
    if (!menu) return
    const dispose = registerOverlayContent(BOOK_MENU_CONTENT, () => (
      <BookMenu
        book={menu.book}
        anchor={{ x: menu.x, y: menu.y }}
        onClose={onCloseMenu}
        onEditInfo={onEditInfo}
        onFileOps={onFileOps}
      />
    ))
    const id = pushOverlay({
      kind: 'popover',
      content: BOOK_MENU_CONTENT,
      anchor: { x: menu.x, y: menu.y },
      label: menu.book.title
    })
    return () => {
      dispose()
      popOverlay(id)
    }
  }, [menu, onCloseMenu, onEditInfo, onFileOps, popOverlay, pushOverlay])

  return (
    <>
      {panel === 'tags' ? <TagPanel onClose={onClosePanel} /> : null}
      {panel === 'collections' ? <CollectionPanel onClose={onClosePanel} /> : null}
      {infoBook ? <BookInfoDialog book={infoBook} onClose={onCloseInfo} /> : null}
      {fileOps ? <FileOpsDialog book={fileOps.book} mode={fileOps.mode} onClose={onCloseFileOps} /> : null}
      {batchOps !== null ? (
        <BatchFileOpsDialog mode={batchOps} books={selectedBooks} onClose={onCloseBatchOps} onSettled={onBatchSettled} />
      ) : null}
      {annotationsOpen ? <AnnotationsDialog onClose={onCloseAnnotations} onOpenBook={onOpenBookFromAnnotations} /> : null}
      {globalSearchOpen ? <GlobalSearchDialog onClose={onCloseGlobalSearch} onOpenBook={onOpenBookFromSearch} /> : null}
    </>
  )
}

