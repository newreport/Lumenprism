/**
 * 记录表里的「资源记录」是不是图片。
 *
 * 为什么必须四种都认：漫画型 MOBI 的资源区混着 GIF / PNG / JPEG，
 * 只判 JPEG 会把其中一部分页判成「非图片」而静默丢页（实测 S2 的第 240 号记录就是 GIF）。
 */

export type MobiImageKind = 'jpeg' | 'png' | 'gif' | 'bmp'

const MIME: Record<MobiImageKind, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  bmp: 'image/bmp',
}

export function detectMobiImageKind(bytes: Uint8Array): MobiImageKind | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png'
  }
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'gif'
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'bmp'
  return null
}

export function mobiImageMediaType(bytes: Uint8Array): string {
  const kind = detectMobiImageKind(bytes)
  return kind === null ? 'application/octet-stream' : MIME[kind]
}
