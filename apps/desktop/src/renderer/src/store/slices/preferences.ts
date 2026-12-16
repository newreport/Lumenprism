/**
 * Slice：阅读 / 界面偏好（与 settings.json 逐字段对应）。
 *
 * 这里的每个字段都有一条「五处同步」契约：
 *   AppSettingsPayload → ipc 白名单 → settingsStore 清洗 → 本 slice 的初值与 `settingsIntoStore` → 设置页控件。
 * 漏一处的表现是「改了不生效」，没有报错。
 *
 * 两个纯函数 `settingsIntoStore` / `pickSettingsIntoStore` 把「设置对象 → store 字段」的映射
 * 收敛到一处，`verify-settings` 直接断言它覆盖了 `AppSettingsPayload` 的每个键。
 */

import type { StateCreator } from 'zustand'
import type {
  AiProvider,
  AppSettingsPayload,
  ShelfPageSize
} from '../../../../shared/ipc'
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
  SortDirection
} from '@reader/core'
import {
  AUTO_READ_DEFAULT_COMIC_MS,
  AUTO_READ_DEFAULT_NOVEL_MS,
  COMIC_BRIGHTNESS_DEFAULT,
  COMIC_WARMTH_DEFAULT,
  DEFAULT_READER_TEXT_RULES,
  SHELF_SCALE_DEFAULT,
  clampShelfScale,
  normalizeAutoReadInterval
} from '@reader/core'
import { THEME_ACCENT_ID, type AccentColorId } from '../../../../shared/themePacks'
import type { Locale } from '../../../../shared/i18n/types'
import { applyLocale } from '../../../../shared/i18n'
import type { AppState } from '../appStore'

export interface PreferencesSlice {
  /** 书架显示格式（平铺 / 目录 / 列表 / 书脊 / 封面流 / 爆炸） */
  shelfFormat: ShelfFormat
  /** 书库每页数量：平铺/列表/书脊按本，目录按分组（20/50/100，落盘） */
  shelfPageSize: ShelfPageSize
  /** 排序口径 */
  sortKey: ShelfSortKey
  /** 排序方向 */
  sortDir: SortDirection
  /** 侧边栏是否折叠 */
  sidebarCollapsed: boolean
  /** 界面语言。首启由主进程按系统语言检测后落盘（REQ-08.6） */
  locale: Locale
  /** 漫画缩放倍率 0.6~2.0（与 core 的 READER_ZOOM_MIN/MAX 一致） */
  readerZoom: number
  /** 漫画阅读方向 */
  comicDirection: ReaderDirection
  /** 小说排版方向 */
  novelDirection: NovelDirection
  /** 小说字号（px）12~40（与 core 的 NOVEL_FONT_MIN/MAX 一致） */
  novelFontSize: number
  /** 小说主题 */
  novelTheme: 'light' | 'sepia' | 'dark'
  /** 左右翻页动画；上下滚动不使用 */
  pageTurnAnimation: PageTurnAnimation
  /** 改翻页动画（立即落盘） */
  setPageTurnAnimation(mode: PageTurnAnimation): void
  /** 分组折叠记忆：键 `${viewMode}::${groupKey}` → true（只记折叠态） */
  groupCollapse: Record<string, boolean>
  /** 跨本连续阅读范围：group（仅同分组，默认）/ queue（整个队列） */
  continuousScope: ContinuousScope
  /**
   * 书架卡片大小（百分比，50–200，步长 5，默认 100）。
   * 字段名与落盘键都是 `shelfCardScale`（PRD REQ-17.2.9）——
   * 它与 settings.json、`AppSettingsPayload` 一字不差，改名时五处必须一起改。
   */
  shelfCardScale: number
  /** 封面尺寸模式：uniform（统一大小，默认）/ firstPage（按第一页大小） */
  coverSizeMode: CoverSizeMode
  /** 3D 书库画质（P3）：只影响纹理尺寸与每帧加载数 */
  shelfSceneQuality: ShelfSceneQuality
  /** 爆炸书库聚合维度（P3）：auto 跟随当前筛选 */
  explodedGroupBy: ExplodedGroupBy
  /** 目录卡是否使用组内随机封面（REQ-20） */
  folderCardCover: boolean
  /** 应用内「减弱动效」 */
  reduceMotion: boolean
  /** 自动阅读总开关（REQ-21）；每本覆盖只在会话内叠加（见 reader/autoRead.tsx） */
  autoReadEnabled: boolean
  /** 漫画自动翻页间隔（整数毫秒，1000–60000） */
  autoReadComicIntervalMs: number
  /** 小说自动滚动间隔（整数毫秒，1000–60000） */
  autoReadNovelIntervalMs: number
  /** 目录名正则（空串 = 关闭）；扫描时解析状态 / 作者 / 书名 / 合集名 */
  folderNamePattern: string
  /** 阅读文本规则：TXT 目录正则 + 替换净化（B4） */
  readerTextRules: ReaderTextRules
  /** 应用外观：浅色 / 深色 / 纯黑 / 跟随系统 */
  appTheme: AppTheme
  /** 主题色：'theme' = 跟随当前主题默认；其余为 core 的 10 套预设 */
  accentColor: AccentColorId
  /** 主题插件引用 `pluginId::themeId`；空串 = 内置主题 */
  themePlugin: string
  /** 漫画暖色滤镜 0–100 */
  comicWarmth: number
  /** 漫画亮度 60–100 */
  comicBrightness: number

