/**
 * 插件管理器：加载、启停、设置、授权、日志、命令分发。
 *
 * 为什么这些职责都收在一个类里：它们共享同一份「插件运行时状态」（实例 / 配置 / 日志 /
 * 授权），拆开会立刻需要互相回调，最后又糊成一团。但它**不碰 electron** ——
 * 宿主能力（nativeImage / 协议 / IPC）由外部注入，这样管理器本身可以在纯 Node 里被断言。
 *
 * 状态分三份、各归各的文件（这是刻意的）：
 *  - `<插件目录>/config.json`  插件私有设置（REQ-11.14），插件 A 的设置对 B 不可见；
 *  - `<plugins 根>/plugin-state.json`  宿主侧状态（启用 / 信任确认 / 权限决定）；
 *  - 内存里的日志环形缓冲  重启即清空 —— 日志是排障用的，不值得为它引入落盘与轮转。
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import type {
  LocalizedText,
  PluginCatalogSource,
  PluginConfigValue,
  PluginDetail,
  PluginErrorCode,
  PluginInvokeResult,
  PluginListItem,
  PluginLogEntry,
  PluginManifest,
  PluginPermission,
  PluginPermissionState,
  PluginSettingSchema,
  PluginSettingValue,
  PluginStatus,
} from '../../shared/pluginApi'
import type { PluginThemeEntry } from '../../shared/pluginApi/theme'
import { PLUGIN_PERMISSIONS } from './manifest'
import { scanPlugins, type PluginRecord } from './registry'
import { loadD1Module, PluginHostError, PluginPermissionError, type PluginModuleInstance } from './sandbox'
import { pluginConfigPath, pluginStatePath } from './paths'

/** 每个插件保留的日志条数。够看一次"刚才发生了什么"，又不会给长会话攒出内存泄漏。 */
const MAX_LOG_ENTRIES = 200

/**
 * 声明即视为已授权的权限。
 *
 * 判据是「这条权限能不能伤到用户数据」：
 *  - 读类（library.read / hash.read / fs.read:self / image.decode/encode）只读；
 *  - `fs.write:self` 只能写插件自己的目录（路径已过 resolveInside），最坏后果是插件把自己弄坏；
 *  - 反过来 `library.write`（删书）、`net.fetch`（外发数据）、`worker.spawn`（起子进程）
 *    必须由用户在权限面板里明确点同意（REQ-13.3 / REQ-13.8）。
 */
const AUTO_GRANTED_PERMISSIONS: readonly PluginPermission[] = [
  'library.read',
  'hash.read',
  'fs.read:self',
  'fs.write:self',
  'image.decode',
  'image.encode',
]

type PermissionDecision = 'allow' | 'deny'

/** `plugin-state.json` 的单条记录。 */
interface PluginStateEntry {
  enabled: boolean
  trustAcknowledged: boolean
  grants: Record<string, PermissionDecision>
}

type PluginStateFile = Record<string, PluginStateEntry>

/** 一个插件的内存运行时。`record` 是磁盘事实，其余是本进程内可变的状态。 */
interface PluginRuntime {
  record: PluginRecord
  status: PluginStatus
  error: string | null
  instance: PluginModuleInstance | null
  dispose: (() => void) | null
  config: Record<string, PluginConfigValue>
  logs: PluginLogEntry[]
}

export interface PluginManagerOptions {
  /** 插件根目录（`<数据目录>/plugins`）。每个子目录是一个插件。 */
  pluginsRoot: string
  /** 数据根目录（仅用于日志与将来可能的路径展示）。 */
  dataDir: string
  /**
   * 宿主能力工厂。**由主进程装配层注入**（apiBridge.ts，它 import electron）。
   *
   * 为什么注入而不是 import：本文件必须保持零 electron，否则「用纯 Node 断言插件管理逻辑」
   * 这件事就做不到了。同时 apiBridge 需要 manager 才能实现 settings/权限，两者是双向依赖，
   * 注入是唯一不会变成循环 import 的写法。
   */
  createApi: (record: PluginRecord, manager: PluginManager) => unknown
  /**
   * 单次命令调用的等待上限（毫秒），默认 30s。
   *
   * 只覆盖「命令返回了一个永远不 resolve 的 Promise」这类异步悬挂；
   * 同步死循环仍会卡住主进程（vm 的 timeout 只作用于顶层脚本执行），
   * 见 apiBridge 与设置页的风险提示。测试用短超时注入。
   */
  commandTimeoutMs?: number
}

