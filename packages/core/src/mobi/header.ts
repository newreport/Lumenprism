/**
 * PalmDB 记录表 + MOBI 头 + EXTH 解析。
 *
 * 全部走 RangeReader：MOBI 单文件能到 100 MB，任何「先 readAll 再切」的写法
 * 都会在多端（尤其手机）直接 OOM。这里只读两次：
 *   1) PalmDB 头 78 字节 + 记录表（8 字节/条）；
 *   2) 记录 0（MOBI 头 + EXTH）。
 */

import type { RangeReader } from '../provider'
import { decodeMobiBytes } from './decode'
import {
  MOBI_COMPRESSION_HUFF_CDIC,
  MOBI_EXTH,
  MOBI_EXTH_VALUE_KEYS,
  MOBI_OFFSET,
  PALM_DB_OFFSET,
  RECORD_ENTRY_SIZE,
  RECORD_LIST_BASE,
  type MobiHeader,
  type MobiSection,
} from './types'

const PALM_DB_HEADER_BYTES = 78
/** MOBI 头至少要到 compression / headerLength 还在，否则连版本都判不出来 */
const MIN_MOBI_HEADER_BYTES = 0x18

/** 大端读取，越界返回 null —— 由调用方区分「文件不完整」与「老版本没有这个字段」。 */
function readU16(bytes: Uint8Array, offset: number): number | null {
  if (offset < 0 || offset + 2 > bytes.length) return null
  return ((bytes[offset] as number) << 8) | (bytes[offset + 1] as number)
}

function readU32(bytes: Uint8Array, offset: number): number | null {
  if (offset < 0 || offset + 4 > bytes.length) return null
  return (
    (((bytes[offset] as number) << 24) |
      ((bytes[offset + 1] as number) << 16) |
      ((bytes[offset + 2] as number) << 8) |
      (bytes[offset + 3] as number)) >>>
    0
  )
}

/** 只用于判断 ident / 魔数，8 字节以内，不需要处理多字节字符。 */
function asciiOf(bytes: Uint8Array, offset: number, length: number): string {
  let text = ''
  for (let i = offset; i < offset + length && i < bytes.length; i += 1) {
    text += String.fromCharCode(bytes[i] as number)
  }
  return text
}

function decodeText(bytes: Uint8Array, codepage: number): string {
  return decodeMobiBytes(bytes, codepage).replace(/\u0000+$/g, '').trim()
}

/**
 * 读记录表。
 *
 * ★ 记录表基址是 0x4E（78），不是 0x52 / 0x56 —— 见 docs/MOBI-FORMAT.md §1.1。
 * 少算 4 字节会让所有 offset 整体错位，症状是「每条记录都以垃圾字节开头」。
 */
export async function readMobiSections(read: RangeReader, fileSize: number): Promise<MobiSection[]> {
  if (!Number.isFinite(fileSize) || fileSize <= 0) {
    throw new Error('文件为空，无法按 MOBI 解析')
  }
  if (fileSize < PALM_DB_HEADER_BYTES) {
    throw new Error(`MOBI 文件不完整：文件只有 ${fileSize} 字节，不足 PalmDB 头的 78 字节`)
  }

  const head = await read(0, PALM_DB_HEADER_BYTES)
  if (head.length < PALM_DB_HEADER_BYTES) {
    throw new Error(`MOBI 文件不完整：PalmDB 头只读到 ${head.length} 字节`)
  }

  // 魔数 = type(4) + creator(4)；MOBI 为 'BOOK' + 'MOBI'
  const ident = asciiOf(head, PALM_DB_OFFSET.type, 8)
  if (ident !== 'BOOKMOBI') {
    throw new Error('这不是 MOBI 文件：缺少 BOOKMOBI 文件标识')
  }

  const recordCount = readU16(head, PALM_DB_OFFSET.numRecords)
  if (recordCount === null || recordCount <= 0) {
    throw new Error('MOBI 文件不完整：记录表为空')
  }

  const tableBytes = recordCount * RECORD_ENTRY_SIZE
  const table = await read(RECORD_LIST_BASE, tableBytes)
  if (table.length < tableBytes) {
    throw new Error(
      `MOBI 文件不完整：记录表需要 ${tableBytes} 字节，实际只读到 ${table.length} 字节`,
    )
  }

  const offsets: number[] = []
  for (let i = 0; i < recordCount; i += 1) {
    const offset = readU32(table, i * RECORD_ENTRY_SIZE)
    if (offset === null) throw new Error('MOBI 文件不完整：记录表读取越界')
    offsets.push(offset)
  }

  const sections: MobiSection[] = []
  for (let i = 0; i < recordCount; i += 1) {
    const offset = offsets[i] as number
    // 末条记录的结束位置只能靠文件长度兜底
    const next = i + 1 < recordCount ? (offsets[i + 1] as number) : fileSize
    if (!Number.isFinite(offset) || offset >= fileSize) {
      throw new Error(`MOBI 文件不完整：第 ${i} 条记录的偏移 ${offset} 越界`)
    }
    sections.push({ index: i, offset, length: Math.max(0, next - offset) })
  }
  return sections
}

