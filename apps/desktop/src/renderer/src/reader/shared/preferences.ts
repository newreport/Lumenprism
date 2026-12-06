/**
 * 阅读器里那些「纯视图偏好」的读写入口。
 *
 * 为什么单独抽一份：设置页和阅读器必须读写**完全相同的键**，
 * 否则「设置里改成双页，进阅读器还是单页」这类问题会反复出现。
 * 这些偏好不需要主进程做校验 / 迁移，所以仍然留在 localStorage；
 * 字号、主题、阅读方向这类跨设备语义更强的设置走 settings.json。
 */
import type { NovelDirection, PageTurnAnimation } from '@reader/core'
import { clampNovelFontSize, NOVEL_FONT_MAX, NOVEL_FONT_MIN } from '@reader/core'
import type { NovelTextAlign, NovelTheme, NovelVerticalAlign } from '../novel/novelTheme'
import { t } from '../../../../shared/i18n'

export type ComicSpread = 'single' | 'double'
export type NovelFlow = 'scroll' | 'paged'

/* ───────────────────────── 漫画纵向阅读宽度 ───────────────────────── */

/**
 * 上下滚动时单页的宽度档位（对标 HomuraReader 的三档）：
 *  - fit  完整单张：最多 720px，长条页也能一屏看全宽度；
 *  - wide 适中宽幅：最多 900px（旧版固定宽度，保持默认）；
 *  - full 超宽满屏：铺满可用宽度，适合跨页大图和 4K 竖屏。
 */
export type ComicWidthMode = 'fit' | 'wide' | 'full'

const COMIC_WIDTH_MODE_KEY = 'lumenprism.comic.widthMode'

/**
 * 读纵向漫画宽度档位。
 *
 * 传 bookId 时按书保存（HomuraReader 口径：一本条漫用满屏、另一本用适中，
 * 互不覆盖）；不传则读旧的全局键，供还没有按书记录的书兜底。
 */
export function loadComicWidthMode(bookId?: string): ComicWidthMode {
  const scoped = bookId === undefined ? null : read(`${COMIC_WIDTH_MODE_KEY}.${bookId}`)
  const value = scoped ?? read(COMIC_WIDTH_MODE_KEY)
  return value === 'fit' || value === 'full' ? value : 'wide'
}

export function saveComicWidthMode(value: ComicWidthMode, bookId?: string): void {
  write(bookId === undefined ? COMIC_WIDTH_MODE_KEY : `${COMIC_WIDTH_MODE_KEY}.${bookId}`, value)
}

export const COMIC_WIDTH_MODE_OPTIONS: ReadonlyArray<{
  key: ComicWidthMode
  label: string
  max: number | null
}> = [
  { key: 'fit', get label() { return t('reader.option.fit') }, max: 720 },
  { key: 'wide', get label() { return t('reader.option.wide') }, max: 900 },
  { key: 'full', get label() { return t('reader.option.full') }, max: null }
]

const COMIC_FIRST_SINGLE_KEY = 'lumenprism.comic.firstPageSingle'

/** 双页漫画的「首页单排」：封面/扉页单独一屏，从第 2 页起才两页一跨。 */
export function loadComicFirstPageSingle(bookId?: string): boolean {
  const scoped = bookId === undefined ? null : read(`${COMIC_FIRST_SINGLE_KEY}.${bookId}`)
  return (scoped ?? read(COMIC_FIRST_SINGLE_KEY)) === 'true'
}

export function saveComicFirstPageSingle(value: boolean, bookId?: string): void {
  write(
    bookId === undefined ? COMIC_FIRST_SINGLE_KEY : `${COMIC_FIRST_SINGLE_KEY}.${bookId}`,
    value ? 'true' : 'false'
  )
}

/* ───────────────────── 漫画跨页拆分 / 全景（T47，按书） ───────────────────── */

const COMIC_SPLIT_KEY = 'lumenprism.comic.splitSpreads'
const COMIC_PANORAMA_KEY = 'lumenprism.comic.panorama'

/** 跨页拆分：把宽幅双页扫描拆成左右两屏（只影响上下滚动）。 */
export function loadComicSplitSpreads(bookId?: string): boolean {
  const scoped = bookId === undefined ? null : read(`${COMIC_SPLIT_KEY}.${bookId}`)
  return (scoped ?? read(COMIC_SPLIT_KEY)) === 'true'
}

export function saveComicSplitSpreads(value: boolean, bookId?: string): void {
  write(bookId === undefined ? COMIC_SPLIT_KEY : `${COMIC_SPLIT_KEY}.${bookId}`, value ? 'true' : 'false')
}

/** 全景沉浸：铺满可用宽度、页间无缝，并自动收起阅读器外壳。 */
export function loadComicPanorama(bookId?: string): boolean {
  const scoped = bookId === undefined ? null : read(`${COMIC_PANORAMA_KEY}.${bookId}`)
  return (scoped ?? read(COMIC_PANORAMA_KEY)) === 'true'
}

