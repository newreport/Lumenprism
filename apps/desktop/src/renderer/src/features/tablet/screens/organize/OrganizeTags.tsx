import { TouchOrganizeMembers } from '@/features/touch-shared/organize/TouchOrganizeMembers'
import { TabletPageHeader } from '../../shell/TabletPageHeader'

type OrganizeKind = 'tag' | 'collection'

interface OrganizeMembersPageProps {
  kind: OrganizeKind
  onBack: () => void
}

/**
 * 标签 / 合集成员页（tablet 壳层）：逻辑与视图在 touch-shared，
 * 保留 tablet 专属 data-lp-screen 标记与两树共用的 testid 字面量合同。
 */
const ROOT_TEST_IDS = {
  tag: 'organize-tags-page',
  collection: 'organize-collections-page'
} as const

const HEADER_TEST_IDS = {
  tag: 'organize-tags-header',
  collection: 'organize-collections-header'
} as const

const SCREEN_MARKERS = {
  tag: 'organize-tags',
  collection: 'organize-collections'
} as const

export function OrganizeMembersPage({ kind, onBack }: OrganizeMembersPageProps): JSX.Element {
  return (
    <TouchOrganizeMembers
      kind={kind}
      onBack={onBack}
      Header={TabletPageHeader}
      rootTestId={ROOT_TEST_IDS[kind]}
      headerTestId={HEADER_TEST_IDS[kind]}
      screenMarker={SCREEN_MARKERS[kind]}
    />
  )
}

export function OrganizeTags({ onBack }: { onBack: () => void }): JSX.Element {
  return <OrganizeMembersPage kind="tag" onBack={onBack} />
}
