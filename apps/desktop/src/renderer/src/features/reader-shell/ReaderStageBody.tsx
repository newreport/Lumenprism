import { PdfReader } from '@/reader/PdfReader'
import { ComicPagerReader } from '@/reader/comic/ComicPagerReader'
import { ComicScrollReader } from '@/reader/comic/ComicScrollReader'
import { usePageBookmarks } from '@/reader/pdf/usePageBookmarks'
import { useContinuousReading } from '@/reader/shared/useContinuousReading'
import { useAutoRead } from '@/reader/shared/autoRead'
import { directionSemantics, type ComicDirection } from '@reader/core'
import type { ReadingSession } from '@/store/appStore'
import type { PdfPanelTab } from '@/reader/pdf/PdfSidePanel'
import type { ComicWidthMode } from '@/reader/shared/preferences'
import type { ReaderHandle } from '@/reader/shared/types'
import { ReaderUnsupportedPanel } from './ReaderUnsupportedPanel'

interface ReaderStageBodyProps {
  session: ReadingSession
  readerRef: React.MutableRefObject<ReaderHandle | null>
  pageCount: number
  initialPage: number
  zoomScale: number
  handlePageChange: (index: number) => void
  setPageCount: React.Dispatch<React.SetStateAction<number>>
  pdfPanel: PdfPanelTab | null
  setPdfPanel: React.Dispatch<React.SetStateAction<PdfPanelTab | null>>
  zoomPercent: number
  applyZoomPercent: (next: number) => void
  pageBookmarks: ReturnType<typeof usePageBookmarks>
  toggleBookmarkAt: (pageIndex: number) => void
  setPdfLabels: React.Dispatch<React.SetStateAction<string[] | null>>
  comicDirection: ComicDirection
  semantics: ReturnType<typeof directionSemantics>
  comicFileRevision: string
  pageIndex: number
  doubleActive: boolean
  comicFirstPageSingle: boolean
  comicSpreadGap: number
  comicPageGap: number
  comicWidthMode: ComicWidthMode
  comicSplitSpreads: boolean
  comicPanorama: boolean
  autoReadBlocksBoundary: boolean
  continuous: ReturnType<typeof useContinuousReading>
  autoRead: ReturnType<typeof useAutoRead>
  autoScrollActive: boolean
  handleAutoScrollEnd: () => void
  setAutoAnimating: React.Dispatch<React.SetStateAction<boolean>>
  exit: () => void
}

/**
 * 阅读区主体：PDF / 漫画横向翻页 / 漫画纵向滚动 / 不支持内核。
 * 从 ReaderShell.tsx 机械抽取；所有回调与状态仍由主组件提供。
 */
export function ReaderStageBody({
  session,
  readerRef,
  pageCount,
  initialPage,
  zoomScale,
  handlePageChange,
  setPageCount,
  pdfPanel,
  setPdfPanel,
  zoomPercent,
  applyZoomPercent,
  pageBookmarks,
  toggleBookmarkAt,
  setPdfLabels,
  comicDirection,
  semantics,
  comicFileRevision,
  pageIndex,
  doubleActive,
  comicFirstPageSingle,
  comicSpreadGap,
  comicPageGap,
  comicWidthMode,
  comicSplitSpreads,
  comicPanorama,
  autoReadBlocksBoundary,
  continuous,
  autoRead,
  autoScrollActive,
  handleAutoScrollEnd,
  setAutoAnimating,
  exit
}: ReaderStageBodyProps): JSX.Element {
  const { book, open } = session

  return (

    open.format === 'pdf' ? (
      <PdfReader
        ref={readerRef}
        bookId={book.id}
        pageCount={pageCount}
        initialPage={initialPage}
        zoom={zoomScale}
        onPageChange={handlePageChange}
        onPageCount={setPageCount}
        panel={pdfPanel}
        onPanelChange={setPdfPanel}
        zoomPercent={zoomPercent}
        onZoomPercent={applyZoomPercent}
        bookmarks={pageBookmarks.list}
        bookmarksLoaded={pageBookmarks.loaded}
        onToggleBookmark={toggleBookmarkAt}
        onLabels={setPdfLabels}
        bookTitle={book.title}
        direction={comicDirection}
      />
    ) : open.kind === 'comic' ? (
      /*
       * 两条渲染路径（REQ-06.13）：
       *  - ttb：纵向无极滚动（ComicScrollReader）
       *  - ltr / rtl：横向翻页器（ComicPagerReader），rtl 的页序在数据层反转
       *
       * `initialPage` 传的是**当前页**而不是会话起点 —— 切换方向时组件会重挂载，
       * 只有传当前页才能做到「切方向不丢页码」（REQ-06.7）。
       */
      semantics.horizontal ? (
        <ComicPagerReader
          ref={readerRef}
          bookId={book.id}
          fileRevision={comicFileRevision}
          pageCount={pageCount}
          initialPage={pageIndex}
          zoom={zoomScale}
          onPageChange={handlePageChange}
          onReachEnd={autoReadBlocksBoundary ? undefined : continuous.handleReachEnd}
          onReachStart={autoReadBlocksBoundary ? undefined : continuous.handleReachStart}
          direction={semantics.reversed ? 'rtl' : 'ltr'}
          doublePage={doubleActive}
          firstPageSingle={comicFirstPageSingle}
          spreadGap={comicSpreadGap}
        />
      ) : (
        <ComicScrollReader
          ref={readerRef}
          bookId={book.id}
          fileRevision={comicFileRevision}
          pageCount={pageCount}
          initialPage={pageIndex}
          zoom={zoomScale}
          pageGap={comicPageGap}
          widthMode={comicWidthMode}
          splitSpreads={comicSplitSpreads}
          panorama={comicPanorama}
          onPageChange={handlePageChange}
          onReachEnd={autoReadBlocksBoundary ? undefined : continuous.handleReachEnd}
          onReachStart={autoReadBlocksBoundary ? undefined : continuous.handleReachStart}
          /*
           * 自动阅读（REQ-23.1）：滚动动画时长要用「这一拍的间隔」算，
           * 动画状态又要回抛给顶栏的胶囊 —— 两个都是纯 UI 通道。
           */
          autoReadIntervalMs={autoRead.intervalMs}
          autoScrollActive={autoScrollActive}
          onAutoScrollEnd={handleAutoScrollEnd}
          onAutoScrollAnimating={setAutoAnimating}
        />
      )
    ) : (
      <ReaderUnsupportedPanel onBack={exit} />
    )
  )
}

