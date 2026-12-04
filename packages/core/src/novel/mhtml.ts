/**
 * MHTML（MHT）解析：拆 multipart/related，取主 HTML 与内联图片。
 *
 * 只做阅读所需的最小 MIME 子集：
 *  - Content-Type / Content-Transfer-Encoding / Content-Location / Content-ID；
 *  - base64 与 quoted-printable 解码；
 *  - `cid:` 与相对路径图片改写为 `mhtml:<key>`，由 readResource 返回字节；
 *  - 不执行脚本、不加载外部资源，HTML 仍交给 htmlToBlocks 做安全清洗。
 */

import type { PageBlob } from '../types'
import type { NovelBlock, NovelSource } from './types'
import { buildBlockNovelSource } from './blockSource'
import { decodeText } from './encoding'
import { htmlToBlocks } from './html'

const MAX_MHTML_BYTES = 128 * 1024 * 1024
const MAX_PARTS = 2000

interface MimePart {
  headers: Map<string, string>
  body: Uint8Array
}

interface ParsedMhtml {
  headers: Map<string, string>
  parts: MimePart[]
}

function latin1(bytes: Uint8Array): string {
  const chunk = 8192
  let out = ''
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)))
  }
  return out
}

function asciiToBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff
  return out
}

function parseHeaders(text: string): Map<string, string> {
  const map = new Map<string, string>()
  let lastKey: string | null = null
  for (const rawLine of text.split(/\r?\n/)) {
    if (/^[ \t]/.test(rawLine) && lastKey !== null) {
      map.set(lastKey, `${map.get(lastKey) ?? ''} ${rawLine.trim()}`)
      continue
    }
    const index = rawLine.indexOf(':')
    if (index <= 0) continue
    const key = rawLine.slice(0, index).trim().toLowerCase()
    const value = rawLine.slice(index + 1).trim()
    map.set(key, value)
    lastKey = key
  }
  return map
}

