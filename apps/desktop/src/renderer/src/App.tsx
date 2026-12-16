import { Profiler, useEffect } from 'react'
import { AppRoot } from './AppRoot'
import { WebBackGuard } from './components/WebBackGuard'
import { ViewportDiag } from './components/ViewportDiag'
import { useThemeApplier } from '@/lib/useTheme'
import { useAppStore } from '@/store/appStore'
import { OverlayHost } from '@/ui'

declare global {
  interface Window {
    /** 开发模式下的 React 提交计数；验收动效时读取 */
    __lpCommits?: number
  }
}

/**
 * 应用入口只做装配：
 * - `AppRoot` 按布局档位选**树**（≥1024 桌面树 / <1024 手机树），两棵树各自完整；
 * - `OverlayHost` 负责浮层栈与 Toast，挂在壳层之外，阅读器里也能弹。
 *
 * 两棵树互不共享组件树：切档 = 卸载一棵、挂载另一棵。跨档位要活下来的状态
 * 全部在 store 里（路由 / 会话 / 筛选 / 滚动记忆 / 阅读页码镜像），
 * 验收见 `tools/qa-tier-handoff.cjs`。
 *
 * 开发模式给 React 提交加计数：装饰性动画应由 CSS / framer-motion 直接驱动，
 * 打开书、返回、进设置都不该把整棵树重新提交一遍。
 */
export default function App(): JSX.Element {
  useThemeApplier()

  // 托盘右键菜单「设置…」：主进程先 show/focus 窗口，再发 window:open-settings。
  // 与 AppTitleBar 的最大化事件一样走加法类型窄断言（onOpenSettings 不在 ReaderApi 契约内）。
  // setView('settings') 内部：已在设置页则 replace，否则 push，桌面/手机两棵树共用。
  useEffect(() => {
    const api = window.reader.window as unknown as {
      onOpenSettings?: (listener: () => void) => () => void
    }
    const unsubscribe = api.onOpenSettings?.(() => {
      useAppStore.getState().setView('settings')
    })
    return () => {
      unsubscribe?.()
    }
  }, [])

  return (
    <Profiler
      id="lp-app"
      onRender={() => {
        if (!import.meta.env.DEV) return
        window.__lpCommits = (window.__lpCommits ?? 0) + 1
      }}
    >
      <AppRoot />
      <WebBackGuard />
      <OverlayHost />
      {/* 只有 `?diag=1` 才挂载：把浏览器报的视口 / 安全区和我们实际用的值摊在一屏上。 */}
      <ViewportDiag />
    </Profiler>
  )
}
