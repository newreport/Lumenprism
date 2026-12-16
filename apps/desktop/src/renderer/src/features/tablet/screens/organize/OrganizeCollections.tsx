import { OrganizeMembersPage } from './OrganizeTags'

interface OrganizeCollectionsProps {
  onBack: () => void
}

export function OrganizeCollections({ onBack }: OrganizeCollectionsProps): JSX.Element {
  return <OrganizeMembersPage kind="collection" onBack={onBack} />
}
