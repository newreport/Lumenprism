/**
 * SMB Provider（Windows 网络共享）。
 *
 * 底层用 @marsaud/smb2（纯 JS 的 SMB2 客户端）。
 *
 * 路径模型：SMB 的路径是 `\\host\share\...`，但**挂载根已经指定了 share**，
 * 所以这里的相对路径只需要是 share 之后的部分：
 *   挂载 smb://nas/media/漫画 → relPath `卷1/第01话.cbz` → 实际路径 `\卷1\第01话.cbz`
 *
 * 连接复用：SMB2 客户端是长连接，一次建好反复用 —— 每次 list 都重连的话，
 * 扫一个几千本的共享目录会慢到不可用。
 */

import SMB2 from '@marsaud/smb2'
import type { FileSystemProvider, ProviderEntry } from '@reader/core'
import { deleteRecursive, natCompare } from '@reader/core'
import {
  DEFAULT_REMOTE_TIMEOUT_MS,
  providerIdFor,
  relPathOfUri,
  sanitizeError,
  uriForRelPath,
  uriPrefixFor
} from './remoteCommon'

export interface SmbProviderOptions {
  host: string
  port: number
  share: string
  /** 挂载根在 share 之后的路径，`/` 分隔；根目录为空串 */
  path: string
  username: string
  password: string
  domain: string
  timeoutMs?: number
}

/**
 * smb2 库的 `getSize` 在运行时存在（lib/api/getSize.js），但它的 index.d.ts
 * 里漏了这个方法声明。这里补上，避免每次调用都写 as any。
 */
interface SmbClient extends SMB2 {
  getSize(path: string): Promise<number>
}

