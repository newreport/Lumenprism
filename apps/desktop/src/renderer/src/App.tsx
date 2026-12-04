import { AppShell } from '@/features/shell/AppShell'
import { useThemeApplier } from '@/lib/useTheme'
import { OverlayHost } from '@/ui'

/**
 * 应用入口只做装配：
 * - `AppShell` 负责锁屏、标题栏、侧栏与路由；
 * - `OverlayHost` 负责浮层栈与 Toast，挂在壳层之外，阅读器里也能弹。
 */
export default function App(): JSX.Element {
  useThemeApplier()
  return (
    <>
      <AppShell />
      <OverlayHost />
    </>
  )
}
