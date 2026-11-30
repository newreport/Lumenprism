/**
 * 应用设置（settings.json）。
 *
 * 为什么单独一个文件，而不是塞进 library.json：
 *  - library.json 是「书目快照」，4 MiB 级别，改一个开关就重写它太浪费；
 *  - 设置的写入频率高（视图切换、排序方向、侧边栏折叠），
 *    独立小文件可以随时落盘，崩了也只丢一个开关。
 *
 * 设置里最关键的一项是 **cacheDir（缓存目录）**：
 *  - 封面缩略图、远程源的首页缓存都归它管，与数据目录解耦；
 *  - 用户可以把缓存放到 SSD 上（几千张图的随机读是真实瓶颈），
 *    也可以单独清空而不影响书库。
 *
 * 迁移与损坏处理同 library.json：原子写（tmp + rename）、坏档退回默认值，
 * 绝不因为一个开关文件读不出来就让应用起不来。
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  APP_THEMES,
  AUTO_READ_DEFAULT_COMIC_MS,
  AUTO_READ_DEFAULT_NOVEL_MS,
  AUTO_READ_MAX_INTERVAL_MS,
  AUTO_READ_MIN_INTERVAL_MS,
  COMIC_BRIGHTNESS_DEFAULT,
  COMIC_BRIGHTNESS_MAX,
  COMIC_BRIGHTNESS_MIN,
  COMIC_WARMTH_DEFAULT,
  COMIC_WARMTH_MAX,
  COMIC_WARMTH_MIN,
  DEFAULT_ACCENT_ID,
  NOVEL_FONT_MAX,
  NOVEL_FONT_MIN,
  PAGE_TURN_ANIMATIONS,
  READER_ZOOM_MAX,
  READER_ZOOM_MIN,
  SHELF_SCALE_DEFAULT,
  clampShelfScale,
  isAccentId,
  normalizeAutoReadInterval
} from '@reader/core'
import type {
  AccentId,
  AppTheme,
  ContinuousScope,
  CoverSizeMode,
  DirectoryLayout,
  NovelDirection,
  PageTurnAnimation,
  ReaderDirection,
  ShelfSortKey,
  ShelfViewMode,
  SortDirection
} from '@reader/core'
import { LOCALES } from '../../shared/i18n/types'
import type { Locale } from '../../shared/i18n/types'
import { applyLocale } from '../../shared/i18n/runtime'
import { AppSqlite, shouldMirrorDebugJson } from './sqliteStore'

const SETTINGS_FILE = 'settings.json'
const SETTINGS_VERSION = 2

/** 视图模式白名单：文件里写了不认识的值就退回默认，不猜。 */
const VIEW_MODES: ShelfViewMode[] = ['flat', 'directory', 'tags', 'collections']
const SORT_KEYS: ShelfSortKey[] = [
  'recent',
  'title',
  'added',
  'size',
  'pages',
  'author',
  'series',
]
const SORT_DIRECTIONS: SortDirection[] = ['asc', 'desc']
const DIRECTORY_LAYOUTS: DirectoryLayout[] = ['grid', 'list']
const READER_DIRECTIONS: ReaderDirection[] = ['ltr', 'rtl', 'ttb']
const NOVEL_DIRECTIONS: NovelDirection[] = ['ltr', 'vertical', 'rtl', 'vrtl']
const CONTINUOUS_SCOPES: ContinuousScope[] = ['group', 'queue']
const NOVEL_THEMES: Array<'light' | 'sepia' | 'dark'> = ['light', 'sepia', 'dark']
/** 封面尺寸模式白名单（REQ-18）：统一大小 / 按第一页大小 */
const COVER_SIZE_MODES: CoverSizeMode[] = ['uniform', 'firstPage']

/**
 * 语言非法/缺失时的兜底值（PRD REQ-08.5 明文规定回退 `zh-Hans`）。
 * 注意这**不是**首启的最终值：首启由系统语言检测决定（REQ-08.6，见 load()）。
 */
const LOCALE_FALLBACK: Locale = 'zh-Hans'

/*
 * 漫画缩放 / 小说字号的区间**从 core 导入**，不在这里再写一遍：
 * 存储范围必须等于产品可用范围，否则会出现「手改 settings.json 写 3.5，
 * UI 只显示 200%」这种用户看不见的死区值。
 * 越界一律「夹紧」，不是「退回默认」（REQ-10.6 / REQ-07.3）。
 */

