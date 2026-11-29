/**
 * IPC 域：窗口控制（无返回值，走 `ipcMain.on` + `send`，不是 `handle` + `invoke`）。
 */

import { BrowserWindow, ipcMain, nativeTheme } from 'electron'
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import { IPC } from '../../shared/ipc'

function windowOf(event: IpcMainEvent | IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

export function registerWindowHandlers(): void {
  ipcMain.on(IPC.windowMinimize, (event) => {
    windowOf(event)?.minimize()
  })
  ipcMain.on(IPC.windowToggleMaximize, (event) => {
    const win = windowOf(event)
    if (win === null) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.on(IPC.windowClose, (event) => {
    windowOf(event)?.close()
  })
  /**
   * 明暗同步给系统层：渲染层把 `appTheme` 解析成 light / dark 后推过来。
   * 只接受 light / dark / system —— 其它值说明调用方没解析，忽略而不是猜。
   */
  ipcMain.on(IPC.windowSetThemeSource, (_event, source: unknown) => {
    if (source === 'light' || source === 'dark' || source === 'system') nativeTheme.themeSource = source
  })
  ipcMain.handle(IPC.windowToggleFullScreen, (event) => {
    const win = windowOf(event)
    if (win === null) return false
    win.setFullScreen(!win.isFullScreen())
    return win.isFullScreen()
  })
  ipcMain.handle(IPC.windowIsFullScreen, (event) => windowOf(event)?.isFullScreen() ?? false)
}
