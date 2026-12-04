import { Profiler } from 'react'
import { AppShell } from '@/features/shell/AppShell'
import { useThemeApplier } from '@/lib/useTheme'
import { OverlayHost } from '@/ui'

declare global {
  interface Window {
    /** 开发模式下的 React 提交计数；验收动效时读取 */
    __lpCommits?: number
  }
}

/**
 * 应用入口只做装配：
 * - `AppShell` 负责锁屏、标题栏、侧栏与路由；
 * - `OverlayHost` 负责浮层栈与 Toast，挂在壳层之外，阅读器里也能弹。
 *
 * 开发模式给 React 提交加计数：装饰性动画应由 CSS / framer-motion 直接驱动，
 * 打开书、返回、进设置都不该把整棵树重新提交一遍。
 */
export default function App(): JSX.Element {
  useThemeApplier()
  return (
    <Profiler
      id="lp-app"
      onRender={() => {
        if (!import.meta.env.DEV) return
        window.__lpCommits = (window.__lpCommits ?? 0) + 1
      }}
    >
      <AppShell />
      <OverlayHost />
    </Profiler>
  )
}
