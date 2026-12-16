import { Suspense, lazy, useCallback, useEffect } from 'react'
import { t } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { LockScreen } from '@/components/LockScreen'
import { ScanToast } from '@/components/ScanToast'
import { DropImportZone } from '@/components/DropImportZone'
import { WebReadOnlyBadge } from '@/components/WebReadOnlyBadge'
import { LibraryScreen } from '@/screens/LibraryScreen'
import { AppTitleBar } from './AppTitleBar'
import { AppRail } from './AppRail'
import { AppSubSidebar } from './AppSubSidebar'
import { RouteSkeleton } from './RouteSkeleton'
import { preloadRouteChunksInIdle, routeChunkLoaders } from './routeChunks'
import { RAIL_ORDER, railRouteFor } from './railRoutes'
import { useShellBoot } from './shellBoot'

// 首帧只解析书架；其余一级页面按路由拆成独立 chunk，进入才加载。
// 加载器与空闲 / 悬停预热共用同一张表（routeChunks.ts），预热过的页面切过去零等待。
const HealthScreen = lazy(() =>
  routeChunkLoaders.health().then((module) => ({ default: module.HealthScreen }))
)
const ContinueScreen = lazy(() =>
  routeChunkLoaders.continue().then((module) => ({ default: module.ContinueScreen }))
)
const NotesScreen = lazy(() =>
  routeChunkLoaders.notes().then((module) => ({ default: module.NotesScreen }))
)
const StatsScreen = lazy(() =>
  routeChunkLoaders.stats().then((module) => ({ default: module.StatsScreen }))
)
const SourcesScreen = lazy(() =>
  routeChunkLoaders.sources().then((module) => ({ default: module.SourcesScreen }))
)
const OrganizeScreen = lazy(() =>
  routeChunkLoaders.organize().then((module) => ({ default: module.OrganizeScreen }))
)
const NetworkScreen = lazy(() =>
  routeChunkLoaders.network().then((module) => ({ default: module.NetworkScreen }))
)
const SettingsView = lazy(() =>
  routeChunkLoaders.settings().then((module) => ({ default: module.SettingsView }))
)
const ReaderView = lazy(() =>
  routeChunkLoaders.reader().then((module) => ({ default: module.ReaderView }))
)

/**
 * **桌面树**（expanded，≥1024）：标题栏 + 一级栏 + 二级栏 + 桌面页面。
 *
 * 第十一批起这里不再承担任何手机 / 平板适配：`<1024` 一律走 `features/mobile`。
 * 因此本文件里没有 tier 判断、没有底部标签栏、没有窄屏让位 —— 桌面就是桌面，
 * 逐像素基线（孟菲斯 diff=0）才守得住。
 *
 * 书架页常驻挂载，只切 `visibility` —— 从统计 / 设置返回时不丢搜索词、筛选与滚动位置。
 * 阅读器不渲染壳层，避免和阅读器自己的悬浮工具栏叠两层。
 */
