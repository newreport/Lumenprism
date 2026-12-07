import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/store/appStore'

export interface ShelfScroller {
  scrollerRef: React.RefObject<HTMLDivElement>
  scrollActive: boolean
  headerScrollTop: number
  handleShelfWheel: (event: React.WheelEvent<HTMLDivElement>) => void
  handleShelfScroll: (event: React.UIEvent<HTMLDivElement>) => void
}

/** 书库滚动：Ctrl+滚轮缩放卡片、滚动时显示滚动条、离开再回来恢复位置、顶栏收缩值。 */
export function useShelfScroller(): ShelfScroller {
  const shelfCardScale = useAppStore((state) => state.shelfCardScale)
  const setShelfCardScale = useAppStore((state) => state.setBookCardScale)
  const setShelfScrollTop = useAppStore((state) => state.setShelfScrollTop)
  const [scrollActive, setScrollActive] = useState(false)
  const [headerScrollTop, setHeaderScrollTop] = useState(0)
  const scrollTimer = useRef<number | null>(null)
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  /** 待提交的 scrollTop + 已排队的 rAF：滚动事件可能 120Hz，按帧合并一次 */
  const pendingScrollTop = useRef(0)
  const scrollFrame = useRef<number | null>(null)

  const handleShelfWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        const next = shelfCardScale + (event.deltaY > 0 ? -5 : 5)
        setShelfCardScale(Math.max(50, Math.min(200, next)))
        return
      }
      setScrollActive(true)
      if (scrollTimer.current !== null) window.clearTimeout(scrollTimer.current)
      scrollTimer.current = window.setTimeout(() => setScrollActive(false), 800)
    },
    [shelfCardScale, setShelfCardScale]
  )

  const handleShelfScroll = useCallback(
    (event: React.UIEvent<HTMLDivElement>) => {
      pendingScrollTop.current = event.currentTarget.scrollTop
      if (scrollFrame.current !== null) return
      scrollFrame.current = window.requestAnimationFrame(() => {
        scrollFrame.current = null
        const top = pendingScrollTop.current
        // 一帧只写一次：全局 store + 顶栏收缩值
        setShelfScrollTop(top)
        setHeaderScrollTop(top)
      })
    },
    [setShelfScrollTop]
  )

  useEffect(() => {
    return () => {
      if (scrollTimer.current !== null) window.clearTimeout(scrollTimer.current)
      if (scrollFrame.current !== null) window.cancelAnimationFrame(scrollFrame.current)
    }
  }, [])

  useEffect(() => {
    const element = scrollerRef.current
    if (!element) return
    const top = useAppStore.getState().shelfScrollTop
    if (top > 0) requestAnimationFrame(() => { element.scrollTop = top })
  }, [])

  return { scrollerRef, scrollActive, headerScrollTop, handleShelfWheel, handleShelfScroll }
}
