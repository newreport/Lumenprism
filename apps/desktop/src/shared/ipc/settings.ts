import type { AccentId, AppTheme, BookItem, ContinuousScope, CoverSizeMode, ExplodedGroupBy, NovelDirection, PageTurnAnimation, ReaderDirection, ReaderTextRules, ShelfFormat, ShelfSceneQuality, ShelfSortKey, SortDirection } from '@reader/core'
import type { Locale } from '../i18n/types'
import { IPC } from './channels'
import type { AiProvider } from './ai'
import type { ShelfPageSize } from './reader-api'

export interface AppSettingsPayload {
  /** 缓存目录绝对路径；null = 用默认位置 */
  cacheDir: string | null
  sortKey: ShelfSortKey
  sortDir: SortDirection
  sidebarCollapsed: boolean

  // ── v6 新增：必须与主进程 AppSettings **逐字段一致** ──
  //
  // 这是三方契约（main / preload / renderer）：漏一个字段，IPC 那一侧就会
  // 静默丢掉这个值 —— 没有报错、没有日志，只是「改了不生效」。
  /** 界面语言 */
  locale: Locale
  /** 书架显示格式（六档） */
  shelfFormat: ShelfFormat
  /**
   * 书库每页数量：平铺 / 列表 / 书脊按「本」，目录按「分组」。
   * 当前页码不落盘，筛选或排序变化回第 1 页。
   */
  shelfPageSize: ShelfPageSize
  /** 漫画缩放倍率 0.6~2.0（与主进程 AppSettings 一致） */
  readerZoom: number
  /** 漫画阅读方向 */
  comicDirection: ReaderDirection
  /** 小说排版方向 */
  novelDirection: NovelDirection
  /** 小说字号（px）12~40（与主进程 AppSettings 一致） */
  novelFontSize: number
  /** 小说主题 */
  novelTheme: 'light' | 'sepia' | 'dark'
  /** 左右翻页动画；ttb 上下滚动不使用 */
  pageTurnAnimation: PageTurnAnimation

  // ── M2 新增：同样必须与主进程 AppSettings 逐字段一致 ──
  /** 分组折叠记忆：键 `${shelfFormat}::${groupKey}` → true */
  groupCollapse: Record<string, boolean>
  /** 跨本连续阅读范围：group（仅同分组，默认）/ queue（整个队列） */
  continuousScope: ContinuousScope

  // ── REQ-17 / REQ-18 / REQ-20 / REQ-21 新增：同样必须与主进程 AppSettings 逐字段一致 ──
  /**
   * 书架卡片大小（百分比，50–200，步长 5，默认 100）。
   * 键名是 `shelfCardScale`（PRD REQ-17.2.9 / §7 A6），不是早期的 `bookCardScale`。
   */
  shelfCardScale: number
  /** 封面尺寸模式：uniform（统一大小，默认）/ firstPage（按第一页大小） */
  coverSizeMode: CoverSizeMode
  /** 3D 书库画质：low / medium（默认）/ high，只影响纹理尺寸与每帧加载数 */
  shelfSceneQuality: ShelfSceneQuality
  /** 爆炸书库聚合维度：auto（默认）跟随当前筛选，其余显式指定 */
  explodedGroupBy: ExplodedGroupBy
  /** 目录卡是否使用组内随机封面（REQ-20）；false = 只画文件夹图标 */
  folderCardCover: boolean
  /** 应用内「减弱动效」；与系统 prefers-reduced-motion 取或 */
  reduceMotion: boolean
  /** 自动阅读总开关（REQ-21）；每本覆盖只在会话内叠加，不落盘 */
  autoReadEnabled: boolean
  /** 漫画自动翻页间隔（整数毫秒，1000–60000） */
  autoReadComicIntervalMs: number
  /** 小说自动滚动间隔（整数毫秒，1000–60000） */
  autoReadNovelIntervalMs: number
  /**
   * 目录名正则（用户自定义）。空串 = 关闭识别。
   *
   * 命名捕获组见 core 的 `parseFolderName`：status / author1…author9 /
   * title / series / seriesIndex。扫描时从「书的原始目录名」解析，
   * 结果落到 BookItem 的 status / author / series / title。
   */
  folderNamePattern: string
  /** 阅读文本规则：TXT 目录正则 + 替换净化（B4）。 */
  readerTextRules: ReaderTextRules

