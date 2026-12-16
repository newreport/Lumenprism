import { useCallback, useRef } from 'react'
import { directionSemantics, tapZoneAction } from '@reader/core'
import { useTouchGestures } from '@/reader/shared/useTouchGestures'
import type { ReaderHandle } from '@/reader/shared/types'
import type { PdfPanelTab } from '@/reader/pdf/PdfSidePanel'
import type { ReadingSession } from '@/store/appStore'
import { ZOOM_MAX_PERCENT } from './readerShellConstants'

interface ReaderPointerGesturesOptions {
  touchLayout: boolean
  semantics: ReturnType<typeof directionSemantics>
  readerRef: { current: ReaderHandle | null }
  contentRef: { current: HTMLDivElement | null }
  zoomPercentRef: { current: number }
  notifyUserAction: () => void
  bumpChrome: () => void
  exit: () => void
  openFormat: ReadingSession['open']['format']
  leftPanelOpen: boolean
  rightPanelOpen: boolean
  moreOpen: boolean
  pinnedRight: boolean
  setLeftPanelOpen: React.Dispatch<React.SetStateAction<boolean>>
  setRightPanelOpen: React.Dispatch<React.SetStateAction<boolean>>
  setMoreOpen: React.Dispatch<React.SetStateAction<boolean>>
  setChrome: React.Dispatch<React.SetStateAction<boolean>>
  pdfPanelRef: { current: PdfPanelTab | null }
  setPdfPanel: React.Dispatch<React.SetStateAction<PdfPanelTab | null>>
  applyZoomPercent: (next: number) => void
  persistZoomNow: () => void
}

/**
 * 点击分区（左右翻页 / 中间唤出工具条）、左缘侧滑退出、触控手势
 * （滑动 / 双击 / 捏合）与浏览器补发 click 吞掉。
 * 从 ReaderShell.tsx 机械抽取；useCallback 依赖数组与原实现逐字一致。
 */
