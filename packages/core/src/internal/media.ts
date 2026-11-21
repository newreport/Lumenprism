/**
 * 内部工具：扩展名 → MIME。不对外导出（index.ts 不转出 internal/），
 * 避免污染公共 API 面。
 */

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jpe: 'image/jpeg',
  jfif: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  jxl: 'image/jxl',
  heic: 'image/heic',
  heif: 'image/heif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  htm: 'text/html',
  html: 'text/html',
  xml: 'application/xml',
  opf: 'application/oebps-package+xml',
  pdf: 'application/pdf',
}

/** 取最后一段小写扩展名（不含点），无扩展名返回 ''。 */
export function extensionOf(name: string): string {
  const slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'))
  const base = slash >= 0 ? name.slice(slash + 1) : name
  const dot = base.lastIndexOf('.')
  if (dot <= 0 || dot === base.length - 1) return ''
  return base.slice(dot + 1).toLowerCase()
}

/** 图片/文本之外的条目统一按二进制流返回，调用方自行判断。 */
export function mediaTypeForName(name: string): string {
  const ext = extensionOf(name)
  const known = MIME_BY_EXTENSION[ext]
  return known ?? 'application/octet-stream'
}
