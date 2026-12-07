/**
 * 本地词典（B6-T50）：StarDict 与 MDict（.mdx）的纯函数解析。
 *
 * 这一层不碰文件系统：主进程负责读文件 / 解 gzip，把字节交给这里。
 * 因此它既能被 Electron 用，也能被纯 Node 的 `verify:dictionary` 直接断言。
 *
 * 支持范围（明确写在这里，UI 与文档都按它说）：
 *  - StarDict：`.ifo` + `.idx`（含 64 位 offset）+ `.dict`；`.idx.gz` / `.dict.gz` /
 *    `.dict.dz` 由主进程先解压。`.syn` 同义词索引可选。
 *  - MDict：`.mdx` 1.2 / 2.0，未加密；key block / record block 支持不压缩与 zlib。
 *    加密词典、LZO 压缩、`.mdd` 资源包不在本版范围。
 *
 * 词典内容是不可信输入：所有偏移、长度都做边界校验，坏词典只让这一本加载失败，
 * 不能把整个阅读器拖下水。
 */

import { unzlibSync } from 'fflate'

export type DictionaryFormat = 'stardict' | 'mdx'

export interface DictionaryInfo {
  /** 展示名（ifo 的 bookname / mdx 的 Title） */
  name: string
  author: string
  description: string
  wordCount: number
  format: DictionaryFormat
}

export interface DictionaryHit {
  word: string
  definition: string
}

interface StarDictIndexEntry {
  word: string
  offset: number
  size: number
}

const TEXT_DECODER_UTF8 = new TextDecoder('utf-8')
const MAX_STARDICT_ENTRIES = 2_000_000
const MAX_MDX_KEY_BLOCKS = 200_000
const MAX_MDX_ENTRIES = 5_000_000

function decodeText(bytes: Uint8Array, encoding = 'utf-8'): string {
  try {
    return new TextDecoder(encoding).decode(bytes)
  } catch {
    return TEXT_DECODER_UTF8.decode(bytes)
  }
}

function readAscii(bytes: Uint8Array): string {
  return decodeText(bytes, 'utf-8')
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
}

/** 把词典正文里的 HTML / XDXF / Pango 标记压成可读纯文本。 */
export function cleanDictionaryText(raw: string): string {
  let text = raw.replace(/\r\n?/g, '\n')
  text = text.replace(/<br\s*\/?>/gi, '\n')
  text = text.replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
  text = text.replace(/<[^>]*>/g, '')
  text = decodeXmlEntities(text)
  text = text.replace(/\u0000/g, '')
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
  text = text.replace(/\n{3,}/g, '\n\n').trim()
  return text
}

/* ───────────────────────────── StarDict ───────────────────────────── */

export interface StarDictMeta {
  bookName: string
  author: string
  description: string
  wordCount: number
  /** 有值表示文章按这个类型序列拼接，类型标识不在正文里 */
  sameTypeSequence: string
  /** idx 里 offset 的字节宽度：4 或 8 */
  offsetBytes: 4 | 8
  version: string
}

export function parseStarDictIfo(text: string): StarDictMeta {
  const fields = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf('=')
    if (at <= 0) continue
    fields.set(line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim())
  }
  const wordCount = Number.parseInt(fields.get('wordcount') ?? '0', 10)
  const offsetBits = Number.parseInt(fields.get('idxoffsetbits') ?? '32', 10)
  return {
    bookName: fields.get('bookname') ?? 'StarDict',
    author: fields.get('author') ?? '',
    description: fields.get('description') ?? '',
    wordCount: Number.isFinite(wordCount) && wordCount >= 0 ? wordCount : 0,
    sameTypeSequence: fields.get('sametypesequence') ?? '',
    offsetBytes: offsetBits === 64 ? 8 : 4,
    version: fields.get('version') ?? ''
  }
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > bytes.length) throw new Error('StarDict 索引越界')
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  )
}

