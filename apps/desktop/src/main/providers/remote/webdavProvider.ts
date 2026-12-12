/**
 * WebDAV Provider。
 *
 * 底层用 webdav（支持 Nextcloud / ownCloud / Apache mod_dav 等）。
 *
 * 路径模型：客户端的 remotePath 是**相对于 baseURL** 的路径，
 * 所以挂载根已经指定了 baseURL（用户填的地址），relPath 直接拼在后面。
 */

import type { FileStat, WebDAVClient } from 'webdav'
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

export interface WebdavProviderOptions {
  /** 完整的服务端地址（https://dav.example.com/remote.php/dav/files） */
  url: string
  /** 挂载根在 baseURL 之后的路径，`/` 分隔；根目录为空串 */
  path: string
  username: string
  password: string
  secure: boolean
  timeoutMs?: number
  /**
   * 书库 sourceId（缓存键命名空间）。装配处暂时没传时回退到 provider.id
   * （挂载地址哈希）；同一 Provider 实例只服务一个源。
   */
  sourceId?: string
}

export function createWebdavProvider(options: WebdavProviderOptions): FileSystemProvider {
  const kind = 'webdav' as const
  const prefix = uriPrefixFor(kind)
  const rootUri = prefix
  const timeoutMs = options.timeoutMs ?? DEFAULT_REMOTE_TIMEOUT_MS

  const basePath = options.path.replace(/^\/+/, '').replace(/\/+$/, '')
  // baseURL 带尾斜杠：部分 mod_dav / NAS 会对不带斜杠的集合路径做 301，
  // 而 webdav 库的 PROPFIND 未必跟随重定向，表现为「能连但列不出目录」。
  const baseUrl = options.url.endsWith('/') ? options.url : `${options.url}/`

  /** 挂载配置的稳定 id；sourceId 未显式传入时兼作缓存命名空间。 */
  const providerId = providerIdFor(kind, options.url)

  /**
   * 小文件整包缓存（身份感知 + TTL + in-flight 合并）。
   *
   * WebDAV 的范围读本身是单次 HTTP Range，大文件不走整包缓存；这里主要服务
   * readAll（EPUB 中央目录、文本等）的重复读取与并发合并。身份优先用 ETag，
   * 缺失时退回 lastmod + size；三者都没有则不缓存（见 IdentityAwareByteCache）。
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
    onNote: (message) => console.warn(`[webdav-cache] ${message}`)
  })

  let client: WebDAVClient | null = null
  let loading: Promise<WebDAVClient> | null = null

  /**
   * 自引用的 provider。
   *
   * `remove` 遇到非空目录时要把「自己」交给 core 的 deleteRecursive，
   * 让递归删除统一走 list/stat/delete 契约 —— 否则每个协议各写一份递归，
   * 护栏（深度/条目数上限）也会被绕过。
   * provider 对象在函数末尾才构造，所以这里先声明、后赋值。
   */
  let providerRef!: FileSystemProvider

  /**
   * 惰性加载 webdav 客户端。
   *
   * 为什么必须是动态 import 而不是顶层 import：
   * webdav@5 是纯 ESM 包（package.json 里 "type": "module"），
   * 而 Electron 主进程产物是 CommonJS。顶层 import 会被 externalizeDepsPlugin
   * 外部化成 `require('webdav')`，运行时直接抛 ERR_REQUIRE_ESM —— 应用根本起不来。
   *
   * Node 20 支持在 CJS 里用 `import()` 动态加载 ESM，所以走这条路。
   * 顺带的好处：不用 WebDAV 的用户不必付这个依赖的加载成本。
   */
  async function ensureClient(): Promise<WebDAVClient> {
    if (client !== null) return client
    if (loading !== null) return loading
    loading = (async () => {
      try {
        const mod = await import('webdav')
        const created = mod.createClient(baseUrl, {
          username: options.username,
          password: options.password,
          // 显式 Basic 在多数 WebDAV 服务上可用，但 Auto 能兼容 Digest 站点。
          // 用户勾了「加密」时走 HTTPS，库会用同样的认证方式。
          authType: mod.AuthType.Auto
        })
        client = created
        return created
      } catch (error) {
        throw new Error(
          `无法连接 WebDAV 服务器 ${options.url}：${sanitizeError(error, options.password)}`
        )
      } finally {
        loading = null
      }
    })()
    return loading
  }

  /** relPath → 远端路径（不带前导斜杠） */
  function remotePathOf(relPath: string): string {
    return [basePath, relPath]
      .filter((part) => part.length > 0)
      .join('/')
  }

  /**
   * 路径 404 时给一条能自救的提示：把服务端根目录里真实存在的文件夹列出来。
   *
   * 很多「网盘/手机共享」类服务（例如 Everdisk）会在 8080 暴露整棵共享树，
   * 但**不认 SMB 的共享名**：SMB 是 `\\host\share\books`，WebDAV 却是 `/books`。
   * 用户照着 SMB 地址填 `/share/` 就会得到一句干巴巴的 404，
   * 看起来像「WebDAV 坏了」，其实只是路径多了一层。
   */
  async function rootFolderHint(): Promise<string> {
    try {
      const root = await (await ensureClient()).getDirectoryContents('')
      const dirs = root
        .filter((item) => item.type === 'directory')
        .map((item) => item.basename)
        .filter((name) => name.length > 0 && name !== '.' && name !== '..')
        .slice(0, 8)
      if (dirs.length === 0) return ''
      return `；这个路径在 WebDAV 根下不存在，根目录可用文件夹：${dirs.join(' / ')}。注意 WebDAV 不要填 SMB 的共享名（例如 /share），直接填实际文件夹名`
    } catch {
      return ''
    }
  }

  async function list(dirUri: string): Promise<ProviderEntry[]> {
    const relPath = relPathOfUri(kind, dirUri)
    const target = remotePathOf(relPath)
    let stats: FileStat[]
    try {
      stats = await (await ensureClient()).getDirectoryContents(target)
    } catch (error) {
      const detail = sanitizeError(error, options.password)
      const hint = /404|not found/i.test(detail) ? await rootFolderHint() : ''
      const shown = `${options.url.replace(/\/+$/, '')}/${target.replace(/^\/+/, '')}`
      throw new Error(`无法读取 WebDAV 目录 ${shown}：${detail}${hint}`)
    }

    const entries: ProviderEntry[] = []
    for (const info of stats) {
      const name = info.basename
      if (name === '.' || name === '..') continue
      if (name.startsWith('.')) continue
      const isDir = info.type === 'directory'
      const childRel = relPath === '' ? name : `${relPath}/${name}`
      entries.push({
        uri: uriForRelPath(kind, childRel),
        relPath: childRel,
        name,
        size: isDir ? 0 : info.size,
        mtime: parseWebdavTime(info.lastmod),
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
    const target = remotePathOf(relPath)
    try {
      const raw = await (await ensureClient()).stat(target)
      // 库的类型是联合：不带 details 时直接是 FileStat，
      // 但类型上仍是联合，用一个窄化函数统一处理。
      const info = narrowStat(raw)
      const isDir = info.type === 'directory'
      const name = relPath === '' ? '' : (relPath.split('/').pop() ?? '')
      return {
        uri,
        relPath,
        name,
        size: isDir ? 0 : info.size,
        mtime: parseWebdavTime(info.lastmod),
        isDir
      }
    } catch {
      return null
    }
  }

  /**
   * 取文件内容身份：ETag 优先，其次 lastmod + size。
   * 目录、404、服务端不给任何字段时返回 null（调用方按「不缓存」处理）。
   * 注意：公开的 `stat()` 只返回 core 契约里的 size/mtime，ETag 在这里内部使用。
   */
  async function statIdentity(uri: string): Promise<RemoteContentIdentity | null> {
    const relPath = relPathOfUri(kind, uri)
    const target = remotePathOf(relPath)
    try {
      const raw = await (await ensureClient()).stat(target)
      const info = narrowStat(raw)
      if (info.type === 'directory') return null
      return identityFromRemoteEntry({
        size: info.size,
        mtime: parseWebdavTime(info.lastmod),
        etag: info.etag ?? undefined
      })
    } catch {
      return null
    }
  }

  /**
   * 范围读：走 HTTP Range，而不是把整个文件拉回来再切片。
   *
   * 一个 500MB 的 CBZ 只需要开头 4KB 判类型、结尾几十 KB 读中央目录；
   * 旧实现每次都 `getFileContents` 整包，扫描时会把整个书库重复下载。
   * webdav 的 `createReadStream` 支持 range，且服务端不支持 Range 时
   * 会退回 200 整包——这里按 length 截断并主动 destroy，内存仍然有界。
   */
  async function readRange(uri: string, offset: number, length: number): Promise<Uint8Array> {
    const relPath = relPathOfUri(kind, uri)
    if (!Number.isFinite(offset) || offset < 0 || !Number.isFinite(length) || length < 0) {
      throw new Error(`无法读取 WebDAV 文件 ${relPath}：偏移或长度非法`)
    }
    const want = Math.trunc(length)
    if (want === 0) return new Uint8Array(0)
    const start = Math.trunc(offset)

    // TTL 内的整包缓存（readAll 写入）：直接切片，不触网。
    // 大文件的范围流不受影响——它们不进整包缓存。
    const fresh = byteCache.peekFresh(uri)
    if (fresh !== null) {
      const end = Math.min(fresh.length, start + want)
      return new Uint8Array(fresh.subarray(start, end))
    }

    const target = remotePathOf(relPath)
    try {
      const client = await ensureClient()
      try {
        const stream = client.createReadStream(target, {
          range: { start, end: start + want - 1 }
        })
        return await collectStream(stream, want, relPath)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        // 有些极简 WebDAV 服务端不认 Range，对 GET 直接回 200。
        // webdav 库会抛 “Invalid response code for partial request”，
        // 这时退回整包读取再切片：慢，但至少结果正确。
        if (!/partial request|range request/i.test(message)) throw error
        const buffer = await client.getFileContents(target, { format: 'binary' })
        const bytes = toBytes(buffer)
        const end = Math.min(bytes.length, start + want)
        return new Uint8Array(bytes.subarray(start, end))
      }
    } catch (error) {
      throw new Error(
        `无法读取 WebDAV 文件 ${options.url}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
  }

  async function readAll(uri: string): Promise<Uint8Array> {
    const relPath = relPathOfUri(kind, uri)
    const target = remotePathOf(relPath)
    return byteCache.get(
      uri,
      async () => {
        try {
          const buffer = await (await ensureClient()).getFileContents(target, {
            format: 'binary'
          })
          return toBytes(buffer)
        } catch (error) {
          throw new Error(
            `无法读取 WebDAV 文件 ${options.url}/${relPath}：${sanitizeError(error, options.password)}`
          )
        }
      },
      () => statIdentity(uri)
    )
  }

  async function remove(uri: string): Promise<void> {
    const relPath = relPathOfUri(kind, uri)
    if (relPath === '') throw new Error('不能删除 WebDAV 挂载根目录')
    const target = remotePathOf(relPath)
    try {
      try {
        // 先试删文件：HTTP DELETE 对文件有效；
        // 对**空**集合也能删掉（多数服务端允许），所以这里一次覆盖两种情况。
        await (await ensureClient()).deleteFile(target)
        byteCache.invalidateUriPrefix(uri)
        return
      } catch (fileError) {
        // 删不掉：只有非空目录才值得递归。
        // 真正的文件删不掉（权限/占用）要原样报错，别混成递归失败。
        const entry = await stat(uri)
        if (entry === null || !entry.isDir) throw fileError
      }
      // 非空目录：交给通用递归删除（core 的 deleteRecursive）
      await deleteRecursive(providerRef, uri)
      byteCache.invalidateUriPrefix(uri)
    } catch (error) {
      throw new Error(
        `删除 WebDAV 文件失败 ${options.url}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
  }

  async function rename(uri: string, newName: string): Promise<string> {
    const relPath = relPathOfUri(kind, uri)
    if (relPath === '') throw new Error('不能重命名 WebDAV 挂载根目录')
    if (newName.length === 0 || newName.includes('/') || newName.includes('\\')) {
      throw new Error('新名字不能包含路径分隔符')
    }
    const parent = relPath.split('/').slice(0, -1).join('/')
    const newRel = parent === '' ? newName : `${parent}/${newName}`
    try {
      await (await ensureClient()).moveFile(remotePathOf(relPath), remotePathOf(newRel), {
        overwrite: false
      })
      // 旧路径与新路径的字节缓存都作废，下次读按新身份重建
      byteCache.invalidateUriPrefix(uri)
      byteCache.invalidateUriPrefix(uriForRelPath(kind, newRel))
    } catch (error) {
      throw new Error(
        `重命名 WebDAV 文件失败 ${options.url}/${relPath}：${sanitizeError(error, options.password)}`
      )
    }
    return uriForRelPath(kind, newRel)
  }

  async function move(uri: string, destDirUri: string): Promise<string> {
    const relPath = relPathOfUri(kind, uri)
    const destRel = relPathOfUri(kind, destDirUri)
    if (relPath === '') throw new Error('不能移动 WebDAV 挂载根目录')
    const name = relPath.split('/').pop() ?? ''
    const newRel = destRel === '' ? name : `${destRel}/${name}`
    if (newRel === relPath) return uri
    try {
      const existing = await stat(uriForRelPath(kind, newRel))
      if (existing !== null) throw new Error(`目标已存在：${newRel}`)
      await (await ensureClient()).moveFile(remotePathOf(relPath), remotePathOf(newRel), {
        overwrite: false
      })
      byteCache.invalidateUriPrefix(uri)
      byteCache.invalidateUriPrefix(uriForRelPath(kind, newRel))
    } catch (error) {
      throw new Error(
        `移动 WebDAV 文件失败 ${options.url}/${relPath}：${sanitizeError(error, options.password)}`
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

/** WebDAV 的 lastmod 是 HTTP 日期串；部分服务端（如 Spry-Palette）返回 null。 */
function parseWebdavTime(value: string | null | undefined): number {
  if (value === null || value === undefined || value.length === 0) return 0
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? 0 : parsed
}

/**
 * 库的 stat 返回类型是 `FileStat | ResponseDataDetailed<FileStat>`。
 * 不带 details 时永远是前者，但类型上编译器不知道 —— 这里做一次运行时收窄。
 */
function narrowStat(value: FileStat | { data: FileStat }): FileStat {
  if ('data' in value && value.data !== undefined && value.data !== null) {
    return value.data
  }
  return value as FileStat
}

/**
 * 收集一个 range 流，最多 `limit` 字节。
 *
 * 服务端不支持 Range 时会回 200 + 整个文件；收到足够字节就 destroy，
 * 避免把一个 500MB 的包读进内存。destroy 之后的 error 事件忽略。
 */
interface RangeStream {
  on(event: string | symbol, listener: (...args: any[]) => void): this
  destroy(error?: Error): void
}

function collectStream(stream: RangeStream, limit: number, relPath: string): Promise<Uint8Array> {
  return new Promise<Uint8Array>((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        stream.destroy()
      } catch {
        // 已结束的流再 destroy 可能抛，忽略
      }
      if (error !== undefined) reject(error)
      else resolve(new Uint8Array(Buffer.concat(chunks)))
    }
    const timer = setTimeout(() => finish(new Error(`读取 WebDAV 文件 ${relPath} 超时`)), 60_000)
    stream.on('data', (chunk: Buffer) => {
      if (settled) return
      const buf = Buffer.from(chunk)
      const remain = limit - total
      if (remain <= 0) return
      const part = buf.subarray(0, remain)
      chunks.push(part)
      total += part.length
      if (total >= limit) finish()
    })
    stream.on('error', (error: Error) => finish(error))
    stream.on('end', () => finish())
  })
}

/** webdav 库在 Node 下返回 Buffer，但类型上可能是 string。 */
function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (typeof value === 'string') return new Uint8Array(Buffer.from(value, 'binary'))
  if (Buffer.isBuffer(value)) return new Uint8Array(value)
  throw new Error('WebDAV 返回了无法识别的数据格式')
}