/** 统一取可读 message（跨 realm 的错误没有 `instanceof Error`）。 */
function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.length > 0) return message
  }
  return String(error)
}

/** 设置项的值清洗。规则与 PRD 的控件语义一一对应，任何不合法的输入都抛可读错误。 */
function coerceSettingValue(schema: PluginSettingSchema, value: unknown): PluginConfigValue {
  switch (schema.type) {
    case 'number': {
      const numeric = typeof value === 'number' ? value : Number(value)
      if (!Number.isFinite(numeric)) {
        throw new PluginHostError('invalid', `设置项「${schema.key}」需要数字，收到 ${String(value)}`)
      }
      let next = numeric
      if (schema.min !== undefined) next = Math.max(schema.min, next)
      if (schema.max !== undefined) next = Math.min(schema.max, next)
      // 吸附到 step：滑杆与步进器给出的值可能带小数误差，不吸附会让"137%"变成"137.00000001%"
      const step = schema.step !== undefined && schema.step > 0 ? schema.step : 1
      const base = schema.min ?? 0
      next = base + Math.round((next - base) / step) * step
      const precision = schema.precision !== undefined && schema.precision >= 0 ? Math.round(schema.precision) : 0
      next = Number(next.toFixed(precision))
      // 吸附之后可能越界（例如 min=0.5 step=1 时 0.9 会吸到 0.5 或 1.5），再夹一次
      if (schema.min !== undefined && next < schema.min) next = schema.min
      if (schema.max !== undefined && next > schema.max) next = schema.max
      return next
    }
    case 'boolean': {
      if (value === true || value === 'true' || value === 1 || value === '1') return true
      if (value === false || value === 'false' || value === 0 || value === '0' || value === null || value === undefined) {
        return false
      }
      throw new PluginHostError('invalid', `设置项「${schema.key}」需要布尔值，收到 ${String(value)}`)
    }
    case 'select': {
      const options = schema.options ?? []
      const text = typeof value === 'string' ? value : String(value)
      const hit = options.find((option) => option.value === text)
      if (hit === undefined) {
        throw new PluginHostError(
          'invalid',
          `设置项「${schema.key}」只接受 ${options.map((option) => option.value).join(' / ')}，收到 ${text}`,
        )
      }
      return hit.value
    }
    case 'string': {
      if (typeof value !== 'string') {
        throw new PluginHostError('invalid', `设置项「${schema.key}」需要字符串，收到 ${String(value)}`)
      }
      const maxLength = schema.maxLength !== undefined && schema.maxLength > 0 ? schema.maxLength : undefined
      // 超长直接截断而不是报错：用户粘贴一长串时"截断并保存"比"弹错误要求他删"顺手得多
      return maxLength === undefined ? value : value.slice(0, maxLength)
    }
    default:
      throw new PluginHostError('invalid', `设置项「${schema.key}」的 type 未实现`)
  }
}

/** 宽松版清洗：读配置时坏值不能把插件打死，返回 null 表示"忽略这个值，用默认"。 */
function tryCoerceSettingValue(schema: PluginSettingSchema, value: unknown): PluginConfigValue | null {
  try {
    return coerceSettingValue(schema, value)
  } catch {
    return null
  }
}

/**
 * 插件管理器。
 *
 * 生命周期：`init()` → （用户操作：setEnabled / setSetting / grant / invoke）→ `disposeAll()`。
 * 所有方法都必须**容错**：任何一个插件出问题只影响它自己，不能让管理器抛异常给 IPC 层。
 */
export class PluginManager {
  private readonly pluginsRoot: string
  private readonly dataDir: string
  private readonly createApi: (record: PluginRecord, manager: PluginManager) => unknown
  private readonly commandTimeoutMs: number

  private state: PluginStateFile = {}
  private readonly runtimes = new Map<string, PluginRuntime>()
  private initialized = false