function parseStarDictIndex(bytes: Uint8Array, offsetBytes: 4 | 8): StarDictIndexEntry[] {
  const entries: StarDictIndexEntry[] = []
  let cursor = 0
  while (cursor < bytes.length) {
    const zero = bytes.indexOf(0, cursor)
    if (zero < 0) throw new Error('StarDict 索引缺少词条终止符')
    const word = readAscii(bytes.subarray(cursor, zero)).trim()
    cursor = zero + 1
    if (cursor + offsetBytes + 4 > bytes.length) throw new Error('StarDict 索引被截断')
    let offset: number
    if (offsetBytes === 8) {
      // JS 数字能精确表示到 2^53；词典文件不可能超过这个量级
      const high = readUint32BE(bytes, cursor)
      const low = readUint32BE(bytes, cursor + 4)
      offset = high * 0x1_0000_0000 + low
    } else {
      offset = readUint32BE(bytes, cursor)
    }
    const size = readUint32BE(bytes, cursor + offsetBytes)
    cursor += offsetBytes + 4
    if (word.length > 0) entries.push({ word, offset, size })
    if (entries.length > MAX_STARDICT_ENTRIES) throw new Error('StarDict 词条数量超出上限')
  }
  return entries
}

function parseStarDictSyn(bytes: Uint8Array): Map<string, string> {
  const map = new Map<string, string>()
  let cursor = 0
  while (cursor < bytes.length) {
    const zero = bytes.indexOf(0, cursor)
    if (zero < 0) break
    const word = readAscii(bytes.subarray(cursor, zero)).trim()
    cursor = zero + 1
    if (cursor + 4 > bytes.length) break
    const index = readUint32BE(bytes, cursor)
    cursor += 4
    if (word.length > 0) map.set(word, String(index))
  }
  return map
}

/** StarDict 的一本词典。构造时只解析索引，正文按需切片。 */
export class StarDictDictionary {
  readonly info: DictionaryInfo
  private readonly meta: StarDictMeta
  private readonly entries: StarDictIndexEntry[]
  private readonly byLower: Map<string, number[]>
  /** 首字母桶：`suggest` 只扫同首字母的条目，不再全表线性过一遍 */
  private readonly byInitial: Map<string, number[]>
  private readonly synonyms: Map<string, string>
  private readonly dict: Uint8Array

  private constructor(
    meta: StarDictMeta,
    entries: StarDictIndexEntry[],
    dict: Uint8Array,
    synonyms: Map<string, string>
  ) {
    this.meta = meta
    this.entries = entries
    this.dict = dict
    this.synonyms = synonyms
    this.byLower = new Map()
    this.byInitial = new Map()
    entries.forEach((entry, index) => {
      const key = entry.word.toLowerCase()
      const list = this.byLower.get(key)
      if (list === undefined) this.byLower.set(key, [index])
      else list.push(index)
      const initial = key.slice(0, 1)
      if (initial.length === 0) return
      const bucket = this.byInitial.get(initial)
      if (bucket === undefined) this.byInitial.set(initial, [index])
      else bucket.push(index)
    })
    this.info = {
      name: meta.bookName,
      author: meta.author,
      description: meta.description,
      wordCount: entries.length,
      format: 'stardict'
    }
  }

  static fromBuffers(
    ifoText: string,
    idxBytes: Uint8Array,
    dictBytes: Uint8Array,
    synBytes?: Uint8Array
  ): StarDictDictionary {
    const meta = parseStarDictIfo(ifoText)
    const entries = parseStarDictIndex(idxBytes, meta.offsetBytes)
    if (entries.length === 0) throw new Error('StarDict 没有词条')
    for (const entry of entries) {
      if (entry.offset < 0 || entry.offset + entry.size > dictBytes.length) {
        throw new Error(`StarDict 正文偏移越界：${entry.word}`)
      }
    }
    const synonyms = synBytes === undefined ? new Map<string, string>() : parseStarDictSyn(synBytes)
    return new StarDictDictionary(meta, entries, dictBytes, synonyms)
  }

  lookup(word: string): DictionaryHit[] {
    const needle = word.trim()
    if (needle.length === 0) return []
    const indexes = this.byLower.get(needle.toLowerCase())
    if (indexes === undefined || indexes.length === 0) {
      const redirect = this.synonyms.get(needle) ?? this.synonyms.get(needle.toLowerCase())
      if (redirect === undefined) return []
      const index = Number.parseInt(redirect, 10)
      const entry = this.entries[index]
      return entry === undefined ? [] : [{ word: entry.word, definition: this.articleOf(entry) }]
    }
    return indexes.slice(0, 20).map((index) => {
      const entry = this.entries[index]!
      return { word: entry.word, definition: this.articleOf(entry) }
    })
  }

