/**
 * ZIP / CBZ 目录解析与单条目提取（纯字节操作，无文件系统依赖）。
 *
 * 设计约束：
 *  1. 只走 RangeReader 抽样读，绝不 readAll 整包（NAS 上的 2GB 漫画集不能拉全量）。
 *  2. 中央目录一次读入：条目数上限 20000，单条最小 46 字节，目录区理论 < 4MB，
 *     再加 64MB 硬上限保护，避免恶意/损坏文件让上端分配巨量内存。
 *  3. 文件名编码是中文漫画 zip 的头号坑：未置 UTF-8 标志位的条目可能是 GBK，
 *     这里先严格 UTF-8 校验，失败再回退 GBK，最后退 latin1。
 */

import { Inflate, inflateSync } from 'fflate'
import type { RangeReader } from '../provider'
import { natCompare } from '../util/natural'

export interface ZipEntry {
  name: string
  /** 0 = stored，8 = deflate */
  method: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
  crc32: number
  isDirectory: boolean
  mtime: number | null
}

const SIG_EOCD = 0x06054b50
const SIG_CENTRAL_DIRECTORY = 0x02014b50
const SIG_ZIP64_EOCD = 0x06064b50
const SIG_ZIP64_LOCATOR = 0x07064b50
const ZIP64_EXTRA_ID = 0x0001
const SIG_LOCAL_FILE = 0x04034b50

const EOCD_FIXED_SIZE = 22
const MAX_COMMENT_SIZE = 0xffff
/**
 * EOCD 之后允许存在的尾随字节数上限。
 *
 * 只为兼容「文件尾被追加换行 / 下载器分隔符」这类现实文件（实测 4 字节）。
 * 放得太宽会让「注释里的假 EOCD」有机会被当成真目录，所以 64 字节封顶。
 */
const EOCD_TRAILING_TOLERANCE = 64
const MAX_CENTRAL_DIRECTORY_ENTRIES = 20000
const MAX_CENTRAL_DIRECTORY_BYTES = 64 * 1024 * 1024

/** 本包 lib 只有 ES2023（无 DOM / Node 类型），这里声明最小的 TextDecoder 形状。 */
interface MinimalTextDecoder {
  decode(input?: Uint8Array): string
}
declare const TextDecoder:
  | { new (label?: string, options?: { fatal?: boolean }): MinimalTextDecoder }
  | undefined

function toView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function readU64(view: DataView, offset: number): number {
  // 2^53 以内可安全用 number；ZIP 条目尺寸/偏移不会超过这个量级
  const low = view.getUint32(offset, true)
  const high = view.getUint32(offset + 4, true)
  return high * 0x100000000 + low
}

function readU16(view: DataView, offset: number): number {
  return view.getUint16(offset, true)
}

function readU32(view: DataView, offset: number): number {
  return view.getUint32(offset, true)
}

/** DOS date/time（本地时间语义）→ epoch ms；无效日期返回 null。 */
function dosDateTimeToEpoch(modTime: number, modDate: number): number | null {
  if (modDate === 0 && modTime === 0) return null
  const year = 1980 + ((modDate >>> 9) & 0x7f)
  const month = (modDate >>> 5) & 0x0f
  const day = modDate & 0x1f
  const hours = (modTime >>> 11) & 0x1f
  const minutes = (modTime >>> 5) & 0x3f
  const seconds = (modTime & 0x1f) * 2
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const epoch = Date.UTC(year, month - 1, day, hours, minutes, seconds)
  return Number.isFinite(epoch) ? epoch : null
}

/**
 * 严格 UTF-8 解码：任何非法序列（截断、超长编码、代理区、越界码点）返回 null，
 * 而不是像非 fatal 的 TextDecoder 那样插入 \uFFFD —— 后者无法区分「真替换字符」
 * 与「解码失败」，会误判 GBK 文件名为合法 UTF-8。
 */
function decodeUtf8Strict(bytes: Uint8Array): string | null {
  let out = ''
  let i = 0
  while (i < bytes.length) {
    const b0 = bytes[i]
    if (b0 === undefined) return null
    if (b0 < 0x80) {
      out += String.fromCharCode(b0)
      i += 1
      continue
    }
    let extra = 0
    let codePoint = 0
    let lowerBound = 0
    if (b0 >= 0xc2 && b0 <= 0xdf) {
      extra = 1
      codePoint = b0 & 0x1f
      lowerBound = 0x80
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      extra = 2
      codePoint = b0 & 0x0f
      lowerBound = 0x800
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      extra = 3
      codePoint = b0 & 0x07
      lowerBound = 0x10000
    } else {
      return null
    }
    if (i + extra >= bytes.length) return null
    for (let k = 1; k <= extra; k += 1) {
      const next = bytes[i + k]
      if (next === undefined || (next & 0xc0) !== 0x80) return null
      codePoint = (codePoint << 6) | (next & 0x3f)
    }
    if (codePoint < lowerBound || codePoint > 0x10ffff) return null
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) return null
    out += String.fromCodePoint(codePoint)
    i += extra + 1
  }
  return out
}