  // ── 跨设备同步（v7）：与 AppSettingsPayload 逐字段一致 ──
  /** 自动同步开关 */
  syncEnabled: boolean
  /** WebDAV 根地址 */
  syncUrl: string
  /** 同步目录 */
  syncDir: string
  /** WebDAV 用户名（密码不在这里） */
  syncUser: string
  /** 本机设备名 */
  syncDeviceName: string
  /** 自动同步间隔（分钟，0 = 只手动） */
  syncIntervalMinutes: number
  /** 启动后同步一次 */
  syncOnStart: boolean
  /** B6：AI 总开关 */
  aiEnabled: boolean
  /** B13：AI 接口协议 */
  aiProvider: AiProvider
  /** B6：OpenAI 兼容接口根地址 */
  aiBaseUrl: string
  /** B6：模型名 */
  aiModel: string
  /** B13：批量翻译原文字符预算；0 = 不限制 */
  translationBudgetChars: number
  /** B13-T86：漫画 OCR 开关与语言 */
  comicOcrEnabled: boolean
  comicOcrLanguage: 'zh-Hans' | 'zh-Hant' | 'en' | 'ja'
  /** B6：本地词典目录 */
  dictionaryDir: string
  /** B7：应用锁开关（PIN 哈希只在主进程凭据存储） */
  appLockEnabled: boolean

  // ── B12：听书与互操作（与 AppSettingsPayload 逐字段一致） ──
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

  // ── 局域网 Web 访问（与 AppSettingsPayload 逐字段一致） ──
  /** 局域网访问总开关；默认关 */
  webServerEnabled: boolean
  /** 监听端口（1–65535） */
  webPort: number
  /** 监听地址：127.0.0.1 仅本机；0.0.0.0 局域网 */
  webBind: '127.0.0.1' | '0.0.0.0'
  /** 局域网访问权限：full（默认）/ readonly；仅影响浏览器 Web 客户端 */
  webAccessMode: 'full' | 'readonly'