interface ExthRecord {
  /** 字符串型条目（按 codepage 解码后去掉 NUL） */
  text: Map<number, string>
  /** 数值型条目（u32 大端），供 CoverOffset / ThumbOffset 这类索引使用 */
  value: Map<number, number>
}

/**
 * 解析 EXTH。
 *
 * 位置 = 记录0起点 + 16（PalmDOC 头）+ headerLength；长度在 exthOffset+4 处，
 * 且要**向上对齐到 4 字节**才覆盖得住最后一条（calibre 的 headers.py 同款算法）。
 */
function parseExth(record0: Uint8Array, headerLength: number, codepage: number): ExthRecord {
  const result: ExthRecord = { text: new Map(), value: new Map() }
  const exthFlags = readU32(record0, MOBI_OFFSET.exthFlags)
  // bit 0x40 = 存在 EXTH 段
  if (exthFlags === null || (exthFlags & 0x40) === 0) return result

  const exthOffset = 16 + headerLength
  const magic = asciiOf(record0, exthOffset, 4)
  if (magic !== 'EXTH') return result

  const rawLength = readU32(record0, exthOffset + 4)
  if (rawLength === null) return result
  // 对齐前先夹到实际可读范围：坏文件里 rawLength 可能是天文数字
  const aligned = Math.min(((rawLength + 3) >> 2) << 2, record0.length - exthOffset)
  if (aligned < 12) return result

  const blob = record0.subarray(exthOffset, exthOffset + aligned)
  const count = readU32(blob, 8)
  if (count === null) return result

  let pos = 12
  for (let i = 0; i < count; i += 1) {
    const id = readU32(blob, pos)
    const size = readU32(blob, pos + 4)
    if (id === null || size === null || size < 8 || pos + size > blob.length) break
    const data = blob.subarray(pos + 8, pos + size)
    pos += size

    // 同一 id 在 EXTH 里可能是「4 字节大端整数」（CoverOffset 这类索引），
    // 按字符串解码只会得到乱码；值键单独按数值存一份。
    if (MOBI_EXTH_VALUE_KEYS.has(id) && data.length >= 4) {
      result.value.set(id, readU32(data, 0) ?? 0)
    }
    result.text.set(id, decodeText(data, codepage))
  }
  return result
}

/**
 * 读 MOBI 头。
 *
 * 注意：DRM 只在这里**标记**（drmEncrypted），不抛错 —— 扫描期需要拿到元数据
 * 才能给用户「这是加密书」的解释；真正拒绝读取发生在 readMobiText。
 */
