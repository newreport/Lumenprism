/**
 * 漫画页尺寸解析 worker。
 *
 * 主进程只负责从页源取图片头（压缩包按块膨胀到够读为止），
 * 真正的 JPEG / PNG / GIF / WebP / BMP 头解析放在这里，避免大库后台预解析时
 * 和翻页、缩略图、扫描抢主线程。
 */

import { parentPort } from 'node:worker_threads'
import { readImageSize } from '@reader/core'
import type { ImageSize } from '@reader/core'

interface SizeRequest {
  id: number
  bytes: ArrayBuffer
}

interface SizeResponse {
  id: number
  size: ImageSize | null
}

if (parentPort !== null) {
  parentPort.on('message', (message: SizeRequest) => {
    let size: ImageSize | null = null
    try {
      size = readImageSize(new Uint8Array(message.bytes))
    } catch {
      size = null
    }
    const response: SizeResponse = { id: message.id, size }
    parentPort?.postMessage(response)
  })
}