/**
 * 折叠记忆键上限。
 *
 * 键是 `${viewMode}::${groupKey}`，用户切过的每个分组都会留一条。
 * 长期使用（尤其是几千个目录 / 标签的库）会让 settings.json 无限膨胀 ——
 * 这个文件每次改一个开关就要重写一遍，膨胀到几 MB 之后每次落盘都是浪费。
 * 500 条足够覆盖任何人的真实使用（一屏能看到的组不超过 20 个）。
 */
export const GROUP_COLLAPSE_MAX_KEYS = 500

/** 目录名正则的最大长度：正常规则几十个字符，512 足够挡住把整个文件粘进来。 */
const FOLDER_NAME_PATTERN_MAX_LENGTH = 512

export interface AppSettings {
  /** 缓存目录绝对路径；null 表示「用默认位置」（<数据目录>/cache） */
  cacheDir: string | null
  /** 书架视图模式 */
  viewMode: ShelfViewMode
  /** 排序口径 */
  sortKey: ShelfSortKey
  /** 排序方向 */
  sortDir: SortDirection
  /** 侧边栏是否折叠 */
  sidebarCollapsed: boolean

  // ── v6 新增 ──
  //
  // 全部**扁平**放在顶层，不嵌套 `reading: {...}`：
  //  1. IPC patch 是浅合并，嵌套对象一旦只改一个子字段就会整块覆盖；
  //  2. v1 文件的迁移逻辑越浅越好写，扁平字段天然「缺就补默认」。
  /**
   * 界面语言。
   * 首启（文件里没有合法 locale）由系统语言检测得出并立即落盘（REQ-08.6），
   * 之后用户改过就永不再被系统检测覆盖。
   */
  locale: Locale
  /** 目录视图内的呈现方式（网格 / 列表） */
  directoryLayout: DirectoryLayout
  /** 漫画阅读缩放倍率，0.6~2.0（REQ-10.6），精确到 0.01 */
  readerZoom: number
  /** 漫画阅读方向 */
  comicDirection: ReaderDirection
  /** 小说排版方向 */
  novelDirection: NovelDirection
  /** 小说字号（px），12~40 整数（REQ-07.3） */
  novelFontSize: number
  /** 小说主题 */
  novelTheme: 'light' | 'sepia' | 'dark'
  /**
   * 左右翻页动画（只对 ltr / rtl 生效；ttb 连续滚动没有「翻页」可动画）。
   * none = 直接切换；slide = 整页滑动（方向随翻页方向）；fade = 淡入淡出。
   */
  pageTurnAnimation: PageTurnAnimation

  // ── M2 新增 ──
  /** 分组折叠记忆：键 `${viewMode}::${groupKey}` → true（只存折叠态） */
  groupCollapse: Record<string, boolean>
  /**
   * 跨本连续阅读范围（REQ-05.8）。
   * `group`（默认）= 读完一本只在本分组内继续；`queue` = 整个队列。
   */
  continuousScope: ContinuousScope

  // ── REQ-17 / REQ-18 / REQ-20 / REQ-21 新增 ──
  /**
   * 书架卡片大小（百分比，50–200，步长 5）。
   *
   * 键名是 **`shelfCardScale`**（PRD REQ-17.2.9 / §7 A6 明文），不是早期的
   * `bookCardScale`：这个滑轮同时改变**书卡与目录卡**的尺寸，叫「书架卡片」才准确；
   * 而且验收直接读 settings.json 的这个键名。
   *
   * 落盘的是**百分比**而不是像素：像素要跟着「宽屏 / 窄屏」两种基准走，
   * 存像素等于把「窄屏时该多大」也写进了设置，换个窗口尺寸就自相矛盾。
   * 区间与步长从 core 导入（`clampShelfScale`），不在这里再写一遍。
   */
  shelfCardScale: number
  /** 封面尺寸模式（REQ-18）：统一大小 / 按第一页大小 */
  coverSizeMode: CoverSizeMode
  /**
   * 目录卡是否使用「组内随机封面」（REQ-20）。
   *
   * 关掉时目录卡只剩文件夹图标 —— 有些用户的目录层级很浅，卡片上的三张小图
   * 反而让目录与书混在一起分不清。
   */
  folderCardCover: boolean
  /**
   * 自动阅读总开关（REQ-21）。
   *
   * 每本覆盖（`autoReadPerBook`）**不落盘**，只在会话内叠加：
   * settings 里没有每本键（ARCH §5.1 的键集合），写了会被白名单静默丢掉。
   */
  autoReadEnabled: boolean
  /** 漫画自动翻页间隔（整数毫秒，1000–60000）。区间来自 core，不在这里重复定义。 */
  autoReadComicIntervalMs: number
  /** 小说自动滚动间隔（整数毫秒，1000–60000） */
  autoReadNovelIntervalMs: number
  /**
   * 目录名正则（用户自定义，空串 = 关闭）。
   *
   * 只影响扫描时从目录名解析出的 status / 作者 / 书名 / 合集名，
   * 不参与阅读器行为；非法正则由 core 的 `parseFolderName` 吞掉，不落盘错误。
   */
  folderNamePattern: string

