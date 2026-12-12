/**
 * 插件子系统的 IPC 边界（9 个 `plugins:*` 通道）。
 *
 * 写法与 `main/ipc.ts` 完全一致：channel 名取自 `IPC.*` 常量、每个 handler 都包 try/catch、
 * 抛出去的 message 面向用户可读。参数在这里做最后一道校验 —— 业务层（manager）假设入参合法，
 * 而 IPC 是**唯一**的不可信入口（渲染层的任何 bug 都会以"畸形参数"的形式打到这里）。
 */

import { ipcMain, shell } from 'electron'
import * as fs from 'node:fs'
import { IPC, type PluginOpenDirResult } from '../../shared/ipc'
import type { PluginCatalogSource, PluginConfigValue, PluginPermission } from '../../shared/pluginApi'
import type { PluginThemeEntry } from '../../shared/pluginApi/theme'
import { PLUGIN_PERMISSIONS } from './manifest'
import type { PluginManager } from './manager'

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message
  return String(error)
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`参数 ${field} 无效`)
  return value
}

function requirePermission(value: unknown): PluginPermission {
  if (typeof value !== 'string' || !(PLUGIN_PERMISSIONS as readonly string[]).includes(value)) {
    throw new Error(`参数 permission 无效：${String(value)}`)
  }
  return value as PluginPermission
}

function requireDecision(value: unknown): 'allow' | 'deny' {
  if (value === 'allow' || value === 'deny') return value
  throw new Error('参数 decision 无效：只能是 allow / deny')
}

/**
 * 注册插件通道。
 *
 * 幂等性：重复调用会重复注册同一个 channel 并让 Electron 抛「second handler」。
 * 装配层只在启动时调一次；reload 走的是 `plugins:reload` 而不是重注册通道 ——
 * 重注册会让正在进行的请求悬空。
 *
 * `pluginsRoot` 由装配层**注入**而不是从 manager 里取：manager 的公开面只该有
 * 「插件生命周期与状态」，「把用户送进一个目录」是宿主行为。多传一个字符串，
 * 好过让 manager 为了一个 shell 动作长出一个 getter。
 */
export function registerPluginIpc(manager: PluginManager, pluginsRoot: string): void {
  /** 与 main/ipc.ts 的 handle 同构：异常 → 一条可读中文 message。 */
  const handle = (channel: string, fn: (...args: unknown[]) => unknown): void => {
    ipcMain.handle(channel, async (_event, ...args: unknown[]) => {
      try {
        return await fn(...args)
      } catch (error) {
        throw new Error(messageOf(error))
      }
    })
  }

  handle(IPC.plugins.list, () => manager.list())

  handle(IPC.plugins.detail, (id) => manager.detail(requireString(id, 'id')))

  handle(IPC.plugins.setEnabled, async (id, enabled) => {
    // 严格判 `=== true`：渲染层传 'false' 这类脏值时，宁可当成"禁用"也不要因为真值判断变成启用
    return await manager.setEnabled(requireString(id, 'id'), enabled === true)
  })

  handle(IPC.plugins.setSetting, async (id, key, value) => {
    return await manager.setSetting(
      requireString(id, 'id'),
      requireString(key, 'key'),
      // 值类型由 manager 按 schema 清洗（数字夹取、select 命中、字符串截断），这里只透传
      value as PluginConfigValue,
    )
  })

  handle(IPC.plugins.grant, (id, permission, decision) => {
    return manager.grant(requireString(id, 'id'), requirePermission(permission), requireDecision(decision))
  })

  handle(IPC.plugins.reload, async () => await manager.reload())

  handle(IPC.plugins.acknowledgeTrust, (id) => manager.acknowledgeTrust(requireString(id, 'id')))

  handle(IPC.plugins.invoke, async (id, command, payload) => {
    // payload 原样透传：可能是 Uint8Array（整页图片字节），任何序列化都会毁掉它
    return await manager.invoke(requireString(id, 'id'), requireString(command, 'command'), payload)
  })

  /** 订阅源插件声明：只返回启用中的插件，禁用后目录弹窗立即看不到该来源。 */
  handle(IPC.plugins.catalogSources, (): PluginCatalogSource[] => manager.catalogSources())

  /** 主题插件声明：同样只返回启用中的；设置页据此列出可切换的主题。 */
  handle(IPC.plugins.themes, (): PluginThemeEntry[] => manager.themes())

  /**
   * 在系统文件管理器里打开插件根目录。
   *
   * ⚠️ **这个函数刻意没有参数形参**：不是"校验渲染层传来的路径"，而是**结构上没有这个入口**。
   * 校验是会被写错的（少一个 resolve、少一个 startsWith，就是任意目录打开），
   * 没有入口不会。路径只有一个来源：装配层注入的 `pluginsRoot`。
   *
   * 先 mkdir 再 openPath：`shell.openPath` 对不存在的路径不打开、而是返回一段错误串，
   * 而"用户第一次想装插件"恰恰是最可能目录还不存在的时候（首次启动的播种失败、
   * 或数据目录被用户清过）。
   *
   * 返回 `{ ok, path }` 而不是抛错：打不开不是异常情况（Linux 缺 xdg-open、
   * 文件管理器被策略禁用都会走到这里），界面要拿 `path` 给用户一条手动前往的路。
   */
  handle(IPC.plugins.openDir, async (): Promise<PluginOpenDirResult> => {
    try {
      fs.mkdirSync(pluginsRoot, { recursive: true })
    } catch (error) {
      // 建不出来也要把路径带回去：用户至少能自己看看磁盘/权限哪里不对
      console.warn(`[plugin] 无法创建插件目录 ${pluginsRoot}：${messageOf(error)}`)
      return { ok: false, path: pluginsRoot }
    }
    // openPath 成功返回空串，失败返回一段面向用户的错误描述（不抛）
    const failure = await shell.openPath(pluginsRoot)
    if (failure.length > 0) console.warn(`[plugin] 打开插件目录失败：${failure}`)
    return { ok: failure.length === 0, path: pluginsRoot }
  })
}
