/**
 * UMD（掌上书院 / 移动书城）最小解析器。
 *
 * 只依赖 fflate，不引入 @file-viewer 的深层浏览器代码：
 *  - 魔数 0xDE9A9B89；记录以 0x23（段）/ 0x24（数据）开头；
 *  - 文本段是 zlib 或 raw deflate，按 UTF-16LE 解码，章节偏移是字节偏移；
 *  - 图片段按 PNG/JPEG/GIF/BMP/WebP 魔数识别；
 *  - 文件大小与记录数设硬上限，坏文件抛中文错误，不拖死主进程。
 */

import { inflateSync, unzlibSync } from 'fflate'
import type { PageBlob } from '../types'
import type { NovelBlock, NovelSource } from './types'
import { buildBlockNovelSource } from './blockSource'

const UMD_MAGIC = 0xde9a9b89
const SECTION_MARKER = 0x23
const DATA_MARKER = 0x24
const SECTION_HEADER_SIZE = 5
const DATA_HEADER_SIZE = 9
const MAX_UMD_BYTES = 128 * 1024 * 1024
const MAX_RECORDS = 200000

const SECTION = {
  VERSION: 0x01,
  TITLE: 0x02,
  AUTHOR: 0x03,
  YEAR: 0x04,
  MONTH: 0x05,
  DAY: 0x06,
  CATEGORY: 0x07,
  PUBLISHER: 0x08,
  VENDOR: 0x09,
  CONTENT_LENGTH: 0x0b,
  IMAGE: 0x0e,
  MIXED_IMAGE: 0x0f,
  TEXT_SEGMENT_INDEX: 0x81,
  COVER: 0x82,
  CHAPTER_OFFSETS: 0x83,
  CHAPTER_TITLES: 0x84,
  PAGE_OFFSETS: 0x87,
  SPLASH: 0xf1
} as const

export interface UmdImage {
  data: Uint8Array
  mediaType: string
}

export interface ParsedUmd {
  rawType: number
  title: string
  author: string | null
  text: Uint8Array
  chapterOffsets: number[]
  chapterTitles: string[]
  images: UmdImage[]
  cover: UmdImage | null
  warnings: string[]
}

interface Cursor {
  bytes: Uint8Array
  view: DataView
  offset: number
}

function ensure(cursor: Cursor, size: number): void {
  if (cursor.offset + size > cursor.bytes.length) {
    throw new Error('UMD 文件结构不完整，读取时遇到意外结尾')
  }
}

function readUint8(cursor: Cursor): number {
  ensure(cursor, 1)
  return cursor.view.getUint8(cursor.offset++)
}

function readUint16(cursor: Cursor): number {
  ensure(cursor, 2)
  const value = cursor.view.getUint16(cursor.offset, true)
  cursor.offset += 2
  return value
}

function readUint32(cursor: Cursor): number {
  ensure(cursor, 4)
  const value = cursor.view.getUint32(cursor.offset, true)
  cursor.offset += 4
  return value
}

function readBytes(cursor: Cursor, length: number): Uint8Array {
  ensure(cursor, length)
  const start = cursor.offset
  cursor.offset += length
  return cursor.bytes.slice(start, start + length)
}

function decodeUtf16(bytes: Uint8Array): string {
  if (bytes.length === 0) return ''
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-16le').decode(bytes)
  }
  let out = ''
  for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i] ?? 0) | ((bytes[i + 1] ?? 0) << 8))
  return out
}

function metadata(bytes: Uint8Array): string {
  return decodeUtf16(bytes).replace(/\u0000+$/g, '').trim()
}

function uint32At(bytes: Uint8Array, offset = 0): number {
  if (bytes.length < offset + 4) return 0
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, true)
}

function parseOffsets(bytes: Uint8Array): number[] {
  const offsets: number[] = []
  for (let offset = 0; offset + 4 <= bytes.length; offset += 4) offsets.push(uint32At(bytes, offset))
  return offsets
}

function parseTitles(bytes: Uint8Array): string[] {
  const titles: string[] = []
  let offset = 0
  while (offset < bytes.length) {
    const length = bytes[offset] ?? 0
    offset += 1
    if (length === 0 || offset + length > bytes.length) break
    titles.push(metadata(bytes.subarray(offset, offset + length)))
    offset += length
  }
  return titles
}

function detectImage(bytes: Uint8Array): UmdImage | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { data: bytes, mediaType: 'image/png' }
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { data: bytes, mediaType: 'image/jpeg' }
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return { data: bytes, mediaType: 'image/gif' }
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return { data: bytes, mediaType: 'image/bmp' }
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { data: bytes, mediaType: 'image/webp' }
  }
  return null
}

