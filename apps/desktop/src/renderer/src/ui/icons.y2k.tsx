import type { IconName } from './types'

/**
 * Y2K 千禧电镀图标集（主题 `style.iconSet: 'y2k'`）。
 *
 * 造型语言：电镀金属 + 糖玻璃 + 吹起来的水晶——粗圆描边、块面化、形体饱满，
 * 大量胶囊 / 大圆角方块 / 气泡圆点；每个图标至少有一块 fill="currentColor"
 * 的实心高光（短圆头条、小圆点或实心主体），电镀感靠粗描边 + 实心块表达。
 *
 * 约定：
 * - 24 网格，viewBox 固定 `0 0 24 24`，不包外层 <svg>；外层 Icon 统一给
 *   2.2 线宽、圆头圆角，这里只画 path / circle / rect / ellipse 本体。
 * - 局部层次才写 strokeWidth（1.6–2.6），不写外层 svg、不写全局 strokeWidth。
 * - 必须覆盖 IconName 全部名字；少一个宿主会回落内置图标。
 * - 与 memphis / cyber / clay 三套的 d + rect 签名刻意全部不同。
 */
export const Y2K_PATHS: Partial<Record<IconName, JSX.Element>> = {
  'arrow-left': (
    <>
      <path d="M18.2 12H7.4" />
      <path d="M11.6 6.8 6.4 12l5.2 5.2" />
    </>
  ),
  'arrow-right': (
    <>
      <path d="M5.8 12h10.8" />
      <path d="M12.4 6.8l5.2 5.2-5.2 5.2" />
    </>
  ),
  'arrow-up': (
    <>
      <path d="M12 18.2V7.4" />
      <path d="M6.8 11.6 12 6.4l5.2 5.2" />
    </>
  ),

  'chevron-left': <path d="M14.6 5.8 8.4 12l6.2 6.2" />,
  'chevron-right': <path d="M9.4 5.8 15.6 12l-6.2 6.2" />,
  'chevron-down': <path d="M5.8 9.4 12 15.6l6.2-6.2" />,

  check: <path d="M5.6 12.4l4 4L18.6 7.4" />,
  close: <path d="M6.8 6.8l10.4 10.4M17.2 6.8 6.8 17.2" />,

  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.2" />
      <path d="m15.4 15.4 4.2 4.2" strokeWidth={2.4} />
      <circle cx="8.7" cy="8.7" r="1.15" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  more: (
    <>
      <rect x="3.4" y="10.6" width="3.4" height="2.8" rx="1.4" fill="currentColor" stroke="none" />
      <rect x="10.3" y="10.6" width="3.4" height="2.8" rx="1.4" fill="currentColor" stroke="none" />
      <rect x="17.2" y="10.6" width="3.4" height="2.8" rx="1.4" fill="currentColor" stroke="none" />
    </>
  ),

  plus: <path d="M12 5.8v12.4M5.8 12h12.4" strokeWidth={2.6} />,
  minus: <path d="M5.8 12h12.4" strokeWidth={2.6} />,

  folder: (
    <>
      <path d="M4.4 8.8c0-1.4 1.1-2.5 2.5-2.5h2.8l1.8 1.8h5.6c1.4 0 2.5 1.1 2.5 2.5v5.4c0 1.4-1.1 2.5-2.5 2.5H6.9c-1.4 0-2.5-1.1-2.5-2.5z" />
      <rect x="6.6" y="11.4" width="4.6" height="1.5" rx="0.75" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  settings: (
    <>
      {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
        <rect
          key={a}
          x="10.7"
          y="2.7"
          width="2.6"
          height="3.4"
          rx="1.3"
          fill="currentColor"
          stroke="none"
          transform={`rotate(${a} 12 12)`}
        />
      ))}
      <circle cx="12" cy="12" r="5.7" />
      <circle cx="12" cy="12" r="2.1" fill="currentColor" stroke="none" />
    </>
  ),

  grid: (
    <>
      <rect x="4" y="4" width="6.2" height="6.2" rx="2.1" />
      <rect x="13.8" y="4" width="6.2" height="6.2" rx="2.1" />
      <rect x="4" y="13.8" width="6.2" height="6.2" rx="2.1" />
      <rect x="13.8" y="13.8" width="6.2" height="6.2" rx="2.1" />
      <rect x="5.7" y="5.7" width="2.3" height="1.25" rx="0.62" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  list: (
    <>
      <path d="M9.6 6.4h9.8M9.6 12h9.8M9.6 17.6h9.8" strokeWidth={2.2} />
      <rect x="3.4" y="5.2" width="2.5" height="2.5" rx="1.25" fill="currentColor" stroke="none" />
      <rect x="3.4" y="10.75" width="2.5" height="2.5" rx="1.25" fill="currentColor" stroke="none" />
      <rect x="3.4" y="16.3" width="2.5" height="2.5" rx="1.25" fill="currentColor" stroke="none" />
    </>
  ),

  book: (
    <>
      <rect x="4.2" y="3.6" width="15.6" height="16.8" rx="2.8" />
      <path d="M8.8 4.8v14.4" strokeWidth={1.9} />
      <path d="M11.8 8.8h4.8M11.8 11.8h4.8" strokeWidth={1.7} />
      <rect x="10.6" y="5.5" width="4.2" height="1.35" rx="0.68" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  clock: (
    <>
      <circle cx="12" cy="12" r="8.2" />
      <path d="M12 7.8V12l2.9 1.9" strokeWidth={2.3} />
      <circle cx="8.6" cy="8.4" r="1.15" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  tag: (
    <>
      <path d="M4.2 11.6V6.2c0-1.3 1-2.3 2.3-2.3h5.3c.6 0 1.2.2 1.6.7l6.9 6.9c.8.8.8 2 0 2.8l-5.3 5.3c-.8.8-2 .8-2.8 0l-6.9-6.9c-.4-.4-.7-1-.7-1.2z" />
      <circle cx="8.3" cy="8.3" r="1.4" fill="currentColor" stroke="none" />
    </>
  ),

  collection: (
    <>
      <path d="M4.4 9h4.5l1.7 1.7h7.7c1.3 0 2.3 1 2.3 2.3v4.9c0 1.3-1 2.3-2.3 2.3H6.7c-1.3 0-2.3-1-2.3-2.3z" />
      <path d="M7.4 5.8h9.2" strokeWidth={2.2} />
      <rect x="6.6" y="12.2" width="4.6" height="1.5" rx="0.75" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  cloud: (
    <>
      <path d="M7.6 18.2c-2 0-3.5-1.5-3.5-3.4 0-1.8 1.3-3.2 3-3.4.5-2.6 2.7-4.5 5.4-4.5 2.6 0 4.8 1.7 5.4 4.1 1.8.2 3.2 1.7 3.2 3.5 0 2-1.6 3.7-3.6 3.7z" />
      <rect x="8" y="14.9" width="3" height="1.35" rx="0.68" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  server: (
    <>
      <rect x="3.6" y="4.2" width="16.8" height="6.8" rx="2.4" />
      <rect x="3.6" y="13" width="16.8" height="6.8" rx="2.4" />
      <circle cx="7.2" cy="7.6" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="7.2" cy="16.4" r="1.3" fill="currentColor" stroke="none" />
      <rect x="10.2" y="7.0" width="5.4" height="1.2" rx="0.6" fill="currentColor" opacity="0.8" stroke="none" />
      <rect x="10.2" y="15.8" width="5.4" height="1.2" rx="0.6" fill="currentColor" opacity="0.8" stroke="none" />
    </>
  ),

  network: (
    <>
      <path d="M12 7.6v4M5.4 15.4v-1.2h13.2v1.2" strokeWidth={2.1} />
      <circle cx="12" cy="5" r="2.3" fill="currentColor" stroke="none" />
      <circle cx="5" cy="18" r="2.3" fill="currentColor" stroke="none" />
      <circle cx="19" cy="18" r="2.3" fill="currentColor" stroke="none" />
    </>
  ),

  info: (
    <>
      <circle cx="12" cy="12" r="8.2" />
      <path d="M12 11.4v4.4" strokeWidth={2.4} />
      <circle cx="12" cy="8" r="1.35" fill="currentColor" stroke="none" />
    </>
  ),

  warning: (
    <>
      <path d="M12 4.8 19.8 18c.4.7-.1 1.5-.9 1.5H5.1c-.8 0-1.3-.8-.9-1.5z" />
      <path d="M12 9.8v3.6" strokeWidth={2.4} />
      <circle cx="12" cy="16.2" r="1.3" fill="currentColor" stroke="none" />
    </>
  ),

  star: (
    <path
      fill="currentColor"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinejoin="round"
      d="M12 4.2l2.2 4.5 4.9.7-3.55 3.45.85 4.9L12 15.4l-4.4 2.35.85-4.9L4.9 9.4l4.9-.7z"
    />
  ),

  heart: (
    <path
      fill="currentColor"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinejoin="round"
      d="M12 20.3s-7.2-4.5-7.2-9.5A4.1 4.1 0 0 1 12 7.9a4.1 4.1 0 0 1 7.2 2.9c0 5-7.2 9.5-7.2 9.5z"
    />
  ),

  external: (
    <>
      <path d="M13.8 4.8h5.4v5.4" />
      <path d="M19.2 4.8 11.4 12.6" />
      <path d="M18.4 14.4v3.2a2.2 2.2 0 0 1-2.2 2.2H6.4a2.2 2.2 0 0 1-2.2-2.2V7.8a2.2 2.2 0 0 1 2.2-2.2h3.2" />
      <rect x="6.6" y="16.2" width="3.4" height="1.3" rx="0.65" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  refresh: (
    <>
      <path d="M19.6 10.6a7.6 7.6 0 1 0-2.1 5.4" />
      <path d="M19.6 5.4v5.2h-5.2" />
      <circle cx="7.4" cy="7.4" r="1.1" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  maximize: (
    <>
      <rect x="5" y="5" width="14" height="14" rx="3.6" />
      <rect x="7.2" y="7.2" width="3.4" height="1.45" rx="0.72" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  restore: (
    <>
      <rect x="4.4" y="8.4" width="11.2" height="11.2" rx="2.6" />
      <path d="M8.4 8.4V6.8a2 2 0 0 1 2-2h7.2a2 2 0 0 1 2 2v7.2a2 2 0 0 1-2 2h-1.6" />
      <rect x="6.2" y="10.6" width="3" height="1.3" rx="0.65" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  play: (
    <path
      fill="currentColor"
      stroke="none"
      d="M8.8 5.8c0-.9 1-1.4 1.7-1l8.6 5.5c.7.4.7 1.5 0 1.9l-8.6 5.5c-.7.4-1.7-.1-1.7-1z"
    />
  ),

  note: (
    <>
      <path d="M6.4 3.8h6.8l4.4 4.4v11.2a1.8 1.8 0 0 1-1.8 1.8H6.4a1.8 1.8 0 0 1-1.8-1.8V5.6a1.8 1.8 0 0 1 1.8-1.8z" />
      <path d="M13.2 3.8v4.4h4.4" strokeWidth={1.9} />
      <path d="M8.4 12.4h7.2M8.4 15.8h4.6" strokeWidth={1.7} />
      <rect x="8.2" y="5.6" width="3" height="1.3" rx="0.65" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  chart: (
    <>
      <path d="M4.4 20h15.2" strokeWidth={2.2} />
      <rect x="5" y="13.4" width="3" height="6.6" rx="1.5" fill="currentColor" stroke="none" />
      <rect x="10.5" y="9.6" width="3" height="10.4" rx="1.5" fill="currentColor" stroke="none" />
      <rect x="16" y="6.2" width="3" height="13.8" rx="1.5" fill="currentColor" stroke="none" />
    </>
  ),

  sliders: (
    <>
      <path d="M4 7.2h3.4M12.2 7.2H20" strokeWidth={2.1} />
      <path d="M4 16.8h9.4M18.2 16.8H20" strokeWidth={2.1} />
      <circle cx="10" cy="7.2" r="2.3" fill="currentColor" stroke="none" />
      <circle cx="16" cy="16.8" r="2.3" fill="currentColor" stroke="none" />
    </>
  ),

  download: (
    <>
      <path d="M12 4.6v9.6" />
      <path d="m8.2 10.4 3.8 3.8 3.8-3.8" strokeWidth={2.4} />
      <path d="M4.8 16.6v1.6a1.8 1.8 0 0 0 1.8 1.8h10.8a1.8 1.8 0 0 0 1.8-1.8v-1.6" />
    </>
  ),

  edit: (
    <>
      <path d="M4.8 19.2l.9-3.6L15.4 5.9a2.1 2.1 0 0 1 3 3L8.7 18.6z" />
      <path d="m13.8 7.5 2.7 2.7" strokeWidth={1.9} />
      <circle cx="7.4" cy="16.6" r="1" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  bookmark: (
    <path
      fill="currentColor"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinejoin="round"
      d="M7.2 4.2h9.6a1.2 1.2 0 0 1 1.2 1.2V20l-6-3.8L6 20V5.4a1.2 1.2 0 0 1 1.2-1.2z"
    />
  ),

  outline: (
    <>
      <path d="M9.4 6.1h10.2M9.4 12h10.2M9.4 17.9h10.2" strokeWidth={1.9} />
      <rect x="3.8" y="4.8" width="2.6" height="2.6" rx="0.9" fill="currentColor" stroke="none" />
      <rect x="3.8" y="10.7" width="2.6" height="2.6" rx="0.9" fill="currentColor" stroke="none" />
      <rect x="3.8" y="16.6" width="2.6" height="2.6" rx="0.9" fill="currentColor" stroke="none" />
    </>
  ),

  fullscreen: (
    <>
      <path d="M4.6 9.2V6.6a2 2 0 0 1 2-2h2.6" strokeWidth={2.3} />
      <path d="M14.8 4.6h2.6a2 2 0 0 1 2 2v2.6" strokeWidth={2.3} />
      <path d="M19.4 14.8v2.6a2 2 0 0 1-2 2h-2.6" strokeWidth={2.3} />
      <path d="M9.2 19.4H6.6a2 2 0 0 1-2-2v-2.6" strokeWidth={2.3} />
      <circle cx="12" cy="12" r="1.1" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  'fullscreen-exit': (
    <>
      <path d="M9.2 4.6v2.6a2 2 0 0 1-2 2H4.6" strokeWidth={2.3} />
      <path d="M14.8 4.6v2.6a2 2 0 0 0 2 2h2.6" strokeWidth={2.3} />
      <path d="M19.4 14.8h-2.6a2 2 0 0 0-2 2v2.6" strokeWidth={2.3} />
      <path d="M4.6 14.8h2.6a2 2 0 0 1 2 2v2.6" strokeWidth={2.3} />
    </>
  ),

  immersive: (
    <>
      <path d="M4.8 5.6h14.4" strokeWidth={2.5} />
      <path d="M4.8 18.4h14.4" strokeWidth={2.5} />
      <path d="m8.8 9.8 3.2 3.2 3.2-3.2" strokeWidth={2.1} />
      <path d="m8.8 14.2 3.2-3.2 3.2 3.2" strokeWidth={2.1} />
    </>
  ),

  headphones: (
    <>
      <path d="M4.8 14.4v-2a7.2 7.2 0 0 1 14.4 0v2" />
      <rect x="3.6" y="13.2" width="3.6" height="6.4" rx="1.8" fill="currentColor" stroke="none" />
      <rect x="16.8" y="13.2" width="3.6" height="6.4" rx="1.8" fill="currentColor" stroke="none" />
    </>
  ),

  spark: (
    <>
      <path
        fill="currentColor"
        stroke="none"
        d="M12 4.4c.3 3.2 1.4 4.3 4.6 4.6-3.2.3-4.3 1.4-4.6 4.6-.3-3.2-1.4-4.3-4.6-4.6 3.2-.3 4.3-1.4 4.6-4.6z"
      />
      <path
        fill="currentColor"
        stroke="none"
        d="M18.2 14.8c.18 1.5.75 2.07 2.25 2.25-1.5.18-2.07.75-2.25 2.25-.18-1.5-.75-2.07-2.25-2.25 1.5-.18 2.07-.75 2.25-2.25z"
      />
    </>
  ),

  pause: (
    <>
      <rect x="6.3" y="5.3" width="3.4" height="13.4" rx="1.7" fill="currentColor" stroke="none" />
      <rect x="14.3" y="5.3" width="3.4" height="13.4" rx="1.7" fill="currentColor" stroke="none" />
    </>
  ),

  pin: (
    <>
      <path d="M9.4 3.8h5.2l-.85 5 2.55 2.55c.5.5.15 1.35-.55 1.35H8.65c-.7 0-1.05-.85-.55-1.35L10.6 8.8z" />
      <path d="M12 12.7v6.5" strokeWidth={2.4} />
      <rect x="10.4" y="5.2" width="2.4" height="1.2" rx="0.6" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  copy: (
    <>
      <rect x="8.2" y="8.2" width="11.6" height="11.6" rx="2.8" />
      <path d="M5.4 15.4V6.8a2 2 0 0 1 2-2h8.6" />
      <rect x="10" y="10.1" width="3.4" height="1.35" rx="0.68" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  'folder-move': (
    <>
      <path d="M3.4 8.8c0-1.3 1-2.3 2.3-2.3h3.1l1.7 1.7h6.1c1.3 0 2.3 1 2.3 2.3v5.4c0 1.3-1 2.3-2.3 2.3H5.7c-1.3 0-2.3-1-2.3-2.3z" />
      <path d="M10.4 13.4h5" strokeWidth={2.2} />
      <path d="m13.2 10.8 2.6 2.6-2.6 2.6" strokeWidth={2.2} />
      <rect x="5.6" y="11.3" width="3.8" height="1.4" rx="0.7" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  grip: (
    <>
      <rect x="7.6" y="3.8" width="2.8" height="2.8" rx="1.4" fill="currentColor" stroke="none" />
      <rect x="7.6" y="10.6" width="2.8" height="2.8" rx="1.4" fill="currentColor" stroke="none" />
      <rect x="7.6" y="17.4" width="2.8" height="2.8" rx="1.4" fill="currentColor" stroke="none" />
      <rect x="13.6" y="3.8" width="2.8" height="2.8" rx="1.4" fill="currentColor" stroke="none" />
      <rect x="13.6" y="10.6" width="2.8" height="2.8" rx="1.4" fill="currentColor" stroke="none" />
      <rect x="13.6" y="17.4" width="2.8" height="2.8" rx="1.4" fill="currentColor" stroke="none" />
    </>
  ),

  merge: (
    <>
      <path d="M6 4.6v2.6a3.4 3.4 0 0 0 3.4 3.4H18" />
      <path d="M6 19.4v-2.6a3.4 3.4 0 0 1 3.4-3.4H18" />
      <path d="m15.2 8.8 2.8 2.8-2.8 2.8" strokeWidth={2.3} />
    </>
  ),

  'folder-tree': (
    <>
      <path d="M13.4 5.6h1.8l.9.9h2.7a1.5 1.5 0 0 1 1.5 1.5v2.4a1.5 1.5 0 0 1-1.5 1.5h-5.4z" />
      <path d="M13.4 13.6h1.8l.9.9h2.7a1.5 1.5 0 0 1 1.5 1.5v2.4a1.5 1.5 0 0 1-1.5 1.5h-5.4z" />
      <path d="M4.6 5.6c0 1.1.9 2 2 2h2.2" />
      <path d="M4.6 5.6v12.2c0 1.1.9 2 2 2h2.2" />
      <rect x="14.6" y="7.2" width="2.4" height="1.1" rx="0.55" fill="currentColor" opacity="0.85" stroke="none" />
      <rect x="14.6" y="15.2" width="2.4" height="1.1" rx="0.55" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  image: (
    <>
      <rect x="3.6" y="3.6" width="16.8" height="16.8" rx="3" />
      <path d="m5 16.6 3.6-3.6 2.6 2.6 2.2-2.2 5.6 5.6" strokeWidth={2} />
      <circle cx="8.8" cy="8.8" r="1.5" fill="currentColor" stroke="none" />
      <rect x="5.6" y="5.4" width="3.2" height="1.3" rx="0.65" fill="currentColor" opacity="0.8" stroke="none" />
    </>
  ),

  log: (
    <>
      <path d="M6.4 3.8h6.8l4.4 4.4v11.2a1.8 1.8 0 0 1-1.8 1.8H6.4a1.8 1.8 0 0 1-1.8-1.8V5.6a1.8 1.8 0 0 1 1.8-1.8z" />
      <path d="M13.2 3.8v4.4h4.4" strokeWidth={1.9} />
      <path d="M8.4 12.4h7.2M8.4 15.6h7.2M8.4 18.8h4.4" strokeWidth={1.7} />
      <rect x="8.2" y="5.6" width="3" height="1.3" rx="0.65" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  trash: (
    <>
      <path d="M4.6 6.8h14.8" strokeWidth={2.4} />
      <path d="M6.8 6.8l.8 11.6a2 2 0 0 0 2 1.8h4.8a2 2 0 0 0 2-1.8l.8-11.6" />
      <path d="M9.8 6.8V5.4a1.6 1.6 0 0 1 1.6-1.6h1.2a1.6 1.6 0 0 1 1.6 1.6v1.4" />
      <path d="M10.2 10.8v5.6M13.8 10.8v5.6" strokeWidth={1.8} />
    </>
  ),

  'broken-file': (
    <>
      <path d="M6.4 3.8h6.8l4.4 4.4v11.2a1.8 1.8 0 0 1-1.8 1.8H6.4a1.8 1.8 0 0 1-1.8-1.8V5.6a1.8 1.8 0 0 1 1.8-1.8z" />
      <path d="M13.2 3.8v4.4h4.4" strokeWidth={1.9} />
      <path d="m10.4 12.8 3.2 3.2M13.6 12.8l-3.2 3.2" strokeWidth={2.3} />
      <rect x="8.2" y="5.6" width="3" height="1.3" rx="0.65" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  hierarchy: (
    <>
      <rect x="9" y="3.4" width="6" height="5" rx="2" />
      <rect x="3.2" y="15.6" width="6" height="5" rx="2" />
      <rect x="14.8" y="15.6" width="6" height="5" rx="2" />
      <path d="M12 8.4v3.2" strokeWidth={2} />
      <path d="M6.2 15.6v-1.4a1.6 1.6 0 0 1 1.6-1.6h8.4a1.6 1.6 0 0 1 1.6 1.6v1.4" strokeWidth={2} />
      <rect x="10.4" y="4.8" width="3.2" height="1.2" rx="0.6" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  subtree: (
    <>
      <path d="M12 4.6v4.6" />
      <path d="M12 9.2H7.4a1.6 1.6 0 0 0-1.6 1.6v1.4" />
      <path d="M12 9.2h4.6a1.6 1.6 0 0 1 1.6 1.6v1.4" />
      <path d="M9.6 4.6h4.8" strokeWidth={2.1} />
      <rect x="3.4" y="14.6" width="5.2" height="4.6" rx="1.8" />
      <rect x="15.4" y="14.6" width="5.2" height="4.6" rx="1.8" />
      <rect x="4.6" y="15.9" width="2.4" height="1.1" rx="0.55" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),

  lock: (
    <>
      <path d="M8.4 10.6V8.4a3.6 3.6 0 0 1 7.2 0v2.2" strokeWidth={2.3} />
      <rect x="5.2" y="10.6" width="13.6" height="9.4" rx="2.8" />
      <circle cx="12" cy="15" r="1.3" fill="currentColor" stroke="none" />
      <path d="M12 16.2v1.8" strokeWidth={2} />
      <rect x="7" y="12.2" width="3.4" height="1.4" rx="0.7" fill="currentColor" opacity="0.85" stroke="none" />
    </>
  ),
}