function headerParam(value: string, name: string): string | null {
  const pattern = new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]*))`, 'i')
  const match = pattern.exec(value)
  if (match === null) return null
  return (match[1] ?? match[2] ?? '').trim() || null
}

function splitHeadersBody(block: string): { headers: string; body: string } | null {
  const crlf = block.indexOf('\r\n\r\n')
  if (crlf >= 0) return { headers: block.slice(0, crlf), body: block.slice(crlf + 4) }
  const lf = block.indexOf('\n\n')
  if (lf >= 0) return { headers: block.slice(0, lf), body: block.slice(lf + 2) }
  return null
}

function decodeQuotedPrintable(text: string): Uint8Array {
  const softJoined = text.replace(/=\r?\n/g, '')
  const out: number[] = []
  for (let i = 0; i < softJoined.length; i += 1) {
    const char = softJoined[i] ?? ''
    if (char === '=') {
      const hex = softJoined.slice(i + 1, i + 3)
      if (/^[0-9a-f]{2}$/i.test(hex)) {
        out.push(Number.parseInt(hex, 16))
        i += 2
        continue
      }
      out.push(0x3d)
      continue
    }
    out.push(char.charCodeAt(0) & 0xff)
  }
  return Uint8Array.from(out)
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function decodeBase64(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/=]/g, '')
  const out: number[] = []
  let buffer = 0
  let bits = 0
  for (const char of clean) {
    if (char === '=') break
    const value = BASE64_ALPHABET.indexOf(char)
    if (value < 0) continue
    buffer = (buffer << 6) | value
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((buffer >> bits) & 0xff)
    }
  }
  return Uint8Array.from(out)
}

function decodeTransfer(body: string, encoding: string | null): Uint8Array {
  const normalized = (encoding ?? '').toLowerCase()
  if (normalized === 'base64') return decodeBase64(body)
  if (normalized === 'quoted-printable') return decodeQuotedPrintable(body)
  return asciiToBytes(body)
}

function parseMhtml(bytes: Uint8Array): ParsedMhtml {
  if (bytes.length > MAX_MHTML_BYTES) throw new Error('MHTML 文件超过 128MB，无法打开')
  const raw = latin1(bytes)
  const rootSplit = splitHeadersBody(raw)
  if (rootSplit === null) throw new Error('MHTML 缺少 MIME 头与正文分隔空行')
  const headers = parseHeaders(rootSplit.headers)
  const contentType = headers.get('content-type') ?? ''
  if (!/multipart\//i.test(contentType)) throw new Error('MHTML 不是 multipart 容器')
  const boundary = headerParam(contentType, 'boundary')
  if (boundary === null) throw new Error('MHTML 缺少 multipart boundary')

  const pieces = rootSplit.body.split(`--${boundary}`)
  const parts: MimePart[] = []
  for (const piece of pieces) {
    if (piece.startsWith('--')) break
    const trimmed = piece.replace(/^\r?\n/, '')
    if (trimmed.trim().length === 0) continue
    const split = splitHeadersBody(trimmed)
    if (split === null) continue
    const partHeaders = parseHeaders(split.headers)
    const bodyBytes = decodeTransfer(split.body, partHeaders.get('content-transfer-encoding') ?? null)
    parts.push({ headers: partHeaders, body: bodyBytes })
    if (parts.length > MAX_PARTS) throw new Error('MHTML 分段超过 2000 个，拒绝解析')
  }
  if (parts.length === 0) throw new Error('MHTML 中没有可读取的 MIME 分段')
  return { headers, parts }
}

function mediaTypeOf(part: MimePart): string {
  const contentType = part.headers.get('content-type') ?? 'application/octet-stream'
  return contentType.split(';')[0]?.trim().toLowerCase() || 'application/octet-stream'
}

function baseName(path: string): string {
  const normalized = path.replace(/\\/g, '/').split('?')[0] ?? ''
  const index = normalized.lastIndexOf('/')
  return index >= 0 ? normalized.slice(index + 1) : normalized
}

function urlPath(value: string): string {
  try {
    return new URL(value).pathname
  } catch {
    return value
  }
}

function resolveReference(base: string | null, reference: string): string {
  const ref = reference.trim()
  if (/^[a-z]+:/i.test(ref) && !ref.toLowerCase().startsWith('cid:')) return urlPath(ref)
  if (base === null) return ref
  try {
    return new URL(ref, base).pathname
  } catch {
    const basePath = base.split(/[?#]/)[0] ?? ''
    const index = basePath.lastIndexOf('/')
    return index >= 0 ? `${basePath.slice(0, index + 1)}${ref}` : ref
  }
}

export function openMhtmlNovel(bytes: Uint8Array, fallbackTitle: string): NovelSource {
  const parsed = parseMhtml(bytes)
  const main = parsed.parts.find((part) => mediaTypeOf(part) === 'text/html')
  if (main === undefined) throw new Error('MHTML 中没有 text/html 主文档')

  const mainLocation = main.headers.get('content-location') ?? parsed.headers.get('content-location') ?? null
  const resources = new Map<string, { blob: PageBlob; name: string }>()
  let seq = 0
  for (const part of parsed.parts) {
    if (part === main) continue
    const mediaType = mediaTypeOf(part)
    if (!mediaType.startsWith('image/')) continue
    const location = part.headers.get('content-location') ?? null
    const contentId = (part.headers.get('content-id') ?? '').replace(/^<|>$/g, '')
    const key = `mhtml:${seq}`
    seq += 1
    const blob: PageBlob = { data: part.body, mediaType }
    const entry = { blob, name: key }
    const aliases = new Set<string>()
    if (location !== null) {
      aliases.add(location)
      aliases.add(urlPath(location))
      aliases.add(baseName(location))
    }
    if (contentId.length > 0) {
      aliases.add(contentId)
      aliases.add(`cid:${contentId}`)
    }
    for (const alias of aliases) resources.set(alias, entry)
    resources.set(key, entry)
  }

  let html = decodeText(main.body).text
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  const title = titleMatch === null
    ? (parsed.headers.get('subject') ?? fallbackTitle)
    : titleMatch[1]?.replace(/<[^>]*>/g, '').trim() || fallbackTitle

  html = html.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*["'])([^"']+)(["'])/gi,
    (whole: string, before: string, src: string, after: string) => {
      const reference = src.trim()
      if (reference.toLowerCase().startsWith('data:')) return whole
      const lookup = reference.toLowerCase().startsWith('cid:')
        ? reference.slice(4)
        : (() => {
            const resolved = resolveReference(mainLocation, reference)
            return resources.has(reference) ? reference : resolved
          })()
      const entry = resources.get(reference) ?? resources.get(lookup) ?? resources.get(baseName(lookup))
      return entry === undefined ? '' : `${before}${entry.name}${after}`
    }
  )
  // 去掉脚本与事件属性，htmlToBlocks 也会丢 script，但这里先切断外部执行面
  html = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')

  const blocks: NovelBlock[] = htmlToBlocks(html)
  let coverResource: string | null = null
  for (const block of blocks) {
    if (block.type === 'image' && block.resource !== undefined && coverResource === null) {
      coverResource = block.resource
    }
  }

  return buildBlockNovelSource({
    format: 'mhtml',
    title,
    author: null,
    language: null,
    blocks,
    fallbackTitle,
    coverResource,
    readResource: async (name: string): Promise<PageBlob | null> => {
      const entry = resources.get(name) ?? resources.get(name.replace(/^mhtml:/, ''))
      return entry?.blob ?? null
    }
  })
}
