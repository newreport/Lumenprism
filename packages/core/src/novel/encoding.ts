/**
 * 纯文本编码探测。
 *
 * 中文 TXT 的现实分布：UTF-8（含 BOM）、GBK、少量 GB18030 与 UTF-16。
 * 这里不使用「猜测库」，而是按严格度递降：
 *   BOM → UTF-8 严格 → GBK 严格 → GB18030 宽松 → latin1 兜底。
 * 严格解码失败会抛错，而宽松解码产生的 \uFFFD 才是真正的「不可信」信号。
 */

export interface DecodedText {
  text: string
  encoding: string
  suspicious: boolean
}

/** 本包 lib 只有 ES2023（无 DOM 类型），声明最小的 TextDecoder 形状。 */
interface MinimalTextDecoder {
  decode(input?: Uint8Array): string
}
declare const TextDecoder:
  | { new (label?: string, options?: { fatal?: boolean }): MinimalTextDecoder }
  | undefined

const REPLACEMENT = 0xfffd
const SUSPICIOUS_RATIO = 0.01

/** 手写严格 UTF-8：任何非法序列返回 null，便于与「原文真的有 U+FFFD」区分。 */
function decodeUtf8Strict(bytes: Uint8Array, start: number): string | null {
  let out = ''
  let i = start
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

function decodeLatin1(bytes: Uint8Array, start: number): string {
  let out = ''
  for (let i = start; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i] ?? 0)
  }
  return out
}

function decodeUtf16(bytes: Uint8Array, start: number, bigEndian: boolean): string {
  let out = ''
  for (let i = start; i + 1 < bytes.length; i += 2) {
    const hi = bytes[i] ?? 0
    const lo = bytes[i + 1] ?? 0
    out += String.fromCharCode(bigEndian ? (hi << 8) | lo : (lo << 8) | hi)
  }
  return out
}

function tryDecode(label: string, bytes: Uint8Array, fatal: boolean): string | null {
  if (typeof TextDecoder === 'undefined') return null
  try {
    const text = new TextDecoder(label, { fatal }).decode(bytes)
    return text
  } catch {
    // 运行时未编译该码表（部分 Hermes / 精简 ICU），交给下一级兜底
    return null
  }
}

function isSuspicious(text: string): boolean {
  if (text.length === 0) return false
  let count = 0
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === REPLACEMENT) count += 1
  }
  return count / text.length > SUSPICIOUS_RATIO
}

/**
 * 严格 UTF-8 失败且允许 partial 时，可能是块边界切断了多字节字符：
 * 从尾部丢掉最多 3 个字节再试一次。
 */
function decodeUtf8Partial(bytes: Uint8Array, start: number): string | null {
  let end = bytes.length
  for (let drop = 0; drop <= 3 && end > start; drop += 1) {
    const slice = bytes.subarray(start, end)
    const decoded = decodeUtf8Strict(slice, 0)
    if (decoded !== null) return decoded
    const last = bytes[end - 1]
    if (last === undefined || last < 0x80) break
    end -= 1
  }
  return null
}

export function decodeText(bytes: Uint8Array, opts?: { partial?: boolean }): DecodedText {
  const partial = opts?.partial === true
  if (bytes.length === 0) return { text: '', encoding: 'UTF-8', suspicious: false }

  const b0 = bytes[0] ?? 0
  const b1 = bytes[1] ?? 0

  // 1) BOM 优先，长度不足时按整段处理
  if (b0 === 0xef && b1 === 0xbb && (bytes[2] ?? 0) === 0xbf) {
    const strict = decodeUtf8Strict(bytes, 3)
    const text = strict !== null ? strict : tryDecode('utf-8', bytes.subarray(3), false) ?? decodeLatin1(bytes, 3)
    return { text, encoding: 'UTF-8', suspicious: isSuspicious(text) }
  }
  if (b0 === 0xff && b1 === 0xfe) {
    return { text: decodeUtf16(bytes, 2, false), encoding: 'UTF-16LE', suspicious: false }
  }
  if (b0 === 0xfe && b1 === 0xff) {
    return { text: decodeUtf16(bytes, 2, true), encoding: 'UTF-16BE', suspicious: false }
  }

  // 2) UTF-8 严格
  const utf8 = partial ? decodeUtf8Partial(bytes, 0) : decodeUtf8Strict(bytes, 0)
  if (utf8 !== null) {
    const text = utf8.length === 0 ? tryDecode('utf-8', bytes, false) ?? decodeLatin1(bytes, 0) : utf8
    return { text, encoding: 'UTF-8', suspicious: isSuspicious(text) }
  }

  // 3) GBK 严格：TextDecoder('gbk') 在多数平台映射到 GB18030 的子集，
  //    fatal 模式下非法字节会抛错，正好可以判定「不是 GBK」。
  const gbk = tryDecode('gbk', bytes, true)
  if (gbk !== null) {
    return { text: gbk, encoding: 'GBK', suspicious: isSuspicious(gbk) }
  }

  // 4) GB18030 宽松：能覆盖 GBK 之外的生僻字，用替换字符比例判可信度
  const gb18030 = tryDecode('gb18030', bytes, false)
  if (gb18030 !== null && !isSuspicious(gb18030)) {
    return { text: gb18030, encoding: 'GB18030', suspicious: false }
  }

  // 5) latin1 兜底：永不失败，但一定标记 suspicious
  return { text: decodeLatin1(bytes, 0), encoding: 'latin1', suspicious: true }
}
