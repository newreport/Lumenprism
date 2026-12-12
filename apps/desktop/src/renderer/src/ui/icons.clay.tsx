import type { ReactNode } from 'react'
import type { IconName } from './types'

/**
 * 黏土拟态图标集（主题 `style.iconSet: 'clay'`）。
 *
 * 造型语言：圆胖厚实、气泡感——粗圆头描边（2.2–2.8 量级）、大圆角、
 * 饱满实心块（fill="currentColor"）、短圆头线段与小圆点；需要挖空时
 * 用 fillRule="evenodd" 的同一条 path，不依赖背景色。
 *
 * 与孟菲斯（1.5 细线圆头）、赛博（1.25 方头折线 + 直角）刻意拉开。
 * 24 网格，viewBox 固定 `0 0 24 24`，不包外层 <svg>；宿主负责外层 svg。
 * 必须覆盖 `IconName` 的全部名字；少一个宿主会回落内置图标。
 */

/** 粗圆头描边容器：外层 svg 的 fill/stroke 由宿主给，这里把厚度与圆角补齐。 */
function Clay({ children, w = 2.3 }: { children: ReactNode; w?: number }): JSX.Element {
  return (
    <g
      fill="none"
      stroke="currentColor"
      strokeWidth={w}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </g>
  )
}

/** 实心小圆点（刻度 / 指示点）。 */
function Dot({ cx, cy, r = 1.4 }: { cx: number; cy: number; r?: number }): JSX.Element {
  return <circle cx={cx} cy={cy} r={r} fill="currentColor" stroke="none" />
}

