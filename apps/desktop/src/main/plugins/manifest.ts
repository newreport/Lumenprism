/**
 * 插件清单（`plugin.json`）校验。
 *
 * 为什么把校验做成一个**纯函数**（只吃 `unknown`，不吃文件系统与 electron）：
 *  - 校验规则是回归热点（REQ-11.2 的六条），必须能在纯 Node 里被 `tools/verify-plugins.ts`
 *    逐条断言，而不是只能靠「启动应用看看」；
 *  - 规则一旦掺进 IO，"是哪条不满足"就会被 IO 错误搅在一起。
 *
 * 铁律：**任何一条不满足都拒绝加载，并给出具体中文原因**（REQ-11.2 要求「拒绝加载 + 具体原因
 * + 不抛异常」）。原因文案是给最终用户看的，所以写「id 与目录名不一致」而不是「ID_MISMATCH」。
 * 未知权限**拒绝**而不是忽略：静默忽略等于让插件带着一个"以为生效"的能力声明跑下去，
 * 用户看设置页会以为自己授权了某件事，实际没有（或反之），这是最难排查的一类问题。
 */

import * as path from 'node:path'
import type {
  LocalizedText,
  PluginCatalogAuth,
  PluginCatalogContribution,
  PluginCatalogKind,
  PluginManifest,
  PluginPanelContribution,
  PluginPermission,
  PluginReaderToolContribution,
  PluginSettingSchema,
  PluginSettingsGroup
} from '../../shared/pluginApi'
import {
  normalizeThemeLayout,
  normalizeThemeStyle,
  normalizeThemeTokens,
  type PluginTheme
} from '../../shared/pluginApi/theme'

/** 宿主实现的插件 API 版本。manifest 的 `apiVersion` 必须落在 [MIN, 本值] 区间内。 */
export const PLUGIN_API_VERSION = 1

/**
 * 宿主仍能兼容的最低 API 版本。
 *
 * 与 `PLUGIN_API_VERSION` 分开是为了留出向后兼容窗口：将来 API 升到 2 时，
 * 只加方法、不改语义 → `MIN` 仍是 1，老插件继续能用；只有发生破坏性改动才抬 `MIN`。
 */
export const MIN_PLUGIN_API_VERSION = 1

/**
 * 能力白名单，逐字对应 PRD REQ-13.1 的九项。
 *
 * 这里的数组是**运行时真值**（manifest 校验用它），`shared/pluginApi/types.ts` 的
 * `PluginPermission` 是类型真值。两者必须完全一致 —— `verify-plugins.ts` 的 G-1
 * 会做双向集合比较，就是为了防止「只改了一侧」的文档漂移（REQ-11.8 ④）。
 */
export const PLUGIN_PERMISSIONS: readonly PluginPermission[] = [
  'library.read',
  'library.write',
  'hash.read',
  'fs.read:self',
  'fs.write:self',
  'image.decode',
  'image.encode',
  'net.fetch',
  'worker.spawn',
]

/** 订阅源插件允许声明的协议；与共享 ipc 的 CatalogKind 同步。 */
const CATALOG_KINDS: readonly PluginCatalogKind[] = [
  'opds',
  'komga',
  'kavita',
  'lanraragi',
  'suwayomi',
]

const CATALOG_AUTHS: readonly PluginCatalogAuth[] = ['none', 'basic', 'api-key', 'bearer', 'query-key']

/**
 * 插件 id 形态：小写字母/数字开头，仅含 `a-z 0-9 . -`，长度 2~64。
 *
 * 为什么这么严：id 同时是**目录名**、`lpplugin://` 的 hostname、配置文件的键。
 * 允许大写会让 Windows（大小写不敏感）与 Linux（敏感）行为不一致；
 * 允许 `/` 与 `..` 就是目录穿越。在这里堵死，后面所有路径拼接都省心。
 */
const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9.-]{1,63}$/

