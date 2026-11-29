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

/**
 * `readdir(path, { stats: true })` 返回的条目。
 *
 * 运行时字段是 SMB2 `query_directory` 的原样属性（含 EndofFile / FileAttributes），
 * 只是库的 .d.ts 里漏了 `size`，所以这里自己声明。
 */
export interface SmbDirInfo {
  name: string
  size?: number
  mtime?: Date
  isDirectory(): boolean
}

type SmbReaddirStats = (path: string, options: { stats: true }) => Promise<SmbDirInfo[]>

/**
 * 一次目录枚举 → ProviderEntry，**不再逐条 `stat` + `getSize`**。
 *
 * 为什么这件事必须抽成纯函数：
 * 旧实现对每个条目都发两次 SMB 请求（stat 一次、getSize 一次）。一个几百项的
 * 目录就是上千次网络往返，几千本的书库要跑几分钟到几十分钟；100GB 的共享
 * 在「测试连接」那一步就能卡住，用户看到的就是「挂载没反应」。
 * `query_directory` 的响应本来就带 FileAttributes 与 EndofFile，
 * 一次枚举就能拿到「名字 / 是不是目录 / 大小 / mtime」四样东西。
 */
export function smbEntriesFromRead(
  relPath: string,
  items: readonly SmbDirInfo[]
): ProviderEntry[] {
  const entries: ProviderEntry[] = []
  for (const item of items) {
    const name = item.name
    if (name === '' || name === '.' || name === '..') continue
    // 隐藏项与系统垃圾：扫描器本来也会过滤，这里先滤一道省一次解析
    if (name.startsWith('.') || name.startsWith('$')) continue
    const isDir = item.isDirectory()
    const childRel = relPath === '' ? name : `${relPath}/${name}`
    entries.push({
      uri: uriForRelPath('smb', childRel),
      relPath: childRel,
      name,
      // 目录的 size 无意义；文件取 EndofFile（拿不到就是 0，分类器会退回看文件头）
      size: isDir ? 0 : Math.max(0, Math.trunc(item.size ?? 0)),
      mtime: item.mtime instanceof Date ? item.mtime.getTime() : 0,
      isDir
    })
  }
  entries.sort((left, right) => {
    if (left.isDir !== right.isDir) return left.isDir ? -1 : 1
    return natCompare(left.name, right.name)
  })
  return entries
}

/**
 * smb2 的 `share` 参数必须是 UNC（`\\host\share`），不是裸共享名。
 *
 * 这是之前「无法读取 SMB 目录 \\host\share\books」的直接原因：
 * 构造函数拿到 `share: 'books'` 会立刻抛 “the share is not valid”，
 * 被上层包装成「无法连接服务器」。抽成纯函数便于断言。
 */
export function smbShareUnc(host: string, share: string): string {
  return `\\\\${host}\\${share}`
}

/**
 * 给用户看的 UNC。标准 SMB UNC 不写端口，但自定义端口（如 4455）不写出来，
 * 用户会以为程序没吃到他填的端口，误判成「端口不对」。
 */
export function smbDisplayUnc(host: string, share: string, port: number): string {
  return `\\\\${host}${port === 445 ? '' : `:${port}`}\\${share}`
}

/**
 * 挂载根之后的路径拼接：`share` 由 SMB 客户端持有，这里只拼
 * “共享内路径”，并且只拼一次 basePath。
 *
 * 例：挂载 `\\192.168.1.10\share\books`、列根目录：
 *   basePath=books, relPath='' → `\books`
 *   子项 `60` → basePath=books, relPath=60 → `\books\60`
 * 不会出现 `\books\books`，也不会把共享名重复塞进路径。
 */
export function smbPathFor(basePath: string, relPath: string): string {
  const segments = [basePath, relPath]
    .filter((part) => part.length > 0)
    .join('/')
    .split('/')
    .filter((part) => part.length > 0)
  return segments.length === 0 ? '\\' : `\\${segments.join('\\')}`
}

/**
 * 把 smb2 的原始状态码翻成可操作的下一步。
 *
 * `STATUS_INVALID_PARAMETER` 多半不是路径写错，而是服务器不接受这次
 * NTLM 会话（例如只允许 Windows 当前身份 / 访客，或只开 SMB3）。
 * 直接堆英文状态码会让用户以为地址错了，这里补一句中文提示。
 */