  suggest(prefix: string, limit = 12): string[] {
    const needle = prefix.trim().toLowerCase()
    if (needle.length === 0) return []
    const out: string[] = []
    for (const index of this.byInitial.get(needle.slice(0, 1)) ?? []) {
      const entry = this.entries[index]
      if (entry === undefined) continue
      if (entry.word.toLowerCase().startsWith(needle)) {
        out.push(entry.word)
        if (out.length >= limit) break
      }
    }
    return out
  }

  private articleOf(entry: StarDictIndexEntry): string {
    const bytes = this.dict.subarray(entry.offset, entry.offset + entry.size)
    return cleanDictionaryText(decodeStarDictArticle(bytes, this.meta.sameTypeSequence))
  }
}

function decodeStarDictArticle(bytes: Uint8Array, sameTypeSequence: string): string {
  if (sameTypeSequence.length > 0) {
    // 常见词典只有一种类型（m / g / x），整段就是正文。
    if (sameTypeSequence.length === 1) return decodeText(bytes)
    const parts = decodeText(bytes).split('\u0000')
    return parts
      .map((part, index) => {
        const type = sameTypeSequence[index] ?? sameTypeSequence[sameTypeSequence.length - 1]
        return type === 'r' ? '' : part
      })
      .filter((part) => part.length > 0)
      .join('\n')
  }

  const chunks: string[] = []
  let cursor = 0
  while (cursor < bytes.length) {
    const type = String.fromCharCode(bytes[cursor]!)
    cursor += 1
    const zero = bytes.indexOf(0, cursor)
    const end = zero < 0 ? bytes.length : zero
    if (type !== 'r') chunks.push(decodeText(bytes.subarray(cursor, end)))
    cursor = end + 1
    if (zero < 0) break
  }
  return chunks.join('\n')
}

/* ───────────────────────────── MDict (MDX) ───────────────────────────── */

interface MdxKeyBlockInfo {
  firstKey: string
  lastKey: string
  entries: number
  compressedSize: number
  decompressedSize: number
  compressedOffset: number
  decompressedOffset: number
}

interface MdxRecordBlockInfo {
  compressedSize: number
  decompressedSize: number
  compressedOffset: number
  decompressedOffset: number
}

interface MdxKeyEntry {
  key: string
  recordOffset: number
}

/**
 * MDict .mdx 词典。
 *
 * 只解析 header / key block info，真正查词时才解压一个 key block 和一个 record block，
 * 因此大词典（几十万词条）加载时不需要把全文读进内存。
 */
export class MdxDictionary {
  readonly info: DictionaryInfo
  private readonly buffer: Uint8Array
  private readonly numberWidth: 4 | 8
  private readonly keyEncoding: string
  private readonly recordEncoding: string
  private readonly keyBlocks: MdxKeyBlockInfo[]
  private readonly recordBlocks: MdxRecordBlockInfo[]
  private readonly keyBlockDataStart: number
  private readonly recordDataStart: number
  /**
   * 最近解压过的 key block（1–2 块 LRU）。
   *
   * 每次查词都要二分 key blocks，回表时再解压一个 8–64KB 的块；浏览器里
   * 连着划词查询就是反复解压同一块。缓存两块命中最常用的「上一块 / 当前块」，
   * 不缓存 record block（正文块大得多，且一次查询只用一块）。
   */
  private readonly keyBlockCache = new Map<number, MdxKeyEntry[]>()

  private constructor(options: {
    buffer: Uint8Array
    info: DictionaryInfo
    numberWidth: 4 | 8
    keyEncoding: string
    recordEncoding: string
    keyBlocks: MdxKeyBlockInfo[]
    recordBlocks: MdxRecordBlockInfo[]
    keyBlockDataStart: number
    recordDataStart: number
  }) {
    this.buffer = options.buffer
    this.info = options.info
    this.numberWidth = options.numberWidth
    this.keyEncoding = options.keyEncoding
    this.recordEncoding = options.recordEncoding
    this.keyBlocks = options.keyBlocks
    this.recordBlocks = options.recordBlocks
    this.keyBlockDataStart = options.keyBlockDataStart
    this.recordDataStart = options.recordDataStart
  }

