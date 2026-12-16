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
  NOVEL_FONT_MAX,
  NOVEL_FONT_MIN,
  PAGE_TURN_ANIMATIONS,
  READER_ZOOM_MAX,
  READER_ZOOM_MIN,
  SHELF_SCALE_DEFAULT,
  SYNCABLE_SETTING_KEYS,
  DEFAULT_READER_TEXT_RULES,
  clampShelfScale,
  isAccentId,
  normalizeAutoReadInterval,
  sanitizeReaderTextRules
} from '@reader/core'
import type {
  AppTheme,
  ContinuousScope,
  CoverSizeMode,
  ExplodedGroupBy,
  NovelDirection,
  PageTurnAnimation,
  ReaderDirection,
  ReaderTextRules,
  ShelfFormat,
  ShelfSceneQuality,
  ShelfSortKey,
  SortDirection,
  SyncSetting
} from '@reader/core'
import { LOCALES } from '../../shared/i18n/types'
import type { Locale } from '../../shared/i18n/types'
import { applyLocale } from '../../shared/i18n/runtime'
import {
  THEME_MIGRATION_VERSION,
  THEME_ACCENT_ID,
  migrateThemePluginRef,
  type AccentColorId
} from '../../shared/themePacks'
import { AppSqlite, shouldMirrorDebugJson } from './sqliteStore'

const SETTINGS_FILE = 'settings.json'
const SETTINGS_VERSION = 2

/** 显示格式白名单（六档，v2.3）。 */
const SHELF_FORMATS: ShelfFormat[] = ['flat', 'folder', 'list', 'spine', 'coverflow', 'exploded']
/** 书库每页数量只允许三档：平铺/列表/书脊按本，目录按分组。 */
const SHELF_PAGE_SIZES = [20, 50, 100] as const
type ShelfPageSize = (typeof SHELF_PAGE_SIZES)[number]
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
/**
 * v2.3：旧的「分组方式 × 呈现方式」两维合并成一维六档。
 *
 * - grid + flat → flat
 * - grid + directory（或旧默认）→ folder
 * - list / spine 保留
 * - coverflow 在 P3 前只是入口，旧值按 D1 迁到 spine
 */
