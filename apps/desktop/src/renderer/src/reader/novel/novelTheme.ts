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
import { t } from '../../../../shared/i18n'

export type NovelTheme = 'light' | 'sepia' | 'dark'

/** 小说正文水平对齐（阅读设置里的「版式」） */
export type NovelTextAlign = 'left' | 'center' | 'justify'

export const NOVEL_ALIGN_OPTIONS: ReadonlyArray<{ key: NovelTextAlign; label: string }> = [
  { key: 'left', get label() { return t('reader.align.left') } },
  { key: 'center', get label() { return t('reader.align.center') } },
  { key: 'justify', get label() { return t('reader.align.justify') } }
]

/** 小说页面垂直位置（左右翻页 / 上下滚动都生效） */
export type NovelVerticalAlign = 'top' | 'center'

export const NOVEL_VERTICAL_OPTIONS: ReadonlyArray<{
  key: NovelVerticalAlign
  label: string
}> = [
  { key: 'top', get label() { return t('reader.valign.top') } },
  { key: 'center', get label() { return t('reader.valign.center') } }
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

/** 排版方向的四档（顺序即面板顺序）。 */
export const NOVEL_DIRECTION_OPTIONS: ReadonlyArray<{
  key: NovelDirection
  label: string
  hint: string
}> = [
  { key: 'ltr', get label() { return t('reader.direction.ltr-label') }, get hint() { return t('reader.direction.ltr-hint') } },
  { key: 'vertical', get label() { return t('reader.direction.ttb-label') }, get hint() { return t('reader.direction.ttb-hint') } },
  { key: 'rtl', get label() { return t('reader.direction.rtl-label') }, get hint() { return t('reader.direction.rtl-hint') } },
  { key: 'vrtl', get label() { return t('reader.direction.vrtl-label') }, get hint() { return t('reader.direction.vrtl-hint') } }
]

/**
 * 是否真·竖排（`writing-mode: vertical-rl`）。
 *
 * 与「从上向下读」(`vertical`) 是两回事：那个只是横排正文 + 标题吸顶；
 * 这个是把行内轴整个立起来 —— 字沿竖轴排、列沿横轴向左推进，
 * 页面的「下一页」在左边，所有横移符号都要反过来。
 */
export function isVerticalWriting(direction: NovelDirection): boolean {
  return direction === 'vrtl'
}

/**
 * 排版方向 → 正文容器额外样式。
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
 * @returns `rtl` 时返回方向样式，`vrtl` 返回竖排样式，其余为 `undefined`
 */
export function novelDirectionStyle(direction: NovelDirection): CSSProperties | undefined {
  if (direction === 'rtl') return { direction: 'rtl' }
  if (direction === 'vrtl') return { writingMode: 'vertical-rl' }
  return undefined
}

/** 竖排分页的输入：一个块级元素（标题 / 段落 / 引用 / 代码块 / 插图）在行流里的位置。 */
export interface VerticalFlowItem {
  /** 块的起始边（右侧）到容器右缘的距离，px */
  start: number
  /** 块沿行流方向的厚度（= 行数 × 行高），px */
  width: number
}

/**
 * 竖排「按段落对齐」的分页：返回每一页的起点（到容器右缘的距离，px）。
 *
 * 为什么竖排不能像横排那样「步长 = 视口宽」切页：Chromium 的 vertical-rl 不做横向
 * 分栏 —— 块级元素沿块轴（水平）一个接一个向左排，每个段落自带若干整列，
 * 列宽随行数变化（1 行 ≈ 32px，3 行 ≈ 97px），根本不存在等宽的「列」可供按步长对齐。
 * 按固定步长切会把段落从中间劈开，翻一页就少半句话。
 *
 * 所以竖排以**段落**为页界：一页装得下多少整段就装多少，装不下的那一段从新页开始，
 * 上一页左侧留白（像古籍的版心不齐）。超出一页宽的块（很长的段落 / 大图）才被硬切，
 * 硬切按连续窗口推进，保证每个像素都恰好落在某一页里，不丢也不重复。
 *
 * `items` 必须按 `start` 升序（DOM 顺序即如此）。
 *
 * @param items        行流里的块级元素
 * @param contentWidth 一页可用的行流宽度（视口宽 − 2 × 页边），px
 */
export function verticalPageOffsets(items: ReadonlyArray<VerticalFlowItem>, contentWidth: number): number[] {
  const span = Math.max(1, contentWidth)
  const offsets = [0]
  let pageStart = 0
  for (const item of items) {
    const start = item.start
    const end = start + Math.max(0, item.width)
    if (end > pageStart + span + 0.5 && start > pageStart + 1) {
      // 整段放不下且不是本页的第一段：另起一页，页界落在段落起始边
      pageStart = start
      offsets.push(pageStart)
    }
    // 超出一页宽的块：按整窗连续推进，直到它的尾巴落进某一页
    while (end > pageStart + span + 0.5) {
      pageStart += span
      offsets.push(pageStart)
    }
  }
  return offsets
}

/**
 * 翻页的「点击分区 / 方向键」左右语义是否镜像。
 *
 * rtl 与竖排的下一页都在左边：点左 = 下一页、→ = 上一页。
 * **拖拽不受它影响**：手指向左拖永远是在露出下一页，两种方向都一样。
 */
export function pagedMirrorX(direction: NovelDirection): boolean {
  return direction === 'rtl' || isVerticalWriting(direction)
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
