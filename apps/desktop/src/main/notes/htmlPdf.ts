/**
 * HTML → PDF：复用 Electron 自带 Chromium 的打印排版，避免为中文另找字体。
 * 只用于标注/笔记导出，窗口不显示，打印完立刻销毁。
 */

import { BrowserWindow } from 'electron'

export async function htmlToPdf(html: string): Promise<Uint8Array> {
  const window = new BrowserWindow({
    show: false,
    width: 1000,
    height: 1400,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  try {
    const dataUrl = `data:text/html;charset=UTF-8,${encodeURIComponent(html)}`
    await window.loadURL(dataUrl)
    const pdf = await window.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0.6, bottom: 0.6, left: 0.65, right: 0.65 },
      preferCSSPageSize: false,
    })
    return new Uint8Array(pdf)
  } finally {
    if (!window.isDestroyed()) window.destroy()
  }
}
