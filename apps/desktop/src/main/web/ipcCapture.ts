/**
 * 作用域内镜像 `ipcMain.handle` / `ipcMain.on` 的注册（Electron 依赖）。
 *
 * 为什么需要它：`main/plugins/ipc.ts`（10 个 `plugins:*` 通道）与 `main/ipc/window.ts`
 * 直接用 `ipcMain`，不走 `createHandle()`；而这两个文件不在本次改动范围里。
 * 与其复制一份 handler，不如在**装配那一刻**把它们也记进 Web 注册表 ——
 * 记完立刻还原，主进程其余部分的 `ipcMain` 行为一个字节都不变。
 *
 * 只包住注册调用本身（`registerIpcHandlers` / `registerPluginIpc`），期间不会有
 * 别的代码注册通道，所以不会误抓。
 */

import { ipcMain } from 'electron'
import { recordWebIpcRegistration, type WebIpcListener } from './ipcRegistry'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFunction = (...args: any[]) => unknown

function snapshot(target: object, key: string): { own: boolean; value: AnyFunction } {
  const own = Object.prototype.hasOwnProperty.call(target, key)
  return { own, value: (target as Record<string, AnyFunction>)[key]! }
}

function restore(target: object, key: string, saved: { own: boolean; value: AnyFunction }): void {
  if (saved.own) (target as Record<string, AnyFunction>)[key] = saved.value
  else delete (target as Record<string, AnyFunction>)[key]
}

export function captureIpcMainRegistrations<T>(run: () => T): T {
  const host = ipcMain as unknown as Record<string, AnyFunction>
  const savedHandle = snapshot(host, 'handle')
  const savedOn = snapshot(host, 'on')

  host['handle'] = function patchedHandle(this: unknown, channel: string, listener: AnyFunction): unknown {
    recordWebIpcRegistration({
      channel,
      kind: 'invoke',
      listener: listener as unknown as WebIpcListener
    })
    return savedHandle.value.call(this, channel, listener)
  }
  host['on'] = function patchedOn(this: unknown, channel: string, listener: AnyFunction): unknown {
    recordWebIpcRegistration({
      channel,
      kind: 'send',
      listener: listener as unknown as WebIpcListener
    })
    return savedOn.value.call(this, channel, listener)
  }

  try {
    return run()
  } finally {
    restore(host, 'handle', savedHandle)
    restore(host, 'on', savedOn)
  }
}