export function useReaderPointerGestures(options: ReaderPointerGesturesOptions) {
  const {
    touchLayout,
    semantics,
    readerRef,
    contentRef,
    zoomPercentRef,
    notifyUserAction,
    bumpChrome,
    exit,
    openFormat,
    leftPanelOpen,
    rightPanelOpen,
    moreOpen,
    pinnedRight,
    setLeftPanelOpen,
    setRightPanelOpen,
    setMoreOpen,
    setChrome,
    pdfPanelRef,
    setPdfPanel,
    applyZoomPercent,
    persistZoomNow
  } = options


  /* ---------- 点击分区：左右翻页，中间切换工具条 ---------- */
  /**
   * 坐标版点击分区：鼠标 click 与触控手势的延迟单击共用同一份判定。
   * target 用于识别面板 / PDF 浮层内的点击（它们冒泡到正文容器）。
   */
  const handleTapAt = useCallback(
    (clientX: number, clientY: number, target: EventTarget | null) => {
      const selection = window.getSelection()?.toString() ?? ''
      if (selection.length > 0) return
      /*
       * 从左右停靠面板里冒上来的点击不算「点了正文」。
       *
       * 面板 DOM 挂在正文容器里面（它需要拿到文档对象），点目录项 / 缩略图
       * 会一路冒到这里；按坐标算它落在左缘 → 被当成「上一页」，结果点一下
       * 目录先跳目标页、紧接着又被翻回去一页。凡是面板内的点击都直接忽略。
       */
      if (
        target instanceof Element &&
        (target.closest('[data-lp-reader-panel]') !== null ||
          target.closest('[data-pdf-overlay]') !== null)
      ) {
        return
      }
      /*
       * 面板 / 更多菜单开着时，点正文只负责收起它们。
       * 规格 4.11.1：有面板时点画面不翻页，避免「关面板顺手翻一页」。
       * 触控档面板是底部抽屉（不挤压正文），图钉不再决定是否保留右面板：
       * 抽屉关闭即收起；桌面 expanded 仍由 pinnedRight 决定。
       */
      if (leftPanelOpen || rightPanelOpen || moreOpen) {
        setLeftPanelOpen(false)
        if (!pinnedRight || touchLayout) setRightPanelOpen(false)
        setMoreOpen(false)
        bumpChrome()
        return
      }
      // PDF 侧栏开着时，点正文中间只收面板（同上：不要顺手翻页）
      if (pdfPanelRef.current !== null) {
        const rectForPanel = contentRef.current?.getBoundingClientRect()
        if (rectForPanel) {
          const ratioForPanel = (clientX - rectForPanel.left) / Math.max(1, rectForPanel.width)
          if (tapZoneAction(ratioForPanel, semantics.rightStep) === 'toggle') {
            setPdfPanel(null)
            bumpChrome()
            return
          }
        }
      }
      const rect = contentRef.current?.getBoundingClientRect()
      if (!rect || rect.width <= 0) return
      const ratio = (clientX - rect.left) / rect.width
      // 左右各 30% 翻页、中间 40% 叫出工具条（规则在 core 的 tapZoneAction）；
      // rtl 下左右分区语义反转（REQ-06.5）由 rightStep 体现。
      const action = tapZoneAction(ratio, semantics.rightStep)
      if (action === 'next' || action === 'prev') {
        if (action === 'next') readerRef.current?.next()
        else readerRef.current?.prev()
        notifyUserAction()
        bumpChrome()
      } else {
        setChrome((value) => {
          const next = !value
          if (next) bumpChrome()
          return next
        })
      }
    },
    [
      notifyUserAction,
      bumpChrome,
      semantics,
      leftPanelOpen,
      rightPanelOpen,
      moreOpen,
      pinnedRight,
      touchLayout
    ]
  )

  /* ---------- 触控手势（compact/medium；expanded 下 hook 内部全部 no-op） ---------- */
  const pinchStartZoomRef = useRef<number | null>(null)

  /*
   * 左缘侧滑退出阅读器（手机外壳契约）：
   * 从屏幕左缘 ≤24px 起手、水平位移 >80px 且横向占优（|dx| > |dy|）才触发。
   * 阈值比 useTouchGestures 的 24px/48px 更严格，所以单独用 capture 指针事件
   * 记账；触发后用 edgeBackConsumedRef 吞掉同一次抬手可能补发的翻页 swipe。
   * 面板打开时遮罩盖住正文，指针事件到不了这里，天然满足「先关面板不翻页」。
   */
  const edgeBackTrackRef = useRef<{
    id: number
    startX: number
    startY: number
    fired: boolean
  } | null>(null)
  const edgeBackConsumedRef = useRef(false)

  const handleEdgeBackPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!touchLayout) return
      edgeBackConsumedRef.current = false
      // 落在按钮 / 输入 / 面板 / PDF 浮层上的起手不参与退出手势，
      // 与 useTouchGestures 的忽略选择器保持一致。
      const target = event.target instanceof Element ? event.target : null
      if (
        target?.closest(
          'button, a, input, textarea, select, [data-lp-reader-panel], [data-pdf-overlay]'
        ) !== null
      ) {
        return
      }
      const rect = contentRef.current?.getBoundingClientRect()
      if (!rect) return
      // 左缘 ≤24px 起手（内容区在手机树吃满宽度，rect.left 即屏幕左缘）。
      if (event.clientX - rect.left > 24) return
      edgeBackTrackRef.current = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        fired: false
      }
    },
    [touchLayout]
  )

  const handleEdgeBackPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const track = edgeBackTrackRef.current
      if (track === null || track.id !== event.pointerId || track.fired) return
      const dx = event.clientX - track.startX
      const dy = event.clientY - track.startY
      // 水平位移 >80px 且横向占优（|dx| > |dy|），纵向滚动不误触退出。
      if (dx > 80 && Math.abs(dx) > Math.abs(dy)) {
        track.fired = true
        edgeBackConsumedRef.current = true
        // 阻止同一次 move 继续进手势 hook 的方向锁定 / 边缘判定。
        event.stopPropagation()
        exit()
      }
    },
    [exit]
  )

  const handleEdgeBackPointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (edgeBackTrackRef.current?.id === event.pointerId) {
      edgeBackTrackRef.current = null
    }
  }, [])

  const touchGestures = useTouchGestures({
    horizontal: semantics.horizontal,
    doubleTap: true,
    edgeSwipe: true,
    onSwipeLeft: (x, y) => {
      // 左缘退出已在 move 阶段触发：吞掉抬手补发的翻页。
      if (edgeBackConsumedRef.current) return
      // 横向翻页器自带跟手拖拽（位移 / 甩动 / 回弹），这里不重复翻页。
      const target = document.elementFromPoint(x, y)
      if (target?.closest('[data-lp-comic-pager]')) return
      // 缩放态下横滑交给阅读器自身平移，不触发翻页。
      if (zoomPercentRef.current > 100) return
      notifyUserAction()
      // rtl 下物理滑动方向与阅读顺序相反（与点击分区同一套 rightStep 语义）。
      if (semantics.rightStep > 0) readerRef.current?.next()
      else readerRef.current?.prev()
      bumpChrome()
    },
    onSwipeRight: (x, y) => {
      if (edgeBackConsumedRef.current) return
      const target = document.elementFromPoint(x, y)
      if (target?.closest('[data-lp-comic-pager]')) return
      if (zoomPercentRef.current > 100) return
      notifyUserAction()
      if (semantics.rightStep > 0) readerRef.current?.prev()
      else readerRef.current?.next()
      bumpChrome()
    },
    onTap: (x, y) => {
      handleTapAt(x, y, document.elementFromPoint(x, y))
    },
    onDoubleTap: () => {
      // 双击放大到 200%，再双击还原 100%（与底栏缩放同一套整数百分比状态）。
      const current = zoomPercentRef.current
      applyZoomPercent(current >= 150 ? 100 : ZOOM_MAX_PERCENT)
      persistZoomNow()
      bumpChrome()
    },
    onPinchStart: () => {
      pinchStartZoomRef.current = zoomPercentRef.current
    },
    onPinch: (scale) => {
      const start = pinchStartZoomRef.current ?? zoomPercentRef.current
      applyZoomPercent(Math.round(start * scale))
    },
    onPinchEnd: () => {
      pinchStartZoomRef.current = null
      persistZoomNow()
    },
    onEdgeSwipeLeft: () => {
      // 左缘侧滑已改为「退出阅读器」（见 handleEdgeBackPointerMove，
      // 仅最左 12% + 120px 位移）。目录 / 标注改由顶栏「⋯」菜单直达。
    },
    onEdgeSwipeRight: () => {
      // 右缘左滑：开右面板（漫画显示 / PDF 显示）。
      setMoreOpen(false)
      setLeftPanelOpen(false)
      setChrome(true)
      if (openFormat === 'pdf') readerRef.current?.togglePanel?.('right')
      else setRightPanelOpen(true)
    }
  })

  const handleContentClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      // 触控档的单击由 useTouchGestures 延迟派发；浏览器补发的 click 在这里吞掉，
      // 避免「延迟 onTap + 原生 click」翻两页。expanded 下 consumeClick 恒为 false。
      if (touchGestures.consumeClick()) return
      handleTapAt(event.clientX, event.clientY, event.target)
    },
    [handleTapAt, touchGestures]
  )
  return {
    handleContentClick,
    touchGestures,
    handleEdgeBackPointerDown,
    handleEdgeBackPointerMove,
    handleEdgeBackPointerUp
  }
}

