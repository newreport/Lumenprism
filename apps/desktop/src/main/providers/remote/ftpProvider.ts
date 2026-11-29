/**
 * FTP / FTPS Provider。
 *
 * 底层用 basic-ftp。
 *
 * 路径模型：FTP 的路径是绝对的 `/目录/文件`，但挂载根已经指定了起始路径，
 * 所以相对路径 = 挂载根路径 + relPath。
 *
 * 连接复用：FTP 控制连接是长连接，扫几千个文件必须复用 —— 每文件重连会慢十倍。
 */

import { Client, type FileInfo } from 'basic-ftp'
import { Writable } from 'node:stream'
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

export interface FtpProviderOptions {
  host: string
  port: number
  /** 挂载根在 FTP 上的路径（`/` 开头） */
  path: string
  username: string
  password: string
  /** true = FTPS */
  secure: boolean
  timeoutMs?: number
}

/**
 * 把远端文件下载到内存。
 *
 * basic-ftp 只提供 `downloadTo(Writable | 路径)`，
 * 所以这里用一个内存 Writable 接住，攒成 Buffer。
 */
async function downloadToBytes(connection: Client, remotePath: string): Promise<Uint8Array> {
  const chunks: Buffer[] = []
  await connection.downloadTo(
    new Writable({
      write(chunk: Buffer, _encoding, callback) {
        chunks.push(Buffer.from(chunk))
        callback()
      }
    }),
    remotePath
  )
  return new Uint8Array(Buffer.concat(chunks))
}