  static fromBuffer(buffer: Uint8Array): MdxDictionary {
    if (buffer.length < 16) throw new Error('MDX 文件过短')
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    const headerSize = view.getUint32(0, false)
    if (headerSize <= 0 || headerSize + 8 > buffer.length) throw new Error('MDX header 长度无效')
    const headerText = decodeText(buffer.subarray(4, 4 + headerSize), 'utf-16le').replace(/\u0000+$/g, '')
    const attrs = new Map<string, string>()
    for (const match of headerText.matchAll(/([A-Za-z0-9_:-]+)="([^"]*)"/g)) {
      attrs.set(match[1]!.toLowerCase(), decodeXmlEntities(match[2]!))
    }
    const version = Number.parseFloat(attrs.get('generatedbyengineversion') ?? '2.0')
    if (!Number.isFinite(version) || version < 1.2) throw new Error('不支持的 MDX 版本')
    const encrypted = (attrs.get('encrypted') ?? 'No').trim()
    if (encrypted !== '' && encrypted.toLowerCase() !== 'no' && encrypted !== '0') {
      throw new Error('暂不支持加密 MDX 词典')
    }
    const numberWidth: 4 | 8 = version >= 2 ? 8 : 4
    const encoding = (attrs.get('encoding') ?? 'UTF-8').trim()
    const keyEncoding = normalizeMdxEncoding(encoding)
    if (keyEncoding === null) throw new Error(`暂不支持 MDX 编码：${encoding}`)
    const recordEncoding = keyEncoding

    let cursor = 4 + headerSize
    // header 后面紧跟着 4 字节 adler32；1.2 同样存在，只是 key header 结构不同
    cursor += 4

    const keyHeaderStart = cursor
    const fields = readMdxHeaderNumbers(view, keyHeaderStart, numberWidth)
    const keyBlockCount = fields[0]!
    const entryCount = fields[1]!
    if (keyBlockCount <= 0 || keyBlockCount > MAX_MDX_KEY_BLOCKS) throw new Error('MDX key block 数量无效')
    if (entryCount < 0 || entryCount > MAX_MDX_ENTRIES) throw new Error('MDX 词条数量超出上限')
    const keyBlockInfoSize = version >= 2 ? fields[3]! : fields[2]!
    const keyBlocksTotalSize = version >= 2 ? fields[4]! : fields[3]!
    const keyHeaderBytes = numberWidth * (version >= 2 ? 5 : 4)
    const keyHeaderEnd = keyHeaderStart + keyHeaderBytes + (version >= 2 ? 4 : 0)
    if (keyBlockInfoSize <= 0 || keyHeaderEnd + keyBlockInfoSize > buffer.length) {
      throw new Error('MDX key block info 越界')
    }
    const keyInfoStart = keyHeaderEnd
    const keyInfoRaw = buffer.subarray(keyInfoStart, keyInfoStart + keyBlockInfoSize)
    let keyInfo: Uint8Array
    if (version >= 2) {
      if (keyInfoRaw.length < 8) throw new Error('MDX key block info 过短')
      const compression = view.getUint32(keyInfoStart, false)
      if (compression !== 2) throw new Error(`不支持的 MDX key block 压缩类型：${compression}`)
      keyInfo = unzlibSync(keyInfoRaw.subarray(8))
    } else {
      keyInfo = keyInfoRaw
    }
    const keyBlocks = parseMdxKeyBlocks(keyInfo, keyBlockCount, numberWidth, version, keyEncoding)
    const keyBlockDataStart = keyInfoStart + keyBlockInfoSize
    if (keyBlockDataStart + keyBlocksTotalSize + numberWidth * 4 > buffer.length) {
      throw new Error('MDX key block / record header 越界')
    }

