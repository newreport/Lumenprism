import { useAppStore } from '@/store/appStore'
import { LibrarySub } from './sub/LibrarySub'
import { ContinueSub } from './sub/ContinueSub'
import { NotesSub } from './sub/NotesSub'
import { StatsSub } from './sub/StatsSub'
import { OrganizeSub } from './sub/OrganizeSub'

/**
 * 二级栏：236px，按当前一级路由分派。
 * P0 的设置页仍是旧的整页 + 5 栏 dock，所以设置下不渲染二级栏，避免两套导航并存；
 * P1 换成 5 组 28 叶子的设置树后，这里再补 SettingsSub。
 */
export function AppSubSidebar(): JSX.Element | null {
  const route = useAppStore((state) => state.route)
  if (route.name === 'settings' || route.name === 'reader' || route.name === 'network') return null
  if (route.name === 'library') return <LibrarySub />
  if (route.name === 'continue') return <ContinueSub />
  if (route.name === 'notes') return <NotesSub />
  if (route.name === 'organize') return <OrganizeSub />
  return <StatsSub />
}
