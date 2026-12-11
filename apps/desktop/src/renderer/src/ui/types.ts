import type { ReactNode } from 'react'

/** 基础层图标名。图形本体在 icons.tsx，类型放这里让纯 TS 工具也能引用。 */
export type IconName =
  | 'arrow-left'
  | 'arrow-right'
  | 'arrow-up'
  | 'chevron-left'
  | 'chevron-right'
  | 'chevron-down'
  | 'check'
  | 'close'
  | 'search'
  | 'more'
  | 'plus'
  | 'minus'
  | 'folder'
  | 'settings'
  | 'grid'
  | 'list'
  | 'book'
  | 'clock'
  | 'tag'
  | 'collection'
  | 'cloud'
  | 'server'
  | 'network'
  | 'info'
  | 'warning'
  | 'star'
  | 'heart'
  | 'external'
  | 'refresh'
  | 'maximize'
  | 'restore'
  | 'play'
  | 'note'
  | 'chart'
  | 'sliders'
  | 'download'
  | 'edit'
  | 'bookmark'
  | 'outline'
  | 'fullscreen'
  | 'fullscreen-exit'
  | 'immersive'
  | 'headphones'
  | 'spark'
  | 'pause'
  | 'pin'
  | 'copy'
  | 'folder-move'
  | 'grip'
  | 'merge'
  | 'folder-tree'
  | 'image'
  | 'log'
  | 'trash'
  | 'broken-file'
  | 'hierarchy'
  | 'subtree'
  | 'lock'

/** 浮层锚点：视口坐标，OverlayHost 与 Menu / Popover 共用。 */
export interface AnchorPoint {
  x: number
  y: number
  width?: number
  height?: number
}

export interface MenuItem {
  id: string
  label: string
  icon?: IconName
  shortcut?: string
  disabled?: boolean
  danger?: boolean
  checked?: boolean
  separatorBefore?: boolean
  onSelect?: () => void
}

export interface MenuSection {
  id: string
  label?: string
  items: MenuItem[]
}

export type ToastTone = 'neutral' | 'success' | 'warning' | 'danger'

/** 调用方传入的动作（带闭包）；store 会把它登记成 id 后再存。 */
export interface ToastActionInput {
  label: string
  onAction: () => void
}

/** 存进 store 的动作：只有 id，可快照、可序列化。 */
export interface ToastAction {
  label: string
  actionId: string
}

export interface ToastMessage {
  id: string
  message: string
  tone?: ToastTone
  action?: ToastAction
  /** 兼容旧 pushToast：一条提示可以带多个动作。 */
  actions?: ToastAction[]
  /** 毫秒；0 表示不自动消失。 */
  duration?: number
}

export interface SegmentedOption<T extends string = string> {
  value: T
  label: string
  icon?: IconName
  disabled?: boolean
  /** 悬停提示；不给就不渲染 title。 */
  title?: string
}

export interface OverlayRenderContext {
  close: () => void
}

export interface OverlayContent {
  id: string
  render: (context: OverlayRenderContext) => ReactNode
}