function inflateSegment(bytes: Uint8Array): Uint8Array {
  try {
    return unzlibSync(bytes)
  } catch {
    try {
      return inflateSync(bytes)
    } catch {
      throw new Error('UMD 正文段解压失败，文件可能损坏')
    }
  }
}

function joinBytes(parts: Uint8Array[], expectedLength: number): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const length = expectedLength > 0 ? Math.min(expectedLength, total) : total
  const out = new Uint8Array(length)
  let offset = 0
  for (const part of parts) {
    if (offset >= length) break
    const take = part.subarray(0, Math.min(part.length, length - offset))
    out.set(take, offset)
    offset += take.length
  }
  return out
}

export function parseUmd(bytes: Uint8Array): ParsedUmd {
  if (bytes.length > MAX_UMD_BYTES) throw new Error('UMD 文件超过 128MB，无法打开')
  if (bytes.length < SECTION_HEADER_SIZE) throw new Error('UMD 文件太小，不是有效电子书')
  const cursor: Cursor = {
    bytes,
    view: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    offset: 0
  }
  if (readUint32(cursor) !== UMD_MAGIC) throw new Error('不是有效的 UMD 文件（魔数不匹配）')

  const warnings: string[] = []
  let rawType = 0
  let title = ''
  let author: string | null = null
  let contentLength = 0
  let activeSection = 0
  let chapterOffsets: number[] = []
  let chapterTitles: string[] = []
  let cover: UmdImage | null = null
  const textSegments: Uint8Array[] = []
  const images: UmdImage[] = []
  const sectionChecks = new Map<number, number>()
  let records = 0

  while (cursor.offset < bytes.length) {
    if (bytes[cursor.offset] !== SECTION_MARKER) break
    readUint8(cursor)
    const sectionType = readUint16(cursor)
    const sectionFlag = readUint8(cursor)
    const sectionLength = Math.max(0, readUint8(cursor) - SECTION_HEADER_SIZE)
    const payload = readBytes(cursor, sectionLength)
    const dataSection =
      sectionType === SECTION.SPLASH || sectionType === 0x0a ? activeSection : sectionType

    switch (sectionType) {
      case SECTION.VERSION:
        rawType = payload[0] || sectionFlag
        break
      case SECTION.TITLE:
        title = metadata(payload)
        break
      case SECTION.AUTHOR:
        author = metadata(payload) || null
        break
      case SECTION.CONTENT_LENGTH:
        contentLength = uint32At(payload)
        break
      case SECTION.TEXT_SEGMENT_INDEX:
      case SECTION.CHAPTER_OFFSETS:
      case SECTION.CHAPTER_TITLES:
      case SECTION.PAGE_OFFSETS:
        sectionChecks.set(sectionType, uint32At(payload))
        break
      case SECTION.COVER:
        sectionChecks.set(sectionType, uint32At(payload, 1))
        break
      case SECTION.IMAGE:
      case SECTION.MIXED_IMAGE:
        rawType = rawType || (sectionType === SECTION.MIXED_IMAGE ? 3 : 2)
        break
      default:
        break
    }
    activeSection = dataSection || activeSection

    while (cursor.offset < bytes.length && bytes[cursor.offset] === DATA_MARKER) {
      readUint8(cursor)
      const check = readUint32(cursor)
      const dataLength = Math.max(0, readUint32(cursor) - DATA_HEADER_SIZE)
      const data = readBytes(cursor, dataLength)
      records += 1
      if (records > MAX_RECORDS) throw new Error('UMD 记录超过 20 万条，拒绝解析')
      switch (dataSection) {
        case SECTION.COVER: {
          const image = detectImage(data)
          if (image !== null) cover = image
          break
        }
        case SECTION.CHAPTER_OFFSETS:
          chapterOffsets = parseOffsets(data)
          break
        case SECTION.CHAPTER_TITLES:
          if (check === sectionChecks.get(SECTION.CHAPTER_TITLES)) chapterTitles = parseTitles(data)
          else textSegments.push(data)
          break
        case SECTION.IMAGE:
        case SECTION.MIXED_IMAGE: {
          const image = detectImage(data)
          if (image !== null) images.push(image)
          break
        }
        default:
          break
      }
    }
  }

  const inflated: Uint8Array[] = []
  for (const segment of textSegments) {
    try {
      inflated.push(inflateSegment(segment))
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : 'UMD 正文段解压失败')
    }
  }
  const text = joinBytes(inflated, contentLength)
  if (contentLength > text.length && textSegments.length > 0) {
    warnings.push('UMD 正文长度小于声明长度，文件可能不完整')
  }
  return {
    rawType,
    title: title || 'UMD 电子书',
    author,
    text,
    chapterOffsets,
    chapterTitles,
    images,
    cover,
    warnings
  }
}

