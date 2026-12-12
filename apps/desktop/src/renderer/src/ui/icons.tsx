import { memo, type SVGProps } from 'react'
import type { IconName } from './types'
import type { ThemeIconSet } from '../../../shared/pluginApi/theme'
import { CYBER_PATHS } from './icons.cyber'
import { CLAY_PATHS } from './icons.clay'
import { Y2K_PATHS } from './icons.y2k'
import { BRUTAL_PATHS } from './icons.brutal'
import { useThemeStyleValue } from '@/lib/themeStyle'

export type { IconName } from './types'

/**
 * 基础层唯一的图标出口。
 *
 * 统一 24 网格；默认线宽 1.5、圆角端点；尺寸只允许 16 / 20 / 24。
 * 组件里不再内联 <svg> 路径，后续第三批迁移旧图标时也收进这里。
 *
 * 主题换图标集时整套换，每套只决定「字形 + 线宽 + 端点」三件事（见 ICON_SETS）：
 * `cyber` 折线方头 1.25、`clay` 圆胖气泡 2、`y2k` 电镀加粗 2.2、`brutal` 硬边 2.6，
 * 缺哪个名字就回落内置 PATHS（主题不能因为少画一个图标就让按钮空掉）。
 */
const ICON_SETS: Record<
  ThemeIconSet,
  { glyphs: Partial<Record<IconName, JSX.Element>>; strokeWidth: number; squareEnds: boolean }
