/**
 * 阅读器里那些「纯视图偏好」的读写入口。
 *
 * 为什么单独抽一份：设置页和阅读器必须读写**完全相同的键**，
 * 否则「设置里改成双页，进阅读器还是单页」这类问题会反复出现。
 * 这些偏好不需要主进程做校验 / 迁移，所以仍然留在 localStorage；
 * 字号、主题、阅读方向这类跨端语义更强的设置走 settings.json。
 */
import type { PageTurnAnimation } from '@reader/core'
import type { NovelTextAlign, NovelVerticalAlign } from '../novel/novelTheme'

export type ComicSpread = 'single' | 'double'
export type NovelFlow = 'scroll' | 'paged'

const COMIC_SPREAD_KEY = 'lumenprism.comic.spread'
const COMIC_SPREAD_GAP_KEY = 'lumenprism.comic.spreadGap'
const COMIC_PAGE_GAP_KEY = 'lumenprism.comic.pageGap'
const NOVEL_FLOW_KEY = 'lumenprism.novel.flow'
const NOVEL_PAGE_TURN_KEY = 'lumenprism.novel.pageTurn'
const NOVEL_TEXT_ALIGN_KEY = 'lumenprism.novel.textAlign'
const NOVEL_VERTICAL_ALIGN_KEY = 'lumenprism.novel.verticalAlign'

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // 隐私模式写不进去只影响下次启动的默认值，不阻断阅读
  }
}

export function loadComicSpread(): ComicSpread {
  return read(COMIC_SPREAD_KEY) === 'double' ? 'double' : 'single'
}

export function saveComicSpread(value: ComicSpread): void {
  write(COMIC_SPREAD_KEY, value)
}

/** 双页中缝，-40–40px；负值表示两页重叠，存整数。 */
export function loadComicSpreadGap(): number {
  const value = Number(read(COMIC_SPREAD_GAP_KEY))
  if (!Number.isFinite(value)) return 0
  return Math.min(40, Math.max(-40, Math.round(value)))
}

export function saveComicSpreadGap(value: number): void {
  const clamped = Math.min(40, Math.max(-40, Math.round(value)))
  write(COMIC_SPREAD_GAP_KEY, String(clamped))
}

/**
 * 上下滚动模式的页间距，-40–40px。
 *
 * 与双页中缝共用同一套档位与控件形态；默认 8px 保持之前的视觉节奏。
 * 负值会让相邻页轻微重叠，交给虚拟列表的绝对定位自然叠加。
 */
export function loadComicPageGap(): number {
  const raw = read(COMIC_PAGE_GAP_KEY)
  if (raw === null) return DEFAULT_COMIC_PAGE_GAP
  const value = Number(raw)
  if (!Number.isFinite(value)) return DEFAULT_COMIC_PAGE_GAP
  return Math.min(40, Math.max(-40, Math.round(value)))
}

export function saveComicPageGap(value: number): void {
  const clamped = Math.min(40, Math.max(-40, Math.round(value)))
  write(COMIC_PAGE_GAP_KEY, String(clamped))
}

export const DEFAULT_COMIC_PAGE_GAP = 8

export function loadNovelFlow(): NovelFlow {
  return read(NOVEL_FLOW_KEY) === 'paged' ? 'paged' : 'scroll'
}

export function saveNovelFlow(value: NovelFlow): void {
  write(NOVEL_FLOW_KEY, value)
}

export function normalizePageTurn(value: string | null): PageTurnAnimation {
  return value === 'none' || value === 'fade' || value === 'simulate' ? value : 'slide'
}

export function loadNovelPageTurn(): PageTurnAnimation {
  return normalizePageTurn(read(NOVEL_PAGE_TURN_KEY))
}

export function saveNovelPageTurn(value: PageTurnAnimation): void {
  write(NOVEL_PAGE_TURN_KEY, value)
}

export function loadNovelTextAlign(): NovelTextAlign {
  const value = read(NOVEL_TEXT_ALIGN_KEY)
  return value === 'center' || value === 'justify' ? value : 'left'
}

export function saveNovelTextAlign(value: NovelTextAlign): void {
  write(NOVEL_TEXT_ALIGN_KEY, value)
}

export function loadNovelVerticalAlign(): NovelVerticalAlign {
  return read(NOVEL_VERTICAL_ALIGN_KEY) === 'center' ? 'center' : 'top'
}

export function saveNovelVerticalAlign(value: NovelVerticalAlign): void {
  write(NOVEL_VERTICAL_ALIGN_KEY, value)
}
