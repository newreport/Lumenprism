import type { OrganizeView } from '@/store/slices/route'
import { TouchOrganizeHome } from '@/features/touch-shared/organize/TouchOrganizeHome'
import { MobilePageHeader } from '../../shell/MobilePageHeader'

interface OrganizeHomeProps {
  onOpen: (view: OrganizeView) => void
}

/**
 * 整理根屏（mobile 壳层）：视图与数据逻辑在 touch-shared，
 * 这里只保留手机页头、mobile 卡片 testid 合同；mobile 根不写 data-lp-screen。
 */
export function OrganizeHome({ onOpen }: OrganizeHomeProps): JSX.Element {
  return (
    <TouchOrganizeHome
      onOpen={onOpen}
      Header={MobilePageHeader}
      rootTestId="organize-landing-page"
      headerTestId="mobile-organize-header"
      cardTestIds={{
        tags: 'mobile-organize-card-tags',
        collections: 'mobile-organize-card-collections',
        health: 'mobile-organize-card-health'
      }}
    />
  )
}
