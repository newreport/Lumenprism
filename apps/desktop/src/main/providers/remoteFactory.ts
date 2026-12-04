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

import type { FileSystemProvider, MountKind, RemoteAddress, RemoteProtocol } from '@reader/core'
import {
  buildRemoteUri,
  parseRemoteAddress,
  remoteDefaultPort
} from '@reader/core'
import type { RemoteCredential } from '../store/credentialStore'
import { createFtpProvider } from './remote/ftpProvider'
import { createSmbProvider } from './remote/smbProvider'
import { createWebdavProvider } from './remote/webdavProvider'
import { createWindowsSmbProvider } from './windowsSmbProvider'
import { createWindowsSmbServerProvider } from './windowsSmbServerProvider'

export interface RemoteConnection {
  host: string
  port: number | undefined
  /** SMB 的共享名；FTP / WebDAV 为 null */
  share: string | null
  /** 挂载根在协议里的路径；根目录为空串 */
  path: string
  secure: boolean
}

/** 把协议收窄成地址解析器认识的三种（local 没有远程地址语义）。 */
function remoteProtocolOf(kind: MountKind): RemoteProtocol {
  if (kind === 'smb' || kind === 'ftp' || kind === 'webdav') return kind
  throw new Error('本地目录不是远程挂载类型')
}

/**
 * 拆解远程 uri（兼容旧配置里的 `smb://...` / `ftp://...` / `webdav://...`）。
 *
 * 这里不再自己 `new URL`：core 的 `parseRemoteAddress` 统一处理
 * 中文/空格路径的百分号解码、UNC、以及 SMB 第一段共享名。
 */
export function parseRemoteUri(uri: string, kind: MountKind): RemoteConnection {
  const address = parseRemoteAddress(remoteProtocolOf(kind), uri)
  const secure = address.inferredSecure ?? false
  return {
    host: address.host,
    port: address.port ?? remoteDefaultPort(remoteProtocolOf(kind), secure),
    share: address.share,
    path: address.path.length > 0 ? `/${address.path}` : '',
    secure
  }
}

/** 旧路径：从完整 uri 拆出地址字段，便于迁移/测试。 */
export function addressOfUri(uri: string, kind: MountKind): RemoteAddress {
  return parseRemoteAddress(remoteProtocolOf(kind), uri)
}

/** 按协议创建 Provider。凭据为空时也能建（公开共享目录不需要账号）。 */
export function createRemoteProvider(
  kind: MountKind,
  uri: string,
  credential: RemoteCredential,
): FileSystemProvider {
  if (kind === 'smb') {
    const address = parseRemoteAddress('smb', uri)
    const share = address.share
    // Windows 且用户没填显式账号：交给系统 SMB 客户端（当前登录身份）。
    // 内置 smb2 的 NTLM 在部分 NAS 的访客共享上会直接失败，原生 UNC 更可靠。
    // 但 Windows 的 UNC 只认 445：自定义端口（如 4445）必须走内置 smb2。
    const hasExplicitCredential =
      (credential.username ?? '').length > 0 || (credential.password ?? '').length > 0
    const nativePort = (address.port ?? 445) === 445
    const canUseNative = process.platform === 'win32' && nativePort && !hasExplicitCredential

    // 共享名留空 = 整台服务器：根目录列出服务器上的共享。
    // 枚举共享只能走系统客户端（NetShareEnum）；内置 smb2 没有这条 RPC 能力，
    // 直说清楚并要求补共享名，而不是拼一个连不上的地址让用户自己猜。
    if (share === null || share.length === 0) {
      if (!canUseNative) {
        throw new Error(
          '内置 SMB 客户端无法列出服务器上的共享：请填写共享名，或改用「当前 Windows 登录身份」+ 默认端口 445'
        )
      }
      return createWindowsSmbServerProvider(address.host)
    }

    if (canUseNative) {
      return createWindowsSmbProvider({
        host: address.host,
        share,
        path: address.path
      })
    }
    return createSmbProvider({
      host: address.host,
      port: address.port ?? 445,
      share,
      path: address.path,
      username: credential.username ?? '',
      password: credential.password ?? '',
      domain: credential.domain ?? ''
    })
  }
  if (kind === 'ftp') {
    const address = parseRemoteAddress('ftp', uri)
    return createFtpProvider({
      host: address.host,
      port: address.port ?? 21,
      path: address.path,
      username: credential.username ?? '',
      password: credential.password ?? '',
      secure: credential.secure ?? address.inferredSecure ?? false
    })
  }
  if (kind === 'webdav') {
    const address = parseRemoteAddress('webdav', uri)
    return createWebdavProvider({
      // 规范成真正的 http(s)://：webdav 库用的是 fetch/HTTP，
      // 旧代码若把 `webdav://` 直接传进去，请求会直接失败。
      url: buildRemoteUri('webdav', address, credential.secure ?? address.inferredSecure ?? false),
      path: '',
      username: credential.username ?? '',
      password: credential.password ?? '',
      secure: credential.secure ?? address.inferredSecure ?? false
    })
  }
  throw new Error(`不支持的挂载类型：${kind}`)
}