function migrateShelfFormat(raw: Record<string, unknown>): ShelfFormat {
  const explicit = raw['shelfFormat']
  if (typeof explicit === 'string' && (SHELF_FORMATS as string[]).includes(explicit)) {
    return explicit as ShelfFormat
  }
  const layout = raw['directoryLayout']
  if (layout === 'list') return 'list'
  if (layout === 'spine' || layout === 'coverflow') return 'spine'
  const view = raw['viewMode']
  if (view === 'directory') return 'folder'
  if (view === 'flat') return 'flat'
  // 旧默认是 directory + grid：升级后保持按目录分组的网格。
  return 'folder'
}
const READER_DIRECTIONS: ReaderDirection[] = ['ltr', 'rtl', 'ttb']
const NOVEL_DIRECTIONS: NovelDirection[] = ['ltr', 'vertical', 'rtl', 'vrtl']
const CONTINUOUS_SCOPES: ContinuousScope[] = ['group', 'queue']
const NOVEL_THEMES: Array<'light' | 'sepia' | 'dark'> = ['light', 'sepia', 'dark']
/** 封面尺寸模式白名单（REQ-18）：统一大小 / 按第一页大小 */
const COVER_SIZE_MODES: CoverSizeMode[] = ['uniform', 'firstPage']
/** 3D 书库画质白名单（P3 规格 7.4）。 */
const SHELF_SCENE_QUALITIES: ShelfSceneQuality[] = ['low', 'medium', 'high']
/** 爆炸书库聚合维度白名单（P3 规格 7.4）。 */
const EXPLODED_GROUP_BY: ExplodedGroupBy[] = [
  'auto',
  'directory',
  'tag',
  'collection',
  'author',
  'series'
]
const TTS_ENGINES: Array<'system' | 'edge' | 'openai'> = ['system', 'edge', 'openai']
const OPDS_BINDS: Array<'127.0.0.1' | '0.0.0.0'> = ['127.0.0.1', '0.0.0.0']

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
  /**
   * 书架显示格式（六档）。
   * 旧版 `viewMode` + `directoryLayout` 两维在加载时合并到这里。
   */
  shelfFormat: ShelfFormat
  /** 书库每页数量：平铺/列表/书脊按本，目录按分组；只允许 20 / 50 / 100 */
  shelfPageSize: ShelfPageSize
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
  /** 分组折叠记忆：键 `${shelfFormat}::${groupKey}` → true（只存折叠态） */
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
   * 3D 书库画质（P3）。
   *
   * 只决定纹理尺寸与每帧纹理加载数：low 512 / 2，medium 1024 / 4，high 2048 / 8。
   * 默认 medium —— 3060 级别能跑满，核显降 low 也不至于糊。
   */
  shelfSceneQuality: ShelfSceneQuality
  /**
   * 爆炸书库聚合维度（P3）。
   *
   * `auto` 不写死：有标签按标签、有合集按合集，否则按目录 ——
   * 用户当前在看什么，炸开后就该按什么分堆。
   */
  explodedGroupBy: ExplodedGroupBy
  /**
   * 目录卡是否使用「组内随机封面」（REQ-20）。
   *
   * 关掉时目录卡只剩文件夹图标 —— 有些用户的目录层级很浅，卡片上的三张小图
   * 反而让目录与书混在一起分不清。
   */
  folderCardCover: boolean
  /** 应用内「减弱动效」；最终是否减弱还要与系统 prefers-reduced-motion 取或 */
  reduceMotion: boolean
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
  /** TXT 目录规则 + 替换净化（B4）；结构由 core 的 sanitizeReaderTextRules 统一清洗 */
  readerTextRules: ReaderTextRules

  // ── 主题（对标 HomuraReader：多主题色 / 纯黑夜间 / 跟随系统 / 漫画暖色） ──
  /** 应用外观：light / dark / black（OLED 纯黑）/ system（跟随系统） */
  appTheme: AppTheme
  /** 主题色：'theme' = 跟随当前主题默认；其余为 core 的 ACCENTS 预设 id */
  accentColor: AccentColorId
  /**
   * 主题引用：空串 = 内置孟菲斯；`builtin:<themeId>` = 宿主内置 8 套；
   * 第三方插件仍是 `pluginId::themeId`。
   *
   * 存字符串而不是对象：插件被禁用 / 卸载后这里只会"指不到"，渲染层回落内置主题。
   */
  themePlugin: string
  /** 主题引用一次性迁移版本（当前 THEME_MIGRATION_VERSION）；0/缺失 = 未迁移。 */
  themeMigrationVersion: number
  /** 迁移前的旧主题引用只读备份，供回滚；未发生迁移时为空串。 */
  themePluginLegacy: string
  /** 漫画暖色滤镜强度 0–100；0 = 不滤镜 */
  comicWarmth: number
  /** 漫画亮度百分比 60–100 */
  comicBrightness: number

  // ── 跨设备同步（WebDAV，v7）────────────────────────────────────────────
  /** 自动同步总开关；关掉后仍可手动「立即同步」 */
  syncEnabled: boolean
  /** WebDAV 根地址（如 https://dav.example.com/remote.php/dav/files/me） */
  syncUrl: string
  /** 同步目录（相对根地址；默认 Lumenprism） */
  syncDir: string
  /** WebDAV 用户名；密码在 credentialStore，不进设置表 */
  syncUser: string
  /** 本机设备名（同步记录里显示「谁改的」）；空 = 用系统主机名 */
  syncDeviceName: string
  /** 自动同步间隔（分钟）；0 = 只手动 */
  syncIntervalMinutes: number
  /** 启动后自动同步一次 */
  syncOnStart: boolean

  // ── B6：可选 AI 与本地词典 ──
  /** AI 总开关；默认关。关闭时阅读器不显示 AI 入口 */
  aiEnabled: boolean
  /** B13：接口协议；OpenAI 兼容 / 本地 Ollama / Anthropic */
  aiProvider: 'openai' | 'ollama' | 'anthropic'
  /** OpenAI 兼容接口根地址；key 不在这里 */
  aiBaseUrl: string
  /** 模型名 */
  aiModel: string
  /** B13：批量翻译原文字符预算；0 = 不限制 */
  translationBudgetChars: number
  comicOcrEnabled: boolean
  comicOcrLanguage: 'zh-Hans' | 'zh-Hant' | 'en' | 'ja'
  /** 本地词典根目录；空串 = 未配置 */
  dictionaryDir: string

  // ── B7：应用锁 ──
  /**
   * 是否启用启动 PIN 锁。PIN 哈希只在 CredentialStore（系统安全存储），
   * 这里只存一个「用户想开启」的意图位；凭据丢失时按未锁定降级并要求重设。
   */
  appLockEnabled: boolean

  // ── B12：听书与互操作 ──
  ttsEngine: 'system' | 'edge' | 'openai'
  ttsEdgeVoice: string
  ttsOpenAiBaseUrl: string
  ttsOpenAiModel: string
  ttsOpenAiVoice: string
  opdsServerEnabled: boolean
  opdsPort: number
  opdsBind: '127.0.0.1' | '0.0.0.0'
  opdsRequireAuth: boolean
  opdsUser: string
  notesObsidianDir: string
  notesNotionEnabled: boolean
  notesNotionParentId: string

  // ── 局域网 Web 访问 ──
  /** 局域网 Web 访问总开关；默认关 */
  webServerEnabled: boolean
  /** 监听端口（1024–65535） */
  webPort: number
  /** 监听地址：127.0.0.1 仅本机；0.0.0.0 局域网（必须有令牌） */
  webBind: '127.0.0.1' | '0.0.0.0'
  /** 局域网访问权限：full（默认）/ readonly；仅影响浏览器 Web 客户端 */
  webAccessMode: 'full' | 'readonly'
}

