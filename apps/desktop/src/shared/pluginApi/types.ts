/**
 * 插件 manifest、能力白名单，以及宿主 ↔ 渲染层的运行时契约（PRD §6.1 / REQ-11 / REQ-13）。
 *
 * 本文件是**三方契约**：主进程（plugins/manifest.ts 校验、manager.ts 组装）、preload（透传）、
 * 渲染层（设置页 / 阅读器）。任何一侧想加字段，先改这里 —— 否则会出现「主进程给了、
 * preload 没传、界面拿不到」这类静默丢字段的问题（AppSettingsPayload 的注释里踩过同样的坑）。
 *
 * 字段命名以 PRD 定稿为准：种类字段叫 `type`（早期骨架里叫 `kind`，从未发布过插件，
 * 所以直接改名、不留兼容层）。
 */

import type {
  LocalizedText,
  PluginConfigValue,
  PluginSettingSchema,
  PluginSettingsGroup
} from './ui'
import type { PluginTheme } from './theme'

/**
 * 插件种类。
 *
 * `comic` / `novel` 是阅读增强插件；`catalog` 是**订阅源插件**：
 * 它只声明「支持哪种远程目录协议 + 表单提示」，不内置任何内容源或索引。
 * 这样应用本体只保留通用 OPDS 协议，具体订阅入口由用户安装/启用的插件提供，
 * 便于按部署场景裁剪，也避免把第三方站点硬编码进主程序。
 *
 * `theme` 是**主题插件**（2026-12 新增）：只贡献「覆盖哪些 CSS 令牌」，
 * 契约见 `./theme.ts`。主题插件不跑任何命令，加载后只做声明。
 */
export type PluginType = 'comic' | 'novel' | 'catalog' | 'theme'

/** 订阅源插件能声明的协议适配器；与 shared/ipc.ts 的 CatalogKind 保持一致。 */
export type PluginCatalogKind = 'opds' | 'komga' | 'kavita' | 'lanraragi' | 'suwayomi'

export type PluginCatalogAuth = 'none' | 'basic' | 'api-key' | 'bearer' | 'query-key'

/**
 * 一个订阅源声明。
 *
 * 插件不直接实现网络协议：协议适配器仍由宿主提供（统一做 TLS、超时、同源凭据、
 * 大小上限与 SSRF 边界）。插件负责的是「这种来源叫什么、默认路径是什么、
 * 用哪种认证、表单怎么提示」——这些是最容易把具体站点带进主程序的部分。
 */
export interface PluginCatalogContribution {
  /** 协议类型；同一 kind 只能被一个启用中的插件声明，冲突时先加载者生效。 */
  kind: PluginCatalogKind
  title: LocalizedText
  description?: LocalizedText
  /** 地址输入框的示例/提示，例如 https://demo.example.com */
  urlHint?: string
  /** 归一化时补全的路径，例如 /api/opds；只作为表单提示，真正归一化仍在 core。 */
  defaultPath?: string
  auth: PluginCatalogAuth
  /** query-key 认证的参数名，默认 key。 */
  keyParam?: string
  /** 是否支持搜索；false 时目录弹窗不显示搜索框（最小适配器可为 false）。 */
  supportsSearch?: boolean
}

/** 插件声明的订阅源 + 来源插件信息（渲染层只读快照）。 */
export interface PluginCatalogSource extends PluginCatalogContribution {
  pluginId: string
  pluginName: LocalizedText
}

/**
 * 能力白名单，逐字对应 PRD REQ-13.1 的九项。
 *
 * 为什么用「冒号 + 范围」的写法（`fs.read:self`）：以后要加 `fs.read:library` 这类
 * 更宽的授权时，旧 manifest 的语义不会漂移 —— 新权限是新字符串，不是老字符串换含义。
 *
 * 注意：UI 贡献点**不在**这里。插件能贡献什么 UI 由 manifest 的 `contributes` 表达，
 * 而 UI 由宿主用内置控件渲染，插件拿不到任何 DOM 能力，因此不需要（也不应该有）
 * `ui.panel` 之类的权限。
 */