export function createFtpProvider(options: FtpProviderOptions): FileSystemProvider {
  const kind = 'ftp' as const
  const prefix = uriPrefixFor(kind)
  const rootUri = prefix
  const timeoutMs = options.timeoutMs ?? DEFAULT_REMOTE_TIMEOUT_MS

  /** 挂载根路径，去掉首尾斜杠；根目录为空串 */
  const basePath = options.path.replace(/^\/+/, '').replace(/\/+$/, '')

  let client: Client | null = null
  /** 当前连接是否可用：出错后置 false，下次操作重连 */
  let connected = false

  /**
   * 自引用的 provider。
   *
   * `remove` 遇到目录时要把「自己」交给 core 的 deleteRecursive，
   * 让递归删除统一走 list/stat/delete 契约 —— 否则每个协议各写一份递归，
   * 护栏（深度/条目数上限）也会被绕过。
   * provider 对象在函数末尾才构造，所以这里先声明、后赋值。
   */
  let providerRef!: FileSystemProvider

  async function ensureClient(): Promise<Client> {
    if (client !== null && connected) return client
    if (client !== null) {
      try {
        client.close()
      } catch {
        // 已经断了的连接 close 可能再抛一次，忽略
      }
      client = null
    }

    const next = new Client(timeoutMs)
    next.ftp.verbose = false
    try {
      await within(
        `连接 FTP 服务器 ${options.host}:${options.port}`,
        () =>
          next.access({
            host: options.host,
            port: options.port,
            user: options.username,
            password: options.password,
            secure: options.secure
          }),
        15000
      )
    } catch (error) {
      try {
        next.close()
      } catch {
        // ignore
      }
      throw new Error(
        `无法连接 FTP 服务器 ${options.host}:${options.port}：${sanitizeError(error, options.password)}`
      )
    }
    client = next
    connected = true
    return next
  }

  /** relPath → FTP 绝对路径 */
  function ftpPathOf(relPath: string): string {
    const joined = [basePath, relPath]
      .filter((part) => part.length > 0)
      .join('/')
    return joined.length === 0 ? '/' : `/${joined}`
  }

  /**
   * basic-ftp 的控制套接字超时并不覆盖「列目录」阶段：
   * 服务端对不存在的路径先回 550、随后 EPSV 连接悬着，库会一直等到自身 30s 超时，
   * 用户看到的就是「Timeout (control socket)」且不知道错在哪。
   * 这里给每次操作再套一层明确的截止时间，超时就主动断开，下一次操作重新建连。
   */
  function within<T>(label: string, action: () => Promise<T>, limitMs = timeoutMs + 5000): Promise<T> {
    const ms = Math.max(5000, limitMs)
    return new Promise<T>((resolve, reject) => {
      let timer: NodeJS.Timeout | null = null
      const finish = (): void => {
        if (timer !== null) clearTimeout(timer)
      }
      timer = setTimeout(() => {
        finish()
        try {
          client?.close()
        } catch {
          // ignore
        }
        client = null
        connected = false
        reject(new Error(`${label} 超过 ${ms}ms 未响应`))
      }, ms)
      action().then(
        (value) => {
          finish()
          resolve(value)
        },
        (error) => {
          finish()
          reject(error)
        }
      )
    })
  }

  /** 路径写错时给一条能直接照抄的提示（手机共享/FTP 根目录不认 SMB 共享名）。 */
  function ftpPathHint(): string {
    return '；请检查挂载路径：FTP 根目录通常直接就是共享内容，不要照抄 SMB 的共享名（例如 /share），按实际文件夹填（例如 /books）'
  }

  async function list(dirUri: string): Promise<ProviderEntry[]> {
    const relPath = relPathOfUri(kind, dirUri)
    const target = ftpPathOf(relPath)
    let infos: FileInfo[]
    try {
      const connection = await ensureClient()
      infos = await within(`读取 FTP 目录 ${target}`, () => connection.list(target), 15000)
    } catch (error) {
      connected = false
      const detail = sanitizeError(error, options.password)
      const hint = /timeout|no such|550|not found|未响应/i.test(detail) ? ftpPathHint() : ''
      throw new Error(`无法读取 FTP 目录 ${options.host}${target}：${detail}${hint}`)
    }

    const entries: ProviderEntry[] = []
    for (const info of infos) {
      const name = info.name
      if (name === '.' || name === '..') continue
      if (name.startsWith('.')) continue
      const isDir = info.isDirectory
      const childRel = relPath === '' ? name : `${relPath}/${name}`
      entries.push({
        uri: uriForRelPath(kind, childRel),
        relPath: childRel,
        name,
        size: isDir ? 0 : info.size,
        mtime: info.modifiedAt instanceof Date ? info.modifiedAt.getTime() : 0,
        isDir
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
    const target = ftpPathOf(relPath)
    try {
      const connection = await ensureClient()
      const info = await connection.size(target)
      // size 成功说明是文件；目录要靠 list 判断
      const name = relPath === '' ? '' : (relPath.split('/').pop() ?? '')
      return {
        uri,
        relPath,
        name,
        size: info,
        mtime: 0,
        isDir: false
      }
    } catch {
      // 可能是目录：list 一次判断
      try {
        const connection = await ensureClient()
        const infos = await connection.list(target)
        const name = relPath === '' ? '' : (relPath.split('/').pop() ?? '')
        return {
          uri,
          relPath,
          name,
          size: 0,
          mtime: 0,
          isDir: infos.length > 0
        }
      } catch {
        return null
      }
    }
  }

  async function readRange(uri: string, offset: number, length: number): Promise<Uint8Array> {
    const relPath = relPathOfUri(kind, uri)
    if (!Number.isFinite(offset) || offset < 0 || !Number.isFinite(length) || length < 0) {
      throw new Error(`无法读取 FTP 文件 ${relPath}：偏移或长度非法`)
    }
    const want = Math.trunc(length)
    if (want === 0) return new Uint8Array(0)
    const target = ftpPathOf(relPath)
    try {
      const connection = await ensureClient()
      const bytes = await downloadToBytes(connection, target)
      const end = Math.min(bytes.length, Math.trunc(offset) + want)
      return new Uint8Array(bytes.subarray(Math.trunc(offset), end))
    } catch (error) {
      connected = false
      throw new Error(
        `无法读取 FTP 文件 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
  }

  async function readAll(uri: string): Promise<Uint8Array> {
    const relPath = relPathOfUri(kind, uri)
    const target = ftpPathOf(relPath)
    try {
      const connection = await ensureClient()
      return await downloadToBytes(connection, target)
    } catch (error) {
      connected = false
      throw new Error(
        `无法读取 FTP 文件 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
  }

  async function remove(uri: string): Promise<void> {
    const relPath = relPathOfUri(kind, uri)
    if (relPath === '') throw new Error('不能删除 FTP 挂载根目录')
    const target = ftpPathOf(relPath)
    try {
      const connection = await ensureClient()
      try {
        // 先试删文件（DELE）：FTP 的 DELE 只对文件有效，目录会报错
        await connection.remove(target)
        return
      } catch (fileError) {
        // 不是文件：再试删**空**目录（RMD）
        try {
          await connection.removeEmptyDir(target)
          return
        } catch {
          // 也不是空目录：只有非空目录才值得递归。
          // 真正的文件删不掉（权限/占用）要原样报错，别混成递归失败。
          const entry = await stat(uri)
          if (entry === null || !entry.isDir) throw fileError
        }
      }
      // 非空目录：交给通用递归删除（core 的 deleteRecursive）
      await deleteRecursive(providerRef, uri)
    } catch (error) {
      connected = false
      throw new Error(
        `删除 FTP 文件失败 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
  }

  async function rename(uri: string, newName: string): Promise<string> {
    const relPath = relPathOfUri(kind, uri)
    if (relPath === '') throw new Error('不能重命名 FTP 挂载根目录')
    if (newName.length === 0 || newName.includes('/') || newName.includes('\\')) {
      throw new Error('新名字不能包含路径分隔符')
    }
    const parent = relPath.split('/').slice(0, -1).join('/')
    const newRel = parent === '' ? newName : `${parent}/${newName}`
    try {
      const connection = await ensureClient()
      await connection.rename(ftpPathOf(relPath), ftpPathOf(newRel))
    } catch (error) {
      connected = false
      throw new Error(
        `重命名 FTP 文件失败 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
    return uriForRelPath(kind, newRel)
  }

  async function move(uri: string, destDirUri: string): Promise<string> {
    const relPath = relPathOfUri(kind, uri)
    const destRel = relPathOfUri(kind, destDirUri)
    if (relPath === '') throw new Error('不能移动 FTP 挂载根目录')
    const name = relPath.split('/').pop() ?? ''
    const newRel = destRel === '' ? name : `${destRel}/${name}`
    if (newRel === relPath) return uri
    try {
      const connection = await ensureClient()
      // FTP 的 rename 会覆盖：先探测目标，明确报错
      const existing = await stat(uriForRelPath(kind, newRel))
      if (existing !== null) throw new Error(`目标已存在：${newRel}`)
      await connection.rename(ftpPathOf(relPath), ftpPathOf(newRel))
    } catch (error) {
      connected = false
      throw new Error(
        `移动 FTP 文件失败 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
    return uriForRelPath(kind, newRel)
  }

  const provider: FileSystemProvider = {
    id: providerIdFor(kind, `${options.host}:${options.port}/${basePath}`),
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

  // provider 构造完了，才能把它交给 deleteRecursive（remove 是闭包内的函数）
  providerRef = provider
  return provider
}

