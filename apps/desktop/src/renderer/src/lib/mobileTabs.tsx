import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'

/**
 * 手机「工作台」的分段控件插槽（第十一批）。
 *
 * 工作台把笔记 / 整理 / 统计三页合成一个 dock 位，切换器必须长在**当前页的页头里**
 * （而不是页头上面再叠一条横栏，那样一屏会出现两条标题区）。
 *
 * `PageScaffold` 在手机树里读这个 context，把分段控件渲染进页头正下方；
 * 桌面树不读它，桌面三页各有各的一级栏位，不需要切换器。
 */
const MobileTabsContext = createContext<ReactNode>(null)

export function MobileTabsProvider({
  tabs,
  children
}: {
  tabs: ReactNode
  children: ReactNode
}): JSX.Element {
  return <MobileTabsContext.Provider value={tabs}>{children}</MobileTabsContext.Provider>
}

export function useMobileTabs(): ReactNode {
  return useContext(MobileTabsContext)
}