> = {
  memphis: { glyphs: {}, strokeWidth: 1.5, squareEnds: false },
  cyber: { glyphs: CYBER_PATHS, strokeWidth: 1.25, squareEnds: true },
  clay: { glyphs: CLAY_PATHS, strokeWidth: 2, squareEnds: false },
  y2k: { glyphs: Y2K_PATHS, strokeWidth: 2.2, squareEnds: false },
  brutal: { glyphs: BRUTAL_PATHS, strokeWidth: 2.6, squareEnds: false }
}
export const PATHS: Record<IconName, JSX.Element> = {
  'arrow-left': <path d="M19 12H5m6-6-6 6 6 6" />,
  'arrow-right': <path d="M5 12h14m-6-6 6 6-6 6" />,
  'arrow-up': <path d="M12 19V5m-6 6 6-6 6 6" />,
  'chevron-left': <path d="m15 5-7 7 7 7" />,
  'chevron-right': <path d="m9 5 7 7-7 7" />,
  'chevron-down': <path d="m5 9 7 7 7-7" />,
  play: <path d="M8 5.5v13l10-6.5z" />,
  note: <path d="M5 4h10l4 4v12H5zM15 4v4h4M8 12h8M8 16h5" />,
  chart: <path d="M4 20V6M4 20h16M8 20v-6M12 20V9M16 20v-9M20 20v-4" />,
  sliders: <path d="M4 7h6M14 7h6M4 17h10M18 17h2M12 4v6M16 14v6" />,
  download: <path d="M12 3v12m-5-5 5 5 5-5M4 19h16" />,
  edit: <path d="M4 20h4l10-10-4-4L4 16zM14 4l4 4" />,
  bookmark: <path d="M7 4h10v16l-5-3.7L7 20z" />,
  outline: <path d="M4 6h4M4 12h4M4 18h4M11 6h9M11 12h9M11 18h9" />,
  fullscreen: (
    <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
  ),
  'fullscreen-exit': (
    <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
  ),
  immersive: (
    <path d="M4 4h16M4 20h16M8 8l4 4 4-4M8 16l4-4 4 4" />
  ),
  headphones: (
    <>
      <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
      <path d="M4 14h2.5a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM20 14h-2.5a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1H19a1 1 0 0 0 1-1z" />
    </>
  ),
  pause: (
    <>
      <path d="M9 5v14" />
      <path d="M15 5v14" />
    </>
  ),
  pin: (
    <>
      <path d="M9 3h6l-1 6 3 3v2H7v-2l3-3z" />
      <path d="M12 14v7" />
    </>
  ),
  spark: <path d="M12 3.5 13.8 9l5.7 1.8L13.8 12.6 12 18l-1.8-5.4L4.5 10.8 10.2 9zM18.5 16l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />,
  check: <path d="m5 12 4.5 4.5L19 7" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  folder: <path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h4l2 2h6.5A2.5 2.5 0 0 1 21 9.5v7A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5z" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4v-.2a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 10 3V2.8h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" />
    </>
  ),
  grid: (
    <>
      <rect x="4" y="4" width="6" height="6" rx="1.5" />
      <rect x="14" y="4" width="6" height="6" rx="1.5" />
      <rect x="4" y="14" width="6" height="6" rx="1.5" />
      <rect x="14" y="14" width="6" height="6" rx="1.5" />
    </>
  ),
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  book: <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5zM4 5.5v16" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  tag: <path d="M3 11V4h7l10 10-6 6L3 11Zm3.5-4h.01" />,
  collection: (
    <>
      <path d="M4 7.5h6l2 2h8v8.5A2 2 0 0 1 18 20H6a2 2 0 0 1-2-2z" />
      <path d="M7 4h10" />
    </>
  ),
  cloud: <path d="M7 18h10.5a3.5 3.5 0 0 0 .4-7A5.5 5.5 0 0 0 7.2 9.4 4.3 4.3 0 0 0 7 18Z" />,
  server: (
    <>
      <rect x="3.5" y="4" width="17" height="7" rx="2" />
      <rect x="3.5" y="13" width="17" height="7" rx="2" />
      <path d="M7 7.5h.01M7 16.5h.01" />
    </>
  ),
  network: (
    <>
      <circle cx="12" cy="5" r="2.5" />
      <circle cx="5" cy="18" r="2.5" />
      <circle cx="19" cy="18" r="2.5" />
      <path d="M12 7.5v5M5 15.5v-1h14v1" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  warning: (
    <>
      <path d="M12 4 3.5 19h17z" />
      <path d="M12 9v4M12 16h.01" />
    </>
  ),
  star: <path d="m12 4 2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.5-4.8 2.5.9-5.4L4.2 9.7l5.4-.8z" />,
  heart: <path d="M12 20s-7-4.4-7-9.2A4 4 0 0 1 12 8a4 4 0 0 1 7 2.8C19 15.6 12 20 12 20Z" />,
  external: <path d="M14 4h6v6M20 4l-8 8M19 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4" />,
  refresh: <path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6" />,
  maximize: <rect x="5" y="5" width="14" height="14" rx="1.5" />,
  'copy': (
    <>
    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
          <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </>
  ),
  'folder-move': (
    <>
    <path d="M2 13h8" />
          <path d="M2 9V5a2 2 0 012-2h3.9a2 2 0 011.69.9l.81 1.2a2 2 0 001.67.9H20a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2v-1" />
          <path d="m7 16 3-3-3-3" />
    </>
  ),
  'grip': (
    <>
    <path d="M9 5h.01" />
          <path d="M9 12h.01" />
          <path d="M9 19h.01" />
          <path d="M15 5h.01" />
          <path d="M15 12h.01" />
          <path d="M15 19h.01" />
    </>
  ),
  'merge': (
    <>
    <path d="M6 3v4a4 4 0 0 0 4 4h8" />
          <path d="M6 21v-4a4 4 0 0 1 4-4h8" />
          <path d="m15 8 3 3-3 3" />
    </>
  ),
  'folder-tree': (
    <>
    <path d="M20 10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2.5a1 1 0 0 1-.8-.4l-.9-1.2A1 1 0 0 0 15 3h-2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z" />
          <path d="M20 21a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1h-2.9a1 1 0 0 1-.88-.55l-.42-.85a1 1 0 0 0-.92-.6H13a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z" />
          <path d="M3 5a2 2 0 0 0 2 2h3" />
          <path d="M3 3v13a2 2 0 0 0 2 2h3" />
    </>
  ),
  'image': (
    <>
    <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
          <circle cx="9" cy="9" r="2" />
          <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </>
  ),
  'log': (
    <>
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <path d="M14 2v6h6" />
          <path d="M8 13h8" />
          <path d="M8 17h5" />
    </>
  ),
  'trash': (
    <>
    <path d="M10 11v6" />
          <path d="M14 11v6" />
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
          <path d="M3 6h18" />
          <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </>
  ),
  'broken-file': (
    <>
    <path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" />
          <path d="M14 2v5a1 1 0 0 0 1 1h5" />
          <path d="m14.5 12.5-5 5" />
          <path d="m9.5 12.5 5 5" />
    </>
  ),
  'hierarchy': (
    <>
    <rect x="9" y="3" width="6" height="5" rx="1.5" />
          <rect x="3" y="16" width="6" height="5" rx="1.5" />
          <rect x="15" y="16" width="6" height="5" rx="1.5" />
          <path d="M12 8v3.5" />
          <path d="M6 16v-2.5a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 18 13.5V16" />
    </>
  ),
  'subtree': (
    <>
    <path d="M12 5v5.5" />
          <path d="M12 10.5H6.5a1.5 1.5 0 0 0-1.5 1.5v2" />
          <path d="M12 10.5h5.5a1.5 1.5 0 0 1 1.5 1.5v2" />
          <path d="M9.5 4h5" />
          <rect x="3" y="15" width="5" height="4.5" rx="1.4" />
          <rect x="16" y="15" width="5" height="4.5" rx="1.4" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2.2" />
      <path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5" />
      <circle cx="12" cy="15.2" r="1.15" fill="currentColor" stroke="none" />
    </>
  ),
  restore: (
    <>
      <rect x="4" y="8" width="12" height="12" rx="1.5" />
      <path d="M8 8V5.5A1.5 1.5 0 0 1 9.5 4H19a1 1 0 0 1 1 1v9.5a1.5 1.5 0 0 1-1.5 1.5H16" />
    </>
  )
}

