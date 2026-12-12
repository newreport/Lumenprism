import type { IconName } from './types'

/**
 * 赛博图标集（主题 `style.iconSet: 'cyber'`）。
 *
 * 与内置孟菲斯那套（圆头圆角、线宽 1.5）刻意拉开：直角端点、斜切拐角、
 * 线宽 1.25、尽量用直线段与折线，不画圆角矩形。语义不变，造型换一套。
 *
 * 约定：
 * - 24 网格，viewBox 固定 `0 0 24 24`，不改外层 svg（Icon 已经按图标集
 *   切好 strokeLinecap=square / strokeLinejoin=miter / strokeWidth=1.25）。
 * - 这里只写路径本体；需要实心的局部自己在元素上写 `fill="currentColor"`。
 * - 必须覆盖 `IconName` 的全部名字；少一个宿主会回落内置图标。
 */
export const CYBER_PATHS: Partial<Record<IconName, JSX.Element>> = {
  'arrow-left': <path d="M19 12H5M11 6l-6 6 6 6" />,
  'arrow-right': <path d="M5 12h14M13 6l6 6-6 6" />,
  'arrow-up': <path d="M12 19V5M6 11l6-6 6 6" />,

  'chevron-left': (
    <path
      d="M14.22 4.22 6.9 12l7.32 7.78 1.56-1.56L9.1 12l6.68-6.22z"
      fill="currentColor"
      stroke="none"
    />
  ),
  'chevron-right': (
    <path
      d="M8.22 5.78 14.9 12l-6.68 6.22 1.56 1.56L17.1 12 9.78 4.22z"
      fill="currentColor"
      stroke="none"
    />
  ),
  'chevron-down': (
    <path
      d="M4.22 9.78 12 17.1l7.78-7.32-1.56-1.56L12 14.9 5.78 8.22z"
      fill="currentColor"
      stroke="none"
    />
  ),

  check: (
    <path
      d="M4.15 12.85 9.5 17.7l10.35-9.85-1.7-1.7L9.5 15.3l-3.65-4.15z"
      fill="currentColor"
      stroke="none"
    />
  ),
  close: (
    <>
      <path d="M5.26 6.74 17.26 18.74l1.48-1.48L6.74 5.26z" fill="currentColor" stroke="none" />
      <path d="M17.26 5.26 5.26 17.26l1.48 1.48L18.74 6.74z" fill="currentColor" stroke="none" />
    </>
  ),

  search: (
    <>
      <path d="M6.7 4.5h8.6l2.2 2.2v8.6l-2.2 2.2H6.7l-2.2-2.2V6.7z" />
      <path d="m16 16 4 4" />
    </>
  ),

  more: (
    <>
      <rect x="4" y="11" width="2" height="2" fill="currentColor" stroke="none" />
      <rect x="11" y="11" width="2" height="2" fill="currentColor" stroke="none" />
      <rect x="18" y="11" width="2" height="2" fill="currentColor" stroke="none" />
    </>
  ),

  plus: (
    <path
      d="M11 4h2l1 1v5h5l1 1v2l-1 1h-5v5l-1 1h-2l-1-1v-5H5l-1-1v-2l1-1h5V5z"
      fill="currentColor"
      stroke="none"
    />
  ),
  minus: <path d="M6 11h12l1 1-1 1H6l-1-1z" fill="currentColor" stroke="none" />,

  folder: (
    <path d="M3 8V6.5L4.5 5H8l2 2h9.5L21 8.5V18.5L19.5 20h-15L3 18.5z" />
  ),

  settings: (
    <>
      <path d="M9.28 5.44 10.19 2.88h3.62l.91 2.56 2.45-1.17 2.56 2.56-1.17 2.45 2.56.91v3.62l-2.56.91 1.17 2.45-2.56 2.56-2.45-1.17-.91 2.56h-3.62l-.91-2.56-2.45 1.17-2.56-2.56 1.17-2.45-2.56-.91v-3.62l2.56-.91-1.17-2.45 2.56-2.56z" />
      <rect x="9.5" y="9.5" width="5" height="5" />
    </>
  ),

  grid: (
    <>
      <rect x="4" y="4" width="6" height="6" />
      <rect x="14" y="4" width="6" height="6" />
      <rect x="4" y="14" width="6" height="6" />
      <rect x="14" y="14" width="6" height="6" />
    </>
  ),

  list: (
    <>
      <path d="M8 6h12M8 12h12M8 18h12" />
      <rect x="3.2" y="5.2" width="1.6" height="1.6" fill="currentColor" stroke="none" />
      <rect x="3.2" y="11.2" width="1.6" height="1.6" fill="currentColor" stroke="none" />
      <rect x="3.2" y="17.2" width="1.6" height="1.6" fill="currentColor" stroke="none" />
    </>
  ),

  book: (
    <>
      <path d="M4 4.5 6.5 3H20v16H6.5L4 20.5z" />
      <path d="M6.5 3v16" />
    </>
  ),

  clock: (
    <>
      <path d="M5.9 3.5h12.2l2.4 2.4v12.2l-2.4 2.4H5.9l-2.4-2.4V5.9z" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),

  tag: (
    <>
      <path d="M3 11V4h7l10 10-6 6z" />
      <rect x="5.6" y="6.1" width="1.8" height="1.8" fill="currentColor" stroke="none" />
    </>
  ),

  collection: (
    <>
      <path d="M4 7.5h6l2 2h8v8l-1.5 1.5h-13L4 17.5z" />
      <path d="M7 4h10" />
    </>
  ),

  cloud: (
    <path d="M6.5 18h11l2.5-2.5v-3L17.5 10h-1.8l-.9-2.4L12.5 6h-2.6l-2.3 1.6-.9 2.4H5.5L3 12.5v3z" />
  ),

  server: (
    <>
      <rect x="3.5" y="4" width="17" height="7" />
      <rect x="3.5" y="13" width="17" height="7" />
      <rect x="6.2" y="6.7" width="1.6" height="1.6" fill="currentColor" stroke="none" />
      <rect x="6.2" y="15.7" width="1.6" height="1.6" fill="currentColor" stroke="none" />
    </>
  ),

  network: (
    <>
      <rect x="9.5" y="2.5" width="5" height="5" />
      <rect x="2.5" y="15.5" width="5" height="5" />
      <rect x="16.5" y="15.5" width="5" height="5" />
      <path d="M12 7.5v5M5 15.5v-1h14v1" />
    </>
  ),

  info: (
    <>
      <path d="M5.9 3.5h12.2l2.4 2.4v12.2l-2.4 2.4H5.9l-2.4-2.4V5.9z" />
      <path d="M12 11v5" />
      <rect x="11.2" y="7.2" width="1.6" height="1.6" fill="currentColor" stroke="none" />
    </>
  ),

  warning: (
    <>
      <path d="M12 4 3.5 19h17z" />
      <path d="M12 9v4" />
      <rect x="11.2" y="15.2" width="1.6" height="1.6" fill="currentColor" stroke="none" />
    </>
  ),

  star: (
    <path
      d="M11.76 3.22h.48l1.73 4.56 1.44 1.04 4.87.24.15.45-3.8 3.06-.55 1.69 1.27 4.71-.38.27-4.09-2.66h-1.76l-4.09 2.66-.38-.27 1.27-4.71-.55-1.69-3.8-3.06.15-.45 4.87-.24 1.44-1.04z"
      fill="currentColor"
      stroke="none"
    />
  ),

  heart: (
    <path d="M12 20 4 12.2 3 9.2V7.2L4.6 5.4 7 4.5l2.5 1L12 8l2.5-2.5 2.5-1 2.4.9 1.6 1.8v2l-1 3z" />
  ),

  external: (
    <>
      <path d="M14 4h6v6M20 4l-8 8" />
      <path d="M19 14v4.5L18.5 19h-13L5 18.5v-12L5.5 6H10" />
    </>
  ),

  refresh: (
    <>
      <path d="M20 11 17.7 6.3 12 4 6.3 6.3 4 12l2.3 5.7L12 20l5.7-2.3" />
      <path d="M20 5v6h-6" />
    </>
  ),

  maximize: <rect x="5" y="5" width="14" height="14" />,

  restore: (
    <>
      <rect x="4" y="8" width="12" height="12" />
      <path d="M8 8V5.5L9.5 4H19l1 1v9.5L18.5 16H16" />
    </>
  ),

  play: (
    <path d="M8 5h3.2L18 11.3v1.4L11.2 19H8z" fill="currentColor" stroke="none" />
  ),

  note: (
    <>
      <path d="M5 4h9l5 5v11H5z" />
      <path d="M14 4v5h5" />
      <path d="M8 12h8M8 16h5" />
    </>
  ),

  chart: (
    <>
      <path d="M4 20V5M4 20h17" />
      <path d="M6 20v-5.2l.8-.8h1.4l.8.8V20z" fill="currentColor" stroke="none" />
      <path d="M10 20V9.8l.8-.8h1.4l.8.8V20z" fill="currentColor" stroke="none" />
      <path d="M14 20v-8.2l.8-.8h1.4l.8.8V20z" fill="currentColor" stroke="none" />
      <path d="M18 20v-3.2l.8-.8h1.4l.8.8V20z" fill="currentColor" stroke="none" />
    </>
  ),

  sliders: (
    <>
      <path d="M4 7h6.5M13.5 7H20" />
      <rect x="10.5" y="5.5" width="3" height="3" fill="currentColor" stroke="none" />
      <path d="M4 17h10.5M17.5 17H20" />
      <rect x="14.5" y="15.5" width="3" height="3" fill="currentColor" stroke="none" />
    </>
  ),

  download: (
    <>
      <path d="M12 3.5 16.5 8H14v6.5h-4V8H7.5z" fill="currentColor" stroke="none" />
      <path d="M4 15.5v3L5.5 20h13l1.5-1.5v-3" />
    </>
  ),

  edit: (
    <>
      <path d="M4 20l1.4-3.4L15.6 6.4l2 2L7.4 18.6z" fill="currentColor" stroke="none" />
      <path d="M15.6 6.4l2-2 2 2-2 2z" />
    </>
  ),

  bookmark: (
    <path d="M8.5 4h7L17 5.5V20h-3.5v-3.2h-3V20H7V5.5z" />
  ),

  outline: (
    <>
      <path d="M5 4.8 6.2 6 5 7.2 3.8 6z" fill="currentColor" stroke="none" />
      <path d="M5 10.8 6.2 12 5 13.2 3.8 12z" fill="currentColor" stroke="none" />
      <path d="M5 16.8 6.2 18 5 19.2 3.8 18z" fill="currentColor" stroke="none" />
      <path d="M10 6h10M10 12h10M10 18h10" />
    </>
  ),

  fullscreen: (
    <>
      <path d="M4 4h5v1.5H5.5V9H4z" fill="currentColor" stroke="none" />
      <path d="M20 4h-5v1.5h3.5V9H20z" fill="currentColor" stroke="none" />
      <path d="M4 20h5v-1.5H5.5V15H4z" fill="currentColor" stroke="none" />
      <path d="M20 20h-5v-1.5h3.5V15H20z" fill="currentColor" stroke="none" />
    </>
  ),

  'fullscreen-exit': (
    <>
      <path d="M9 4v5H4v-1.5h3.5V4z" fill="currentColor" stroke="none" />
      <path d="M15 4v5h5v-1.5h-3.5V4z" fill="currentColor" stroke="none" />
      <path d="M9 20v-5H4v1.5h3.5V20z" fill="currentColor" stroke="none" />
      <path d="M15 20v-5h5v1.5h-3.5V20z" fill="currentColor" stroke="none" />
    </>
  ),

  immersive: (
    <>
      <path d="M5 4h14l1 1-1 1H5l-1-1z" fill="currentColor" stroke="none" />
      <path d="M5 18h14l1 1-1 1H5l-1-1z" fill="currentColor" stroke="none" />
      <path d="m8.5 9 3.5 3.5L15.5 9" />
      <path d="m8.5 15 3.5-3.5L15.5 15" />
    </>
  ),

  headphones: (
    <>
      <path d="M4 15v-3.5L6.5 7 10 5h4l3.5 2 2.5 4.5V15" />
      <rect x="4" y="14" width="3" height="6" />
      <rect x="17" y="14" width="3" height="6" />
    </>
  ),

  spark: (
    <>
      <path
        d="M12 3.5 13.8 9l5.7 1.8-5.7 1.8L12 18l-1.8-5.4-5.7-1.8L10.2 9z"
        fill="currentColor"
        stroke="none"
      />
      <path
        d="M18.5 15.8l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"
        fill="currentColor"
        stroke="none"
      />
    </>
  ),

  pause: (
    <>
      <path d="M8.2 5h1.6l.7.7v12.6l-.7.7H8.2l-.7-.7V5.7z" fill="currentColor" stroke="none" />
      <path d="M14.2 5h1.6l.7.7v12.6l-.7.7h-1.6l-.7-.7V5.7z" fill="currentColor" stroke="none" />
    </>
  ),

  pin: (
    <>
      <path d="M9.5 3h5l.6 1.2L14.5 9l3 3v1.5l-.5.5h-10l-.5-.5V12l3-3-.1-4.8z" />
      <path d="M10.5 6h3" />
      <path d="M12 14.5V21" />
    </>
  ),

  copy: (
    <>
      <rect x="8" y="8" width="14" height="14" />
      <path d="M4 16V4h10l2 2" />
    </>
  ),

  'folder-move': (
    <>
      <path d="M2 9V5.5L3.5 4h3.4l1.3 1.6.8.9H20l1 1V18l-1 1H4l-2-2z" />
      <path d="M2 13h8" />
      <path d="m7 16 3-3-3-3" />
    </>
  ),

  grip: (
    <>
      <rect x="8.2" y="4.2" width="1.6" height="1.6" fill="currentColor" stroke="none" />
      <rect x="8.2" y="11.2" width="1.6" height="1.6" fill="currentColor" stroke="none" />
      <rect x="8.2" y="18.2" width="1.6" height="1.6" fill="currentColor" stroke="none" />
      <rect x="14.2" y="4.2" width="1.6" height="1.6" fill="currentColor" stroke="none" />
      <rect x="14.2" y="11.2" width="1.6" height="1.6" fill="currentColor" stroke="none" />
      <rect x="14.2" y="18.2" width="1.6" height="1.6" fill="currentColor" stroke="none" />
    </>
  ),

  merge: (
    <>
      <path d="M6 3v6l2 2h10" />
      <path d="M6 21v-6l2-2h10" />
      <path d="m15 8 3 3-3 3" />
    </>
  ),

  'folder-tree': (
    <>
      <path d="M13 10V4h3l1 1h3l1 1v4z" />
      <path d="M13 21v-6h3l1 1h3l1 1v4z" />
      <path d="M3 5h1.5L6 6.5H9" />
      <path d="M3 3v13l1.5 1.5H9" />
    </>
  ),

  image: (
    <>
      <rect x="3" y="3" width="18" height="18" />
      <rect x="7.5" y="7.5" width="3" height="3" />
      <path d="M3 17l5-5 4 4 3-3 6 6" />
    </>
  ),

  log: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <path d="M8 13h8M8 17h5" />
    </>
  ),

  trash: (
    <>
      <path d="M3 6h18" />
      <path d="M19 6v13l-1 1H6l-1-1V6" />
      <path d="M8 6V4l1-1h6l1 1v2" />
      <path d="M10 11v6M14 11v6" />
    </>
  ),

  'broken-file': (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <path d="m14.5 12.5-5 5M9.5 12.5l5 5" />
    </>
  ),

  hierarchy: (
    <>
      <rect x="9" y="3" width="6" height="5" />
      <rect x="3" y="16" width="6" height="5" />
      <rect x="15" y="16" width="6" height="5" />
      <path d="M12 8v3.5" />
      <path d="M6 16v-2.5L7.5 12h9l1.5 1.5V16" />
    </>
  ),

  subtree: (
    <>
      <path d="M12 5v5.5" />
      <path d="M12 10.5H6.5L5 12v2.5" />
      <path d="M12 10.5h5.5L19 12v2.5" />
      <path d="M9.5 4h5" />
      <rect x="3" y="15" width="5" height="4.5" />
      <rect x="16" y="15" width="5" height="4.5" />
    </>
  ),

  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="9.5" />
      <path d="M8.5 10.5V8l1.5-2h4l1.5 2v2.5" />
      <rect x="11.1" y="14.3" width="1.8" height="1.8" fill="currentColor" stroke="none" />
      <path d="M12 16.1v2.2" />
    </>
  ),
}
