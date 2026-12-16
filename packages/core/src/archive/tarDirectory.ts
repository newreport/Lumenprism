/**
 * TAR / CBT 目录解析与条目提取（纯字节操作）。
 *
 * TAR 没有 ZIP 那样的中央目录，只能从 0 开始逐条走 512 字节头；因此这里：
 *  1. 只读头与长文件名数据，不解整包；
 *  2. 条目数、单条 1GB、名字长度都设上限，损坏文件不会把主进程拖死；
 *  3. 支持 ustar prefix、GNU longname（L）与最常见的 pax path 记录。
 */

import type { RangeReader } from '../provider'
import { natCompare } from '../util/natural'
import { isImageName } from './zipDirectory'

export interface TarEntry {
  name: string
  size: number
  /** 文件数据在 TAR 内的起始偏移 */
  dataOffset: number
  mtime: number | null
  isDirectory: boolean
}

const BLOCK = 512
const MAX_ENTRIES = 20000
const MAX_NAME_BYTES = 4096
const MAX_ENTRY_BYTES = 1024 * 1024 * 1024

function toView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function cString(bytes: Uint8Array, start: number, length: number): string {
  let end = start
  const limit = Math.min(bytes.length, start + length)
  while (end < limit && bytes[end] !== 0) end += 1
  let out = ''
  for (let i = start; i < end; i += 1) out += String.fromCharCode(bytes[i] ?? 0)
  return out
}

export function parseOctal(bytes: Uint8Array, start: number, length: number): number {
  const text = cString(bytes, start, length).trim()
  if (text.length === 0) return 0
  const value = Number.parseInt(text.replace(/[^0-7]/g, ''), 8)
  return Number.isFinite(value) && value >= 0 ? value : 0
}

/** GNU base-256 数值：首字节最高位为 1，其余位按大端补码解释。 */
export function parseNumeric(bytes: Uint8Array, start: number, length: number): number {
  if (length <= 0) return 0
  const first = bytes[start] ?? 0
  if ((first & 0x80) === 0) return parseOctal(bytes, start, length)
  let value = 0
  for (let i = start + 1; i < start + length; i += 1) value = value * 256 + (bytes[i] ?? 0)
  if ((first & 0x40) !== 0) {
    let negative = value
    const scale = 256 ** (length - 1)
    negative -= scale
    return Math.max(0, negative)
  }
  return value
}

function isZeroBlock(bytes: Uint8Array): boolean {
  for (const byte of bytes) if (byte !== 0) return false
  return true
}

export function normalizeTarName(name: string): string {
  return name.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+/g, '/')
}

export function skipEntryName(name: string, isDirectory: boolean): boolean {
  if (isDirectory || name.length === 0) return true
  const segments = name.split('/')
  for (const segment of segments) {
    if (segment === '__MACOSX') return true
    if (segment.startsWith('.')) return true
  }
  return false
}

interface RawHeader {
  name: string
  size: number
  mtime: number | null
  type: string
  isDirectory: boolean
}

function parseHeader(block: Uint8Array): RawHeader {
  if (block.length < BLOCK) throw new Error('TAR 头不足 512 字节，文件可能被截断')
  const name = cString(block, 0, 100)
  const prefix = cString(block, 345, 155)
  const fullName = prefix.length > 0 ? `${prefix}/${name}` : name
  const size = parseNumeric(block, 124, 12)
  const mtime = parseNumeric(block, 136, 12)
  const type = String.fromCharCode(block[156] ?? 0)
  return {
    name: normalizeTarName(fullName),
    size,
    mtime: mtime > 0 ? mtime * 1000 : null,
    type,
    isDirectory: type === '5' || fullName.endsWith('/')
  }
}

export function paxPath(text: string): string | null {
  // 形如 "30 path=foo/bar.png\n"；只取 path，长度字段不是可信输入。
  for (const line of text.split('\n')) {
    const index = line.indexOf('path=')
    if (index >= 0) return line.slice(index + 5)
  }
  return null
}