  // ── 主题：同样必须与主进程 AppSettings 逐字段一致 ──
  /** 应用外观：light / dark / black（OLED 纯黑）/ system（跟随系统） */
  appTheme: AppTheme
  /**
   * 主题色：`'theme'` = 跟随当前主题默认强调色（默认）；
   * 其余为 core 的 ACCENTS 预设 id（共 10 套），显式选择会覆盖主题默认。
   */
  accentColor: AccentId | 'theme'
  /**
   * 主题插件引用 `pluginId::themeId`；空串 = 内置主题（跟随 appTheme）。
   * 插件被禁用/卸载后指不到时，渲染层回落内置主题，不改写这个值。
   */
  themePlugin: string
  /** 漫画暖色滤镜强度 0–100；0 = 不滤镜 */
  comicWarmth: number
  /** 漫画亮度百分比 60–100 */
  comicBrightness: number

  // ── v7：跨设备同步（WebDAV）。同样必须与主进程 AppSettings 逐字段一致 ──
  /** 自动同步总开关（关掉仍可手动同步） */
  syncEnabled: boolean
  /** WebDAV 根地址 */
  syncUrl: string
  /** 同步目录（相对根地址） */
  syncDir: string
  /** WebDAV 用户名；密码只走 credentialStore，不出现在设置载荷里 */
  syncUser: string
  /** 本机设备名；空 = 主机名 */
  syncDeviceName: string
  /** 自动同步间隔分钟；0 = 只手动 */
  syncIntervalMinutes: number
  /** 启动后自动同步一次 */
  syncOnStart: boolean

  // ── B6：可选 AI 与本地词典。AI 默认关闭，key 只在 credentialStore ──
  /** AI 助手总开关；关闭时阅读器不显示 AI 入口 */
  aiEnabled: boolean
  /** B13：接口协议；OpenAI 兼容 / 本地 Ollama / Anthropic */
  aiProvider: AiProvider
  /** OpenAI 兼容接口根地址（如 https://api.openai.com/v1） */
  aiBaseUrl: string
  /** 模型名（如 gpt-4o-mini） */
  aiModel: string
  /** B13：批量翻译的原文字符预算上限；0 = 不限制 */
  translationBudgetChars: number
  /** B13-T86：漫画 OCR 开关（默认关闭，按页手动识别） */
  comicOcrEnabled: boolean
  /** B13-T86：OCR 语言；系统缺语言包时返回明确错误 */
  comicOcrLanguage: 'zh-Hans' | 'zh-Hant' | 'en' | 'ja'
  /** 本地词典根目录；空串 = 未配置 */
  dictionaryDir: string

  // ── B7：应用锁 ──
  /** 是否启用启动 PIN 锁；PIN 哈希只在 CredentialStore，不在设置载荷里 */
  appLockEnabled: boolean

  // ── B12：听书与互操作 ──

  /** 朗读引擎：system = 系统 Web Speech；edge / openai = 主进程合成 */
  ttsEngine: 'system' | 'edge' | 'openai'
  /** Edge TTS 音色（如 zh-CN-XiaoxiaoNeural） */
  ttsEdgeVoice: string
  /** OpenAI 兼容 TTS 根地址（如 https://api.openai.com/v1） */
  ttsOpenAiBaseUrl: string
  /** OpenAI 兼容 TTS 模型名（如 tts-1 / gpt-4o-mini-tts） */
  ttsOpenAiModel: string
  /** OpenAI 兼容 TTS 音色（如 alloy / nova / shimmer） */
  ttsOpenAiVoice: string

  /** 只读 OPDS 服务端总开关；默认关 */
  opdsServerEnabled: boolean
  /** 监听端口（1024–65535） */
  opdsPort: number
  /** 监听地址：127.0.0.1 仅本机；0.0.0.0 局域网（必须设口令） */
  opdsBind: '127.0.0.1' | '0.0.0.0'
  /** 是否要求 HTTP Basic 口令 */
  opdsRequireAuth: boolean
  /** OPDS Basic 用户名；密码只走 credentialStore */
  opdsUser: string

  /** Obsidian 库目录；空串 = 未配置 */
  notesObsidianDir: string
  /** 启用 Notion 导出（token 只在 credentialStore） */
  notesNotionEnabled: boolean
  /** Notion 目标父页面 id */
  notesNotionParentId: string

  // ── 局域网 Web 访问 ──
  /** 局域网 Web 访问总开关；默认关 */
  webServerEnabled: boolean
  /** 监听端口（1024–65535） */
  webPort: number
  /** 监听地址：127.0.0.1 仅本机；0.0.0.0 局域网（必须有令牌） */
  webBind: '127.0.0.1' | '0.0.0.0'
  /**
   * 局域网访问权限：full（默认，可读写）/ readonly（只读查询 + 打开书/存进度/
   * 阅读显示偏好）。仅影响浏览器 Web 客户端，本机 Electron 窗口始终 full。
   */
  webAccessMode: 'full' | 'readonly'
}
