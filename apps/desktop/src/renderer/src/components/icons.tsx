import type { SVGProps } from 'react'
import { Icon } from '@/ui/icons'
import type { IconName, IconProps } from '@/ui/icons'

type LegacyIconProps = Omit<SVGProps<SVGSVGElement>, 'name' | 'filled'> & {
  size?: number
  filled?: boolean
}

/** 尺寸只允许 16 / 20 / 24；旧调用点传入的零散尺寸在这里归一到三档。 */
function nearest(size: number): 16 | 20 | 24 {
  if (size <= 16) return 16
  if (size <= 20) return 20
  return 24
}

/** 旧图标出口的兼容层：图形本体统一在 ui/icons.tsx，这里只做旧名字映射。 */
function legacy(name: IconName, { size = 16, filled = false, ...rest }: LegacyIconProps): JSX.Element {
  return <Icon {...(rest as IconProps)} name={name} size={nearest(size)} filled={filled} />
}

export function BookIcon(props: LegacyIconProps): JSX.Element {
  return legacy('book', props)
}

export function EditIcon(props: LegacyIconProps): JSX.Element {
  return legacy('edit', props)
}

export function PencilIcon(props: LegacyIconProps): JSX.Element {
  return legacy('edit', props)
}

export function CopyIcon(props: LegacyIconProps): JSX.Element {
  return legacy('copy', props)
}

export function TagIcon(props: LegacyIconProps): JSX.Element {
  return legacy('tag', props)
}

export function CollectionIcon(props: LegacyIconProps): JSX.Element {
  return legacy('collection', props)
}

export function MoveIcon(props: LegacyIconProps): JSX.Element {
  return legacy('folder-move', props)
}

export function GridIcon(props: LegacyIconProps): JSX.Element {
  return legacy('grid', props)
}

export function GripIcon(props: LegacyIconProps): JSX.Element {
  return legacy('grip', props)
}

export function MergeIcon(props: LegacyIconProps): JSX.Element {
  return legacy('merge', props)
}

export function FolderTreeIcon(props: LegacyIconProps): JSX.Element {
  return legacy('folder-tree', props)
}

export function FolderIcon(props: LegacyIconProps): JSX.Element {
  return legacy('folder', props)
}

export function NetworkIcon(props: LegacyIconProps): JSX.Element {
  return legacy('network', props)
}

export function CloudIcon(props: LegacyIconProps): JSX.Element {
  return legacy('cloud', props)
}

export function ServerIcon(props: LegacyIconProps): JSX.Element {
  return legacy('server', props)
}

export function SearchIcon(props: LegacyIconProps): JSX.Element {
  return legacy('search', props)
}

export function RefreshIcon(props: LegacyIconProps): JSX.Element {
  return legacy('refresh', props)
}

export function ChevronLeftIcon(props: LegacyIconProps): JSX.Element {
  return legacy('chevron-left', props)
}

export function ChevronRightIcon(props: LegacyIconProps): JSX.Element {
  return legacy('chevron-right', props)
}

export function ChevronDownIcon(props: LegacyIconProps): JSX.Element {
  return legacy('chevron-down', props)
}

export function CheckIcon(props: LegacyIconProps): JSX.Element {
  return legacy('check', props)
}

export function PlusIcon(props: LegacyIconProps): JSX.Element {
  return legacy('plus', props)
}

export function MinusIcon(props: LegacyIconProps): JSX.Element {
  return legacy('minus', props)
}

export function ImageIcon(props: LegacyIconProps): JSX.Element {
  return legacy('image', props)
}

export function BookmarkIcon(props: LegacyIconProps): JSX.Element {
  return legacy('bookmark', props)
}

export function OutlineIcon(props: LegacyIconProps): JSX.Element {
  return legacy('outline', props)
}

export function XIcon(props: LegacyIconProps): JSX.Element {
  return legacy('close', props)
}

export function ImportIcon(props: LegacyIconProps): JSX.Element {
  return legacy('download', props)
}

export function LogIcon(props: LegacyIconProps): JSX.Element {
  return legacy('log', props)
}

export function TrashIcon(props: LegacyIconProps): JSX.Element {
  return legacy('trash', props)
}

export function SparkIcon(props: LegacyIconProps): JSX.Element {
  return legacy('spark', props)
}

export function InfoIcon(props: LegacyIconProps): JSX.Element {
  return legacy('info', props)
}

export function BrokenFileIcon(props: LegacyIconProps): JSX.Element {
  return legacy('broken-file', props)
}

export function HierarchyIcon(props: LegacyIconProps): JSX.Element {
  return legacy('hierarchy', props)
}

export function SubtreeIcon(props: LegacyIconProps): JSX.Element {
  return legacy('subtree', props)
}

export function LockIcon(props: LegacyIconProps): JSX.Element {
  return legacy('lock', props)
}

export function StarIcon({ filled = false, ...props }: LegacyIconProps): JSX.Element {
  return legacy('star', { ...props, filled })
}

export { PrismMark } from '@/ui/icons'
