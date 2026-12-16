// 平板树样式随 TabletShell chunk 动态加载；顺序保持壳层 → 各屏 → 共享 UI → 阅读器。
// v20：触控设计系统（DESIGN-TOUCH），旧 v18-*.css 已删除。
import '../../../styles/tablet/v20-shell.css'
import '../../../styles/tablet/v20-library.css'
import '../../../styles/tablet/v20-continue.css'
import '../../../styles/tablet/v20-notes.css'
import '../../../styles/tablet/v20-stats.css'
import '../../../styles/tablet/v20-workbench.css'
import '../../../styles/tablet/v20-settings.css'
import '../../../styles/tablet/v20-reader.css'
import '../../../styles/tablet/v20-ui.css'
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { LockScreen } from '@/components/LockScreen'
import { ScanToast } from '@/components/ScanToast'
import { DropImportZone } from '@/components/DropImportZone'
import { WebReadOnlyBadge } from '@/components/WebReadOnlyBadge'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { useShellBoot } from '@/features/shell/shellBoot'
import { routeChunkLoaders } from '@/features/shell/routeChunks'
import { isWebMode } from '@/lib/webMode'
import { TabletRail } from './TabletRail'
import { TabletLibraryScreen } from '../screens/library/TabletLibraryScreen'
import { TabletContinueScreen } from '../screens/continue/TabletContinueScreen'
import { TabletNotesScreen } from '../screens/notes/TabletNotesScreen'
import { TabletOrganizeScreen } from '../screens/organize/TabletOrganizeScreen'
import { TabletStatsScreen } from '../screens/stats/TabletStatsScreen'
import { TabletSettingsScreen } from '../screens/settings/TabletSettingsScreen'

const ReaderView = lazy(() =>
  routeChunkLoaders.reader().then((module) => ({ default: module.ReaderView }))
)
const SourcesScreen = lazy(() =>
  routeChunkLoaders.sources().then((module) => ({ default: module.SourcesScreen }))
)
const HealthScreen = lazy(() =>
  routeChunkLoaders.health().then((module) => ({ default: module.HealthScreen }))
)
const NetworkScreen = lazy(() =>
  routeChunkLoaders.network().then((module) => ({ default: module.NetworkScreen }))
)

/**
 * 平板树壳层（第十八批）。
 *
 * 左侧常驻导轨；同一时刻只挂载当前屏。屏根由各屏幕组件提供
 * `data-lp-screen="<key>"`，外层宿主只写 `data-lp-screen-host`。
 * 阅读器仍复用 features/reader-shell 的 ReaderView；useTouchLayout 在 tablet 为 true。
 */
