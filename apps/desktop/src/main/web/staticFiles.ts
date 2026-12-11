/**
 * 静态资源的安全解析与 MIME 推断（纯 node，无 Electron）。
 *
 * 唯一职责：把 `/assets/xxx.js` 这样的 URL 相对路径变成 `out/renderer` 下的一个绝对路径，
 * 并且**绝对不让它跑出根目录**。Web 模式不新增任何取文件逻辑 —— 路径要么落在
 * 渲染层产物根里，要么 null（404）。
 */

import * as path from 'node:path'

const MIME_BY_EXTENSION: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf'
}

export function contentTypeOf(file: string): string {
  return MIME_BY_EXTENSION[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
}

/**
 * 解析到根目录内的文件；任何越界 / 畸形一律返回 null。
 *
 * 先解码再判（`%2e%2e` 不会自己露出来），再 resolve 后做前缀复核 —— 两道都过才给路径。
 */
export function resolveStaticFile(root: string, relativePath: string): string | null {
  if (relativePath.length === 0 || relativePath.length > 1024) return null
  const segments = relativePath.split('/')
  const decoded: string[] = []
  for (const segment of segments) {
    let value: string
    try {
      value = decodeURIComponent(segment)
    } catch {
      return null
    }
    if (value.length === 0 || value === '.' || value === '..') return null
    if (/[/\\\0]/.test(value)) return null
    decoded.push(value)
  }
  const rootResolved = path.resolve(root)
  const target = path.resolve(rootResolved, ...decoded)
  const prefix = rootResolved.endsWith(path.sep) ? rootResolved : rootResolved + path.sep
  if (!target.startsWith(prefix)) return null
  return target
}
