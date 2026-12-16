import { useEffect, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import type { OrganizeView } from '@/store/slices/route'
import { OrganizeHome } from './OrganizeHome'
import { OrganizeCheckup } from './OrganizeCheckup'
import { OrganizeTags } from './OrganizeTags'
import { OrganizeCollections } from './OrganizeCollections'

export interface TabletOrganizeScreenProps {
  /** 路由上的 view：tags 是根屏默认值，health / collections 表示直接落在二级页。 */
  view: OrganizeView
}

/**
 * 整理屏（第十七批迁入 screens/organize，语义沿用第十六批重写结果）：
 * 根屏 = 三个组行（标签 / 合集 / 书库体检）；二级页按需挂载，同一时刻只挂一个。
 * 二级页不是路由页，用本地 state 管；路由 view 变化（如从别处直跳 health）时同步。
 */
export function TabletOrganizeScreen({ view }: TabletOrganizeScreenProps): JSX.Element {
  const pushRoute = useAppStore((state) => state.pushRoute)
  const [section, setSection] = useState<OrganizeView | null>(() =>
    view === 'tags' ? null : view
  )

  useEffect(() => {
    setSection(view === 'tags' ? null : view)
  }, [view])

  useEffect(() => {
    const onScrollTop = (event: Event): void => {
      if ((event as CustomEvent<string>).detail !== 'organize') return
      setSection(null)
      pushRoute({ name: 'organize', view: 'tags' })
    }
    window.addEventListener('lp-scroll-top', onScrollTop)
    return () => window.removeEventListener('lp-scroll-top', onScrollTop)
  }, [pushRoute])

  const openSection = (next: OrganizeView): void => {
    setSection(next)
    pushRoute({ name: 'organize', view: next })
  }

  const backHome = (): void => {
    setSection(null)
    pushRoute({ name: 'organize', view: 'tags' })
  }

  if (section === null) return <OrganizeHome onOpen={openSection} />
  if (section === 'health') return <OrganizeCheckup onBack={backHome} />
  if (section === 'tags') return <OrganizeTags onBack={backHome} />
  return <OrganizeCollections onBack={backHome} />
}