import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { t } from '@/lib/i18n'
import { IconButton } from '@/ui'
import type { ReadingSession } from '@/store/appStore'
import type { Annotation } from '@reader/core'
import { directionSemantics } from '@reader/core'
import type { PdfPanelTab } from '@/reader/pdf/PdfSidePanel'
import type { ReaderHandle } from '@/reader/shared/types'
import { useTouchGestures } from '@/reader/shared/useTouchGestures'
import { EdgeHintBar, useContinuousReading } from '@/reader/shared/useContinuousReading'
import { PageNoteDialog } from '@/reader/shared/PageNoteDialog'
import { PdfTabsBar } from '@/reader/pdf/PdfTabsBar'
import { ReaderTopBar } from './ReaderTopBar'
import { ReaderHudBar } from './ReaderHudBar'
import {
  ReaderBottomBar,
  ReaderMobileBottomAction,
  ReaderMobileBottomActions
} from './ReaderBottomBar'
import { ReaderPanelHost } from './ReaderPanelHost'
import { READER_NAV_OPTIONS, type ReaderNavTab } from './readerShellConstants'
import { comicRightTabs, type ComicRightTab } from './ReaderComicRightPanel'

interface ReaderShellViewProps {
  session: ReadingSession
  readerMenu: string
  chrome: boolean
  touchLayout: boolean
  pageCount: number
  pageIndex: number
  percent: number
  pdfPanel: PdfPanelTab | null
  leftPanelOpen: boolean
  rightPanelOpen: boolean
  moreOpen: boolean
  pinnedRight: boolean
  toolSheetOpen: boolean
  hintVisible: boolean
  pageNoteOpen: boolean
  leftTab: ReaderNavTab
  rightTab: ComicRightTab
  readerRef: React.MutableRefObject<ReaderHandle | null>
  contentRef: React.MutableRefObject<HTMLDivElement | null>
  semantics: ReturnType<typeof directionSemantics>
  continuous: ReturnType<typeof useContinuousReading>
  pageNotes: Annotation[]
  body: ReactNode
  comicNavBody: ReactNode
  comicRightBody: ReactNode
  topExtra: ReactNode
  moreMenu: ReactNode
  autoReadControl: ReactNode
  pageIndicator: ReactNode
  progressSlider: ReactNode
  zoomControl: ReactNode
  mobileDrawer: ReactNode
  handleContentClick: (event: React.MouseEvent<HTMLDivElement>) => void
  touchGestures: ReturnType<typeof useTouchGestures>
  handleEdgeBackPointerDown: React.PointerEventHandler<HTMLDivElement>
  handleEdgeBackPointerMove: React.PointerEventHandler<HTMLDivElement>
  handleEdgeBackPointerUp: React.PointerEventHandler<HTMLDivElement>
  bumpChrome: () => void
  exit: () => void
  saveNow: () => Promise<void>
  turnPage: (direction: 'prev' | 'next') => void
  handleBottomToc: () => void
  handleBottomDisplay: () => void
  handleBottomAnnotations: () => void
  setMoreOpen: React.Dispatch<React.SetStateAction<boolean>>
  setRightPanelOpen: React.Dispatch<React.SetStateAction<boolean>>
  setLeftPanelOpen: React.Dispatch<React.SetStateAction<boolean>>
  setChrome: React.Dispatch<React.SetStateAction<boolean>>
  setPdfPanel: React.Dispatch<React.SetStateAction<PdfPanelTab | null>>
  setLeftTab: React.Dispatch<React.SetStateAction<ReaderNavTab>>
  setRightTab: React.Dispatch<React.SetStateAction<ComicRightTab>>
  setPinnedRight: React.Dispatch<React.SetStateAction<boolean>>
  setToolSheetOpen: React.Dispatch<React.SetStateAction<boolean>>
  setPageNoteOpen: React.Dispatch<React.SetStateAction<boolean>>
  setPageNotes: React.Dispatch<React.SetStateAction<Annotation[]>>
}

