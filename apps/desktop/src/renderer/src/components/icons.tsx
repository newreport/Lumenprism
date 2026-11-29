import type { SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement> & { size?: number }

function Icon({ size = 16, children, ...rest }: IconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}

export function BookIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15.5H6.5A2.5 2.5 0 0 0 4 21V5.5Z" />
      <path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H19" />
    </Icon>
  )
}

export function EditIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M14.5 5.5 18.5 9.5" />
      <path d="M5 15.8 16.2 4.6a2 2 0 0 1 2.8 0l.4.4a2 2 0 0 1 0 2.8L8.2 19.4l-4.2.9.9-4.2Z" />
    </Icon>
  )
}

export function CopyIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5" />
    </Icon>
  )
}

export function TagIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M3.5 11.2V4.5A1 1 0 0 1 4.5 3.5h6.7a1 1 0 0 1 .7.3l8 8a1 1 0 0 1 0 1.4l-6.7 6.7a1 1 0 0 1-1.4 0l-8-8a1 1 0 0 1-.3-.7Z" />
      <circle cx="7.8" cy="7.8" r="1.2" />
    </Icon>
  )
}

/** 合集：多本书叠在一起 */
export function CollectionIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect x="7.5" y="3.5" width="13" height="13" rx="2.2" />
      <path d="M16.5 19.2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8.5" />
    </Icon>
  )
}

/** 排序方向切换：上下箭头 */
export function SortDirIcon({ direction, ...props }: IconProps & { direction?: 'asc' | 'desc' }): JSX.Element {
  const up = direction !== 'desc'
  return (
    <Icon {...props}>
      <path d="M7 4v16" opacity={up ? 1 : 0.28} />
      <path d="M3.6 7.4 7 4l3.4 3.4" opacity={up ? 1 : 0.28} />
      <path d="M17 20V4" opacity={up ? 0.28 : 1} />
      <path d="M20.4 16.6 17 20l-3.4-3.4" opacity={up ? 0.28 : 1} />
    </Icon>
  )
}

/** 移动到目录 */
export function MoveIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.2l2 2.4h8.8A1.5 1.5 0 0 1 21 9.9v8.6a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5Z" />
      <path d="M12 11.5v5" />
      <path d="M9.8 14.2 12 16.4l2.2-2.2" />
    </Icon>
  )
}

/** 重命名：铅笔 */
export function PencilIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M14.5 5.5 18.5 9.5" />
      <path d="M5 15.8 16.2 4.6a2 2 0 0 1 2.8 0l.4.4a2 2 0 0 1 0 2.8L8.2 19.4l-4.2.9.9-4.2Z" />
    </Icon>
  )
}

/** 层级：父子节点 */
export function HierarchyIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect x="9" y="3" width="6" height="5" rx="1.4" />
      <rect x="3" y="16" width="6" height="5" rx="1.4" />
      <rect x="15" y="16" width="6" height="5" rx="1.4" />
      <path d="M12 8v4" />
      <path d="M6 16v-2.2a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1V16" />
    </Icon>
  )
}

/** 网格平铺视图 */
export function GridIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.6" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
    </Icon>
  )
}

/** 列表样式（目录视图的呈现方式，与视图模式正交） */
export function ListIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M4 6.5h3M4 12h3M4 17.5h3" strokeWidth={2} />
      <path d="M10 6.5h10M10 12h10M10 17.5h10" strokeWidth={1.4} />
    </Icon>
  )
}

/** 目录树视图 */
export function FolderTreeIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect x="3" y="3.5" width="7" height="5" rx="1.4" />
      <rect x="14" y="15" width="7" height="5" rx="1.4" />
      <path d="M6.5 8.5v6a1 1 0 0 0 1 1H14" />
      <path d="M6.5 11.5h4a1 1 0 0 1 1 1v2.5" />
    </Icon>
  )
}

/** 远程挂载 */
export function RemoteIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect x="3" y="4" width="18" height="7" rx="1.8" />
      <rect x="3" y="13" width="18" height="7" rx="1.8" />
      <path d="M7 7.5h.01" />
      <path d="M7 16.5h.01" />
    </Icon>
  )
}

/** 加子级 */
export function SubtreeIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M12 5v6" />
      <path d="M12 11H6.5a1 1 0 0 0-1 1v2" />
      <path d="M12 11h5.5a1 1 0 0 1 1 1v2" />
      <path d="M9.5 4h5" />
      <rect x="3" y="15" width="5" height="4.5" rx="1.2" />
      <rect x="16" y="15" width="5" height="4.5" rx="1.2" />
    </Icon>
  )
}

export function FolderIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h9A1.5 1.5 0 0 1 21 10v7.5A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5v-10Z" />
    </Icon>
  )
}

export function NetworkIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect x="3" y="4" width="18" height="5" rx="1.5" />
      <rect x="3" y="15" width="18" height="5" rx="1.5" />
      <path d="M7 9v6M17 9v6" />
    </Icon>
  )
}

