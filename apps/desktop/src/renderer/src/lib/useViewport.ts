import { useEffect, useState } from 'react'

/**
 * 视口宽度（CSS 像素）。
 *
 * 用 `matchMedia` 而不是 resize 事件：前者只在跨过断点时触发，
 * 拖动窗口时不会每像素都重渲染 —— 侧栏折叠是个布局级变更，
 * 每像素触发一次会让整个书架重排。
 */
export function useViewportWidth(): number {
  const [width, setWidth] = useState(() =>
    typeof window === 'undefined' ? 1280 : window.innerWidth
  )

  useEffect(() => {
    // 只关心「小于断点」这一个布尔值，阈值在调用处决定
    const query = window.matchMedia('(max-width: 719px)')
    const update = (): void => setWidth(window.innerWidth)
    query.addEventListener('change', update)
    // 首次挂载时同步一次真实宽度（SSR / 首帧可能拿到默认值）
    update()
    return () => query.removeEventListener('change', update)
  }, [])

  return width
}

/**
 * 是否处于窄屏。
 *
 * 720px 是分界：低于它，展开态侧栏（232px）会把主区域压到不足 500px，
 * 工具栏被挤成一列、搜索框文字被裁 —— 手机上完全没法用。
 * 这时侧栏自动收成图标条（60px），主区域能拿到 660px。
 */
export function useNarrowViewport(): boolean {
  const width = useViewportWidth()
  return width < 720
}

/**
 * 通用断点查询。
 *
 * 与 `useViewportWidth` 同样走 `matchMedia` 而不是 resize 事件：后者每像素
 * 触发一次重渲染，列表视图一屏几十行、上千行的时候会明显掉帧。
 *
 * 为什么不复用 `useNarrowViewport`：它的 720px 是「侧栏收折」的断点，
 * 列表列的收起是另一个语义（560px 以下放不下五列）。两个断点各自独立，
 * 硬凑成一个会让改其中一处时误改另一处。
 *
 * @param query 形如 `(max-width: 559px)` 的媒体查询
 * @returns 是否命中
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window === 'undefined' ? false : window.matchMedia(query).matches
  )

  useEffect(() => {
    const media = window.matchMedia(query)
    const update = (): void => setMatches(media.matches)
    media.addEventListener('change', update)
    // 首帧可能拿到默认值（SSR / query 变化），挂载后同步一次真值
    update()
    return () => media.removeEventListener('change', update)
  }, [query])

  return matches
}