  /** 切换书架显示格式（持久化到 settings.json） */
  setShelfFormat(format: ShelfFormat): void
  /** 切换书库每页数量（持久化；当前页码不落盘） */
  setShelfPageSize(size: ShelfPageSize): void
  /** 切排序口径 */
  setSortKey(key: ShelfSortKey): void
  /** 切排序方向 */
  setSortDir(dir: SortDirection): void
  /** 折叠 / 展开侧边栏 */
  setSidebarCollapsed(collapsed: boolean): void
  /**
   * 更新并持久化阅读 / 界面偏好。
   *
   * 一个通用入口，而不是给 N 个字段各写一个 setter —— 那会是 N 段
   * 「set + IPC」的复制粘贴，以后每加一个偏好就要再抄一遍。
   * patch 是**浅合并**：调用方只传要改的字段。
   * （旧的 setShelfView / setSortKey / setSortDir / setSidebarCollapsed 保持原样，
   * 它们已在用且各自带了额外语义 —— 比如 setShelfView 还要顺手清标签筛选。）
   */
  updateSettings(patch: Partial<AppSettingsPayload>): Promise<void>
  /**
   * 书架卡片大小（REQ-17）：拖动滑杆时调用。
   *
   * **内存立即生效、写盘防抖 500ms** —— 拖一次滑杆会产生几十个 change 事件，
   * 每个都写一次 settings.json 纯属浪费（还会把 IPC 队列塞满）。
   * 画面必须立刻跟着变（否则拖起来是「一顿一顿」的），所以只有落盘是延迟的。
   *
   * 名字保留 `setBookCardScale`：它是对外的 action 名，改了会波及 App / Toolbar 的
   * 调用点却没有任何语义收益；**落盘的键**才是 PRD 硬约束（`shelfCardScale`）。
   */
  setBookCardScale(scale: number): void
  /** 封面尺寸模式（REQ-18）：统一大小 / 按第一页大小 */
  setCoverSizeMode(mode: CoverSizeMode): void
  /** 目录卡随机封面开关（REQ-20） */
  setFolderCardCover(enabled: boolean): void
  /** 应用内「减弱动效」开关 */
  setReduceMotion(enabled: boolean): void
  /** 自动阅读总开关（REQ-21） */
  setAutoReadEnabled(enabled: boolean): void
  /** 漫画自动翻页间隔（毫秒，内部按 core 的 1.0–60.0s 归一化） */
  setAutoReadComicInterval(ms: number): void
  /** 小说自动滚动间隔（毫秒） */
  setAutoReadNovelInterval(ms: number): void
}

/**
 * `AppSettingsPayload` 里哪些键是**本 slice 持有的偏好**。
 *
 * `cacheDir` 不在其中：它是「缓存根位置」，由设置页的缓存卡片直接走 IPC 读写，
 * 从不进渲染层 store（进来了就得在搬迁成功 / 失败两条路径上手动回滚，没必要）。
 */
export const PREFERENCE_KEYS = [
  'shelfFormat',
  'shelfPageSize',
  'sortKey',
  'sortDir',
  'sidebarCollapsed',
  'locale',
  'readerZoom',
  'comicDirection',
  'novelDirection',
  'novelFontSize',
  'novelTheme',
  'pageTurnAnimation',
  'groupCollapse',
  'continuousScope',
  'shelfCardScale',
  'coverSizeMode',
  'shelfSceneQuality',
  'explodedGroupBy',
  'folderCardCover',
  'reduceMotion',
  'autoReadEnabled',
  'autoReadComicIntervalMs',
  'autoReadNovelIntervalMs',
  'folderNamePattern',
  'readerTextRules',
  'appTheme',
  'accentColor',
  'themePlugin',
  'comicWarmth',
  'comicBrightness',
  'syncEnabled',
  'syncUrl',
  'syncDir',
  'syncUser',
  'syncDeviceName',
  'syncIntervalMinutes',
  'syncOnStart',
  'aiEnabled',
  'aiProvider',
  'aiBaseUrl',
  'aiModel',
  'translationBudgetChars',
  'comicOcrEnabled',
  'comicOcrLanguage',
  'dictionaryDir',
  'appLockEnabled',
  'ttsEngine',
  'ttsEdgeVoice',
  'ttsOpenAiBaseUrl',
  'ttsOpenAiModel',
  'ttsOpenAiVoice',
  'opdsServerEnabled',
  'opdsPort',
  'opdsBind',
  'opdsRequireAuth',
  'opdsUser',
  'notesObsidianDir',
  'notesNotionEnabled',
  'notesNotionParentId',
  'webServerEnabled',
  'webPort',
  'webBind',
  'webAccessMode'
] as const satisfies readonly (keyof AppSettingsPayload)[]

