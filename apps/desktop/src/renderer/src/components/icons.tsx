import type { SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement> & { size?: number }

/**
 * 图标底层。
 *
 * 2026-11-29 按 Lucide（ISC，https://lucide.dev）的几何重绘：
 * 参考 UI Moments 的线性图标观感 —— 同一条 1.5px 线宽、同一套端点半径、
 * 同一个 24 网格，小尺寸下不会有的粗有的细。Lucide 的 path 数据随本文件
 * 分发，版权归 Lucide 贡献者所有（ISC License）。少数语义图标（层级、
 * 子级、排序方向、窗口控制、品牌标记）仍是自绘，但共用同一网格。
 */
function Icon({ size = 16, children, ...rest }: IconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      shapeRendering="geometricPrecision"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}

/** 书 / 打开的书 */
export function BookIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M12 5v16" />
      <path d="M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z" />
    </Icon>
  )
}

/** 阅读统计（柱状图） */
export function ChartIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M3 3v16a2 2 0 0 0 2 2h16" />
      <path d="M7 15v3" />
      <path d="M12 9v9" />
      <path d="M17 5v13" />
    </Icon>
  )
}

/** 书库体检：放大镜里一颗心，和普通搜索区分 */
export function HealthIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M11 3a8 8 0 1 0 4.9 14.3L21 22" />
      <path d="M8.5 9.2c0-1 .8-1.8 1.8-1.8.7 0 1.3.4 1.6 1 .3-.6.9-1 1.6-1 1 0 1.8.8 1.8 1.8 0 2-3.4 4-3.4 4s-3.4-2-3.4-4Z" />
    </Icon>
  )
}

/** 编辑（方框 + 笔，和纯铅笔区分） */export function EditIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
    </Icon>
  )
}

/** 复制 */
export function CopyIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </Icon>
  )
}

/** 标签 */
export function TagIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" />
      <circle cx="7.5" cy="7.5" r=".5" fill="currentColor" />
    </Icon>
  )
}

/** 合集：多本书并排 */
export function CollectionIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="m16 6 4 14" />
      <path d="M12 6v14" />
      <path d="M8 8v12" />
      <path d="M4 4v16" />
    </Icon>
  )
}

/** 移动到目录 */
export function MoveIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M2 13h8" />
      <path d="M2 9V5a2 2 0 012-2h3.9a2 2 0 011.69.9l.81 1.2a2 2 0 001.67.9H20a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2v-1" />
      <path d="m7 16 3-3-3-3" />
    </Icon>
  )
}

/** 重命名：铅笔 */
export function PencilIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
      <path d="m15 5 4 4" />
    </Icon>
  )
}

/** 网格平铺视图 */
export function GridIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect width="7" height="7" x="3" y="3" rx="1" />
      <rect width="7" height="7" x="14" y="3" rx="1" />
      <rect width="7" height="7" x="14" y="14" rx="1" />
      <rect width="7" height="7" x="3" y="14" rx="1" />
    </Icon>
  )
}

/** 列表视图 */
export function ListIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M3 5h.01" />
      <path d="M3 12h.01" />
      <path d="M3 19h.01" />
      <path d="M8 5h13" />
      <path d="M8 12h13" />
      <path d="M8 19h13" />
    </Icon>
  )
}

/** Cover Flow：中间一本正面，两侧各一本斜插 */
export function CoverFlowIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect width="7" height="12" x="8.5" y="6" rx="1" />
      <path d="M5 8.5 3 10v4l2 1.5" />
      <path d="M19 8.5 21 10v4l-2 1.5" />
      <path d="M12 18v2" />
    </Icon>
  )
}

/** 书脊视图：一排竖着的书 */
export function SpineIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M4 5v14" />
      <path d="M8 5v14" />
      <path d="M12 5v14" />
      <path d="M16 5v14" />
      <path d="M20 5v14" />
      <path d="M4 9h4" />
      <path d="M16 14h4" />
    </Icon>
  )
}

/** 归档：带盖的盒子 */
export function ArchiveIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect width="20" height="5" x="2" y="3" rx="1" />
      <path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" />
      <path d="M10 12h4" />
    </Icon>
  )
}