export function createSmbProvider(options: SmbProviderOptions): FileSystemProvider {
  const kind = 'smb' as const
  const prefix = uriPrefixFor(kind)
  const rootUri = prefix
  const timeoutMs = options.timeoutMs ?? DEFAULT_REMOTE_TIMEOUT_MS

  /** 挂载根在 share 之后的路径（去掉首尾斜杠） */
  const basePath = options.path.replace(/^\/+/, '').replace(/\/+$/, '')

  let client: SmbClient | null = null

  /**
   * 自引用的 provider。
   *
   * `remove` 遇到目录时要把「自己」交给 core 的 deleteRecursive，
   * 让递归删除统一走 list/stat/delete 契约 —— 否则每个协议各写一份递归，
   * 护栏（深度/条目数上限）也会被绕过。
   * provider 对象在函数末尾才构造，所以这里先声明、后赋值。
   */
  let providerRef!: FileSystemProvider

  function ensureClient(): SmbClient {
    if (client !== null) return client
    try {
      client = new SMB2({
        share: options.share,
        username: options.username,
        domain: options.domain,
        password: options.password,
        port: options.port
      }) as SmbClient
    } catch (error) {
      throw new Error(`无法连接 SMB 服务器 ${options.host}：${sanitizeError(error, options.password)}`)
    }
    return client
  }

  /** relPath → SMB 绝对路径（`\` 分隔，不含 host 与 share） */
  function smbPathOf(relPath: string): string {
    const segments = [basePath, relPath]
      .filter((part) => part.length > 0)
      .join('/')
      .split('/')
      .filter((part) => part.length > 0)
    return segments.length === 0 ? '\\' : `\\${segments.join('\\')}`
  }

  function relPathOfSmbPath(smbPath: string): string {
    const normalized = smbPath.replace(/\\/g, '/').replace(/^\/+/, '')
    const base = basePath.replace(/^\/+|\/+$/g, '')
    if (base.length > 0 && normalized.toLowerCase().startsWith(`${base.toLowerCase()}/`)) {
      return normalized.slice(base.length + 1)
    }
    return normalized
  }

  async function withTimeout<T>(label: string, action: () => Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | null = null
    try {
      return await Promise.race([
        action(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`${label} 超过 ${timeoutMs}ms 未响应`)),
            timeoutMs
          )
        })
      ])
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  async function list(dirUri: string): Promise<ProviderEntry[]> {
    const relPath = relPathOfUri(kind, dirUri)
    const target = smbPathOf(relPath)
    let names: string[]
    try {
      names = await withTimeout(`读取 SMB 目录 ${options.host}`, () =>
        ensureClient().readdir(target)
      )
    } catch (error) {
      throw new Error(
        `无法读取 SMB 目录 ${options.host}${target}：${sanitizeError(error, options.password)}`
      )
    }

    const entries: ProviderEntry[] = []
    for (const name of names) {
      if (name === '.' || name === '..') continue
      // 隐藏项与系统垃圾：扫描器本来也会过滤，这里先滤一道省一次 stat
      if (name.startsWith('.') || name.startsWith('$')) continue
      const childPath = target === '\\' ? `\\${name}` : `${target}\\${name}`
      let stats: { isDirectory(): boolean; size?: number; mtime?: Date } | null = null
      try {
        stats = await withTimeout(`读取 SMB 条目 ${name}`, () =>
          ensureClient().stat(childPath)
        )
      } catch {
        // 权限不足 / 条目已消失：跳过，不中断整个目录
        continue
      }
      const childRel = relPath === '' ? name : `${relPath}/${name}`
      // smb2 的 stat 不返回文件大小，而大小是分类器的判定依据之一，
      // 所以文件要额外问一次 getSize。目录不需要问。
      let size = 0
      if (!stats.isDirectory()) {
        try {
          size = await withTimeout(`读取 SMB 文件大小 ${name}`, () =>
            ensureClient().getSize(childPath)
          )
        } catch {
          // 拿不到大小不致命：分类器会退回到「按扩展名 + 头部」判定
          size = 0
        }
      }
      entries.push({
        uri: uriForRelPath(kind, childRel),
        relPath: childRel,
        name,
        size,
        mtime: stats.mtime instanceof Date ? stats.mtime.getTime() : 0,
        isDir: stats.isDirectory()
      })
    }

    entries.sort((left, right) => {
      if (left.isDir !== right.isDir) return left.isDir ? -1 : 1
      return natCompare(left.name, right.name)
    })
    return entries
  }

  async function stat(uri: string): Promise<ProviderEntry | null> {
    const relPath = relPathOfUri(kind, uri)
    const target = smbPathOf(relPath)
    try {
      const stats = await withTimeout(`读取 SMB 条目 ${relPath}`, () =>
        ensureClient().stat(target)
      )
      const isDir = stats.isDirectory()
      let size = 0
      if (!isDir) {
        size = await withTimeout(`读取 SMB 文件大小 ${relPath}`, () =>
          ensureClient().getSize(target)
        ).catch(() => 0)
      }
      const name = relPath === '' ? options.share : relPath.split('/').pop() ?? ''
      return {
        uri,
        relPath,
        name,
        size,
        mtime: stats.mtime instanceof Date ? stats.mtime.getTime() : 0,
        isDir
      }
    } catch {
      return null
    }
  }

  async function readRange(uri: string, offset: number, length: number): Promise<Uint8Array> {
    const relPath = relPathOfUri(kind, uri)
    if (!Number.isFinite(offset) || offset < 0 || !Number.isFinite(length) || length < 0) {
      throw new Error(`无法读取 SMB 文件 ${relPath}：偏移或长度非法`)
    }
    const want = Math.trunc(length)
    if (want === 0) return new Uint8Array(0)
    const target = smbPathOf(relPath)
    try {
      const buffer = await withTimeout(`读取 SMB 文件 ${relPath}`, () =>
        ensureClient().readFile(target, { encoding: null })
      )
      const end = Math.min(buffer.length, Math.trunc(offset) + want)
      const slice = buffer.subarray(Math.trunc(offset), end)
      return new Uint8Array(slice)
    } catch (error) {
      throw new Error(
        `无法读取 SMB 文件 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
  }

  async function readAll(uri: string): Promise<Uint8Array> {
    const relPath = relPathOfUri(kind, uri)
    const target = smbPathOf(relPath)
    try {
      const buffer = await withTimeout(`读取 SMB 文件 ${relPath}`, () =>
        ensureClient().readFile(target, { encoding: null })
      )
      return new Uint8Array(buffer)
    } catch (error) {
      throw new Error(
        `无法读取 SMB 文件 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
  }

  async function remove(uri: string): Promise<void> {
    const relPath = relPathOfUri(kind, uri)
    if (relPath === '') throw new Error('不能删除 SMB 挂载根目录')
    const target = smbPathOf(relPath)
    try {
      try {
        // 先试删文件
        await ensureClient().unlink(target)
        return
      } catch (fileError) {
        // unlink 对目录无效：改用 rmdir（只能删**空**目录）
        try {
          await ensureClient().rmdir(target)
          return
        } catch {
          // 还删不掉：只有「非空目录」才值得递归。
          // 真正的文件删不掉（权限/占用）要原样报错，别混成递归失败。
          const entry = await stat(uri)
          if (entry === null || !entry.isDir) throw fileError
        }
      }
      // 非空目录：交给通用递归删除（core 的 deleteRecursive）
      await deleteRecursive(providerRef, uri)
    } catch (error) {
      throw new Error(
        `删除 SMB 文件失败 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
  }

  async function rename(uri: string, newName: string): Promise<string> {
    const relPath = relPathOfUri(kind, uri)
    if (relPath === '') throw new Error('不能重命名 SMB 挂载根目录')
    if (newName.length === 0 || newName.includes('/') || newName.includes('\\')) {
      throw new Error('新名字不能包含路径分隔符')
    }
    const parent = relPath.split('/').slice(0, -1).join('/')
    const newRel = parent === '' ? newName : `${parent}/${newName}`
    try {
      await ensureClient().rename(smbPathOf(relPath), smbPathOf(newRel))
    } catch (error) {
      throw new Error(
        `重命名 SMB 文件失败 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
    return uriForRelPath(kind, newRel)
  }

  async function move(uri: string, destDirUri: string): Promise<string> {
    const relPath = relPathOfUri(kind, uri)
    const destRel = relPathOfUri(kind, destDirUri)
    if (relPath === '') throw new Error('不能移动 SMB 挂载根目录')
    const name = relPath.split('/').pop() ?? ''
    const newRel = destRel === '' ? name : `${destRel}/${name}`
    if (newRel === relPath) return uri
    // 目标已存在时 SMB 的 rename 会覆盖：先探测，明确报错而不是静默吃掉文件
    const existing = await stat(uriForRelPath(kind, newRel))
    if (existing !== null) throw new Error(`目标已存在：${newRel}`)
    try {
      await ensureClient().rename(smbPathOf(relPath), smbPathOf(newRel))
    } catch (error) {
      throw new Error(
        `移动 SMB 文件失败 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
    return uriForRelPath(kind, newRel)
  }

  const provider: FileSystemProvider = {
    id: providerIdFor(kind, `${options.host}/${options.share}/${basePath}`),
    kind,
    writable: true,
    rootUri,
    uriFor: (relPath: string) => uriForRelPath(kind, relPath),
    relPathOf: (uri: string) => relPathOfUri(kind, uri),
    list,
    stat,
    readRange,
    readAll,
    delete: remove,
    rename,
    move
  }
  providerRef = provider
  return provider
}