  // ── 主题（对标 HomuraReader：多主题色 / 纯黑夜间 / 跟随系统 / 漫画暖色） ──
  /** 应用外观：light / dark / black（OLED 纯黑）/ system（跟随系统） */
  appTheme: AppTheme
  /** 主题色预设 id（core 的 ACCENTS） */
  accentColor: AccentId
  /** 漫画暖色滤镜强度 0–100；0 = 不滤镜 */
  comicWarmth: number
  /** 漫画亮度百分比 60–100 */
  comicBrightness: number
}

export function defaultSettings(): AppSettings {
  return {
    cacheDir: null,
    viewMode: 'directory',
    sortKey: 'recent',
    sortDir: 'desc',
    sidebarCollapsed: false,
    // 纯函数兜底：defaultSettings 不能读系统语言（它必须是纯的），
    // 首启的真实取值由 SettingsStore.load() 用注入的 detectLocale() 覆盖。
    locale: LOCALE_FALLBACK,
    directoryLayout: 'grid',
    readerZoom: 1,
    comicDirection: 'ttb',
    novelDirection: 'ltr',
    // 与 renderer/reader/novelTheme.ts 的 DEFAULT_FONT_SIZE / DEFAULT_THEME 保持一致：
    // 用户从 v5 升上来，字号主题观感不变（那两个常量导入不了 —— renderer 模块不能进 main）。
    novelFontSize: 19,
    novelTheme: 'light',
    // 默认滑动：用户上一次反馈「翻页太生硬」，但保留 none 给低配机
    pageTurnAnimation: 'slide',
    // 默认全部展开：老用户升级后看到的就是原来的书架，折叠是新能力不是新默认
    groupCollapse: {},
    // 默认不跨组：目录视图的心智是「我在这个文件夹里」，
    // 读完直接跳去另一个目录会打断沉浸（PRD Q5 已拍板）。
    continuousScope: 'group',
    // 书籍大小：100% = 保持现有观感（老用户升级后书架不变）
    shelfCardScale: SHELF_SCALE_DEFAULT,
    // 封面尺寸：默认统一大小（整架书视觉齐整，与现有行为一致）
    coverSizeMode: 'uniform',
    // 目录卡封面：默认开（REQ-20 的核心观感，「一个目录长什么样」一张小图就说清了）
    folderCardCover: true,
    // 自动阅读：默认关。它会自己翻页，默认开启等于替用户做了决定。
    autoReadEnabled: false,
    autoReadComicIntervalMs: AUTO_READ_DEFAULT_COMIC_MS,
    autoReadNovelIntervalMs: AUTO_READ_DEFAULT_NOVEL_MS,
    // 目录名正则：默认关闭。用户库里目录命名千差万别，硬编码一条只会误伤。
    folderNamePattern: '',
    // 外观默认跟随系统：用户在系统里定了明暗，应用没理由另起一套。
    appTheme: 'system',
    accentColor: DEFAULT_ACCENT_ID,
    // 滤镜默认全关：原图是什么样就是什么样，暖色 / 压暗是用户主动选的。
    comicWarmth: COMIC_WARMTH_DEFAULT,
    comicBrightness: COMIC_BRIGHTNESS_DEFAULT
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback
}

/**
 * 数值夹紧。非有限数（NaN / Infinity / 字符串 / 缺失）退 `fallback`。
 *
 * 为什么越界要夹紧而不是退默认：用户把缩放拖到 2.2，期望的是「到顶 2.0」，
 * 而不是突然跳回 1.0 —— 后者看起来像设置被清空了。
 */
function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

/** 保留 digits 位小数（缩放只存到 1%）。 */
function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/**
 * 布尔清洗：**类型不符退回默认值**（不是 `v === true`）。
 *
 * 为什么不能一律写 `v === true`：那样「字段缺失」也会被当成 `false`，
 * 于是**默认值是 true 的字段**（`folderCardCover`）在首次启动、旧档升级时
 * 就会自己变成 false —— 默认值形同虚设。
 */
function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

/**
 * 书架卡片大小的原始值：新键 `shelfCardScale` 优先，回落旧键 `bookCardScale`。
 *
 * 为什么留旧键：v6 的 settings.json 里这个值叫 `bookCardScale`（改名是后续 PRD 定的）。
 * 只认新键的话，升级上来的用户调过的卡片大小会**静默回到 100%** ——
 * 看起来就像「设置被重置了」，而且没有任何报错可供排查。
 * 旧键**只读不写**：`saveNow()` 只序列化 `this.state`，键集合里没有它。
 */
function readShelfScaleRaw(raw: Record<string, unknown>): unknown {
  const next = raw['shelfCardScale']
  return next === undefined ? raw['bookCardScale'] : next
}

/**
 * 原始 JSON 里是否有**合法**的 locale。
 *
 * 必须看原始值，不能看 sanitize 之后的值：sanitize 会把非法值兜底成 zh-Hans，
 * 那样就分不清「用户真的选了 zh-Hans」和「字段是脏的、该重新按系统检测」。
 */
function readRawLocale(raw: unknown): Locale | null {
  if (!isPlainObject(raw)) return null
  const value = raw['locale']
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
    ? (value as Locale)
    : null
}

/**
 * 清洗「分组折叠记忆」。
 *
 * 三条规则，都是为了不让这个 map 变成脏数据仓库：
 *  1. 只要 `value === true`：`false` 等于"没折叠"，存下来毫无意义，
 *     却会让 map 随用户每次展开而增长（点一次存一条，永远删不掉）；
 *  2. 键必须是字符串、且非空：JSON 里塞 `{"": true}` / 数组 / null 都要丢掉；
 *  3. 超过 `GROUP_COLLAPSE_MAX_KEYS` 时**保留最后 N 条** —— `Object.entries`
 *     的顺序就是插入序，最后进来的才是用户最近关心的组。
 *
 * 刻意**不**用 `oneOf`：`groupCollapse` 不是枚举，是个自由键的 map。
 * 它是纯函数，`tools/verify-v6.ts` 可以直接 import 单测（不需要起 Electron）。
 *
 * @param raw 从 settings.json 读到的原始值（可能是任何东西）
 * @returns 净化后的折叠记忆（永不为 undefined）
 */
export function sanitizeCollapseMap(raw: unknown): Record<string, boolean> {
  if (!isPlainObject(raw)) return {}
  const entries: Array<[string, true]> = []
  for (const [key, value] of Object.entries(raw)) {
    if (value !== true) continue
    const trimmed = key.trim()
    if (trimmed === '') continue
    // 超长键一定是脏数据，顺手挡掉（正常键是 `directory::漫画/单行本` 这种）
    if (trimmed.length > 512) continue
    entries.push([key, true])
  }
  const kept = entries.length > GROUP_COLLAPSE_MAX_KEYS
    ? entries.slice(entries.length - GROUP_COLLAPSE_MAX_KEYS)
    : entries
  const result: Record<string, boolean> = {}
  for (const [key, value] of kept) result[key] = value
  return result
}

/** 只做白名单取值的清洗：未知字段忽略，未知枚举值退回默认，数值夹紧。 */
export function sanitizeSettings(raw: unknown): AppSettings {
  const base = defaultSettings()
  if (!isPlainObject(raw)) return base
  const cacheDir = raw['cacheDir']
  return {
    cacheDir:
      typeof cacheDir === 'string' && cacheDir.trim().length > 0 ? path.resolve(cacheDir) : null,
    viewMode: oneOf(raw['viewMode'], VIEW_MODES, base.viewMode),
    sortKey: oneOf(raw['sortKey'], SORT_KEYS, base.sortKey),
    sortDir: oneOf(raw['sortDir'], SORT_DIRECTIONS, base.sortDir),
    sidebarCollapsed: raw['sidebarCollapsed'] === true,
    // REQ-08.5：非法值回退 zh-Hans（不是 en，也不是 null）
    locale: oneOf(raw['locale'], LOCALES, LOCALE_FALLBACK),
    directoryLayout: oneOf(raw['directoryLayout'], DIRECTORY_LAYOUTS, base.directoryLayout),
    readerZoom: roundTo(
      clampNumber(raw['readerZoom'], READER_ZOOM_MIN, READER_ZOOM_MAX, base.readerZoom),
      2,
    ),
    comicDirection: oneOf(raw['comicDirection'], READER_DIRECTIONS, base.comicDirection),
    novelDirection: oneOf(raw['novelDirection'], NOVEL_DIRECTIONS, base.novelDirection),
    novelFontSize: Math.round(
      clampNumber(raw['novelFontSize'], NOVEL_FONT_MIN, NOVEL_FONT_MAX, base.novelFontSize),
    ),
    novelTheme: oneOf(raw['novelTheme'], NOVEL_THEMES, base.novelTheme),
    pageTurnAnimation: oneOf(raw['pageTurnAnimation'], PAGE_TURN_ANIMATIONS, base.pageTurnAnimation),
    groupCollapse: sanitizeCollapseMap(raw['groupCollapse']),
    continuousScope: oneOf(raw['continuousScope'], CONTINUOUS_SCOPES, base.continuousScope),
    // REQ-17：越界夹紧 + 吸附到步长网格（手改 settings.json 写 137 也归到 135）
    shelfCardScale: clampShelfScale(readShelfScaleRaw(raw)),
    coverSizeMode: oneOf(raw['coverSizeMode'], COVER_SIZE_MODES, base.coverSizeMode),
    folderCardCover: boolOr(raw['folderCardCover'], base.folderCardCover),
    // REQ-21：布尔类型不符退默认；间隔夹紧到 core 的 1.0–60.0s 并取整到毫秒。
    // 夹紧而不是退默认 —— 与 readerZoom / novelFontSize 同一套口径（见 clampNumber）。
    autoReadEnabled: boolOr(raw['autoReadEnabled'], base.autoReadEnabled),
    autoReadComicIntervalMs: normalizeAutoReadInterval(
      clampNumber(
        raw['autoReadComicIntervalMs'],
        AUTO_READ_MIN_INTERVAL_MS,
        AUTO_READ_MAX_INTERVAL_MS,
        base.autoReadComicIntervalMs,
      ),
      base.autoReadComicIntervalMs,
    ),
    autoReadNovelIntervalMs: normalizeAutoReadInterval(
      clampNumber(
        raw['autoReadNovelIntervalMs'],
        AUTO_READ_MIN_INTERVAL_MS,
        AUTO_READ_MAX_INTERVAL_MS,
        base.autoReadNovelIntervalMs,
      ),
      base.autoReadNovelIntervalMs,
    ),
    folderNamePattern:
      typeof raw['folderNamePattern'] === 'string'
        ? raw['folderNamePattern'].trim().slice(0, FOLDER_NAME_PATTERN_MAX_LENGTH)
        : '',
    appTheme: oneOf(raw['appTheme'], APP_THEMES, base.appTheme),
    accentColor: isAccentId(raw['accentColor']) ? raw['accentColor'] : base.accentColor,
    comicWarmth: clampNumber(raw['comicWarmth'], COMIC_WARMTH_MIN, COMIC_WARMTH_MAX, base.comicWarmth),
    comicBrightness: clampNumber(
      raw['comicBrightness'],
      COMIC_BRIGHTNESS_MIN,
      COMIC_BRIGHTNESS_MAX,
      base.comicBrightness
    )
  }
}

export interface SettingsStoreOptions {
  /**
   * 检测系统语言（REQ-08.6 首启检测）。
   *
   * 注入而不是直接 `app.getLocale()`：本模块会被 tools/verify-*.ts 在**纯 node**
   * 下 import，顶层 import electron 会让整条验证链直接炸。
   */
  detectLocale?: () => Locale
}

export class SettingsStore {
  private readonly filePath: string
  private readonly tempPath: string
  /** 系统语言检测器；未注入时退回 LOCALE_FALLBACK（纯 node 环境的正常情况） */
  private readonly detectLocale: (() => Locale) | null
  /** 生产唯一数据源（与书库共用 lumenprism.db） */
  private readonly db: AppSqlite
  private readonly mirrorDebugJson: boolean
  private state: AppSettings = defaultSettings()
  private saveTimer: NodeJS.Timeout | null = null

  constructor(dataDir: string, options?: SettingsStoreOptions) {
    this.filePath = path.join(path.resolve(dataDir), SETTINGS_FILE)
    this.tempPath = `${this.filePath}.tmp`
    this.detectLocale = options?.detectLocale ?? null
    this.db = new AppSqlite(dataDir)
    this.mirrorDebugJson = shouldMirrorDebugJson(dataDir)
    this.load()
    /*
     * 主进程也要说用户的语言：系统对话框（选目录 / 选文件）的标题、
     * IPC 抛给渲染层的错误 message 都由主进程生成。
     * 放在 load() 之后：这时 locale 已经按 REQ-08.6 检测并落盘。
     */
    applyLocale(this.state.locale)
  }

  private load(): void {
    let rawHasLocale = false
    const database = this.db.readSettings()
    if (database !== null) {
      // SQLite 已经是唯一生产数据源
      rawHasLocale = readRawLocale(database) !== null
      this.state = sanitizeSettings(database)
      if (rawHasLocale) {
        if (!this.mirrorDebugJson) this.deleteLegacyJson()
        return
      }
    } else {
      let migrated = false
      try {
        const text = fs.readFileSync(this.filePath, 'utf8')
        const parsed: unknown = JSON.parse(text)
        rawHasLocale = readRawLocale(parsed) !== null
        this.state = sanitizeSettings(parsed)
        migrated = true
      } catch {
        // 文件不存在是正常情况（首次启动）；坏档也退回默认值，不打扰用户
        this.state = defaultSettings()
      }
      if (rawHasLocale) {
        if (migrated) {
          this.saveNow()
          if (!this.mirrorDebugJson) this.deleteLegacyJson()
        }
        return
      }
    }

    // 走到这里只有两种情况，对用户都是「首次」：
    //  1. 文件不存在 / 坏档（v5 之前没这个字段）；
    //  2. 字段存在但不是合法语言标签。
    // REQ-08.6：按系统语言检测并**立即落盘**。
    this.state = { ...this.state, locale: this.detectLocaleOrDefault() }
    this.saveNow()
    if (!this.mirrorDebugJson) this.deleteLegacyJson()
  }

  /** 生产迁移后不再保留 settings.json；测试沙箱仍由 saveNow 回写。 */
  private deleteLegacyJson(): void {
    try {
      fs.rmSync(this.filePath, { force: true })
      fs.rmSync(this.tempPath, { force: true })
    } catch {
      // 被占用就下次启动再清
    }
  }

  /** 检测系统语言；检测器缺失、抛错、返回非法值时一律退回 zh-Hans。 */
  private detectLocaleOrDefault(): Locale {
    if (this.detectLocale === null) return LOCALE_FALLBACK
    try {
      const detected = this.detectLocale()
      return (LOCALES as readonly string[]).includes(detected) ? detected : LOCALE_FALLBACK
    } catch {
      return LOCALE_FALLBACK
    }
  }

  get(): AppSettings {
    return { ...this.state }
  }

  /** 局部更新；写盘防抖 150ms，退出前 flush 强制落盘。 */
  patch(patch: Partial<AppSettings>): AppSettings {
    this.state = sanitizeSettings({ ...this.state, ...patch })
    // 语言是**同步**生效的：主进程下一句错误 message 就该是新语言，
    // 不能等 150ms 防抖落盘之后（那时用户可能已经看到旧语言的 toast 了）。
    applyLocale(this.state.locale)
    if (this.saveTimer !== null) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.saveNow()
    }, 150)
    this.saveTimer.unref?.()
    return this.get()
  }

  private saveNow(): void {
    try {
      this.db.writeSettings({ version: SETTINGS_VERSION, ...this.state })
    } catch (error) {
      console.error('[settings] 写入 SQLite 设置失败：', error)
      return
    }
    if (this.mirrorDebugJson) this.writeDebugJson()
  }

  /** 仅测试沙箱：保留 settings.json 供老 QA 断言读取。 */
  private writeDebugJson(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const payload = JSON.stringify(
        { version: SETTINGS_VERSION, ...this.state },
        null,
        2,
      )
      fs.writeFileSync(this.tempPath, payload, 'utf8')
      fs.renameSync(this.tempPath, this.filePath)
    } catch (error) {
      console.error('[settings] 写入调试 JSON 失败：', error)
    }
  }

  flush(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    this.saveNow()
  }

  /** 关闭 SQLite 连接（退出或测试清理临时目录前调用） */
  close(): void {
    this.flush()
    this.db.close()
  }
}
