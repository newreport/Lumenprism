import type { BookItem } from '@reader/core'
import type { NovelTheme } from './novelTheme'
import { t } from '@/lib/i18n'

export const SAVE_THROTTLE_MS = 800
export const CACHE_LIMIT = 8

/** 距底部多远时开始接下一章（比书架的 600px 更宽裕：章加载有 IPC 延迟） */
export const APPEND_THRESHOLD_PX = 900
/** 距顶部多远时开始前插上一章 */
export const PREPEND_THRESHOLD_PX = 360
/** 连续窗口最多同时挂着的章数：超过就裁掉离当前阅读位置最远的一端 */
export const MAX_LOADED_CHAPTERS = 24
/**
 * 「读完」判定：到达末章/首章后需停留的时长（REQ-05.9）。
 *
 * 快速划过末章不触发切书 —— 用户手快滑过去就被扔进下一本，体感很突兀。
 * 与漫画阅读器的 `DWELL_MS` 是同一个口径。
 */
export const DWELL_MS = 800
/**
 * 边缘判定的**兜底轮询**间隔。
 *
 * 为什么必须有它：边缘判定挂在 scroll 事件上，而 **scroll 事件会被主线程
 * 阻塞推迟** —— 图片解码 + 虚拟列表重排期间，滚动事件可能晚几百毫秒才派发。
 * 那段时间里「用户已经滚开了」这件事还没被记录下来，800ms 的计时器就白白跑完，
 * 结果是「明明已经滚回顶了，还是切了下一本」。
 *
 * 判定只看**当前**的滚动度量，所以事件早到晚到都不影响结论：
 * scroll 事件负责「立刻响应」，轮询负责「兜底拉回状态」。
 */
export const EDGE_POLL_MS = 150
export const EASE = [0.22, 1, 0.36, 1] as const
/** 左右翻页「滑动」动画时长（ms） */
export const NOVEL_SLIDE_MS = 240
/** 左右翻页「仿真」动画时长（ms） */
export const NOVEL_SIMULATE_MS = 560
/** 左右翻页「淡入」动画时长（ms） */
export const NOVEL_FADE_MS = 180

export const THEME_OPTIONS: ReadonlyArray<{ key: NovelTheme; label: string }> = [
  { key: 'light', get label() { return t('theme.light') } },
  { key: 'sepia', get label() { return t('theme.sepia') } },
  { key: 'dark', get label() { return t('theme.dark') } }
]

export interface NovelReaderProps {
  book: BookItem
  onExit(): void
  /**
   * 落点偏好：跨书切换到**上一本**且目标书没有已存进度时，
   * 落在最后一章而不是开头（REQ-05.4 的「停在最后一页」）。
   */
  preferLast?: boolean
}

/** 挂起的滚动定位：等目标章渲染完成后执行。 */
export interface PendingTarget {
  index: number
  /** 0..1 章内比例 */
  ratio: number
}

export interface TtsMenuState {
  x: number
  y: number
  chapterIndex: number
  blockIndex: number
  charOffset: number
}

/** 用户在正文里选中的一段；x/y 是浮动工具条的屏幕坐标。 */
export interface SelectionDraft {
  chapterIndex: number
  chapterId: string
  chapterTitle: string
  startOffset: number
  endOffset: number
  quote: string
  x: number
  y: number
}

export type NovelLeftTab = 'toc' | 'annotations' | 'search'
export type NovelRightTab = 'display' | 'ai' | 'dictionary' | 'audio' | 'mindmap' | 'translate'