function decodeGbk(bytes: Uint8Array): string | null {
  if (typeof TextDecoder === 'undefined') return null
  try {
    const decoded = new TextDecoder('gbk').decode(bytes)
    return decoded.length > 0 && !decoded.includes('\uFFFD') ? decoded : null
  } catch {
    // 少数运行时未编译 GBK 码表，交给 latin1 兜底
    return null
  }
}

function decodeLatin1(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i] ?? 0)
  }
  return out
}

/**
 * 条目名解码：UTF-8 标志位可信度有限（大量国产压缩工具写错），
 * 因此即使置位也做一次严格校验，失败继续回退。
 */
function decodeEntryName(bytes: Uint8Array, utf8Flag: boolean): string {
  const utf8 = decodeUtf8Strict(bytes)
  if (utf8Flag) {
    if (utf8 !== null) return utf8
  } else if (utf8 !== null && !utf8.includes('\uFFFD')) {
    return utf8
  }
  const gbk = decodeGbk(bytes)
  if (gbk !== null) return gbk
  return decodeLatin1(bytes)
}

/** 目录项直接丢弃；`__MACOSX/`、隐藏项（`._x`、`.DS_Store`、`.git/`）也一并丢弃。 */
export function shouldSkipEntry(name: string, isDirectory: boolean): boolean {
  if (isDirectory) return true
  if (name.length === 0) return true
  const segments = name.split('/')
  for (const segment of segments) {
    if (segment === '__MACOSX') return true
    if (segment.startsWith('.')) return true
  }
  return false
}

interface EndOfCentralDirectory {
  entries: number
  directorySize: number
  directoryOffset: number
}

/**
 * ZIP64 的 EOCD：定位器紧贴在 EOCD 前 20 字节，记录 EOCD64 的绝对偏移。
 * 条目数 > 65535 或中央目录偏移/尺寸超出 32 位时才会走到这里。
 */
async function readZip64EndOfCentralDirectory(
  eocdOffset: number,
  size: number,
  range: RangeReader,
): Promise<EndOfCentralDirectory> {
  const locatorOffset = eocdOffset - 20
  if (locatorOffset < 0) throw new Error('ZIP64 定位器缺失，文件可能被截断')
  const locator = await range(locatorOffset, 20)
  const locatorView = toView(locator)
  if (locator.length < 20 || readU32(locatorView, 0) !== SIG_ZIP64_LOCATOR) {
    throw new Error('ZIP64 定位器缺失，文件可能被截断')
  }
  const recordOffset = readU64(locatorView, 8)
  if (recordOffset < 0 || recordOffset + 56 > size) {
    throw new Error('ZIP64 目录偏移越界，文件可能被截断')
  }
  const record = await range(recordOffset, 56)
  const view = toView(record)
  if (record.length < 56 || readU32(view, 0) !== SIG_ZIP64_EOCD) {
    throw new Error('ZIP64 目录头损坏，无法读取')
  }
  const entries = readU64(view, 32)
  const directorySize = readU64(view, 40)
  const directoryOffset = readU64(view, 48)
  if (directoryOffset + directorySize > size) {
    throw new Error('ZIP64 中央目录偏移越界，文件可能被截断')
  }
  return { entries, directorySize, directoryOffset }
}

