import { CatalogDialog } from '@/components/CatalogDialog'

/** 网络书库：把原「网络书库」弹窗升成书库 → 来源下的独立页面。 */
export function NetworkScreen(): JSX.Element {
  return (
    <div className="h-full min-w-0" data-lp-scroll data-testid="network-screen">
      <CatalogDialog variant="page" onClose={() => undefined} />
    </div>
  )
}
