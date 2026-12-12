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
  IdentityAwareByteCache,
  identityFromRemoteEntry,
  providerIdFor,
  relPathOfUri,
  sanitizeError,
  uriForRelPath,
  uriPrefixFor,
  type RemoteContentIdentity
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
  /**
   * 书库 sourceId（缓存键命名空间）。装配处（remoteFactory / index.ts）
   * 暂时没传时回退到 provider.id（挂载配置哈希），同一 Provider 实例只服务一个源。
   */
  sourceId?: string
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

  /** 挂载配置的稳定 id；sourceId 未显式传入时兼作缓存命名空间。 */
  const providerId = providerIdFor(kind, `${options.host}:${options.port}/${basePath}`)

  let client: Client | null = null
  /** 当前连接是否可用：出错后置 false，下次操作重连 */
  let connected = false

  /**
   * 小文件整包缓存（身份感知 + TTL + in-flight 合并）。
   *
   * FTP 的 Range 只能靠「REST + RETR 再主动掐断」实现，每读一段都要重连；
   * EPUB 封面要读中央目录、清单、封面条目好几段，几十本下来连接开销比数据本身还大。
   * 小文件第一次被范围读时直接整包拉一次，后续范围读走内存切片：
   * 一次连接换多次读取，封面抽取从几十秒降到几秒。
   * 超过 24MB 的文件不进缓存（避免为看一眼文件头下载 500MB）。
   *
   * 正确性：键含 sourceId + 规范化 uri + 远端身份（SIZE/MDTM）；TTL 过期后
   * 重新 stat，身份变了就重新下载，绝不盲命中同名旧文件。服务端给不出身份时
   * 不写缓存（见 IdentityAwareByteCache 的 note）。
   */
  const CACHE_FILE_LIMIT = 24 * 1024 * 1024
  const CACHE_TOTAL_LIMIT = 64 * 1024 * 1024
  const CACHE_TTL_MS = 30_000
  const byteCache = new IdentityAwareByteCache({
    kind,
    sourceId: options.sourceId ?? providerId,
    ttlMs: CACHE_TTL_MS,
    maxEntryBytes: CACHE_FILE_LIMIT,
    maxTotalBytes: CACHE_TOTAL_LIMIT,
    onNote: (message) => console.warn(`[ftp-cache] ${message}`)
  })

  /**
   * 自引用的 provider。
   *
   * `remove` 遇到目录时要把「自己」交给 core 的 deleteRecursive，
   * 让递归删除统一走 list/stat/delete 契约 —— 否则每个协议各写一份递归，
   * 护栏（深度/条目数上限）也会被绕过。
   * provider 对象在函数末尾才构造，所以这里先声明、后赋值。
   */
  let providerRef!: FileSystemProvider

  /** 新建一条独立连接。读文件用独立连接，避免并发时互相踩控制套接字。 */
  async function openClient(): Promise<Client> {
    const next = new Client(timeoutMs)
    next.ftp.verbose = false
    try {
      await next.access({
        host: options.host,
        port: options.port,
        user: options.username,
        password: options.password,
        secure: options.secure
      })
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
    return next
  }

  /** 共享的控制连接：list / stat / 删除 / 改名这类短操作走它。 */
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
    client = await openClient()
    connected = true
    return client
  }

  /**
   * 控制连接串行化。
   *
   * basic-ftp 同一个 Client 上不允许并行任务（会抛
   * “another one is still running”）。扫描器会并发抽封面，所以必须排队；
   * 文件读走独立连接，不受这条队列影响。
   */
  let controlQueue: Promise<void> = Promise.resolve()
  function withControl<T>(task: () => Promise<T>): Promise<T> {
    const run = controlQueue.then(task, task)
    controlQueue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  /** 文件读用临时连接；读完/中止后关闭，绝不复用共享控制连接。 */
  async function withFreshClient<T>(
    label: string,
    action: (connection: Client) => Promise<T>
  ): Promise<T> {
    const connection = await openClient()
    let timer: NodeJS.Timeout | null = null
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        try {
          connection.close()
        } catch {
          // ignore
        }
        reject(new Error(`${label} 超过 ${Math.max(timeoutMs, 60_000)}ms 未响应`))
      }, Math.max(timeoutMs, 60_000))
    })
    try {
      return await Promise.race([action(connection), timeout])
    } finally {
      if (timer !== null) clearTimeout(timer)
      try {
        connection.close()
      } catch {
        // ignore
      }
    }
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

  function list(dirUri: string): Promise<ProviderEntry[]> {
    return withControl(() => listUnlocked(dirUri))
  }

  async function listUnlocked(dirUri: string): Promise<ProviderEntry[]> {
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

  function stat(uri: string): Promise<ProviderEntry | null> {
    return withControl(() => statUnlocked(uri))
  }

  async function statUnlocked(uri: string): Promise<ProviderEntry | null> {
    const relPath = relPathOfUri(kind, uri)
    const target = ftpPathOf(relPath)
    try {
      const connection = await ensureClient()
      const info = await connection.size(target)
      // MDTM 是可选命令：部分 FTP 服务（或权限受限）不支持，失败时只保留 SIZE。
      // SIZE 本身已能区分「同大小覆盖」之外的大多数替换；两者都缺时缓存层会拒绝缓存。
      let mtime = 0
      try {
        const modified = await connection.lastMod(target)
        if (modified instanceof Date && !Number.isNaN(modified.getTime())) {
          mtime = modified.getTime()
        }
      } catch {
        // 忽略：mtime 留 0，身份至少还有 size
      }
      // size 成功说明是文件；目录要靠 list 判断
      const name = relPath === '' ? '' : (relPath.split('/').pop() ?? '')
      return {
        uri,
        relPath,
        name,
        size: info,
        mtime,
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

  /**
   * 范围读：`REST offset` + `RETR`，读到够长就主动断开数据连接。
   *
   * 旧实现每次 `downloadToBytes` 整个文件再切片：一个 500MB 的 CBZ
   * 只读 4KB 文件头也要传 500MB，扫描大型 FTP 库会慢到不可用。
   * basic-ftp 的 `downloadTo(..., startAt)` 本身支持从 offset 下载，
   * 这里再用一个「够长就报错」的 Writable 把剩余流量掐掉。
   *
   * 代价：主动中止会关掉整条控制连接，下一次操作重新建连。
   * FTP 的 range 读主要发生在扫描/看文件头，一次重连远小于整包下载。
   */
  async function readRange(uri: string, offset: number, length: number): Promise<Uint8Array> {
    const relPath = relPathOfUri(kind, uri)
    if (!Number.isFinite(offset) || offset < 0 || !Number.isFinite(length) || length < 0) {
      throw new Error(`无法读取 FTP 文件 ${relPath}：偏移或长度非法`)
    }
    const want = Math.trunc(length)
    if (want === 0) return new Uint8Array(0)
    const start = Math.trunc(offset)

    // TTL 内的整包缓存：直接切片，不触网、不重新 stat。
    const fresh = byteCache.peekFresh(uri)
    if (fresh !== null) {
      return new Uint8Array(fresh.subarray(start, Math.min(fresh.length, start + want)))
    }

    // 小文件：整包拉一次再切片，避免为几段范围读反复建连。
    // stat 走共享控制连接（已串行化），失败就退回下面的真实范围读。
    try {
      const entry = await withControl(() => statUnlocked(uri))
      if (entry !== null && !entry.isDir && entry.size > 0 && entry.size <= CACHE_FILE_LIMIT) {
        // 把刚拿到的 SIZE/MDTM 身份传给 readAll，避免重复探测；
        // 身份为 null（服务端不给）时 readAll 会按「不缓存」处理。
        const identity = identityFromRemoteEntry(entry)
        const all = await readAll(uri, identity)
        return new Uint8Array(all.subarray(start, Math.min(all.length, start + want)))
      }
    } catch {
      // ignore：范围读自己会给出更具体的错误
    }

    const target = ftpPathOf(relPath)
    const chunks: Buffer[] = []
    let total = 0
    const abortMarker = '__lumen_ftp_range_done__'

    const sink = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        const buf = Buffer.from(chunk)
        const remain = want - total
        if (remain > 0) {
          const part = buf.subarray(0, remain)
          chunks.push(part)
          total += part.length
        }
        callback(total >= want ? new Error(abortMarker) : null)
      }
    })

    try {
      return await withFreshClient(`读取 FTP 文件 ${options.host}${target}`, async (connection) => {
        try {
          await connection.downloadTo(sink, target, start)
        } catch (error) {
          // 读满主动中止：数据已经拿到，不当成失败
          if (!(error instanceof Error && error.message === abortMarker)) throw error
        }
        return new Uint8Array(Buffer.concat(chunks))
      })
    } catch (error) {
      throw new Error(
        `无法读取 FTP 文件 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
  }

  /**
   * 整包读取。
   *
   * @param knownIdentity 调用方已经 stat 过的身份（readRange 小文件分支）；
   *   不传时由缓存层自行 SIZE+MDTM 探测。身份缺失则只合并并发、不落缓存。
   */
  async function readAll(
    uri: string,
    knownIdentity?: RemoteContentIdentity | null
  ): Promise<Uint8Array> {
    const relPath = relPathOfUri(kind, uri)
    const target = ftpPathOf(relPath)
    return byteCache.get(
      uri,
      async () => {
        try {
          return await withFreshClient(
            `读取 FTP 文件 ${options.host}${target}`,
            (connection) => downloadToBytes(connection, target)
          )
        } catch (error) {
          throw new Error(
            `无法读取 FTP 文件 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
          )
        }
      },
      async () => {
        if (knownIdentity !== undefined) return knownIdentity
        const entry = await withControl(() => statUnlocked(uri))
        return identityFromRemoteEntry(entry)
      }
    )
  }

  async function remove(uri: string): Promise<void> {
    const relPath = relPathOfUri(kind, uri)
    if (relPath === '') throw new Error('不能删除 FTP 挂载根目录')
    const target = ftpPathOf(relPath)
    try {
      let needsRecursive = false
      await withControl(async () => {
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
            const entry = await statUnlocked(uri)
            if (entry === null || !entry.isDir) throw fileError
            needsRecursive = true
          }
        }
      })
      if (needsRecursive) {
        // 递归删除必须离开控制锁：deleteRecursive 会回调本 provider 的
        // list/stat/delete，每个公开方法都要自己拿锁，持锁调用会死锁。
        await deleteRecursive(providerRef, uri)
      }
      // 文件/目录删除后清掉整棵子树的字节缓存（按规范化 uri 前缀匹配）
      byteCache.invalidateUriPrefix(uri)
    } catch (error) {
      connected = false
      throw new Error(
        `删除 FTP 文件失败 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
  }

  function rename(uri: string, newName: string): Promise<string> {
    return withControl(() => renameUnlocked(uri, newName))
  }

  async function renameUnlocked(uri: string, newName: string): Promise<string> {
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
      // 旧路径与新路径都可能有缓存：改名后旧键作废，新键下次读时按身份重建
      byteCache.invalidateUriPrefix(uri)
      byteCache.invalidateUriPrefix(uriForRelPath(kind, newRel))
    } catch (error) {
      connected = false
      throw new Error(
        `重命名 FTP 文件失败 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
    return uriForRelPath(kind, newRel)
  }

  function move(uri: string, destDirUri: string): Promise<string> {
    return withControl(() => moveUnlocked(uri, destDirUri))
  }

  async function moveUnlocked(uri: string, destDirUri: string): Promise<string> {
    const relPath = relPathOfUri(kind, uri)
    const destRel = relPathOfUri(kind, destDirUri)
    if (relPath === '') throw new Error('不能移动 FTP 挂载根目录')
    const name = relPath.split('/').pop() ?? ''
    const newRel = destRel === '' ? name : `${destRel}/${name}`
    if (newRel === relPath) return uri
    try {
      const connection = await ensureClient()
      // FTP 的 rename 会覆盖：先探测目标，明确报错
      const existing = await statUnlocked(uriForRelPath(kind, newRel))
      if (existing !== null) throw new Error(`目标已存在：${newRel}`)
      await connection.rename(ftpPathOf(relPath), ftpPathOf(newRel))
      byteCache.invalidateUriPrefix(uri)
      byteCache.invalidateUriPrefix(uriForRelPath(kind, newRel))
    } catch (error) {
      connected = false
      throw new Error(
        `移动 FTP 文件失败 ${options.host}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
    return uriForRelPath(kind, newRel)
  }

  const provider: FileSystemProvider = {
    id: providerId,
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

