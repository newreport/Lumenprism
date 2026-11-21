/**
 * 远程 Provider 工厂。
 *
 * 三种协议各自有 Provider 实现，这里只负责：
 *  1. 按 kind 选实现；
 *  2. 从 uri 里拆出连接参数（host / port / share / path）；
 *  3. 把凭据喂进去。
 *
 * 凭据处理原则：密码只往下传，不进日志、不进错误 message、
 * 也不写进任何持久化文件（持久化由 credentialStore 用 safeStorage 负责）。
 */

import type { FileSystemProvider, MountKind } from '@reader/core'
import type { RemoteCredential } from '../store/credentialStore'
import { createFtpProvider } from './remote/ftpProvider'
import { createSmbProvider } from './remote/smbProvider'
import { createWebdavProvider } from './remote/webdavProvider'

export interface RemoteConnection {
  host: string
  port: number | undefined
  /** SMB 的共享名；FTP / WebDAV 为 null */
  share: string | null
  /** 挂载根在协议里的路径；根目录为空串 */
  path: string
  secure: boolean
}

const DEFAULT_PORTS: Record<string, number> = {
  smb: 445,
  ftp: 21,
  webdav: 80,
  webdavSecure: 443
}

/**
 * 拆解远程 uri。
 *
 * 例：
 *  - smb://nas/media/漫画  → host=nas, share=media, path=/漫画
 *  - ftp://files/books/    → host=files, path=/books
 *  - webdav://dav.local/x  → host=dav.local, path=/x
 */
export function parseRemoteUri(uri: string, kind: MountKind): RemoteConnection {
  let parsed: URL
  try {
    parsed = new URL(uri)
  } catch {
    throw new Error(`地址格式不正确：${uri}`)
  }
  const host = parsed.hostname
  if (host.length === 0) throw new Error('地址里缺少主机名')

  const segments = parsed.pathname.split('/').filter((part) => part.length > 0)
  let share: string | null = null
  let pathSegments = segments
  if (kind === 'smb') {
    // SMB 的第一段是共享名，不是目录
    share = segments[0] ?? null
    if (share === null) throw new Error('SMB 地址里缺少共享名，例如 smb://nas/media')
    pathSegments = segments.slice(1)
  }

  const secure = parsed.protocol === 'https:' || parsed.protocol === 'ftps:'
  const fallbackPort =
    kind === 'webdav' ? (secure ? DEFAULT_PORTS['webdavSecure'] : DEFAULT_PORTS['webdav']) : DEFAULT_PORTS[kind]
  const port = parsed.port.length > 0 ? Number(parsed.port) : fallbackPort

  return {
    host,
    port,
    share,
    path: pathSegments.length === 0 ? '' : `/${pathSegments.join('/')}`,
    secure,
  }
}

/** 按协议创建 Provider。凭据为空时也能建（公开共享目录不需要账号）。 */
export function createRemoteProvider(
  kind: MountKind,
  uri: string,
  credential: RemoteCredential,
): FileSystemProvider {
  if (kind === 'smb') {
    const connection = parseRemoteUri(uri, 'smb')
    return createSmbProvider({
      host: connection.host,
      port: connection.port ?? 445,
      share: connection.share ?? '',
      path: connection.path,
      username: credential.username ?? '',
      password: credential.password ?? '',
      domain: credential.domain ?? '',
    })
  }
  if (kind === 'ftp') {
    const connection = parseRemoteUri(uri, 'ftp')
    return createFtpProvider({
      host: connection.host,
      port: connection.port ?? 21,
      path: connection.path,
      username: credential.username ?? '',
      password: credential.password ?? '',
      secure: credential.secure ?? connection.secure,
    })
  }
  if (kind === 'webdav') {
    const connection = parseRemoteUri(uri, 'webdav')
    // WebDAV 的地址本身就是 baseURL（含 /remote.php/dav/files 这类前缀），
    // 所以这里不能再把路径拆出来重复拼一遍 —— 只保留 host/port/secure。
    return createWebdavProvider({
      url: uri,
      path: '',
      username: credential.username ?? '',
      password: credential.password ?? '',
      secure: credential.secure ?? connection.secure,
    })
  }
  throw new Error(`不支持的挂载类型：${kind}`)
}
