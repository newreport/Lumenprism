import { useEffect } from 'react'
import { isWebMode } from '@/lib/webMode'
import type { PdfPanelTab } from '@/reader/pdf/PdfSidePanel'
import type { ReaderHandle } from '@/reader/shared/types'
import type { ReaderNavTab } from './readerShellConstants'

type RightTab = 'display' | 'ocr' | 'enhance'

interface ReaderKeyboardOptions {
  moreOpen: boolean
  setMoreOpen: React.Dispatch<React.SetStateAction<boolean>>
  leftPanelOpen: boolean
  rightPanelOpen: boolean
  setLeftPanelOpen: React.Dispatch<React.SetStateAction<boolean>>
  setRightPanelOpen: React.Dispatch<React.SetStateAction<boolean>>
  pdfPanelRef: { current: PdfPanelTab | null }
  setPdfPanel: React.Dispatch<React.SetStateAction<PdfPanelTab | null>>
  bumpChrome: () => void
  fullScreenRef: { current: boolean }
  setFullScreen: React.Dispatch<React.SetStateAction<boolean>>
  exit: () => void
  chrome: boolean
  setChrome: React.Dispatch<React.SetStateAction<boolean>>
  isPdf: boolean
  toggleBookmarkAt: (pageIndex: number) => void
  pageIndexRef: { current: number }
  toggleFullScreen: () => void
  readerRef: { current: ReaderHandle | null }
  semanticsRef: { current: { rightStep: number; leftStep: number } }
  notifyUserAction: () => void
  setLeftTab: React.Dispatch<React.SetStateAction<ReaderNavTab>>
  setRightTab: React.Dispatch<React.SetStateAction<RightTab>>
  leftTab: ReaderNavTab
  rightTab: RightTab
}

/**
 * 全局键盘：Esc 逐层退出（更多菜单 → 面板 → PDF 面板 → 全屏 → 工具态 → 沉浸态 → 书架），
 * ←/→/空格翻页，F 全屏，B 书签，T/A 切换左右面板。
 * 从 ReaderShell.tsx 机械抽取；effect 依赖数组与原实现逐字一致。
 */
export function useReaderKeyboard(options: ReaderKeyboardOptions): void {
  const {
    moreOpen,
    setMoreOpen,
    leftPanelOpen,
    rightPanelOpen,
    setLeftPanelOpen,
    setRightPanelOpen,
    pdfPanelRef,
    setPdfPanel,
    bumpChrome,
    fullScreenRef,
    setFullScreen,
    exit,
    chrome,
    setChrome,
    isPdf,
    toggleBookmarkAt,
    pageIndexRef,
    toggleFullScreen,
    readerRef,
    semanticsRef,
    notifyUserAction,
    setLeftTab,
    setRightTab,
    leftTab,
    rightTab
  } = options


  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault()
        // 逐层退出（规格 4.11.1）：更多菜单 → 面板 → 全屏 → 工具态 → 沉浸态 → 书架
        if (moreOpen) {
          setMoreOpen(false)
          return
        }
        if (leftPanelOpen || rightPanelOpen) {
          setLeftPanelOpen(false)
          setRightPanelOpen(false)
          return
        }
        if (pdfPanelRef.current !== null) {
          setPdfPanel(null)
          bumpChrome()
          return
        }
        // 全屏下 Esc 只退全屏：读者想先回到窗口，而不是被直接踢回书架。
        // macOS 自己就把 Esc 绑成了退全屏，这里再切一次反而会重新进全屏。
        if (fullScreenRef.current) {
          if (isWebMode()) {
            // 浏览器里 Esc 退全屏由 fullscreenchange 推回来；这里只发退出指令。
            if (document.fullscreenElement !== null) void document.exitFullscreen().catch(() => undefined)
          } else if (window.reader.platform !== 'darwin') {
            void window.reader.window.toggleFullScreen().then(setFullScreen).catch(() => undefined)
          }
          return
        }
        if (chrome) {
          setChrome(false)
          return
        }
        exit()
        return
      }
      if (event.target instanceof HTMLInputElement) return
      if (event.key === 'f' || event.key === 'F') {
        if (event.ctrlKey || event.metaKey || event.altKey) return
        event.preventDefault()
        toggleFullScreen()
        return
      }
      // B：PDF 当前页加 / 移书签（对标 HomuraReader）
      if ((event.key === 'b' || event.key === 'B') && isPdf) {
        if (event.ctrlKey || event.metaKey || event.altKey) return
        event.preventDefault()
        toggleBookmarkAt(pageIndexRef.current)
        return
      }
      // 规格 7.7：T 左面板目录、A 右面板显示；再按一次收起
      if ((event.key === 't' || event.key === 'T') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        setMoreOpen(false)
        setChrome(true)
        if (isPdf) {
          setPdfPanel((current) => (current === 'outline' ? null : 'outline'))
        } else {
          setRightPanelOpen(false)
          setLeftTab('toc')
          setLeftPanelOpen((value) => (leftTab === 'toc' ? !value : true))
        }
        return
      }
      if ((event.key === 'a' || event.key === 'A') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        setMoreOpen(false)
        setChrome(true)
        if (isPdf) {
          readerRef.current?.togglePanel?.('right')
        } else {
          setLeftPanelOpen(false)
          setRightTab('display')
          setRightPanelOpen((value) => (rightTab === 'display' ? !value : true))
        }
        return
      }
      // WP-D：翻页键只在阅读器前台、未锁屏、无打开面板/弹层、焦点不在输入控件、
      // 无修饰键、非长按重复时响应；否则放行（让面板滚动 / 输入框正常工作）。
      const turnTarget = event.target as HTMLElement | null
      const turnEditable =
        turnTarget instanceof HTMLTextAreaElement ||
        turnTarget instanceof HTMLSelectElement ||
        turnTarget?.isContentEditable === true
      const turnBlocked =
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        document.hidden ||
        !document.hasFocus() ||
        document.querySelector('[data-testid="app-lock-screen"]') !== null ||
        leftPanelOpen ||
        rightPanelOpen ||
        moreOpen ||
        pdfPanelRef.current !== null ||
        turnEditable
      if (turnBlocked) return

      // rtl 下语义整体反转：→ 是「上一页」（REQ-06.5）。
      // 翻页内核的 next/prev 永远按**阅读顺序**定义，所以这里做一次映射。
      if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.code === 'Space') {
        event.preventDefault()
        // 手动翻页 ⇒ 自动阅读立即暂停（且不自动恢复）
        notifyUserAction()
        if (semanticsRef.current.rightStep > 0) readerRef.current?.next()
        else readerRef.current?.prev()
        bumpChrome()
        return
      }
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault()
        notifyUserAction()
        if (semanticsRef.current.leftStep > 0) readerRef.current?.next()
        else readerRef.current?.prev()
        bumpChrome()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    notifyUserAction,
    bumpChrome,
    exit,
    isPdf,
    setFullScreen,
    toggleBookmarkAt,
    toggleFullScreen,
    chrome,
    moreOpen,
    leftPanelOpen,
    rightPanelOpen,
    leftTab,
    rightTab
  ])
}

