import type { IconName } from './types'

/**
 * 新粗野主义图标集（主题 `style.iconSet: 'brutal'`）。
 *
 * 造型语言：粗黑实描边 + 方正块面 + 贴纸感。外层 Icon 给 2.6 线宽、
 * 圆头圆角；这里只画 path / rect / line / polygon 本体，不写外层 svg，
 * 不写 strokeWidth（个别局部层次可在 1.8–3.4 之间自取）。
 *
 * - 优先直角矩形、梯形、三角；需要圆角时 rx ≤ 1.5。
 * - 网格全部对齐整数坐标，避免半像素糊边。
 * - 大量 fill="currentColor" 的实心黑块贴在轮廓里，形成厚贴纸层次。
 * - 24 网格，viewBox 固定 `0 0 24 24`；宿主负责外层 svg。
 * - 必须覆盖 `IconName` 的全部名字；少一个宿主会回落内置图标。
 */
export const BRUTAL_PATHS: Partial<Record<IconName, JSX.Element>> = {
  'arrow-left': (
    <>
      <rect x="9" y="10" width="12" height="4" rx="1" fill="currentColor" stroke="none" />
      <path d="M10 5 3 12l7 7z" fill="currentColor" stroke="none" />
    </>
  ),
  'arrow-right': (
    <>
      <rect x="3" y="10" width="12" height="4" rx="1" fill="currentColor" stroke="none" />
      <path d="M14 5l7 7-7 7z" fill="currentColor" stroke="none" />
    </>
  ),
  'arrow-up': (
    <>
      <rect x="10" y="9" width="4" height="12" rx="1" fill="currentColor" stroke="none" />
      <path d="M5 10l7-7 7 7z" fill="currentColor" stroke="none" />
    </>
  ),

  'chevron-left': (
    <path d="M14 4 6 12l8 8 3-3-6-5 6-5z" fill="currentColor" stroke="none" />
  ),
  'chevron-right': (
    <path d="M10 4l8 8-8 8-3-3 6-5-6-5z" fill="currentColor" stroke="none" />
  ),
  'chevron-down': (
    <path d="M4 10l8 8 8-8-3-3-5 5-5-5z" fill="currentColor" stroke="none" />
  ),

  check: <path d="M3 12l4 4L20 4l2 2L7 21l-6-6z" fill="currentColor" stroke="none" />,
  close: (
    <>
      <rect x="4" y="10" width="16" height="4" rx="1" fill="currentColor" stroke="none" transform="rotate(45 12 12)" />
      <rect x="4" y="10" width="16" height="4" rx="1" fill="currentColor" stroke="none" transform="rotate(-45 12 12)" />
    </>
  ),

  search: (
    <>
      <rect x="4" y="4" width="12" height="12" rx="1" />
      <path d="M15 15l5 5" />
    </>
  ),

  more: (
    <>
      <rect x="4" y="10" width="4" height="4" rx="1" fill="currentColor" stroke="none" />
      <rect x="10" y="10" width="4" height="4" rx="1" fill="currentColor" stroke="none" />
      <rect x="16" y="10" width="4" height="4" rx="1" fill="currentColor" stroke="none" />
    </>
  ),

  plus: (
    <>
      <rect x="10" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none" />
      <rect x="4" y="10" width="16" height="4" rx="1" fill="currentColor" stroke="none" />
    </>
  ),
  minus: <rect x="4" y="10" width="16" height="4" rx="1" fill="currentColor" stroke="none" />,

  folder: (
    <>
      <path d="M3 7h5l2 2h11v11H3z" />
      <rect x="6" y="13" width="12" height="2" fill="currentColor" stroke="none" />
      <rect x="6" y="17" width="8" height="2" fill="currentColor" stroke="none" />
    </>
  ),

  settings: (
    <>
      <rect x="6" y="6" width="12" height="12" rx="1" />
      <rect x="10" y="2" width="4" height="4" rx="1" fill="currentColor" stroke="none" />
      <rect x="10" y="2" width="4" height="4" rx="1" fill="currentColor" stroke="none" transform="rotate(45 12 12)" />
      <rect x="10" y="2" width="4" height="4" rx="1" fill="currentColor" stroke="none" transform="rotate(90 12 12)" />
      <rect x="10" y="2" width="4" height="4" rx="1" fill="currentColor" stroke="none" transform="rotate(135 12 12)" />
      <rect x="10" y="2" width="4" height="4" rx="1" fill="currentColor" stroke="none" transform="rotate(180 12 12)" />
      <rect x="10" y="2" width="4" height="4" rx="1" fill="currentColor" stroke="none" transform="rotate(225 12 12)" />
      <rect x="10" y="2" width="4" height="4" rx="1" fill="currentColor" stroke="none" transform="rotate(270 12 12)" />
      <rect x="10" y="2" width="4" height="4" rx="1" fill="currentColor" stroke="none" transform="rotate(315 12 12)" />
      <rect x="10" y="10" width="4" height="4" fill="currentColor" stroke="none" />
    </>
  ),

  grid: (
    <>
      <rect x="4" y="4" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
      <rect x="14" y="4" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
      <rect x="4" y="14" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
      <rect x="14" y="14" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
    </>
  ),

  list: (
    <>
      <rect x="3" y="4" width="4" height="4" rx="1" fill="currentColor" stroke="none" />
      <rect x="3" y="10" width="4" height="4" rx="1" fill="currentColor" stroke="none" />
      <rect x="3" y="16" width="4" height="4" rx="1" fill="currentColor" stroke="none" />
      <path d="M10 6h10M10 12h10M10 18h10" />
    </>
  ),

  book: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="1" />
      <path d="M8 4v16" />
      <rect x="11" y="8" width="6" height="2" fill="currentColor" stroke="none" />
      <rect x="11" y="12" width="6" height="2" fill="currentColor" stroke="none" />
    </>
  ),

  clock: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="1" />
      <path d="M12 8v4l3 2" />
      <rect x="11" y="11" width="2" height="2" fill="currentColor" stroke="none" />
    </>
  ),

  tag: (
    <>
      <path d="M3 4h6l11 11-6 6L3 10z" />
      <rect x="6" y="7" width="2" height="2" fill="currentColor" stroke="none" />
    </>
  ),

  collection: (
    <>
      <rect x="8" y="5" width="12" height="14" rx="1" />
      <rect x="3" y="8" width="12" height="13" rx="1" />
      <rect x="6" y="12" width="6" height="2" fill="currentColor" stroke="none" />
    </>
  ),

  cloud: (
    <path d="M5 19v-4H3v-4h3V8h3l1-2h4l2 2h2v3h3v4h-2v4z" />
  ),

  server: (
    <>
      <rect x="3" y="4" width="18" height="7" rx="1" />
      <rect x="3" y="13" width="18" height="7" rx="1" />
      <rect x="6" y="6" width="2" height="2" fill="currentColor" stroke="none" />
      <rect x="10" y="6" width="7" height="2" fill="currentColor" stroke="none" />
      <rect x="6" y="15" width="2" height="2" fill="currentColor" stroke="none" />
      <rect x="10" y="15" width="7" height="2" fill="currentColor" stroke="none" />
    </>
  ),

  network: (
    <>
      <rect x="9" y="3" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
      <rect x="3" y="15" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
      <rect x="15" y="15" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
      <path d="M12 9v4M6 15v-2h12v2" />
    </>
  ),

  info: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="1" />
      <rect x="11" y="7" width="2" height="2" fill="currentColor" stroke="none" />
      <path d="M12 11v6" />
    </>
  ),

  warning: (
    <>
      <path d="M12 4 21 20H3z" />
      <rect x="11" y="9" width="2" height="5" fill="currentColor" stroke="none" />
      <rect x="11" y="16" width="2" height="2" fill="currentColor" stroke="none" />
    </>
  ),

  star: <path d="M12 3l3 6 6 1-5 4 1 6-5-3-5 3 1-6-5-4 6-1z" fill="currentColor" stroke="none" />,
  heart: (
    <path d="M12 20 4 12V8l3-3h2l3 3 3-3h2l3 3v4z" fill="currentColor" stroke="none" />
  ),

  external: (
    <>
      <rect x="4" y="8" width="12" height="12" rx="1" />
      <path d="M14 4h6v6M20 4l-8 8" />
    </>
  ),

  refresh: (
    <>
      <path d="M19 9 17 6 12 4 8 5 4 9 4 15 8 19 14 20 19 17 20 12" />
      <path d="M20 4v5h-5" />
    </>
  ),

  maximize: <rect x="5" y="5" width="14" height="14" rx="1" />,

  restore: (
    <>
      <rect x="4" y="9" width="11" height="11" rx="1" />
      <path d="M8 9V6l2-2h9v9l-2 2h-2" />
      <rect x="7" y="13" width="5" height="2" fill="currentColor" stroke="none" />
    </>
  ),

  play: <path d="M8 5l11 7-11 7z" fill="currentColor" stroke="none" />,

  note: (
    <>
      <path d="M5 3h9l5 5v13H5z" />
      <path d="M14 3v5h5" />
      <rect x="8" y="12" width="8" height="2" fill="currentColor" stroke="none" />
      <rect x="8" y="16" width="5" height="2" fill="currentColor" stroke="none" />
    </>
  ),

  chart: (
    <>
      <path d="M4 20V5M4 20h16" />
      <rect x="7" y="14" width="3" height="6" rx="1" fill="currentColor" stroke="none" />
      <rect x="11" y="10" width="3" height="10" rx="1" fill="currentColor" stroke="none" />
      <rect x="15" y="7" width="3" height="13" rx="1" fill="currentColor" stroke="none" />
    </>
  ),

  sliders: (
    <>
      <path d="M4 7h6M14 7h6M4 17h10M18 17h2" />
      <rect x="10" y="5" width="4" height="4" rx="1" fill="currentColor" stroke="none" />
      <rect x="14" y="15" width="4" height="4" rx="1" fill="currentColor" stroke="none" />
    </>
  ),

  download: (
    <>
      <path d="M12 3l5 5h-3v6h-4V8H7z" fill="currentColor" stroke="none" />
      <path d="M4 16v3h16v-3" />
    </>
  ),

  edit: (
    <>
      <path d="M5 19l1-4L15 6l3 3L9 18z" />
      <path d="M13 8l3 3" />
    </>
  ),

  bookmark: <path d="M7 4h10v16l-5-3-5 3z" fill="currentColor" stroke="none" />,

  outline: (
    <>
      <rect x="4" y="5" width="4" height="4" rx="1" />
      <rect x="4" y="10" width="4" height="4" rx="1" />
      <rect x="4" y="15" width="4" height="4" rx="1" />
      <path d="M11 7h9M11 12h9M11 17h9" />
    </>
  ),

  fullscreen: (
    <>
      <rect x="4" y="4" width="6" height="3" rx="1" fill="currentColor" stroke="none" />
      <rect x="4" y="4" width="3" height="6" rx="1" fill="currentColor" stroke="none" />
      <rect x="14" y="4" width="6" height="3" rx="1" fill="currentColor" stroke="none" />
      <rect x="17" y="4" width="3" height="6" rx="1" fill="currentColor" stroke="none" />
      <rect x="4" y="17" width="6" height="3" rx="1" fill="currentColor" stroke="none" />
      <rect x="4" y="14" width="3" height="6" rx="1" fill="currentColor" stroke="none" />
      <rect x="14" y="17" width="6" height="3" rx="1" fill="currentColor" stroke="none" />
      <rect x="17" y="14" width="3" height="6" rx="1" fill="currentColor" stroke="none" />
    </>
  ),

  'fullscreen-exit': (
    <>
      <rect x="4" y="7" width="5" height="3" rx="1" fill="currentColor" stroke="none" />
      <rect x="7" y="4" width="3" height="5" rx="1" fill="currentColor" stroke="none" />
      <rect x="15" y="7" width="5" height="3" rx="1" fill="currentColor" stroke="none" />
      <rect x="14" y="4" width="3" height="5" rx="1" fill="currentColor" stroke="none" />
      <rect x="4" y="14" width="5" height="3" rx="1" fill="currentColor" stroke="none" />
      <rect x="7" y="15" width="3" height="5" rx="1" fill="currentColor" stroke="none" />
      <rect x="15" y="14" width="5" height="3" rx="1" fill="currentColor" stroke="none" />
      <rect x="14" y="15" width="3" height="5" rx="1" fill="currentColor" stroke="none" />
    </>
  ),

  immersive: (
    <>
      <rect x="4" y="4" width="16" height="3" rx="1" fill="currentColor" stroke="none" />
      <rect x="4" y="17" width="16" height="3" rx="1" fill="currentColor" stroke="none" />
      <path d="M8 10l4 4 4-4" />
      <path d="M8 14l4-4 4 4" />
    </>
  ),

  headphones: (
    <>
      <path d="M4 14v-3l2-4 4-2h4l4 2 2 4v3" />
      <rect x="4" y="13" width="4" height="7" rx="1" fill="currentColor" stroke="none" />
      <rect x="16" y="13" width="4" height="7" rx="1" fill="currentColor" stroke="none" />
    </>
  ),

  spark: (
    <>
      <path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z" fill="currentColor" stroke="none" />
      <path d="M18 15l1 3 3 1-3 1-1 3-1-3-3-1 3-1z" fill="currentColor" stroke="none" />
    </>
  ),

  pause: (
    <>
      <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" />
      <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" />
    </>
  ),

  pin: (
    <>
      <path d="M10 3h4l-1 6 3 3v2H8v-2l3-3z" fill="currentColor" stroke="none" />
      <path d="M12 14v7" />
    </>
  ),

  copy: (
    <>
      <rect x="4" y="4" width="12" height="12" rx="1" />
      <rect x="8" y="8" width="12" height="12" rx="1" />
      <rect x="11" y="12" width="6" height="2" fill="currentColor" stroke="none" />
      <rect x="11" y="15" width="4" height="2" fill="currentColor" stroke="none" />
    </>
  ),

  'folder-move': (
    <>
      <path d="M10 8h4l2 2h6v9H10z" />
      <rect x="13" y="13" width="6" height="2" fill="currentColor" stroke="none" />
      <path d="M3 14h7M7 11l3 3-3 3" />
    </>
  ),

  grip: (
    <>
      <rect x="5" y="4" width="3" height="3" rx="1" fill="currentColor" stroke="none" />
      <rect x="16" y="4" width="3" height="3" rx="1" fill="currentColor" stroke="none" />
      <rect x="5" y="10" width="3" height="3" rx="1" fill="currentColor" stroke="none" />
      <rect x="16" y="10" width="3" height="3" rx="1" fill="currentColor" stroke="none" />
      <rect x="5" y="16" width="3" height="3" rx="1" fill="currentColor" stroke="none" />
      <rect x="16" y="16" width="3" height="3" rx="1" fill="currentColor" stroke="none" />
    </>
  ),

  merge: (
    <>
      <path d="M6 3v5l3 3h9" />
      <path d="M6 21v-5l3-3h9" />
      <path d="M15 8l3 3-3 3" />
    </>
  ),

  'folder-tree': (
    <>
      <path d="M13 4h3l2 2h3v5h-8z" />
      <path d="M13 14h3l2 2h3v5h-8z" />
      <path d="M4 5v14M4 8h9M4 16h9" />
      <rect x="15" y="7" width="4" height="2" fill="currentColor" stroke="none" />
      <rect x="15" y="17" width="4" height="2" fill="currentColor" stroke="none" />
    </>
  ),

  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="1" />
      <rect x="7" y="7" width="3" height="3" rx="1" fill="currentColor" stroke="none" />
      <path d="M4 17l5-5 3 3 3-3 5 5" />
    </>
  ),

  log: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <rect x="8" y="11" width="8" height="2" fill="currentColor" stroke="none" />
      <rect x="8" y="14" width="8" height="2" fill="currentColor" stroke="none" />
      <rect x="8" y="17" width="5" height="2" fill="currentColor" stroke="none" />
    </>
  ),

  trash: (
    <>
      <path d="M4 7h16" />
      <path d="M9 7V5h6v2" />
      <path d="M6 7l1 13h10l1-13" />
      <rect x="10" y="11" width="2" height="6" fill="currentColor" stroke="none" />
      <rect x="13" y="11" width="2" height="6" fill="currentColor" stroke="none" />
    </>
  ),

  'broken-file': (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <path d="M10 12l4 4M14 12l-4 4" />
    </>
  ),

  hierarchy: (
    <>
      <rect x="9" y="3" width="6" height="5" rx="1" fill="currentColor" stroke="none" />
      <rect x="3" y="16" width="6" height="5" rx="1" fill="currentColor" stroke="none" />
      <rect x="15" y="16" width="6" height="5" rx="1" fill="currentColor" stroke="none" />
      <path d="M12 8v6M6 16v-2h12v2" />
    </>
  ),

  subtree: (
    <>
      <rect x="9" y="3" width="6" height="4" rx="1" fill="currentColor" stroke="none" />
      <rect x="3" y="15" width="6" height="5" rx="1" fill="currentColor" stroke="none" />
      <rect x="15" y="15" width="6" height="5" rx="1" fill="currentColor" stroke="none" />
      <path d="M12 7v4M12 11H7v4M12 11h5v4" />
    </>
  ),

  lock: (
    <>
      <rect x="5" y="10" width="14" height="10" rx="1" />
      <path d="M8 10V8l2-3h4l2 3v2" />
      <rect x="11" y="14" width="2" height="2" fill="currentColor" stroke="none" />
      <path d="M12 16v2" />
    </>
  ),
}