  constructor(options: PluginManagerOptions) {
    this.pluginsRoot = options.pluginsRoot
    this.dataDir = options.dataDir
    this.createApi = options.createApi
    // 夹到 [50ms, 2min]：太小会把正常算图误杀，太大等于没有上限
    this.commandTimeoutMs = Math.min(120_000, Math.max(50, options.commandTimeoutMs ?? 30_000))
  }

  // ── 生命周期 ────────────────────────────────────────────────────────────

  /**
   * 加载全部插件。
   *
   * 绝不抛异常：宿主装配层即使整体降级，也应该是「插件列表为空」而不是「应用起不来」。
   * 内部每个插件的失败都落在自己的 `status/error` 上（REQ-11.8 ①）。
   */
  async init(): Promise<void> {
    this.disposeAll()
    this.runtimes.clear()

    try {
      fs.mkdirSync(this.pluginsRoot, { recursive: true })
    } catch (error) {
      console.warn(`[plugin] 无法创建插件目录 ${this.pluginsRoot}：${messageOf(error)}`)
    }

    this.state = this.loadState()
    const records = scanPlugins([this.pluginsRoot])
    console.info(`[plugin] 扫描到 ${records.length} 个插件目录（${this.dataDir}）`)

    for (const record of records) {
      const runtime: PluginRuntime = {
        record,
        status: record.status,
        error: record.error,
        instance: null,
        dispose: null,
        config: this.loadConfig(record),
        logs: [],
      }
      this.runtimes.set(record.id, runtime)

      // 清单就坏的插件不再尝试跑：它的 main/contributes 都不可信
      if (record.status !== 'active') continue
      if (!this.isEnabled(record.id)) {
        runtime.status = 'disabled'
        continue
      }
      await this.activate(runtime)
    }

    this.initialized = true
  }

  /** 重新扫描并重建全部实例（REQ-11.13「重新加载插件」；书架状态由渲染层自己保住）。 */
  async reload(): Promise<PluginListItem[]> {
    await this.init()
    return this.list()
  }

  /** 卸载全部实例（应用退出时调用）。只做释放，不写状态。 */
  disposeAll(): void {
    for (const runtime of this.runtimes.values()) {
      this.releaseInstance(runtime)
    }
  }

  // ── 查询 ────────────────────────────────────────────────────────────────

  list(): PluginListItem[] {
    if (!this.initialized && this.runtimes.size === 0) return []
    const items: PluginListItem[] = []
    for (const runtime of this.runtimes.values()) items.push(this.toListItem(runtime))
    return items
  }

  detail(id: string): PluginDetail | null {
    const runtime = this.runtimes.get(id)
    if (runtime === undefined) return null
    return this.toDetail(runtime)
  }

  /**
   * 当前启用中的订阅源声明。
   *
   * 只取 `status === 'active'` 的 catalog 插件：禁用/加载失败时目录弹窗不再提供
   * 该来源，但已有目录记录仍可浏览（兼容用户临时停用插件）。
   * 同 kind 冲突时按插件 id 排序取第一个，并在日志里明确指出被忽略者，
   * 不做静默覆盖。
   */
  catalogSources(): PluginCatalogSource[] {
    const out: PluginCatalogSource[] = []
    const owners = new Map<string, string>()
    const runtimes = [...this.runtimes.values()]
      .filter((runtime) => runtime.status === 'active' && runtime.record.manifest.type === 'catalog')
      .sort((left, right) => (left.record.id < right.record.id ? -1 : left.record.id > right.record.id ? 1 : 0))
    for (const runtime of runtimes) {
      const manifest = runtime.record.manifest
      for (const catalog of manifest.contributes?.catalogs ?? []) {
        const existing = owners.get(catalog.kind)
        if (existing !== undefined) {
          this.log(manifest.id, 'warn', `订阅源 ${catalog.kind} 已被插件 ${existing} 声明，本次忽略`)
          continue
        }
        owners.set(catalog.kind, manifest.id)
        out.push({
          ...catalog,
          pluginId: manifest.id,
          pluginName: manifest.name,
        })
      }
    }
    return out
  }