export const CLAY_PATHS: Partial<Record<IconName, JSX.Element>> = {
  'arrow-left': (
    <Clay w={2.5}>
      <path d="M19 12H7" />
      <path d="M11.5 6.8 6.3 12l5.2 5.2" />
    </Clay>
  ),
  'arrow-right': (
    <Clay w={2.5}>
      <path d="M5 12h12" />
      <path d="M12.5 6.8 17.7 12l-5.2 5.2" />
    </Clay>
  ),
  'arrow-up': (
    <Clay w={2.5}>
      <path d="M12 19V7" />
      <path d="M6.8 11.5 12 6.3l5.2 5.2" />
    </Clay>
  ),

  'chevron-left': (
    <Clay w={2.7}>
      <path d="M14.8 5.6 8.4 12l6.4 6.4" />
    </Clay>
  ),
  'chevron-right': (
    <Clay w={2.7}>
      <path d="M9.2 5.6 15.6 12l-6.4 6.4" />
    </Clay>
  ),
  'chevron-down': (
    <Clay w={2.7}>
      <path d="M5.6 9.2 12 15.6l6.4-6.4" />
    </Clay>
  ),

  check: (
    <Clay w={2.7}>
      <path d="M5 12.4l4.3 4.3L19 7" />
    </Clay>
  ),
  close: (
    <Clay w={2.5}>
      <path d="M6.6 6.6l10.8 10.8M17.4 6.6 6.6 17.4" />
    </Clay>
  ),

  search: (
    <Clay>
      <circle cx="10.6" cy="10.6" r="6.1" />
      <path d="m15.2 15.2 4.3 4.3" strokeWidth={2.7} />
    </Clay>
  ),

  more: (
    <>
      <rect x="3.6" y="10.4" width="3.2" height="3.2" rx="1.6" fill="currentColor" stroke="none" />
      <rect x="10.4" y="10.4" width="3.2" height="3.2" rx="1.6" fill="currentColor" stroke="none" />
      <rect x="17.2" y="10.4" width="3.2" height="3.2" rx="1.6" fill="currentColor" stroke="none" />
    </>
  ),

  plus: (
    <Clay w={2.9}>
      <path d="M12 5.6v12.8M5.6 12h12.8" />
    </Clay>
  ),
  minus: (
    <Clay w={2.9}>
      <path d="M5.6 12h12.8" />
    </Clay>
  ),

  folder: (
    <Clay>
      <path d="M4.2 8.4c0-1.3 1-2.3 2.3-2.3h3.3l1.8 1.8h6.2c1.3 0 2.3 1 2.3 2.3v5.9c0 1.3-1 2.3-2.3 2.3H6.5c-1.3 0-2.3-1-2.3-2.3z" />
    </Clay>
  ),

  settings: (
    <>
      {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
        <rect
          key={a}
          x="10.6"
          y="2.7"
          width="2.8"
          height="3.7"
          rx="1.4"
          fill="currentColor"
          stroke="none"
          transform={`rotate(${a} 12 12)`}
        />
      ))}
      <path
        fillRule="evenodd"
        fill="currentColor"
        stroke="none"
        d="M12 5.9a6.1 6.1 0 1 0 0 12.2 6.1 6.1 0 0 0 0-12.2zM12 9.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8z"
      />
    </>
  ),

  grid: (
    <>
      <rect x="4" y="4" width="6.4" height="6.4" rx="2.1" fill="currentColor" stroke="none" />
      <rect x="13.6" y="4" width="6.4" height="6.4" rx="2.1" fill="currentColor" stroke="none" />
      <rect x="4" y="13.6" width="6.4" height="6.4" rx="2.1" fill="currentColor" stroke="none" />
      <rect x="13.6" y="13.6" width="6.4" height="6.4" rx="2.1" fill="currentColor" stroke="none" />
    </>
  ),

  list: (
    <>
      <Clay>
        <path d="M9.4 6.2h10.2M9.4 12h10.2M9.4 17.8h10.2" />
      </Clay>
      <rect x="3.6" y="4.9" width="2.6" height="2.6" rx="1.3" fill="currentColor" stroke="none" />
      <rect x="3.6" y="10.7" width="2.6" height="2.6" rx="1.3" fill="currentColor" stroke="none" />
      <rect x="3.6" y="16.5" width="2.6" height="2.6" rx="1.3" fill="currentColor" stroke="none" />
    </>
  ),

  book: (
    <Clay>
      <rect x="4.2" y="3.6" width="15.6" height="16.8" rx="2.6" />
      <path d="M8.6 4.8v14.4" strokeWidth={2.1} />
      <path d="M11.6 8.4h5M11.6 11.4h5" strokeWidth={2} />
    </Clay>
  ),

  clock: (
    <Clay>
      <circle cx="12" cy="12" r="8.2" />
      <path d="M12 7.6V12l3 2.1" strokeWidth={2.5} />
    </Clay>
  ),

  tag: (
    <>
      <Clay>
        <path d="M3.8 11.4V5.9c0-1.2 1-2.2 2.2-2.2h5.5c.6 0 1.2.2 1.6.7l7 7c.8.8.8 2.1 0 2.9l-5.4 5.4c-.8.8-2.1.8-2.9 0l-7-7c-.4-.4-.7-1-.7-1.3z" />
      </Clay>
      <Dot cx={8.2} cy={8.2} r={1.5} />
    </>
  ),

  collection: (
    <Clay>
      <path d="M4.2 8.6h4.9l1.7 1.7h8.4c1.2 0 2.1.9 2.1 2.1v5.2c0 1.2-.9 2.1-2.1 2.1H4.2c-1.2 0-2.1-.9-2.1-2.1v-6.9c0-1.2.9-2.1 2.1-2.1z" />
      <path d="M7.2 5.4h9.6" strokeWidth={2.2} />
    </Clay>
  ),

  cloud: (
    <path
      fill="currentColor"
      stroke="none"
      d="M7.4 18.4c-2.1 0-3.7-1.6-3.7-3.6 0-1.9 1.4-3.4 3.2-3.6.5-2.7 2.9-4.7 5.7-4.7 2.7 0 5 1.8 5.6 4.3 1.9.2 3.4 1.8 3.4 3.7 0 2.1-1.7 3.9-3.8 3.9z"
    />
  ),

  server: (
    <>
      <Clay>
        <rect x="3.6" y="4.2" width="16.8" height="6.8" rx="2.4" />
        <rect x="3.6" y="13" width="16.8" height="6.8" rx="2.4" />
      </Clay>
      <Dot cx={7.2} cy={7.6} r={1.25} />
      <Dot cx={7.2} cy={16.4} r={1.25} />
    </>
  ),

  network: (
    <>
      <Clay w={2.2}>
        <path d="M12 7.4v4.2M5.2 15.6v-1.2h13.6v1.2" />
      </Clay>
      <Dot cx={12} cy={5} r={2.3} />
      <Dot cx={5} cy={18} r={2.3} />
      <Dot cx={19} cy={18} r={2.3} />
    </>
  ),

  info: (
    <>
      <Clay>
        <circle cx="12" cy="12" r="8.2" />
        <path d="M12 11.2v4.6" strokeWidth={2.5} />
      </Clay>
      <Dot cx={12} cy={8} r={1.35} />
    </>
  ),

  warning: (
    <>
      <Clay>
        <path d="M12 4.6 20 18.2c.4.7-.1 1.6-.9 1.6H4.9c-.8 0-1.3-.9-.9-1.6z" />
        <path d="M12 9.6v3.8" strokeWidth={2.5} />
      </Clay>
      <Dot cx={12} cy={16.4} r={1.35} />
    </>
  ),

  star: (
    <path
      fill="currentColor"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinejoin="round"
      d="M12 3.9l2.3 4.65 5.15.75-3.73 3.63.88 5.13L12 15.65l-4.6 2.41.88-5.13-3.73-3.63 5.15-.75z"
    />
  ),

  heart: (
    <path
      fill="currentColor"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinejoin="round"
      d="M12 20.1s-7.1-4.5-7.1-9.5A4.05 4.05 0 0 1 12 7.7a4.05 4.05 0 0 1 7.1 2.9c0 5-7.1 9.5-7.1 9.5z"
    />
  ),

  external: (
    <Clay>
      <path d="M13.6 4.6h5.8v5.8" />
      <path d="M19.4 4.6 11 13" />
      <path d="M18.6 14.2v3.4a2.2 2.2 0 0 1-2.2 2.2H6.4a2.2 2.2 0 0 1-2.2-2.2V7.6a2.2 2.2 0 0 1 2.2-2.2h3.4" />
    </Clay>
  ),

  refresh: (
    <Clay>
      <path d="M19.8 10.4a7.8 7.8 0 1 0-2.2 5.6" />
      <path d="M19.8 5.2v5.2h-5.2" />
    </Clay>
  ),

  maximize: (
    <Clay>
      <rect x="5" y="5" width="14" height="14" rx="3.4" />
    </Clay>
  ),

  restore: (
    <Clay>
      <rect x="4.4" y="8.4" width="11.2" height="11.2" rx="2.6" />
      <path d="M8.4 8.4V6.6a2.1 2.1 0 0 1 2.1-2.1h6.9a2.1 2.1 0 0 1 2.1 2.1v6.9a2.1 2.1 0 0 1-2.1 2.1h-1.8" />
    </Clay>
  ),

  play: (
    <path
      fill="currentColor"
      stroke="none"
      d="M8.6 5.7c0-.9 1-1.45 1.75-1l8.8 5.6c.7.45.7 1.5 0 1.95l-8.8 5.6c-.75.45-1.75-.1-1.75-1z"
    />
  ),

  note: (
    <Clay>
      <path d="M6.2 3.6h7.4l4.2 4.2v11.6a1.6 1.6 0 0 1-1.6 1.6H6.2a1.6 1.6 0 0 1-1.6-1.6V5.2a1.6 1.6 0 0 1 1.6-1.6z" />
      <path d="M13.6 3.6v4.2h4.2" strokeWidth={2.1} />
      <path d="M8.2 12.4h7.6M8.2 15.8h4.8" strokeWidth={2.1} />
    </Clay>
  ),

  chart: (
    <>
      <Clay w={2.2}>
        <path d="M4.2 20h15.6" />
      </Clay>
      <rect x="4.4" y="13.6" width="3.2" height="6.4" rx="1.6" fill="currentColor" stroke="none" />
      <rect x="10.4" y="9.8" width="3.2" height="10.2" rx="1.6" fill="currentColor" stroke="none" />
      <rect x="16.4" y="6" width="3.2" height="14" rx="1.6" fill="currentColor" stroke="none" />
    </>
  ),

  sliders: (
    <>
      <Clay w={2.2}>
        <path d="M4 7h3.6M12.4 7H20" />
        <path d="M4 17h9.6M18.4 17H20" />
      </Clay>
      <Dot cx={10} cy={7} r={2.3} />
      <Dot cx={16} cy={17} r={2.3} />
    </>
  ),

  download: (
    <Clay>
      <path d="M12 4.5v9.8" />
      <path d="m8.2 10.6 3.8 3.8 3.8-3.8" strokeWidth={2.5} />
      <path d="M4.6 16.4v1.9a1.7 1.7 0 0 0 1.7 1.7h11.4a1.7 1.7 0 0 0 1.7-1.7v-1.9" />
    </Clay>
  ),

  edit: (
    <Clay>
      <path d="M4.6 19.4l.9-3.7L15.6 5.6a2.15 2.15 0 0 1 3 3L8.5 18.7z" />
      <path d="m13.9 7.3 2.8 2.8" strokeWidth={2.1} />
    </Clay>
  ),

  bookmark: (
    <path
      fill="currentColor"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinejoin="round"
      d="M7 4.4h10a1.1 1.1 0 0 1 1.1 1.1V20l-6.1-3.9L5.9 20V5.5A1.1 1.1 0 0 1 7 4.4z"
    />
  ),

  outline: (
    <Clay w={2.1}>
      <rect x="3.6" y="4.8" width="2.6" height="2.6" rx="0.9" />
      <rect x="3.6" y="10.7" width="2.6" height="2.6" rx="0.9" />
      <rect x="3.6" y="16.6" width="2.6" height="2.6" rx="0.9" />
      <path d="M9.4 6.1h10.2M9.4 12h10.2M9.4 17.9h10.2" />
    </Clay>
  ),

  fullscreen: (
    <Clay w={2.4}>
      <path d="M4.5 9V6.5A2 2 0 0 1 6.5 4.5H9" />
      <path d="M15 4.5h2.5a2 2 0 0 1 2 2V9" />
      <path d="M19.5 15v2.5a2 2 0 0 1-2 2H15" />
      <path d="M9 19.5H6.5a2 2 0 0 1-2-2V15" />
    </Clay>
  ),

  'fullscreen-exit': (
    <Clay w={2.4}>
      <path d="M9 4.5v2.5a2 2 0 0 1-2 2H4.5" />
      <path d="M15 4.5v2.5a2 2 0 0 0 2 2h2.5" />
      <path d="M19.5 15h-2.5a2 2 0 0 0-2 2v2.5" />
      <path d="M4.5 15h2.5a2 2 0 0 1 2 2v2.5" />
    </Clay>
  ),

  immersive: (
    <Clay>
      <path d="M4.5 5.5h15" strokeWidth={2.5} />
      <path d="M4.5 18.5h15" strokeWidth={2.5} />
      <path d="m8.6 9.6 3.4 3.4 3.4-3.4" strokeWidth={2.2} />
      <path d="m8.6 14.4 3.4-3.4 3.4 3.4" strokeWidth={2.2} />
    </Clay>
  ),

  headphones: (
    <>
      <Clay>
        <path d="M4.6 14.6v-2.1a7.4 7.4 0 0 1 14.8 0v2.1" />
      </Clay>
      <rect x="3.4" y="13.4" width="3.8" height="6.6" rx="1.9" fill="currentColor" stroke="none" />
      <rect x="16.8" y="13.4" width="3.8" height="6.6" rx="1.9" fill="currentColor" stroke="none" />
    </>
  ),

  spark: (
    <>
      <path
        fill="currentColor"
        stroke="currentColor"
        strokeWidth={1.3}
        strokeLinejoin="round"
        d="M12 4.2c.35 3.4 1.5 4.55 4.9 4.9-3.4.35-4.55 1.5-4.9 4.9-.35-3.4-1.5-4.55-4.9-4.9 3.4-.35 4.55-1.5 4.9-4.9z"
      />
      <path
        fill="currentColor"
        stroke="currentColor"
        strokeWidth={1.1}
        strokeLinejoin="round"
        d="M18.4 14.6c.2 1.7.8 2.3 2.5 2.5-1.7.2-2.3.8-2.5 2.5-.2-1.7-.8-2.3-2.5-2.5 1.7-.2 2.3-.8 2.5-2.5z"
      />
    </>
  ),

  pause: (
    <>
      <rect x="6" y="5" width="4" height="14" rx="2" fill="currentColor" stroke="none" />
      <rect x="14" y="5" width="4" height="14" rx="2" fill="currentColor" stroke="none" />
    </>
  ),

  pin: (
    <Clay>
      <path d="M9.2 3.8h5.6l-.9 5.2 2.7 2.7c.5.5.1 1.4-.6 1.4H8c-.7 0-1.1-.9-.6-1.4l2.7-2.7z" />
      <path d="M12 13.1v6.6" strokeWidth={2.5} />
    </Clay>
  ),

  copy: (
    <Clay>
      <rect x="8.2" y="8.2" width="11.6" height="11.6" rx="2.6" />
      <path d="M5.2 15.2V6.6a2.1 2.1 0 0 1 2.1-2.1h8.6" />
    </Clay>
  ),

  'folder-move': (
    <Clay>
      <path d="M3.2 8.6c0-1.2.9-2.1 2.1-2.1h3.3l1.7 1.7h6.4c1.2 0 2.1.9 2.1 2.1v5.6c0 1.2-.9 2.1-2.1 2.1H5.3c-1.2 0-2.1-.9-2.1-2.1z" />
      <path d="M10.6 13.2h5.2" strokeWidth={2.3} />
      <path d="m13.4 10.8 2.4 2.4-2.4 2.4" strokeWidth={2.3} />
    </Clay>
  ),

  grip: (
    <>
      <rect x="7.7" y="3.7" width="2.6" height="2.6" rx="1.3" fill="currentColor" stroke="none" />
      <rect x="7.7" y="10.7" width="2.6" height="2.6" rx="1.3" fill="currentColor" stroke="none" />
      <rect x="7.7" y="17.7" width="2.6" height="2.6" rx="1.3" fill="currentColor" stroke="none" />
      <rect x="13.7" y="3.7" width="2.6" height="2.6" rx="1.3" fill="currentColor" stroke="none" />
      <rect x="13.7" y="10.7" width="2.6" height="2.6" rx="1.3" fill="currentColor" stroke="none" />
      <rect x="13.7" y="17.7" width="2.6" height="2.6" rx="1.3" fill="currentColor" stroke="none" />
    </>
  ),

  merge: (
    <Clay>
      <path d="M6 4.6v2.8a3.4 3.4 0 0 0 3.4 3.4H18" />
      <path d="M6 19.4v-2.8a3.4 3.4 0 0 1 3.4-3.4H18" />
      <path d="m15.2 8.6 3.4 2.8-3.4 2.8" strokeWidth={2.4} />
    </Clay>
  ),

  'folder-tree': (
    <Clay>
      <path d="M13.2 5.4h2l1 1h2.9a1.5 1.5 0 0 1 1.5 1.5v2.6a1.5 1.5 0 0 1-1.5 1.5h-5.9z" />
      <path d="M13.2 13.4h2l1 1h2.9a1.5 1.5 0 0 1 1.5 1.5v2.6a1.5 1.5 0 0 1-1.5 1.5h-5.9z" />
      <path d="M4.4 5.4c0 1.2 1 2.2 2.2 2.2h2.4" />
      <path d="M4.4 5.4v12.4c0 1.2 1 2.2 2.2 2.2h2.4" />
    </Clay>
  ),

  image: (
    <>
      <Clay>
        <rect x="3.6" y="3.6" width="16.8" height="16.8" rx="2.8" />
        <path d="m4.8 16.4 3.8-3.8 2.8 2.8 2.4-2.4 5.4 5.4" strokeWidth={2.1} />
      </Clay>
      <Dot cx={8.6} cy={8.6} r={1.5} />
    </>
  ),

  log: (
    <Clay>
      <path d="M6.2 3.6h7.2l4.4 4.4v11.4a1.6 1.6 0 0 1-1.6 1.6H6.2a1.6 1.6 0 0 1-1.6-1.6V5.2a1.6 1.6 0 0 1 1.6-1.6z" />
      <path d="M13.4 3.6v4.4h4.4" strokeWidth={2.1} />
      <path d="M8.2 12.4h7.6M8.2 15.6h7.6M8.2 18.8h4.6" strokeWidth={2.1} />
    </Clay>
  ),

  trash: (
    <Clay>
      <path d="M4.4 6.6h15.2" strokeWidth={2.5} />
      <path d="M6.6 6.6l.8 11.8a2 2 0 0 0 2 1.9h5.2a2 2 0 0 0 2-1.9l.8-11.8" />
      <path d="M9.6 6.6V5.2a1.6 1.6 0 0 1 1.6-1.6h1.6a1.6 1.6 0 0 1 1.6 1.6v1.4" />
      <path d="M10.2 10.6v5.8M13.8 10.6v5.8" strokeWidth={2} />
    </Clay>
  ),

  'broken-file': (
    <Clay>
      <path d="M6.2 3.6h7.2l4.4 4.4v11.4a1.6 1.6 0 0 1-1.6 1.6H6.2a1.6 1.6 0 0 1-1.6-1.6V5.2a1.6 1.6 0 0 1 1.6-1.6z" />
      <path d="M13.4 3.6v4.4h4.4" strokeWidth={2.1} />
      <path d="m10.4 12.6 3.2 3.2M13.6 12.6l-3.2 3.2" strokeWidth={2.3} />
    </Clay>
  ),

  hierarchy: (
    <Clay>
      <rect x="9" y="3.4" width="6" height="5" rx="2" />
      <rect x="3.2" y="15.6" width="6" height="5" rx="2" />
      <rect x="14.8" y="15.6" width="6" height="5" rx="2" />
      <path d="M12 8.4v3.2M6.2 15.6v-1.4a1.6 1.6 0 0 1 1.6-1.6h8.4a1.6 1.6 0 0 1 1.6 1.6v1.4" strokeWidth={2.1} />
    </Clay>
  ),

  subtree: (
    <Clay>
      <path d="M12 4.4v4.8" />
      <path d="M12 9.2H7.2a1.6 1.6 0 0 0-1.6 1.6v1.6" />
      <path d="M12 9.2h4.8a1.6 1.6 0 0 1 1.6 1.6v1.6" />
      <rect x="3.2" y="14.4" width="5.2" height="4.6" rx="1.8" />
      <rect x="15.6" y="14.4" width="5.2" height="4.6" rx="1.8" />
    </Clay>
  ),

  lock: (
    <>
      <Clay>
        <path d="M8.2 10.6V8.2a3.8 3.8 0 0 1 7.6 0v2.4" strokeWidth={2.4} />
        <rect x="5.2" y="10.6" width="13.6" height="9.4" rx="2.8" />
      </Clay>
      <Dot cx={12} cy={15.2} r={1.4} />
      <path
        d="M12 16.4v1.8"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.2}
        strokeLinecap="round"
      />
    </>
  ),
}
