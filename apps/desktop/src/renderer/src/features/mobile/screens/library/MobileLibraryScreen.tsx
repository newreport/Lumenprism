import { MobilePageHeader } from '@/features/mobile/shell/MobilePageHeader'
import { useRememberScroll } from '@/features/mobile/shell/scrollMemory'
import { useTouchLibraryModel } from '@/features/touch-shared/library/useTouchLibraryModel'
import { TouchLibraryScrollBody } from '@/features/touch-shared/library/TouchLibraryScrollBody'
import { TouchLibraryOverlays } from '@/features/touch-shared/library/TouchLibraryOverlays'

/**
 * 手机书库屏（mobile 壳层）。
 *
 * 列表 / 筛选 / 卡片 / 分页 / 多选等主体逻辑与视图在 touch-shared，
 * 这里只保留手机页头、滚动记忆与屏根 / 滚动容器的壳层结构和 testid 合同。
 * 响应式列数（768/1024/1180 等）仍由各树 CSS 按现有 class 命中，不在此写死。
 */
export function MobileLibraryScreen(): JSX.Element {
  const scrollRef = useRememberScroll<HTMLDivElement>('library')
  const model = useTouchLibraryModel(scrollRef)

  return (
    <div className="lp-v17-lib" data-lp-screen="library">
      <div
        ref={scrollRef}
        className="lp-v17-scroll lp-v17-lib-scroll"
        data-lp-scroll
        data-testid="library-scroller"
      >
        <TouchLibraryScrollBody model={model} Header={MobilePageHeader} />
      </div>
      <TouchLibraryOverlays model={model} />
    </div>
  )
}
