/**
 * MOBI 容器契约（@reader/core 公共类型）。
 *
 * 铁律同 core 其余部分：零 DOM、零 Node、零 Electron。
 * 所有字节访问都经由 RangeReader —— MOBI 单文件可达 100MB，
 * 任何「整文件读入内存」的写法都会炸掉。
 *
 * 字段偏移全部来自 calibre `mobi/reader/headers.py` 的 BookHeader，
 * 且已用 PyPI `mobi` 库（calibre 忠实移植）逐字节对照验证。
 */

/** PalmDOC 压缩方式。 */
export const MOBI_COMPRESSION_NONE = 1
export const MOBI_COMPRESSION_PALMDOC = 2
export const MOBI_COMPRESSION_HUFF_CDIC = 0x4448

/** MOBI 头与 PalmDOC 头（相对记录 0 起点）的字段偏移。 */
export const MOBI_OFFSET = {
  /** PalmDOC 头 */
  compression: 0x00,
  textLength: 0x04,
  textRecordCount: 0x08,
  recordSize: 0x0a,
  encryptionType: 0x0c,
  /** MOBI 头（起点 = PalmDOC 头长度 0x10） */
  doctype: 0x10,
  headerLength: 0x14,
  mobiType: 0x18,
  codepage: 0x1c,
  uniqueId: 0x20,
  version: 0x24,
  languageCode: 0x64,
  titleOffset: 0x54,
  titleLength: 0x58,
  firstNonTextIndex: 0x50,
  mobiVersion: 0x68,
  firstResourceIndex: 0x6c,
  huffOffset: 0x70,
  huffRecordCount: 0x74,
  exthFlags: 0x80,
  extraFlags: 0xf2,
  ncxIndex: 0xf4,
} as const

/** PalmDB 头里的字段偏移。 */
export const PALM_DB_OFFSET = {
  type: 0x3c,
  creator: 0x40,
  numRecords: 0x4c,
  recordList: 0x4e,
} as const

/** 记录表基址与条目长度。 */
export const RECORD_LIST_BASE = PALM_DB_OFFSET.recordList
export const RECORD_ENTRY_SIZE = 8

export interface MobiHeader {
  /** 压缩方式：1=不压缩 2=PalmDOC 0x4448=HUFF/CDIC */
  compression: number
  /** 参与正文的文本记录数（rec1..recN） */
  textRecordCount: number
  /** 单条文本记录的目标字节数（1024/2048/4096） */
  recordSize: number
  /** 0 = 无 DRM；非 0 = 已加密 */
  encryptionType: number
  /** MOBI 头长度（hdrLen），EXTH 位置由它推导 */
  headerLength: number
  /** 文本编码代码页（65001=UTF-8，1252=Windows-1252） */
  codepage: number
  /** 全书名字节在记录 0 内的偏移（title 的原始定位，调试时用） */
  fullNameOffset: number
  /** 全书名字节长度 */
  fullNameLength: number
  /** 书名：取 MOBI 头的 fullname（PDB name 在这批文件里是乱码，不可用） */
  title: string
  author: string | null
  publisher: string | null
  published: string | null
  language: string | null
  /** EXTH 201：封面记录相对 firstResource 的偏移 */
  coverOffset: number | null
  /** EXTH 202：缩略图记录相对 firstResource 的偏移 */
  thumbOffset: number | null
  /** MOBI 头 0x6C：第一个资源记录的绝对下标 */
  firstResourceIndex: number
  /** MOBI 头 0x50：第一个非文本记录的绝对下标 */
  firstNonTextIndex: number
  /** MOBI 头 0xF4：NCX/目录记录下标 */
  ncxIndex: number
  /** MOBI 头 0xF2：尾部条目标志位 */
  extraFlags: number
  /** EXTH 123：'comic' / 'novel' / ... */
  bookType: string | null
  /** EXTH 122：'true' / 'false' */
  fixedLayout: boolean
  /** EXTH 126：如 '1072x1448' */
  originalResolution: string | null
  drmEncrypted: boolean
  /** MOBI 头 0x18：2 = 带图片的 MOBI */
  mobiType: number
  /** MOBI 头 0x68：6 = MOBI6，8 = KF8 */
  mobiVersion: number
  /** PalmDOC 头 0x04：声明的正文长度 */
  textLength: number
}

export interface MobiSection {
  index: number
  /** 记录在文件中的绝对偏移 */
  offset: number
  /** 记录字节数 */
  length: number
}

/** EXTH 条目的原始内容。 */
export interface MobiExthEntry {
  id: number
  /** 字符串型条目的已解码文本 */
  text: string | null
  /** 数值型条目的值 */
  value: number | null
}

/** EXTH 里被本实现使用的键。 */
export const MOBI_EXTH = {
  author: 100,
  publisher: 101,
  description: 103,
  isbn: 104,
  published: 106,
  type: 111,
  asin: 113,
  startOffset: 116,
  fixedLayout: 122,
  bookType: 123,
  orientationLock: 124,
  originalResolution: 126,
  zeroGutter: 127,
  zeroMargin: 128,
  coverResourceUri: 129,
  kf8Boundary: 121,
  embeddedRecordCount: 125,
  metadataRecordOffset: 131,
  coverOffset: 201,
  thumbOffset: 202,
  hasFakeCover: 203,
  contentLanguageTag: 524,
  primaryWritingMode: 525,
  pageProgressionDirection: 527,
} as const

/** EXTH 中按字符串解码的键。 */
export const MOBI_EXTH_STRING_KEYS: ReadonlySet<number> = new Set([
  MOBI_EXTH.author,
  MOBI_EXTH.publisher,
  MOBI_EXTH.description,
  MOBI_EXTH.isbn,
  MOBI_EXTH.published,
  MOBI_EXTH.type,
  MOBI_EXTH.asin,
  MOBI_EXTH.fixedLayout,
  MOBI_EXTH.bookType,
  MOBI_EXTH.orientationLock,
  MOBI_EXTH.originalResolution,
  MOBI_EXTH.zeroGutter,
  MOBI_EXTH.zeroMargin,
  MOBI_EXTH.coverResourceUri,
  MOBI_EXTH.contentLanguageTag,
  MOBI_EXTH.primaryWritingMode,
  MOBI_EXTH.pageProgressionDirection,
])

/** EXTH 中按数值（u32）解码的键。 */
export const MOBI_EXTH_VALUE_KEYS: ReadonlySet<number> = new Set([
  MOBI_EXTH.startOffset,
  MOBI_EXTH.kf8Boundary,
  MOBI_EXTH.embeddedRecordCount,
  MOBI_EXTH.metadataRecordOffset,
  MOBI_EXTH.coverOffset,
  MOBI_EXTH.thumbOffset,
  MOBI_EXTH.hasFakeCover,
])

/** 章节（guide 条目）。 */
export interface MobiTocEntry {
  title: string
  /** 正文内的字节偏移（不是字符偏移） */
  filepos: number
  /** guide 的 type：'text' 是正文章节，'start' 是起始位置 */
  type: string
}

/** 类型嗅探结果。 */
export interface MobiSniffResult {
  kind: 'comic' | 'novel'
  confidence: number
  evidence: string[]
}
