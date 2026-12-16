import { MobilePageHeader } from '../../shell/MobilePageHeader'
import { MobileSubTabs } from '../../shell/MobileSubTabs'
import { useRememberScroll } from '../../shell/scrollMemory'
import {
  TouchNotesBody,
  TouchNotesHeader,
  useTouchNotesModel
} from '@/features/touch-shared/screens/notes/TouchNotesScreen'

/**
 * 手机笔记屏（mobile 壳层）。
 *
 * 数据加载 / 分组 / 导出等逻辑与视图在 touch-shared；
 * 页头与子页签在滚动容器外，这里保留该布局差异、滚动记忆与 testid 合同。
 */
export function MobileNotesScreen(): JSX.Element {
  const model = useTouchNotesModel(useRememberScroll)

  return (
    <div className="lp-v17-notes" data-testid="notes-page" data-lp-screen="notes">
      <TouchNotesHeader
        model={model}
        Header={MobilePageHeader}
        SubTabs={MobileSubTabs}
        tabsTestId="mobile-notes-tabs"
      />
      <div
        ref={model.scrollRef}
        className="lp-v17-scroll lp-v17-notes-scroll"
        data-lp-scroll
        data-testid="notes-scroll"
      >
        <TouchNotesBody model={model} />
      </div>
    </div>
  )
}