export function smbStatusHint(message: string): string {
  if (message.includes('STATUS_INVALID_PARAMETER') || message.includes('0xC000000D')) {
    return '；服务器拒绝了账号登录，可改用当前 Windows 身份（清空账号密码）或确认共享允许 SMB2 访客/该账号'
  }
  if (message.includes('STATUS_LOGON_FAILURE') || message.includes('0xC000006D')) {
    return '；账号或密码不正确，或该账号没有访问此共享的权限'
  }
  if (message.includes('STATUS_ACCESS_DENIED') || message.includes('0xC0000022')) {
    return '；已连上服务器，但账号没有读取该共享/目录的权限'
  }
  return ''
}

/**
 * 连接层被对端直接掐断时的提示。
 *
 * 手机/网盘类共享经常把 SMB 做成「带加密的 SMB3 + 自定义端口」，
 * 只保证自家 App / 系统 Finder 能用；纯 JS 的 SMB2 客户端在
 * NEGOTIATE 阶段就会收到 ECONNRESET，看起来像路径或密码错了。
 */
export function smbTransientHint(message: string): string {
  if (/ECONNRESET|ECONNABORTED|EPIPE|socket hang up/i.test(message)) {
    return '；服务器在 SMB 协议协商阶段直接断开了（常见于手机/网盘类共享，只对系统客户端开放带加密的 SMB3）。Windows 自定义端口无法交给系统 SMB 客户端，请改用同一台设备的 WebDAV（常见 8080）或 FTP（常见 2121）挂载'
  }
  return ''
}