async function readEndOfCentralDirectory(size: number, range: RangeReader): Promise<EndOfCentralDirectory> {
  if (size < EOCD_FIXED_SIZE) {
    throw new Error(`文件过小（${size} 字节），不是有效的 ZIP`)
  }
  const tailLength = Math.min(size, EOCD_FIXED_SIZE + MAX_COMMENT_SIZE)
  const tailStart = size - tailLength
  const tail = await range(tailStart, tailLength)
  if (tail.length < EOCD_FIXED_SIZE) {
    throw new Error(`ZIP 尾部读取不完整（期望 ${tailLength} 字节，实际 ${tail.length} 字节）`)
  }
  const view = toView(tail)
  /**
   * 尾随字节容忍。
   *
   * 规范要求 EOCD 的注释长度正好吃到文件末尾，但现实里常见「EOCD 之后又追加了
   * 换行 / 下载器写的分隔符」的 EPUB（实测 `示例.epub`
   * 在 EOCD 后多了 4 字节 `\r\n--`）。旧实现要求严格相等，于是把好文件判成
   * 「未找到 EOCD」。
   *
   * 修法：先找**严格对齐文件尾**的 EOCD（防注释里出现假签名）；找不到时，
   * 允许尾部有少量多余字节，但要求中央目录偏移/尺寸落在文件内。
   * 仍然不接受「注释长度越过文件尾」的候选。
   */
  let fallback: EndOfCentralDirectory | null = null
  for (let i = tail.length - EOCD_FIXED_SIZE; i >= 0; i -= 1) {
    if (readU32(view, i) !== SIG_EOCD) continue
    const commentLength = readU16(view, i + 20)
    const declaredEnd = i + EOCD_FIXED_SIZE + commentLength
    // 注释长度不可能越过文件尾；越过的候选只可能是错位读到的假签名
    if (declaredEnd > tail.length) continue
    const entriesOnDisk = readU16(view, i + 8)
    const entries = readU16(view, i + 10)
    const directorySize = readU32(view, i + 12)
    const directoryOffset = readU32(view, i + 16)
    if (
      entries === 0xffff ||
      entriesOnDisk === 0xffff ||
      directorySize === 0xffffffff ||
      directoryOffset === 0xffffffff
    ) {
      // ZIP64：EOCD 之前 20 字节是定位器，再跳一次才是真正的 EOCD64
      if (declaredEnd !== tail.length) continue
      const zip64 = await readZip64EndOfCentralDirectory(tailStart + i, size, range)
      if (zip64.entries > MAX_CENTRAL_DIRECTORY_ENTRIES) {
        throw new Error(`ZIP 条目数 ${zip64.entries} 超过上限 ${MAX_CENTRAL_DIRECTORY_ENTRIES}，疑似非正常漫画包`)
      }
      return zip64
    }
    if (entries > MAX_CENTRAL_DIRECTORY_ENTRIES) {
      throw new Error(`ZIP 条目数 ${entries} 超过上限 ${MAX_CENTRAL_DIRECTORY_ENTRIES}，疑似非正常漫画包`)
    }
    const candidate = { entries, directorySize, directoryOffset }
    if (declaredEnd === tail.length) return candidate
    // 容忍少量尾随字节；同时要求目录确实落在文件内，避免把假签名当候选
    if (
      fallback === null &&
      tail.length - declaredEnd <= EOCD_TRAILING_TOLERANCE &&
      directoryOffset + directorySize <= size
    ) {
      fallback = candidate
    }
  }
  if (fallback !== null) return fallback
  throw new Error('未找到 ZIP 中央目录结尾标记（EOCD），文件可能损坏或不是 ZIP')
}

/**
 * 只读中央目录，不读条目数据。返回的条目已剔除目录项 / `__MACOSX` / 隐藏项，
 * 顺序为原始写入顺序（页序由 imageEntries 决定）。
 */