    const recordHeaderStart = keyBlockDataStart + keyBlocksTotalSize
    const recordHeader = readMdxHeaderNumbers(view, recordHeaderStart, numberWidth)
    const recordBlockCount = recordHeader[0]!
    const recordEntries = recordHeader[1]!
    const recordInfoSize = recordHeader[2]!
    const recordBlocksTotalSize = recordHeader[3]!
    if (recordEntries !== entryCount) throw new Error('MDX 词条数与记录数不一致')
    const recordInfoStart = recordHeaderStart + numberWidth * 4
    if (recordInfoStart + recordInfoSize + recordBlocksTotalSize > buffer.length) {
      throw new Error('MDX record block 越界')
    }
    const recordBlocks = parseMdxRecordBlocks(
      buffer,
      recordInfoStart,
      recordBlockCount,
      numberWidth,
      recordBlocksTotalSize
    )
    const recordDataStart = recordInfoStart + recordInfoSize

    return new MdxDictionary({
      buffer,
      info: {
        name: attrs.get('title') ?? 'MDX',
        author: attrs.get('author') ?? '',
        description: attrs.get('description') ?? '',
        wordCount: entryCount,
        format: 'mdx'
      },
      numberWidth,
      keyEncoding,
      recordEncoding,
      keyBlocks,
      recordBlocks,
      keyBlockDataStart,
      recordDataStart
    })
  }

  lookup(word: string): DictionaryHit[] {
    const needle = word.trim()
    if (needle.length === 0) return []
    for (let index = this.findKeyBlock(needle); index >= 0 && index < this.keyBlocks.length; index += 1) {
      const entries = this.decodeKeyBlock(index)
      const found = entries.filter((entry) => entry.key.toLowerCase() === needle.toLowerCase())
      if (found.length > 0) {
        return found.slice(0, 20).map((entry) => ({
          word: entry.key,
          definition: this.readArticle(entries, entry)
        }))
      }
      // 当前 block 的 lastKey 已经大于 needle 还没命中，说明词典里没有这个词
      if (compareWords(this.keyBlocks[index]!.lastKey, needle) >= 0) break
    }
    return []
  }

  suggest(prefix: string, limit = 12): string[] {
    const needle = prefix.trim().toLowerCase()
    if (needle.length === 0) return []
    const out: string[] = []
    for (let index = this.findKeyBlock(prefix); index >= 0 && index < this.keyBlocks.length; index += 1) {
      const entries = this.decodeKeyBlock(index)
      for (const entry of entries) {
        if (entry.key.toLowerCase().startsWith(needle)) out.push(entry.key)
        if (out.length >= limit) return out
      }
      if (compareWords(this.keyBlocks[index]!.lastKey, prefix) > 0 && out.length > 0) break
    }
    return out
  }

  /** 二分找到第一个 lastKey >= word 的 key block。 */
  private findKeyBlock(word: string): number {
    let left = 0
    let right = this.keyBlocks.length - 1
    let answer = this.keyBlocks.length
    while (left <= right) {
      const mid = (left + right) >> 1
      if (compareWords(this.keyBlocks[mid]!.lastKey, word) >= 0) {
        answer = mid
        right = mid - 1
      } else {
        left = mid + 1
      }
    }
    return answer
  }

  private decodeKeyBlock(index: number): MdxKeyEntry[] {
    const cached = this.keyBlockCache.get(index)
    if (cached !== undefined) {
      // 命中即提到最新（Map 保持插入序，第一条就是最旧）
      this.keyBlockCache.delete(index)
      this.keyBlockCache.set(index, cached)
      return cached
    }
    const decoded = this.decodeKeyBlockUncached(index)
    this.keyBlockCache.set(index, decoded)
    while (this.keyBlockCache.size > 2) {
      const oldest = this.keyBlockCache.keys().next().value
      if (oldest === undefined) break
      this.keyBlockCache.delete(oldest)
    }
    return decoded
  }

  private decodeKeyBlockUncached(index: number): MdxKeyEntry[] {
    const block = this.keyBlocks[index]
    if (block === undefined) return []
    const start = this.keyBlockDataStart + block.compressedOffset
    const end = start + block.compressedSize
    if (end > this.buffer.length) throw new Error('MDX key block 越界')
    const raw = this.buffer.subarray(start, end)
    if (raw.length < 8) throw new Error('MDX key block 过短')
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
    const compression = view.getUint32(0, false)
    let data: Uint8Array
    if (compression === 0) data = raw.subarray(8)
    else if (compression === 2) data = unzlibSync(raw.subarray(8))
    else throw new Error(`不支持的 MDX key block 压缩类型：${compression}`)
    return splitMdxKeyBlock(data, this.numberWidth, this.keyEncoding)
  }

  private readArticle(entries: MdxKeyEntry[], entry: MdxKeyEntry): string {
    const blockEntries = entries
    const position = blockEntries.findIndex((item) => item === entry)
    const recordIndex = this.findRecordBlock(entry.recordOffset)
    if (recordIndex < 0) throw new Error(`MDX 记录块不存在：${entry.key}`)
    const recordBlock = this.recordBlocks[recordIndex]!
    const nextOffset =
      position >= 0 && position + 1 < blockEntries.length
        ? blockEntries[position + 1]!.recordOffset
        : recordBlock.decompressedOffset + recordBlock.decompressedSize
    const blockStart = this.recordDataStart + recordBlock.compressedOffset
    const blockEnd = blockStart + recordBlock.compressedSize
    if (blockEnd > this.buffer.length) throw new Error('MDX record block 越界')
    const raw = this.buffer.subarray(blockStart, blockEnd)
    if (raw.length < 8) throw new Error('MDX record block 过短')
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
    const compression = view.getUint32(0, false)
    let data: Uint8Array
    if (compression === 0) data = raw.subarray(8)
    else if (compression === 2) data = unzlibSync(raw.subarray(8))
    else if (compression === 1) throw new Error('暂不支持 LZO 压缩的 MDX 记录')
    else throw new Error(`不支持的 MDX record block 压缩类型：${compression}`)
    const start = entry.recordOffset - recordBlock.decompressedOffset
    const end = Math.min(nextOffset - recordBlock.decompressedOffset, data.length)
    if (start < 0 || end <= start || start >= data.length) {
      throw new Error(`MDX 记录切片越界：${entry.key}`)
    }
    let html = decodeText(data.subarray(start, end), this.recordEncoding)
    if (html.startsWith('@@@LINK=')) {
      const target = html.slice('@@@LINK='.length).split('\n')[0]!.trim()
      const linked = this.lookup(target)
      return linked.length > 0 ? linked[0]!.definition : ''
    }
    return cleanDictionaryText(html)
  }

  private findRecordBlock(recordOffset: number): number {
    let left = 0
    let right = this.recordBlocks.length - 1
    let answer = -1
    while (left <= right) {
      const mid = (left + right) >> 1
      const block = this.recordBlocks[mid]!
      if (recordOffset >= block.decompressedOffset && recordOffset < block.decompressedOffset + block.decompressedSize) {
        answer = mid
        break
      }
      if (recordOffset < block.decompressedOffset) right = mid - 1
      else left = mid + 1
    }
    return answer
  }
}

