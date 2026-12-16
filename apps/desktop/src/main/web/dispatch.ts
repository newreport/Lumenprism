/**
 * Web 侧的 IPC 分派（纯模块，无 Electron 依赖，验收脚本直接 import）。
 *
 * 三件事：
 *  1. **通道白名单**：只有注册表里存在的通道能调 —— Web 侧不许凭空构造 channel。
 *  2. **能力降级**：会在主机弹原生对话框 / 操作宿主窗口 / 搬迁宿主数据的通道，
 *     一律**显式失败**（`Web 访问下不支持该操作`），绝不静默 no-op。
 *  3. **假 event**：给用到 `event.sender` 的 handler 一个浏览器版的 sender
 *     （`isDestroyed` / `send` / `id`），让迁移进度、全库检索进度、小说检索进度
 *     在浏览器里也能流回来。`BrowserWindow.fromWebContents(假 sender)` 返回 null，
 *     相关通道（窗口控制 / 导出对话框）本来就已经在降级名单里。
 */

import { IPC } from '../../shared/ipc'
import {
  filterReadOnlySettingsPatch,
  isWebReadOnlyInvokeAllowed,
  isWebReadOnlySendAllowed,
  WebReadOnlyError,
  WEB_READONLY_MESSAGE
} from '../../shared/webReadOnly'
import { getWebIpcRegistration, type WebSender } from './ipcRegistry'

export const WEB_UNSUPPORTED_MESSAGE = 'Web 访问下不支持该操作'

/**
 * 只读模式下的通道级拦截（invoke / send 共用）。
 *
 * 顺序：注册表 / kind 校验 → 宿主能力降级名单 → 只读白名单。
 * `settings:set` 还要做键级过滤（只放行显示类设置键）。
 *
 * @returns 可能被改写后的 args（settings:set 过滤后）；其余通道原样返回。
 */
function enforceReadOnly(
  channel: string,
  args: unknown[],
  kind: 'invoke' | 'send'
): unknown[] {
  const allowed = kind === 'invoke' ? isWebReadOnlyInvokeAllowed(channel) : isWebReadOnlySendAllowed(channel)
  if (!allowed) throw new WebReadOnlyError()

  if (channel === IPC.settingsSet) {
    const result = filterReadOnlySettingsPatch(args[0])
    if (!result.ok) {
      throw new WebReadOnlyError(
        result.rejectedKey === null
          ? WEB_READONLY_MESSAGE
          : `当前为只读模式，不能修改设置项「${result.rejectedKey}」；如需写入，请在本机「设置 → 局域网」切换为全部权限。`
      )
    }
    return [result.patch]
  }
  return args
}

/**
 * Web 访问下不支持的通道。
 *
 * 分三类：① 宿主窗口控制；② 弹原生对话框（浏览器里没有"主机文件选择器"）；
 * ③ 会改宿主数据根 / 重启应用 / 把整个书库拷到别处的重操作（局域网设备不该有这权限）。
 */
export const WEB_UNSUPPORTED_CHANNELS: ReadonlySet<string> = new Set<string>([
  // ① 宿主窗口
  IPC.windowMinimize,
  IPC.windowToggleMaximize,
  IPC.windowClose,
  IPC.windowSetThemeSource,
  IPC.windowToggleFullScreen,
  IPC.windowIsFullScreen,
  // ② 原生对话框 / 系统文件管理器
  IPC.sourcesMountLocal,
  IPC.cacheChoose,
  IPC.dataChooseLocation,
  IPC.dictionaryChooseDir,
  IPC.notesChooseObsidianDir,
  IPC.audioAdd,
  IPC.pdfInsertPick,
  IPC.coverPickCustom,
  IPC.fontsImport,
  IPC.annotationsExport,
  IPC.logExport,
  IPC.openFolder,
  IPC.dataBackupReveal,
  IPC.plugins.openDir,
  // ③ 改宿主数据 / 重启应用 / 浏览器拿不到宿主路径
  IPC.cacheMove,
  IPC.dataMigrate,
  IPC.dataRelaunch,
  IPC.dataBackupRestore,
  IPC.libraryImport,
  // ④ 服务的启停与令牌只归本机窗口
  IPC.webServerStart,
  IPC.webServerStop,
  IPC.webServerRegenerateToken
])

export class UnknownWebChannelError extends Error {
  constructor(channel: string) {
    super(`未知通道：${channel}`)
    this.name = 'UnknownWebChannelError'
  }
}

export function createWebSender(
  id: number,
  push: (channel: string, payload: unknown) => void,
  alive: () => boolean
): WebSender {
  return {
    id,
    __lpWebClient: true,
    isDestroyed: () => !alive(),
    send: (channel, payload) => {
      if (!alive()) return
      push(channel, payload)
    }
  }
}

function registrationOf(channel: string, kind: 'invoke' | 'send'): ReturnType<typeof getWebIpcRegistration> {
  const registration = getWebIpcRegistration(channel)
  if (registration === undefined) throw new UnknownWebChannelError(channel)
  if (registration.kind !== kind) {
    throw new UnknownWebChannelError(channel)
  }
  return registration
}

/**
 * `/__ipc/invoke`：返回值原样（未编码），由调用方负责 `encodeValue`。
 *
 * @param readOnly 服务端当前是否处于只读模式（来自 `webAccessMode` 设置）。
 *   只读拦截在注册校验与宿主降级名单之后、真正调用 handler 之前执行。
 */
export async function invokeWebChannel(
  channel: string,
  args: unknown[],
  sender: WebSender,
  readOnly = false
): Promise<unknown> {
  const registration = registrationOf(channel, 'invoke')
  if (WEB_UNSUPPORTED_CHANNELS.has(channel)) throw new Error(WEB_UNSUPPORTED_MESSAGE)
  const effectiveArgs = readOnly ? enforceReadOnly(channel, args, 'invoke') : args
  return await registration!.listener({ sender }, ...effectiveArgs)
}

/**
 * `/__ipc/send`：对应 `ipcRenderer.send`，无返回值。
 *
 * @param readOnly 同 invokeWebChannel。
 */
export function sendWebChannel(
  channel: string,
  args: unknown[],
  sender: WebSender,
  readOnly = false
): void {
  const registration = registrationOf(channel, 'send')
  if (WEB_UNSUPPORTED_CHANNELS.has(channel)) throw new Error(WEB_UNSUPPORTED_MESSAGE)
  const effectiveArgs = readOnly ? enforceReadOnly(channel, args, 'send') : args
  registration!.listener({ sender }, ...effectiveArgs)
}

/** 通道是否存在于注册表（`/__ipc/*` 在解析 body 后用它决定 400 还是继续）。 */
export function isRegisteredWebChannel(channel: string): boolean {
  return getWebIpcRegistration(channel) !== undefined
}