  /**
   * 当前启用中的主题声明（设置页「外观 → 主题」用）。
   *
   * 只列 `status === 'active'` 的 theme 插件。与订阅源不同，这里**不去重**：
   * 两个插件各自提供同名主题也能共存 —— 设置里存的是 `pluginId::themeId`，
   * 天然区分来源，用户看到的是两组选项而不是被悄悄吃掉一组。
   */
  themes(): PluginThemeEntry[] {
    const out: PluginThemeEntry[] = []
    const runtimes = [...this.runtimes.values()]
      .filter((runtime) => runtime.status === 'active' && runtime.record.manifest.type === 'theme')
      .sort((left, right) => (left.record.id < right.record.id ? -1 : left.record.id > right.record.id ? 1 : 0))
    for (const runtime of runtimes) {
      const manifest = runtime.record.manifest
      for (const theme of manifest.contributes?.themes ?? []) {
        out.push({ ...theme, pluginId: manifest.id, pluginName: manifest.name })
      }
    }
    return out
  }

  // ── 启停 ────────────────────────────────────────────────────────────────

  /**
   * 启用 / 禁用（REQ-11.11：**无需重启**）。
   *
   * 立即 activate / deactivate：用户点开关的那一刻，面板与工具条就该跟着出现或消失。
   */
  async setEnabled(id: string, enabled: boolean): Promise<PluginDetail | null> {
    const runtime = this.runtimes.get(id)
    if (runtime === undefined) return null

    this.mutateState(id, (entry) => {
      entry.enabled = enabled
    })

    if (runtime.record.status !== 'active') {
      // 清单坏掉的插件不因为"被启用"就变成可用，但用户仍能看到 failed 原因
      return this.detail(id)
    }

    if (enabled) {
      await this.activate(runtime)
    } else {
      await this.deactivate(runtime)
      runtime.status = 'disabled'
      runtime.error = null
    }
    return this.detail(id)
  }

  // ── 设置 ────────────────────────────────────────────────────────────────

  /** 改一项插件私有设置。写 `config.json`，不碰宿主 settings.json（REQ-11.14）。 */
  async setSetting(id: string, key: string, value: PluginConfigValue): Promise<PluginDetail | null> {
    const runtime = this.runtimes.get(id)
    if (runtime === undefined) return null
    this.applySetting(runtime, key, value)
    return this.detail(id)
  }

  /** 供 apiBridge 使用的同步版本（插件在沙箱里调用 api.settings.set）。 */
  setSettingValue(id: string, key: string, value: unknown): void {
    const runtime = this.runtimes.get(id)
    if (runtime === undefined) throw new PluginHostError('not-found', `插件「${id}」未加载`)
    this.applySetting(runtime, key, value)
  }

  /** 取当前生效的设置值（缺省回落 schema 默认）。供 apiBridge 的 `api.settings.get` 用。 */
  settingValue(id: string, key: string): PluginConfigValue | null {
    const runtime = this.runtimes.get(id)
    if (runtime === undefined) return null
    const schema = this.settingSchemaOf(runtime.record.manifest, key)
    if (schema === undefined) return null
    const current = runtime.config[key]
    return current === undefined ? schema.default : current
  }

  /** 取整份设置快照（`api.settings.get()` 不带 key 时用）。 */
  settingSnapshot(id: string): Record<string, PluginConfigValue> {
    const runtime = this.runtimes.get(id)
    if (runtime === undefined) return {}
    return { ...runtime.config }
  }

  // ── 权限 ────────────────────────────────────────────────────────────────

  /** 用户在权限面板里的决定（allow / deny）。写 `plugin-state.json`。 */
  grant(id: string, permission: PluginPermission, decision: 'allow' | 'deny'): PluginDetail | null {
    const runtime = this.runtimes.get(id)
    if (runtime === undefined) return null
    if (!(PLUGIN_PERMISSIONS as readonly string[]).includes(permission)) {
      throw new PluginHostError('invalid', `未知权限：${String(permission)}`)
    }
    this.mutateState(id, (entry) => {
      entry.grants[permission] = decision
    })
    return this.detail(id)
  }

  /** 是否已授权。`deny` 之后即使 manifest 声明了也永远不通过（REQ-13.3 的「永久拒绝」）。 */
  isPermissionGranted(id: string, permission: PluginPermission): boolean {
    const decision = this.state[id]?.grants[permission]
    if (decision === 'deny') return false
    if (decision === 'allow') return true
    return (AUTO_GRANTED_PERMISSIONS as readonly string[]).includes(permission)
  }

