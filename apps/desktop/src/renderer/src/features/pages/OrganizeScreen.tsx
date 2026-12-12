import { useAppStore } from '@/store/appStore'
import { OrganizeCollectionsPage } from './OrganizeCollectionsPage'
import { OrganizeHealthPage } from './OrganizeHealthPage'
import { OrganizeTagsPage } from './OrganizeTagsPage'

/**
 * 整理页路由：标签、合集、书库体检是三个独立页面，不再共用一个页面模块 + 分段切换。
 * 二级栏（OrganizeSub）负责在它们之间导航。
 */
export function OrganizeScreen(): JSX.Element {
  const view = useAppStore((state) => (state.route.name === 'organize' ? state.route.view : 'tags'))
  if (view === 'collections') return <OrganizeCollectionsPage />
  if (view === 'health') return <OrganizeHealthPage />
  return <OrganizeTagsPage />
}