export type PreferenceKey = (typeof PREFERENCE_KEYS)[number]

/** 落到 store 里的键与设置载荷同名（v2.3 起不再有 viewMode → shelfView 改名）。 */
export type StoredPreferenceKey = PreferenceKey

export type StoredPreferences = Pick<PreferencesSlice, StoredPreferenceKey>

/** 偏好字段的初值（IPC 回来之前）；与 main/store/settingsStore.ts 的 defaultSettings() 一致。 */
export const PREFERENCE_DEFAULTS: StoredPreferences = {
  shelfFormat: 'folder',
  shelfPageSize: 100,
  sortKey: 'recent',
  sortDir: 'desc',
  sidebarCollapsed: false,
  locale: 'zh-Hans',
  readerZoom: 1,
  comicDirection: 'ttb',
  novelDirection: 'ltr',
  novelFontSize: 19,
  novelTheme: 'light',
  pageTurnAnimation: 'slide',
  groupCollapse: {},
  continuousScope: 'group',
  shelfCardScale: SHELF_SCALE_DEFAULT,
  coverSizeMode: 'uniform',
  shelfSceneQuality: 'medium',
  explodedGroupBy: 'auto',
  folderCardCover: true,
  reduceMotion: false,
  autoReadEnabled: false,
  autoReadComicIntervalMs: AUTO_READ_DEFAULT_COMIC_MS,
  autoReadNovelIntervalMs: AUTO_READ_DEFAULT_NOVEL_MS,
  folderNamePattern: '',
  readerTextRules: { ...DEFAULT_READER_TEXT_RULES, replaceRules: [] },
  appTheme: 'system',
  accentColor: THEME_ACCENT_ID,
  themePlugin: '',
  comicWarmth: COMIC_WARMTH_DEFAULT,
  comicBrightness: COMIC_BRIGHTNESS_DEFAULT,
  syncEnabled: false,
  syncUrl: '',
  syncDir: 'Lumenprism',
  syncUser: '',
  syncDeviceName: '',
  syncIntervalMinutes: 30,
  syncOnStart: true,
  aiEnabled: false,
  aiProvider: 'openai',
  aiBaseUrl: '',
  aiModel: '',
  translationBudgetChars: 200_000,
  comicOcrEnabled: false,
  comicOcrLanguage: 'zh-Hans',
  dictionaryDir: '',
  appLockEnabled: false,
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
  webServerEnabled: false,
  webPort: 8790,
  webBind: '127.0.0.1',
  webAccessMode: 'full'
}

/**
 * 设置对象 → 本 slice 的字段。
 * 纯函数，可被验证脚本直接断言。
 */
