import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import type { AppLockStatus } from '../../../../shared/ipc'
import { applyLocale, t, useLocale } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { LockScreen } from '@/components/LockScreen'
import { ToastHost } from '@/components/ToastHost'
import { ScanToast } from '@/components/ScanToast'
import { DropImportZone } from '@/components/DropImportZone'
import { ReadingStatsDialog } from '@/components/ReadingStatsDialog'
import { LibraryHealthDialog } from '@/components/LibraryHealthDialog'
import { LibraryScreen } from '@/screens/LibraryScreen'
import { AppTitleBar } from './AppTitleBar'
import { AppSidebar } from './AppSidebar'

const SettingsView = lazy(() =>
  import('@/SettingsView').then((module) => ({ default: module.SettingsView }))
)
const ReaderView = lazy(() =>
  import('@/reader/ReaderView').then((module) => ({ default: module.ReaderView }))
)

/**
 * 应用壳：标题栏 + 侧栏 + 当前路由。
 *
 * 书架始终挂载、非当前页只切 `hidden` —— 从阅读器返回时不丢搜索词、筛选与滚动位置。
 * 阅读器不渲染标题栏和侧栏，避免和阅读器自己的悬浮工具栏叠两层。
 */
export function AppShell(): JSX.Element {
  const route = useAppStore((state) => state.route)
  const session = useAppStore((state) => state.session)
  const load = useAppStore((state) => state.load)
  const openBook = useAppStore((state) => state.openBook)
  const setView = useAppStore((state) => state.setView)
  const pushGlobalToast = useAppStore((state) => state.pushToast)
  const hydrateEnhance = useAppStore((state) => state.hydrateEnhance)
  const locale = useAppStore((state) => state.locale)
  const [lockStatus, setLockStatus] = useState<AppLockStatus | null>(null)
  const [lockChecked, setLockChecked] = useState(false)

  useLocale()

  useEffect(() => {
    applyLocale(locale)
  }, [locale])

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
      <div className="flex h-full flex-col overflow-hidden bg-paper-50 text-ink-900">
        <AppTitleBar />
        <ShellSkeleton />
      </div>
    )
  }

  if (lockStatus?.locked === true) {
    return (
      <div className="flex h-full flex-col overflow-hidden bg-paper-50 text-ink-900">
        <AppTitleBar />
        <div className="min-h-0 flex-1">
          <LockScreen initialStatus={lockStatus} onUnlocked={setLockStatus} />
        </div>
      </div>
    )
  }

  const reading = route.name === 'reader' && session !== null

  return (
    <div className="h-full overflow-hidden bg-paper-50 text-ink-900">
      <div className={reading ? 'hidden' : 'flex h-full flex-col overflow-hidden'}>
        <AppTitleBar />
        <div className="flex min-h-0 flex-1">
          <AppSidebar />
          <main className="relative min-w-0 flex-1">
            <div className={route.name === 'library' ? 'h-full' : 'hidden'}>
              <LibraryScreen />
            </div>
            <Suspense
              fallback={
                <div className="grid h-full place-items-center bg-paper-50 text-callout text-ink-400">
                  {t('common.loading')}
                </div>
              }
            >
              {route.name === 'settings' && route.section !== 'stats' && route.section !== 'health' ? (
                <div className="lp-view-enter h-full">
                  <SettingsView />
                </div>
              ) : null}
              {route.name === 'settings' && route.section === 'stats' ? (
                <div className="lp-view-enter h-full">
                  <ReadingStatsDialog variant="page" onClose={() => setView('shelf')} />
                </div>
              ) : null}
              {route.name === 'settings' && route.section === 'health' ? (
                <div className="lp-view-enter h-full">
                  <LibraryHealthDialog
                    variant="page"
                    onClose={() => setView('shelf')}
                    onOpenBook={openBookFromHealthPage}
                  />
                </div>
              ) : null}
            </Suspense>
          </main>
        </div>
        <ScanToast />
      </div>

      <ToastHost />

      {reading ? (
        <div className="h-full">
          <Suspense fallback={<div className="grid h-full place-items-center bg-paper-50 text-callout text-ink-400">{t('common.loading')}</div>}>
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
    <div className="grid min-h-0 flex-1 grid-cols-[var(--lp-sidebar-width)_1fr]">
      <div className="border-r border-separator px-3 pt-4">
        <div className="h-8 animate-pulse rounded-control bg-paper-200" />
        <div className="mt-4 flex flex-col gap-2">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="h-8 animate-pulse rounded-control bg-paper-200/70" />
          ))}
        </div>
      </div>
      <div className="px-page pt-6">
        <div className="h-6 w-40 animate-pulse rounded-full bg-paper-200" />
        <div className="mt-4 grid grid-cols-4 gap-5">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="rounded-card border border-separator bg-surface p-card shadow-l1">
              <div className="aspect-[2/3] animate-pulse rounded-card bg-paper-200/80" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
