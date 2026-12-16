import type { ImportEntryResult, ImportSummary, ScanResult } from '@reader/core'
import type { PluginCatalogSource, PluginConfigValue, PluginDetail, PluginInvokeResult, PluginListItem, PluginPermission } from '../pluginApi'
import type { PluginThemeEntry } from '../pluginApi/theme'

export interface PluginsApi {
  list(): Promise<PluginListItem[]>
  detail(id: string): Promise<PluginDetail | null>
  setEnabled(id: string, enabled: boolean): Promise<PluginDetail | null>
  setSetting(id: string, key: string, value: PluginConfigValue): Promise<PluginDetail | null>
  grant(
    id: string,
    permission: PluginPermission,
    decision: 'allow' | 'deny'
  ): Promise<PluginDetail | null>
  reload(): Promise<PluginListItem[]>
  acknowledgeTrust(id: string): Promise<PluginDetail | null>
  invoke(id: string, command: string, payload: unknown): Promise<PluginInvokeResult>
  /** 当前启用中的订阅源声明；目录弹窗用它决定可添加哪些来源。 */
  catalogSources(): Promise<PluginCatalogSource[]>
  /**
   * 当前启用中的主题声明；设置页「外观 → 主题」用它列出可切换的插件主题。
   *
   * 只含 `type === 'theme'` 且状态为 active 的插件：禁用/加载失败的主题不该出现在
   * 选择列表里，否则用户选了它只会落回内置主题，看起来像「选了没反应」。
   */
  themes(): Promise<PluginThemeEntry[]>
  /**
   * 在系统文件管理器里打开插件根目录（`<数据目录>/plugins`）。
   *
   * **不接受任何参数**，这是刻意的：路径由主进程自己算，调用方连"指定一个目录"的能力都没有。
   * 一旦这里能传参，这条通道就变成"任意目录打开"能力 —— 那比"用户找不到插件目录"危险得多。
   */
  openDir(): Promise<PluginOpenDirResult>
}

/**
 * 「打开插件目录」的结果。
 *
 * 为什么要把绝对路径带回来（而不是只返回成功/失败）：打不开时（Linux 缺 xdg-open、
 * 文件管理器被策略禁掉）用户手里得有一条**可走的路**，直接告诉他路径比让他去翻
 * 「数据与缓存」栏强。这与 DataSection 已经把数据目录路径展示给用户是同一口径 ——
 * 渲染层持有绝对路径本身不是问题，问题只是**不能**把它当作可以传播给别的进程的输入。
 */
export interface PluginOpenDirResult {
  /** 系统是否真的把目录打开了。false 时界面应显示 `path` 让用户手动前往。 */
  ok: boolean
  /** 插件根目录的绝对路径（已确保存在）。 */
  path: string
}

/** 一次拖拽导入的结果。 */
export interface ImportResult {
  sourceId: string
  targetDir: string
  entries: ImportEntryResult[]
  summary: ImportSummary  /** 有文件真正拷进去时才会重扫；没拷就是 null */
  scan: ScanResult | null
}
