/**
 * Windows 原生 SMB Provider。
 *
 * 为什么不能只靠 @marsaud/smb2：它自带一份老的 NTLM 实现，
 * 在不少现代 NAS / Windows 共享上会在会话建立阶段返回
 * `STATUS_INVALID_PARAMETER`（空账号访客共享尤其常见），
 * 而 Windows 自身的 SMB 客户端是能正常访问的。
 *
 * 所以 Windows 上、且用户没有显式填账号时，直接把 UNC 路径
 * 交给 Node 的 fs（Electron 的 Node 就是 Windows 进程）——
 * 由系统 SMB 客户端处理协商、签名和当前登录身份。
 * 账号密码仍走 smb2 实现，保证「显式凭据」这条路径不被偷偷忽略。
 */

import type { FileSystemProvider } from '@reader/core'
import { createLocalProvider } from './localProvider'

export interface WindowsSmbProviderOptions {
  host: string
  share: string
  /** 共享之后的目录，`/` 分隔；根目录为空串 */
  path: string
}

/**
 * 拼 UNC 根：`\\host\share` + 可选子目录。
 *
 * 注意不能把 `\\host\share\` 交给 path.resolve 后再拼：
 * 这里直接构造完整 UNC，localProvider 的路径校验会按挂载根处理。
 */
export function windowsSmbRoot(options: WindowsSmbProviderOptions): string {
  const base = `\\\\${options.host}\\${options.share}`
  const tail = options.path
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .split('/')
    .filter((part) => part.length > 0)
    .join('\\')
  return tail.length > 0 ? `${base}\\${tail}` : base
}

export function createWindowsSmbProvider(options: WindowsSmbProviderOptions): FileSystemProvider {
  // 沿用 SMB 的 uri 空间（lp://smb/），这样以后用户改成显式账号走 smb2 时，
  // 已入库的书籍 uri 仍然能被新 Provider 识别，不会整库失效。
  return createLocalProvider(windowsSmbRoot(options), 'lp://smb/')
}
