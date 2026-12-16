/**
 * 触控设计系统组件层（DESIGN-TOUCH §1–§7）。
 *
 * 手机树 / 平板树共用；所有颜色、圆角、阴影、字号走全局主题变量，
 * 不写裸色值 / 裸字号 / !important / vh。组件只负责结构与交互，
 * 具体视觉由 styles/mobile/v20-ui.css 与 styles/tablet/v20-ui.css 提供。
 */
export { TOUCH_MOTION, useReducedMotion, touchTransition } from './motion'
export { TouchButton } from './TouchButton'
export type { TouchButtonProps, TouchButtonVariant, TouchButtonSize } from './TouchButton'
export { TouchPageHeader } from './TouchPageHeader'
export type { TouchPageHeaderProps, TouchHeaderAction } from './TouchPageHeader'
export { TouchTabs, TouchSubTabs } from './TouchTabs'
export type { TouchTabOption } from './TouchTabs'
export { TouchToolRow, TouchChip, TouchToolButton } from './TouchToolRow'
export { TouchSearchBar } from './TouchSearchBar'
export type { TouchSearchBarProps } from './TouchSearchBar'
export type { TouchToolRowProps, TouchChipProps, TouchToolButtonProps } from './TouchToolRow'
export {
  TouchRowGroup,
  TouchRow,
  TouchSwitchRow,
  TouchChoiceRow,
  TouchSliderRow
} from './TouchGroup'
export type {
  TouchRowGroupProps,
  TouchRowProps,
  TouchSwitchRowProps,
  TouchChoiceRowProps,
  TouchChoiceOption,
  TouchSliderRowProps
} from './TouchGroup'
export { TouchSheet } from './TouchSheet'
export type { TouchSheetProps } from './TouchSheet'
export { TouchEmptyState, TouchSkeleton } from './TouchStates'
export type { TouchEmptyStateProps, TouchSkeletonProps } from './TouchStates'
export { TouchCoverTile, TouchListRow } from './TouchTiles'
export type { TouchCoverTileProps, TouchListRowProps } from './TouchTiles'
