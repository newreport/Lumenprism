/**
 * 旧版 PowerPoint（.ppt，OLE 复合文档）文本阅读。
 *
 * 使用 Apache-2.0 的 ppt-to-text（纯 JS，基于 cfb/codepage），只提取文本：
 *  - 不执行 VBA / 宏，不解析动画；
 *  - 旧版 PPT 的图片记录（OfficeArtBlip）该库未实现，因此本格式只承诺文字；
 *  - 文件上限 64MB，解析异常转成中文可读错误，主进程不崩。
 */

import { createRequire } from 'node:module'
import type { NovelBlock, NovelSource } from '@reader/core'
import { buildBlockNovelSource } from '@reader/core'

const MAX_PPT_BYTES = 64 * 1024 * 1024
const SLIDE_SEPARATOR = '\n\u0000\n'

interface PptToText {
  extractText(input: Buffer, options?: { separator?: string }): string
}

export function openLegacyPptNovel(bytes: Uint8Array, fallbackTitle: string): NovelSource {
  if (bytes.length > MAX_PPT_BYTES) throw new Error('旧版 PPT 超过 64MB，无法在阅读器中打开')
  let text: string
  try {
    const require = createRequire(__filename)
    const ppt = require('ppt-to-text') as PptToText
    text = ppt.extractText(Buffer.from(bytes), { separator: SLIDE_SEPARATOR })
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知错误'
    throw new Error(`旧版 PPT 解析失败：${message}`)
  }
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new Error('旧版 PPT 中没有可提取的文字（该格式的图片暂不支持）')
  }

  const slides = text.split(SLIDE_SEPARATOR)
  const blocks: NovelBlock[] = []
  for (let index = 0; index < slides.length; index += 1) {
    const slide = (slides[index] ?? '').replace(/\r\n?/g, '\n').trim()
    const lines = slide.split('\n').map((line) => line.trim()).filter((line) => line.length > 0)
    const heading = lines[0]?.slice(0, 80) || `第 ${index + 1} 页`
    blocks.push({ type: 'heading', text: `第 ${index + 1} 页 · ${heading}`, level: 2 })
    if (lines.length === 0) {
      blocks.push({ type: 'paragraph', text: '（本页没有可提取的文字）' })
      continue
    }
    for (const line of lines) blocks.push({ type: 'paragraph', text: line })
  }

  return buildBlockNovelSource({
    format: 'ppt',
    title: fallbackTitle,
    author: null,
    language: null,
    blocks,
    fallbackTitle,
    splitLevel: 2
  })
}