export type PluginPermission =
  | 'library.read'
  | 'library.write'
  | 'hash.read'
  | 'fs.read:self'
  | 'fs.write:self'
  | 'image.decode'
  | 'image.encode'
  | 'net.fetch'
  | 'worker.spawn'

/** 阅读器工具条按钮的挂载位置。footer = 底部翻页条，header = 顶栏。 */
export interface PluginReaderToolContribution {
  id: string
  title: LocalizedText
  /** 图标名（宿主内置图标集）；不填则只有文字标签。 */
  icon?: string
  /** 点击后回传到沙箱执行的命令 id。 */
  command: string
  placement: 'footer' | 'header'
}

/** 面板贡献点。shelf-right = 书架右侧；reader = 阅读器内。 */
export interface PluginPanelContribution {
  id: string
  title: LocalizedText
  placement: 'shelf-right' | 'reader'
  /** 打开面板时回传到沙箱取数据的命令 id。 */
  command: string
}

/**
 * 插件清单（`plugin.json`）。
 *
 * `main` 必须是带显式扩展名的 CJS（`index.cjs`）：Electron 33 的 `vm.SourceTextModule`
 * 是 `undefined`，`vm.Script` 跑不了 `import` 语句 —— 而 `.js` 的模块类型取决于最近的
 * package.json，是「同一份代码在不同目录下行为不同」的经典坑。显式 `.cjs` 是唯一不会踩坑的写法。
 */
export interface PluginManifest {
  /** 全局唯一，也是插件目录名。必须 === 目录名，否则拒绝加载（REQ-11.1）。 */
  id: string
  name: LocalizedText
  version: string
  /** 与宿主 API 版本对齐。超出宿主支持区间 → 拒绝加载并说明原因。 */
  apiVersion: number
  type: PluginType
  description?: LocalizedText
  author?: string
  /** 图标相对路径，经 `lpplugin://<id>/<icon>` 提供。 */
  icon?: string
  main: string
  /** 可选：声明式 UI 描述文件（本轮只做 manifest 内的 contributes）。 */
  ui?: string
  /** 可选：文档目录（Markdown）。 */
  docs?: string
  /** 缺省视为 `['library.read']`（REQ-13.1）。未知值 → 拒绝加载。 */
  permissions: PluginPermission[]
  /** 插件向宿主「声明」自己贡献的东西。没声明的不会被渲染。 */
  contributes?: {
    readerTools?: PluginReaderToolContribution[]
    panels?: PluginPanelContribution[]
    settings?: PluginSettingSchema[]
    settingsGroups?: PluginSettingsGroup[]
    /** catalog 插件必填：声明它支持的远程目录来源。 */
    catalogs?: PluginCatalogContribution[]
    /** theme 插件必填：声明它提供的主题（覆盖哪些 CSS 令牌）。 */
    themes?: PluginTheme[]
  }
}

// ── 运行时状态（宿主 ↔ 渲染层）─────────────────────────────────────────────

/** `active` 已加载可用；`disabled` 用户关掉了；`failed` 加载/运行失败（`error` 里是原因）。 */
export type PluginStatus = 'active' | 'disabled' | 'failed'

