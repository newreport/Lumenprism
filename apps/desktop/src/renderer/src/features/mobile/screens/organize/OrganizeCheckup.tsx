import { TouchOrganizeCheckup } from '@/features/touch-shared/organize/TouchOrganizeCheckup'
import { MobilePageHeader } from '../../shell/MobilePageHeader'

interface OrganizeCheckupProps {
  onBack: () => void
}

/**
 * 书库体检二级页（mobile 壳层）：逻辑与视图在 touch-shared，
 * mobile 根不写 data-lp-screen。
 */
export function OrganizeCheckup({ onBack }: OrganizeCheckupProps): JSX.Element {
  return (
    <TouchOrganizeCheckup
      onBack={onBack}
      Header={MobilePageHeader}
      rootTestId="organize-health-page"
      headerTestId="organize-health-header"
    />
  )
}