export function defaultSettings(): AppSettings {
  return {
    cacheDir: null,
    shelfFormat: 'folder',
    shelfPageSize: 100,
    sortKey: 'recent',
    sortDir: 'desc',
    sidebarCollapsed: false,
    // 纯函数兜底：defaultSettings 不能读系统语言（它必须是纯的），
    // 首启的真实取值由 SettingsStore.load() 用注入的 detectLocale() 覆盖。
    locale: LOCALE_FALLBACK,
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
    // P3：默认中画质；爆炸书库默认跟随当前筛选，不替用户选维度。
    shelfSceneQuality: 'medium',
    explodedGroupBy: 'auto',
    // 目录卡封面：默认开（REQ-20 的核心观感，「一个目录长什么样」一张小图就说清了）
    folderCardCover: true,
    reduceMotion: false,
    // 自动阅读：默认关。它会自己翻页，默认开启等于替用户做了决定。
    autoReadEnabled: false,
    autoReadComicIntervalMs: AUTO_READ_DEFAULT_COMIC_MS,
    autoReadNovelIntervalMs: AUTO_READ_DEFAULT_NOVEL_MS,
    // 目录名正则：默认关闭。用户库里目录命名千差万别，硬编码一条只会误伤。
    folderNamePattern: '',
    readerTextRules: { ...DEFAULT_READER_TEXT_RULES, replaceRules: [] },
    // 外观默认跟随系统：用户在系统里定了明暗，应用没理由另起一套。
    appTheme: 'system',
    // 默认跟随主题默认强调色；孟菲斯下等价于 blue（渲染层按 blue 推导，逐值不变）。
    accentColor: THEME_ACCENT_ID,
    // 默认不用插件主题：开箱即用不该依赖任何插件是否安装。
    themePlugin: '',
    themeMigrationVersion: THEME_MIGRATION_VERSION,
    themePluginLegacy: '',
    // 滤镜默认全关：原图是什么样就是什么样，暖色 / 压暗是用户主动选的。
    comicWarmth: COMIC_WARMTH_DEFAULT,
    comicBrightness: COMIC_BRIGHTNESS_DEFAULT,
    // 同步默认关：没配地址之前打开只会每 30 分钟报一次「未配置」。
    syncEnabled: false,
    syncUrl: '',
    syncDir: 'Lumenprism',
    syncUser: '',
    syncDeviceName: '',
    syncIntervalMinutes: 30,
    syncOnStart: true,
    // AI 是可选能力：默认关闭、不内置地址之外的服务、不内置 key。
    aiEnabled: false,
    aiProvider: 'openai',
    aiBaseUrl: '',
    aiModel: '',
    translationBudgetChars: 200_000,
    comicOcrEnabled: false,
    comicOcrLanguage: 'zh-Hans',
    dictionaryDir: '',
    appLockEnabled: false,
    // B12：默认系统语音、OPDS / Notion 全关；地址留空，不替用户选服务。
    ttsEngine: 'system',
    ttsEdgeVoice: 'zh-CN-XiaoxiaoNeural',
    ttsOpenAiBaseUrl: '',
    ttsOpenAiModel: 'tts-1',
    ttsOpenAiVoice: 'alloy',
    opdsServerEnabled: false,
    opdsPort: 8787,
    opdsBind: '127.0.0.1',
    opdsRequireAuth: false,
    opdsUser: 'lumenprism',
    notesObsidianDir: '',
    notesNotionEnabled: false,
    notesNotionParentId: '',
    // 局域网 Web 访问默认全关；端口避开 OPDS 的 8787，令牌只在 credentialStore。
    webServerEnabled: false,
    webPort: 8790,
    webBind: '127.0.0.1',
    // 默认全部权限；只读是用户在局域网设置里显式选择的降级模式。
    webAccessMode: 'full'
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
 * 清洗主题引用：
 *  - `builtin:<themeId>`：宿主内置主题（长度 / 非空校验）；
 *  - `pluginId::themeId`：第三方插件引用（不校验插件是否存在 —— 设置加载发生在
 *    插件系统之前，「指不到」由渲染层回落处理）；
 *  - 其它一律退空串（= 内置孟菲斯）。
 *
 * 旧的 4 个 `theme-*::themeId` 引用不在这一层改写：先过格式校验，再由
 * `migrateThemePluginRef` 做一次性迁移（保留 legacy 备份）。
 */
function sanitizeThemePluginRef(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > 160) return ''
  if (trimmed.startsWith('builtin:')) {
    return trimmed.length > 'builtin:'.length ? trimmed : ''
  }
  const index = trimmed.indexOf('::')
  if (index <= 0 || index >= trimmed.length - 2) return ''
  return trimmed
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
  const themeMigration = migrateThemePluginRef(
    sanitizeThemePluginRef(raw['themePlugin']),
    raw['themePluginLegacy']
  )
  return {
    cacheDir:
      typeof cacheDir === 'string' && cacheDir.trim().length > 0 ? path.resolve(cacheDir) : null,
    shelfFormat: migrateShelfFormat(raw),
    shelfPageSize: (SHELF_PAGE_SIZES as readonly unknown[]).includes(raw['shelfPageSize'])
      ? (raw['shelfPageSize'] as ShelfPageSize)
      : base.shelfPageSize,
    sortKey: oneOf(raw['sortKey'], SORT_KEYS, base.sortKey),
    sortDir: oneOf(raw['sortDir'], SORT_DIRECTIONS, base.sortDir),
    sidebarCollapsed: raw['sidebarCollapsed'] === true,
    // REQ-08.5：非法值回退 zh-Hans（不是 en，也不是 null）
    locale: oneOf(raw['locale'], LOCALES, LOCALE_FALLBACK),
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
    // P3：未知画质 / 维度退回默认，不猜最接近的档位（猜错会让老旧 settings 静默变画质）。
    shelfSceneQuality: oneOf(raw['shelfSceneQuality'], SHELF_SCENE_QUALITIES, base.shelfSceneQuality),
    explodedGroupBy: oneOf(raw['explodedGroupBy'], EXPLODED_GROUP_BY, base.explodedGroupBy),
    folderCardCover: boolOr(raw['folderCardCover'], base.folderCardCover),
    reduceMotion: boolOr(raw['reduceMotion'], base.reduceMotion),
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
    readerTextRules: sanitizeReaderTextRules(raw['readerTextRules']),
    appTheme: oneOf(raw['appTheme'], APP_THEMES, base.appTheme),
    // 'theme' = 跟随主题默认；其余只接受 core 的 10 个预设，脏值退默认。
    accentColor:
      raw['accentColor'] === THEME_ACCENT_ID || isAccentId(raw['accentColor'])
        ? (raw['accentColor'] as AccentColorId)
        : base.accentColor,
    themePlugin: themeMigration.value,
    themeMigrationVersion: THEME_MIGRATION_VERSION,
    themePluginLegacy: themeMigration.legacy,
    comicWarmth: clampNumber(raw['comicWarmth'], COMIC_WARMTH_MIN, COMIC_WARMTH_MAX, base.comicWarmth),
    comicBrightness: clampNumber(
      raw['comicBrightness'],
      COMIC_BRIGHTNESS_MIN,
      COMIC_BRIGHTNESS_MAX,
      base.comicBrightness
    ),
    syncEnabled: boolOr(raw['syncEnabled'], base.syncEnabled),
    syncUrl:
      typeof raw['syncUrl'] === 'string' ? raw['syncUrl'].trim().slice(0, 1000) : base.syncUrl,
    syncDir: normalizeSyncDir(raw['syncDir'], base.syncDir),
    syncUser:
      typeof raw['syncUser'] === 'string' ? raw['syncUser'].trim().slice(0, 200) : base.syncUser,
    syncDeviceName:
      typeof raw['syncDeviceName'] === 'string'
        ? raw['syncDeviceName'].trim().slice(0, 60)
        : base.syncDeviceName,
    syncIntervalMinutes: Math.round(
      clampNumber(raw['syncIntervalMinutes'], 0, 1440, base.syncIntervalMinutes)
    ),
    syncOnStart: boolOr(raw['syncOnStart'], base.syncOnStart),
    aiEnabled: boolOr(raw['aiEnabled'], base.aiEnabled),
    aiProvider:
      raw['aiProvider'] === 'ollama' || raw['aiProvider'] === 'anthropic'
        ? raw['aiProvider']
        : raw['aiProvider'] === 'openai'
          ? 'openai'
          : base.aiProvider,
    aiBaseUrl:
      typeof raw['aiBaseUrl'] === 'string' ? raw['aiBaseUrl'].trim().slice(0, 1000) : base.aiBaseUrl,
    aiModel:
      typeof raw['aiModel'] === 'string' ? raw['aiModel'].trim().slice(0, 200) : base.aiModel,
    translationBudgetChars:
      typeof raw['translationBudgetChars'] === 'number' &&
      Number.isFinite(raw['translationBudgetChars'])
        ? Math.min(5_000_000, Math.max(0, Math.round(raw['translationBudgetChars'])))
        : base.translationBudgetChars,
    comicOcrEnabled: raw['comicOcrEnabled'] === true,
    comicOcrLanguage:
      raw['comicOcrLanguage'] === 'zh-Hant' ||
      raw['comicOcrLanguage'] === 'en' ||
      raw['comicOcrLanguage'] === 'ja'
        ? raw['comicOcrLanguage']
        : 'zh-Hans',
    dictionaryDir:
      typeof raw['dictionaryDir'] === 'string'
        ? raw['dictionaryDir'].trim().slice(0, 2000)
        : base.dictionaryDir,
    appLockEnabled: boolOr(raw['appLockEnabled'], base.appLockEnabled),
    ttsEngine: oneOf(raw['ttsEngine'], TTS_ENGINES, base.ttsEngine),
    ttsEdgeVoice:
      typeof raw['ttsEdgeVoice'] === 'string'
        ? raw['ttsEdgeVoice'].trim().slice(0, 120)
        : base.ttsEdgeVoice,
    ttsOpenAiBaseUrl:
      typeof raw['ttsOpenAiBaseUrl'] === 'string'
        ? raw['ttsOpenAiBaseUrl'].trim().slice(0, 1000)
        : base.ttsOpenAiBaseUrl,
    ttsOpenAiModel:
      typeof raw['ttsOpenAiModel'] === 'string'
        ? raw['ttsOpenAiModel'].trim().slice(0, 200)
        : base.ttsOpenAiModel,
    ttsOpenAiVoice:
      typeof raw['ttsOpenAiVoice'] === 'string'
        ? raw['ttsOpenAiVoice'].trim().slice(0, 120)
        : base.ttsOpenAiVoice,
    opdsServerEnabled: boolOr(raw['opdsServerEnabled'], base.opdsServerEnabled),
    opdsPort: Math.round(clampNumber(raw['opdsPort'], 1024, 65535, base.opdsPort)),
    opdsBind: oneOf(raw['opdsBind'], OPDS_BINDS, base.opdsBind),
    opdsRequireAuth: boolOr(raw['opdsRequireAuth'], base.opdsRequireAuth),
    opdsUser:
      typeof raw['opdsUser'] === 'string'
        ? raw['opdsUser'].trim().slice(0, 120)
        : base.opdsUser,
    notesObsidianDir:
      typeof raw['notesObsidianDir'] === 'string'
        ? raw['notesObsidianDir'].trim().slice(0, 2000)
        : base.notesObsidianDir,
    notesNotionEnabled: boolOr(raw['notesNotionEnabled'], base.notesNotionEnabled),
    notesNotionParentId:
      typeof raw['notesNotionParentId'] === 'string'
        ? raw['notesNotionParentId'].trim().slice(0, 200)
        : base.notesNotionParentId,
    webServerEnabled: boolOr(raw['webServerEnabled'], base.webServerEnabled),
    webPort: Math.round(clampNumber(raw['webPort'], 1024, 65535, base.webPort)),
    webBind: oneOf(raw['webBind'], OPDS_BINDS, base.webBind),
    webAccessMode: oneOf(raw['webAccessMode'], ['full', 'readonly'], base.webAccessMode)
  }
}

/**
 * 同步目录清洗：只允许相对路径，禁止 `..` 与盘符 —— 它会拼进 WebDAV URL，
 * 一个 `../` 就能把上传写到用户没指定的目录。
 */
function normalizeSyncDir(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const parts = value
    .replace(/\\/g, '/')
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part !== '.' && part !== '..' && !part.includes(':'))
  const joined = parts.join('/').slice(0, 200)
  return joined.length > 0 ? joined : fallback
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
        // 主题旧引用迁移 / 版本戳 / legacy 备份需要一次性写回；其余情况不额外写库。
        if (this.themeMigrationNeedsWrite(database)) this.saveNow()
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

  /**
   * 主题一次性迁移是否需要立即落盘：
   * 版本字段缺失 / 低于当前版本，或清洗后的 themePlugin 与原始值不同。
   * 幂等：迁移完成后（version 已写、引用已是 builtin/空串/第三方）不再写。
   */
  private themeMigrationNeedsWrite(raw: Record<string, unknown>): boolean {
    const rawVersion =
      typeof raw['themeMigrationVersion'] === 'number' ? raw['themeMigrationVersion'] : 0
    if (rawVersion < THEME_MIGRATION_VERSION) return true
    const rawRef = typeof raw['themePlugin'] === 'string' ? raw['themePlugin'] : ''
    return this.state.themePlugin !== rawRef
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

  /** 可同步偏好的导出（只含白名单键，带各自最后修改时间）。 */
  syncSettingEntries(): SyncSetting[] {
    const allowed = new Set(SYNCABLE_SETTING_KEYS)
    return this.db
      .readSettingsWithMeta()
      .filter((row) => allowed.has(row.key))
      .map((row) => ({ key: row.key, value: row.value, updatedAt: row.updatedAt }))
  }

  /**
   * 应用远端偏好：只接收白名单键，且比本机旧的忽略。
   *
   * 关键：写回时**保留远端的 updatedAt**，不能走 `patch()`。
   * 走 patch 会把「对方 2 小时前的修改」标成本机现在，下一轮同步又比对方新，
   * 两台设备会永远互相覆盖同一个值（值不变，但时间戳一直涨，每次都触发上传）。
   */
  applySyncSettingEntries(entries: readonly SyncSetting[]): number {
    const allowed = new Set(SYNCABLE_SETTING_KEYS)
    const local = new Map(this.db.readSettingsWithMeta().map((row) => [row.key, row]))
    const accepted: SyncSetting[] = []
    for (const entry of entries) {
      if (!allowed.has(entry.key)) continue
      const current = local.get(entry.key)
      if (current !== undefined && current.updatedAt >= entry.updatedAt) continue
      accepted.push(entry)
    }
    if (accepted.length === 0) return 0

    const merged: Record<string, unknown> = { ...this.state }
    for (const entry of accepted) merged[entry.key] = entry.value
    this.state = sanitizeSettings(merged as unknown as AppSettings)
    applyLocale(this.state.locale)

    this.db.writeSettingEntries(
      accepted.map((entry) => ({
        key: entry.key,
        value: (this.state as unknown as Record<string, unknown>)[entry.key],
        updatedAt: entry.updatedAt
      }))
    )
    if (this.mirrorDebugJson) this.writeDebugJson()
    return accepted.length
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