export function saveComicPanorama(value: boolean, bookId?: string): void {
  write(bookId === undefined ? COMIC_PANORAMA_KEY : `${COMIC_PANORAMA_KEY}.${bookId}`, value ? 'true' : 'false')
}

/* ───────────────────────── 小说排版（对标 HomuraReader） ───────────────────────── */

/**
 * 正文字体族。只暴露系统里有稳定 CJK 覆盖的字体栈，不联网加载 webfont：
 * 阅读器断网也必须能正常排版，且字体晚到会让分页先按回退字体算一遍、
 * 落地后再重排，读者会看到页码跳一次。
 */
export type NovelFontFamily = 'system' | 'square' | 'song' | 'kai' | 'round'

export const NOVEL_FONT_FAMILY_OPTIONS: ReadonlyArray<{
  key: NovelFontFamily
  label: string
  stack: string
}> = [
  {
    key: 'system',
    get label() { return t('reader.font.system') },
    stack: '"Inter", "PingFang SC", "Hiragino Sans GB", system-ui, -apple-system, sans-serif'
  },
  {
    key: 'square',
    get label() { return t('reader.font.square') },
    stack: '"PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif'
  },
  {
    key: 'song',
    get label() { return t('reader.font.song') },
    stack: '"Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", "SimSun", serif'
  },
  {
    key: 'kai',
    get label() { return t('reader.font.kai') },
    stack: '"Kaiti SC", "STKaiti", "KaiTi", "KaiTi_GB2312", serif'
  },
  {
    key: 'round',
    get label() { return t('reader.font.round') },
    stack: '"Yuanti SC", "Hiragino Maru Gothic ProN", "Quicksand", "PingFang SC", sans-serif'
  }
]

export type NovelLineSpacing = 'tight' | 'normal' | 'loose'

/** 行距档位。中文长行需要比西文更松，标准档取 1.9。 */
export const NOVEL_LINE_SPACING_OPTIONS: ReadonlyArray<{
  key: NovelLineSpacing
  label: string
  ratio: number
}> = [
  { key: 'tight', get label() { return t('reader.spacing.tight') }, ratio: 1.62 },
  { key: 'normal', get label() { return t('common.standard') }, ratio: 1.9 },
  { key: 'loose', get label() { return t('reader.spacing.loose') }, ratio: 2.12 }
]

export type NovelPageMargin = 'narrow' | 'normal' | 'wide'

/**
 * 页边距档位。`pad` 是左右页边（px），列间距固定取 `pad × 2`：
 * 这样「列宽 + 列间距 = 视口宽」的翻页契约在任何档位下都成立，
 * 翻页步长仍然是整整一屏，不会因为加宽页边而累积漂移。
 */
export const NOVEL_PAGE_MARGIN_OPTIONS: ReadonlyArray<{
  key: NovelPageMargin
  label: string
  pad: number
  scrollMax: number
}> = [
  { key: 'narrow', get label() { return t('reader.margin.narrow') }, pad: 16, scrollMax: 664 },
  { key: 'normal', get label() { return t('common.standard') }, pad: 24, scrollMax: 680 },
  { key: 'wide', get label() { return t('reader.margin.wide') }, pad: 40, scrollMax: 712 }
]

export type NovelSpread = 'single' | 'double'

/** 每本书的排版偏好（HomuraReader 口径：按书保存，换书不互相覆盖）。 */
export interface NovelLayoutPrefs {
  fontFamily: NovelFontFamily
  /** B14：本书选用的自定义字体 id；null 表示只用内置字体栈。 */
  customFontId: string | null
  lineSpacing: NovelLineSpacing
  pageMargin: NovelPageMargin
  spread: NovelSpread
  /**
   * 本书字号。HomuraReader 按书保存字号，换书不互相覆盖；
   * null 表示沿用设置页的全局字号（旧书升级后仍走全局默认）。
   */
  fontSize: number | null
  /** 本书阅读方向；null 表示沿用设置页的全局方向。 */
  direction: NovelDirection | null
  /** 本书主题（纸色）；null 表示沿用设置页的全局主题。 */
  theme: NovelTheme | null
  /** B8：仿生阅读（只加粗西文词前缀，中文原样）。 */
  bionic: boolean
  /** B8：段落聚焦（当前段清晰，其余段淡化）。 */
  focusMode: boolean
}

export const DEFAULT_NOVEL_LAYOUT: NovelLayoutPrefs = {
  fontFamily: 'system',
  customFontId: null,
  lineSpacing: 'normal',
  pageMargin: 'normal',
  spread: 'single',
  fontSize: null,
  direction: null,
  theme: null,
  bionic: false,
  focusMode: false
}