  /**
   * 权限闸门：未授权直接抛 `PluginPermissionError`（REQ-13.2：不静默失败、不假装成功）。
   * apiBridge 的每个受控方法第一行都调它。
   */
  requirePermission(id: string, permission: PluginPermission): void {
    if (this.isPermissionGranted(id, permission)) return
    throw new PluginPermissionError(permission)
  }

  /** 用户点了「我记住了」：信任声明只弹一次（REQ-11.19）。 */
  acknowledgeTrust(id: string): PluginDetail | null {
    const runtime = this.runtimes.get(id)
    if (runtime === undefined) return null
    this.mutateState(id, (entry) => {
      entry.trustAcknowledged = true
    })
    return this.detail(id)
  }

  // ── 日志 ────────────────────────────────────────────────────────────────

  /** 追加一条日志。环形缓冲：满了从最旧的丢，绝不会因为日志把内存吃光。 */
  log(id: string, level: PluginLogEntry['level'], message: string): void {
    const runtime = this.runtimes.get(id)
    if (runtime === undefined) {
      // 插件还没进 runtimes（例如扫描阶段的日志）就打到主进程，别丢
      console.info(`[plugin:${id}] ${message}`)
      return
    }
    runtime.logs.push({ at: Date.now(), level, message })
    if (runtime.logs.length > MAX_LOG_ENTRIES) runtime.logs.splice(0, runtime.logs.length - MAX_LOG_ENTRIES)
  }

  // ── 命令 ────────────────────────────────────────────────────────────────

