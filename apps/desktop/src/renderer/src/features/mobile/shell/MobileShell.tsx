// 手机树样式随 MobileShell chunk 动态加载；顺序保持壳层 → 各屏 → 共享 UI → 阅读器。
// v20：触控设计系统（DESIGN-TOUCH），旧 v17-*.css 已删除。
import '../../../styles/mobile/v20-shell.css'
import '../../../styles/mobile/v20-library.css'
import '../../../styles/mobile/v20-continue.css'
import '../../../styles/mobile/v20-notes.css'
import '../../../styles/mobile/v20-stats.css'
import '../../../styles/mobile/v20-workbench.css'
import '../../../styles/mobile/v20-settings.css'
import '../../../styles/mobile/v20-reader.css'
import '../../../styles/mobile/v20-ui.css'
import { Suspense, lazy, useCallback } from 'react'
import { LockScreen } from '@/components/LockScreen'
import { ScanToast } from '@/components/ScanToast'
import { DropImportZone } from '@/components/DropImportZone'
import { WebReadOnlyBadge } from '@/components/WebReadOnlyBadge'
import { useAppStore } from '@/store/appStore'
import { t } from '@/lib/i18n'
import { useShellBoot } from '@/features/shell/shellBoot'
import { routeChunkLoaders } from '@/features/shell/routeChunks'
import { isWebMode } from '@/lib/webMode'
import { MobileDock } from './MobileDock'
import { WorkbenchTabs } from './WorkbenchTabs'
import { isTripleRoute } from './mobileRoutes'
import { MobileLibraryScreen } from '../screens/library/MobileLibraryScreen'
import { MobileContinueScreen } from '../screens/continue/MobileContinueScreen'
import { MobileNotesScreen } from '../screens/notes/MobileNotesScreen'
import { MobileOrganizeScreen } from '../screens/organize/MobileOrganizeScreen'
import { MobileStatsScreen } from '../screens/stats/MobileStatsScreen'
import { MobileSettingsScreen } from '../screens/settings/MobileSettingsScreen'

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
 * 手机树壳层（第十七批全量重做）。
 *
 * 架构硬规则：**同一时刻只挂载当前屏**。上一版把书库永远挂在 DOM 里（hidden 靠
 * 隐藏层 class），切到续读 / 设置后 1600 行的书库组件 + 20 张封面卡仍在跑，
 * 和「整理页旧屏隐藏但不卸载」是同一个病。现在这里是 `if/else` 分支：
 * 屏幕根节点带 `data-lp-screen="<库|续读|笔记|整理|统计|设置>"`，滚动位置靠
 * `shell/scrollMemory`（store 里的 `scrollMemory`）恢复，不靠保留 DOM。
 *
 * 每个屏幕自己带页头（`shell/MobilePageHeader`）；三合一（笔记 / 整理 / 统计）
 * 的三个分段由 `shell/WorkbenchTabs` 放在屏幕上方，切换即卸载旧屏、挂载新屏。
 */
export function MobileShell(): JSX.Element {
  const web = isWebMode()
  const route = useAppStore((state) => state.route)
  const session = useAppStore((state) => state.session)
  const openBook = useAppStore((state) => state.openBook)
  const pushToast = useAppStore((state) => state.pushToast)
  const { lockChecked, lockStatus, setLockStatus, reopening } = useShellBoot()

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
      <div className="lp-v17-shell lp-t20-shell" data-lp-tree-root="mobile" data-lp-touch-version="v20">
        {web ? null : <div className="lp-v17-dragbar lp-drag" aria-hidden />}
        <div className="lp-v17-main">
          <div className="lp-v17-skeleton" aria-busy="true" />
        </div>
        <MobileDock />
      </div>
    )
  }

  if (lockStatus?.locked === true) {
    return (
      <div className="lp-v17-shell lp-t20-shell" data-lp-tree-root="mobile" data-lp-touch-version="v20">
        {web ? null : <div className="lp-v17-dragbar lp-drag" aria-hidden />}
        <div className="lp-v17-main lp-v17-main--lock">
          <LockScreen initialStatus={lockStatus} onUnlocked={setLockStatus} />
        </div>
        <MobileDock />
        <WebReadOnlyBadge />
      </div>
    )
  }

  const readerPending =
    route.name === 'reader' && (reopening !== null || session?.book.id !== route.bookId)
  const reading = route.name === 'reader' && session !== null && !readerPending

  /* ── 当前屏：唯一的 if/else，只渲染一个 ─────────────────────────────── */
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
      screen = <MobileLibraryScreen />
    }
  } else if (route.name === 'continue') {
    screen = <MobileContinueScreen />
  } else if (route.name === 'notes') {
    screen = <MobileNotesScreen />
  } else if (route.name === 'organize') {
    screen = <MobileOrganizeScreen view={route.view} />
  } else if (route.name === 'stats') {
    screen = <MobileStatsScreen view={route.view} />
  } else if (route.name === 'settings') {
    screen = <MobileSettingsScreen />
  }

  const triple = isTripleRoute(route)
  const currentTriple = triple ? route.name : null

  return (
    <div className="lp-v17-shell" data-lp-tree-root="mobile" data-lp-route={route.name}>
      {readerPending ? (
        <div className="lp-v17-shell" data-testid="reader-reopening" aria-busy="true">
          {web ? null : <div className="lp-v17-dragbar lp-drag" aria-hidden />}
          <div className="lp-v17-main lp-v17-main--reader" />
        </div>
      ) : null}

      {reading ? (
        <div className="lp-v17-reader-host" data-lp-screen="reader">
          <Suspense fallback={<div className="lp-v17-main lp-v17-main--reader" aria-busy="true" />}>
            <ReaderView />
          </Suspense>
        </div>
      ) : null}

      {!reading && !readerPending && screen !== null ? (
        <>
          <div className="lp-v17-main" data-lp-mobile-main data-lp-screen-host={screenKey}>
            {triple && currentTriple !== null ? <WorkbenchTabs current={currentTriple} /> : null}
            <div className="lp-v17-layer" data-lp-screen={screenKey} key={screenKey}>
              {screen}
            </div>
          </div>
          <MobileDock />
          <ScanToast />
        </>
      ) : null}

      <DropImportZone />
      <WebReadOnlyBadge />
    </div>
  )
}