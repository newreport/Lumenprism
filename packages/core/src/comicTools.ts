/**
 * 漫画专项的纯函数：跨页拆分判定、动图识别、按模式换算页高。
 *
 * 这些规则必须能在 Node 里直接测，不依赖 DOM / pdf.js：
 *  - `isComicSpread` 决定一张图是不是「双页跨页」；
 *  - `detectComicMedia` 只看字节头，用来给 `<img>` 打 `data-animated`；
 *  - 页高公式同时被虚拟列表与渲染层读取，避免「估算高度和实际高度不一致」。
 */

export interface ComicMediaInfo {
  mediaType: string
  /** GIF / 动态 WebP / APNG 会被浏览器原生播放；静态图 false。 */
  animated: boolean
}

/**
 * 跨页判定阈值（宽 / 高）。
 *
 * 普通单页漫画多为 0.6–0.75（竖版），双页跨页扫描通常 ≥ 1.3。
 * 取 1.2 留出裁边/留白的余量，又不会把 4:3 的单页误判成跨页。
 */
export const COMIC_SPREAD_ASPECT_THRESHOLD = 1.2

export function isComicSpread(aspect: number): boolean {
  return Number.isFinite(aspect) && aspect > COMIC_SPREAD_ASPECT_THRESHOLD
}

/** 一张跨页图拆成左右两半后，每一半的宽高比（宽 / 高）。 */
export function comicSplitAspect(aspect: number): number {
  if (!Number.isFinite(aspect) || aspect <= 0) return 0.5
  return aspect / 2
}

/**
 * 跨页拆分后，一页在纵向流里的总高度。
 *
 * 左半 + 右半各占一整屏宽：每半高度 = baseWidth / (aspect / 2) = 2·baseWidth/aspect，
 * 两半相加为 4·baseWidth/aspect。`zoom` 只乘一次（父层统一缩放）。
 */
export function comicDisplayHeight(
  baseWidth: number,
  aspect: number,
  split: boolean,
  zoom: number
): number {
  const width = Math.max(1, baseWidth)
  const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : 0.667
  const factor = split && isComicSpread(ratio) ? 4 : 1
  return Math.max(1, Math.round(((width * factor) / ratio) * Math.max(0.01, zoom)))
}

/** 拆分后单半页的高度（渲染层 left/right 两个裁剪容器各用这个高度）。 */
export function comicSplitHalfHeight(baseWidth: number, aspect: number, zoom: number): number {
  const width = Math.max(1, baseWidth)
  const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : 0.667
  return Math.max(1, Math.round(((width * 2) / ratio) * Math.max(0.01, zoom)))
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || offset + length > bytes.length) return ''
  let out = ''
  for (let index = 0; index < length; index += 1) out += String.fromCharCode(bytes[offset + index]!)
  return out
}

function indexOfAscii(bytes: Uint8Array, needle: string, from = 0): number {
  const first = needle.charCodeAt(0)
  const last = bytes.length - needle.length
  for (let index = Math.max(0, from); index <= last; index += 1) {
    if (bytes[index] !== first) continue
    let matched = true
    for (let offset = 1; offset < needle.length; offset += 1) {
      if (bytes[index + offset] !== needle.charCodeAt(offset)) {
        matched = false
        break
      }
    }
    if (matched) return index
  }
  return -1
}

/**
 * 只凭字节头识别动图。
 *
 * 为什么不信扩展名 / `mediaType`：压缩包里的资源名经常没有扩展名，
 * 而 `getPage` 的 mediaType 来自扫描阶段的猜测。字节头是唯一可靠来源。
 */
export function detectComicMedia(bytes: Uint8Array, mediaType = ''): ComicMediaInfo {
  if (bytes.length >= 6) {
    const head = ascii(bytes, 0, 6)
    if (head === 'GIF87a' || head === 'GIF89a') {
      // GIF 可能只有一帧；只有出现图形控制扩展（0x21 0xF9）时才标成动图。
      return { mediaType: 'image/gif', animated: indexOfAscii(bytes, '\x21\xf9') >= 0 }
    }
  }

  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    const hasAnimChunk = indexOfAscii(bytes, 'ANIM', 12) >= 0
    // VP8X 的 flags 首字节 bit 1 = animation；两种写法任一成立即视为动图。
    let vp8xAnimated = false
    const vp8x = indexOfAscii(bytes, 'VP8X', 12)
    if (vp8x >= 0 && vp8x + 9 <= bytes.length) {
      vp8xAnimated = (bytes[vp8x + 8]! & 0x02) !== 0
    }
    return { mediaType: 'image/webp', animated: hasAnimChunk || vp8xAnimated }
  }

  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    // APNG：PNG 里出现 acTL 块（必须出现在 IDAT 之前）
    const actl = indexOfAscii(bytes, 'acTL', 8)
    const idat = indexOfAscii(bytes, 'IDAT', 8)
    return { mediaType: 'image/png', animated: actl >= 0 && (idat < 0 || actl < idat) }
  }

  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mediaType: 'image/jpeg', animated: false }
  }

  const lowered = mediaType.toLowerCase()
  return {
    mediaType: lowered.length > 0 ? lowered : 'image/jpeg',
    animated: lowered === 'image/gif' || lowered === 'image/webp' || lowered === 'image/apng'
  }
}
