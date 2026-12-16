import { TouchOrganizeMembers } from '@/features/touch-shared/organize/TouchOrganizeMembers'
import { MobilePageHeader } from '../../shell/MobilePageHeader'

type OrganizeKind = 'tag' | 'collection'

interface OrganizeMembersPageProps {
  kind: OrganizeKind
  onBack: () => void
}

/**
 * 标签 / 合集成员页（mobile 壳层）：逻辑与视图在 touch-shared，
 * 这里保留两树共用的 testid 字面量合同；mobile 根不写 data-lp-screen。
 */
const ROOT_TEST_IDS = {
  tag: 'organize-tags-page',
  collection: 'organize-collections-page'
} as const

const HEADER_TEST_IDS = {
  tag: 'organize-tags-header',
  collection: 'organize-collections-header'
} as const

export function OrganizeMembersPage({ kind, onBack }: OrganizeMembersPageProps): JSX.Element {
  return (
    <TouchOrganizeMembers
      kind={kind}
      onBack={onBack}
      Header={MobilePageHeader}
      rootTestId={ROOT_TEST_IDS[kind]}
      headerTestId={HEADER_TEST_IDS[kind]}
    />
  )
}

export function OrganizeTags({ onBack }: { onBack: () => void }): JSX.Element {
  return <OrganizeMembersPage kind="tag" onBack={onBack} />
}
