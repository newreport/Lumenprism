/**
 * 纯 PalmDOC（`.prc` / `.pdb` 里的 TEXtREAd）支持。
 *
 * 与 MOBI 的区别：MOBI 在记录 0 的 16 字节 PalmDOC 头后面**还挂着一个 MOBI 头**，
 * 纯 PalmDOC 没有 —— 记录 0 就是那 16 字节，正文从记录 1 开始。
 * 很多老电子书站打包出来的 `.prc` 都是这种形态，识别它只需要看 PalmDB 头的
 * type+creator 是 `TEXtREAd` 而不是 `BOOKMOBI`。
 *
 * 仍然只走 RangeReader：记录表在文件头，正文按记录逐条读，不整包读入。
 */

import type { RangeReader } from '../provider'
import {
  MOBI_COMPRESSION_HUFF_CDIC,
  MOBI_COMPRESSION_NONE,
  MOBI_COMPRESSION_PALMDOC,
  MOBI_OFFSET,
  PALM_DB_OFFSET,
  RECORD_ENTRY_SIZE,
  RECORD_LIST_BASE,
  type MobiSection
} from './types'
import { decompressPalmDoc } from './palmdoc'

const PALM_DB_HEADER_BYTES = 78
const PALM_DOC_HEADER_BYTES = 16

/** PalmDB 的 type+creator（8 字节 ASCII），用于区分 MOBI 与纯 PalmDOC。 */
export function palmIdentOf(head: Uint8Array): string {
  if (head.length < PALM_DB_OFFSET.creator + 4) return ''
  let text = ''
  for (let i = PALM_DB_OFFSET.type; i < PALM_DB_OFFSET.type + 8; i += 1) {
    text += String.fromCharCode(head[i] as number)
  }
  return text
}

/** `TEXtREAd` 是纯 PalmDOC 的标准 ident；`BOOKMOBI` 走 MOBI 分支。 */
export function isPalmDocIdent(ident: string): boolean {
  return ident === 'TEXtREAd'
}

export interface PalmDocHeader {
  compression: number
  /** 解压后的正文长度（字节），只用于完整性判断 */
  textLength: number
  textRecordCount: number
  recordSize: number
  encryption: number
}

function readU16(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] as number) << 8) | (bytes[offset + 1] as number)
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] as number) << 24) |
      ((bytes[offset + 1] as number) << 16) |
      ((bytes[offset + 2] as number) << 8) |
      (bytes[offset + 3] as number)) >>>
    0
  )
}

/** 读 PalmDB 记录表（不做 ident 校验，调用方已经判过是 PalmDOC）。 */
export async function readPalmDocSections(
  read: RangeReader,
  fileSize: number
): Promise<MobiSection[]> {
  if (!Number.isFinite(fileSize) || fileSize < PALM_DB_HEADER_BYTES) {
    throw new Error('PalmDOC 文件不完整：不足 PalmDB 头长度')
  }
  const head = await read(0, PALM_DB_HEADER_BYTES)
  const recordCount = readU16(head, PALM_DB_OFFSET.numRecords)
  if (recordCount <= 0) throw new Error('PalmDOC 文件不完整：记录表为空')

  const tableBytes = recordCount * RECORD_ENTRY_SIZE
  const table = await read(RECORD_LIST_BASE, tableBytes)
  if (table.length < tableBytes) throw new Error('PalmDOC 文件不完整：记录表截断')

  const offsets: number[] = []
  for (let i = 0; i < recordCount; i += 1) {
    const offset = readU32(table, i * RECORD_ENTRY_SIZE)
    if (offset >= fileSize) throw new Error(`PalmDOC 记录 ${i} 偏移越界`)
    offsets.push(offset)
  }

  const sections: MobiSection[] = []
  for (let i = 0; i < recordCount; i += 1) {
    const offset = offsets[i] as number
    const next = i + 1 < recordCount ? (offsets[i + 1] as number) : fileSize
    sections.push({ index: i, offset, length: Math.max(0, next - offset) })
  }
  return sections
}

/** 记录 0 的 16 字节头。 */
export async function readPalmDocHeader(
  read: RangeReader,
  sections: MobiSection[]
): Promise<PalmDocHeader> {
  const first = sections[0]
  if (first === undefined) throw new Error('PalmDOC 文件不完整：缺少记录 0')
  const bytes = await read(first.offset, Math.min(first.length, PALM_DOC_HEADER_BYTES))
  if (bytes.length < PALM_DOC_HEADER_BYTES) throw new Error('PalmDOC 文件不完整：头部被截断')
  return {
    compression: readU16(bytes, MOBI_OFFSET.compression),
    textLength: readU32(bytes, MOBI_OFFSET.textLength),
    textRecordCount: readU16(bytes, MOBI_OFFSET.textRecordCount),
    recordSize: readU16(bytes, MOBI_OFFSET.recordSize),
    encryption: readU16(bytes, MOBI_OFFSET.encryptionType)
  }
}

/**
 * 按记录解压出整段正文。
 *
 * 纯 PalmDOC 没有 MOBI 的 extraFlags 尾数据，所以不需要 trimTrailingEntries。
 */
export async function readPalmDocText(
  read: RangeReader,
  sections: MobiSection[],
  header: PalmDocHeader
): Promise<Uint8Array> {
  if (header.encryption !== 0) {
    throw new Error('这本 PalmDOC 带加密（DRM），无法解析')
  }
  if (header.compression === MOBI_COMPRESSION_HUFF_CDIC) {
    throw new Error('这本 PalmDOC 用了 HUFF/CDIC 压缩，暂不支持')
  }
  if (header.compression !== MOBI_COMPRESSION_NONE && header.compression !== MOBI_COMPRESSION_PALMDOC) {
    throw new Error(`未知的 PalmDOC 压缩方式：${header.compression}`)
  }

  const count = Math.min(header.textRecordCount, sections.length - 1)
  if (count <= 0) throw new Error('PalmDOC 文件里没有正文记录')

  const pieces: Uint8Array[] = []
  let total = 0
  for (let i = 1; i <= count; i += 1) {
    const section = sections[i]
    if (section === undefined || section.length <= 0) continue
    const raw = await read(section.offset, section.length)
    const piece = header.compression === MOBI_COMPRESSION_PALMDOC ? decompressPalmDoc(raw) : raw
    pieces.push(piece)
    total += piece.length
  }

  const out = new Uint8Array(total)
  let cursor = 0
  for (const piece of pieces) {
    out.set(piece, cursor)
    cursor += piece.length
  }
  return header.textLength > 0 && header.textLength < out.length
    ? out.subarray(0, header.textLength)
    : out
}
