import { TabletPageHeader } from '@/features/tablet/shell/TabletPageHeader'
import { TabletSubTabs } from '@/features/tablet/shell/TabletSubTabs'
import { useRememberScroll } from '@/features/tablet/shell/scrollMemory'
import {
  TouchContinueBody,
  useTouchContinueModel
} from '@/features/touch-shared/screens/continue/TouchContinueScreen'

/**
 * 平板续读屏（tablet 壳层）。
 *
 * 数据 / 分页 / 触底加载 / 卡片等逻辑与视图在 touch-shared，
 * 这里只保留平板页头、子页签、滚动记忆与屏根 / 滚动容器的壳层结构和 testid 合同。
 */
export function TabletContinueScreen(): JSX.Element {
  const model = useTouchContinueModel(useRememberScroll)

  return (
    <div className="lp-v17-continue" data-lp-screen="continue">
      <div
        ref={model.scrollRef}
        className="lp-v17-scroll lp-v17-continue-scroll"
        data-lp-scroll
        data-testid="continue-page"
        onScroll={model.handleScroll}
      >
        <TouchContinueBody
          model={model}
          Header={TabletPageHeader}
          SubTabs={TabletSubTabs}
          tabsTestId="tablet-continue-tabs"
        />
      </div>
    </div>
  )
}
