/**
 * 局域网 Web「只读模式」的共享策略（纯模块，无 Electron / 无 DOM 依赖）。
 *
 * 真值：设置项 `webAccessMode: 'full' | 'readonly'`（默认 full）。
 * - 主进程 `main/web/dispatch.ts` 在 invoke / send 双路径上用本模块做服务端拦截；
 * - `tools/verify-web-server.ts` 直接断言白名单与设置键过滤；
 * - 渲染层 `lib/webAccess.ts` 只负责把「当前是否只读」暴露给 UI，不复制判定表。
 *
 * 设计口径（第二十批 WP-E）：
 * 只读模式下放行——① 只读查询；② 打开书 / 取阅读内容；③ 存阅读进度与阅读会话；
 * ④ 阅读显示偏好与显示类设置键（主题、字号、方向、书架视图等）。
 * 其余写操作（改书库元数据、标签 / 合集、笔记与标注写入、同步 / 备份 / 导入 /
 * 服务启停 / 凭据 / 应用锁等）一律拒绝，错误带稳定 code `LP_WEB_READONLY`。
 */

import { IPC } from './ipc/channels'

export type WebAccessMode = 'full' | 'readonly'

export const WEB_ACCESS_MODES: readonly WebAccessMode[] = ['full', 'readonly']

export const WEB_ACCESS_MODE_DEFAULT: WebAccessMode = 'full'

/** 只读拦截的稳定错误码（渲染层据此做四语映射，不靠匹配中文文案）。 */
export const WEB_READONLY_ERROR_CODE = 'LP_WEB_READONLY'

/** 只读模式下的统一拒绝文案（与既有 WEB_UNSUPPORTED_MESSAGE 同口径：主进程中文常量）。 */
export const WEB_READONLY_MESSAGE =
  '当前为只读模式：不能修改书库、笔记、标注或服务设置；如需写入，请在本机「设置 → 局域网」切换为全部权限。'

/**
 * 只读模式下仍允许的 `settings:set` 键。
 *
 * 只放「显示 / 阅读偏好」：主题外观、书架与阅读排版、自动阅读、语言、
 * 分组折叠与排序。同步、AI、TTS、OPDS、局域网服务、数据迁移、缓存、
 * 笔记导出目录等会改宿主状态 / 外发数据的键一律不放。
 */
export const WEB_READONLY_SETTING_KEYS: ReadonlySet<string> = new Set<string>([
  // 界面语言与书架显示
  'locale',
  'shelfFormat',
  'shelfPageSize',
  'sortKey',
  'sortDir',
  'sidebarCollapsed',
  'groupCollapse',
  'continuousScope',
  'shelfCardScale',
  'coverSizeMode',
  'shelfSceneQuality',
  'explodedGroupBy',
  'folderCardCover',
  // 阅读排版与显示
  'readerZoom',
  'comicDirection',
  'novelDirection',
  'novelFontSize',
  'novelTheme',
  'pageTurnAnimation',
  'reduceMotion',
  'autoReadEnabled',
  'autoReadComicIntervalMs',
  'autoReadNovelIntervalMs',
  'readerTextRules',
  // 外观
  'appTheme',
  'accentColor',
  'themePlugin',
  'comicWarmth',
  'comicBrightness'
])

/**
 * 只读模式下允许的 invoke 通道（查询 / 打开书 / 进度 / 阅读内容）。
 *
 * 注意：
 * - 这里只列「只读语义」的通道；`library:save-progress` 是唯一放行的书库写通道；
 * - 事件类通道（`*:progress`）若以 invoke 注册也一并放行（取消 / 进度查询不产生写入）；
 * - 新增 IPC 通道时若属于只读查询，需要同步加到这里，否则 Web 只读客户端会被拒。
 */