const NOVEL_LAYOUT_PREFIX = 'lumenprism.novel.layout.'

function isNovelFontFamily(value: unknown): value is NovelFontFamily {
  return NOVEL_FONT_FAMILY_OPTIONS.some((option) => option.key === value)
}

function isNovelLineSpacing(value: unknown): value is NovelLineSpacing {
  return NOVEL_LINE_SPACING_OPTIONS.some((option) => option.key === value)
}

function isNovelPageMargin(value: unknown): value is NovelPageMargin {
  return NOVEL_PAGE_MARGIN_OPTIONS.some((option) => option.key === value)
}

/**
 * 读一本书的排版偏好。
 *
 * 只存**这本书**的四个键，不写全局默认：用户在 A 书调了宽页边，
 * 不应该让 B 书也跟着变（HomuraReader 的按书持久化就是为了这个）。
 */
export function loadNovelLayout(bookId: string): NovelLayoutPrefs {
  const raw = read(`${NOVEL_LAYOUT_PREFIX}${bookId}`)
  if (raw === null) return DEFAULT_NOVEL_LAYOUT
  try {
    const parsed = JSON.parse(raw) as Partial<NovelLayoutPrefs>
    return {
      fontFamily: isNovelFontFamily(parsed.fontFamily)
        ? parsed.fontFamily
        : DEFAULT_NOVEL_LAYOUT.fontFamily,
      customFontId:
        typeof parsed.customFontId === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(parsed.customFontId)
          ? parsed.customFontId
          : null,
      lineSpacing: isNovelLineSpacing(parsed.lineSpacing)
        ? parsed.lineSpacing
        : DEFAULT_NOVEL_LAYOUT.lineSpacing,
      pageMargin: isNovelPageMargin(parsed.pageMargin)
        ? parsed.pageMargin
        : DEFAULT_NOVEL_LAYOUT.pageMargin,
      spread: parsed.spread === 'double' ? 'double' : 'single',
      fontSize:
        typeof parsed.fontSize === 'number' &&
        Number.isFinite(parsed.fontSize) &&
        parsed.fontSize >= NOVEL_FONT_MIN &&
        parsed.fontSize <= NOVEL_FONT_MAX
          ? clampNovelFontSize(parsed.fontSize)
          : null,
      direction:
        parsed.direction === 'ltr' ||
        parsed.direction === 'rtl' ||
        parsed.direction === 'vertical' ||
        parsed.direction === 'vrtl'
          ? parsed.direction
          : null,
      theme:
        parsed.theme === 'light' || parsed.theme === 'sepia' || parsed.theme === 'dark'
          ? parsed.theme
          : null,
      bionic: parsed.bionic === true,
      focusMode: parsed.focusMode === true
    }
  } catch {
    return DEFAULT_NOVEL_LAYOUT
  }
}

export function saveNovelLayout(bookId: string, prefs: NovelLayoutPrefs): void {
  write(`${NOVEL_LAYOUT_PREFIX}${bookId}`, JSON.stringify(prefs))
}

export function novelFontStack(value: NovelFontFamily): string {
  return (    NOVEL_FONT_FAMILY_OPTIONS.find((option) => option.key === value) ?? NOVEL_FONT_FAMILY_OPTIONS[0]!
  ).stack
}

export function novelLineHeight(value: NovelLineSpacing): number {
  return (
    NOVEL_LINE_SPACING_OPTIONS.find((option) => option.key === value) ??
    NOVEL_LINE_SPACING_OPTIONS[1]!
  ).ratio
}

export function novelPageMargin(value: NovelPageMargin): { pad: number; scrollMax: number } {
  return (
    NOVEL_PAGE_MARGIN_OPTIONS.find((option) => option.key === value) ??
    NOVEL_PAGE_MARGIN_OPTIONS[1]!
  )
}

const NOVEL_READING_RULER_KEY = 'lumenprism.novel.readingRuler'

/** B8：阅读标尺是全局显示偏好，不按书存；换书仍保留。 */
export function loadNovelReadingRuler(): boolean {
  return read(NOVEL_READING_RULER_KEY) === 'true'
}

export function saveNovelReadingRuler(value: boolean): void {
  write(NOVEL_READING_RULER_KEY, value ? 'true' : 'false')
}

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

export function loadComicSpread(bookId?: string): ComicSpread {
  const scoped = bookId === undefined ? null : read(`${COMIC_SPREAD_KEY}.${bookId}`)
  return (scoped ?? read(COMIC_SPREAD_KEY)) === 'double' ? 'double' : 'single'
}

export function saveComicSpread(value: ComicSpread, bookId?: string): void {
  write(bookId === undefined ? COMIC_SPREAD_KEY : `${COMIC_SPREAD_KEY}.${bookId}`, value)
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
