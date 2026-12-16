import { TabletPageHeader } from '../../shell/TabletPageHeader'
import { TabletSubTabs } from '../../shell/TabletSubTabs'
import { useRememberScroll } from '../../shell/scrollMemory'
import {
  TouchStatsBody,
  TouchStatsHeader,
  useTouchStatsModel
} from '@/features/touch-shared/screens/stats/TouchStatsScreen'

/**
 * 平板统计屏（tablet 壳层）。
 *
 * 统计数据 / 目标编辑 / 成就 / 记录等逻辑与视图在 touch-shared；
 * 页头与子页签在滚动容器外，这里保留该布局差异、view 入参、滚动记忆与 testid 合同。
 */
export function TabletStatsScreen({ view }: { view: string }): JSX.Element {
  const model = useTouchStatsModel(view, useRememberScroll)

  return (
    <div className="lp-v17-stats" data-testid="stats-page" data-lp-screen="stats">
      <TouchStatsHeader
        model={model}
        Header={TabletPageHeader}
        SubTabs={TabletSubTabs}
        tabsTestId="tablet-stats-tabs"
      />
      <div
        ref={model.scrollRef}
        className="lp-v17-scroll lp-v17-stats-scroll"
        data-lp-scroll
        data-testid="stats-scroll"
      >
        <TouchStatsBody model={model} />
      </div>
    </div>
  )
}