export async function readTarDirectory(size: number, range: RangeReader): Promise<TarEntry[]> {
  if (!Number.isFinite(size) || size < BLOCK) return []
  const entries: TarEntry[] = []
  let offset = 0
  let pendingLongName: string | null = null
  let pendingPaxPath: string | null = null

  while (offset + BLOCK <= size && entries.length < MAX_ENTRIES) {
    const headerBytes = await range(offset, BLOCK)
    if (headerBytes.length < BLOCK) break
    if (isZeroBlock(headerBytes)) break

    const header = parseHeader(headerBytes)
    const dataOffset = offset + BLOCK
    if (!Number.isFinite(header.size) || header.size < 0) {
      throw new Error(`TAR 条目「${header.name}」的长度非法`)
    }
    if (header.size > MAX_ENTRY_BYTES) {
      throw new Error(`TAR 条目「${header.name}」超过 1GB，拒绝解析`)
    }

    // GNU longname / pax 是元数据条目，本身不进入目录。
    if (header.type === 'L' || header.type === 'x') {
      const metaLength = Math.min(header.size, MAX_NAME_BYTES)
      const metaBytes = metaLength > 0 ? await range(dataOffset, metaLength) : new Uint8Array(0)
      const text = new TextDecoder().decode(metaBytes).replace(/\0+$/g, '')
      const longName = header.type === 'L' ? text : paxPath(text)
      if (longName !== null) {
        if (header.type === 'L') pendingLongName = normalizeTarName(longName)
        else pendingPaxPath = normalizeTarName(longName)
      }
    } else if (header.type === 'K' || header.type === 'g') {
      // 长链接名 / 全局 pax 头：跳过即可，图片页不依赖链接目标。
    } else {
      const name = pendingPaxPath ?? pendingLongName ?? header.name
      pendingPaxPath = null
      pendingLongName = null
      if (name.length > 0 && !skipEntryName(name, header.isDirectory)) {
        entries.push({
          name,
          size: header.size,
          dataOffset,
          mtime: header.mtime,
          isDirectory: header.isDirectory
        })
      }
    }

    const dataBlocks = Math.ceil(header.size / BLOCK)
    offset = dataOffset + dataBlocks * BLOCK
  }

  if (entries.length >= MAX_ENTRIES) {
    throw new Error(`TAR 条目超过 ${MAX_ENTRIES} 个，拒绝解析`)
  }
  return entries
}

export async function extractTarEntry(entry: TarEntry, range: RangeReader): Promise<Uint8Array> {
  if (entry.isDirectory) throw new Error(`条目「${entry.name}」是目录，无法提取`)
  if (entry.size <= 0) return new Uint8Array(0)
  if (entry.size > MAX_ENTRY_BYTES) throw new Error(`条目「${entry.name}」超过 1GB，疑似异常`)
  const bytes = await range(entry.dataOffset, entry.size)
  if (bytes.length !== entry.size) {
    throw new Error(`条目「${entry.name}」读取不完整（${bytes.length}/${entry.size} 字节）`)
  }
  return bytes
}

export async function extractTarEntryHead(
  entry: TarEntry,
  range: RangeReader,
  maxBytes: number,
): Promise<Uint8Array> {
  if (entry.isDirectory) throw new Error(`条目「${entry.name}」是目录，无法提取`)
  if (entry.size <= 0) return new Uint8Array(0)
  return range(entry.dataOffset, Math.min(Math.max(1, Math.trunc(maxBytes)), entry.size))
}

/** 图片条目按完整路径自然序排序，与 ZIP 页源保持同一套页序。 */
export function tarImageEntries(entries: TarEntry[]): TarEntry[] {
  return entries
    .filter((entry) => !entry.isDirectory && isImageName(entry.name))
    .sort((left, right) => natCompare(left.name, right.name))
}