/** 只读前 256KB 探测版本段，避免扫描期为每个 UMD 全量解压。 */
export function probeUmd(bytes: Uint8Array): { kind: 'novel' | 'comic'; title: string } | null {
  if (bytes.length < 8) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0, true) !== UMD_MAGIC) return null
  let offset = 4
  let rawType = 0
  let title = ''
  let guard = 0
  while (offset + SECTION_HEADER_SIZE <= bytes.length && guard < 1000) {
    guard += 1
    if (bytes[offset] !== SECTION_MARKER) break
    const sectionType = view.getUint16(offset + 1, true)
    const sectionLength = bytes[offset + 4] ?? 0
    if (sectionLength < SECTION_HEADER_SIZE) break
    const payloadLength = sectionLength - SECTION_HEADER_SIZE
    const payloadStart = offset + SECTION_HEADER_SIZE
    if (payloadStart + payloadLength > bytes.length) break
    if (sectionType === SECTION.VERSION) rawType = bytes[payloadStart] ?? 0
    if (sectionType === SECTION.TITLE) title = metadata(bytes.subarray(payloadStart, payloadStart + payloadLength))
    if (rawType !== 0 && title.length > 0) break
    offset = payloadStart + payloadLength
    while (offset + DATA_HEADER_SIZE <= bytes.length && bytes[offset] === DATA_MARKER) {
      const dataLength = view.getUint32(offset + 5, true)
      if (dataLength < DATA_HEADER_SIZE) return null
      offset += dataLength
    }
  }
  if (rawType === 0) return null
  return { kind: rawType === 2 ? 'comic' : 'novel', title: title || 'UMD 电子书' }
}

function textBlocks(parsed: ParsedUmd): NovelBlock[] {
  const text = parsed.text
  if (text.length === 0) return []
  let offsets = parsed.chapterOffsets.length > 0 ? parsed.chapterOffsets : [0]
  offsets = offsets
    .map((value) => Math.max(0, Math.min(value, text.length)))
    .filter((value, index, list) => index === 0 || value > (list[index - 1] ?? 0))
  if (offsets.length === 0) offsets = [0]

  const blocks: NovelBlock[] = []
  for (let index = 0; index < offsets.length; index += 1) {
    const start = (offsets[index] ?? 0) - ((offsets[index] ?? 0) % 2)
    const endRaw = offsets[index + 1] ?? text.length
    const end = endRaw - (endRaw % 2)
    const content = decodeUtf16(text.subarray(start, end))
      .replace(/\u0000+$/g, '')
      .replace(/\u2029/g, '\n')
      .replace(/\r\n?/g, '\n')
    const title = parsed.chapterTitles[index]?.trim() || `第 ${index + 1} 章`
    blocks.push({ type: 'heading', text: title, level: 2 })
    for (const paragraph of content.split('\n')) {
      if (paragraph.trim().length > 0) blocks.push({ type: 'paragraph', text: paragraph.trim() })
    }
  }
  return blocks
}

export function openUmdNovel(bytes: Uint8Array, fallbackTitle: string): NovelSource {
  const parsed = parseUmd(bytes)
  const blocks = textBlocks(parsed)
  if (blocks.length === 0 && parsed.images.length === 0) {
    throw new Error('UMD 中没有可读取的正文或图片')
  }

  // 混合 UMD 的图片没有可靠的行内位置，统一附在正文末尾，至少不丢内容。
  for (let index = 0; index < parsed.images.length; index += 1) {
    blocks.push({ type: 'image', text: '', resource: `umd:image:${index}` })
  }

  const resources = new Map<string, PageBlob>()
  parsed.images.forEach((image, index) => resources.set(`umd:image:${index}`, image))
  if (parsed.cover !== null) resources.set('umd:cover', parsed.cover)

  return buildBlockNovelSource({
    format: 'umd',
    title: parsed.title || fallbackTitle,
    author: parsed.author,
    language: 'zh',
    blocks,
    fallbackTitle,
    coverResource: parsed.cover !== null ? 'umd:cover' : parsed.images.length > 0 ? 'umd:image:0' : null,
    readResource: async (name: string): Promise<PageBlob | null> => {
      const image = resources.get(name)
      return image === undefined ? null : { data: image.data, mediaType: image.mediaType }
    }
  })
}

export function umdImages(bytes: Uint8Array): UmdImage[] {
  return parseUmd(bytes).images
}
