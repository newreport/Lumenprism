/**
 * WebP / JXL 封面转码（nativeImage 只解 PNG / JPEG）。
 *
 * 做法：一个隐藏窗口里用 Chromium 自带的解码器（createImageBitmap）把图缩到
 * 400px 宽再导成 JPEG。比引入 sharp / libwebp 原生模块稳得多，也不必碰 ABI。
 *
 * 约束：
 *  - 全局单例窗口，同一时刻只跑一张图（并发解码大图会把内存顶起来）；
 *  - 失败返回 null，调用方保留原图，绝不删数据；
 *  - 应用退出时窗口随之销毁，任务自然中断，下次启动继续。
 */

import { BrowserWindow } from 'electron'

const TARGET_WIDTH = 400
const JPEG_QUALITY = 0.82
const ALLOWED_MIME = new Set(['image/webp', 'image/jxl', 'image/avif', 'image/gif', 'image/bmp', 'image/png', 'image/jpeg'])

export interface ImageTranscoder {
  /** 转成 400px 宽的 JPEG；无法解码返回 null */
  transcode(bytes: Uint8Array, mime: string): Promise<Uint8Array | null>
  dispose(): void
}

export function createImageTranscoder(): ImageTranscoder {
  let window: BrowserWindow | null = null
  let queue: Promise<unknown> = Promise.resolve()
  let disposed = false

  async function ensureWindow(): Promise<BrowserWindow | null> {
    if (disposed) return null
    if (window !== null && !window.isDestroyed()) return window
    const created = new BrowserWindow({
      show: false,
      width: 200,
      height: 200,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        offscreen: false,
        backgroundThrottling: false,
      },
    })
    created.on('closed', () => {
      if (window === created) window = null
    })
    await created.loadURL('about:blank')
    window = created
    return created
  }

  async function run(bytes: Uint8Array, mime: string): Promise<Uint8Array | null> {
    if (!ALLOWED_MIME.has(mime)) return null
    if (bytes.length === 0) return null
    const target = await ensureWindow()
    if (target === null) return null

    const base64 = Buffer.from(bytes).toString('base64')
    const script = `(async () => {
      const res = await fetch('data:${mime};base64,${base64}')
      const blob = await res.blob()
      const bitmap = await createImageBitmap(blob)
      const width = Math.min(${TARGET_WIDTH}, bitmap.width)
      const height = Math.max(1, Math.round((bitmap.height * width) / bitmap.width))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) return null
      context.drawImage(bitmap, 0, 0, width, height)
      bitmap.close?.()
      return canvas.toDataURL('image/jpeg', ${JPEG_QUALITY})
    })()`

    const dataUrl: unknown = await target.webContents.executeJavaScript(script, true)
    if (typeof dataUrl !== 'string') return null
    const comma = dataUrl.indexOf(',')
    if (comma < 0) return null
    const encoded = dataUrl.slice(comma + 1)
    if (encoded.length < 64) return null
    return new Uint8Array(Buffer.from(encoded, 'base64'))
  }

  return {
    transcode(bytes, mime) {
      // 串行化：一张一张来，避免几十张大图同时解码
      const task = queue.then(() => run(bytes, mime)).catch((error: unknown) => {
        console.warn('[cover] 离屏转码失败：', error)
        return null
      })
      queue = task
      return task
    },
    dispose() {
      disposed = true
      if (window !== null && !window.isDestroyed()) window.destroy()
      window = null
    },
  }
}
