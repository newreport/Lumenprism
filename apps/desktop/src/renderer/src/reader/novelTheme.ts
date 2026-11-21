/**
 * 小说阅读器的视觉 token、数值区间与「排版方向」的样式投影。
 *
 * 阅读界面的背景 / 文字 / 分隔线必须成套出现，
 * 否则「深色背景 + 墨色正文」这类组合会直接不可读。
 *
 * ── 为什么这里不再读写 localStorage ───────────────────────────────────
 * v5 把字号 / 主题存在 localStorage，v6 起它们是 `settings.json` 的字段
 * （`novelFontSize` / `novelTheme`），由 `useAppStore.updateSettings` 写入。
 * 旧值由 `store/appStore.ts` 的 `migrateLegacyNovelPrefs()` 一次性搬过去，
 * 所以这里的 load / save 四个函数已删除 —— 留着就是**两条真值来源**，
 * 迟早出现「面板显示 28，正文还是 19」。
 *
 * ── 为什么区间常量从 core 再导出 ─────────────────────────────────────
 * 主进程 `settingsStore` 的 `sanitizeSettings` 用同一组数字做夹紧，
 * 渲染层若另写一份，就会出现「UI 允许 40、存盘只保留到 28」这种
 * 用户看不见的死区。唯一来源是 `@reader/core` 的 `readingLimits`。
 */

import type { CSSProperties } from 'react'
import {
  NOVEL_FONT_DEFAULT,
  NOVEL_FONT_MAX,
  NOVEL_FONT_MIN,
  NOVEL_FONT_PRESETS
} from '@reader/core'
import type { NovelDirection } from '@reader/core'

export type NovelTheme = 'light' | 'sepia' | 'dark'

/** 小说正文水平对齐（阅读设置里的「版式」） */
export type NovelTextAlign = 'left' | 'center' | 'justify'

export const NOVEL_ALIGN_OPTIONS: ReadonlyArray<{ key: NovelTextAlign; label: string }> = [
  { key: 'left', label: '左对齐' },
  { key: 'center', label: '居中' },
  { key: 'justify', label: '两端对齐' }
]

/** 小说页面垂直位置（左右翻页 / 上下滚动都生效） */
export type NovelVerticalAlign = 'top' | 'center'

export const NOVEL_VERTICAL_OPTIONS: ReadonlyArray<{
  key: NovelVerticalAlign
  label: string
}> = [
  { key: 'top', label: '顶部' },
  { key: 'center', label: '垂直居中' }
]

export interface NovelTokens {
  /** 页面底色 */
  bg: string
  /** 顶栏 / 抽屉的玻璃底 */
  panel: string
  /** 抬升一层的块底（引用、代码） */
  raised: string
  /** 正文色 */
  text: string
  /** 次要文字（章节序号、提示） */
  sub: string
  /** 分隔线 / 边框 */
  line: string
  /** 引用块底色 */
  quoteBg: string
  /** 等宽块底色 */
  codeBg: string
  /** 悬浮按钮底色 */
  control: string
  controlHover: string
}

export const NOVEL_TOKENS: Record<NovelTheme, NovelTokens> = {
  light: {
    bg: '#faf9f7',
    panel: 'rgba(255,255,255,0.78)',
    raised: '#ffffff',
    text: '#101014',
    sub: '#6b6b78',
    line: 'rgba(16,16,20,0.12)',
    quoteBg: 'rgba(16,16,20,0.035)',
    codeBg: '#f2f0ec',
    control: 'rgba(16,16,20,0.05)',
    controlHover: 'rgba(16,16,20,0.09)'
  },
  sepia: {
    bg: '#f4ead6',
    panel: 'rgba(249,241,226,0.86)',
    raised: '#fbf5e8',
    text: '#3c2f1e',
    sub: '#8a755a',
    line: 'rgba(60,47,30,0.16)',
    quoteBg: 'rgba(120,90,40,0.07)',
    codeBg: '#ece0c8',
    control: 'rgba(60,47,30,0.06)',
    controlHover: 'rgba(60,47,30,0.11)'
  },
  dark: {
    bg: '#131318',
    panel: 'rgba(24,24,31,0.82)',
    raised: '#1c1c24',
    text: '#d8d8e2',
    sub: '#8c8c9c',
    line: 'rgba(255,255,255,0.12)',
    quoteBg: 'rgba(255,255,255,0.05)',
    codeBg: '#20202a',
    control: 'rgba(255,255,255,0.08)',
    controlHover: 'rgba(255,255,255,0.14)'
  }
}

/* ── 字号区间：唯一来源在 core，这里只做「渲染层可 import」的中转 ── */
export { NOVEL_FONT_DEFAULT, NOVEL_FONT_MAX, NOVEL_FONT_MIN }

/**
 * 四档快捷预设（REQ-07.2）。
 *
 * **只是入口，不是合法值域**：用户可以在 12–40 之间自由输入（REQ-07.3）。
 * v5 时代这里被当成值域用过（`includes` 守卫），输入 28 会被判非法退回 19。
 */
export const NOVEL_FONT_SIZES: readonly number[] = NOVEL_FONT_PRESETS

export const DEFAULT_FONT_SIZE = NOVEL_FONT_DEFAULT
export const DEFAULT_THEME: NovelTheme = 'light'

/** 排版方向的三档（PRD 定稿语义，顺序即面板顺序）。 */
export const NOVEL_DIRECTION_OPTIONS: ReadonlyArray<{
  key: NovelDirection
  label: string
  hint: string
}> = [
  { key: 'ltr', label: '从左向右读', hint: '默认，段落从左往右排' },
  { key: 'vertical', label: '从上向下读', hint: '章节标题吸顶，正文自上而下' },
  { key: 'rtl', label: '从右向左读', hint: '段落右对齐，从右往左读' }
]

/**
 * 排版方向 → 容器额外样式。
 *
 * **纯函数，无副作用，可被校验脚本直接单测。**
 *
 * 为什么 `ltr` / `vertical` 返回 `undefined` 而不是 `{ direction: 'ltr' }`：
 * 返回 `undefined` 时调用方 `{ ...undefined }` 不会新增任何样式，
 * DOM 上的 style 属性与改造前**逐字节一致**（REQ-06.9「左→右零改动」）。
 * 若无条件写 `direction: 'ltr'`，React 会多渲染一条内联样式，
 * 计算样式相同但 DOM 结构不等价，后面没人能证明「没动过」。
 *
 * @param direction 当前排版方向
 * @returns `rtl` 时返回方向样式，其余为 `undefined`
 */
export function novelDirectionStyle(direction: NovelDirection): CSSProperties | undefined {
  return direction === 'rtl' ? { direction: 'rtl' } : undefined
}

/**
 * 章节标题在「上→下」档位下的吸顶样式。
 *
 * 为什么必须给**不透明底色**：`position: sticky` 的元素本身不遮挡滚动内容，
 * 正文会从标题字形之间的空隙里透上来，看起来像重影。
 * 用 `tokens.bg`（页面底色）正好等于「在纸上贴了一条标题」。
 *
 * sticky 不改变布局高度（元素仍占原位），因此
 * 「接入章 / 前插补偿 / 窗口裁剪 / 进度千分比」四个机制完全不受影响。
 *
 * @param direction 当前排版方向
 * @param background 不透明底色（传 `tokens.bg`）
 * @returns `vertical` 时返回 sticky 样式，其余为 `undefined`
 */
export function novelChapterTitleStyle(
  direction: NovelDirection,
  background: string
): CSSProperties | undefined {
  if (direction !== 'vertical') return undefined
  return { position: 'sticky', top: 0, zIndex: 1, background }
}