const READONLY_INVOKE_CHANNELS: ReadonlySet<string> = new Set<string>([
  // 书库查询 / 检索 / 进度
  IPC.libraryList,
  IPC.libraryRows,
  IPC.libraryGet,
  IPC.libraryHealth,
  IPC.librarySearchAll,
  IPC.librarySearchCancel,
  IPC.librarySearchProgress,
  IPC.librarySaveProgress,
  // 标签 / 合集只读列表
  IPC.tagsList,
  IPC.collectionsList,
  // 设置读取与显示类写入（settings:set 的键级过滤在 filterReadOnlySettingsPatch）
  IPC.settingsGet,
  IPC.settingsSet,
  // 打开书 / 取页 / 目录 / 书签读取
  IPC.pagesOpen,
  IPC.pagesGet,
  IPC.pagesSizes,
  IPC.pagesFile,
  IPC.pdfMarksLoad,
  IPC.bookmarksList,
  IPC.coverUrl,
  IPC.coverEnsure,
  IPC.novelOpen,
  IPC.novelChapter,
  IPC.novelBookText,
  IPC.novelResource,
  IPC.novelSearch,
  IPC.novelSearchCancel,
  IPC.novelSearchProgress,
  // 笔记 / 标注只读
  IPC.annotationsList,
  IPC.annotationsAll,
  // 词典 / AI 状态（不发起生成类写操作）
  IPC.dictionaryStatus,
  IPC.dictionaryLookup,
  IPC.aiStatus,
  // 听书状态
  IPC.ttsStatus,
  // 阅读统计查询与阅读会话记录（进度语义）
  IPC.readingStats,
  IPC.readingBookTotals,
  IPC.readingSessions,
  IPC.readingRecordSession,
  IPC.readingAchievements,
  // 网络书库浏览 / 打开（下载与增删不放行）
  IPC.catalogsList,
  IPC.catalogsBrowse,
  IPC.catalogsSearch,
  IPC.catalogsImage,
  IPC.catalogsPrepareRead,
  IPC.catalogsCached,
  IPC.catalogsOpenCached,
  // 下载列表只读
  IPC.downloadsList,
  // 数据位置信息（不搬迁 / 不备份）
  IPC.dataInfo,
  // 版本与更新检查（公开网络查询）
  IPC.appVersion,
  IPC.updateCheck,
  // 插件只读信息
  IPC.plugins.list,
  IPC.plugins.detail,
  IPC.plugins.themes,
  IPC.plugins.catalogSources,
  // 同步状态
  IPC.syncStatus,
  // OPDS / Web 服务状态
  IPC.opdsServerStatus,
  IPC.webServerStatus,
  // 音频 / 字体列表
  IPC.audioList,
  IPC.fontsList,
  // 应用锁状态（锁定 / 解锁属于本机安全操作，只读 Web 端不放行变更）
  IPC.appLockStatus
])

/**
 * 只读模式下允许的 send（fire-and-forget）通道。
 *
 * 渲染层目前只用 send 发窗口控制（已在 WEB_UNSUPPORTED 名单）；
 * 进度回写走 invoke。这里保留最小白名单，避免将来新增 send 写通道时默认放行。
 */
const READONLY_SEND_CHANNELS: ReadonlySet<string> = new Set<string>([
  IPC.librarySaveProgress
])

/** 通道是否在只读 invoke 白名单内。 */
export function isWebReadOnlyInvokeAllowed(channel: string): boolean {
  return READONLY_INVOKE_CHANNELS.has(channel)
}

/** 通道是否在只读 send 白名单内。 */
export function isWebReadOnlySendAllowed(channel: string): boolean {
  return READONLY_SEND_CHANNELS.has(channel)
}

export interface ReadOnlySettingsFilterResult {
  ok: boolean
  /** 过滤后的 patch（仅含显示类键）；ok=false 时为 null。 */
  patch: Record<string, unknown> | null
  /** 第一个被拒绝的键（用于明确报错）；全部合法时为 null。 */
  rejectedKey: string | null
}

/**
 * 校验并过滤 `settings:set` 的 patch：只读模式下只保留显示类键。
 *
 * 与主进程 `pickSettingsPatch` 的关系：这里先做「键级权限」过滤，
 * 主进程白名单 / 清洗照旧执行。只要出现一个非显示类键，整次写入拒绝
 * （不做静默剔除），避免界面以为保存成功、实际只存了一半。
 */
export function filterReadOnlySettingsPatch(rawPatch: unknown): ReadOnlySettingsFilterResult {
  if (typeof rawPatch !== 'object' || rawPatch === null || Array.isArray(rawPatch)) {
    return { ok: false, patch: null, rejectedKey: null }
  }
  const source = rawPatch as Record<string, unknown>
  const patch: Record<string, unknown> = {}
  for (const key of Object.keys(source)) {
    if (!WEB_READONLY_SETTING_KEYS.has(key)) {
      return { ok: false, patch: null, rejectedKey: key }
    }
    patch[key] = source[key]
  }
  return { ok: true, patch, rejectedKey: null }
}

/** 只读拦截错误：带稳定 code，HTTP 层可透传给浏览器。 */
export class WebReadOnlyError extends Error {
  readonly code = WEB_READONLY_ERROR_CODE
  constructor(message: string = WEB_READONLY_MESSAGE) {
    super(message)
    this.name = 'WebReadOnlyError'
  }
}
