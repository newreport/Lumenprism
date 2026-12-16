import type { ComponentType, ReactNode, RefObject } from 'react'
import type { IconName } from '@/ui'

/**
 * 触控双树（mobile / tablet）共享屏的页头契约。
 *
 * 各树把自己的 MobilePageHeader / TabletPageHeader 作为 `Header` 传入；
 * 共享层不 import 任何一棵树的壳层或样式，也不写死 `data-lp-tree`。
 * 样式仍由外层各树 CSS 通过现有 class / data 属性命中。
 */
export interface TouchHeaderAction {
  key: string
  label: string
  icon: IconName
  onPress: () => void
  disabled?: boolean
}

export interface TouchHeaderProps {
  title: string
  count?: string | number
  subtitle?: string
  onBack?: () => void
  backLabel?: string
  actions?: TouchHeaderAction[]
  actionNodes?: ReactNode[]
  children?: ReactNode
  testid?: string
  headMode?: 'full' | 'actions-only'
}

export type TouchHeaderComponent = ComponentType<TouchHeaderProps>

/**
 * 触控双树二级子页胶囊条契约（MobileSubTabs / TabletSubTabs 结构一致）。
 * 泛型 T 由各屏的 view 联合类型推断；共享层只通过 props 传值，不 import 壳层。
 */
export type TouchSubTabsComponent = <T extends string>(props: {
  value: T
  options: ReadonlyArray<{ value: T; label: string }>
  onChange: (value: T) => void
  label: string
  testId?: string
  dataKey?: string
}) => JSX.Element

/**
 * 树专属滚动记忆 hook（mobile / tablet 的 useRememberScroll 签名一致）。
 * 由各树薄壳作为参数注入共享 model，避免共享层 import 任一壳层。
 */
export type TouchScrollMemory = <T extends HTMLElement = HTMLDivElement>(
  key: string
) => RefObject<T>
