import { useCallback, useEffect, useState } from 'react'
import { useAppStore } from '@/store/appStore'
import type { OrganizeView } from '@/store/slices/route'

/**
 * 整理屏的二级页切换状态（mobile / tablet 共用）。
 *
 * 根屏 = 标签 / 合集 / 书库体检三个入口；二级页按需挂载，同一时刻只挂一个。
 * 二级页不是路由页，用本地 state 管；路由 view 变化（如从别处直跳 health）时同步。
 *
 * tablet 壳层额外的 `lp-scroll-top` 监听可直接复用返回的 `backHome`。
 */
export function useOrganizeSection(view: OrganizeView): {
  section: OrganizeView | null
  openSection: (next: OrganizeView) => void
  backHome: () => void
} {
  const pushRoute = useAppStore((state) => state.pushRoute)
  const [section, setSection] = useState<OrganizeView | null>(() =>
    view === 'tags' ? null : view
  )

  useEffect(() => {
    setSection(view === 'tags' ? null : view)
  }, [view])

  const openSection = useCallback(
    (next: OrganizeView): void => {
      setSection(next)
      pushRoute({ name: 'organize', view: next })
    },
    [pushRoute]
  )

  const backHome = useCallback((): void => {
    setSection(null)
    pushRoute({ name: 'organize', view: 'tags' })
  }, [pushRoute])

  return { section, openSection, backHome }
}