export function CloudIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M7.5 18.5a4 4 0 0 1-.5-7.97 5.5 5.5 0 0 1 10.55 1.1A3.5 3.5 0 0 1 17 18.5H7.5Z" />
    </Icon>
  )
}

export function ServerIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect x="3.5" y="3.5" width="17" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="17" height="7" rx="1.5" />
      <path d="M7 7h.01M7 17h.01" />
    </Icon>
  )
}

export function SearchIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </Icon>
  )
}

export function SortIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3" />
    </Icon>
  )
}

export function RefreshIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M20 11a8 8 0 1 0-2.4 5.7" />
      <path d="M20 4v6h-6" />
    </Icon>
  )
}

export function GearIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 14.5a1.6 1.6 0 0 0 .32 1.77l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.6 1.6 0 0 0-1.77-.32 1.6 1.6 0 0 0-.97 1.46V21a2 2 0 1 1-4 0v-.11a1.6 1.6 0 0 0-1.05-1.46 1.6 1.6 0 0 0-1.77.32l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.6 1.6 0 0 0 .32-1.77 1.6 1.6 0 0 0-1.46-.97H3a2 2 0 1 1 0-4h.11a1.6 1.6 0 0 0 1.46-1.05 1.6 1.6 0 0 0-.32-1.77l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.6 1.6 0 0 0 1.77.32H9a1.6 1.6 0 0 0 .97-1.46V3a2 2 0 1 1 4 0v.11a1.6 1.6 0 0 0 .97 1.46 1.6 1.6 0 0 0 1.77-.32l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.6 1.6 0 0 0-.32 1.77V9a1.6 1.6 0 0 0 1.46.97H21a2 2 0 1 1 0 4h-.11a1.6 1.6 0 0 0-1.46.97Z" />
    </Icon>
  )
}

export function ChevronLeftIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="m14.5 5-7 7 7 7" />
    </Icon>
  )
}

export function ChevronRightIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="m9.5 5 7 7-7 7" />
    </Icon>
  )
}

export function ChevronDownIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="m6 9.5 6 6 6-6" />
    </Icon>
  )
}

export function CheckIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="m4.5 12.5 4.5 4.5 10-11" />
    </Icon>
  )
}

export function PlusIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M12 5v14M5 12h14" />
    </Icon>
  )
}

export function MinusIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M5 12h14" />
    </Icon>
  )
}

export function TrashIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12" />
      <path d="M10.5 11v6M13.5 11v6" />
    </Icon>
  )
}

export function SparkIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M12 3.5 13.7 9l5.5 1.7-5.5 1.7L12 18l-1.7-5.6L4.8 10.7 10.3 9 12 3.5Z" />
    </Icon>
  )
}

export function InfoIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5M12 7.8h.01" />
    </Icon>
  )
}

/** 破损文件：无法识别的占位图标，不暗示任何可读格式 */
export function BrokenFileIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M6 3.5h7l5 5v12a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 6 3.5Z" />
      <path d="M13 3.5v5h5" />
      <path d="M9.2 13.2 12 16l2.8-2.8" />
      <path d="M12 16v3.2" />
    </Icon>
  )
}

/* 标题栏窗口控制：保留 1px 线条感，避免图标发虚 */
export function WindowMinimizeIcon(): JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M1 5.5h8" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
    </svg>
  )
}

export function WindowMaximizeIcon(): JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <rect x="1.25" y="1.25" width="7.5" height="7.5" rx="1" stroke="currentColor" strokeWidth="1" fill="none" />
    </svg>
  )
}

export function WindowRestoreIcon(): JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <rect x="1" y="3" width="6" height="6" rx="0.8" stroke="currentColor" strokeWidth="1" fill="none" />
      <path d="M3.4 2V1.6A.6.6 0 0 1 4 1h4.4a.6.6 0 0 1 .6.6V6a.6.6 0 0 1-.6.6H8" stroke="currentColor" strokeWidth="1" fill="none" />
    </svg>
  )
}

export function WindowCloseIcon(): JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M1.4 1.4l7.2 7.2M8.6 1.4L1.4 8.6" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
    </svg>
  )
}

/** 品牌标记：棱镜分光，纯几何自绘 */
export function PrismMark({ size = 20 }: { size?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="lp-prism-a" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#8b9cf7" />
          <stop offset="100%" stopColor="#5b6cf9" />
        </linearGradient>
        <linearGradient id="lp-prism-b" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#f5b96a" />
          <stop offset="60%" stopColor="#f1919f" />
          <stop offset="100%" stopColor="#a78bfa" />
        </linearGradient>
      </defs>
      <path d="M12 3.2 20 18.2H4L12 3.2Z" fill="url(#lp-prism-a)" opacity="0.92" />
      <path d="M12 3.2 12 18.2" stroke="#ffffff" strokeOpacity="0.5" strokeWidth="0.8" />
      <path d="M20 18.2h3" stroke="url(#lp-prism-b)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}
