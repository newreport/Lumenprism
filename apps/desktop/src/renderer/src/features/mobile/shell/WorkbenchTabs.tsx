import { useAppStore } from '@/store/appStore'
import { useT } from '@/lib/i18n'
import { TouchTabs } from '../../touch-shared/ui'
import { TRIPLE_DEFAULT_VIEWS, TRIPLE_SEGMENTS } from './mobileRoutes'

/**
 * 三合一（笔记 / 整理 / 统计）顶部的下划线分段条（v20）。
 *
 * 切换 = 换路由，旧屏整棵卸载；当前项加粗 + 强调色下划线。
 * 契约保留：data-testid="mobile-workbench-tabs"、
 * data-lp-workbench="segments"、每个按钮 data-lp-workbench="<view>"。
 */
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
    <TouchTabs
      value={current}
      label={t('shell.dock.workbench')}
      testId="mobile-workbench-tabs"
      dataKey="data-lp-workbench"
      data-lp-workbench="segments"
      options={TRIPLE_SEGMENTS.map((segment) => ({
        value: segment.view,
        label: t(TAB_LABEL_KEY[segment.view])
      }))}
      onChange={(next) => {
        if (next === current) {
          window.dispatchEvent(
            new CustomEvent('lp-scroll-top', { detail: `workbench:${next}` })
          )
          return
        }
        setMobileTripleView(next)
        pushRoute(TRIPLE_DEFAULT_VIEWS[next])
      }}
    />
  )
}