/** 拖拽手柄：两列点 */
export function GripIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M9 5h.01" />
      <path d="M9 12h.01" />
      <path d="M9 19h.01" />
      <path d="M15 5h.01" />
      <path d="M15 12h.01" />
      <path d="M15 19h.01" />
    </Icon>
  )
}

/** 合并：两条线汇入一条 */
export function MergeIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M6 3v4a4 4 0 0 0 4 4h8" />
      <path d="M6 21v-4a4 4 0 0 1 4-4h8" />
      <path d="m15 8 3 3-3 3" />
    </Icon>
  )
}

/** 目录树视图 */
export function FolderTreeIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M20 10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2.5a1 1 0 0 1-.8-.4l-.9-1.2A1 1 0 0 0 15 3h-2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z" />
      <path d="M20 21a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1h-2.9a1 1 0 0 1-.88-.55l-.42-.85a1 1 0 0 0-.92-.6H13a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z" />
      <path d="M3 5a2 2 0 0 0 2 2h3" />
      <path d="M3 3v13a2 2 0 0 0 2 2h3" />
    </Icon>
  )
}

/** 远程挂载 */
export function RemoteIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M10 16h.01" />
      <path d="M2.212 11.577a2 2 0 0 0-.212.896V18a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5.527a2 2 0 0 0-.212-.896L18.55 5.11A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
      <path d="M21.946 12.013H2.054" />
      <path d="M6 16h.01" />
    </Icon>
  )
}

/** 文件夹 */
export function FolderIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
    </Icon>
  )
}

/** 网络 */
export function NetworkIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect x="16" y="16" width="6" height="6" rx="1" />
      <rect x="2" y="16" width="6" height="6" rx="1" />
      <rect x="9" y="2" width="6" height="6" rx="1" />
      <path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3" />
      <path d="M12 12V8" />
    </Icon>
  )
}

/** 云 */
export function CloudIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
    </Icon>
  )
}

/** 服务器 */
export function ServerIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect width="20" height="8" x="2" y="2" rx="2" ry="2" />
      <rect width="20" height="8" x="2" y="14" rx="2" ry="2" />
      <line  />
      <line  />
    </Icon>
  )
}

/** 搜索 */
export function SearchIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="m21 21-4.34-4.34" />
      <circle cx="11" cy="11" r="8" />
    </Icon>
  )
}

/** 听书 / 音频 */
export function HeadphonesIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
      <path d="M4 14h2a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H4z" />
      <path d="M20 14h-2a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h2z" />
    </Icon>
  )
}

/** 排序 */
export function SortIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="m21 16-4 4-4-4" />
      <path d="M17 20V4" />
      <path d="m3 8 4-4 4 4" />
      <path d="M7 4v16" />
    </Icon>
  )
}

/** 刷新 */
export function RefreshIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
    </Icon>
  )
}

/** 设置 */
export function GearIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" />
      <circle cx="12" cy="12" r="3" />
    </Icon>
  )
}

/** 左箭头 */
export function ChevronLeftIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="m15 18-6-6 6-6" />
    </Icon>
  )
}

/** 右箭头 */
export function ChevronRightIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="m9 18 6-6-6-6" />
    </Icon>
  )
}

/** 下箭头 */
export function ChevronDownIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="m6 9 6 6 6-6" />
    </Icon>
  )
}

/** 勾选 */
export function CheckIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M20 6 9 17l-5-5" />
    </Icon>
  )
}

/** 加 */
export function PlusIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </Icon>
  )
}

/** 减 */
export function MinusIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M5 12h14" />
    </Icon>
  )
}

/** 收藏（星形；实心由调用方通过 fill 控制） */
export function StarIcon({ filled = false, ...props }: IconProps & { filled?: boolean }): JSX.Element {
  return (
    <Icon {...props} fill={filled ? 'currentColor' : 'none'}>
      <path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z" />
    </Icon>
  )
}

/** 图片 / 封面 */
export function ImageIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </Icon>
  )
}

