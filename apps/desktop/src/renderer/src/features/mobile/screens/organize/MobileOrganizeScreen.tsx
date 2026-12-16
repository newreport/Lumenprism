import type { OrganizeView } from '@/store/slices/route'
import { useOrganizeSection } from '@/features/touch-shared/organize/useOrganizeSection'
import { OrganizeHome } from './OrganizeHome'
import { OrganizeCheckup } from './OrganizeCheckup'
import { OrganizeTags } from './OrganizeTags'
import { OrganizeCollections } from './OrganizeCollections'

export interface MobileOrganizeScreenProps {
  /** 路由上的 view：tags 是根屏默认值，health / collections 表示直接落在二级页。 */
  view: OrganizeView
}

/**
 * 整理屏（mobile 壳层）：根屏 = 三个组行（标签 / 合集 / 书库体检）；
 * 二级页按需挂载，同一时刻只挂一个。切换状态与路由同步在 touch-shared。
 */
export function MobileOrganizeScreen({ view }: MobileOrganizeScreenProps): JSX.Element {
  const { section, openSection, backHome } = useOrganizeSection(view)

  if (section === null) return <OrganizeHome onOpen={openSection} />
  if (section === 'health') return <OrganizeCheckup onBack={backHome} />
  if (section === 'tags') return <OrganizeTags onBack={backHome} />
  return <OrganizeCollections onBack={backHome} />
}
