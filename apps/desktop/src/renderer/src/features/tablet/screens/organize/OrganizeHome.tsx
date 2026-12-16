import type { OrganizeView } from '@/store/slices/route'
import { TouchOrganizeHome } from '@/features/touch-shared/organize/TouchOrganizeHome'
import { TabletPageHeader } from '../../shell/TabletPageHeader'

interface OrganizeHomeProps {
  onOpen: (view: OrganizeView) => void
}

/**
 * 整理根屏（tablet 壳层）：视图与数据逻辑在 touch-shared，
 * 这里只保留平板页头、tablet 卡片 testid 与 data-lp-screen 标记。
 */
export function OrganizeHome({ onOpen }: OrganizeHomeProps): JSX.Element {
  return (
    <TouchOrganizeHome
      onOpen={onOpen}
      Header={TabletPageHeader}
      rootTestId="organize-landing-page"
      headerTestId="mobile-organize-header"
      cardTestIds={{
        tags: 'tablet-organize-tags',
        collections: 'tablet-organize-collections',
        health: 'tablet-organize-health'
      }}
      screenMarker="organize-landing"
    />
  )
}
