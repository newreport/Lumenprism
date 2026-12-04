/**
 * 从图片文件头读像素尺寸。
 *
 * 这里刻意**不解码像素**：漫画页常见 2400×3390，整页解码要几十到上百毫秒，
 * 而排版只需要宽高比。主进程只取每页前几百 KB，交给 worker 解析；
 * 压缩包里的条目也只膨胀到够读文件头就停。
 *
 * 支持 JPEG（SOF0/1/2/3/5/6/7/9/10/11/13/14/15）、PNG（IHDR）、
 * GIF（逻辑屏幕）、WebP（VP8 / VP8L / VP8X）、BMP（INFO / CORE）。
 * 其它格式返回 null，由调用方回落到 `<img>` 解码。
 */

export interface ImageSize {
  width: number
  height: number
}

function u16be(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0)
}

function u32be(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) * 0x1000000) +
    ((bytes[offset + 1] ?? 0) << 16) +
    ((bytes[offset + 2] ?? 0) << 8) +
    (bytes[offset + 3] ?? 0)
  )
}

function u16le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8)
}

function u24le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16)
}

function u32le(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] ?? 0) +
    ((bytes[offset + 1] ?? 0) << 8) +
    ((bytes[offset + 2] ?? 0) << 16) +
    ((bytes[offset + 3] ?? 0) * 0x1000000)
  )
}

function valid(width: number, height: number): ImageSize | null {
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
    ? { width: Math.trunc(width), height: Math.trunc(height) }
    : null
}

function jpegSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let offset = 2
  while (offset + 1 < bytes.length) {
    // 标记前允许任意数量的 0xFF 填充字节
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1
    if (offset >= bytes.length) return null
    const marker = bytes[offset] ?? 0
    offset += 1
    // 无长度的独立标记
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (marker === 0xd8 || marker === 0xd9) continue
    if (offset + 2 > bytes.length) return null
    const segmentLength = u16be(bytes, offset)
    if (segmentLength < 2 || offset + segmentLength > bytes.length) return null
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    if (isSof) {
      if (segmentLength < 7) return null
      // 段内布局：length(2) precision(1) height(2) width(2)
      return valid(u16be(bytes, offset + 5), u16be(bytes, offset + 3))
    }
    offset += segmentLength
  }
  return null
}

function pngSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 24) return null
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[index] !== signature[index]) return null
  }
  // 第一个块必须是 IHDR；长度 13，类型 "IHDR"
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null
  return valid(u32be(bytes, 16), u32be(bytes, 20))
}

function gifSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 10) return null
  const header = String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0)
  if (header !== 'GIF') return null
  return valid(u16le(bytes, 6), u16le(bytes, 8))
}

function webpSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 30) return null
  if (String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0, bytes[3] ?? 0) !== 'RIFF') return null
  if (String.fromCharCode(bytes[8] ?? 0, bytes[9] ?? 0, bytes[10] ?? 0, bytes[11] ?? 0) !== 'WEBP') return null
  const chunk = String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0)

  if (chunk === 'VP8X') {
    if (bytes.length < 30) return null
    // VP8X：4 字节 flags + 3 字节 canvas width-1 + 3 字节 canvas height-1
    return valid(u24le(bytes, 24) + 1, u24le(bytes, 27) + 1)
  }

  if (chunk === 'VP8 ') {
    // 关键帧头：3 字节 frame tag + 3 字节 start code 9D 01 2A
    if (bytes.length < 30) return null
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null
    return valid(u16le(bytes, 26) & 0x3fff, u16le(bytes, 28) & 0x3fff)
  }

  if (chunk === 'VP8L') {
    // 签名 0x2F 后按位打包：14 位宽、14 位高，均存 width-1 / height-1
    if (bytes.length < 25 || bytes[20] !== 0x2f) return null
    const bits = (bytes[21] ?? 0) | ((bytes[22] ?? 0) << 8) | ((bytes[23] ?? 0) << 16) | ((bytes[24] ?? 0) << 24)
    return valid((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
  }

  return null
}

function bmpSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 26 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) return null
  const dibSize = u32le(bytes, 14)
  if (dibSize === 12) {
    return valid(u16le(bytes, 18), u16le(bytes, 20))
  }
  if (dibSize < 40 || bytes.length < 26) return null
  // height 为负表示自上而下存储，取绝对值
  return valid(Math.abs(u32le(bytes, 18) | 0), Math.abs(u32le(bytes, 22) | 0))
}

/** 读图片头尺寸；不认识或头部不完整返回 null。 */
export function readImageSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 10) return null
  return jpegSize(bytes) ?? pngSize(bytes) ?? gifSize(bytes) ?? webpSize(bytes) ?? bmpSize(bytes)
}
