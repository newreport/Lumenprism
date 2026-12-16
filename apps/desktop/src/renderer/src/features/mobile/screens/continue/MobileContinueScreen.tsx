import { MobilePageHeader } from '@/features/mobile/shell/MobilePageHeader'
import { MobileSubTabs } from '@/features/mobile/shell/MobileSubTabs'
import { useRememberScroll } from '@/features/mobile/shell/scrollMemory'
import {
  TouchContinueBody,
  useTouchContinueModel
} from '@/features/touch-shared/screens/continue/TouchContinueScreen'

/**
 * 手机续读屏（mobile 壳层）。
 *
 * 数据 / 分页 / 触底加载 / 卡片等逻辑与视图在 touch-shared，
 * 这里只保留手机页头、子页签、滚动记忆与屏根 / 滚动容器的壳层结构和 testid 合同。
 */
export function MobileContinueScreen(): JSX.Element {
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
          Header={MobilePageHeader}
          SubTabs={MobileSubTabs}
          tabsTestId="mobile-continue-tabs"
        />
      </div>
    </div>
  )
}
