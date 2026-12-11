import { useCallback, useLayoutEffect, useRef, useState, useEffect } from 'react'
import type { RefObject } from 'react'
import { webErrorMessage } from '../../lib/webError'

/** 观测滚动容器宽度，用于换算页面布局尺寸。 */
export function useElementWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const node = ref.current
    if (!node) return
    setWidth(node.clientWidth)
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) setWidth(entry.contentRect.width)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [ref])

  return width
}

/**
 * 缩放时保持滚动锚点：按「当前滚动比例」还原，
 * 图片高度变化后（缩放/重新测量）用户视野不会跳走。
 */
export function useZoomAnchor(
  scrollRef: RefObject<HTMLElement | null>,
  zoom: number,
  remeasure: () => void
): () => void {
  const ratio = useRef(0)
  const prevZoom = useRef(zoom)

  const track = useCallback(() => {
    const node = scrollRef.current
    if (!node) return
    const max = Math.max(1, node.scrollHeight - node.clientHeight)
    ratio.current = Math.min(1, Math.max(0, node.scrollTop / max))
  }, [scrollRef])

  useLayoutEffect(() => {
    if (prevZoom.current === zoom) return
    prevZoom.current = zoom
    remeasure()
    const target = ratio.current
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const node = scrollRef.current
        if (!node) return
        const max = Math.max(0, node.scrollHeight - node.clientHeight)
        node.scrollTop = target * max
      })
    })
  }, [zoom, remeasure, scrollRef])

  return track
}

/** 统一把未知错误转成可读文案。 */
export function readableError(error: unknown, fallback: string): string {
  const web = webErrorMessage(error)
  if (web !== null) return web
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error) return error
  return fallback
}