export async function readZipDirectory(size: number, range: RangeReader): Promise<ZipEntry[]> {
  const eocd = await readEndOfCentralDirectory(size, range)
  if (eocd.entries === 0 || eocd.directorySize === 0) return []
  if (eocd.directorySize > MAX_CENTRAL_DIRECTORY_BYTES) {
    throw new Error(`ZIP 中央目录 ${eocd.directorySize} 字节超出上限，拒绝解析`)
  }
  if (eocd.directoryOffset + eocd.directorySize > size) {
    throw new Error('ZIP 中央目录偏移越界，文件可能被截断')
  }

  const directory = await range(eocd.directoryOffset, eocd.directorySize)
  const view = toView(directory)
  const entries: ZipEntry[] = []
  let cursor = 0

  for (let index = 0; index < eocd.entries; index += 1) {
    if (cursor + 46 > directory.length) break
    if (readU32(view, cursor) !== SIG_CENTRAL_DIRECTORY) break
    const flags = readU16(view, cursor + 8)
    const method = readU16(view, cursor + 10)
    const modTime = readU16(view, cursor + 12)
    const modDate = readU16(view, cursor + 14)
    const crc32 = readU32(view, cursor + 16)
    let compressedSize = readU32(view, cursor + 20)
    let uncompressedSize = readU32(view, cursor + 24)
    const nameLength = readU16(view, cursor + 28)
    const extraLength = readU16(view, cursor + 30)
    const commentLength = readU16(view, cursor + 32)
    const externalAttributes = readU32(view, cursor + 38)
    let localHeaderOffset = readU32(view, cursor + 42)

    const nameStart = cursor + 46
    const nextCursor = nameStart + nameLength + extraLength + commentLength
    if (nextCursor > directory.length) break
    const nameBytes = directory.subarray(nameStart, nameStart + nameLength)
    const name = decodeEntryName(nameBytes, (flags & 0x0800) !== 0)

    // ZIP64 扩展字段：只有被写成 0xFFFFFFFF 的字段才出现在这里，顺序固定为
    // 未压缩大小 → 压缩大小 → 本地头偏移 → 分卷号。真实漫画包里很常见。
    if (extraLength > 0) {
      const extraStart = nameStart + nameLength
      const extraEnd = extraStart + extraLength
      let probe = extraStart
      while (probe + 4 <= extraEnd) {
        const fieldId = readU16(view, probe)
        const fieldSize = readU16(view, probe + 2)
        if (fieldId === ZIP64_EXTRA_ID) {
          let valueAt = probe + 4
          if (uncompressedSize === 0xffffffff && valueAt + 8 <= extraEnd) {
            uncompressedSize = readU64(view, valueAt)
            valueAt += 8
          }
          if (compressedSize === 0xffffffff && valueAt + 8 <= extraEnd) {
            compressedSize = readU64(view, valueAt)
            valueAt += 8
          }
          if (localHeaderOffset === 0xffffffff && valueAt + 8 <= extraEnd) {
            localHeaderOffset = readU64(view, valueAt)
            valueAt += 8
          }
          break
        }
        probe += 4 + fieldSize
      }
    }

    cursor = nextCursor

    // 目录位有两种来源，字段位置不同，绝不能混着取同一个字节：
    //  - MS-DOS：属性在 externalAttributes 的**低 16 位**（0x10 = directory）
    //  - Unix：st_mode 在**高 16 位**（S_IFDIR = 0x4000）
    // 早期实现取 `(attr >>> 16) & 0xff` 当 DOS 属性，实际取到的是 Unix 权限低位，
    // 0o664 这类权限会被误判成 0x10 → 真实 EPUB 整包条目被全部跳过（返回 0 条）。
    const lowWord = externalAttributes & 0xffff
    const unixMode = externalAttributes >>> 16
    const isDirectory =
      name.endsWith('/') || (lowWord & 0x10) !== 0 || (unixMode & 0xf000) === 0x4000
    if (shouldSkipEntry(name, isDirectory)) continue

    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      crc32: crc32 >>> 0,
      isDirectory,
      mtime: dosDateTimeToEpoch(modTime, modDate),
    })
  }

  return entries
}

/**
 * 提取单个条目字节。数据区起点必须以本地文件头的 nameLen/extraLen 计算 ——
 * 中央目录里的 extra 与本地文件头的 extra 长度经常不同，直接用中央目录值会错位。
 */
export async function extractZipEntry(entry: ZipEntry, range: RangeReader): Promise<Uint8Array> {
  if (entry.isDirectory) throw new Error(`条目「${entry.name}」是目录，无法提取`)
  if (entry.compressedSize === 0 && entry.uncompressedSize === 0) return new Uint8Array(0)
  if (entry.uncompressedSize > 1024 * 1024 * 1024) {
    throw new Error(`条目「${entry.name}」解压后超过 1GB，疑似异常`)
  }

  const header = await range(entry.localHeaderOffset, 30)
  if (header.length < 30) {
    throw new Error(`条目「${entry.name}」本地文件头读取不完整`)
  }
  const headerView = toView(header)
  if (readU32(headerView, 0) !== SIG_LOCAL_FILE) {
    throw new Error(`条目「${entry.name}」本地文件头签名损坏`)
  }
  const nameLength = readU16(headerView, 26)
  const extraLength = readU16(headerView, 28)
  const dataStart = entry.localHeaderOffset + 30 + nameLength + extraLength

  const raw = await range(dataStart, entry.compressedSize)
  if (raw.length < entry.compressedSize) {
    throw new Error(
      `条目「${entry.name}」数据不完整（期望 ${entry.compressedSize} 字节，实际 ${raw.length} 字节）`,
    )
  }

  if (entry.method === 0) {
    if (raw.length !== entry.uncompressedSize) {
      throw new Error(`条目「${entry.name}」存储长度与目录记录不一致`)
    }
    return raw
  }
  if (entry.method === 8) {
    const inflated = inflateSync(raw)
    if (inflated.length !== entry.uncompressedSize) {
      throw new Error(
        `条目「${entry.name}」解压长度与目录记录不一致（${inflated.length} ≠ ${entry.uncompressedSize}）`,
      )
    }
    return inflated
  }
  throw new Error(`不支持的压缩方式 (method=${entry.method})：「${entry.name}」`)
}