export function AppShell(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const sources = useAppStore((state) => state.sources)
  const session = useAppStore((state) => state.session)
  const openBook = useAppStore((state) => state.openBook)
  const replaceRoute = useAppStore((state) => state.replaceRoute)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const pushGlobalToast = useAppStore((state) => state.pushToast)
  const { lockChecked, lockStatus, setLockStatus, reopening } = useShellBoot()

  // 规格 7.7：全局快捷键只在桌面壳层处理一次。输入框内不抢 Alt+数字 / Ctrl+K，
  // 但 Ctrl+, 仍可从任意控件直接打开设置。手机树没有键盘，不注册这些。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (lockStatus?.locked === true || event.defaultPrevented) return
      const target = event.target
      const editable =
        target instanceof HTMLElement &&
        target.closest('input, textarea, select, [contenteditable="true"]') !== null
      const mod = event.ctrlKey || event.metaKey

      if (mod && !event.altKey && !event.shiftKey && event.key === ',') {
        event.preventDefault()
        if (route.name !== 'settings') {
          pushRoute(railRouteFor('settings', route, sources))
        }
        return
      }

      if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        if (editable) return
        const search = [...document.querySelectorAll<HTMLInputElement>('input[data-page-search]')].find(
          (input) =>
            input.getClientRects().length > 0 &&
            window.getComputedStyle(input).visibility !== 'hidden'
        )
        if (search !== undefined) {
          event.preventDefault()
          search.focus()
          search.select()
        }
        return
      }

      if (event.altKey && !mod && !event.shiftKey && /^[1-6]$/.test(event.key)) {
        if (editable) return
        const key = RAIL_ORDER[Number(event.key) - 1]
        if (key === undefined) return
        event.preventDefault()
        if (route.name !== key) pushRoute(railRouteFor(key, route, sources))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [lockStatus?.locked, pushRoute, route, sources])

  // 首帧出完之后再逐个预热其余一级页：切页时 chunk 已在模块缓存里，不再有加载等待。
  // 阅读器 chunk 最大，放到最后 —— 用户要先点开一本书才会用到它。
  useEffect(() => {
    return preloadRouteChunksInIdle(
      ['continue', 'notes', 'organize', 'stats', 'settings', 'sources', 'health', 'network', 'reader'],
      { startDelayMs: 700, stepMs: 200 }
    )
  }, [])

  /*
   * 书库滚动位置跨树交接。两棵树的滚动容器不同（桌面 `shelf-scroller`、
   * 手机 `library-scroller`），但写同一个 store key `library`：手机树由
   * `useRememberScroll('library')` 写+还原，桌面树在这里补上同样两件事，
   * 否则「桌面滚到 320 → 切手机」会回到顶部。
   */
  useEffect(() => {
    let frame = 0
    let pending = -1
    const onScroll = (event: Event): void => {
      const target = event.target
      if (!(target instanceof HTMLElement) || !target.matches('[data-testid="shelf-scroller"]')) return
      pending = target.scrollTop
      if (frame !== 0) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        if (pending >= 0) useAppStore.getState().rememberScroll('library', pending)
      })
    }
    document.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('scroll', onScroll, true)
      if (frame !== 0) window.cancelAnimationFrame(frame)
    }
  }, [])

  // 回到书库（含「从手机树切回桌面树」时的首次挂载）还原桌面滚动位置。
  // 书库行是异步到达的，容器可能晚几帧，最多追 16 帧。
  useEffect(() => {
    if (route.name !== 'library') return
    const target = useAppStore.getState().scrollMemory.library ?? 0
    if (target <= 0) return
    let tries = 0
    let frame = 0
    const restore = (): void => {
      const el = document.querySelector<HTMLElement>('[data-testid="shelf-scroller"]')
      if (el !== null) {
        if (Math.abs(el.scrollTop - target) > 1) el.scrollTop = target
        return
      }
      if (tries >= 16) return
      tries += 1
      frame = window.requestAnimationFrame(restore)
    }
    frame = window.requestAnimationFrame(restore)
    return () => window.cancelAnimationFrame(frame)
  }, [route.name])

  const openBookFromHealthPage = useCallback(
    (bookId: string) => {
      void window.reader.library
        .get(bookId)
        .then((book) => {
          if (book === null) {
            pushGlobalToast(t('health.book-missing'), 'error')
            return
          }
          void openBook(book)
        })
        .catch((reason: unknown) => {
          pushGlobalToast(reason instanceof Error ? reason.message : String(reason), 'error')
        })
    },
    [openBook, pushGlobalToast]
  )

  if (!lockChecked) {
    return (
      <div className="flex h-full flex-col overflow-hidden bg-bg text-ink-900">
        <AppTitleBar />
        <ShellSkeleton />
      </div>
    )
  }

  if (lockStatus?.locked === true) {
    return (
      <div className="flex h-full flex-col overflow-hidden bg-bg text-ink-900">
        <AppTitleBar />
        <div className="min-h-0 flex-1">
          <LockScreen initialStatus={lockStatus} onUnlocked={setLockStatus} />
        </div>
      </div>
    )
  }

  const readerPending =
    route.name === 'reader' && (reopening !== null || session?.book.id !== route.bookId)
  const reading = route.name === 'reader' && session !== null && !readerPending
  const shellHidden = reading || readerPending
  const libraryActive =
    route.name === 'library' && route.scope.kind !== 'health' && route.scope.kind !== 'sources' && route.scope.kind !== 'network'

  return (
    <div className="h-full overflow-hidden bg-bg text-ink-900" data-lp-route={route.name}>
      {!shellHidden ? (
        <div className="flex h-full flex-col overflow-hidden">
          <AppTitleBar />
          <div className="lp-shell-row flex min-h-0 flex-1">
            <AppRail />
            <AppSubSidebar />
            <main data-lp-main className="relative min-w-0 flex-1 overflow-hidden">
              {/* 书架常驻：visibility 切换保留滚动位置与筛选现场 */}
              <div className={libraryActive ? 'absolute inset-0 visible' : 'absolute inset-0 invisible'}>
                <LibraryScreen />
              </div>

              <Suspense fallback={<RouteSkeleton />}>
                {route.name === 'library' && route.scope.kind === 'health' ? (
                  <div className="relative h-full">
                    <HealthScreen onOpenBook={openBookFromHealthPage} />
                  </div>
                ) : null}

                {route.name === 'library' && route.scope.kind === 'sources' ? (
                  <div className="relative h-full">
                    <SourcesScreen />
                  </div>
                ) : null}

                {route.name === 'library' && route.scope.kind === 'network' ? (
                  <div className="relative h-full">
                    <NetworkScreen />
                  </div>
                ) : null}

                {route.name === 'continue' ? (
                  <div className="relative h-full">
                    <ContinueScreen />
                  </div>
                ) : null}

                {route.name === 'notes' ? (
                  <div className="relative h-full">
                    <NotesScreen />
                  </div>
                ) : null}

                {route.name === 'organize' ? (
                  <div className="relative h-full">
                    <OrganizeScreen />
                  </div>
                ) : null}

                {route.name === 'stats' ? (
                  <div className="relative h-full">
                    <StatsScreen />
                  </div>
                ) : null}
              </Suspense>

              {route.name === 'settings' ? (
                <div className="relative h-full bg-bg">
                  <Suspense fallback={<RouteSkeleton cards={4} />}>
                    <div className="lp-view-enter h-full">
                      <SettingsView />
                    </div>
                  </Suspense>
                </div>
              ) : null}
            </main>
          </div>
          <ScanToast />
        </div>
      ) : null}

      {readerPending ? (
        <div className="flex h-full flex-col bg-bg">
          <AppTitleBar />
          <div
            className="min-h-0 flex-1 bg-reader-canvas"
            data-testid="reader-reopening"
            aria-busy="true"
          />
        </div>
      ) : null}

      {reading ? (
        <div className="h-full">
          <Suspense fallback={<div className="h-full bg-reader-canvas" aria-busy="true" />}>
            <div className="lp-view-enter h-full">
              <ReaderView />
            </div>
          </Suspense>
        </div>
      ) : null}

      <DropImportZone />
      <WebReadOnlyBadge />
    </div>
  )
}

function ShellSkeleton(): JSX.Element {
  return (
    <div className="lp-shell-skeleton grid min-h-0 flex-1 grid-cols-[var(--lp-rail-width)_var(--lp-sidebar-width)_1fr]">
      <div className="bg-dots border-r-2 border-ink-900" />
      <div className="border-r-2 border-ink-900 bg-surface px-3 pt-4">
        <div className="h-8 animate-pulse rounded-sub bg-cream" />
        <div className="mt-4 flex flex-col gap-2">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="h-8 animate-pulse rounded-sub bg-cream/70" />
          ))}
        </div>
      </div>
      <div className="bg-confetti px-page pt-6">
        <div className="h-7 w-44 animate-pulse rounded-pill bg-cream" />
        <div className="mt-4 grid grid-cols-4 gap-5">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="rounded-card border-2 border-ink-900 bg-surface p-card shadow-hard">
              <div className="aspect-[2/3] animate-pulse rounded-card bg-cream/80" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
