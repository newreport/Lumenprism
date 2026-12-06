import { useAppStore } from '@/store/appStore'
import { OrganizeCollectionsPage } from './OrganizeCollectionsPage'
import { OrganizeTagsPage } from './OrganizeTagsPage'

/**
 * 整理页路由：标签与合集是两个独立页面，不再共用一个页面模块 + 分段切换。
 * 二级栏（OrganizeSub）负责在两者之间导航。
 */
export function OrganizeScreen(): JSX.Element {
  const view = useAppStore((state) => (state.route.name === 'organize' ? state.route.view : 'tags'))
  return view === 'collections' ? <OrganizeCollectionsPage /> : <OrganizeTagsPage />
}
