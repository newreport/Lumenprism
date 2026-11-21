/**
 * MOBI 文本编码解码。
 *
 * 只用 core 允许的能力：纯 TypeScript，不碰 DOM / Node / Electron。
 * TextDecoder 在部分精简运行时（RN Hermes）不可用，所以 UTF-8 走手写解码。
 */

/** 严格 UTF-8 解码；非法序列返回 null（便于与「原文真的有 U+FFFD」区分）。 */
export function decodeUtf8Strict(bytes: Uint8Array): string | null {
  const out: number[] = []
  let i = 0
  const n = bytes.length
  while (i < n) {
    const b0 = bytes[i] ?? 0
    if (b0 < 0x80) {
      out.push(b0)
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
    if (i + extra >= n) return null
    for (let k = 1; k <= extra; k += 1) {
      const next = bytes[i + k] ?? 0
      if ((next & 0xc0) !== 0x80) return null
      codePoint = (codePoint << 6) | (next & 0x3f)
    }
    if (codePoint < lowerBound || codePoint > 0x10ffff) return null
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) return null
    out.push(codePoint)
    i += extra + 1
  }
  let text = ''
  const CHUNK = 4096
  for (let k = 0; k < out.length; k += CHUNK) {
    text += String.fromCodePoint(...out.slice(k, k + CHUNK))
  }
  return text
}

/** UTF-8 宽松解码：非法字节替换成 U+FFFD，绝不抛错。 */
export function decodeUtf8Lossy(bytes: Uint8Array): string {
  const strict = decodeUtf8Strict(bytes)
  if (strict !== null) return strict
  let text = ''
  let i = 0
  const n = bytes.length
  while (i < n) {
    const b0 = bytes[i] ?? 0
    if (b0 < 0x80) {
      text += String.fromCharCode(b0)
      i += 1
      continue
    }
    let extra = 0
    let codePoint = 0
    let lowerBound = 0
    if (b0 >= 0xc0 && b0 <= 0xdf) {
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
      text += '\ufffd'
      i += 1
      continue
    }
    if (i + extra >= n) {
      text += '\ufffd'
      break
    }
    let valid = true
    for (let k = 1; k <= extra; k += 1) {
      const next = bytes[i + k] ?? 0
      if ((next & 0xc0) !== 0x80) {
        valid = false
        break
      }
      codePoint = (codePoint << 6) | (next & 0x3f)
    }
    if (!valid || codePoint < lowerBound || codePoint > 0x10ffff) {
      text += '\ufffd'
      i += 1
      continue
    }
    text += String.fromCodePoint(codePoint)
    i += extra + 1
  }
  return text
}

/** windows-1252 的 0x80–0x9F 与 latin1 不同，逐个补齐。 */
const CP1252_HIGH: Record<number, number> = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026,
  0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160,
  0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019,
  0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
  0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153,
  0x9e: 0x017e, 0x9f: 0x0178,
}

/** windows-1252 / latin1 单字节解码。 */
export function decodeWindows1252(bytes: Uint8Array): string {
  let text = ''
  for (const byte of bytes) {
    const mapped = CP1252_HIGH[byte]
    text += mapped === undefined ? String.fromCharCode(byte) : String.fromCharCode(mapped)
  }
  return text
}

/**
 * 按 MOBI 头的 codepage 解码一段字节。
 *
 * 65001 = UTF-8（这批漫画/小说样本全是 UTF-8）；
 * 其余按 windows-1252 处理（Kindle 2 时代的默认）。
 */
export function decodeMobiBytes(bytes: Uint8Array, codepage: number): string {
  if (codepage === 65001 || codepage === 20127) return decodeUtf8Lossy(bytes)
  return decodeWindows1252(bytes)
}

/**
 * 截取字节区间时保护多字节字符边界：
 * 起点若落在续字节（0x80–0xBF）上则前移到字符头，终点同理后移。
 */
export function alignToCharBoundary(bytes: Uint8Array, start: number, end: number): [number, number] {
  let from = Math.max(0, Math.min(start, bytes.length))
  let to = Math.max(0, Math.min(end, bytes.length))
  while (from > 0 && from < bytes.length && (bytes[from] ?? 0) >= 0x80 && (bytes[from] ?? 0) <= 0xbf) {
    from -= 1
  }
  while (to > from && to < bytes.length && (bytes[to - 1] ?? 0) >= 0x80 && (bytes[to - 1] ?? 0) <= 0xbf) {
    to -= 1
  }
  return [from, to]
}
