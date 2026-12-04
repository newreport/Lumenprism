import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { AppLockStatus } from '../../../../shared/ipc'
import { applyLocale, t, useLocale } from '@/lib/i18n'
import { useAppStore } from '@/store/appStore'
import { LockScreen } from '@/components/LockScreen'
import { ScanToast } from '@/components/ScanToast'
import { DropImportZone } from '@/components/DropImportZone'
import { ReadingStatsDialog } from '@/components/ReadingStatsDialog'
import { LibraryHealthDialog } from '@/components/LibraryHealthDialog'
import { LibraryScreen } from '@/screens/LibraryScreen'
import { motion } from 'framer-motion'
import { motionTransition, setAppReducedMotion } from '@/lib/motion'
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
  const replaceRoute = useAppStore((state) => state.replaceRoute)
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
          replaceRoute({ name: 'library' })
          return
        }
        const opened = await openBook(book)
        if (!opened && alive) replaceRoute({ name: 'library' })
      })
      .catch((reason: unknown) => {
        if (!alive) return
        pushGlobalToast(reason instanceof Error ? reason.message : String(reason), 'error')
        replaceRoute({ name: 'library' })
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

  const readerPending =
    route.name === 'reader' && (reopening !== null || session?.book.id !== route.bookId)
  const reading = route.name === 'reader' && session !== null && !readerPending
  const shellHidden = reading || readerPending

  return (
    <div className="h-full overflow-hidden bg-paper-50 text-ink-900">
      {!shellHidden ? (
      <div className="flex h-full flex-col overflow-hidden">
        <AppTitleBar />
        <div className="flex min-h-0 flex-1">
          <AppSidebar />
          <main className="relative min-w-0 flex-1">
            {route.name === 'library' || route.name === 'settings' ? (
              <motion.div
                className="h-full"
                animate={route.name === 'settings' ? { x: '-30%', scale: 0.985 } : { x: 0, scale: 1 }}
                transition={motionTransition('nav')}
              >
                <LibraryScreen />
              </motion.div>
            ) : null}
            {/* 压暗只动遮罩 opacity：不拿 filter 作用在整棵书架（会强制重绘、也糊掉文字） */}
            <motion.div
              aria-hidden
              className="pointer-events-none absolute inset-0 z-30 bg-ink-900"
              initial={false}
              animate={{ opacity: route.name === 'settings' ? 0.28 : 0 }}
              transition={motionTransition('nav')}
            />
            {route.name === 'settings' ? (
            <motion.div
              className="absolute inset-0 bg-paper-50 shadow-l3"
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              transition={motionTransition('nav')}
            >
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
            </motion.div>
            ) : null}
          </main>
        </div>
        <ScanToast />
      </div>
      ) : null}

      {readerPending ? (
        <div className="flex h-full flex-col bg-paper-50">
          <AppTitleBar />
          <div
            className="grid min-h-0 flex-1 place-items-center text-callout text-ink-400"
            data-testid="reader-reopening"
          >
            {t('common.loading')}
          </div>
        </div>
      ) : null}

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