  /**
   * 分发一次命令调用。
   *
   * 用「结果对象」而不是抛异常：调用方是渲染层，它需要区分「插件不存在 / 被禁用 / 没这个命令 /
   * 插件炸了 / 超时 / 没权限」这六种情况来做不同的界面反馈（REQ-12.19 的回落原图也依赖它）。
   */
  async invoke(id: string, command: string, payload: unknown): Promise<PluginInvokeResult> {
    const runtime = this.runtimes.get(id)
    if (runtime === undefined) {
      return { ok: false, code: 'not-found', error: `插件「${id}」不存在或尚未加载` }
    }
    if (runtime.status === 'disabled') {
      return { ok: false, code: 'disabled', error: `插件「${this.displayName(runtime.record.manifest)}」已被禁用` }
    }
    const instance = runtime.instance
    if (instance === null) {
      return {
        ok: false,
        code: 'not-found',
        error: `插件「${this.displayName(runtime.record.manifest)}」未加载${runtime.error === null ? '' : `：${runtime.error}`}`,
      }
    }
    const fn = instance.commands?.[command]
    if (fn === undefined) {
      return { ok: false, code: 'not-found', error: `插件「${id}」没有命令「${command}」` }
    }

    /*
     * 带超时等结果。插件命令是宿主进程里的第三方代码：
     * 返回一个永远不 resolve 的 Promise（等网络、等锁、单纯忘了 resolve）
     * 会让 IPC 调用方无限挂着、界面上「处理中」永远转圈。
     * Promise.race 只能兜住异步悬挂；同步 `while(true)` 仍会阻塞主线程，
     * 因此设置页同时写明这条限制（见 plugins.trust.blocking-note）。
     */
    let timer: NodeJS.Timeout | null = null
    try {
      const result = await Promise.race([
        Promise.resolve().then(() => fn(payload)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(
              new PluginHostError(
                'timeout',
                `插件「${this.displayName(runtime.record.manifest)}」的命令 ${command} 超过 ${Math.round(
                  this.commandTimeoutMs / 1000
                )} 秒未返回，已停止等待`
              )
            )
          }, this.commandTimeoutMs)
          // 不能 unref：没有其它活动句柄时 Node 会直接退出（顶层 await 悬挂），
          // 超时定时器本身必须把事件循环撑到它触发。
        })
      ])
      return { ok: true, result }
    } catch (error) {
      const code: PluginErrorCode = error instanceof PluginHostError ? error.code : 'threw'
      const message = messageOf(error)
      this.log(id, 'error', `命令 ${command} 失败：${message}`)
      return { ok: false, code, error: message }
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  // ── 内部：加载 / 卸载 ───────────────────────────────────────────────────

  /** 加载并激活一个插件。任何失败都落在 runtime 上，不抛。 */
  private async activate(runtime: PluginRuntime): Promise<void> {
    this.releaseInstance(runtime)
    const manifest = runtime.record.manifest

    const mainPath = path.resolve(runtime.record.dir, manifest.main)
    let code: string
    try {
      code = fs.readFileSync(mainPath, 'utf8')
    } catch (error) {
      runtime.status = 'failed'
      runtime.error = `读取插件入口失败（${manifest.main}）：${messageOf(error)}`
      this.log(manifest.id, 'error', runtime.error)
      return
    }

    const api = this.createApi(runtime.record, this)
    try {
      const loaded = loadD1Module({
        code,
        // 文件名带插件 id：出错时的堆栈直接指向是哪个插件，而不是一个笼统的 index.cjs
        filename: `${manifest.id}/${manifest.main}`,
        api,
        onConsole: (level, message) => this.log(manifest.id, level, message),
      })
      runtime.dispose = loaded.dispose
      const instance = loaded.factory(api)
      runtime.instance = instance
      await instance.activate?.()
      runtime.status = 'active'
      runtime.error = null
      this.log(manifest.id, 'info', `已加载 v${manifest.version}`)
    } catch (error) {
      // 加载失败要把已建的沙箱一起释放，否则"失败的插件"仍占着 module 引用
      this.releaseInstance(runtime)
      runtime.status = 'failed'
      runtime.error = `插件加载失败：${messageOf(error)}`
      this.log(manifest.id, 'error', runtime.error)
    }
  }

  /** 反激活并释放。deactivate 抛错也要继续释放 —— 状态残留比异常更麻烦。 */
  private async deactivate(runtime: PluginRuntime): Promise<void> {
    const instance = runtime.instance
    if (instance !== null && typeof instance.deactivate === 'function') {
      try {
        await instance.deactivate()
      } catch (error) {
        this.log(runtime.record.id, 'warn', `deactivate 失败：${messageOf(error)}`)
      }
    }
    this.releaseInstance(runtime)
  }

  private releaseInstance(runtime: PluginRuntime): void {
    if (runtime.dispose !== null) {
      try {
        runtime.dispose()
      } catch {
        // dispose 只是释放资源，失败没有可补救的
      }
    }
    runtime.dispose = null
    runtime.instance = null
  }

  // ── 内部：状态与配置 ────────────────────────────────────────────────────

  private isEnabled(id: string): boolean {
    // 新装插件默认启用：用户装插件就是为了用，默认关掉会让"装了没反应"变成常见困惑
    return this.state[id]?.enabled !== false
  }

  private mutateState(id: string, mutate: (entry: PluginStateEntry) => void): void {
    const existing = this.state[id]
    const entry: PluginStateEntry = existing ?? { enabled: true, trustAcknowledged: false, grants: {} }
    mutate(entry)
    this.state[id] = entry
    this.persistState()
  }

  private loadState(): PluginStateFile {
    try {
      const parsed = JSON.parse(fs.readFileSync(pluginStatePath(this.pluginsRoot), 'utf8')) as unknown
      if (typeof parsed !== 'object' || parsed === null) return {}
      const result: PluginStateFile = {}
      for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value !== 'object' || value === null) continue
        const record = value as Record<string, unknown>
        const grants: Record<string, PermissionDecision> = {}
        const rawGrants = record['grants']
        if (typeof rawGrants === 'object' && rawGrants !== null) {
          for (const [permission, decision] of Object.entries(rawGrants as Record<string, unknown>)) {
            if (decision === 'allow' || decision === 'deny') grants[permission] = decision
          }
        }
        result[id] = {
          enabled: record['enabled'] !== false,
          trustAcknowledged: record['trustAcknowledged'] === true,
          grants,
        }
      }
      return result
    } catch {
      // 文件不存在 / 损坏：全部回落默认值。插件状态丢了最多是"要重新授权一次"，
      // 绝不能因此让插件系统整体不可用
      return {}
    }
  }

  private persistState(): void {
    try {
      fs.mkdirSync(this.pluginsRoot, { recursive: true })
      fs.writeFileSync(pluginStatePath(this.pluginsRoot), JSON.stringify(this.state, null, 2), 'utf8')
    } catch (error) {
      console.warn(`[plugin] 保存插件状态失败：${messageOf(error)}`)
    }
  }

  private settingSchemaOf(manifest: PluginManifest, key: string): PluginSettingSchema | undefined {
    return manifest.contributes?.settings?.find((schema) => schema.key === key)
  }

  /** 读设置：默认值打底，文件里的值逐个清洗；坏值退回默认。 */
  private loadConfig(record: PluginRecord): Record<string, PluginConfigValue> {
    const config: Record<string, PluginConfigValue> = {}
    const schemas = record.manifest.contributes?.settings ?? []
    for (const schema of schemas) config[schema.key] = schema.default

    try {
      const parsed = JSON.parse(fs.readFileSync(pluginConfigPath(record.dir), 'utf8')) as unknown
      if (typeof parsed !== 'object' || parsed === null) return config
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        const schema = schemas.find((item) => item.key === key)
        // 只认 schema 里声明过的键：插件自己往 config.json 里塞的野键不予保留
        if (schema === undefined) continue
        const coerced = tryCoerceSettingValue(schema, value)
        if (coerced !== null) config[key] = coerced
      }
    } catch {
      // 没有 config.json 或内容损坏：用默认值。设置丢了不该阻止插件加载
    }
    return config
  }

  private applySetting(runtime: PluginRuntime, key: string, value: unknown): void {
    const schema = this.settingSchemaOf(runtime.record.manifest, key)
    if (schema === undefined) {
      throw new PluginHostError('invalid', `插件「${runtime.record.id}」没有设置项「${key}」`)
    }
    const next = coerceSettingValue(schema, value)
    runtime.config[key] = next
    try {
      fs.writeFileSync(pluginConfigPath(runtime.record.dir), JSON.stringify(runtime.config, null, 2), 'utf8')
    } catch (error) {
      throw new PluginHostError('invalid', `保存插件设置失败：${messageOf(error)}`)
    }
  }

  // ── 内部：组装对外数据 ──────────────────────────────────────────────────

  private displayName(manifest: PluginManifest): string {
    return pickLocalized(manifest.name) ?? manifest.id
  }

  private permissionStates(manifest: PluginManifest): PluginPermissionState[] {
    return manifest.permissions.map((name) => {
      const decision = this.state[manifest.id]?.grants[name]
      const granted = this.isPermissionGranted(manifest.id, name)
      // pending = 还没决定（要弹确认）；已 denied 的不再 pending，避免每次操作都烦用户
      return { name, granted, pending: !granted && decision === undefined }
    })
  }

  private toListItem(runtime: PluginRuntime): PluginListItem {
    const manifest = runtime.record.manifest
    return {
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      type: manifest.type,
      status: runtime.status,
      error: runtime.status === 'failed' ? runtime.error : null,
      // icon 走独立协议：渲染层 img-src 只放行了 lpplugin:，不能是 file:// 或 data:
      icon: manifest.icon === undefined ? null : `lpplugin://${manifest.id}/${manifest.icon}`,
      description: manifest.description ?? null,
      permissions: this.permissionStates(manifest),
    }
  }

  private toDetail(runtime: PluginRuntime): PluginDetail {
    const manifest = runtime.record.manifest
    const settings: PluginSettingValue[] = (manifest.contributes?.settings ?? []).map((schema) => ({
      schema,
      value: runtime.config[schema.key] ?? schema.default,
    }))
    return {
      ...this.toListItem(runtime),
      settings,
      settingsGroups: manifest.contributes?.settingsGroups ?? [],
      // 复制一份再给出去：渲染层拿到的是快照，后续日志追加不应该让已发的数组继续变长
      logs: runtime.logs.map((entry) => ({ ...entry })),
      trustAcknowledged: this.state[manifest.id]?.trustAcknowledged === true,
      contributes: manifest.contributes ?? null,
    }
  }
}

/** 取本地化文案：zh-Hans → en → 第一个非空。缺语言时不能让界面出现空字符串。 */
function pickLocalized(text: LocalizedText): string | null {
  const preferred = text['zh-Hans'] ?? text['en']
  if (typeof preferred === 'string' && preferred.length > 0) return preferred
  for (const value of Object.values(text)) {
    if (typeof value === 'string' && value.length > 0) return value
  }
  return null
}
