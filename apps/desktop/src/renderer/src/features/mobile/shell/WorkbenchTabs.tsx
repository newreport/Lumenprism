import { useAppStore } from '@/store/appStore'
import { useT } from '@/lib/i18n'
import { TRIPLE_DEFAULT_VIEWS, TRIPLE_SEGMENTS } from './mobileRoutes'

/**
 * 三合一（笔记 / 整理 / 统计）顶部的等分分段条。
 *
 * 第十七批：它从旧 `MobileWorkbenchPage` 的页内 head 挪到壳层，固定在屏幕上方；
 * 切换 = 换路由，旧屏整棵卸载。三段整行等分（`flex: 1 1 0`），不许缩成内容宽。
 */
// t() 的 key 必须静态可见：三段的文案 key 在这里以字面量映射表钉死（与 TRIPLE_SEGMENTS.labelKey 一致）。
const TAB_LABEL_KEY = {
  notes: 'shell.rail.notes',
  organize: 'shell.rail.organize',
  stats: 'shell.rail.stats'
} as const

export function WorkbenchTabs({ current }: { current: 'notes' | 'organize' | 'stats' }): JSX.Element {
  const t = useT()
  const pushRoute = useAppStore((state) => state.pushRoute)
  const setMobileTripleView = useAppStore((state) => state.setMobileTripleView)

  return (
    <div
      role="tablist"
      aria-label={t('shell.dock.workbench')}
      className="lp-v17-seg"
      data-testid="mobile-workbench-tabs"
      data-lp-workbench="segments"
    >
      {TRIPLE_SEGMENTS.map((segment) => {
        const selected = segment.view === current
        return (
          <button
            key={segment.view}
            type="button"
            role="tab"
            aria-selected={selected}
            data-lp-workbench={segment.view}
            data-active={selected ? 'true' : undefined}
            onClick={() => {
              if (selected) {
                window.dispatchEvent(
                  new CustomEvent('lp-scroll-top', { detail: `workbench:${segment.view}` })
                )
                return
              }
              setMobileTripleView(segment.view)
              pushRoute(TRIPLE_DEFAULT_VIEWS[segment.view])
            }}
            className="lp-v17-seg-item"
          >
            {t(TAB_LABEL_KEY[segment.view])}
          </button>
        )
      })}
    </div>
  )
}