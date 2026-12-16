import { Suspense, lazy } from 'react'
import { AppShell } from './features/shell/AppShell'
import { useAppTree } from '@/lib/useLayoutTier'

/**
 * 三棵独立界面树（第十八批）。
 *
 * - `desktop`（≥1200）：`AppShell` 静态引入，留在主包里；
 * - `tablet`（640–1199）：`TabletShell` 动态 import；
 * - `mobile`（≤639）：`MobileShell` 动态 import。
 *
 * 三棵树互斥挂载：不同组件类型直接条件渲染，切档时 React 卸载旧树，
 * 不使用 key 复用、display:none 或隐藏层保留旧 DOM。
 * 不做跨树空闲预取：动态 import 会执行壳层模块并注入其 CSS，按需 lazy
 * 才能保证当前树只解析自己的 JS/CSS。
 */
const TabletShell = lazy(() =>
  import('@/features/tablet/shell/TabletShell').then((module) => ({ default: module.TabletShell }))
)
const MobileShell = lazy(() =>
  import('@/features/mobile/shell/MobileShell').then((module) => ({ default: module.MobileShell }))
)

export function AppRoot(): JSX.Element {
  const tree = useAppTree()

  if (tree === 'desktop') return <AppShell />

  if (tree === 'tablet') {
    return (
      <Suspense fallback={<TabletTreeSkeleton />}>
        <TabletShell />
      </Suspense>
    )
  }

  return (
    <Suspense fallback={<MobileTreeSkeleton />}>
      <MobileShell />
    </Suspense>
  )
}

function TabletTreeSkeleton(): JSX.Element {
  return (
    <div
      className="lp-t-shell lp-t-shell-skeleton"
      data-lp-tree-root="tablet"
      data-testid="tablet-shell-skeleton"
      style={{
        display: 'flex',
        height: '100%',
        background: 'rgb(var(--lp-bg, 247 241 227))'
      }}
    >
      <div
        aria-hidden
        style={{
          flex: '0 0 96px',
          width: 96,
          padding: '16px 12px',
          display: 'grid',
          gap: 16,
          borderRight: '1px solid rgb(var(--lp-separator, 220 210 190))'
        }}
      >
        {Array.from({ length: 6 }, (_, index) => (
          <div
            key={index}
            style={{
              height: 44,
              borderRadius: 12,
              background: 'rgb(var(--lp-fill, 232 224 208))'
            }}
          />
        ))}
      </div>
      <div style={{ flex: 1, padding: 24, display: 'grid', gap: 16 }}>
        <div
          style={{
            height: 32,
            width: 180,
            borderRadius: 10,
            background: 'rgb(var(--lp-fill, 232 224 208))'
          }}
        />
        <div
          style={{
            height: 180,
            borderRadius: 16,
            background: 'rgb(var(--lp-surface, 255 255 255))',
            border: '1px solid rgb(var(--lp-separator, 220 210 190))'
          }}
        />
      </div>
    </div>
  )
}

function MobileTreeSkeleton(): JSX.Element {
  return (
    <div
      className="lp-m-shell"
      data-lp-tree-root="mobile"
      data-testid="mobile-shell-skeleton"
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        background: 'rgb(var(--lp-bg, 247 241 227))'
      }}
    >
      <div style={{ flex: 1, padding: 20, display: 'grid', gap: 16 }}>
        <div
          style={{
            height: 32,
            width: 160,
            borderRadius: 10,
            background: 'rgb(var(--lp-fill, 232 224 208))'
          }}
        />
        <div
          style={{
            height: 180,
            borderRadius: 16,
            background: 'rgb(var(--lp-surface, 255 255 255))',
            border: '1px solid rgb(var(--lp-separator, 220 210 190))'
          }}
        />
      </div>
      <nav
        aria-hidden
        style={{
          flex: '0 0 64px',
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          borderTop: '1px solid rgb(var(--lp-separator, 220 210 190))',
          background: 'rgb(var(--lp-surface, 255 255 255))'
        }}
      >
        {Array.from({ length: 4 }, (_, index) => (
          <span
            key={index}
            style={{
              margin: '12px auto',
              width: 28,
              height: 28,
              borderRadius: 10,
              background: 'rgb(var(--lp-fill, 232 224 208))'
            }}
          />
        ))}
      </nav>
    </div>
  )
}