/**
 * ReaderShell 根节点内部的全部 chrome / 面板 / 正文 / 提示 / 对话框。
 * 纯展示组件：所有状态与回调由 ReaderShell 提供，DOM 结构、data 属性、
 * 事件顺序与条件渲染与原内联 JSX 完全一致（Fragment 不增加 DOM）。
 */
export function ReaderShellView(props: ReaderShellViewProps): JSX.Element {
  const {
    session,
    readerMenu,
    chrome,
    touchLayout,
    pageCount,
    pageIndex,
    percent,
    pdfPanel,
    leftPanelOpen,
    rightPanelOpen,
    moreOpen,
    pinnedRight,
    toolSheetOpen,
    hintVisible,
    pageNoteOpen,
    leftTab,
    rightTab,
    readerRef,
    contentRef,
    semantics,
    continuous,
    pageNotes,
    body,
    comicNavBody,
    comicRightBody,
    topExtra,
    moreMenu,
    autoReadControl,
    pageIndicator,
    progressSlider,
    zoomControl,
    mobileDrawer,
    handleContentClick,
    touchGestures,
    handleEdgeBackPointerDown,
    handleEdgeBackPointerMove,
    handleEdgeBackPointerUp,
    bumpChrome,
    exit,
    saveNow,
    turnPage,
    handleBottomToc,
    handleBottomDisplay,
    handleBottomAnnotations,
    setMoreOpen,
    setRightPanelOpen,
    setLeftPanelOpen,
    setChrome,
    setPdfPanel,
    setLeftTab,
    setRightTab,
    setPinnedRight,
    setToolSheetOpen,
    setPageNoteOpen,
    setPageNotes
  } = props
  const { book, open } = session

  return (
    <>
      {readerMenu === 'hud' ? null : (
      <ReaderTopBar
        className={cn(!chrome && !touchLayout && 'hidden')}
        title={book.title}
        subtitle={
          pageCount > 0
            ? `${pageIndex + 1} / ${pageCount} · ${percent}%`
            : t('reader.loading')
        }
        onBack={exit}
        backLabel={t('shelf.title')}
        bookId={book.id}
        leftLabel={open.format === 'pdf' ? t('reader.panel.toc') : t('reader.panel.thumbnails')}
        rightLabel={open.format === 'pdf' ? t('reader.panel.display') : t('reader.settings')}
        leftActive={open.format === 'pdf' ? pdfPanel !== null : leftPanelOpen}
        rightActive={open.format === 'pdf' ? false : rightPanelOpen}
        onToggleLeft={() => {
          setMoreOpen(false)
          setRightPanelOpen(false)
          setChrome(true)
          if (open.format === 'pdf') {
            setPdfPanel((current) => (current === 'outline' ? null : 'outline'))
          } else {
            setLeftPanelOpen((value) => !value)
          }
        }}
        onToggleRight={() => {
          setMoreOpen(false)
          setLeftPanelOpen(false)
          setChrome(true)
          if (open.format === 'pdf') {
            readerRef.current?.togglePanel?.('right')
          } else {
            setRightPanelOpen((value) => !value)
          }
        }}
        moreOpen={moreOpen}
        moreLabel={t('reader.more')}
        onToggleMore={
          /*
           * 第十四批：触控档**任何格式都没有「⋯」**（用户：所有界面右上角的更多操作都删掉）。
           * 原来菜单里的目录 / 显示 / 标注 / 方向 / 自动阅读 / 缩放，改由底栏第一行的
           * `ReaderTouchToolRow` 常驻渲染，所以顶栏这个锚点只在桌面档存在。
           */
          touchLayout
            ? undefined
            : open.kind === 'comic'
              ? undefined
              : () => {
                  setLeftPanelOpen(false)
                  setRightPanelOpen(false)
                  setChrome(true)
                  setMoreOpen((value) => !value)
                }
        }
        extra={topExtra}
        more={moreMenu}
      />
      )}


      {open.format === 'pdf' ? (
        <PdfTabsBar bookId={book.id} chrome={chrome} saveNow={saveNow} onExit={exit} />
      ) : null}

      <div className="flex min-h-0 flex-1">
        {open.kind === 'comic' && leftPanelOpen ? (
          <ReaderPanelHost<ReaderNavTab>
            side="left"
            title={t('reader.panel.toc')}
            closeLabel={t('reader.panel.collapse')}
            onClose={() => setLeftPanelOpen(false)}
            testId="reader-left-panel"
            tabs={READER_NAV_OPTIONS}
            activeTab={leftTab}
            onTabChange={(key) => {
              setLeftTab(key)
              bumpChrome()
            }}
            scroll={leftTab !== 'thumbs'}
            footer={
              <span data-testid="reader-left-footer">
                {t('reader.panel.progress', { PERCENT: Math.round(((pageIndex + 1) / Math.max(1, pageCount)) * 100), READ: pageIndex + 1, TOTAL: pageCount })}
              </span>
            }
          >
            {comicNavBody}
          </ReaderPanelHost>
        ) : null}

        <div
          ref={contentRef}
          data-lp-reader-content
          onClick={handleContentClick}
          {...(touchLayout ? touchGestures.bind : {})}
          {...(touchLayout
            ? {
                onPointerDownCapture: handleEdgeBackPointerDown,
                onPointerMoveCapture: handleEdgeBackPointerMove,
                onPointerUpCapture: handleEdgeBackPointerUp,
                onPointerCancelCapture: handleEdgeBackPointerUp
              }
            : {})}
          style={
            touchLayout
              ? { touchAction: semantics.horizontal ? 'none' : 'pan-y' }
              : undefined
          }
          className={cn(
            'relative min-h-0 flex-1 overflow-hidden',
          )}
        >
          {body}
        </div>

        {open.kind === 'comic' && rightPanelOpen ? (
          <ReaderPanelHost<'display' | 'ocr' | 'enhance'>
            side="right"
            title={t('reader.settings')}
            closeLabel={t('reader.panel.collapse')}
            onClose={() => setRightPanelOpen(false)}
            testId="reader-right-panel"
            tabs={comicRightTabs}
            activeTab={rightTab}
            onTabChange={setRightTab}
            pinned={pinnedRight}
            pinLabel={pinnedRight ? t('reader.panel.unpin') : t('reader.panel.pin')}
            onTogglePin={() => setPinnedRight((value) => !value)}
          >
            {comicRightBody}
          </ReaderPanelHost>
        ) : null}
      </div>

      {readerMenu === 'hud' ? (
        <ReaderHudBar
          className={cn(!chrome && !touchLayout && 'hidden')}
          title={book.title}
          subtitle={
            pageCount > 0
              ? `${pageIndex + 1} / ${pageCount} · ${percent}%`
              : t('reader.loading')
          }
          onBack={exit}
          backLabel={t('shelf.title')}
          bookId={book.id}
          leftLabel={open.format === 'pdf' ? t('reader.panel.toc') : t('reader.panel.thumbnails')}
          rightLabel={open.format === 'pdf' ? t('reader.panel.display') : t('reader.settings')}
          leftActive={open.format === 'pdf' ? pdfPanel !== null : leftPanelOpen}
          rightActive={open.format === 'pdf' ? false : rightPanelOpen}
          onToggleLeft={() => {
            setMoreOpen(false)
            setRightPanelOpen(false)
            setChrome(true)
            if (open.format === 'pdf') {
              setPdfPanel((current) => (current === 'outline' ? null : 'outline'))
            } else {
              setLeftPanelOpen((value) => !value)
            }
          }}
          onToggleRight={() => {
            setMoreOpen(false)
            setLeftPanelOpen(false)
            setChrome(true)
            if (open.format === 'pdf') {
              readerRef.current?.togglePanel?.('right')
            } else {
              setRightPanelOpen((value) => !value)
            }
          }}
          moreOpen={moreOpen}
          moreLabel={t('reader.more')}
          onToggleMore={
            // 第十四批：触控档无「⋯」；桌面 HUD 档保留（漫画本来就没有）。
            touchLayout || open.kind === 'comic'
              ? undefined
              : () => {
                  setLeftPanelOpen(false)
                  setRightPanelOpen(false)
                  setChrome(true)
                  setMoreOpen((value) => !value)
                }
          }
          more={moreMenu}
          extra={topExtra}
          autoRead={autoReadControl}
          pageIndicator={pageIndicator}
          progressSlider={progressSlider}
          zoomControl={zoomControl}
          onPrevPage={() => turnPage('prev')}
          onNextPage={() => turnPage('next')}
          reversed={semantics.reversed}
        />
      ) : (
      <ReaderBottomBar
        className={cn(!chrome && !touchLayout && 'hidden')}
        stacked={touchLayout}
      >
          {/* 桌面档：自动阅读 + 页码 + 进度 + 缩放，顺序与 DOM 都不变。
              触控档：第一行是目录 / 显示 / 标注 / 更多，更多打开底部抽屉；
              第二行只保留进度条，页码由顶栏副标题唯一展示。 */}
          {touchLayout ? (
            <>
              <ReaderMobileBottomActions>
                <ReaderMobileBottomAction
                  testId="reader-compact-toc"
                  label={t('reader.panel.toc')}
                  icon="list"
                  active={leftPanelOpen && leftTab === 'toc'}
                  onClick={handleBottomToc}
                />
                <ReaderMobileBottomAction
                  testId="reader-compact-display"
                  label={t('reader.panel.display')}
                  icon="sliders"
                  active={rightPanelOpen}
                  onClick={handleBottomDisplay}
                />
                <ReaderMobileBottomAction
                  testId="reader-compact-annotations"
                  label={t('reader.panel.notes')}
                  icon="note"
                  active={leftPanelOpen && leftTab === 'notes'}
                  onClick={handleBottomAnnotations}
                />
                <IconButton
                  icon="more"
                  label={t('reader.more')}
                  title={t('reader.more')}
                  variant="solid"
                  active={toolSheetOpen}
                  aria-expanded={toolSheetOpen}
                  aria-controls="reader-mobile-drawer"
                  data-testid="reader-tool-sheet-toggle"
                  data-lp-reader-drawer-toggle="true"
                  onClick={() => setToolSheetOpen((value) => !value)}
                />
              </ReaderMobileBottomActions>
              {mobileDrawer}
            </>
          ) : (
            autoReadControl
          )}
          {touchLayout ? (
            progressSlider
          ) : (
            <>
              {pageIndicator}
              {progressSlider}
              {zoomControl}
            </>
          )}
      </ReaderBottomBar>
      )}


      <div
        data-lp-reader-hint={touchLayout ? 'touch' : 'desktop'}
        className={cn(
          'pointer-events-none absolute inset-x-0 z-20 flex justify-center px-6',
          touchLayout ? 'lp-v17-reader-hint-touch' : readerMenu === 'hud' ? 'bottom-16' : 'bottom-14',
          'lp-reader-toolbar-fade transition-opacity',
          hintVisible ? 'opacity-100' : 'opacity-0'
        )}
        aria-hidden={!hintVisible}
      >
        <p className="rounded-pill border-2 border-ink-900 bg-surface px-3 py-1 text-caption font-semibold leading-none text-ink-700 shadow-hard-sm">
          {touchLayout
            ? semantics.horizontal
              ? t('reader.hint.touch')
              : t('reader.hint.touch-ttb')
            : open.format === 'pdf'
              ? t('reader.hint.ttb')
              : semantics.reversed
                ? t('reader.hint.rtl')
                : semantics.horizontal
                  ? t('reader.hint.ltr')
                  : t('reader.hint.ttb-short')}
        </p>
      </div>

      {/* 跨书连续的边界提示（REQ-05.5 / 05.8） */}
      <EdgeHintBar
        hint={continuous.edgeHint}
        onContinue={(direction) => continuous.continueWholeQueue(direction)}
      />

      {pageNoteOpen && open.kind === 'comic' ? (
        <PageNoteDialog
          bookId={book.id}
          pageIndex={pageIndex}
          pageLabel={String(pageIndex + 1)}
          existing={pageNotes.find((item) => item.pageIndex === pageIndex)}
          onClose={() => setPageNoteOpen(false)}
          onSaved={(saved) =>
            setPageNotes((previous) => [
              ...previous.filter((item) => item.id !== saved.id),
              saved
            ])
          }
        />
      ) : null}
    </>
  )
}
