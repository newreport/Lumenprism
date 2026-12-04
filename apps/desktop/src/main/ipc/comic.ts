/**
 * B13-T86：漫画 OCR IPC。只接收页面字节，不接收路径。
 */

import type { IpcContext, IpcHandle } from './shared'
import { IPC, type ComicOcrResult } from '../../shared/ipc'

const LANGS = new Set(['zh-Hans', 'zh-Hant', 'en', 'ja'])
const MAX = 24 * 1024 * 1024

function toArrayBuffer(value: unknown): ArrayBuffer {
  if (value instanceof ArrayBuffer) return value
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView
    return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer
  }
  throw new Error('页面数据无效')
}

export function registerComicHandlers(context: IpcContext, ipc: IpcHandle): void {
  ipc.handle(IPC.comicOcr, async (dataArg, languageArg) => {
    if (!context.settings.get().comicOcrEnabled) {
      return {
        ok: false,
        engine: 'none',
        width: 0,
        height: 0,
        lines: [],
        error: '漫画 OCR 未启用（设置 → 漫画增强）'
      } satisfies ComicOcrResult
    }
    const data = toArrayBuffer(dataArg)
    if (data.byteLength > MAX) {
      return {
        ok: false,
        engine: 'none',
        width: 0,
        height: 0,
        lines: [],
        error: '页面超过 24 MB，已跳过识别'
      } satisfies ComicOcrResult
    }
    const language = typeof languageArg === 'string' && LANGS.has(languageArg) ? languageArg : 'zh-Hans'
    return context.comicOcr.recognize(data, language as 'zh-Hans' | 'zh-Hant' | 'en' | 'ja')
  })
}