/**
 * 可识别错误码。渲染层靠它决定「重试 / 提示授权 / 回落原图」，所以**不能**只给字符串。
 *
 * 每个码由谁发、什么场景、调用方该不该重试（**「谁发的」写在类型旁边比写在某个消费者里可靠**）：
 *
 * | 码 | 发码方 | 场景 | 该不该重试 |
 * |---|---|---|---|
 * | `not-found` | manager | 插件不存在 / 实例未加载 / 命令不存在 | 用户可修（启用插件）→ 值得重试 |
 * | `disabled` | manager | 插件被用户禁用 | 用户可修 → 值得重试 |
 * | `permission` | manager 的权限闸门（`PluginPermissionError`，定义在 sandbox） | 声明了但未授权 | 用户可修（去授权）→ 值得重试 |
 * | `timeout` | sandbox | vm 执行超过 5s 被中断 | **不该重试**：走到这里说明机器已压满 |
 * | `threw` | sandbox + manager 兜底 | 插件自身抛出的普通异常 | **不该重试**：重试必然同样抛 |
 * | `invalid` | apiBridge / 设置校验 | 参数、路径、解码失败、AI 后端未启用 | **不该重试**：重试必然同样失败 |
 *
 * 为什么要写这张表：这六个字面量是裸的，看不出哪个是「用户能修的」。**错位的代价已经发生过一次** ——
 * 一个消费者误以为 `threw` 不存在、把真正的 `threw` 划进了「可重试」，而重试的代价是
 * 每页白跑一次 CPU 密集处理（0.4–0.6s，发生在用户以为在正常阅读的时候）。所以：
 * 可重试的那三个码的共同特征是**状态会变**（用户去授权 / 去启用），其余三个是**终态**。
 *
 * `not-found` 同时表示「插件不存在」「命令不存在」「实例没加载」—— 对调用方都是「没有这个能力」。
 * 其中「命令不存在」通常是开发期的永久错误，但它与「实例没加载」共用一个码是刻意的：
 * 拆开等于把宿主内部实现细节漏给渲染层。
 */
export type PluginErrorCode = 'not-found' | 'disabled' | 'permission' | 'timeout' | 'threw' | 'invalid'

/** 插件日志。环形缓冲，每插件最多 200 条（设置页的「日志」页签读它）。 */
export interface PluginLogEntry {
  at: number
  level: 'info' | 'warn' | 'error'
  message: string
}

/**
 * 单条权限的授权状态。
 * `pending` 表示「还没决定」—— 与 `granted: false` 不是一回事：pending 要弹确认，
 * 已拒绝则不再打扰用户（REQ-13.3 的「永久拒绝」）。
 */
export interface PluginPermissionState {
  name: PluginPermission
  granted: boolean
  pending: boolean
}

/** 设置页插件列表的一行。 */
export interface PluginListItem {
  id: string
  name: LocalizedText
  version: string
  type: PluginType
  status: PluginStatus
  /** 面向用户的中文失败原因；status !== 'failed' 时为 null */
  error: string | null
  /** `lpplugin://<id>/<icon>`；无图标为 null */
  icon: string | null
  description: LocalizedText | null
  permissions: PluginPermissionState[]
}

/**
 * 设置项 + 它的当前值。
 *
 * 为什么把 schema 和 value 一起送：设置页需要「类型 / 范围 / 选项标签」才能渲染控件，
 * 而渲染层不应该自己再解析一遍 manifest —— 一份数据、一处解释。
 */
export interface PluginSettingValue {
  schema: PluginSettingSchema
  value: PluginConfigValue
}

/** 设置页某个插件的详情（列表项 + 设置项 + 日志 + 贡献点）。 */
export interface PluginDetail extends PluginListItem {
  settings: PluginSettingValue[]
  settingsGroups: PluginSettingsGroup[]
  logs: PluginLogEntry[]
  /** 是否已向用户展示过信任声明（REQ-11.19：D1 与用户数据同信任域，必须告知一次） */
  trustAcknowledged: boolean
  contributes: PluginManifest['contributes'] | null
}

/**
 * 命令调用结果。
 *
 * 用「返回结果对象」而不是「抛异常穿过 IPC」：IPC 里的拒绝会把堆栈序列化成一条 string，
 * 渲染层就只能正则匹配人类文案来判断「是没权限还是插件炸了」。这里把 code 显式带回来。
 */
export type PluginInvokeResult =
  | { ok: true; result: unknown }
  | { ok: false; code: PluginErrorCode; error: string }
