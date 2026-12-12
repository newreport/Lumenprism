import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * 元素首次进入最近的 `.lp-scroll` 滚动容器视口后返回 `true`（只触发一次）。
 *
 * 用途：设置页整组叶子同时挂载，但字体列表 / 缓存扫描 / 更新检查 / 日志尾 /
 * 备份列表 / 同步状态这类 IPC 没必要在叶子还没滚到时就并发发出。把叶子根节点
 * 交给返回的 `ref`，数据加载 effect 以 `visible` 为闸门即可：
 *
 * - 未进入视口：不发 IPC；
 * - 首次进入：`visible` 翻为 `true`，之后保持，effect 只跑一次；
 * - 卸载 / 节点替换：断开 observer，不残留监听。
 *
 * 找不到 `.lp-scroll` 祖先时回退到浏览器视口（例如旧的 DataSection 入口）。
 * 不支持 IntersectionObserver 的环境直接视为可见，保证功能不退化。
 */
export function useWhenVisible<T extends HTMLElement = HTMLDivElement>(): {
  ref: (node: T | null) => void
  visible: boolean
} {
  const [visible, setVisible] = useState(false)
  const enteredRef = useRef(false)
  const observerRef = useRef<IntersectionObserver | null>(null)

  const disconnect = useCallback(() => {
    observerRef.current?.disconnect()
    observerRef.current = null
  }, [])

  const ref = useCallback(
    (node: T | null) => {
      // 节点被替换（例如 loading 骨架换成正式内容）时先断开旧观察。
      disconnect()
      if (node === null || enteredRef.current) return

      if (typeof IntersectionObserver === 'undefined') {
        enteredRef.current = true
        setVisible(true)
        return
      }

      const root = node.closest('.lp-scroll')
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            enteredRef.current = true
            setVisible(true)
            disconnect()
          }
        },
        { root: root ?? null }
      )
      observerRef.current = observer
      observer.observe(node)
    },
    [disconnect]
  )

  useEffect(() => disconnect, [disconnect])

  return { ref, visible }
}