function normalizeMdxEncoding(value: string): string | null {
  const key = value.trim().toLowerCase().replace(/[\s_]/g, '')
  if (key === '' || key === 'utf8' || key === 'utf-8') return 'utf-8'
  if (key === 'utf16' || key === 'utf-16' || key === 'utf16le' || key === 'utf-16le') return 'utf-16le'
  if (key === 'gbk' || key === 'gb2312' || key === 'gb18030') return 'gb18030'
  if (key === 'big5') return 'big5'
  return null
}

/** 返回 [numKeyBlocks, numEntries, (infoDecomp), infoSize, keyBlocksTotal]。 */
function readMdxHeaderNumbers(view: DataView, offset: number, width: 4 | 8): number[] {
  const count = width === 8 ? 5 : 4
  const out: number[] = []
  for (let i = 0; i < count; i += 1) {
    out.push(readMdxNumber(view, offset + i * width, width))
  }
  return out
}

function readMdxNumber(view: DataView, offset: number, width: 4 | 8): number {
  if (offset < 0 || offset + width > view.byteLength) throw new Error('MDX 数字越界')
  if (width === 4) return view.getUint32(offset, false)
  const big = view.getBigUint64(offset, false)
  if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('MDX 数字超出安全整数范围')
  return Number(big)
}