export function settingsIntoStore(settings: AppSettingsPayload): StoredPreferences {
  return {
    shelfFormat: settings.shelfFormat,
    shelfPageSize: settings.shelfPageSize,
    sortKey: settings.sortKey,
    sortDir: settings.sortDir,
    sidebarCollapsed: settings.sidebarCollapsed,
    locale: settings.locale,
    readerZoom: settings.readerZoom,
    comicDirection: settings.comicDirection,
    novelDirection: settings.novelDirection,
    novelFontSize: settings.novelFontSize,
    novelTheme: settings.novelTheme,
    pageTurnAnimation: settings.pageTurnAnimation,
    groupCollapse: settings.groupCollapse,
    continuousScope: settings.continuousScope,
    shelfCardScale: settings.shelfCardScale,
    coverSizeMode: settings.coverSizeMode,
    shelfSceneQuality: settings.shelfSceneQuality,
    explodedGroupBy: settings.explodedGroupBy,
    folderCardCover: settings.folderCardCover,
    reduceMotion: settings.reduceMotion,
    autoReadEnabled: settings.autoReadEnabled,
    autoReadComicIntervalMs: settings.autoReadComicIntervalMs,
    autoReadNovelIntervalMs: settings.autoReadNovelIntervalMs,
    folderNamePattern: settings.folderNamePattern,
    readerTextRules: settings.readerTextRules,
    appTheme: settings.appTheme,
    accentColor: settings.accentColor,
    themePlugin: settings.themePlugin,
    comicWarmth: settings.comicWarmth,
    comicBrightness: settings.comicBrightness,
    syncEnabled: settings.syncEnabled,
    syncUrl: settings.syncUrl,
    syncDir: settings.syncDir,
    syncUser: settings.syncUser,
    syncDeviceName: settings.syncDeviceName,
    syncIntervalMinutes: settings.syncIntervalMinutes,
    syncOnStart: settings.syncOnStart,
    aiEnabled: settings.aiEnabled,
    aiProvider: settings.aiProvider,
    aiBaseUrl: settings.aiBaseUrl,
    aiModel: settings.aiModel,
    translationBudgetChars: settings.translationBudgetChars,
    comicOcrEnabled: settings.comicOcrEnabled,
    comicOcrLanguage: settings.comicOcrLanguage,
    dictionaryDir: settings.dictionaryDir,
    appLockEnabled: settings.appLockEnabled,
    ttsEngine: settings.ttsEngine,
    ttsEdgeVoice: settings.ttsEdgeVoice,
    ttsOpenAiBaseUrl: settings.ttsOpenAiBaseUrl,
    ttsOpenAiModel: settings.ttsOpenAiModel,
    ttsOpenAiVoice: settings.ttsOpenAiVoice,
    opdsServerEnabled: settings.opdsServerEnabled,
    opdsPort: settings.opdsPort,
    opdsBind: settings.opdsBind,
    opdsRequireAuth: settings.opdsRequireAuth,
    opdsUser: settings.opdsUser,
    notesObsidianDir: settings.notesObsidianDir,
    notesNotionEnabled: settings.notesNotionEnabled,
    notesNotionParentId: settings.notesNotionParentId,
    webServerEnabled: settings.webServerEnabled,
    webPort: settings.webPort,
    webBind: settings.webBind,
    webAccessMode: settings.webAccessMode
  }
}

/**
 * 局部设置补丁 → store 补丁。只搬补丁里**真的出现**的键。
 * v2.3 起 store 字段与落盘键同名，不再需要改名。
 */
export function preferencePatchIntoStore(patch: Partial<AppSettingsPayload>): Partial<StoredPreferences> {
  const out: Partial<StoredPreferences> = {}
  for (const key of PREFERENCE_KEYS) {
    if (!(key in patch)) continue
    ;(out as Record<string, unknown>)[key] = patch[key]
  }
  return out
}

/* ───────────────────────── 书架卡片大小的写盘防抖 ───────────────────────── */

/**
 * 拖滑杆时内存里的值**立即**变（画面必须跟手），但落盘延迟 500ms ——
 * 一次拖动会产生几十个 change 事件，逐个写盘既浪费也会把 IPC 队列塞满。
 *
 * 500ms 是「用户松手后基本不会再动」的量级：早一点会写得太勤，晚一点会让
 * 「拖完立刻退出应用」丢掉最后一次修改。
 */
const BOOK_CARD_SCALE_PERSIST_DEBOUNCE_MS = 500
let bookCardScaleTimer: number | null = null
let pendingBookCardScale: number | null = null
let bookCardScaleUnloadHooked = false