/**
 * 提取单个条目的**前 maxBytes 字节**。
 *
 * 与 `extractZipEntry` 的差别只在“够用就停”：后台只需要图片文件头，
 * 2400×3390 的 JPEG 有几百 KB，整页解压会把读一本书变成读几十 MB。
 * deflate 条目按 64KB 从 RangeReader 取压缩块，边取边膨胀，
 * 达到 maxBytes 立刻停止，不再读后面的网络块。
 */
export async function extractZipEntryHead(
  entry: ZipEntry,
  range: RangeReader,
  maxBytes: number,
): Promise<Uint8Array> {
  if (entry.isDirectory) throw new Error(`条目「${entry.name}」是目录，无法提取`)
  const limit = Math.max(1, Math.trunc(maxBytes))
  if (entry.compressedSize === 0 && entry.uncompressedSize === 0) return new Uint8Array(0)

  const header = await range(entry.localHeaderOffset, 30)
  if (header.length < 30) {
    throw new Error(`条目「${entry.name}」本地文件头读取不完整`)
  }
  const headerView = toView(header)
  if (readU32(headerView, 0) !== SIG_LOCAL_FILE) {
    throw new Error(`条目「${entry.name}」本地文件头签名损坏`)
  }
  const nameLength = readU16(headerView, 26)
  const extraLength = readU16(headerView, 28)
  const dataStart = entry.localHeaderOffset + 30 + nameLength + extraLength

  // stored：直接读前 limit 字节，根本不碰后面的数据区
  if (entry.method === 0) {
    return range(dataStart, Math.min(limit, entry.uncompressedSize))
  }
  if (entry.method !== 8) {
    throw new Error(`不支持的压缩方式 (method=${entry.method})：「${entry.name}」`)
  }

  const chunks: Uint8Array[] = []
  let produced = 0
  const inflator = new Inflate((chunk) => {
    if (produced >= limit) return
    const take = chunk.subarray(0, Math.min(chunk.length, limit - produced))
    if (take.length === 0) return
    chunks.push(take.slice())
    produced += take.length
  })

  const CHUNK = 64 * 1024
  let consumed = 0
  while (consumed < entry.compressedSize && produced < limit) {
    const want = Math.min(CHUNK, entry.compressedSize - consumed)
    const chunk = await range(dataStart + consumed, want)
    if (chunk.length === 0) break
    consumed += chunk.length
    inflator.push(chunk, consumed >= entry.compressedSize)
  }

  if (produced === 0) return new Uint8Array(0)
  const out = new Uint8Array(produced)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'webp', 'gif', 'avif', 'bmp', 'jxl'])
const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'mdown', 'mkd', 'text'])

export function extensionLower(name: string): string {
  const slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'))
  const base = slash >= 0 ? name.slice(slash + 1) : name
  const dot = base.lastIndexOf('.')
  if (dot < 0 || dot === base.length - 1) return ''
  return base.slice(dot + 1).toLowerCase()
}

export function isImageName(name: string): boolean {
  return IMAGE_EXTENSIONS.has(extensionLower(name))
}

export function isTextName(name: string): boolean {
  return TEXT_EXTENSIONS.has(extensionLower(name))
}

/**
 * 图片条目按自然序排序 —— 漫画页序的唯一来源。
 * 排序键是完整路径：同目录内按文件名自然序，跨目录按路径自然序，
 * 保证 `vol1/01.jpg` 与 `vol1/02.jpg` 不会被 `vol10` 插队。
 */
export function imageEntries(entries: ZipEntry[]): ZipEntry[] {
  return entries
    .filter((entry) => !entry.isDirectory && isImageName(entry.name))
    .sort((left, right) => natCompare(left.name, right.name))
}

/** 仅供单元测试：ZIP 条目名严格 UTF-8 解码（与 mobi/decode 的同名导出区分）。 */
export { decodeUtf8Strict as decodeZipUtf8Strict }