/**
 * 模块级字形缓存：`(iconSet, name)` → 最终渲染的 JSX 元素。
 *
 * 图标集切换时同屏几百个 Icon 都要换字形（SVG path 无法靠 CSS 换），
 * 这里把「集内查找 + 内置回落」从每次渲染的热路径上拿掉：首次遇到某个
 * (集, 名字) 时解析一次并缓存同一个元素引用，之后直接取。缓存不改变任何
 * 形状、线宽、端点与 fill 行为 —— 只是把原本每次渲染都做的查找提前。
 */
const GLYPH_CACHE = new Map<ThemeIconSet, Map<IconName, JSX.Element>>()

function resolveGlyph(iconSet: ThemeIconSet, name: IconName): JSX.Element {
  let table = GLYPH_CACHE.get(iconSet)
  if (table === undefined) {
    table = new Map<IconName, JSX.Element>()
    GLYPH_CACHE.set(iconSet, table)
  }
  const cached = table.get(name)
  if (cached !== undefined) return cached
  const set = ICON_SETS[iconSet] ?? ICON_SETS.memphis
  const glyph = set.glyphs[name] ?? PATHS[name]
  table.set(name, glyph)
  return glyph
}

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName
  size?: 16 | 20 | 24
  /** 视觉线宽；内置规格统一 1.5（16px 小图标 1.6）；cyber 图标集默认 1.25。 */
  strokeWidth?: number
  /** 收藏星等需要实心时置 true。 */
  filled?: boolean
}

/**
 * memo：父组件因无关状态（书库行、扫描进度等）重渲时，props 浅比较相同的
 * Icon 直接跳过。切图标集时 iconSet 快照变化，订阅仍会让所有 Icon 重渲一次
 * —— 这是换形状不可避免的成本，memo 只省「与图标集无关的重渲」。
 * filled / strokeWidth / size / className 等任一 prop 变化都会正常重渲。
 */
export const Icon = memo(function Icon({
  name,
  size = 20,
  strokeWidth,
  filled = false,
  className,
  ...rest
}: IconProps): JSX.Element {
  const iconSet = useThemeStyleValue('iconSet')
  const set = ICON_SETS[iconSet] ?? ICON_SETS.memphis
  const glyph = resolveGlyph(iconSet, name)
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={strokeWidth ?? set.strokeWidth}
      strokeLinecap={set.squareEnds ? 'square' : 'round'}
      strokeLinejoin={set.squareEnds ? 'miter' : 'round'}
      className={className}
      {...rest}
    >
      {glyph}
    </svg>
  )
})
Icon.displayName = 'Icon'

/** 品牌标记：棱镜分光，纯几何自绘。 */
export function PrismMark({ size = 20 }: { size?: 16 | 20 | 24 }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="lp-prism-a" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--lp-prism-a)" />
          <stop offset="100%" stopColor="var(--lp-prism-b)" />
        </linearGradient>
        <linearGradient id="lp-prism-b" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--lp-prism-c)" />
          <stop offset="55%" stopColor="var(--lp-prism-d)" />
          <stop offset="100%" stopColor="var(--lp-prism-e)" />
        </linearGradient>
      </defs>
      <path d="M12 3.2 20 18.2H4L12 3.2Z" fill="url(#lp-prism-a)" opacity="0.92" />
      <path d="M12 3.2v15" stroke="var(--lp-prism-hi)" strokeOpacity="0.5" strokeWidth="0.8" />
      <path d="M20 18.2h3" stroke="url(#lp-prism-b)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}
