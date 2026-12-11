import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/store/appStore'

export interface ShelfScroller {
  scrollerRef: React.RefObject<HTMLDivElement>
  /**
   * 页头是否已收缩。
   *
   * 滚动路径上**不再逐帧 setState**：只有真的越过阈值那一刻才提交一次，
   * 一次滚动手势通常只提交 0–2 次。高度与标题字号都由这一个布尔量决定。
   */
  collapsed: boolean
  /** 「回到顶部」按钮：显隐由滚动回调直接写属性，不进 React 状态 */
  backToTopRef: React.RefObject<HTMLButtonElement>
  scrollToTop: () => void
  handleShelfWheel: (event: React.WheelEvent<HTMLDivElement>) => void
  handleShelfScroll: (event: React.UIEvent<HTMLDivElement>) => void
}

/** 往下滚过这个位置页头收起 */
const COLLAPSE_AT = 28
/** 往回滚到这个位置以下页头才展开：留 16px 迟滞，避免在阈值上反复横跳 */
const RESTORE_AT = 12
/** 滚动条停止滚动后多久隐去 */
const SCROLLBAR_HIDE_MS = 800
/** 滚动停下后多久把位置写回 store（只在停下时写一次） */
const PERSIST_DELAY_MS = 240
/** 滚过一屏多才出现「回到顶部」，避免刚滚就看到一个用不上的按钮 */
const BACK_TO_TOP_AT = 720

/**
 * 书库滚动。
 *
 * 三条状态各走各的通道，都刻意避开「每帧一次 React 提交」：
 *
 * - **页头收缩**：只在跨越阈值时 `setCollapsed`，带 16px 迟滞；
 * - **滚动条显形**：直接写 `data-scrolling` 属性（一次手势只写两次 DOM）；
 * - **滚动位置**：rAF 合并，停手 240ms 后才写回 store —— store 只在重新挂载时读它。
 *
 * 旧实现每帧 `setShelfScrollTop` + `setHeaderScrollTop`，等于让 670 行的
 * LibraryWorkspace 及其整棵书架子树在 120Hz 下逐帧重渲染，再叠一次页头高度变化的重排。
 */
export function useShelfScroller(): ShelfScroller {
  const shelfCardScale = useAppStore((state) => state.shelfCardScale)
  const setShelfCardScale = useAppStore((state) => state.setBookCardScale)
  const setShelfScrollTop = useAppStore((state) => state.setShelfScrollTop)
  const [collapsed, setCollapsed] = useState(false)
  const collapsedRef = useRef(false)
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const backToTopRef = useRef<HTMLButtonElement | null>(null)
  const backToTopShown = useRef(false)
  const scrollTimer = useRef<number | null>(null)
  const persistTimer = useRef<number | null>(null)
  /** 待提交的 scrollTop + 已排队的 rAF：滚动事件可能 120Hz，按帧合并一次 */
  const pendingScrollTop = useRef(0)
  const scrollFrame = useRef<number | null>(null)

  /** 回到顶部按钮的显隐：只写属性，跨过阈值时写一次 */
  const syncBackToTop = useCallback((top: number): void => {
    const next = top >= BACK_TO_TOP_AT
    if (next === backToTopShown.current) return
    backToTopShown.current = next
    const button = backToTopRef.current
    if (button === null) return
    if (next) button.removeAttribute('data-hidden')
    else button.setAttribute('data-hidden', 'true')
  }, [])

  const scrollToTop = useCallback((): void => {
    scrollerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  /**
   * 滚动条显形：属性只在「开始滚」与「停手」两个时刻写。
   * 定时器存在 = 属性已经是 true，所以滚动途中不再碰 DOM。
   */
  const markScrolling = useCallback((element: HTMLElement): void => {
    if (scrollTimer.current === null) element.dataset.scrolling = 'true'
    else window.clearTimeout(scrollTimer.current)
    scrollTimer.current = window.setTimeout(() => {
      scrollTimer.current = null
      element.dataset.scrolling = 'false'
    }, SCROLLBAR_HIDE_MS)
  }, [])

  const handleShelfWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        const next = shelfCardScale + (event.deltaY > 0 ? -5 : 5)
        setShelfCardScale(Math.max(50, Math.min(200, next)))
        return
      }
      markScrolling(event.currentTarget)
    },
    [markScrolling, shelfCardScale, setShelfCardScale]
  )

  const handleShelfScroll = useCallback(
    (event: React.UIEvent<HTMLDivElement>) => {
      const element = event.currentTarget
      pendingScrollTop.current = element.scrollTop
      markScrolling(element)
      if (scrollFrame.current !== null) return
      scrollFrame.current = window.requestAnimationFrame(() => {
        scrollFrame.current = null
        const top = pendingScrollTop.current
        // 迟滞阈值：越过才提交，一次滚动最多提交两次（收起 + 展开）
        const next = collapsedRef.current ? top > RESTORE_AT : top >= COLLAPSE_AT
        if (next !== collapsedRef.current) {
          collapsedRef.current = next
          setCollapsed(next)
        }
        syncBackToTop(top)
        // 位置只在停手后写回 store：滚动途中不惊动任何订阅者
        if (persistTimer.current !== null) window.clearTimeout(persistTimer.current)
        persistTimer.current = window.setTimeout(() => {
          persistTimer.current = null
          setShelfScrollTop(pendingScrollTop.current)
        }, PERSIST_DELAY_MS)
      })
    },
    [markScrolling, setShelfScrollTop, syncBackToTop]
  )

  useEffect(() => {
    return () => {
      if (scrollTimer.current !== null) window.clearTimeout(scrollTimer.current)
      if (scrollFrame.current !== null) window.cancelAnimationFrame(scrollFrame.current)
      if (persistTimer.current !== null) {
        window.clearTimeout(persistTimer.current)
        // 卸载前把最后位置落盘，否则从别的页面回来会丢滚动位置
        setShelfScrollTop(pendingScrollTop.current)
      }
    }
  }, [setShelfScrollTop])

  useEffect(() => {
    const element = scrollerRef.current
    if (!element) return
    element.dataset.scrolling = 'false'
    const top = useAppStore.getState().shelfScrollTop
    if (top <= 0) return
    // 恢复位置后按同一套阈值决定页头初始是展开还是收起
    collapsedRef.current = top >= COLLAPSE_AT
    setCollapsed(collapsedRef.current)
    syncBackToTop(top)
    requestAnimationFrame(() => {
      element.scrollTop = top
    })
  }, [syncBackToTop])

  return { scrollerRef, collapsed, backToTopRef, scrollToTop, handleShelfWheel, handleShelfScroll }
}
