/**
 * Web 返回守卫的纯决策（无 store / DOM 依赖，验收脚本可直接 import）。
 *
 * 输入当前路由、手机设置组状态与布局档位，输出一次浏览器返回应做的动作：
 *
 * - `close-settings-leaf`：手机设置组详情页（QQ 式两级），先回组列表；
 * - `go-back`：阅读器等非主界面，走应用自己的路由栈；
 * - `exit-prompt`：已在书库 / 续读 / 工作台（笔记·整理·统计）/ 设置主界面，
 *   进入「再按一次退出」计数。
 *
 * 桌面树没有手机设置组这一层；设置是单列滚动页，直接算主界面。
 */
import type { Route } from '@/store/slices/route'
import type { MobileSettingsGroup } from '@/store/slices/mobile'
import type { LayoutTier } from '../../../shared/responsive'

export type WebBackAction = 'close-settings-leaf' | 'go-back' | 'exit-prompt'

export interface WebBackDecisionState {
  route: Route
  mobileSettingsGroup: MobileSettingsGroup | null
  tier: LayoutTier
}

export function decideWebBackAction(state: WebBackDecisionState): WebBackAction {
  if (state.tier !== 'expanded' && state.mobileSettingsGroup !== null) {
    return 'close-settings-leaf'
  }
  if (state.route.name === 'reader') {
    return 'go-back'
  }
  return 'exit-prompt'
}
