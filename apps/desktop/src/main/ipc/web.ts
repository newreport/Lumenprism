/**
 * IPC 域：局域网 Web 访问（启停 / 状态 / 重新生成令牌）。
 *
 * 与 OPDS 服务端（interop.ts）同口径：状态查询永远成功，启停失败靠 lastError 回报。
 *
 * **令牌只给本机窗口看**：浏览器调 `web-server:status` 时 token 一律返回 null。
 * 启停与重新生成令牌在 Web 侧直接显式失败（dispatch 的降级名单），
 * 局域网设备不该有权关掉服务、更不该有权把桌面端正在用的令牌换掉。
 */

import type { IpcMainInvokeEvent } from 'electron'
import { IPC, type WebServerStatus } from '../../shared/ipc'
import type { IpcContext, IpcHandle } from './shared'

/** Web 侧的假 sender 带这个标记（见 web/ipcRegistry.ts）。 */
function fromWeb(event: IpcMainInvokeEvent): boolean {
  return (event.sender as unknown as { __lpWebClient?: boolean }).__lpWebClient === true
}

export function registerWebHandlers(context: IpcContext, ipc: IpcHandle): void {
  const { handleWithEvent } = ipc
  const { webServer } = context

  handleWithEvent(IPC.webServerStatus, (event): WebServerStatus => webServer.status(fromWeb(event)))

  handleWithEvent(IPC.webServerStart, async (): Promise<WebServerStatus> => {
    if (!context.settings.get().webServerEnabled) {
      context.settings.patch({ webServerEnabled: true })
    }
    return await webServer.start()
  })

  handleWithEvent(IPC.webServerStop, async (): Promise<WebServerStatus> => {
    context.settings.patch({ webServerEnabled: false })
    return await webServer.stop()
  })

  handleWithEvent(IPC.webServerRegenerateToken, (): WebServerStatus => {
    webServer.regenerateToken()
    return webServer.status()
  })
}