function parseMdxKeyBlocks(
  keyInfo: Uint8Array,
  blockCount: number,
  width: 4 | 8,
  version: number,
  encoding: string
): MdxKeyBlockInfo[] {
  const keyInfoView = new DataView(keyInfo.buffer, keyInfo.byteOffset, keyInfo.byteLength)
  let cursor = 0
  let compressedOffset = 0
  let decompressedOffset = 0
  const out: MdxKeyBlockInfo[] = []
  const sizeWidth = version >= 2 ? 2 : 1
  for (let index = 0; index < blockCount; index += 1) {
    const entries = readMdxNumber(keyInfoView, cursor, width)
    cursor += width
    const firstKeySize = readMdxKeySize(keyInfoView, cursor, sizeWidth)
    cursor += sizeWidth
    const firstKeyByteLength = (firstKeySize + 1) * (encoding === 'utf-16le' ? 2 : 1)
    const firstKey = decodeText(keyInfo.subarray(cursor, cursor + firstKeyByteLength - (encoding === 'utf-16le' ? 2 : 1)), encoding)
    cursor += firstKeyByteLength
    const lastKeySize = readMdxKeySize(keyInfoView, cursor, sizeWidth)
    cursor += sizeWidth
    const lastKeyByteLength = (lastKeySize + 1) * (encoding === 'utf-16le' ? 2 : 1)
    const lastKey = decodeText(keyInfo.subarray(cursor, cursor + lastKeyByteLength - (encoding === 'utf-16le' ? 2 : 1)), encoding)
    cursor += lastKeyByteLength
    const compressedSize = readMdxNumber(keyInfoView, cursor, width)
    cursor += width
    const decompressedSize = readMdxNumber(keyInfoView, cursor, width)
    cursor += width
    out.push({
      firstKey,
      lastKey,
      entries,
      compressedSize,
      decompressedSize,
      compressedOffset,
      decompressedOffset
    })
    compressedOffset += compressedSize
    decompressedOffset += decompressedSize
  }
  return out
}

function readMdxKeySize(view: DataView, offset: number, width: 1 | 2): number {
  if (offset < 0 || offset + width > view.byteLength) throw new Error('MDX key 长度越界')
  return width === 1 ? view.getUint8(offset) : view.getUint16(offset, false)
}

function splitMdxKeyBlock(data: Uint8Array, width: 4 | 8, encoding: string): MdxKeyEntry[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const entries: MdxKeyEntry[] = []
  let cursor = 0
  const charWidth = encoding === 'utf-16le' ? 2 : 1
  while (cursor + width < data.length) {
    const recordOffset = readMdxNumber(view, cursor, width)
    cursor += width
    const keyStart = cursor
    if (charWidth === 2) {
      while (cursor + 1 < data.length && !(data[cursor] === 0 && data[cursor + 1] === 0)) cursor += 2
    } else {
      while (cursor < data.length && data[cursor] !== 0) cursor += 1
    }
    const key = decodeText(data.subarray(keyStart, cursor), encoding).trim()
    cursor += charWidth
    if (key.length > 0) entries.push({ key, recordOffset })
  }
  return entries
}

function parseMdxRecordBlocks(
  buffer: Uint8Array,
  infoStart: number,
  blockCount: number,
  width: 4 | 8,
  totalSize: number
): MdxRecordBlockInfo[] {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  const out: MdxRecordBlockInfo[] = []
  let cursor = infoStart
  let compressedOffset = 0
  let decompressedOffset = 0
  for (let index = 0; index < blockCount; index += 1) {
    const compressedSize = readMdxNumber(view, cursor, width)
    cursor += width
    const decompressedSize = readMdxNumber(view, cursor, width)
    cursor += width
    out.push({ compressedSize, decompressedSize, compressedOffset, decompressedOffset })
    compressedOffset += compressedSize
    decompressedOffset += decompressedSize
  }
  if (compressedOffset !== totalSize) throw new Error('MDX record block 总大小不一致')
  return out
}

function compareWords(a: string, b: string): number {
  const left = a.toLowerCase()
  const right = b.toLowerCase()
  if (left < right) return -1
  if (left > right) return 1
  if (a < b) return -1
  if (a > b) return 1
  return 0
}
