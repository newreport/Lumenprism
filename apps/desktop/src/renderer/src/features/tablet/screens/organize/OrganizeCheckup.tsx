import { TouchOrganizeCheckup } from '@/features/touch-shared/organize/TouchOrganizeCheckup'
import { TabletPageHeader } from '../../shell/TabletPageHeader'

interface OrganizeCheckupProps {
  onBack: () => void
}

/**
 * 书库体检二级页（tablet 壳层）：逻辑与视图在 touch-shared，
 * 保留 tablet 专属 data-lp-screen="organize-health" 标记。
 */
export function OrganizeCheckup({ onBack }: OrganizeCheckupProps): JSX.Element {
  return (
    <TouchOrganizeCheckup
      onBack={onBack}
      Header={TabletPageHeader}
      rootTestId="organize-health-page"
      headerTestId="organize-health-header"
      screenMarker="organize-health"
    />
  )
}