/** 把待写盘的书籍大小立刻落盘（退出前 / 卸载前调用）。 */
function flushBookCardScale(): void {
  if (bookCardScaleTimer !== null) {
    window.clearTimeout(bookCardScaleTimer)
    bookCardScaleTimer = null
  }
  if (pendingBookCardScale === null) return
  const value = pendingBookCardScale
  pendingBookCardScale = null
  // 落盘键是 PRD 硬约束的 `shelfCardScale`（验收直接读 settings.json）
  void window.reader.settings.set({ shelfCardScale: value })
}

/**
 * 记住「卸载前要把待写值冲掉」。
 *
 * 没有它的话，用户拖完滑杆 100ms 就关掉应用，这次修改就丢了 ——
 * 而用户下次打开会发现滑杆回到了旧值，完全想不通发生了什么。
 */
function ensureBookCardScaleUnloadHook(): void {
  if (bookCardScaleUnloadHooked) return
  bookCardScaleUnloadHooked = true
  window.addEventListener('beforeunload', () => {
    flushBookCardScale()
  })
}

/* ───────────────────────── v5 → v6 一次性迁移 ───────────────────────── */

/**
 * 把存在 localStorage 里的小说字号 / 主题搬进 settings.json。
 *
 * 为什么必须在 renderer 做：只有渲染进程能读 localStorage；
 * 主进程启动时还没渲染上下文。
 *
 * 为什么必须写 `migrated` 标记：不写的话每次启动都会重跑一遍，
 * 用户后来在设置里改过字号，下次启动就会被旧的 localStorage 值盖回去。
 *
 * @returns 需要写进 settings 的补丁；没有可迁移内容时返回 null
 */
const LEGACY_MIGRATED_KEY = 'lp.novelPrefs.migrated'
const LEGACY_NOVEL_FONT_KEY = 'lp.novel.fontSize'
const LEGACY_NOVEL_THEME_KEY = 'lp.novel.theme'
/** **v5 的旧值域**（当时只有 17/19/21/23 四档）；用旧值域做闸门能把脏值挡在外面 */
const LEGACY_NOVEL_FONT_MIN = 14
const LEGACY_NOVEL_FONT_MAX = 28

export function migrateLegacyNovelPrefs(): Partial<AppSettingsPayload> | null {
  let storage: Storage
  try {
    storage = window.localStorage
    if (storage.getItem(LEGACY_MIGRATED_KEY) === '1') return null
  } catch {
    // localStorage 不可用（隐私模式 / 被策略禁用）：偏好丢了不影响阅读。
    // 这种情况连标记都写不进去，但下次启动同样读不到旧值，等于无事发生。
    return null
  }

  const patch: Partial<AppSettingsPayload> = {}
  try {
    const rawFont = storage.getItem(LEGACY_NOVEL_FONT_KEY)
    if (rawFont !== null) {
      const size = Number.parseInt(rawFont, 10)
      // 手改过的脏值（'abc' / 999）不搬，免得把非法值带进 settings.json。
      if (Number.isFinite(size) && size >= LEGACY_NOVEL_FONT_MIN && size <= LEGACY_NOVEL_FONT_MAX) {
        patch.novelFontSize = size
      }
    }
    const rawTheme = storage.getItem(LEGACY_NOVEL_THEME_KEY)
    if (rawTheme === 'light' || rawTheme === 'sepia' || rawTheme === 'dark') {
      patch.novelTheme = rawTheme
    }
  } catch {
    // 读失败就当没有旧偏好
  }

  // 标记必须写：即使上面读失败也要写，否则每次启动都会重试。
  try {
    storage.setItem(LEGACY_MIGRATED_KEY, '1')
  } catch {
    // 写不进去也不影响本次迁移结果
  }

  return Object.keys(patch).length > 0 ? patch : null
}

/* ───────────────────────── slice ───────────────────────── */

