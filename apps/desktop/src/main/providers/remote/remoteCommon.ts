/**
 * 远程 Provider 的共享零件。
 *
 * 三个协议（SMB / FTP / WebDAV）各有各的客户端库，但**对外契约完全一样**：
 *  - uri 形如 `lp://<kind>/<encodeURI(relPath)>`，可序列化、可跨重启还原；
 *  - relPath 统一 `/` 分���，根目录为空串；
 *  - 越界（`..` / 盘符 / 空字节）一律拒绝；
 *  - 错误消息只带协议、主机、路径 —— **绝不带密码**。
 *
 * 把这些共性抽出来，协议实现只剩「怎么列、怎么读、怎么写」三件事。
 */

import { createHash } from 'node:crypto'
import type { MountKind } from '@reader/core'

/** uri 前缀：`lp://smb/` / `lp://ftp/` / `lp://webdav/` */
export function uriPrefixFor(kind: MountKind): string {
  return `lp://${kind}/`
}

/**
 * uri → 挂载源的稳定 id。
 *
 * 同一个 uri 挂载两次必须得到同一个 id，否则：
 *  - 进度、标签、合集引用会分裂成两套；
 *  - 用户重挂一次 NAS，之前读的页就没了。
 *
 * 用 uri 的哈希而不是随机数 —— 这是「同一台机器上同一个源」的唯一标识。
 */
export function providerIdFor(kind: MountKind, rootUri: string): string {
  const hash = createHash('sha256').update(`${kind}:${rootUri}`).digest('hex')
  return `${kind}-${hash.slice(0, 16)}`
}

/** 统一成 `/` 分隔、去掉空段与 `.`，拒绝 `..` 与盘符。 */
export function normalizeRelPath(input: string): string {
  const unified = input.replace(/\\/g, '/')
  const segments: string[] = []
  for (const raw of unified.split('/')) {
    if (raw === '' || raw === '.') continue
    if (raw === '..') throw new Error('资源地址非法：不允许跳出挂载根目录')
    if (/^[a-zA-Z]:$/.test(raw)) throw new Error('资源地址非法：不应包含盘符')
    if (raw.includes('\0')) throw new Error('资源地址非法：包含非法字符')
    segments.push(raw)
  }
  return segments.join('/')
}

/** 归一化并做边界检查的 uri → relPath */
export function relPathOfUri(kind: MountKind, uri: string): string {
  const prefix = uriPrefixFor(kind)
  if (typeof uri !== 'string' || !uri.startsWith(prefix)) {
    throw new Error(`资源地址非法：${String(uri)}`)
  }
  const raw = uri.slice(prefix.length)
  let decoded: string
  try {
    decoded = decodeURI(raw)
  } catch {
    throw new Error(`资源地址无法解析：${uri}`)
  }
  return normalizeRelPath(decoded)
}

/** relPath → uri */
export function uriForRelPath(kind: MountKind, relPath: string): string {
  const prefix = uriPrefixFor(kind)
  const normalized = normalizeRelPath(relPath)
  if (normalized === '') return prefix
  return prefix + encodeURI(normalized)
}

/**
 * 错误消息净化：**移除任何可能出现的密码**。
 *
 * 底层库（尤其 SMB 的 ntlm）有时会把连接串带进错误 message。
 * 这里做一次兜底清洗，确保密码永远不会出现在用户可见的文案或日志里。
 */
export function sanitizeError(error: unknown, secret?: string): string {
  let message: string
  if (error instanceof Error) {
    message = error.message
  } else if (typeof error === 'string') {
    message = error
  } else {
    message = String(error)
  }
  if (secret !== undefined && secret.length > 0) {
    message = message.split(secret).join('***')
  }
  // 兜底：形如 scheme://user:pass@host 的连接串
  message = message.replace(/:\/\/[^/\s]*:[^/\s@]*@/g, '://***@')
  return message
}

/** 连接超时的默认值：远程源卡住时不能无限等。 */
export const DEFAULT_REMOTE_TIMEOUT_MS = 30_000