export async function readMobiHeader(read: RangeReader, fileSize: number): Promise<MobiHeader> {
  const sections = await readMobiSections(read, fileSize)
  const record0 = sections[0]
  if (record0 === undefined) throw new Error('MOBI 文件不完整：缺少记录 0（文件头）')

  // 记录 0 的实际长度 = 记录 1 的偏移 − 记录 0 的偏移；读到记录 0 结尾即可，
  // 不按 headerLength 读，因为 EXTH 就在 headerLength 之后。
  const raw = await read(record0.offset, record0.length)
  if (raw.length < MIN_MOBI_HEADER_BYTES) {
    throw new Error(`MOBI 文件不完整：文件头只有 ${raw.length} 字节`)
  }

  const compression = readU16(raw, MOBI_OFFSET.compression) ?? 0
  const textLength = readU32(raw, MOBI_OFFSET.textLength) ?? 0
  const textRecordCount = readU16(raw, MOBI_OFFSET.textRecordCount) ?? 0
  const recordSize = readU16(raw, MOBI_OFFSET.recordSize) ?? 0
  const encryptionType = readU16(raw, MOBI_OFFSET.encryptionType) ?? 0
  const headerLength = readU32(raw, MOBI_OFFSET.headerLength) ?? 0
  const mobiType = readU32(raw, MOBI_OFFSET.mobiType) ?? 0
  const codepage = readU32(raw, MOBI_OFFSET.codepage) ?? 1252
  const mobiVersion = readU32(raw, MOBI_OFFSET.mobiVersion) ?? 0

  // headLength 异常（0 / 超过记录长度）说明头是坏的，别拿它去算 EXTH 偏移
  if (headerLength <= 0 || 16 + headerLength > raw.length) {
    throw new Error(`MOBI 头长度异常（${headerLength}），文件可能已损坏`)
  }

  // ncxIndex / extraFlags 只在足够新的头里存在
  const ncxIndex = readU32(raw, MOBI_OFFSET.ncxIndex) ?? 0xffffffff
  const rawExtraFlags = readU16(raw, MOBI_OFFSET.extraFlags)
  // extraFlags 的位置落在 MOBI 头的扩展区，老版本（headerLength < 0xE4）没有它
  const extraFlags = headerLength >= 0xe4 && rawExtraFlags !== null ? rawExtraFlags : 0

  // firstResourceIndex 指向第一个资源记录。部分 KF8 / 老文件写 0xFFFFFFFF，
  // 此时退回「文本记录之后的下一条」，至少不会把正文当图片读。
  const rawFirstResource = readU32(raw, MOBI_OFFSET.firstResourceIndex)
  let firstResourceIndex =
    rawFirstResource === null || rawFirstResource === 0xffffffff || rawFirstResource === 0
      ? 0
      : rawFirstResource
  if (firstResourceIndex === 0 || firstResourceIndex >= sections.length) {
    firstResourceIndex = Math.min(textRecordCount + 1, Math.max(0, sections.length - 1))
  }

  const exth = parseExth(raw, headerLength, codepage)

  const fullNameOffset = readU32(raw, MOBI_OFFSET.titleOffset) ?? 0
  const fullNameLength = readU32(raw, MOBI_OFFSET.titleLength) ?? 0
  let title = ''
  if (fullNameOffset > 0 && fullNameLength > 0 && fullNameOffset + fullNameLength <= raw.length) {
    title = decodeText(raw.subarray(fullNameOffset, fullNameOffset + fullNameLength), codepage)
  }

  const bookTypeRaw = exth.text.get(MOBI_EXTH.bookType) ?? null
  const fixedLayoutRaw = exth.text.get(MOBI_EXTH.fixedLayout) ?? null
  const originalResolution = exth.text.get(MOBI_EXTH.originalResolution)
  const language = exth.text.get(MOBI_EXTH.contentLanguageTag) ?? null

  const coverOffset = exth.value.get(MOBI_EXTH.coverOffset)
  const thumbOffset = exth.value.get(MOBI_EXTH.thumbOffset)

  return {
    compression,
    textRecordCount,
    recordSize,
    encryptionType,
    headerLength,
    codepage,
    fullNameOffset,
    fullNameLength,
    title,
    author: exth.text.get(MOBI_EXTH.author) ?? null,
    publisher: exth.text.get(MOBI_EXTH.publisher) ?? null,
    published: exth.text.get(MOBI_EXTH.published) ?? null,
    language,
    coverOffset: coverOffset === undefined ? null : coverOffset,
    thumbOffset: thumbOffset === undefined ? null : thumbOffset,
    firstResourceIndex,
    firstNonTextIndex: textRecordCount + 1,
    ncxIndex,
    extraFlags,
    bookType: bookTypeRaw === null || bookTypeRaw.length === 0 ? null : bookTypeRaw.toLowerCase(),
    fixedLayout: fixedLayoutRaw !== null && fixedLayoutRaw.trim().toLowerCase() === 'true',
    originalResolution: originalResolution === undefined || originalResolution.length === 0 ? null : originalResolution,
    drmEncrypted: encryptionType !== 0,
    mobiType,
    mobiVersion,
    textLength,
  }
}

/** 按绝对记录下标读一条记录；越界返回 null，让调用方决定是跳过还是报错。 */
export async function readMobiSection(
  read: RangeReader,
  sections: MobiSection[],
  index: number,
): Promise<Uint8Array | null> {
  const section = sections[index]
  if (section === undefined || section.length <= 0) return null
  const bytes = await read(section.offset, section.length)
  return bytes.length > 0 ? bytes : null
}

/** 该头是否需要 HUFF/CDIC 解压。本批次未实现，调用方应给出明确错误而不是硬解。 */
export function isHuffCompression(header: MobiHeader): boolean {
  return header.compression === MOBI_COMPRESSION_HUFF_CDIC
}