/** 校验结果。用「判别联合 + 原因」而不是抛异常：坏插件是常态，不是异常。 */
export type ManifestValidation =
  | { ok: true; manifest: PluginManifest }
  | { ok: false; reason: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 「至少有一种语言的文案」。
 *
 * 不要求写全所有语言：插件作者只写自己会的语言，缺的由宿主回退（zh-Hans → en → 第一个非空）。
 * 但**一个都没有**不行 —— 设置页会渲染出一个没有名字的条目，用户无从判断那是什么。
 */
function isLocalizedText(value: unknown): value is LocalizedText {
  if (!isRecord(value)) return false
  for (const text of Object.values(value)) {
    if (typeof text === 'string' && text.trim().length > 0) return true
  }
  return false
}

function isPluginPermission(value: unknown): value is PluginPermission {
  return typeof value === 'string' && (PLUGIN_PERMISSIONS as readonly string[]).includes(value)
}

/** 取一个可读的「实际是什么」，用在原因文案里（`undefined` 直接打出来最直观）。 */
function describe(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (value === null) return 'null'
  if (typeof value === 'string') return `"${value}"`
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return `[${value.length} 项]`
  return typeof value
}

/**
 * 校验 main 的路径安全性。
 *
 * 用「虚拟根目录」而不是真实的插件目录：这个函数不碰文件系统，才能在没有磁盘的断言里跑。
 * `path.resolve` 的语义与真实目录一致（会折叠 `..`、识别绝对路径），所以检查结果等价。
 */
const VIRTUAL_PLUGIN_DIR = path.resolve(path.sep, '__lumenprism_plugin__')

function validateMainPath(main: string): string | null {
  if (path.isAbsolute(main)) return `main 必须是相对路径（相对插件目录），不能是绝对路径：${main}`
  // 显式查一次 `..` 段：即使 resolve 之后仍落在目录内（如 `cache/../index.cjs`），
  // 也不接受 —— 允许一次就等于允许一万次，而正常插件没有任何理由写 `..`。
  if (main.split(/[\\/]/).includes('..')) return `main 出现越界路径段（..）：${main}`
  const resolved = path.resolve(VIRTUAL_PLUGIN_DIR, main)
  if (!resolved.startsWith(VIRTUAL_PLUGIN_DIR + path.sep)) {
    return `main 解析后越界到插件目录之外：${main}`
  }
  if (path.extname(main).toLowerCase() !== '.cjs') {
    return `main 必须是 CommonJS 入口（.cjs 结尾）：${main}。Electron 33 的 vm 不支持 ESM，.js / .mjs / .ts 一律拒绝（REQ-11.6）`
  }
  return null
}

/** 校验单个控件贡献点（readerTools / panels）。只校验宿主真的会用到的字段。 */
function validateToolContribution(
  raw: unknown,
  field: string,
  seen: Set<string>,
): string | null {
  if (!isRecord(raw)) return `contributes.${field} 的每一项都必须是对象`
  const id = raw['id']
  if (typeof id !== 'string' || id.trim().length === 0) return `contributes.${field} 缺 id`
  if (seen.has(id)) return `contributes 里 id「${id}」在本插件内不唯一（${field}）`
  seen.add(id)
  if (!isLocalizedText(raw['title'])) return `contributes.${field}「${id}」缺 title 文案`
  if (typeof raw['command'] !== 'string' || raw['command'].trim().length === 0) {
    return `contributes.${field}「${id}」缺 command（点击后要回传到沙箱的命令 id）`
  }
  return null
}

/** 校验设置项：id（这里叫 key）唯一、`default` 必填。 */
function validateSettingSchema(raw: unknown, seen: Set<string>): string | null {
  if (!isRecord(raw)) return 'contributes.settings 的每一项都必须是对象'
  const key = raw['key']
  if (typeof key !== 'string' || key.trim().length === 0) return 'contributes.settings 缺 key'
  if (seen.has(key)) return `contributes 里 id「${key}」在本插件内不唯一（settings）`
  seen.add(key)
  if (!isLocalizedText(raw['title'])) return `设置项「${key}」缺 title 文案`
  if (typeof raw['group'] !== 'string' || raw['group'].trim().length === 0) {
    return `设置项「${key}」缺 group（它决定这一项渲染在哪一节）`
  }
  // `default` 必须**存在**（值可以是 null，但不能没有键）：缺省值缺失会让设置页渲染出空控件。
  if (!Object.prototype.hasOwnProperty.call(raw, 'default')) {
    return `设置项「${key}」缺 default（没有默认值就无从决定"未设置时"的行为）`
  }
  const type = raw['type']
  if (type !== 'number' && type !== 'boolean' && type !== 'string' && type !== 'select') {
    return `设置项「${key}」的 type 不合法：${describe(type)}`
  }
  if (type === 'select') {
    const options = raw['options']
    if (!Array.isArray(options) || options.length === 0) {
      return `设置项「${key}」是 select，但缺少 options`
    }
  }
  return null
}

/** 订阅源声明：只校验宿主真正会用的字段；id 冲突在 manager 汇总时处理。 */
function validateCatalogContribution(raw: unknown, seen: Set<string>): string | null {
  if (!isRecord(raw)) return 'contributes.catalogs 的每一项都必须是对象'
  const kind = raw['kind']
  if (typeof kind !== 'string' || !(CATALOG_KINDS as readonly string[]).includes(kind)) {
    return `contributes.catalogs 的 kind 必须是 ${CATALOG_KINDS.join(' / ')} 之一，实际为 ${describe(kind)}`
  }
  if (seen.has(kind)) return `contributes.catalogs 里 kind「${kind}」在本插件内重复`
  seen.add(kind)
  if (!isLocalizedText(raw['title'])) return `订阅源「${kind}」缺 title 文案`
  const auth = raw['auth']
  if (typeof auth !== 'string' || !(CATALOG_AUTHS as readonly string[]).includes(auth)) {
    return `订阅源「${kind}」的 auth 必须是 ${CATALOG_AUTHS.join(' / ')} 之一：${describe(auth)}`
  }
  if (raw['urlHint'] !== undefined && (typeof raw['urlHint'] !== 'string' || raw['urlHint'].length > 300)) {
    return `订阅源「${kind}」的 urlHint 必须是不超过 300 字的字符串`
  }
  if (
    raw['defaultPath'] !== undefined &&
    (typeof raw['defaultPath'] !== 'string' || !raw['defaultPath'].startsWith('/') || raw['defaultPath'].length > 120)
  ) {
    return `订阅源「${kind}」的 defaultPath 必须是以 / 开头的短路径`
  }
  if (raw['keyParam'] !== undefined && (typeof raw['keyParam'] !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(raw['keyParam']))) {
    return `订阅源「${kind}」的 keyParam 不合法`
  }
  if (raw['supportsSearch'] !== undefined && typeof raw['supportsSearch'] !== 'boolean') {
    return `订阅源「${kind}」的 supportsSearch 必须是布尔值`
  }
  return null
}

/**
 * 校验并归一化一份 manifest。
 *
 * `dirName` 是插件所在**目录名**（不是路径）。目录名与 id 必须一致（REQ-11.1）：
 * 否则「用户改了目录名」会让配置、缓存、权限授权记录全部指向一个不存在/错位的 id。
 */
export function validateManifest(raw: unknown, dirName: string): ManifestValidation {
  if (!isRecord(raw)) return { ok: false, reason: `plugin.json 顶层必须是对象，实际为 ${describe(raw)}` }

  // ── ① id 合法且 === 目录名 ──────────────────────────────────────────────
  const id = raw['id']
  if (typeof id !== 'string' || !PLUGIN_ID_PATTERN.test(id)) {
    return {
      ok: false,
      reason: `插件 id 不合法（要求小写字母或数字开头、仅含 a-z 0-9 . -、长度 2~64）：${describe(id)}`,
    }
  }
  if (id !== dirName) {
    return {
      ok: false,
      reason: `插件 id「${id}」与所在目录名「${dirName}」不一致（REQ-11.1：目录名必须 === id）`,
    }
  }

  // ── name / version：没法展示、没法比对版本的插件不该被加载 ──────────────
  if (!isLocalizedText(raw['name'])) {
    return {
      ok: false,
      reason: '插件 name 至少需要一种语言的文案，例如 { "zh-Hans": "查重" }',
    }
  }
  const version = raw['version']
  if (typeof version !== 'string' || version.trim().length === 0) {
    return { ok: false, reason: `插件 version 必须是非空字符串（semver，如 1.0.0）：${describe(version)}` }
  }

  // ── ② apiVersion 在宿主支持区间内 ──────────────────────────────────────
  const apiVersion = raw['apiVersion']
  if (typeof apiVersion !== 'number' || !Number.isInteger(apiVersion)) {
    return { ok: false, reason: `apiVersion 必须是整数：${describe(apiVersion)}` }
  }
  if (apiVersion > PLUGIN_API_VERSION) {
    return {
      ok: false,
      reason: `apiVersion 过高：需要插件 API v${apiVersion}，当前应用支持 v${PLUGIN_API_VERSION}（请升级应用或改用旧版插件）`,
    }
  }
  if (apiVersion < MIN_PLUGIN_API_VERSION) {
    return {
      ok: false,
      reason: `apiVersion 过低：需要插件 API v${apiVersion}，当前应用最低支持 v${MIN_PLUGIN_API_VERSION}（请升级插件）`,
    }
  }

  // ── ③ type ∈ {comic, novel, catalog, theme} ──────────────────────────
  const type = raw['type']
  if (type !== 'comic' && type !== 'novel' && type !== 'catalog' && type !== 'theme') {
    return {
      ok: false,
      reason: `插件 type 必须是 'comic'、'novel'、'catalog' 或 'theme'（决定 UI 挂载点），实际为 ${describe(type)}`,
    }
  }

  // ── ④ main 相对路径、不越界、必须是 .cjs ───────────────────────────────
  const main = raw['main']
  if (typeof main !== 'string' || main.trim().length === 0) {
    return { ok: false, reason: `插件 main 必须是插件目录内的相对路径（如 index.cjs）：${describe(main)}` }
  }
  const mainProblem = validateMainPath(main)
  if (mainProblem !== null) return { ok: false, reason: mainProblem }

  // ── ⑤ permissions 全在白名单内（缺省 = 仅 library.read）───────────────
  const rawPermissions = raw['permissions']
  let permissions: PluginPermission[]
  if (rawPermissions === undefined || rawPermissions === null) {
    permissions = ['library.read']
  } else if (!Array.isArray(rawPermissions)) {
    return { ok: false, reason: `permissions 必须是字符串数组：${describe(rawPermissions)}` }
  } else {
    const collected: PluginPermission[] = []
    for (const item of rawPermissions) {
      if (!isPluginPermission(item)) {
        return {
          ok: false,
          reason: `permissions 里出现未知权限 ${describe(item)}：未知权限一律拒绝加载，不做静默忽略（REQ-11.2 ⑤）`,
        }
      }
      // 去重但不改顺序：manifest 里重复声明是作者笔误，没必要因此拒绝加载
      if (!collected.includes(item)) collected.push(item)
    }
    permissions = collected
  }

  // ── ⑥ contributes 里所有 id 本插件内唯一 + settings[].default 必填 ─────
  const contributesRaw = raw['contributes']
  let contributes: PluginManifest['contributes']
  if (contributesRaw !== undefined) {
    if (!isRecord(contributesRaw)) {
      return { ok: false, reason: `contributes 必须是对象：${describe(contributesRaw)}` }
    }
    const seen = new Set<string>()
    // 订阅源的 kind 是协议标识，不是 UI 贡献点 id；单独一套集合，避免插件把
    // 设置项命名为 "opds" 时被误判成与订阅源冲突。
    const catalogSeen = new Set<string>()

    const readerTools: PluginReaderToolContribution[] = []
    const rawTools = contributesRaw['readerTools']
    if (rawTools !== undefined) {
      if (!Array.isArray(rawTools)) return { ok: false, reason: 'contributes.readerTools 必须是数组' }
      for (const item of rawTools) {
        const problem = validateToolContribution(item, 'readerTools', seen)
        if (problem !== null) return { ok: false, reason: problem }
        const record = item as Record<string, unknown>
        const placement = record['placement']
        if (placement !== 'footer' && placement !== 'header') {
          return {
            ok: false,
            reason: `contributes.readerTools「${String(record['id'])}」的 placement 必须是 footer 或 header：${describe(placement)}`,
          }
        }
        readerTools.push({
          id: String(record['id']),
          title: record['title'] as LocalizedText,
          ...(typeof record['icon'] === 'string' ? { icon: record['icon'] } : {}),
          command: String(record['command']),
          placement,
        })
      }
    }

    const panels: PluginPanelContribution[] = []
    const rawPanels = contributesRaw['panels']
    if (rawPanels !== undefined) {
      if (!Array.isArray(rawPanels)) return { ok: false, reason: 'contributes.panels 必须是数组' }
      for (const item of rawPanels) {
        const problem = validateToolContribution(item, 'panels', seen)
        if (problem !== null) return { ok: false, reason: problem }
        const record = item as Record<string, unknown>
        const placement = record['placement']
        if (placement !== 'shelf-right' && placement !== 'reader') {
          return {
            ok: false,
            reason: `contributes.panels「${String(record['id'])}」的 placement 必须是 shelf-right 或 reader：${describe(placement)}`,
          }
        }
        panels.push({
          id: String(record['id']),
          title: record['title'] as LocalizedText,
          placement,
          command: String(record['command']),
        })
      }
    }

    const settings: PluginSettingSchema[] = []
    const rawSettings = contributesRaw['settings']
    if (rawSettings !== undefined) {
      if (!Array.isArray(rawSettings)) return { ok: false, reason: 'contributes.settings 必须是数组' }
      for (const item of rawSettings) {
        const problem = validateSettingSchema(item, seen)
        if (problem !== null) return { ok: false, reason: problem }
        settings.push(item as unknown as PluginSettingSchema)
      }
    }

    const settingsGroups: PluginSettingsGroup[] = []
    const rawGroups = contributesRaw['settingsGroups']
    if (rawGroups !== undefined) {
      if (!Array.isArray(rawGroups)) return { ok: false, reason: 'contributes.settingsGroups 必须是数组' }
      for (const item of rawGroups) {
        if (!isRecord(item)) return { ok: false, reason: 'contributes.settingsGroups 的每一项都必须是对象' }
        const groupId = item['id']
        if (typeof groupId !== 'string' || groupId.trim().length === 0) {
          return { ok: false, reason: 'contributes.settingsGroups 缺 id' }
        }
        if (seen.has(groupId)) {
          return { ok: false, reason: `contributes 里 id「${groupId}」在本插件内不唯一（settingsGroups）` }
        }
        seen.add(groupId)
        if (!isLocalizedText(item['title'])) {
          return { ok: false, reason: `contributes.settingsGroups「${groupId}」缺 title 文案` }
        }
        settingsGroups.push(item as unknown as PluginSettingsGroup)
      }
    }

    const catalogs: PluginCatalogContribution[] = []
    const rawCatalogs = contributesRaw['catalogs']
    if (rawCatalogs !== undefined) {
      if (!Array.isArray(rawCatalogs)) return { ok: false, reason: 'contributes.catalogs 必须是数组' }
      for (const item of rawCatalogs) {
        const problem = validateCatalogContribution(item, catalogSeen)
        if (problem !== null) return { ok: false, reason: problem }
        const record = item as Record<string, unknown>
        catalogs.push({
          kind: record['kind'] as PluginCatalogKind,
          title: record['title'] as LocalizedText,
          ...(isLocalizedText(record['description']) ? { description: record['description'] } : {}),
          ...(typeof record['urlHint'] === 'string' ? { urlHint: record['urlHint'] } : {}),
          ...(typeof record['defaultPath'] === 'string' ? { defaultPath: record['defaultPath'] } : {}),
          auth: record['auth'] as PluginCatalogAuth,
          ...(typeof record['keyParam'] === 'string' ? { keyParam: record['keyParam'] } : {}),
          ...(typeof record['supportsSearch'] === 'boolean' ? { supportsSearch: record['supportsSearch'] } : {}),
        })
      }
    }

    const themes: PluginTheme[] = []
    const rawThemes = contributesRaw['themes']
    if (rawThemes !== undefined) {
      if (!Array.isArray(rawThemes)) return { ok: false, reason: 'contributes.themes 必须是数组' }
      for (const item of rawThemes) {
        if (!isRecord(item)) return { ok: false, reason: 'contributes.themes 的每一项都必须是对象' }
        const themeId = item['id']
        if (typeof themeId !== 'string' || themeId.trim().length === 0) {
          return { ok: false, reason: 'contributes.themes 缺 id' }
        }
        if (seen.has(themeId)) {
          return { ok: false, reason: `contributes 里 id「${themeId}」在本插件内不唯一（themes）` }
        }
        seen.add(themeId)
        if (!isLocalizedText(item['name'])) {
          return { ok: false, reason: `contributes.themes「${themeId}」缺 name 文案` }
        }
        const base = item['base']
        if (base !== 'light' && base !== 'dark' && base !== 'black') {
          return {
            ok: false,
            reason: `contributes.themes「${themeId}」的 base 必须是 light / dark / black：${describe(base)}`,
          }
        }
        // 令牌清洗：未知名字与非法值丢弃而不是拒绝加载 —— 主题是显示层的东西，
        // 一个拼错的颜色不该让整个插件（连同它的其它主题）进不了列表。
        const tokens = normalizeThemeTokens(item['tokens'])
        // 底纹开关同理：只认 'memphis' / 'none'，写别的当没写（保留内置底纹）
        const decor = item['decor']
        // 风格与结构：同样「写错当没写」—— 主题点名了宿主没实现的变体，
        // 代价只是回落内置那套，不该让整个插件进不了列表。
        const style = normalizeThemeStyle(item['style'])
        const layout = normalizeThemeLayout(item['layout'])
        themes.push({
          id: themeId,
          name: item['name'] as unknown as PluginTheme['name'],
          ...(isLocalizedText(item['description'])
            ? { description: item['description'] as unknown as PluginTheme['description'] }
            : {}),
          base,
          ...(decor === 'none' || decor === 'memphis' ? { decor } : {}),
          tokens,
          ...(style !== undefined ? { style } : {}),
          ...(layout !== undefined ? { layout } : {}),
        })
      }
    }

    contributes = {
      ...(readerTools.length > 0 ? { readerTools } : {}),
      ...(panels.length > 0 ? { panels } : {}),
      ...(settings.length > 0 ? { settings } : {}),
      ...(settingsGroups.length > 0 ? { settingsGroups } : {}),
      ...(catalogs.length > 0 ? { catalogs } : {}),
      ...(themes.length > 0 ? { themes } : {}),
    }
  }

  // catalog 类型不能只挂个空壳：没有来源声明，目录弹窗就没有任何可选项。
  // 这里放在 contributes 解析之后统一判，连「整个 contributes 缺失」也一起拒掉。
  if (type === 'catalog' && (contributes?.catalogs?.length ?? 0) === 0) {
    return { ok: false, reason: `catalog 插件必须在 contributes.catalogs 里至少声明一个订阅源` }
  }

  // theme 类型同理：没有主题声明的主题插件在设置页里就是一行点不出效果的空壳。
  if (type === 'theme' && (contributes?.themes?.length ?? 0) === 0) {
    return { ok: false, reason: `theme 插件必须在 contributes.themes 里至少声明一个主题` }
  }

  // 归一化输出：只带白名单字段。原始对象不再往下传 —— 免得调用方顺手读了个没校验的字段。
  const manifest: PluginManifest = {
    id,
    name: raw['name'] as LocalizedText,
    version: version.trim(),
    apiVersion,
    type,
    ...(isLocalizedText(raw['description']) ? { description: raw['description'] } : {}),
    ...(typeof raw['author'] === 'string' && raw['author'].trim().length > 0
      ? { author: raw['author'].trim() }
      : {}),
    ...(typeof raw['icon'] === 'string' && raw['icon'].trim().length > 0
      ? { icon: raw['icon'].trim() }
      : {}),
    main,
    ...(typeof raw['ui'] === 'string' ? { ui: raw['ui'] } : {}),
    ...(typeof raw['docs'] === 'string' ? { docs: raw['docs'] } : {}),
    permissions,
    ...(contributes !== undefined ? { contributes } : {}),
  }

  return { ok: true, manifest }
}
