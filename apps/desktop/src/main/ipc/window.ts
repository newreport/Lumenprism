/**
 * IPC 域：窗口控制（无返回值，走 `ipcMain.on` + `send`，不是 `handle` + `invoke`）。
 */

import { BrowserWindow, ipcMain } from 'electron'
import type { IpcMainEvent } from 'electron'
import { IPC } from '../../shared/ipc'

function windowOf(event: IpcMainEvent): BrowserWindow | null {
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
}
