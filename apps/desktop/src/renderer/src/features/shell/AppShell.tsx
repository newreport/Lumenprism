import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { AppLockStatus } from '../../../../shared/ipc'
import { applyLocale, t, useLocale } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { normalizeLibraryScope } from '@/store/slices/scope'
import { cn } from '@/lib/cn'
import { LockScreen } from '@/components/LockScreen'
import { ScanToast } from '@/components/ScanToast'
import { DropImportZone } from '@/components/DropImportZone'
import { LibraryScreen } from '@/screens/LibraryScreen'
import { setAppReducedMotion } from '@/lib/motion'
import { AppTitleBar } from './AppTitleBar'
import { AppRail } from './AppRail'
import { AppSubSidebar } from './AppSubSidebar'
import { RouteSkeleton } from './RouteSkeleton'
import { preloadRouteChunksInIdle, routeChunkLoaders } from './routeChunks'
import { RAIL_ORDER, railRouteFor } from './railRoutes'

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
const LanAccessScreen = lazy(() =>
  routeChunkLoaders.lan().then((module) => ({ default: module.LanAccessScreen }))
)
const ReaderView = lazy(() =>
  routeChunkLoaders.reader().then((module) => ({ default: module.ReaderView }))
)

/**
 * 应用壳：标题栏 + 一级栏 + 二级栏 + 当前页。
 *
 * 书架页常驻挂载，只切 `visibility` —— 从统计 / 设置返回时不丢搜索词、筛选与滚动位置。
 * 阅读器不渲染壳层，避免和阅读器自己的悬浮工具栏叠两层。
 */
export function AppShell(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const sources = useAppStore((state) => state.sources)
  const session = useAppStore((state) => state.session)
  const load = useAppStore((state) => state.load)
  const openBook = useAppStore((state) => state.openBook)
  const replaceRoute = useAppStore((state) => state.replaceRoute)
  const pushRoute = useAppStore((state) => state.pushRoute)
  const applyLibraryScope = useAppStore((state) => state.applyLibraryScope)
  const pushGlobalToast = useAppStore((state) => state.pushToast)
  const hydrateEnhance = useAppStore((state) => state.hydrateEnhance)
  const locale = useAppStore((state) => state.locale)
  const reduceMotion = useAppStore((state) => state.reduceMotion)
  const [lockStatus, setLockStatus] = useState<AppLockStatus | null>(null)
  const [lockChecked, setLockChecked] = useState(false)
  const reopeningRef = useRef<string | null>(null)
  const [reopening, setReopening] = useState<string | null>(null)

  useLocale()

  useEffect(() => {
    applyLocale(locale)
  }, [locale])

  // 设置页开关写进动效模块：运行中切换立即生效，不用重启。
  useEffect(() => {
    setAppReducedMotion(reduceMotion)
  }, [reduceMotion])

  // v2.2：书库范围只有「书源 › 分类」。历史里的跨书源 / 标签 / 合集范围
  // 在这里一次性折叠，避免首帧出现「全部书源」的旧总览。
  useEffect(() => {
    if (route.name !== 'library') return
    const next = normalizeLibraryScope(route.scope, sources)
    if (next === route.scope) return
    replaceRoute({ name: 'library', scope: next })
  }, [replaceRoute, route, sources])

  // 历史前进 / 后退回到书库时，用 route 上的 scope 恢复筛选镜像。
  useEffect(() => {
    if (route.name === 'library') applyLibraryScope(route.scope)
  }, [applyLibraryScope, route])

  // 规格 7.7：全局快捷键只在壳层处理一次。输入框内不抢 Alt+数字 / Ctrl+K，
  // 但 Ctrl+, 仍可从任意控件直接打开设置。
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

      if (event.altKey && !mod && !event.shiftKey && /^[1-7]$/.test(event.key)) {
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

  useEffect(() => {
    let alive = true
    void window.reader.appLock
      .status()
      .then((status) => {
        if (alive) setLockStatus(status)
      })
      .catch(() => {
        if (alive) setLockStatus(null)
      })
      .finally(() => {
        if (alive) setLockChecked(true)
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    void load()
    void hydrateEnhance()
  }, [load, hydrateEnhance])

  // 首帧出完之后再逐个预热其余一级页：切页时 chunk 已在模块缓存里，不再有加载等待。
  // 阅读器 chunk 最大，放到最后 —— 用户要先点开一本书才会用到它。
  useEffect(() => {
    return preloadRouteChunksInIdle(
      ['continue', 'notes', 'organize', 'stats', 'settings', 'lan', 'sources', 'health', 'network', 'reader'],
      { startDelayMs: 700, stepMs: 200 }
    )
  }, [])

  /**
   * 路由进了 reader，但会话还是旧书 / 没有会话时，按 route.bookId 重开。
   * 典型场景：关书后点标题栏「前进」，历史里的 reader 路由指向一本已关闭的书。
   */
  useEffect(() => {
    if (route.name !== 'reader') return
    if (session?.book.id === route.bookId) return
    const bookId = route.bookId
    if (reopeningRef.current === bookId) return
    reopeningRef.current = bookId
    setReopening(bookId)
    let alive = true
    void window.reader.library
      .get(bookId)
      .then(async (book) => {
        if (!alive) return
        if (book === null) {
          pushGlobalToast(t('health.book-missing'), 'error')
          replaceRoute({ name: 'library', scope: { kind: 'all' } })
          return
        }
        const opened = await openBook(book)
        if (!opened && alive) replaceRoute({ name: 'library', scope: { kind: 'all' } })
      })
      .catch((reason: unknown) => {
        if (!alive) return
        pushGlobalToast(reason instanceof Error ? reason.message : String(reason), 'error')
        replaceRoute({ name: 'library', scope: { kind: 'all' } })
      })
      .finally(() => {
        if (reopeningRef.current === bookId) reopeningRef.current = null
        if (alive) setReopening((current) => (current === bookId ? null : current))
      })
    return () => {
      alive = false
    }
  }, [openBook, pushGlobalToast, replaceRoute, route, session?.book.id])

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
    <div className="h-full overflow-hidden bg-bg text-ink-900">
      {!shellHidden ? (
        <div className="flex h-full flex-col overflow-hidden">
          <AppTitleBar />
          <div className="flex min-h-0 flex-1">
            <AppRail />
            <AppSubSidebar />
            <main className="relative min-w-0 flex-1 overflow-hidden">
              {/* 书架常驻：visibility 切换保留滚动位置与筛选现场 */}
              <div className={cn('absolute inset-0', libraryActive ? 'visible' : 'invisible')}>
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

                {route.name === 'network' ? (
                  <div className="relative h-full">
                    <LanAccessScreen />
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
    </div>
  )
}

function ShellSkeleton(): JSX.Element {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[var(--lp-rail-width)_var(--lp-sidebar-width)_1fr]">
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
