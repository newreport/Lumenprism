import { READER_ZOOM_MAX, READER_ZOOM_MIN } from '@reader/core'
import { t } from '@/lib/i18n'
import type { PdfPanelTab } from '@/reader/pdf/PdfSidePanel'

/*
 * ReaderShell 模块级常量与「无缝切书」跨重挂载标记。
 * 从 ReaderShell.tsx 机械抽取，行为不变。
 */

/*
 * ── 缩放为什么用「整数百分比」而不是「倍率」 ──────────────────────────
 *
 * 倍率是 0.6~2.0 的浮点数，步进 0.01 时会撞浮点误差：
 *   `1.37 * 100 === 137.00000000000003`
 * 而 REQ-10.5 要求「任意路径调节后 `Number.isInteger(zoom * 100) === true`」。
 * 用 `Math.round` 在每条路径上打补丁是最差的解法 —— 漏一处就是一条红，
 * 而且新的路径（拖拽 / 滚轮 / 输入 / 方向键 / 双击重置）都要记得补。
 *
 * 所以内部 state 直接存**整数百分比** `zoomPercent ∈ [60, 200]`，
 * 只在渲染时 `/100` 交给阅读内核。整数状态从结构上消灭浮点，
 * 不需要任何补丁，也不可能出现 `136.99999999`。
 *
 * 唯一来源仍是 `@reader/core` 的 `readingLimits`（与 settings.json 的
 * 存储夹紧共用同一组数字，避免「UI 允许 200%、存盘只到 150%」的死区）。
 */
export const ZOOM_MIN_PERCENT = READER_ZOOM_MIN * 100
export const ZOOM_MAX_PERCENT = READER_ZOOM_MAX * 100

/** 方向键 / 控件上滚轮：每次 1%（REQ-10.5 / 10.1 / 10.7） */
export const ZOOM_PERCENT_STEP = 1

/**
 * 顶栏 +/− 按钮：每次 10%（2026-11-22 用户口径「加号和减号点一次是 10%」）。
 *
 * 只给**按钮**用，不改方向键与滚轮：细调仍走 1% 与拖动，
 * 否则键盘微调会变成「一按跳一大格」，想停在被夹紧的边界值上永远做不到。
 */
export const ZOOM_BUTTON_STEP = 10

/** Ctrl + 滚轮保留 v5 的粗粒度手感：每格 10%（现状 ZOOM_STEP = 0.1 的等价物） */
export const WHEEL_ZOOM_PERCENT_STEP = 10

/** PDF 侧栏三个页签（顶栏分段按钮与侧栏共用一份定义） */
export const PDF_PANEL_OPTIONS: ReadonlyArray<{ key: PdfPanelTab; label: string; testId: string }> = [
  { key: 'outline', get label() { return t('reader.panel.toc') }, testId: 'pdf-panel-toggle-outline' },
  { key: 'grid', get label() { return t('reader.panel.thumbnails') }, testId: 'pdf-panel-toggle-grid' },
  { key: 'bookmarks', get label() { return t('reader.panel.bookmarks') }, testId: 'pdf-panel-toggle-bookmarks' },
  { key: 'notes', get label() { return t('pdf.notes.tab') }, testId: 'pdf-panel-toggle-notes' },
  { key: 'search', get label() { return t('pdf.search.tab') }, testId: 'pdf-panel-toggle-search' }
]

/** 左面板固定五页签（漫画 / PDF 共用同一顺序；小说由 NovelReader 自己渲染同序页签）。 */
export type ReaderNavTab = 'toc' | 'thumbs' | 'bookmarks' | 'notes' | 'search'
export const READER_NAV_OPTIONS: ReadonlyArray<{ key: ReaderNavTab; label: string; testId: string }> = [
  { key: 'toc', get label() { return t('reader.panel.toc') }, testId: 'reader-nav-tab-toc' },
  { key: 'thumbs', get label() { return t('reader.panel.thumbnails') }, testId: 'reader-nav-tab-thumbs' },
  { key: 'bookmarks', get label() { return t('reader.panel.bookmarks') }, testId: 'reader-nav-tab-bookmarks' },
  { key: 'notes', get label() { return t('reader.panel.notes') }, testId: 'reader-nav-tab-notes' },
  { key: 'search', get label() { return t('reader.panel.search') }, testId: 'reader-nav-tab-search' }
]

/** 拖动灵敏度：水平 4px = 1%，向右变大（REQ-10.2） */
export const DRAG_PX_PER_PERCENT = 4

/**
 * 页批注颜色 → 顶栏按钮上的小圆点配色。
 *
 * 用六色令牌而不是批注纸色本身：顶栏是纸白底，纸色小点（低饱和的黄绿）
 * 压在 2px 墨线上会糊成一片；令牌色在明暗两套主题下都能读出来。
 */
export const NOTE_DOT_CLASS: Record<string, string> = {
  yellow: 'bg-c2',
  green: 'bg-c3',
  blue: 'bg-c4',
  pink: 'bg-c1',
  purple: 'bg-c5'
}

/** 写盘防抖：拖动时每 4px 就会改一次状态，直接写会每帧打一次 IPC（REQ-10.4） */
export const ZOOM_PERSIST_DEBOUNCE_MS = 200

export const CHROME_IDLE_MS = 3200

/* ────────────── 无缝衔接的「上一次切书」标记（REQ-23.3 / 23.4） ────────────── */

/**
 * 「无缝衔接切书」标记的存活时间。
 *
 * 为什么要 TTL：这个标记必须能跨组件重挂载存活（切书会让 ReaderShell
 * 整体重建，组件内 state 会归零），所以只能放模块级。但模块级变量会一直
 * 留在内存里 —— 用户从书架手动点开同一本书时，就不该再显示「这是自动阅读
 * 切过来的」。GUI 断言都在切书后一瞬间读，8 秒足够，过期的标记直接失效。
 */
export const SEAMLESS_CUT_TTL_MS = 8000

let seamlessCutMark: { bookId: string; at: number } | null = null

/** 记下「这本书是被自动阅读无缝切进来的」 */
export function markSeamlessCut(bookId: string): void {
  seamlessCutMark = { bookId, at: Date.now() }
}

/** 撤销标记（切书失败 / 用户接管时必须撤，否则 DOM 钩子会撒谎） */
export function clearSeamlessCut(): void {
  seamlessCutMark = null
}

/** 这本书是不是「上一次自动阅读无缝衔接」的目标 */
export function isSeamlessCut(bookId: string): boolean {
  if (seamlessCutMark === null) return false
  if (seamlessCutMark.bookId !== bookId) return false
  return Date.now() - seamlessCutMark.at <= SEAMLESS_CUT_TTL_MS
}