export function TabletShell(): JSX.Element {
  const web = isWebMode()
  const route = useAppStore((state) => state.route)
  const session = useAppStore((state) => state.session)
  const openBook = useAppStore((state) => state.openBook)
  const pushToast = useAppStore((state) => state.pushToast)
  const { lockChecked, lockStatus, setLockStatus, reopening } = useShellBoot()

  // 紧凑窗（宽 <840 或短边 <600，如 844×390）：同一 tablet 树内把左侧导轨
  // 切换成底部导航条（CSS 按 data-lp-wide-window 重排），不换树、不重挂、不丢当前页。
  const [wideWindow, setWideWindow] = useState(true)
  useEffect(() => {
    const update = (): void => {
      setWideWindow(window.innerWidth >= 840 && window.innerHeight >= 600)
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  const openBookFromHealthPage = useCallback(
    (bookId: string) => {
      void window.reader.library
        .get(bookId)
        .then((book) => {
          if (book === null) {
            pushToast(t('health.book-missing'), 'error')
            return
          }
          void openBook(book)
        })
        .catch((reason: unknown) => {
          pushToast(reason instanceof Error ? reason.message : String(reason), 'error')
        })
    },
    [openBook, pushToast]
  )

  if (!lockChecked) {
    return (
      <div
        className="lp-t-shell lp-t20-shell"
        data-lp-tree-root="tablet"
        data-testid="tablet-shell"
        data-lp-wide-window={wideWindow ? 'true' : 'false'}
        data-lp-touch-version="v20"
      >
        {web ? null : <div className="lp-v17-dragbar lp-drag" aria-hidden />}
        <TabletRail />
        <div className="lp-t-main lp-v17-main">
          <div className="lp-v17-skeleton" aria-busy="true" />
        </div>
      </div>
    )
  }

  if (lockStatus?.locked === true) {
    return (
      <div
        className="lp-t-shell lp-t20-shell"
        data-lp-tree-root="tablet"
        data-testid="tablet-shell"
        data-lp-wide-window={wideWindow ? 'true' : 'false'}
        data-lp-touch-version="v20"
      >
        {web ? null : <div className="lp-v17-dragbar lp-drag" aria-hidden />}
        <TabletRail />
        <div className="lp-t-main lp-v17-main lp-v17-main--lock">
          <LockScreen initialStatus={lockStatus} onUnlocked={setLockStatus} />
        </div>
        <WebReadOnlyBadge />
      </div>
    )
  }

  const readerPending =
    route.name === 'reader' && (reopening !== null || session?.book.id !== route.bookId)
  const reading = route.name === 'reader' && session !== null && !readerPending

  let screenKey: string = route.name
  let screen: JSX.Element | null = null

  if (route.name === 'library') {
    if (route.scope.kind === 'health') {
      screenKey = 'library:health'
      screen = (
        <Suspense fallback={<div className="lp-v17-skeleton" aria-busy="true" />}>
          <HealthScreen onOpenBook={openBookFromHealthPage} />
        </Suspense>
      )
    } else if (route.scope.kind === 'sources') {
      screenKey = 'library:sources'
      screen = (
        <Suspense fallback={<div className="lp-v17-skeleton" aria-busy="true" />}>
          <SourcesScreen />
        </Suspense>
      )
    } else if (route.scope.kind === 'network') {
      screenKey = 'library:network'
      screen = (
        <Suspense fallback={<div className="lp-v17-skeleton" aria-busy="true" />}>
          <NetworkScreen />
        </Suspense>
      )
    } else {
      screen = <TabletLibraryScreen />
    }
  } else if (route.name === 'continue') {
    screen = <TabletContinueScreen />
  } else if (route.name === 'notes') {
    screen = <TabletNotesScreen />
  } else if (route.name === 'organize') {
    screen = <TabletOrganizeScreen view={route.view} />
  } else if (route.name === 'stats') {
    screen = <TabletStatsScreen view={route.view} />
  } else if (route.name === 'settings') {
    screen = <TabletSettingsScreen />
  }

  return (
    <div
      className="lp-t-shell lp-t20-shell"
      data-lp-tree-root="tablet"
      data-testid="tablet-shell"
      data-lp-route={route.name}
      data-lp-wide-window={wideWindow ? 'true' : 'false'}
      data-lp-touch-version="v20"
    >
      {web ? null : <div className="lp-v17-dragbar lp-drag" aria-hidden />}
      <TabletRail />
      {readerPending ? (
        <div className="lp-t-reader-pending" data-testid="reader-reopening" aria-busy="true">
          {web ? null : <div className="lp-v17-dragbar lp-drag" aria-hidden />}
          <div className="lp-t-main lp-v17-main lp-v17-main--reader" />
        </div>
      ) : null}

      {reading ? (
        <div className="lp-t-reader-host lp-v17-reader-host" data-lp-screen-host="reader">
          <div className="lp-t-reader-screen" data-lp-screen="reader">
            <Suspense fallback={<div className="lp-t-main lp-v17-main lp-v17-main--reader" aria-busy="true" />}>
              <ReaderView />
            </Suspense>
          </div>
        </div>
      ) : null}

      {!reading && !readerPending && screen !== null ? (
        <>
          <div
            className="lp-t-main lp-v17-main"
            data-lp-screen-host={screenKey}
          >
            <div className="lp-t-layer lp-v17-layer" key={screenKey}>
              {screen}
            </div>
          </div>
          <ScanToast />
        </>
      ) : null}

      <DropImportZone />
      <WebReadOnlyBadge />
    </div>
  )
}