/** 全屏 / 退出全屏（四角箭头；`exit` 时箭头朝内） */
export function FullScreenIcon({ exit = false, ...props }: IconProps & { exit?: boolean }): JSX.Element {
  return (
    <Icon {...props}>
      {exit ? (
        <>
          <path d="M8 3v3a2 2 0 0 1-2 2H3" />
          <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
          <path d="M3 16h3a2 2 0 0 1 2 2v3" />
          <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
        </>
      ) : (
        <>
          <path d="M3 8h3a2 2 0 0 0 2-2V3" />
          <path d="M21 3h-3a2 2 0 0 0-2 2v3" />
          <path d="M3 21h3a2 2 0 0 0 2-2v-3" />
          <path d="M21 21h-3a2 2 0 0 1-2-2v-3" />
        </>
      )}
    </Icon>
  )
}

/** 书签（丝带；实心由调用方通过 fill 控制） */
export function BookmarkIcon({ filled = false, ...props }: IconProps & { filled?: boolean }): JSX.Element {
  return (
    <Icon {...props} fill={filled ? 'currentColor' : 'none'}>
      <path d="M6 3.5A1.5 1.5 0 0 1 7.5 2h9A1.5 1.5 0 0 1 18 3.5V21l-6-4-6 4z" />
    </Icon>
  )
}

/** 目录树（多级缩进的条目） */
export function OutlineIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M4 6h16" />
      <path d="M4 12h9" />
      <path d="M4 18h9" />
      <circle cx="17" cy="12" r="1" />
      <circle cx="17" cy="18" r="1" />
    </Icon>
  )
}

/** 清除筛选（小叉） */
export function XIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </Icon>
  )
}

/** 向上一层 / 提升到顶层（合集移动用） */
export function ArrowUpIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="m5 12 7-7 7 7" />
      <path d="M12 19V5" />
    </Icon>
  )
}

/** 导入：箭头落进托盘（拖拽导入 / 导出方向相反时按需镜像） */
export function ImportIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </Icon>
  )
}

/** 运行日志：带折角的文本页 + 行 */
export function LogIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M8 13h8" />
      <path d="M8 17h5" />
    </Icon>
  )
}

/** 删除 */
export function TrashIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M10 11v6" />
      <path d="M14 11v6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </Icon>
  )
}

/** AI / 亮点 */
export function SparkIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z" />
      <path d="M20 2v4" />
      <path d="M22 4h-4" />
      <circle cx="4" cy="20" r="2" />
    </Icon>
  )
}

/** 信息 */
export function InfoIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </Icon>
  )
}

/** 破损文件 */
export function BrokenFileIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" />
      <path d="M14 2v5a1 1 0 0 0 1 1h5" />
      <path d="m14.5 12.5-5 5" />
      <path d="m9.5 12.5 5 5" />
    </Icon>
  )
}

/** 层级：父子节点（自绘，语义比通用 network 更贴切） */
export function HierarchyIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <rect x="9" y="3" width="6" height="5" rx="1.5" />
      <rect x="3" y="16" width="6" height="5" rx="1.5" />
      <rect x="15" y="16" width="6" height="5" rx="1.5" />
      <path d="M12 8v3.5" />
      <path d="M6 16v-2.5a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 18 13.5V16" />
    </Icon>
  )
}

/** 加子级 */
export function SubtreeIcon(props: IconProps): JSX.Element {
  return (
    <Icon {...props}>
      <path d="M12 5v5.5" />
      <path d="M12 10.5H6.5a1.5 1.5 0 0 0-1.5 1.5v2" />
      <path d="M12 10.5h5.5a1.5 1.5 0 0 1 1.5 1.5v2" />
      <path d="M9.5 4h5" />
      <rect x="3" y="15" width="5" height="4.5" rx="1.4" />
      <rect x="16" y="15" width="5" height="4.5" rx="1.4" />
    </Icon>
  )
}

/** 排序方向切换：上下箭头（未选中的一侧压到 28% 不透明度） */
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

/** 应用锁：锁体 + 锁梁，单色描边，跟随 currentColor */
/** 图钉：右面板「固定」入口 */
export function PinIcon({ size = 14 }: { size?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6Z" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinejoin="round" />
      <path d="M12 14v7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

export function LockIcon({ size = 18 }: { size?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="5" y="10.5" width="14" height="9.5" rx="2.2" stroke="currentColor" strokeWidth="1.6" fill="none" />
      <path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <circle cx="12" cy="15.2" r="1.15" fill="currentColor" />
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