export function createSmbProvider(options: SmbProviderOptions): FileSystemProvider {
  const kind = 'smb' as const
  const prefix = uriPrefixFor(kind)
  const rootUri = prefix
  const timeoutMs = options.timeoutMs ?? DEFAULT_REMOTE_TIMEOUT_MS

  /** 挂载根在 share 之后的路径（去掉首尾斜杠） */
  const basePath = options.path.replace(/^\/+/, '').replace(/\/+$/, '')
  const displayUnc = smbDisplayUnc(options.host, options.share, options.port)

  let client: SmbClient | null = null

  /** 断线 / 协商失败后丢掉旧客户端，下一次操作重新建连（长连接会过期）。 */
  function resetClient(): void {
    if (client === null) return
    try {
      client.disconnect()
    } catch {
      // 已断的 socket 再断一次会抛，忽略
    }
    client = null
  }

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
        share: smbShareUnc(options.host, options.share),
        username: options.username,
        domain: options.domain,
        password: options.password,
        port: options.port
      }) as SmbClient
    } catch (error) {
      throw new Error(
        `无法连接 SMB 服务器 ${options.host}:${options.port}：${sanitizeError(error, options.password)}`
      )
    }
    return client
  }

  /** relPath → SMB 绝对路径（`\` 分隔，不含 host 与 share） */
  function smbPathOf(relPath: string): string {
    return smbPathFor(basePath, relPath)
  }

  function relPathOfSmbPath(smbPath: string): string {
    const normalized = smbPath.replace(/\\/g, '/').replace(/^\/+/, '')
    const base = basePath.replace(/^\/+|\/+$/g, '')
    if (base.length > 0 && normalized.toLowerCase().startsWith(`${base.toLowerCase()}/`)) {
      return normalized.slice(base.length + 1)
    }
    return normalized
  }

  async function withTimeout<T>(
    label: string,
    action: () => Promise<T>,
    ms: number = timeoutMs
  ): Promise<T> {
    let timer: NodeJS.Timeout | null = null
    try {
      return await Promise.race([
        action(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`${label} 超过 ${ms}ms 未响应`)),
            ms
          )
        })
      ])
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  /**
   * 家里的 NAS 经常走端口转发/内网穿透，SMB 长连接会被中途掐断（ECONNRESET）。
   *
   * 这类错误和「文件不存在 / 没权限」不同：重新建连再试一次通常就好了。
   * 旧实现一遇到 reset 就把书判成「损坏」，几千本一起扫时表现成整源 unknown。
   * 只对明确的瞬时错误重试，认证、路径、权限错误仍然直接抛，避免把真问题拖成超时。
   */
  function isTransient(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error)
    return /ECONNRESET|ECONNABORTED|EPIPE|ETIMEDOUT|Not connected|socket hang up|只读到|超过 \d+ms 未响应/.test(
      message
    )
  }

  async function retryTransient<T>(action: () => Promise<T>): Promise<T> {
    let lastError: unknown = null
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await action()
      } catch (error) {
        lastError = error
        if (!isTransient(error)) break
        resetClient()
        // 断线后立刻重连多半还是旧 socket，给服务器一点时间回收会话
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)))
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError))
  }

  async function list(dirUri: string): Promise<ProviderEntry[]> {
    const relPath = relPathOfUri(kind, dirUri)
    const target = smbPathOf(relPath)
    let items: SmbDirInfo[]
    try {
      // ★ 一次枚举拿全「名字 / 是否目录 / 大小 / mtime」。
      //   逐个 stat + getSize 在几百项的目录上就是上千次往返，大共享直接卡死。
      items = await retryTransient(() =>
        withTimeout(`读取 SMB 目录 ${options.host}`, () =>
          (ensureClient().readdir as unknown as SmbReaddirStats)(target, { stats: true })
        )
      )
    } catch (error) {
      resetClient()
      const detail = sanitizeError(error, options.password)
      throw new Error(
        `无法读取 SMB 目录 ${displayUnc}${target}：${detail}${smbStatusHint(detail)}${smbTransientHint(detail)}`
      )
    }

    return smbEntriesFromRead(relPath, items)
  }

  async function stat(uri: string): Promise<ProviderEntry | null> {
    const relPath = relPathOfUri(kind, uri)
    const target = smbPathOf(relPath)
    try {
      const stats = await retryTransient(() =>
        withTimeout(`读取 SMB 条目 ${relPath}`, () => ensureClient().stat(target))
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
      resetClient()
      return null
    }
  }

  /**
   * 范围读（真正的 SMB READ，不再整文件下载）。
   *
   * 旧实现每读 4KB 文件头都先 `readFile` 把**整个文件**拉下来：
   * 一个 500MB 的 CBZ 要看一眼文件头、再读压缩包尾部的中央目录，
   * 等于把 500MB 传两遍。几千本的共享扫下来就是几百 GB 的流量，
   * 表现成「扫描几个小时都没进展」。这里改成 open → read(offset,length) → close。
   */
  async function readRangeOnce(uri: string, offset: number, length: number): Promise<Uint8Array> {
    const relPath = relPathOfUri(kind, uri)
    if (!Number.isFinite(offset) || offset < 0 || !Number.isFinite(length) || length < 0) {
      throw new Error(`无法读取 SMB 文件 ${relPath}：偏移或长度非法`)
    }
    const want = Math.trunc(length)
    if (want === 0) return new Uint8Array(0)
    const target = smbPathOf(relPath)
    const start = Math.trunc(offset)

    try {
      const client = ensureClient()
      const openFn = client.open as unknown as (
        path: string,
        flags: string,
        cb: (error?: Error, handle?: unknown) => void
      ) => void
      const handle = await withTimeout(`打开 SMB 文件 ${relPath}`, () =>
        new Promise<unknown>((resolve, reject) => {
          openFn.call(client, target, 'r', (error, file) => {
            /*
             * smb2 的回调成功时传的是 **null**，不是 undefined。
             * 写成 `error !== undefined` 会把一次成功当成失败（reject(null)），
             * 上层净化后只能看到「无法读取 SMB 文件 …：null」——
             * 书架上就出现「文件损坏 / 无法解析」的假故障。
             */
            if (error !== undefined && error !== null) reject(error)
            else resolve(file)
          })
        })
      )

      try {
        const buffer = Buffer.allocUnsafe(want)
        const readFn = client.read as unknown as (
          file: unknown,
          buffer: Buffer,
          bufferOffset: number,
          toRead: number,
          start: number,
          cb: (error?: Error | null, bytesRead?: number) => void
        ) => void
        /**
         * 一次 SMB READ 可能只返回一部分（服务器有单次读上限）。
         * 读到短包就继续读剩下的，直到凑满请求长度或遇到 EOF（返回 0）——
         * 否则解压器拿到的中央目录是截断的，仍会被判成「损坏文件」。
         */
        let got = 0
        while (got < want) {
          const chunk = await withTimeout(`读取 SMB 文件 ${relPath}`, () =>
            new Promise<number>((resolve, reject) => {
              readFn.call(client, handle, buffer, got, want - got, start + got, (error, read) => {
                // 同上：成功回调的 error 是 null，不能被当成失败
                if (error !== undefined && error !== null) reject(error)
                else resolve(read ?? 0)
              })
            })
          )
          if (chunk <= 0) break
          got += chunk
        }
        return new Uint8Array(buffer.subarray(0, Math.max(0, Math.min(want, got))))
      } finally {
        const closeFn = client.close as unknown as (
          file: unknown,
          cb: (error?: Error) => void
        ) => void
        try {
          closeFn.call(client, handle, () => undefined)
        } catch {
          // 关句柄失败不影响读到的数据
        }
      }
    } catch (error) {
      resetClient()
      const detail = sanitizeError(error, options.password)
      throw new Error(
        `无法读取 SMB 文件 ${options.host}/${relPath}：${detail}${smbTransientHint(detail)}`
      )
    }
  }

  /**
   * 对外入口：瞬时断线自动重连重试。
   * `open` 或某一次 `read` 被掐断时，从文件头重新读这一小段，而不是让整本书失败。
   */
  async function readRange(uri: string, offset: number, length: number): Promise<Uint8Array> {
    return retryTransient(() => readRangeOnce(uri, offset, length))
  }

  /**
   * 整包读：open 一次，然后**串行**按 4MB 分块读。
   *
   * 不用库里的 `readFile`：它会把文件切成 64KB 后按 `packetConcurrency`
   * 同时发出去。走端口转发/NAT 的 NAS 顶不住这种并发，表现就是读一半
   * `ECONNRESET`（书被判成「损坏」）。串行分块慢一点，但稳定，
   * 而且每次只占一个 SMB READ 往返，失败还能整段重试。
   */
  async function readAllOnce(uri: string): Promise<Uint8Array> {
    const relPath = relPathOfUri(kind, uri)
    const target = smbPathOf(relPath)
    const client = ensureClient()
    const size = await withTimeout(
      `读取 SMB 文件大小 ${relPath}`,
      () => client.getSize(target),
      Math.max(timeoutMs, 60_000)
    )
    if (!Number.isFinite(size) || size < 0) {
      throw new Error('SMB 返回的文件大小非法')
    }
    const openFn = client.open as unknown as (
      path: string,
      flags: string,
      cb: (error?: Error | null, handle?: unknown) => void
    ) => void
    const handle = await withTimeout(
      `打开 SMB 文件 ${relPath}`,
      () =>
        new Promise<unknown>((resolve, reject) => {
          openFn.call(client, target, 'r', (error, file) => {
            if (error !== undefined && error !== null) reject(error)
            else resolve(file)
          })
        })
    )
    try {
      const buffer = Buffer.allocUnsafe(size)
      const readFn = client.read as unknown as (
        file: unknown,
        target: Buffer,
        targetOffset: number,
        toRead: number,
        start: number,
        cb: (error?: Error | null, bytesRead?: number) => void
      ) => void
      const CHUNK = 4 * 1024 * 1024
      let got = 0
      while (got < size) {
        const want = Math.min(CHUNK, size - got)
        const read = await withTimeout(
          `读取 SMB 文件 ${relPath}`,
          () =>
            new Promise<number>((resolve, reject) => {
              readFn.call(client, handle, buffer, got, want, got, (error, bytesRead) => {
                if (error !== undefined && error !== null) reject(error)
                else resolve(bytesRead ?? 0)
              })
            }),
          Math.max(timeoutMs, 90_000)
        )
        if (read <= 0) break
        got += read
      }
      if (got < size) {
        throw new Error(`SMB 文件只读到 ${got}/${size} 字节`)
      }
      return new Uint8Array(buffer)
    } finally {
      const closeFn = client.close as unknown as (
        file: unknown,
        cb: (error?: Error) => void
      ) => void
      try {
        closeFn.call(client, handle, () => undefined)
      } catch {
        // 关句柄失败不影响读到的数据
      }
    }
  }

  async function readAll(uri: string): Promise<Uint8Array> {
    const relPath = relPathOfUri(kind, uri)
    try {
      return await retryTransient(() => readAllOnce(uri))
    } catch (error) {
      resetClient()
      const detail = sanitizeError(error, options.password)
      throw new Error(
        `无法读取 SMB 文件 ${options.host}/${relPath}：${detail}${smbTransientHint(detail)}`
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
      resetClient()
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
      resetClient()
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
      resetClient()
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