export const createPreferencesSlice: StateCreator<AppState, [], [], PreferencesSlice> = (set, get) => ({
  ...PREFERENCE_DEFAULTS,

  setShelfFormat(format) {
    // 格式只决定「怎么摆 / 分不分组」，标签与合集是筛选条件，必须跨格式保留。
    set({ shelfFormat: format })
    void window.reader.settings.set({ shelfFormat: format })
  },

  setShelfPageSize(size) {
    set({ shelfPageSize: size })
    void window.reader.settings.set({ shelfPageSize: size })
  },

  setSortKey(key) {
    set({ sortKey: key })
    void window.reader.settings.set({ sortKey: key })
  },

  setSortDir(dir) {
    set({ sortDir: dir })
    void window.reader.settings.set({ sortDir: dir })
  },

  setSidebarCollapsed(collapsed) {
    set({ sidebarCollapsed: collapsed })
    void window.reader.settings.set({ sidebarCollapsed: collapsed })
  },

  updateSettings(patch) {
    // 先改内存再落盘：拖缩放滑杆这类高频操作，等 IPC 往返再渲染会明显掉帧。
    // 返回 Promise 只给「改完必须立刻重扫」这类顺序敏感操作（目录名正则）；
    // 其它调用方照旧不 await，落盘失败也不弹错 —— 偏好不是数据。
    set(preferencePatchIntoStore(patch))
    /*
     * 语言必须**在这里**就推给 i18n 运行时，而不是只靠 App 里的 effect：
     *  - 同一个事件回调里紧接着要 pushToast —— 那句提示应该是新语言（REQ-08.4「立即生效」）；
     *  - effect 要等下一次 commit 才跑，中间那一帧的订阅者会拿到旧语言。
     * 运行时是幂等的（同值不通知），所以这里多推一次没有副作用。
     */
    if (patch.locale !== undefined) applyLocale(patch.locale)
    return window.reader.settings.set(patch).then(() => undefined).catch(() => undefined)
  },

  setBookCardScale(scale) {
    // 归一化在 store 里做一次：滑杆给的已经是 5 的倍数，但设置文件可能被手改。
    // 用 core 的 clampShelfScale（夹紧 + 吸附步进），保证「存进去的一定是滑杆能拖出来的值」。
    const next = clampShelfScale(scale)
    set({ shelfCardScale: next })
    ensureBookCardScaleUnloadHook()
    pendingBookCardScale = next
    if (bookCardScaleTimer !== null) window.clearTimeout(bookCardScaleTimer)
    bookCardScaleTimer = window.setTimeout(() => {
      bookCardScaleTimer = null
      flushBookCardScale()
    }, BOOK_CARD_SCALE_PERSIST_DEBOUNCE_MS)
  },

  setCoverSizeMode(mode) {
    set({ coverSizeMode: mode })
    void window.reader.settings.set({ coverSizeMode: mode })
  },

  setPageTurnAnimation(mode) {
    set({ pageTurnAnimation: mode })
    void window.reader.settings.set({ pageTurnAnimation: mode })
  },

  setFolderCardCover(enabled) {
    set({ folderCardCover: enabled })
    void window.reader.settings.set({ folderCardCover: enabled })
  },

  setReduceMotion(enabled) {
    set({ reduceMotion: enabled })
    void window.reader.settings.set({ reduceMotion: enabled })
  },

  setAutoReadEnabled(enabled) {
    set({ autoReadEnabled: enabled })
    void window.reader.settings.set({ autoReadEnabled: enabled })
  },

  setAutoReadComicInterval(ms) {
    // 归一化放在这里而不是调用方：输入框、滑杆、手改 settings.json 三条路径
    // 最终都要经过这里，保证内存与盘上是同一个值。
    const next = normalizeAutoReadInterval(ms, AUTO_READ_DEFAULT_COMIC_MS)
    set({ autoReadComicIntervalMs: next })
    void window.reader.settings.set({ autoReadComicIntervalMs: next })
  },

  setAutoReadNovelInterval(ms) {
    const next = normalizeAutoReadInterval(ms, AUTO_READ_DEFAULT_NOVEL_MS)
    set({ autoReadNovelIntervalMs: next })
    void window.reader.settings.set({ autoReadNovelIntervalMs: next })
  }
})

